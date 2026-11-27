import uuid
from dataclasses import dataclass

from fastapi import Depends, Header, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db, set_tenant_context
from app.models import Membership, MembershipStatus, Tenant, TenantStatus, User
from app.session_tokens import verify_session_token


@dataclass(frozen=True)
class Actor:
    user: User
    is_platform_admin: bool


def get_actor(
    authorization: str | None = Header(default=None),
    x_user_email: str | None = Header(default=None),
    settings: Settings = Depends(get_settings),
    db: Session = Depends(get_db),
) -> Actor:
    email: str | None = None
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization.split(" ", 1)[1].strip()
        payload = verify_session_token(token, settings.session_secret)
        if payload is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session"
            )
        email = payload["email"]
    elif x_user_email and settings.dev_auth_enabled:
        # Compatibility bridge for local tools; production should use Bearer sessions.
        email = x_user_email.strip().lower()
    else:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authorization Bearer session required",
        )

    user = db.scalar(select(User).where(User.email == email))
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Unknown user")
    return Actor(user=user, is_platform_admin=email in settings.admin_email_set)


def require_platform_admin(actor: Actor = Depends(get_actor)) -> Actor:
    if not actor.is_platform_admin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Platform admin required")
    return actor


@dataclass(frozen=True)
class ResolvedTenant:
    tenant: Tenant
    membership: Membership


def resolve_tenant(
    tenant_slug: str,
    actor: Actor,
    db: Session,
) -> ResolvedTenant:
    row = db.execute(
        select(Tenant, Membership)
        .join(Membership, Membership.tenant_id == Tenant.id)
        .where(
            Tenant.slug == tenant_slug,
            Tenant.status == TenantStatus.ACTIVE,
            Membership.user_id == actor.user.id,
            Membership.status == MembershipStatus.ACTIVE,
        )
    ).one_or_none()
    if row is not None:
        tenant, membership = row
        set_tenant_context(db, str(tenant.id))
        return ResolvedTenant(tenant=tenant, membership=membership)

    # Hierarchy: platform / super admins may enter any active tenant with
    # company-admin authority even without a stored membership row.
    if actor.is_platform_admin:
        tenant = db.scalar(
            select(Tenant).where(
                Tenant.slug == tenant_slug,
                Tenant.status == TenantStatus.ACTIVE,
            )
        )
        if tenant is not None:
            set_tenant_context(db, str(tenant.id))
            membership = Membership(
                id=uuid.uuid4(),
                tenant_id=tenant.id,
                user_id=actor.user.id,
                role="COMPANY_ADMIN",
                status=MembershipStatus.ACTIVE,
            )
            return ResolvedTenant(tenant=tenant, membership=membership)

    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND, detail="Tenant context not found"
    )


def is_setup_admin(actor: Actor, membership_role: str) -> bool:
    """Company admins, ops managers, and platform super admins."""
    return actor.is_platform_admin or membership_role in {"COMPANY_ADMIN", "OPERATIONS_MANAGER"}


def parse_uuid(value: str) -> uuid.UUID:
    try:
        return uuid.UUID(value)
    except ValueError as error:
        raise HTTPException(status_code=404, detail="Resource not found") from error


def persona_from_actor(actor: Actor, membership_role: str | None) -> str:
    if actor.is_platform_admin and membership_role is None:
        return "platform_admin"
    role = (membership_role or "").upper()
    mapping = {
        "COMPANY_ADMIN": "company_admin",
        "WORKER": "employee",
        "CLIENT_REVIEWER": "timesheet_reviewer",
        "TIMESHEET_APPROVER": "timesheet_reviewer",
        "FINANCE_MANAGER": "accounts",
    }
    return mapping.get(role, "company_admin" if membership_role else "platform_admin")
