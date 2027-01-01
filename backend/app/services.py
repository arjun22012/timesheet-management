import hashlib
import re
import secrets
import unicodedata
import uuid
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException, status
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.config import Settings
from app.database import set_tenant_context
from app.mail import Mail, MailDelivery, Mailer
from app.models import (
    ApplicationStatus,
    AuditEvent,
    CompanyApplication,
    IdempotencyKey,
    Invitation,
    Membership,
    MembershipStatus,
    OutboxEvent,
    Tenant,
    TenantStatus,
    User,
)
from app.passwords import password_policy_errors
from app.schemas import CompanyApplicationCreate

RESERVED_SLUGS = {"admin", "api", "app", "auth", "help", "platform", "support", "www"}


def claim_idempotency_key(
    db: Session,
    *,
    actor: User,
    operation: str,
    key: str,
    resource_id: str,
    tenant_id: uuid.UUID | None = None,
) -> str | None:
    existing = db.scalar(
        select(IdempotencyKey).where(
            IdempotencyKey.actor_id == actor.id,
            IdempotencyKey.operation == operation,
            IdempotencyKey.key == key,
        )
    )
    if existing:
        if existing.resource_id != resource_id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Idempotency key was already used for another resource",
            )
        return existing.resource_id
    db.add(
        IdempotencyKey(
            actor_id=actor.id,
            tenant_id=tenant_id,
            operation=operation,
            key=key,
            resource_id=resource_id,
        )
    )
    db.flush()
    return None


def _slugify(name: str) -> str:
    ascii_name = (
        unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode("ascii").lower()
    )
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_name).strip("-")[:50].strip("-")
    if len(slug) < 3 or slug in RESERVED_SLUGS:
        slug = f"company-{slug or 'tenant'}"
    return slug


def slug_from_ein(ein: str) -> str:
    digits = re.sub(r"\D", "", ein)
    if len(digits) == 9:
        return f"ein-{digits}"
    return _slugify(ein)


def reserve_slug(db: Session, name: str, *, preferred: str | None = None) -> str:
    base = preferred or _slugify(name)
    if len(base) < 3 or base in RESERVED_SLUGS:
        base = _slugify(name)
    candidate = base[:63]
    index = 2
    while db.scalar(select(Tenant.id).where(Tenant.slug == candidate)) is not None:
        suffix = f"-{index}"
        candidate = f"{base[: 63 - len(suffix)]}{suffix}"
        index += 1
    return candidate


def create_application(db: Session, data: CompanyApplicationCreate) -> CompanyApplication:
    admin_email = str(data.admin_email).lower()
    open_statuses = (ApplicationStatus.SUBMITTED, ApplicationStatus.APPROVED)
    existing_email = db.scalar(
        select(CompanyApplication).where(
            CompanyApplication.admin_email == admin_email,
            CompanyApplication.status.in_(open_statuses),
        )
    )
    if existing_email is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An open application already exists for this admin email",
        )
    registration = data.registration_number.strip().upper()
    jurisdiction = data.jurisdiction.strip().upper()
    existing_registration = db.scalar(
        select(CompanyApplication).where(
            CompanyApplication.jurisdiction == jurisdiction,
            CompanyApplication.status.in_(open_statuses),
        )
    )
    # Compare normalized registration numbers in Python for SQLite/Postgres parity.
    if existing_registration is not None:
        clash = db.scalars(
            select(CompanyApplication).where(
                CompanyApplication.jurisdiction == jurisdiction,
                CompanyApplication.status.in_(open_statuses),
            )
        ).all()
        if any(row.registration_number.strip().upper() == registration for row in clash):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An open application already exists for this company EIN / registration",
            )

    application = CompanyApplication(
        **data.model_dump(exclude={"accept_terms", "admin_email", "registration_number", "jurisdiction"}),
        admin_email=admin_email,
        registration_number=data.registration_number.strip(),
        jurisdiction=jurisdiction,
        terms_accepted_at=datetime.now(UTC),
    )
    db.add(application)
    db.flush()
    db.commit()
    db.refresh(application)
    return application


def approve_application(
    db: Session,
    application: CompanyApplication,
    reviewer: User,
    reason: str,
    idempotency_key: str,
) -> Tenant:
    claim_idempotency_key(
        db,
        actor=reviewer,
        operation="company_application.approve",
        key=idempotency_key,
        resource_id=str(application.id),
    )
    if application.status == ApplicationStatus.APPROVED and application.tenant_id:
        tenant = db.get(Tenant, application.tenant_id)
        assert tenant is not None
        return tenant
    if application.status != ApplicationStatus.SUBMITTED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Application is not reviewable"
        )

    tenant = Tenant(
        slug=reserve_slug(db, application.trading_name or application.legal_name),
        legal_name=application.legal_name,
        display_name=application.trading_name or application.legal_name,
        timezone=application.timezone,
        locale=application.locale,
        currency=application.currency,
    )
    db.add(tenant)
    db.flush()
    set_tenant_context(db, str(tenant.id))
    application.status = ApplicationStatus.APPROVED
    application.decision_reason = reason
    application.reviewed_by = reviewer.id
    application.reviewed_at = datetime.now(UTC)
    application.tenant_id = tenant.id
    db.add(
        AuditEvent(
            tenant_id=tenant.id,
            actor_id=reviewer.id,
            action="company_application.approve",
            resource_type="company_application",
            resource_id=str(application.id),
            reason=reason,
        )
    )
    db.commit()
    db.refresh(tenant)
    return tenant


def reject_application(
    db: Session,
    application: CompanyApplication,
    reviewer: User,
    reason: str,
    idempotency_key: str,
) -> CompanyApplication:
    claim_idempotency_key(
        db,
        actor=reviewer,
        operation="company_application.reject",
        key=idempotency_key,
        resource_id=str(application.id),
    )
    if application.status == ApplicationStatus.REJECTED:
        return application
    if application.status != ApplicationStatus.SUBMITTED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Application is not reviewable"
        )
    application.status = ApplicationStatus.REJECTED
    application.decision_reason = reason
    application.reviewed_by = reviewer.id
    application.reviewed_at = datetime.now(UTC)
    db.add(
        AuditEvent(
            actor_id=reviewer.id,
            action="company_application.reject",
            resource_type="company_application",
            resource_id=str(application.id),
            reason=reason,
        )
    )
    db.commit()
    db.refresh(application)
    return application


def activate_tenant(
    db: Session,
    tenant: Tenant,
    application: CompanyApplication,
    actor: User,
    settings: Settings,
    idempotency_key: str,
) -> tuple[Tenant, MailDelivery, str | None]:
    claim_idempotency_key(
        db,
        actor=actor,
        operation="tenant.activate",
        key=idempotency_key,
        resource_id=str(tenant.id),
        tenant_id=tenant.id,
    )
    if tenant.status == TenantStatus.ACTIVE:
        return tenant, MailDelivery(sent=True), None
    if tenant.status != TenantStatus.APPROVED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Tenant cannot be activated"
        )

    set_tenant_context(db, str(tenant.id))
    from app.roles import ensure_system_roles, resolve_tenant_role

    ensure_system_roles(db, tenant.id)
    admin_role = resolve_tenant_role(db, tenant.id, "COMPANY_ADMIN")
    user = db.scalar(select(User).where(User.email == application.admin_email))
    if user is None:
        user = User(email=application.admin_email, display_name=application.admin_name)
        db.add(user)
        db.flush()

    membership = db.scalar(
        select(Membership).where(Membership.tenant_id == tenant.id, Membership.user_id == user.id)
    )
    if membership is None:
        membership = Membership(
            tenant_id=tenant.id,
            user_id=user.id,
            role=admin_role.code,
            custom_role_id=admin_role.id,
        )
        db.add(membership)
    else:
        membership.role = admin_role.code
        membership.custom_role_id = admin_role.id

    raw_token = secrets.token_urlsafe(32)
    invitation = Invitation(
        tenant_id=tenant.id,
        email=user.email,
        token_hash=hashlib.sha256(raw_token.encode()).hexdigest(),
        expires_at=datetime.now(UTC) + timedelta(hours=settings.invitation_ttl_hours),
    )
    db.add(invitation)
    tenant.status = TenantStatus.ACTIVE
    db.add(
        OutboxEvent(
            tenant_id=tenant.id,
            event_type="tenant.activation.invitation",
            payload={
                "email": user.email,
                "tenant_slug": tenant.slug,
                "token": raw_token,
            },
            deduplication_key=f"tenant-activation:{tenant.id}",
        )
    )
    db.add(
        AuditEvent(
            tenant_id=tenant.id,
            actor_id=actor.id,
            action="tenant.activate",
            resource_type="tenant",
            resource_id=str(tenant.id),
        )
    )
    db.commit()

    invite_url = f"{settings.frontend_url.rstrip('/')}/invitations/{raw_token}"
    delivery = Mailer(settings).deliver(
        Mail(
            recipient=user.email,
            subject=f"Activate your {tenant.display_name} workspace",
            text=(
                f"Your company workspace is ready. This one-time link expires in "
                f"{settings.invitation_ttl_hours} hours:\n\n{invite_url}\n"
            ),
        )
    )
    set_tenant_context(db, str(tenant.id))
    event = db.scalar(
        select(OutboxEvent).where(OutboxEvent.deduplication_key == f"tenant-activation:{tenant.id}")
    )
    if event and delivery.sent:
        event.processed_at = datetime.now(UTC)
        db.commit()
    db.refresh(tenant)
    return tenant, delivery, invite_url


def clear_application(
    db: Session,
    application: CompanyApplication,
    actor: User,
) -> tuple[uuid.UUID, str, ApplicationStatus, int]:
    """Remove an application from the platform queue and revoke unused invites.

    Does not delete the linked tenant/company — credentials and ACTIVE companies stay intact.
    Pending (unaccepted) invitations for the application's admin email on that tenant are cleared.
    """
    cleared_invites = 0
    if application.tenant_id is not None:
        pending = list(
            db.scalars(
                select(Invitation).where(
                    Invitation.tenant_id == application.tenant_id,
                    Invitation.email == application.admin_email,
                    Invitation.accepted_at.is_(None),
                )
            ).all()
        )
        cleared_invites = len(pending)
        for invitation in pending:
            db.delete(invitation)

    application_id = application.id
    legal_name = application.legal_name
    status_value = application.status
    db.add(
        AuditEvent(
            tenant_id=application.tenant_id,
            actor_id=actor.id,
            action="company_application.clear",
            resource_type="company_application",
            resource_id=str(application_id),
            reason=f"{status_value.value}; cleared_invites={cleared_invites}",
        )
    )
    db.delete(application)
    db.commit()
    return application_id, legal_name, status_value, cleared_invites


def accept_invitation(
    db: Session,
    raw_token: str,
    *,
    password: str | None = None,
    display_name: str | None = None,
    valid_for: timedelta,
) -> Membership:
    from app.login_ownership import link_is_outdated
    from app.passwords import hash_password

    token_hash = hashlib.sha256(raw_token.encode()).hexdigest()
    if db.bind is not None and db.bind.dialect.name == "postgresql":
        found = db.scalar(
            text("SELECT lookup_invitation_found(:token_hash)"), {"token_hash": token_hash}
        )
        if not found:
            raise HTTPException(status_code=404, detail="Invitation is invalid or expired")
        tenant_id = db.scalar(
            text("SELECT lookup_invitation_tenant(:token_hash)"), {"token_hash": token_hash}
        )
        if tenant_id is not None:
            set_tenant_context(db, str(tenant_id))
    invitation = db.scalar(select(Invitation).where(Invitation.token_hash == token_hash))
    now = datetime.now(UTC)
    if (
        invitation is None
        or invitation.accepted_at is not None
        or invitation.expires_at.replace(tzinfo=UTC) < now
    ):
        raise HTTPException(status_code=404, detail="Invitation is invalid or expired")
    user = db.scalar(select(User).where(User.email == invitation.email))
    if user is None:
        # Typically means the login email was changed after this token was issued.
        raise HTTPException(
            status_code=404,
            detail="Invitation is invalid or expired. Request a new invite for the current email.",
        )
    membership_query = select(Membership).where(Membership.user_id == user.id)
    if invitation.tenant_id is None:
        membership_query = membership_query.where(
            Membership.tenant_id.is_(None),
            Membership.workforce_type == "STUDENT",
        )
    else:
        membership_query = membership_query.where(Membership.tenant_id == invitation.tenant_id)
    membership = db.scalar(membership_query)
    if membership is None:
        raise HTTPException(status_code=404, detail="Invitation is invalid or expired")
    # Whoever sent the link may still hold a copy of it.
    if link_is_outdated(db, user, invitation.expires_at.replace(tzinfo=UTC) - valid_for):
        raise HTTPException(
            status_code=404,
            detail=(
                "This link was sent before you started using this login, so it no longer works. "
                "Ask for a new invitation."
            ),
        )
    policy_errors = password_policy_errors(password or "")
    if policy_errors:
        raise HTTPException(status_code=400, detail=" ".join(policy_errors))
    user.password_hash = hash_password(password)
    if display_name:
        user.display_name = display_name.strip()
    invitation.accepted_at = now
    membership.status = MembershipStatus.ACTIVE
    membership.accepted_at = now
    db.add(
        AuditEvent(
            tenant_id=invitation.tenant_id,
            actor_id=user.id,
            action="invitation.accept",
            resource_type="membership",
            resource_id=str(membership.id),
        )
    )
    db.commit()
    db.refresh(membership)
    from app.worker_onboarding import finish_onboarding

    finish_onboarding(db, membership, user.id)
    return membership
