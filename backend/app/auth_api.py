"""Password login and session bootstrap for GFT Connect (no demo credential catalog)."""

from __future__ import annotations

import hashlib
import secrets
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db
from app.mail import Mail, Mailer
from app.models import (
    IdempotencyKey,
    Membership,
    MembershipStatus,
    PasswordResetToken,
    Tenant,
    TenantStatus,
    User,
)
from app.passwords import hash_password, require_password_policy, verify_password
from app.rate_limit import forgot_password_limiter, login_limiter
from app.security import Actor, get_actor, persona_from_actor
from app.session_tokens import issue_session_token

router = APIRouter(prefix="/api/v1/auth", tags=["authentication"])


class MembershipSummary(BaseModel):
    tenant_slug: str | None = None
    tenant_name: str | None = None
    role: str
    permissions: list[str] = []
    workforce_type: str = "CLIENT"


class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=320)
    password: str = Field(min_length=8, max_length=128)

    @field_validator("email", mode="before")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        normalized = str(value).strip().lower()
        if "@" not in normalized:
            raise ValueError("Enter a valid email")
        return normalized


class LoginResult(BaseModel):
    email: str
    display_name: str
    persona: str
    is_platform_admin: bool
    tenant_slug: str | None = None
    membership_role: str | None = None
    permissions: list[str] = []
    workforce_type: str | None = None
    memberships: list[MembershipSummary]
    access_token: str
    token_type: str = "bearer"
    app_name: str = "GFT Connect"


class SetPasswordRequest(BaseModel):
    password: str = Field(min_length=8, max_length=128)
    display_name: str | None = Field(default=None, max_length=160)

    @field_validator("password")
    @classmethod
    def check_password(cls, value: str) -> str:
        return require_password_policy(value)


class ForgotPasswordRequest(BaseModel):
    email: str = Field(min_length=3, max_length=320)

    @field_validator("email", mode="before")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        normalized = str(value).strip().lower()
        if "@" not in normalized:
            raise ValueError("Enter a valid email")
        return normalized


class ResetPasswordRequest(BaseModel):
    token: str = Field(min_length=20, max_length=200)
    password: str = Field(min_length=8, max_length=128)

    @field_validator("password")
    @classmethod
    def check_password(cls, value: str) -> str:
        return require_password_policy(value)


def _hash_reset_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def _memberships_for(user: User, db: Session) -> list[MembershipSummary]:
    from app.permissions import membership_permissions

    rows = list(
        db.execute(
            select(Membership, Tenant)
            .join(Tenant, Tenant.id == Membership.tenant_id)
            .where(
                Membership.user_id == user.id,
                Membership.status == MembershipStatus.ACTIVE,
                Tenant.status == TenantStatus.ACTIVE,
            )
            .order_by(Tenant.slug.asc())
        ).all()
    )
    summaries = [
        MembershipSummary(
            tenant_slug=tenant.slug,
            tenant_name=tenant.display_name,
            role=membership.role,
            permissions=sorted(membership_permissions(db, membership)),
            workforce_type=(membership.workforce_type or "CLIENT").upper(),
        )
        for membership, tenant in rows
    ]
    students = list(
        db.scalars(
            select(Membership).where(
                Membership.user_id == user.id,
                Membership.status == MembershipStatus.ACTIVE,
                Membership.tenant_id.is_(None),
                Membership.workforce_type == "STUDENT",
            )
        ).all()
    )
    for membership in students:
        summaries.append(
            MembershipSummary(
                tenant_slug=None,
                tenant_name=None,
                role=membership.role,
                permissions=sorted(membership_permissions(db, membership)),
                workforce_type="STUDENT",
            )
        )
    return summaries


HOST_PASSWORD_OPERATION = "super_admin.host_password"


def _host_password_key(user: User, settings: Settings) -> str:
    """Slow, salted fingerprint, so the stored record can't be used to guess the password."""
    return hashlib.pbkdf2_hmac(
        "sha256",
        settings.super_admin_password.encode("utf-8"),
        f"{HOST_PASSWORD_OPERATION}:{user.id}".encode("utf-8"),
        390_000,
    ).hex()


def _expire_reset_links(db: Session, user: User) -> None:
    now = datetime.now(UTC)
    for row in db.scalars(
        select(PasswordResetToken).where(
            PasswordResetToken.user_id == user.id,
            PasswordResetToken.used_at.is_(None),
        )
    ).all():
        row.used_at = now


def _apply_host_password(db: Session, user: User, settings: Settings) -> bool:
    """Apply each WORKFORCE_SUPER_ADMIN_PASSWORD value once, so later resets last.

    A value that was never used before is the owner's way back in. The first run on an
    existing account only records the value, because the stored password is the current one.
    Returns whether anything changed.
    """
    key = _host_password_key(user, settings)
    used = set(
        db.scalars(
            select(IdempotencyKey.key).where(
                IdempotencyKey.actor_id == user.id,
                IdempotencyKey.operation == HOST_PASSWORD_OPERATION,
            )
        ).all()
    )
    if key in used and user.password_hash:
        return False
    if used or not user.password_hash:
        user.password_hash = hash_password(settings.super_admin_password)
        _expire_reset_links(db, user)
    if key not in used:
        db.add(
            IdempotencyKey(
                actor_id=user.id,
                operation=HOST_PASSWORD_OPERATION,
                key=key,
                resource_id=str(user.id),
            )
        )
    return True


def ensure_super_admin(db: Session, settings: Settings) -> User:
    email = settings.super_admin_email.strip().lower()
    user = db.scalar(select(User).where(User.email == email))
    if user is None:
        user = User(
            email=email,
            display_name=settings.super_admin_name,
            email_verified=True,
        )
        db.add(user)
        db.flush()
    changed = _apply_host_password(db, user, settings)
    if not user.display_name:
        user.display_name = settings.super_admin_name
        changed = True
    if not user.email_verified:
        user.email_verified = True
        changed = True
    if changed:
        try:
            db.commit()
        except IntegrityError:
            # Another request recorded the same value first.
            db.rollback()
            return db.scalars(select(User).where(User.email == email)).one()
        db.refresh(user)
    return user


def _login_result(user: User, settings: Settings, db: Session) -> LoginResult:
    actor = Actor(user=user, is_platform_admin=user.email.lower() in settings.admin_email_set)
    summaries = _memberships_for(user, db)
    # Platform admins stay credentials-scoped: never activate a tenant membership
    # into the session chrome (that was expanding the full company ops nav).
    primary = None if actor.is_platform_admin else (summaries[0] if summaries else None)
    token = issue_session_token(
        email=user.email,
        secret=settings.session_secret,
        ttl_seconds=settings.session_ttl_hours * 3600,
    )
    return LoginResult(
        email=user.email,
        display_name=user.display_name,
        persona=persona_from_actor(
            actor,
            primary.role if primary else None,
            list(primary.permissions) if primary else [],
        ),
        is_platform_admin=actor.is_platform_admin,
        tenant_slug=primary.tenant_slug if primary else None,
        membership_role=primary.role if primary else None,
        permissions=list(primary.permissions) if primary else [],
        workforce_type=primary.workforce_type if primary else None,
        memberships=[] if actor.is_platform_admin else summaries,
        access_token=token,
        app_name=settings.app_name,
    )


@router.get("/status")
def auth_status(
    settings: Settings = Depends(get_settings),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    ensure_super_admin(db, settings)
    return {
        "app_name": settings.app_name,
        "mode": settings.environment,
        "demo_credentials_available": False,
        "password_login": True,
        "forgot_password": True,
        "staff_invites": True,
        "super_admin_email": settings.super_admin_email,
        "dev_header_compat": settings.dev_auth_enabled,
    }


@router.post("/login", response_model=LoginResult)
def login(
    payload: LoginRequest,
    settings: Settings = Depends(get_settings),
    db: Session = Depends(get_db),
) -> LoginResult:
    ensure_super_admin(db, settings)
    login_limiter.check(f"login:{payload.email}")
    user = db.scalar(select(User).where(User.email == payload.email))
    if user is None or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )
    # BUG-02: blocked (DISABLED) memberships must not produce an empty company session.
    is_platform_admin = user.email.lower() in settings.admin_email_set
    if not is_platform_admin:
        active = db.scalar(
            select(Membership.id).where(
                Membership.user_id == user.id,
                Membership.status == MembershipStatus.ACTIVE,
            ).limit(1)
        )
        if active is None:
            blocked = db.scalar(
                select(Membership.id).where(
                    Membership.user_id == user.id,
                    Membership.status == MembershipStatus.DISABLED,
                ).limit(1)
            )
            if blocked is not None:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="This account is blocked. Contact your company administrator.",
                )
            invited = db.scalar(
                select(Membership.id).where(
                    Membership.user_id == user.id,
                    Membership.status == MembershipStatus.INVITED,
                ).limit(1)
            )
            if invited is not None:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=(
                        "This invitation is still pending. "
                        "Open the invitation link to finish setup."
                    ),
                )
    return _login_result(user, settings, db)


# Backward-compatible alias used by older frontend builds during transition.
@router.post("/dev-login", response_model=LoginResult, include_in_schema=False)
def legacy_login(
    payload: LoginRequest,
    settings: Settings = Depends(get_settings),
    db: Session = Depends(get_db),
) -> LoginResult:
    return login(payload, settings, db)


@router.get("/me", response_model=LoginResult)
def auth_me(
    actor: Actor = Depends(get_actor),
    settings: Settings = Depends(get_settings),
    db: Session = Depends(get_db),
) -> LoginResult:
    return _login_result(actor.user, settings, db)


@router.post("/set-password", response_model=LoginResult)
def set_password(
    payload: SetPasswordRequest,
    actor: Actor = Depends(get_actor),
    settings: Settings = Depends(get_settings),
    db: Session = Depends(get_db),
) -> LoginResult:
    actor.user.password_hash = hash_password(payload.password)
    if payload.display_name:
        actor.user.display_name = payload.display_name.strip()
    db.commit()
    db.refresh(actor.user)
    return _login_result(actor.user, settings, db)


@router.post("/forgot-password")
def forgot_password(
    payload: ForgotPasswordRequest,
    settings: Settings = Depends(get_settings),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """Always returns the same message so callers cannot probe for account existence."""
    forgot_password_limiter.check(f"forgot:{payload.email}")
    message = (
        "If an account exists for that email, a password reset link has been sent. "
        "The link expires soon."
    )
    user = db.scalar(select(User).where(User.email == payload.email))
    if user is None or not user.password_hash:
        return {"status": "ok", "message": message}

    now = datetime.now(UTC)
    _expire_reset_links(db, user)

    raw_token = secrets.token_urlsafe(32)
    db.add(
        PasswordResetToken(
            user_id=user.id,
            email=user.email,
            token_hash=_hash_reset_token(raw_token),
            expires_at=now + timedelta(hours=settings.password_reset_ttl_hours),
        )
    )
    db.commit()

    reset_url = f"{settings.frontend_url.rstrip('/')}/reset-password/{raw_token}"
    Mailer(settings).send(
        Mail(
            recipient=user.email,
            subject=f"Reset your {settings.app_name} password",
            text=(
                f"We received a request to reset your {settings.app_name} password.\n\n"
                f"Open this one-time link within {settings.password_reset_ttl_hours} hours:\n\n"
                f"{reset_url}\n\n"
                "If you did not request this, you can ignore this email."
            ),
        )
    )
    return {"status": "ok", "message": message}


@router.post("/reset-password", response_model=LoginResult)
def reset_password(
    payload: ResetPasswordRequest,
    settings: Settings = Depends(get_settings),
    db: Session = Depends(get_db),
) -> LoginResult:
    token_hash = _hash_reset_token(payload.token.strip())
    reset = db.scalar(select(PasswordResetToken).where(PasswordResetToken.token_hash == token_hash))
    now = datetime.now(UTC)
    if (
        reset is None
        or reset.used_at is not None
        or reset.expires_at.replace(tzinfo=UTC) < now
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Reset link is invalid or expired",
        )
    user = db.get(User, reset.user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found")

    user.password_hash = hash_password(payload.password)
    reset.used_at = now
    for other in db.scalars(
        select(PasswordResetToken).where(
            PasswordResetToken.user_id == user.id,
            PasswordResetToken.used_at.is_(None),
            PasswordResetToken.id != reset.id,
        )
    ).all():
        other.used_at = now
    db.commit()
    db.refresh(user)
    return _login_result(user, settings, db)
