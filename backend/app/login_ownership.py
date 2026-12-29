"""Keeps one company from setting the password of a login that belongs to someone else.

One password opens every company a person works with, and the superadmin console. An invitation
link sets that password, so for a login already in use only its owner may receive the link.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings
from app.mail import MailDelivery
from app.models import Membership, MembershipStatus, User
from app.security import Actor

EMAIL_NOT_SENT = "The invitation email could not be sent."


def login_used_elsewhere(
    db: Session, user: User, tenant_id: uuid.UUID, settings: Settings
) -> bool:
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


def password_is_off_limits(
    db: Session, actor: Actor, user: User, membership: Membership, settings: Settings
) -> bool:
    """True when the actor may neither set this login's password nor see a link that does."""
    if actor.is_platform_admin or actor.user.id == user.id:
        return False
    if user.password_hash and membership.accepted_at is None:
        return True
    return login_used_elsewhere(db, user, membership.tenant_id, settings)


def link_is_outdated(db: Session, user: User, issued_at: datetime) -> bool:
    """True when the owner started using this login after the link was issued."""
    if not user.password_hash:
        return False
    joined = db.scalars(
        select(Membership.accepted_at).where(
            Membership.user_id == user.id, Membership.accepted_at.is_not(None)
        )
    ).all()
    return any(
        (moment if moment.tzinfo else moment.replace(tzinfo=UTC)) >= issued_at for moment in joined
    )


def shareable_link(
    delivery: MailDelivery, invite_url: str, *, by_email_only: bool
) -> dict[str, object]:
    """Link fields of an invitation answer; an owner-only link never appears in it."""
    if by_email_only:
        return {
            "invitation_preview": None,
            "invite_url": None,
            "email_sent": delivery.sent,
            "email_error": None if delivery.sent else EMAIL_NOT_SENT,
            "link_by_email_only": True,
        }
    return {
        "invitation_preview": delivery.preview_path,
        "invite_url": invite_url,
        "email_sent": delivery.sent,
        "email_error": delivery.error,
    }
