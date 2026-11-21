import uuid
from dataclasses import dataclass

from fastapi import Depends, Header, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db, set_tenant_context
from app.models import Membership, MembershipStatus, Tenant, TenantStatus, User


@dataclass(frozen=True)
class Actor:
    user: User
    is_platform_admin: bool


def get_actor(
    x_user_email: str | None = Header(default=None),
    settings: Settings = Depends(get_settings),
    db: Session = Depends(get_db),
) -> Actor:
    if not settings.dev_auth_enabled:
        raise HTTPException(
            status_code=status.HTTP_501_NOT_IMPLEMENTED,
            detail="Configure the production OIDC adapter before disabling development auth",
        )
    if not x_user_email:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="X-User-Email required"
        )
    email = x_user_email.strip().lower()
    user = db.scalar(select(User).where(User.email == email))
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Unknown development user"
        )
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
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Tenant context not found"
        )
    tenant, membership = row
    set_tenant_context(db, str(tenant.id))
    return ResolvedTenant(tenant=tenant, membership=membership)


def parse_uuid(value: str) -> uuid.UUID:
    try:
        return uuid.UUID(value)
    except ValueError as error:
        raise HTTPException(status_code=404, detail="Resource not found") from error
