"""Company-admin staff credential invitations by hierarchy role."""

from __future__ import annotations

import hashlib
import secrets
import uuid
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db, set_tenant_context
from app.login_ownership import password_is_off_limits, shareable_link
from app.mail import Mail, Mailer
from app.models import (
    AuditEvent,
    Invitation,
    Membership,
    MembershipStatus,
    OutboxEvent,
    Tenant,
    TenantRole,
    User,
)
from app.passwords import hash_password, require_password_policy
from app.permissions import (
    ELEVATED_PERMISSIONS,
    ELEVATED_ROLE_CODES,
    effective_membership_role,
    permissions_for_role_code,
    permissions_for_tenant_role,
    require_any_permission,
    require_permission,
)
from app.roles import ensure_system_roles, resolve_tenant_role
from app.excel_timesheet import normalize_workforce_type
from app.security import Actor, get_actor, resolve_tenant
from app.worker_onboarding import worker_for_email

router = APIRouter(prefix="/api/v1/t/{tenant_slug}/staff", tags=["staff credentials"])


class StaffInviteRequest(BaseModel):
    email: EmailStr
    display_name: str = Field(min_length=2, max_length=160)
    role: str = Field(min_length=2, max_length=40)
    password: str | None = Field(default=None, min_length=8, max_length=200)
    workforce_type: str | None = Field(default=None, max_length=20)

    @field_validator("email", mode="before")
    @classmethod
    def normalize_email(cls, value: object) -> str:
        return str(value).strip().lower()

    @field_validator("display_name", mode="before")
    @classmethod
    def normalize_name(cls, value: object) -> str:
        return " ".join(str(value).split())

    @field_validator("role", mode="after")
    @classmethod
    def normalize_role(cls, value: str) -> str:
        return value.strip().upper().replace(" ", "_").replace("-", "_")

    @field_validator("password")
    @classmethod
    def check_password(cls, value: str | None) -> str | None:
        if value is None or value == "":
            return None
        return require_password_policy(value)


class StaffMemberRead(BaseModel):
    membership_id: uuid.UUID
    email: str
    display_name: str
    role: str
    role_code: str
    role_label: str
    status: str
    invited_at: datetime
    accepted_at: datetime | None
    permissions: list[str] = Field(default_factory=list)
    workforce_type: str = "CLIENT"


class StaffInviteResult(BaseModel):
    membership_id: uuid.UUID
    email: str
    role: str
    role_code: str
    role_label: str
    status: str
    workforce_type: str = "CLIENT"
    invitation_preview: str | None = None
    invite_url: str | None = None
    email_sent: bool = True
    email_error: str | None = None
    link_by_email_only: bool = False


class StaffUpdateRequest(BaseModel):
    display_name: str | None = Field(default=None, min_length=2, max_length=160)
    role: str | None = Field(default=None, min_length=2, max_length=40)
    status: str | None = Field(default=None, min_length=2, max_length=20)
    password: str | None = Field(default=None, min_length=8, max_length=200)

    @field_validator("password")
    @classmethod
    def check_password(cls, value: str | None) -> str | None:
        if value is None or value == "":
            return None
        return require_password_policy(value)

    @field_validator("display_name", mode="before")
    @classmethod
    def normalize_name(cls, value: object) -> object:
        if value is None:
            return value
        return " ".join(str(value).split())

    @field_validator("role", mode="after")
    @classmethod
    def normalize_role(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return value.strip().upper().replace(" ", "_").replace("-", "_")

    @field_validator("status", mode="after")
    @classmethod
    def normalize_status(cls, value: str | None) -> str | None:
        if value is None:
            return None
        status_value = value.strip().upper()
        allowed = {item.value for item in MembershipStatus}
        if status_value not in allowed:
            raise ValueError("status must be one of: " + ", ".join(sorted(allowed)))
        return status_value


def _role_labels(db: Session, tenant_id: uuid.UUID) -> dict[uuid.UUID, TenantRole]:
    ensure_system_roles(db, tenant_id)
    return {
        row.id: row
        for row in db.scalars(select(TenantRole).where(TenantRole.tenant_id == tenant_id)).all()
    }


def member_permissions(
    membership: Membership,
    roles: dict[uuid.UUID, TenantRole],
) -> list[str]:
    role_code = (membership.role or "").strip().upper()
    if role_code in ELEVATED_PERMISSIONS:
        return sorted(ELEVATED_PERMISSIONS[role_code])
    custom = roles.get(membership.custom_role_id) if membership.custom_role_id else None
    if custom is not None:
        return sorted(permissions_for_tenant_role(custom))
    return sorted(permissions_for_role_code(role_code))


def member_role_label(membership: Membership, custom: TenantRole | None) -> str:
    return custom.display_name if custom else membership.role.replace("_", " ").title()


def _member_read(
    membership: Membership,
    user: User,
    roles: dict[uuid.UUID, TenantRole],
) -> StaffMemberRead:
    custom = roles.get(membership.custom_role_id) if membership.custom_role_id else None
    role_code = custom.code if custom else membership.role
    return StaffMemberRead(
        membership_id=membership.id,
        email=user.email,
        display_name=user.display_name,
        role=membership.role,
        role_code=role_code,
        role_label=member_role_label(membership, custom),
        status=membership.status.value,
        invited_at=membership.invited_at,
        accepted_at=membership.accepted_at,
        permissions=member_permissions(membership, roles),
        workforce_type=(membership.workforce_type or "CLIENT").upper(),
    )


def _active_elevated_count(
    db: Session,
    tenant_id: uuid.UUID,
    *,
    exclude_membership_id: uuid.UUID | None = None,
) -> int:
    query = (
        select(func.count())
        .select_from(Membership)
        .where(
            Membership.tenant_id == tenant_id,
            Membership.status == MembershipStatus.ACTIVE,
            Membership.role.in_(tuple(ELEVATED_ROLE_CODES)),
        )
    )
    if exclude_membership_id is not None:
        query = query.where(Membership.id != exclude_membership_id)
    return int(db.scalar(query) or 0)


def _assign_role(db: Session, tenant_id: uuid.UUID, role_code: str) -> TenantRole:
    try:
        return resolve_tenant_role(db, tenant_id, role_code, require_active=True)
    except LookupError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@router.get("", response_model=list[StaffMemberRead])
def list_staff(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[StaffMemberRead]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_any_permission(
        db,
        context.membership,
        ("users.manage", "workforce.manage", "timesheets.manage"),
        detail="Staff directory access required",
    )
    set_tenant_context(db, str(context.tenant.id))
    roles = _role_labels(db, context.tenant.id)
    db.commit()
    rows = db.execute(
        select(Membership, User)
        .join(User, User.id == Membership.user_id)
        .where(
            Membership.tenant_id == context.tenant.id,
            Membership.status != MembershipStatus.DISABLED,
        )
        .order_by(Membership.invited_at.desc())
    ).all()
    return [_member_read(membership, user, roles) for membership, user in rows]


@router.post("/invitations", response_model=StaffInviteResult, status_code=status.HTTP_201_CREATED)
def invite_staff(
    tenant_slug: str,
    payload: StaffInviteRequest,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> StaffInviteResult:
    context = resolve_tenant(tenant_slug, actor, db)
    require_permission(
        db,
        context.membership,
        "users.manage",
        detail="User management requires users.manage permission",
    )
    if (payload.workforce_type or "").strip().upper() == "STUDENT":
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Only the superadmin invites students",
        )
    return create_staff_invitation(
        db, tenant=context.tenant, actor=actor, payload=payload, settings=settings
    )


def create_staff_invitation(
    db: Session,
    *,
    tenant: Tenant,
    actor: Actor,
    payload: StaffInviteRequest,
    settings: Settings,
) -> StaffInviteResult:
    """Invite or create one company user. Callers must authorize the actor first."""
    set_tenant_context(db, str(tenant.id))
    tenant_role = _assign_role(db, tenant.id, payload.role)
    membership_role = effective_membership_role(tenant_role)
    workforce_type = "CLIENT"
    if membership_role not in ELEVATED_ROLE_CODES:
        workforce_type = normalize_workforce_type(payload.workforce_type or "CLIENT")

    if payload.email == actor.user.email.lower():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "You cannot invite your own signed-in email address. "
                "Enter a different corporate email for the new user."
            ),
        )

    user = db.scalar(select(User).where(User.email == payload.email))
    if user is None:
        user = User(email=payload.email, display_name=payload.display_name)
        db.add(user)
        db.flush()
    else:
        user.display_name = payload.display_name

    membership = db.scalar(
        select(Membership).where(
            Membership.tenant_id == tenant.id,
            Membership.user_id == user.id,
        )
    )
    if membership is not None:
        if membership.status == MembershipStatus.ACTIVE:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This email already has an active membership in the company",
            )
        if membership.status == MembershipStatus.DISABLED:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This email belongs to a deleted person and stays reserved",
            )
        if membership.role != membership_role or membership.custom_role_id != tenant_role.id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Pending invite already exists with role {membership.role}",
            )
        membership.workforce_type = workforce_type
    else:
        membership = Membership(
            tenant_id=tenant.id,
            user_id=user.id,
            role=membership_role,
            custom_role_id=tenant_role.id,
            status=MembershipStatus.INVITED,
            workforce_type=workforce_type,
        )
        db.add(membership)
        db.flush()

    by_email_only = password_is_off_limits(db, actor, user, membership, settings)
    if payload.password:
        if user.password_hash or by_email_only:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "This email already has a GFT Connect login. "
                    "Send an invitation link instead."
                ),
            )
        user.password_hash = hash_password(payload.password)
        user.email_verified = True
        membership.status = MembershipStatus.ACTIVE
        membership.accepted_at = datetime.now(UTC)
        db.add(
            AuditEvent(
                tenant_id=tenant.id,
                actor_id=actor.user.id,
                action="staff.create",
                resource_type="membership",
                resource_id=str(membership.id),
                reason=tenant_role.code,
            )
        )
        db.commit()
        db.refresh(membership)
        from app.worker_onboarding import finish_onboarding

        finish_onboarding(db, membership, actor.user.id)
        return StaffInviteResult(
            membership_id=membership.id,
            email=user.email,
            role=membership.role,
            role_code=tenant_role.code,
            role_label=tenant_role.display_name,
            status=membership.status.value,
            workforce_type=membership.workforce_type or "CLIENT",
            invitation_preview=None,
            invite_url=None,
            email_sent=False,
            email_error=None,
        )

    raw_token = secrets.token_urlsafe(32)
    invitation = Invitation(
        tenant_id=tenant.id,
        email=user.email,
        token_hash=hashlib.sha256(raw_token.encode()).hexdigest(),
        expires_at=datetime.now(UTC) + timedelta(hours=settings.invitation_ttl_hours),
    )
    db.add(invitation)
    db.flush()
    db.add(
        OutboxEvent(
            tenant_id=tenant.id,
            event_type="staff.invitation",
            payload={
                "email": user.email,
                "tenant_slug": tenant.slug,
                "role": tenant_role.code,
                "token": raw_token,
            },
            deduplication_key=f"staff-invite:{invitation.id}",
        )
    )
    db.add(
        AuditEvent(
            tenant_id=tenant.id,
            actor_id=actor.user.id,
            action="staff.invite",
            resource_type="membership",
            resource_id=str(membership.id),
            reason=tenant_role.code,
        )
    )
    db.commit()

    invite_url = f"{settings.frontend_url.rstrip('/')}/invitations/{raw_token}"
    delivery = Mailer(settings).deliver(
        Mail(
            recipient=user.email,
            subject=f"Join {tenant.display_name} on {settings.app_name}",
            text=(
                f"You were invited as {tenant_role.display_name} "
                f"for {tenant.display_name}.\n\n"
                f"Set your password using this one-time link "
                f"(expires in {settings.invitation_ttl_hours} hours):\n\n"
                f"{invite_url}\n"
            ),
        )
    )
    set_tenant_context(db, str(tenant.id))
    event = db.scalar(
        select(OutboxEvent).where(OutboxEvent.deduplication_key == f"staff-invite:{invitation.id}")
    )
    if event and delivery.sent:
        event.processed_at = datetime.now(UTC)
        db.commit()

    db.refresh(membership)
    return StaffInviteResult(
        membership_id=membership.id,
        email=user.email,
        role=membership.role,
        role_code=tenant_role.code,
        role_label=tenant_role.display_name,
        status=membership.status.value,
        workforce_type=membership.workforce_type or "CLIENT",
        **shareable_link(delivery, invite_url, by_email_only=by_email_only),
    )


@router.patch("/{membership_id}", response_model=StaffMemberRead)
def update_staff_member(
    tenant_slug: str,
    membership_id: uuid.UUID,
    payload: StaffUpdateRequest,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> StaffMemberRead:
    context = resolve_tenant(tenant_slug, actor, db)
    require_permission(
        db,
        context.membership,
        "users.manage",
        detail="User management requires users.manage permission",
    )
    set_tenant_context(db, str(context.tenant.id))

    membership = db.scalar(
        select(Membership).where(
            Membership.id == membership_id,
            Membership.tenant_id == context.tenant.id,
        )
    )
    if membership is None:
        raise HTTPException(status_code=404, detail="Membership not found")
    user = db.get(User, membership.user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    previous_status = membership.status
    if payload.password is not None and password_is_off_limits(
        db, actor, user, membership, settings
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "This person already uses this login elsewhere, so you can't set its password. "
                "Ask them to use Forgot password on the sign-in page."
            ),
        )

    if payload.display_name is not None:
        user.display_name = payload.display_name
    if payload.role is not None:
        tenant_role = _assign_role(db, context.tenant.id, payload.role)
        next_role = effective_membership_role(tenant_role)
        if (
            membership.status == MembershipStatus.ACTIVE
            and membership.role in ELEVATED_ROLE_CODES
            and next_role not in ELEVATED_ROLE_CODES
            and _active_elevated_count(
                db, context.tenant.id, exclude_membership_id=membership.id
            )
            == 0
        ):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "Cannot change the last active Company Administrator "
                    "or Operations Manager to a non-admin role"
                ),
            )
        membership.role = next_role
        membership.custom_role_id = tenant_role.id
    if payload.status is not None:
        try:
            next_status = MembershipStatus(payload.status)
        except ValueError as error:
            raise HTTPException(status_code=422, detail="Unknown membership status") from error
        if membership.user_id == actor.user.id and next_status != MembershipStatus.ACTIVE:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "You cannot change your own membership status. "
                    "Ask another company administrator if this login should be invited again."
                ),
            )
        if (
            membership.status == MembershipStatus.ACTIVE
            and next_status != MembershipStatus.ACTIVE
            and membership.role in ELEVATED_ROLE_CODES
            and _active_elevated_count(
                db, context.tenant.id, exclude_membership_id=membership.id
            )
            == 0
        ):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "Cannot remove or invite the last active Company Administrator "
                    "or Operations Manager for this company"
                ),
            )
        membership.status = next_status
        # Only the owner of a login already in use can accept for it.
        if (
            membership.status == MembershipStatus.ACTIVE
            and membership.accepted_at is None
            and not password_is_off_limits(db, actor, user, membership, settings)
        ):
            membership.accepted_at = datetime.now(UTC)
    if payload.password is not None:
        user.password_hash = hash_password(payload.password)
        user.email_verified = True
        if membership.status == MembershipStatus.INVITED:
            membership.status = MembershipStatus.ACTIVE
            membership.accepted_at = datetime.now(UTC)
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="staff.update",
            resource_type="membership",
            resource_id=str(membership.id),
            reason=membership.role,
        )
    )
    db.commit()
    db.refresh(membership)
    db.refresh(user)
    if previous_status != MembershipStatus.ACTIVE and membership.status == MembershipStatus.ACTIVE:
        from app.worker_onboarding import finish_onboarding

        finish_onboarding(db, membership, actor.user.id)
    roles = _role_labels(db, context.tenant.id)
    return _member_read(membership, user, roles)


@router.post("/{membership_id}/resend", response_model=StaffInviteResult)
def resend_staff_invite(
    tenant_slug: str,
    membership_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> StaffInviteResult:
    context = resolve_tenant(tenant_slug, actor, db)
    require_permission(
        db,
        context.membership,
        "users.manage",
        detail="User management requires users.manage permission",
    )
    set_tenant_context(db, str(context.tenant.id))

    membership = db.scalar(
        select(Membership).where(
            Membership.id == membership_id,
            Membership.tenant_id == context.tenant.id,
        )
    )
    if membership is None:
        raise HTTPException(status_code=404, detail="Membership not found")
    if membership.status != MembershipStatus.INVITED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Only pending invitations can be resent",
        )
    user = db.get(User, membership.user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    by_email_only = password_is_off_limits(db, actor, user, membership, settings)

    roles = _role_labels(db, context.tenant.id)
    custom = roles.get(membership.custom_role_id) if membership.custom_role_id else None
    role_code = custom.code if custom else membership.role
    role_label = custom.display_name if custom else membership.role.replace("_", " ").title()

    # Drop unused tokens so accept cannot redeem a stale invite after email edits.
    stale = list(
        db.scalars(
            select(Invitation).where(
                Invitation.tenant_id == context.tenant.id,
                Invitation.email == user.email,
                Invitation.accepted_at.is_(None),
            )
        ).all()
    )
    for old in stale:
        db.delete(old)

    raw_token = secrets.token_urlsafe(32)
    invitation = Invitation(
        tenant_id=context.tenant.id,
        email=user.email,
        token_hash=hashlib.sha256(raw_token.encode()).hexdigest(),
        expires_at=datetime.now(UTC) + timedelta(hours=settings.invitation_ttl_hours),
    )
    db.add(invitation)
    db.flush()
    db.add(
        OutboxEvent(
            tenant_id=context.tenant.id,
            event_type="staff.invitation.resend",
            payload={
                "email": user.email,
                "tenant_slug": context.tenant.slug,
                "role": role_code,
                "token": raw_token,
            },
            deduplication_key=f"staff-invite-resend:{invitation.id}",
        )
    )
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="staff.invite.resend",
            resource_type="membership",
            resource_id=str(membership.id),
            reason=role_code,
        )
    )
    db.commit()

    invite_url = f"{settings.frontend_url.rstrip('/')}/invitations/{raw_token}"
    delivery = Mailer(settings).deliver(
        Mail(
            recipient=user.email,
            subject=f"Reminder: join {context.tenant.display_name} on {settings.app_name}",
            text=(
                f"This is a reminder invitation as {role_label} "
                f"for {context.tenant.display_name}.\n\n"
                f"Set your password using this one-time link "
                f"(expires in {settings.invitation_ttl_hours} hours):\n\n"
                f"{invite_url}\n"
            ),
        )
    )
    set_tenant_context(db, str(context.tenant.id))
    event = db.scalar(
        select(OutboxEvent).where(
            OutboxEvent.deduplication_key == f"staff-invite-resend:{invitation.id}"
        )
    )
    if event and delivery.sent:
        event.processed_at = datetime.now(UTC)
        db.commit()

    return StaffInviteResult(
        membership_id=membership.id,
        email=user.email,
        role=membership.role,
        role_code=role_code,
        role_label=role_label,
        status=membership.status.value,
        **shareable_link(delivery, invite_url, by_email_only=by_email_only),
    )


def _company_admin_only(membership: Membership) -> None:
    if (membership.role or "").strip().upper() != "COMPANY_ADMIN":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only a company admin can delete a person",
        )


@router.delete("/{membership_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_staff_member(
    tenant_slug: str,
    membership_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> None:
    """Soft-delete a company person. The login email stays reserved."""
    context = resolve_tenant(tenant_slug, actor, db)
    _company_admin_only(context.membership)
    set_tenant_context(db, str(context.tenant.id))

    membership = db.scalar(
        select(Membership).where(
            Membership.id == membership_id,
            Membership.tenant_id == context.tenant.id,
        )
    )
    if membership is None:
        raise HTTPException(status_code=404, detail="Membership not found")
    if membership.user_id == actor.user.id:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You cannot delete your own account",
        )
    if (membership.role or "").strip().upper() == "COMPANY_ADMIN":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A company admin cannot be deleted",
        )
    if (membership.workforce_type or "").strip().upper() == "STUDENT":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A student cannot be deleted from the company Users page",
        )
    if membership.status == MembershipStatus.DISABLED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This person is already deleted",
        )

    user = db.get(User, membership.user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")

    membership.status = MembershipStatus.DISABLED
    worker = worker_for_email(db, context.tenant.id, user.email)
    if worker is not None and worker.status != "INACTIVE":
        worker.status = "INACTIVE"
        worker.version += 1
        worker.updated_at = datetime.now(UTC)
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="staff.delete",
            resource_type="membership",
            resource_id=str(membership.id),
            reason="Soft-deleted (DISABLED)",
        )
    )
    db.commit()

