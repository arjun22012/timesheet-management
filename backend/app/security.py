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

    # Platform / super admins stay platform-scoped. Tenant day-to-day operations
    # require a real company membership; credential management uses platform APIs.
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND, detail="Tenant context not found"
    )


def is_setup_admin(
    actor: Actor,
    membership_role: str,
    db=None,
    membership=None,
) -> bool:
    """Elevated memberships or custom roles with timesheets.manage."""
    del actor  # Platform admins no longer inherit tenant ops via this helper.
    if membership_role in {"COMPANY_ADMIN", "OPERATIONS_MANAGER"}:
        return True
    if db is not None and membership is not None:
        from app.permissions import has_permission

        return has_permission(db, membership, "timesheets.manage")
    return False


def parse_uuid(value: str) -> uuid.UUID:
    try:
        return uuid.UUID(value)
    except ValueError as error:
        raise HTTPException(status_code=404, detail="Resource not found") from error


def persona_from_actor(
    actor: Actor,
    membership_role: str | None,
    permissions: list[str] | None = None,
) -> str:
    # Platform super admin stays on the credentials console even when a tenant
    # membership row exists for the same email.
    if actor.is_platform_admin:
        return "platform_admin"
    role = (membership_role or "").upper()
    if role in {"COMPANY_ADMIN", "OPERATIONS_MANAGER", "COMPLIANCE_MANAGER"}:
        return "company_admin"
    mapping = {
        "WORKER": "employee",
        "CLIENT_REVIEWER": "timesheet_reviewer",
        "TIMESHEET_APPROVER": "timesheet_reviewer",
        "FINANCE_MANAGER": "accounts",
    }
    if role in mapping:
        return mapping[role]
    # MTWO-80: custom roles (e.g. EMP) follow granted permissions so fill-only
    # workers open My timesheets instead of an empty company FeatureHub.
    from app.permissions import persona_from_permissions

    return persona_from_permissions(role, permissions or [])