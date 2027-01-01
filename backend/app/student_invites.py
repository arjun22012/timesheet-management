"""Superadmin student invitations that are not attached to a company."""

from __future__ import annotations

import hashlib
import secrets
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException, status
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings
from app.login_ownership import shareable_link
from app.mail import Mail, Mailer
from app.models import (
    AuditEvent,
    Invitation,
    Membership,
    MembershipStatus,
    OutboxEvent,
    User,
)
from app.passwords import hash_password, require_password_policy
from app.security import Actor
from app.staff_api import StaffInviteResult

STUDENT_ROLE = "WORKER"
STUDENT_ROLE_LABEL = "Student"


class StudentInviteRequest(BaseModel):
    email: EmailStr
    display_name: str = Field(min_length=2, max_length=160)
    password: str | None = Field(default=None, min_length=8, max_length=200)

    @field_validator("email", mode="before")
    @classmethod
    def normalize_email(cls, value: object) -> str:
        return str(value).strip().lower()

    @field_validator("display_name", mode="before")
    @classmethod
    def normalize_name(cls, value: object) -> str:
        return " ".join(str(value).split())

    @field_validator("password")
    @classmethod
    def check_password(cls, value: str | None) -> str | None:
        if value is None or value == "":
            return None
        return require_password_policy(value)


def company_free_student(db: Session, user_id) -> Membership | None:
    return db.scalar(
        select(Membership).where(
            Membership.user_id == user_id,
            Membership.tenant_id.is_(None),
            Membership.workforce_type == "STUDENT",
        )
    )


def create_student_invitation(
    db: Session,
    *,
    actor: Actor,
    payload: StudentInviteRequest,
    settings: Settings,
) -> StaffInviteResult:
    """Invite or create one student with no company. Only the superadmin may call this."""
    if payload.email == actor.user.email.lower():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "You cannot invite your own signed-in email address. "
                "Enter a different email for the new student."
            ),
        )

    user = db.scalar(select(User).where(User.email == payload.email))
    if user is None:
        user = User(email=payload.email, display_name=payload.display_name)
        db.add(user)
        db.flush()
    else:
        user.display_name = payload.display_name

    membership = company_free_student(db, user.id)
    if membership is not None:
        if membership.status == MembershipStatus.ACTIVE:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This email is already a student",
            )
        if membership.status == MembershipStatus.DISABLED:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This email belongs to a deleted student and stays reserved",
            )
    else:
        membership = Membership(
            tenant_id=None,
            user_id=user.id,
            role=STUDENT_ROLE,
            custom_role_id=None,
            status=MembershipStatus.INVITED,
            workforce_type="STUDENT",
        )
        db.add(membership)
        db.flush()

    if payload.password:
        if user.password_hash:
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
                tenant_id=None,
                actor_id=actor.user.id,
                action="platform.student.create",
                resource_type="membership",
                resource_id=str(membership.id),
                reason=STUDENT_ROLE,
            )
        )
        db.commit()
        db.refresh(membership)
        return StaffInviteResult(
            membership_id=membership.id,
            email=user.email,
            role=membership.role,
            role_code=STUDENT_ROLE,
            role_label=STUDENT_ROLE_LABEL,
            status=membership.status.value,
            workforce_type="STUDENT",
            invitation_preview=None,
            invite_url=None,
            email_sent=False,
            email_error=None,
        )

    raw_token = secrets.token_urlsafe(32)
    invitation = Invitation(
        tenant_id=None,
        email=user.email,
        token_hash=hashlib.sha256(raw_token.encode()).hexdigest(),
        expires_at=datetime.now(UTC) + timedelta(hours=settings.invitation_ttl_hours),
    )
    db.add(invitation)
    db.flush()
    db.add(
        OutboxEvent(
            tenant_id=None,
            event_type="platform.student.invitation",
            payload={
                "email": user.email,
                "role": STUDENT_ROLE,
                "token": raw_token,
            },
            deduplication_key=f"student-invite:{invitation.id}",
        )
    )
    db.add(
        AuditEvent(
            tenant_id=None,
            actor_id=actor.user.id,
            action="platform.student.invite",
            resource_type="membership",
            resource_id=str(membership.id),
            reason=STUDENT_ROLE,
        )
    )
    db.commit()

    invite_url = f"{settings.frontend_url.rstrip('/')}/invitations/{raw_token}"
    delivery = Mailer(settings).deliver(
        Mail(
            recipient=user.email,
            subject=f"Join {settings.app_name} as a student",
            text=(
                "You were invited as a student.\n\n"
                f"Set your password using this one-time link "
                f"(expires in {settings.invitation_ttl_hours} hours):\n\n"
                f"{invite_url}\n"
            ),
        )
    )
    event = db.scalar(
        select(OutboxEvent).where(
            OutboxEvent.deduplication_key == f"student-invite:{invitation.id}"
        )
    )
    if event and delivery.sent:
        event.processed_at = datetime.now(UTC)
        db.commit()

    db.refresh(membership)
    return StaffInviteResult(
        membership_id=membership.id,
        email=user.email,
        role=membership.role,
        role_code=STUDENT_ROLE,
        role_label=STUDENT_ROLE_LABEL,
        status=membership.status.value,
        workforce_type="STUDENT",
        **shareable_link(delivery, invite_url, by_email_only=False),
    )
