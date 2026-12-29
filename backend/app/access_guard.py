"""Stops people from giving out, or taking over, more access than they have."""

from __future__ import annotations

import uuid
from collections.abc import Iterable
from dataclasses import dataclass

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings
from app.models import Membership, MembershipStatus, TenantRole, User
from app.permissions import (
    PERMISSION_DEFINITIONS,
    PRIVATE_DETAILS_PERMISSION,
    load_tenant_role,
    membership_permissions,
    permissions_for_tenant_role,
)
from app.security import Actor

COMPANY_ADMIN = "COMPANY_ADMIN"
_LABELS = {code: label for code, _, label in PERMISSION_DEFINITIONS}


@dataclass(frozen=True)
class Authority:
    """What the signed-in person may do with other people's access in one company."""

    permissions: frozenset[str]
    unlimited: bool = False

    def permission_refusal(self, permissions: Iterable[str]) -> str | None:
        if self.unlimited:
            return None
        wanted = frozenset(permissions)
        if PRIVATE_DETAILS_PERMISSION in wanted:
            return (
                "Only a Company Admin can give or change access to private details, "
                "such as home address, passport and visa."
            )
        missing = wanted - self.permissions
        if missing:
            names = "; ".join(sorted(_LABELS[code] for code in missing))
            return f"You can't give access that your own role doesn't have: {names}."
        return None

    def role_refusal(self, role: TenantRole) -> str | None:
        if not self.unlimited and role.code == COMPANY_ADMIN:
            return "Only a Company Admin can give or change the Company Admin role."
        return self.permission_refusal(permissions_for_tenant_role(role))

    def activation_refusal(self, db: Session, membership: Membership) -> str | None:
        """Letting someone in, or back in, gives them their current role."""
        return self.person_refusal(db, membership) or self.permission_refusal(
            membership_permissions(db, membership)
        )

    def company_admin_refusal(self, db: Session, membership: Membership) -> str | None:
        if not self.unlimited and is_company_admin(db, membership):
            return "Only a Company Admin can change a Company Admin."
        return None

    def person_refusal(self, db: Session, membership: Membership) -> str | None:
        if self.unlimited:
            return None
        if reason := self.company_admin_refusal(db, membership):
            return reason
        if membership_permissions(db, membership) - self.permissions:
            return (
                "This person has access that your own role doesn't have. "
                "Ask a Company Admin to make this change."
            )
        return None


UNLIMITED = Authority(permissions=frozenset(), unlimited=True)


def is_company_admin(db: Session, membership: Membership) -> bool:
    if (membership.role or "").strip().upper() == COMPANY_ADMIN:
        return True
    role = load_tenant_role(db, membership.custom_role_id)
    return role is not None and role.code == COMPANY_ADMIN


def authority_for(db: Session, actor: Actor, membership: Membership) -> Authority:
    if actor.is_platform_admin or is_company_admin(db, membership):
        return UNLIMITED
    return Authority(permissions=membership_permissions(db, membership))


def refuse(reason: str | None) -> None:
    if reason is not None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=reason)


def login_reaches_further(
    db: Session, user: User, tenant_id: uuid.UUID, settings: Settings
) -> bool:
    """True when this login also opens the superadmin console or another company.

    One password covers every company, so nobody inside a single company may set it or
    hold a link that sets it.
    """
    if user.email.lower() in settings.admin_email_set:
        return True
    return (
        db.scalar(
            select(Membership.id)
            .where(
                Membership.user_id == user.id,
                Membership.tenant_id != tenant_id,
                Membership.status != MembershipStatus.DISABLED,
            )
            .limit(1)
        )
        is not None
    )
