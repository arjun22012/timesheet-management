import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import AuditEvent, Membership, MembershipStatus, User
from app.notifications_service import create_inbox_notification
from app.referral_models import Referral
from app.referral_schemas import ReferralCreate, ReferralRead, ReferralStatusUpdate
from app.security import Actor, get_actor, resolve_tenant

router = APIRouter(prefix="/api/v1/t/{tenant_slug}", tags=["referrals"])

ADMIN_ROLES = {"COMPANY_ADMIN", "OPERATIONS_MANAGER", "COMPLIANCE_MANAGER"}


def tenant_context(tenant_slug: str, actor: Actor = Depends(get_actor), db: Session = Depends(get_db)):
    return resolve_tenant(tenant_slug, actor, db)


def is_referral_admin(actor: Actor, role: str) -> bool:
    del actor
    return role in ADMIN_ROLES or role in {"COMPANY_ADMIN", "OPERATIONS_MANAGER"}


def to_read(row: Referral, referrer: User | None = None) -> ReferralRead:
    return ReferralRead(
        id=row.id,
        candidate_name=row.candidate_name,
        candidate_email=row.candidate_email,
        candidate_phone=row.candidate_phone,
        role_interest=row.role_interest,
        notes=row.notes,
        status=row.status,
        admin_notes=row.admin_notes,
        referrer_user_id=row.referrer_user_id,
        referrer_name=referrer.display_name if referrer else None,
        referrer_email=referrer.email if referrer else None,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def notify_admins(
    db: Session,
    *,
    tenant_id: uuid.UUID,
    referral: Referral,
    actor_name: str,
) -> None:
    memberships = db.scalars(
        select(Membership).where(
            Membership.tenant_id == tenant_id,
            Membership.status == MembershipStatus.ACTIVE,
            Membership.role.in_(tuple(ADMIN_ROLES)),
        )
    ).all()
    for membership in memberships:
        if membership.user_id == referral.referrer_user_id:
            continue
        create_inbox_notification(
            db,
            tenant_id=tenant_id,
            recipient_user_id=membership.user_id,
            event_type="referral.submitted",
            title="New employee referral",
            body=(
                f"{actor_name} referred {referral.candidate_name} "
                f"for {referral.role_interest}."
            ),
            deduplication_key=f"referral-submitted:{referral.id}:{membership.user_id}",
            resource_type="referral",
            resource_id=str(referral.id),
            link_path="/referrals",
        )


@router.get("/referrals", response_model=list[ReferralRead])
def list_referrals(
    scope: str | None = Query(default=None, pattern=r"^(mine|all)$"),
    actor: Actor = Depends(get_actor),
    context=Depends(tenant_context),
    db: Session = Depends(get_db),
) -> list[ReferralRead]:
    admin = is_referral_admin(actor, context.membership.role)
    want_all = (scope or ("all" if admin else "mine")) == "all"
    if want_all and not admin:
        raise HTTPException(status_code=403, detail="Admin access required to list all referrals")

    statement = select(Referral).where(Referral.tenant_id == context.tenant.id)
    if not want_all:
        statement = statement.where(Referral.referrer_user_id == actor.user.id)
    rows = list(db.scalars(statement.order_by(Referral.created_at.desc())).all())
    user_ids = {row.referrer_user_id for row in rows}
    users = {
        user.id: user
        for user in db.scalars(select(User).where(User.id.in_(user_ids))).all()
    } if user_ids else {}
    return [to_read(row, users.get(row.referrer_user_id)) for row in rows]


@router.post("/referrals", response_model=ReferralRead, status_code=status.HTTP_201_CREATED)
def create_referral(
    payload: ReferralCreate,
    actor: Actor = Depends(get_actor),
    context=Depends(tenant_context),
    db: Session = Depends(get_db),
) -> ReferralRead:
    email = str(payload.candidate_email).lower()
    existing = db.scalar(
        select(Referral).where(
            Referral.tenant_id == context.tenant.id,
            Referral.candidate_email == email,
            Referral.status.in_(("SUBMITTED", "CONTACTED")),
        )
    )
    if existing is not None:
        raise HTTPException(
            status_code=409,
            detail="An open referral already exists for this candidate email",
        )

    row = Referral(
        tenant_id=context.tenant.id,
        referrer_user_id=actor.user.id,
        candidate_name=payload.candidate_name.strip(),
        candidate_email=email,
        candidate_phone=payload.candidate_phone,
        role_interest=payload.role_interest.strip(),
        notes=payload.notes.strip() if payload.notes else None,
        status="SUBMITTED",
    )
    db.add(row)
    db.flush()
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="referral.create",
            resource_type="referral",
            resource_id=str(row.id),
            reason=f"{email} · {row.role_interest}",
        )
    )
    notify_admins(
        db,
        tenant_id=context.tenant.id,
        referral=row,
        actor_name=actor.user.display_name or actor.user.email,
    )
    db.commit()
    db.refresh(row)
    return to_read(row, actor.user)


@router.patch("/referrals/{referral_id}", response_model=ReferralRead)
def update_referral_status(
    referral_id: uuid.UUID,
    payload: ReferralStatusUpdate,
    actor: Actor = Depends(get_actor),
    context=Depends(tenant_context),
    db: Session = Depends(get_db),
) -> ReferralRead:
    row = db.scalar(
        select(Referral).where(
            Referral.id == referral_id,
            Referral.tenant_id == context.tenant.id,
        )
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Referral not found")

    admin = is_referral_admin(actor, context.membership.role)
    if payload.status == "WITHDRAWN":
        if row.referrer_user_id != actor.user.id and not admin:
            raise HTTPException(status_code=403, detail="Only the referrer can withdraw")
        if row.status not in {"SUBMITTED", "CONTACTED"}:
            raise HTTPException(status_code=409, detail="Referral can no longer be withdrawn")
    elif not admin:
        raise HTTPException(status_code=403, detail="Admin access required to update status")

    row.status = payload.status
    if payload.admin_notes is not None:
        row.admin_notes = payload.admin_notes.strip() or None
    row.updated_at = datetime.now(UTC)
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="referral.status_update",
            resource_type="referral",
            resource_id=str(row.id),
            reason=row.status,
        )
    )
    if row.referrer_user_id != actor.user.id:
        create_inbox_notification(
            db,
            tenant_id=context.tenant.id,
            recipient_user_id=row.referrer_user_id,
            event_type="referral.status_changed",
            title="Referral status updated",
            body=f"Your referral for {row.candidate_name} is now {row.status.replace('_', ' ').title()}.",
            deduplication_key=f"referral-status:{row.id}:{row.status}",
            resource_type="referral",
            resource_id=str(row.id),
            link_path="/referrals",
        )
    db.commit()
    db.refresh(row)
    referrer = db.get(User, row.referrer_user_id)
    return to_read(row, referrer)
