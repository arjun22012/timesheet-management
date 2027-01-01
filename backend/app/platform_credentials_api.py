"""Platform super-admin credential directory across all tenants."""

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
from app.mail import Mail, Mailer
from app.document_storage import delete_object_key
from app.models import (
    AuditEvent,
    ExcelTimesheet,
    Invitation,
    Membership,
    MembershipStatus,
    OutboxEvent,
    Tenant,
    TenantRole,
    TenantStatus,
    User,
)
from app.passwords import hash_password, require_password_policy
from app.permissions import ELEVATED_ROLE_CODES, effective_membership_role
from app.roles import ensure_system_roles, resolve_tenant_role
from app.schemas import US_EIN_PATTERN, normalize_ein
from app.security import Actor, require_platform_admin
from app.services import reserve_slug, slug_from_ein
from app.staff_api import member_permissions, member_role_label

router = APIRouter(prefix="/api/v1/platform", tags=["platform credentials"])


def _active_elevated_count(
    db: Session,
    tenant_id: uuid.UUID,
    *,
    exclude_membership_id: uuid.UUID | None = None,
) -> int:
    """GAP-04: count active company admins / operations managers on a tenant."""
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


def _guard_last_elevated_admin(db: Session, membership: Membership) -> None:
    if membership.role not in ELEVATED_ROLE_CODES:
        return
    if membership.status != MembershipStatus.ACTIVE:
        return
    if membership.tenant_id is None:
        return
    if _active_elevated_count(db, membership.tenant_id, exclude_membership_id=membership.id) == 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "Cannot remove or block the last active Company Administrator "
                "or Operations Manager for this company"
            ),
        )


def _emails_equal(left: str, right: str) -> bool:
    return left.strip().lower() == right.strip().lower()


def _user_membership_count(db: Session, user_id: uuid.UUID) -> int:
    return int(
        db.scalar(
            select(func.count()).select_from(Membership).where(Membership.user_id == user_id)
        )
        or 0
    )


def _find_email_owner(
    db: Session,
    email: str,
    *,
    exclude_user_id: uuid.UUID | None = None,
) -> User | None:
    query = select(User).where(func.lower(User.email) == email.strip().lower())
    if exclude_user_id is not None:
        query = query.where(User.id != exclude_user_id)
    return db.scalar(query)


def _release_login_email(user: User) -> None:
    """Free a unique email slot for orphaned / deleted logins (keeps audit FKs)."""
    user.email = f"released+{user.id.hex}@invalid.local"
    user.password_hash = None
    user.email_verified = False


def _ensure_email_available(
    db: Session,
    email: str,
    *,
    for_user_id: uuid.UUID,
    settings: Settings,
) -> None:
    """Block only real collisions; reclaim orphaned login rows that still hold the address."""
    conflict = _find_email_owner(db, email, exclude_user_id=for_user_id)
    if conflict is None:
        return
    # Releasing the superadmin login would recreate it with the password on the host.
    is_platform_login = conflict.email.lower() in settings.admin_email_set
    if not is_platform_login and _user_membership_count(db, conflict.id) == 0:
        _release_login_email(conflict)
        db.flush()
        return
    raise HTTPException(
        status_code=409,
        detail="Another login already uses that email address",
    )


def _revoke_pending_invitations(
    db: Session,
    tenant_id: uuid.UUID | None,
    *emails: str,
) -> int:
    """Drop unused invite tokens for the given addresses on this tenant."""
    cleaned = {email.strip().lower() for email in emails if email and email.strip()}
    if not cleaned:
        return 0
    tenant_match = (
        Invitation.tenant_id.is_(None) if tenant_id is None else Invitation.tenant_id == tenant_id
    )
    pending = list(
        db.scalars(
            select(Invitation).where(
                tenant_match,
                func.lower(Invitation.email).in_(tuple(cleaned)),
                Invitation.accepted_at.is_(None),
            )
        ).all()
    )
    for invitation in pending:
        db.delete(invitation)
    return len(pending)


def _issue_platform_invite(
    db: Session,
    *,
    tenant: Tenant,
    user: User,
    role: str,
    settings: Settings,
    event_type: str,
    dedupe_prefix: str,
    subject_prefix: str = "Join",
) -> tuple[str, bool, str | None]:
    """Create a fresh invite token and deliver mail to the user's current email."""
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
            event_type=event_type,
            payload={
                "email": user.email,
                "tenant_slug": tenant.slug,
                "role": role,
                "token": raw_token,
            },
            deduplication_key=f"{dedupe_prefix}:{invitation.id}",
        )
    )
    invite_url = f"{settings.frontend_url.rstrip('/')}/invitations/{raw_token}"
    role_label = role.replace("_", " ").title()
    delivery = Mailer(settings).deliver(
        Mail(
            recipient=user.email,
            subject=f"{subject_prefix} {tenant.display_name} on {settings.app_name}",
            text=(
                f"You were invited as {role_label} for {tenant.display_name}.\n\n"
                f"Set your password using this one-time link "
                f"(expires in {settings.invitation_ttl_hours} hours):\n\n"
                f"{invite_url}\n"
            ),
        )
    )
    return invite_url, delivery.sent, delivery.error


class PlatformTenantRead(BaseModel):
    id: uuid.UUID
    slug: str
    legal_name: str
    display_name: str
    ein: str | None
    status: str


class PlatformTenantCreate(BaseModel):
    """Manual company bootstrap for platform super admins (no public apply flow)."""

    legal_name: str = Field(min_length=2, max_length=200)
    display_name: str = Field(min_length=2, max_length=200)
    ein: str = Field(min_length=9, max_length=20)
    slug: str | None = Field(default=None, min_length=3, max_length=63)
    timezone: str = Field(default="America/New_York", min_length=3, max_length=64)
    locale: str = Field(default="en-US", min_length=2, max_length=16)
    currency: str = Field(default="USD", min_length=3, max_length=3)
    admin_email: EmailStr | None = None
    admin_display_name: str = Field(min_length=2, max_length=160)
    admin_password: str | None = Field(default=None, min_length=8, max_length=200)
    send_invite: bool = True

    @field_validator("legal_name", "display_name", "admin_display_name", mode="before")
    @classmethod
    def normalize_text(cls, value: object) -> object:
        if value is None:
            return value
        return " ".join(str(value).split())

    @field_validator("ein", mode="before")
    @classmethod
    def normalize_ein_value(cls, value: object) -> str:
        normalized = normalize_ein(str(value or ""))
        if not US_EIN_PATTERN.fullmatch(normalized):
            raise ValueError("Enter EIN as XX-XXXXXXX")
        return normalized

    @field_validator("slug", mode="before")
    @classmethod
    def normalize_slug(cls, value: object) -> object:
        if value is None or value == "":
            return None
        return str(value).strip().lower()

    @field_validator("admin_email", mode="before")
    @classmethod
    def normalize_email(cls, value: object) -> object:
        if value is None or value == "":
            return None
        return str(value).strip().lower()

    @field_validator("admin_password")
    @classmethod
    def check_admin_password(cls, value: str | None) -> str | None:
        if value is None or value == "":
            return None
        return require_password_policy(value)

    @field_validator("currency", mode="after")
    @classmethod
    def uppercase_currency(cls, value: str) -> str:
        return value.strip().upper()

    @field_validator("locale", mode="before")
    @classmethod
    def normalize_locale(cls, value: object) -> str:
        return str(value).strip() or "en-US"


class PlatformTenantUpdate(BaseModel):
    """R5: super admin can change company name, display name, and EIN after register."""

    legal_name: str | None = Field(default=None, min_length=2, max_length=200)
    display_name: str | None = Field(default=None, min_length=2, max_length=200)
    ein: str | None = Field(default=None, min_length=9, max_length=20)

    @field_validator("legal_name", "display_name", mode="before")
    @classmethod
    def normalize_text(cls, value: object) -> object:
        if value is None:
            return value
        return " ".join(str(value).split())

    @field_validator("ein", mode="before")
    @classmethod
    def normalize_ein_value(cls, value: object) -> object:
        if value is None or value == "":
            return None
        normalized = normalize_ein(str(value))
        if not US_EIN_PATTERN.fullmatch(normalized):
            raise ValueError("Enter EIN as XX-XXXXXXX")
        return normalized


class PlatformCredentialRead(BaseModel):
    membership_id: uuid.UUID
    tenant_id: uuid.UUID | None = None
    tenant_slug: str | None = None
    tenant_name: str | None = None
    user_id: uuid.UUID
    email: str
    display_name: str
    role: str
    status: str
    has_password: bool
    invited_at: datetime
    accepted_at: datetime | None
    # Newest unused link of a pending invitation; empty when there is no link to use.
    invitation_expires_at: datetime | None = None
    workforce_type: str = "CLIENT"
    role_label: str
    permissions: list[str]


class PlatformCredentialCreate(BaseModel):
    tenant_slug: str = Field(min_length=2, max_length=80)
    email: EmailStr
    display_name: str = Field(min_length=2, max_length=160)
    role: str = Field(min_length=2, max_length=40)
    password: str | None = Field(default=None, min_length=8, max_length=200)
    send_invite: bool = True

    @field_validator("email", mode="before")
    @classmethod
    def normalize_email(cls, value: object) -> str:
        return str(value).strip().lower()

    @field_validator("display_name", mode="before")
    @classmethod
    def normalize_name(cls, value: object) -> str:
        return " ".join(str(value).split())

    @field_validator("tenant_slug", mode="before")
    @classmethod
    def normalize_slug(cls, value: object) -> str:
        return str(value).strip().lower()

    @field_validator("password")
    @classmethod
    def check_password(cls, value: str | None) -> str | None:
        if value is None or value == "":
            return None
        return require_password_policy(value)

    @field_validator("role", mode="after")
    @classmethod
    def normalize_role(cls, value: str) -> str:
        return value.strip().upper().replace(" ", "_").replace("-", "_")


class PlatformCredentialUpdate(BaseModel):
    display_name: str | None = Field(default=None, min_length=2, max_length=160)
    email: EmailStr | None = None
    role: str | None = Field(default=None, min_length=2, max_length=40)
    status: str | None = Field(default=None, min_length=2, max_length=20)
    password: str | None = Field(default=None, min_length=8, max_length=200)

    @field_validator("display_name", mode="before")
    @classmethod
    def normalize_name(cls, value: object) -> object:
        if value is None:
            return value
        return " ".join(str(value).split())

    @field_validator("password")
    @classmethod
    def check_password(cls, value: str | None) -> str | None:
        if value is None or value == "":
            return None
        return require_password_policy(value)

    @field_validator("email", mode="before")
    @classmethod
    def normalize_email(cls, value: object) -> object:
        if value is None:
            return value
        return str(value).strip().lower()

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


class PlatformCredentialWriteResult(BaseModel):
    membership_id: uuid.UUID
    email: str
    role: str
    status: str
    invite_url: str | None = None
    email_sent: bool | None = None
    email_error: str | None = None


class PlatformTenantCreateResult(BaseModel):
    tenant: PlatformTenantRead
    credential: PlatformCredentialWriteResult | None = None


def _tenant_row(tenant: Tenant) -> PlatformTenantRead:
    return PlatformTenantRead(
        id=tenant.id,
        slug=tenant.slug,
        legal_name=tenant.legal_name,
        display_name=tenant.display_name,
        ein=tenant.ein,
        status=tenant.status.value,
    )


def _ein_conflict(db: Session, ein: str, *, exclude_id: uuid.UUID | None = None) -> None:
    query = select(Tenant).where(Tenant.ein == ein)
    if exclude_id is not None:
        query = query.where(Tenant.id != exclude_id)
    if db.scalar(query) is not None:
        raise HTTPException(status_code=409, detail="A company with this EIN already exists")


def _pending_link_expiry(db: Session) -> dict[tuple[uuid.UUID | None, str], datetime]:
    """Latest unused invitation expiry per company and email address."""
    address = func.lower(Invitation.email)
    rows = db.execute(
        select(Invitation.tenant_id, address, func.max(Invitation.expires_at))
        .where(Invitation.accepted_at.is_(None))
        .group_by(Invitation.tenant_id, address)
    ).all()
    return {
        (tenant_id, email): expires if expires.tzinfo else expires.replace(tzinfo=UTC)
        for tenant_id, email, expires in rows
    }


def _credential_row(
    membership: Membership,
    user: User,
    tenant: Tenant | None,
    link_expires_at: datetime | None,
    roles: dict[uuid.UUID, TenantRole],
) -> PlatformCredentialRead:
    return PlatformCredentialRead(
        membership_id=membership.id,
        tenant_id=tenant.id if tenant is not None else None,
        tenant_slug=tenant.slug if tenant is not None else None,
        tenant_name=tenant.display_name if tenant is not None else None,
        user_id=user.id,
        email=user.email,
        display_name=user.display_name,
        role=membership.role,
        status=membership.status.value,
        has_password=bool(user.password_hash),
        invited_at=membership.invited_at,
        accepted_at=membership.accepted_at,
        invitation_expires_at=(
            link_expires_at if membership.status == MembershipStatus.INVITED else None
        ),
        workforce_type=(membership.workforce_type or "CLIENT").upper(),
        role_label=member_role_label(membership, roles.get(membership.custom_role_id)),
        permissions=member_permissions(membership, roles),
    )


@router.get("/tenants", response_model=list[PlatformTenantRead])
def list_platform_tenants(
    _: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
) -> list[PlatformTenantRead]:
    rows = db.scalars(select(Tenant).order_by(Tenant.display_name.asc())).all()
    return [_tenant_row(tenant) for tenant in rows]


@router.post(
    "/tenants",
    response_model=PlatformTenantCreateResult,
    status_code=status.HTTP_201_CREATED,
)
def create_platform_tenant(
    payload: PlatformTenantCreate,
    actor: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> PlatformTenantCreateResult:
    """Create a company from scratch (ACTIVE tenant + optional company admin)."""
    display_name = payload.display_name
    _ein_conflict(db, payload.ein)
    if payload.slug:
        existing = db.scalar(select(Tenant).where(Tenant.slug == payload.slug))
        if existing is not None:
            raise HTTPException(status_code=409, detail="Company slug already exists")
        slug = payload.slug
    else:
        slug = reserve_slug(db, display_name, preferred=slug_from_ein(payload.ein))

    wants_admin = payload.admin_email is not None
    if wants_admin and not payload.admin_display_name:
        raise HTTPException(
            status_code=422,
            detail="admin_display_name is required when provisioning a company admin",
        )
    if wants_admin and not payload.admin_password and not payload.send_invite:
        raise HTTPException(
            status_code=422,
            detail="Provide an admin password or enable send_invite",
        )

    tenant = Tenant(
        slug=slug,
        legal_name=payload.legal_name,
        display_name=display_name,
        ein=payload.ein,
        status=TenantStatus.ACTIVE,
        timezone=payload.timezone,
        locale=payload.locale,
        currency=payload.currency,
    )
    db.add(tenant)
    db.flush()
    set_tenant_context(db, str(tenant.id))
    ensure_system_roles(db, tenant.id)

    credential: PlatformCredentialWriteResult | None = None
    if wants_admin:
        assert payload.admin_email is not None
        assert payload.admin_display_name is not None
        admin_role = resolve_tenant_role(db, tenant.id, "COMPANY_ADMIN", require_active=True)
        membership_role = effective_membership_role(admin_role)

        user = db.scalar(select(User).where(User.email == payload.admin_email))
        if user is None:
            user = User(email=payload.admin_email, display_name=payload.admin_display_name)
            db.add(user)
            db.flush()
        else:
            user.display_name = payload.admin_display_name

        if payload.admin_password:
            user.password_hash = hash_password(payload.admin_password)
            user.email_verified = True

        membership = Membership(
            tenant_id=tenant.id,
            user_id=user.id,
            role=membership_role,
            custom_role_id=admin_role.id,
            status=MembershipStatus.ACTIVE if payload.admin_password else MembershipStatus.INVITED,
        )
        if payload.admin_password:
            membership.accepted_at = datetime.now(UTC)
        db.add(membership)
        db.flush()

        invite_url: str | None = None
        email_sent: bool | None = None
        email_error: str | None = None
        if not payload.admin_password and payload.send_invite:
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
                        "role": "COMPANY_ADMIN",
                        "token": raw_token,
                    },
                    deduplication_key=f"platform-tenant-admin-invite:{invitation.id}",
                )
            )
            invite_url = f"{settings.frontend_url.rstrip('/')}/invitations/{raw_token}"
            delivery = Mailer(settings).deliver(
                Mail(
                    recipient=user.email,
                    subject=f"Join {tenant.display_name} on {settings.app_name}",
                    text=(
                        f"You were provisioned as Company Administrator "
                        f"for {tenant.display_name}.\n\n"
                        f"Set your password using this one-time link "
                        f"(expires in {settings.invitation_ttl_hours} hours):\n\n"
                        f"{invite_url}\n"
                    ),
                )
            )
            email_sent = delivery.sent
            email_error = delivery.error

        credential = PlatformCredentialWriteResult(
            membership_id=membership.id,
            email=user.email,
            role=membership.role,
            status=membership.status.value,
            invite_url=invite_url,
            email_sent=email_sent,
            email_error=email_error,
        )

    db.add(
        AuditEvent(
            tenant_id=tenant.id,
            actor_id=actor.user.id,
            action="platform.tenant.create",
            resource_type="tenant",
            resource_id=str(tenant.id),
            reason="manual create",
        )
    )
    db.commit()
    db.refresh(tenant)
    return PlatformTenantCreateResult(
        tenant=_tenant_row(tenant),
        credential=credential,
    )


@router.patch("/tenants/{tenant_id}", response_model=PlatformTenantRead)
def update_platform_tenant(
    tenant_id: uuid.UUID,
    payload: PlatformTenantUpdate,
    actor: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
) -> PlatformTenantRead:
    tenant = db.get(Tenant, tenant_id)
    if tenant is None:
        raise HTTPException(status_code=404, detail="Company not found")
    set_tenant_context(db, str(tenant.id))
    if payload.legal_name is not None:
        tenant.legal_name = payload.legal_name
    if payload.display_name is not None:
        tenant.display_name = payload.display_name
    if payload.ein is not None:
        _ein_conflict(db, payload.ein, exclude_id=tenant.id)
        tenant.ein = payload.ein
    db.add(
        AuditEvent(
            tenant_id=tenant.id,
            actor_id=actor.user.id,
            action="platform.tenant.update",
            resource_type="tenant",
            resource_id=str(tenant.id),
            reason="manual update",
        )
    )
    db.commit()
    db.refresh(tenant)
    return _tenant_row(tenant)


@router.get("/credentials", response_model=list[PlatformCredentialRead])
def list_platform_credentials(
    _: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
) -> list[PlatformCredentialRead]:
    rows = db.execute(
        select(Membership, User, Tenant)
        .join(User, User.id == Membership.user_id)
        .outerjoin(Tenant, Tenant.id == Membership.tenant_id)
        .order_by(Tenant.slug.asc(), Membership.invited_at.desc())
    ).all()
    expiry = _pending_link_expiry(db)
    roles = {role.id: role for role in db.scalars(select(TenantRole))}
    return [
        _credential_row(
            membership,
            user,
            tenant,
            expiry.get((tenant.id if tenant is not None else None, user.email.lower())),
            roles,
        )
        for membership, user, tenant in rows
        if tenant is not None
        or (
            membership.tenant_id is None
            and (membership.workforce_type or "").upper() == "STUDENT"
        )
    ]


@router.post(
    "/credentials",
    response_model=PlatformCredentialWriteResult,
    status_code=status.HTTP_201_CREATED,
)
def create_platform_credential(
    payload: PlatformCredentialCreate,
    actor: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> PlatformCredentialWriteResult:
    tenant = db.scalar(select(Tenant).where(Tenant.slug == payload.tenant_slug))
    if tenant is None:
        raise HTTPException(status_code=404, detail="Tenant not found")
    if tenant.status == TenantStatus.SUSPENDED:
        raise HTTPException(status_code=409, detail="Tenant is suspended")

    set_tenant_context(db, str(tenant.id))
    ensure_system_roles(db, tenant.id)
    role_code = payload.role.strip().upper()
    if role_code not in ELEVATED_ROLE_CODES:
        raise HTTPException(
            status_code=422,
            detail="Platform credentials may only assign Company Administrator or Operations Manager",
        )
    try:
        tenant_role = resolve_tenant_role(db, tenant.id, role_code, require_active=True)
    except LookupError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    membership_role = effective_membership_role(tenant_role)

    user = db.scalar(select(User).where(User.email == payload.email))
    if user is None:
        user = User(email=payload.email, display_name=payload.display_name)
        db.add(user)
        db.flush()
    else:
        user.display_name = payload.display_name

    if payload.password:
        user.password_hash = hash_password(payload.password)
        user.email_verified = True

    membership = db.scalar(
        select(Membership).where(
            Membership.tenant_id == tenant.id,
            Membership.user_id == user.id,
        )
    )
    if membership is not None and membership.status == MembershipStatus.ACTIVE:
        raise HTTPException(
            status_code=409,
            detail="This email already has an active membership in the company",
        )
    if membership is None:
        membership = Membership(
            tenant_id=tenant.id,
            user_id=user.id,
            role=membership_role,
            custom_role_id=tenant_role.id,
            status=MembershipStatus.ACTIVE if payload.password else MembershipStatus.INVITED,
        )
        if payload.password:
            membership.accepted_at = datetime.now(UTC)
        db.add(membership)
        db.flush()
    else:
        # BUG-03: re-provisioning a DISABLED/INVITED row via invite must not stay DISABLED.
        membership.role = membership_role
        membership.custom_role_id = tenant_role.id
        if payload.password:
            membership.status = MembershipStatus.ACTIVE
            membership.accepted_at = datetime.now(UTC)
        elif payload.send_invite:
            membership.status = MembershipStatus.INVITED

    invite_url: str | None = None
    email_sent: bool | None = None
    email_error: str | None = None
    if not payload.password and payload.send_invite:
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
                    "role": payload.role,
                    "token": raw_token,
                },
                deduplication_key=f"platform-credential-invite:{invitation.id}",
            )
        )
        invite_url = f"{settings.frontend_url.rstrip('/')}/invitations/{raw_token}"
        delivery = Mailer(settings).deliver(
            Mail(
                recipient=user.email,
                subject=f"Join {tenant.display_name} on {settings.app_name}",
                text=(
                    f"You were provisioned as {payload.role.replace('_', ' ').title()} "
                    f"for {tenant.display_name}.\n\n"
                    f"Set your password using this one-time link "
                    f"(expires in {settings.invitation_ttl_hours} hours):\n\n"
                    f"{invite_url}\n"
                ),
            )
        )
        email_sent = delivery.sent
        email_error = delivery.error

    db.add(
        AuditEvent(
            tenant_id=tenant.id,
            actor_id=actor.user.id,
            action="platform.credential.create",
            resource_type="membership",
            resource_id=str(membership.id),
            reason=payload.role,
        )
    )
    db.commit()
    db.refresh(membership)
    return PlatformCredentialWriteResult(
        membership_id=membership.id,
        email=user.email,
        role=membership.role,
        status=membership.status.value,
        invite_url=invite_url,
        email_sent=email_sent,
        email_error=email_error,
    )


@router.patch("/credentials/{membership_id}", response_model=PlatformCredentialWriteResult)
def update_platform_credential(
    membership_id: uuid.UUID,
    payload: PlatformCredentialUpdate,
    actor: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> PlatformCredentialWriteResult:
    row = db.execute(
        select(Membership, User, Tenant)
        .join(User, User.id == Membership.user_id)
        .outerjoin(Tenant, Tenant.id == Membership.tenant_id)
        .where(Membership.id == membership_id)
    ).one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Credential not found")
    membership, user, tenant = row
    if tenant is None and (membership.workforce_type or "").upper() != "STUDENT":
        raise HTTPException(status_code=404, detail="Credential not found")
    if tenant is not None:
        set_tenant_context(db, str(tenant.id))

    previous_email = user.email
    previous_status = membership.status
    email_changed = False
    if payload.display_name is not None:
        user.display_name = payload.display_name
    if payload.email is not None and not _emails_equal(payload.email, user.email):
        if user.email.lower() in settings.admin_email_set:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "This is a superadmin login. "
                    "Its email is set on the server and can't be changed here."
                ),
            )
        _ensure_email_available(db, payload.email, for_user_id=user.id, settings=settings)
        # Stale invite tokens still point at the prior address and break accept/login.
        _revoke_pending_invitations(
            db, tenant.id if tenant is not None else None, previous_email, payload.email
        )
        user.email = payload.email.strip().lower()
        user.email_verified = True
        email_changed = True
    elif payload.email is not None and user.email != payload.email.strip().lower():
        # Same address, different casing — normalize without treating as a change.
        user.email = payload.email.strip().lower()
    if payload.role is not None and tenant is not None:
        ensure_system_roles(db, tenant.id)
        role_code = payload.role.strip().upper()
        # Preserve non-elevated / custom roles when left unchanged; only elevated
        # reassignment is allowed from the platform console.
        if role_code != membership.role:
            if role_code not in ELEVATED_ROLE_CODES:
                raise HTTPException(
                    status_code=422,
                    detail=(
                        "Platform credentials may only reassign Company Administrator "
                        "or Operations Manager"
                    ),
                )
            try:
                tenant_role = resolve_tenant_role(db, tenant.id, role_code, require_active=True)
            except LookupError as error:
                raise HTTPException(status_code=422, detail=str(error)) from error
            membership.role = effective_membership_role(tenant_role)
            membership.custom_role_id = tenant_role.id
    if payload.status is not None:
        next_status = MembershipStatus(payload.status)
        if (
            next_status == MembershipStatus.DISABLED
            and membership.status == MembershipStatus.ACTIVE
        ):
            _guard_last_elevated_admin(db, membership)
        membership.status = next_status
        if membership.status == MembershipStatus.ACTIVE and membership.accepted_at is None:
            membership.accepted_at = datetime.now(UTC)
    if payload.password is not None:
        user.password_hash = hash_password(payload.password)
        user.email_verified = True
        if membership.status == MembershipStatus.INVITED:
            membership.status = MembershipStatus.ACTIVE
            membership.accepted_at = datetime.now(UTC)
    invite_url: str | None = None
    email_sent: bool | None = None
    email_error: str | None = None
    # After an email change, INVITED users need a fresh token mailed to the new address.
    if (
        email_changed
        and membership.status == MembershipStatus.INVITED
        and payload.password is None
        and tenant is not None
    ):
        invite_url, email_sent, email_error = _issue_platform_invite(
            db,
            tenant=tenant,
            user=user,
            role=membership.role,
            settings=settings,
            event_type="platform.credential.invite.email_change",
            dedupe_prefix="platform-credential-invite-email-change",
            subject_prefix="Updated invite for",
        )

    db.add(
        AuditEvent(
            tenant_id=tenant.id if tenant is not None else None,
            actor_id=actor.user.id,
            action="platform.credential.update",
            resource_type="membership",
            resource_id=str(membership.id),
            reason=(
                f"{membership.role};email_changed={email_changed}"
                if email_changed
                else membership.role
            ),
        )
    )
    db.commit()
    db.refresh(membership)
    if previous_status != MembershipStatus.ACTIVE and membership.status == MembershipStatus.ACTIVE:
        from app.worker_onboarding import finish_onboarding

        finish_onboarding(db, membership, actor.user.id)
    return PlatformCredentialWriteResult(
        membership_id=membership.id,
        email=user.email,
        role=membership.role,
        status=membership.status.value,
        invite_url=invite_url,
        email_sent=email_sent,
        email_error=email_error,
    )


@router.post("/credentials/{membership_id}/resend", response_model=PlatformCredentialWriteResult)
def resend_platform_credential_invite(
    membership_id: uuid.UUID,
    actor: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> PlatformCredentialWriteResult:
    row = db.execute(
        select(Membership, User, Tenant)
        .join(User, User.id == Membership.user_id)
        .outerjoin(Tenant, Tenant.id == Membership.tenant_id)
        .where(Membership.id == membership_id)
    ).one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Credential not found")
    membership, user, tenant = row
    if tenant is None and (membership.workforce_type or "").upper() != "STUDENT":
        raise HTTPException(status_code=404, detail="Credential not found")
    if tenant is not None:
        set_tenant_context(db, str(tenant.id))

    if membership.status != MembershipStatus.INVITED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Only pending invitations can be resent",
        )

    _revoke_pending_invitations(db, tenant.id if tenant is not None else None, user.email)
    if tenant is None:
        from app.student_invites import StudentInviteRequest, create_student_invitation

        result = create_student_invitation(
            db,
            actor=actor,
            payload=StudentInviteRequest(email=user.email, display_name=user.display_name),
            settings=settings,
        )
        return PlatformCredentialWriteResult(
            membership_id=membership.id,
            email=user.email,
            role=membership.role,
            status=membership.status.value,
            invite_url=result.invite_url,
            email_sent=result.email_sent,
            email_error=result.email_error,
        )
    invite_url, email_sent, email_error = _issue_platform_invite(
        db,
        tenant=tenant,
        user=user,
        role=membership.role,
        settings=settings,
        event_type="platform.credential.invite.resend",
        dedupe_prefix="platform-credential-invite-resend",
        subject_prefix="Reminder: join",
    )
    db.add(
        AuditEvent(
            tenant_id=tenant.id,
            actor_id=actor.user.id,
            action="platform.credential.invite.resend",
            resource_type="membership",
            resource_id=str(membership.id),
            reason=membership.role,
        )
    )
    db.commit()
    db.refresh(membership)
    return PlatformCredentialWriteResult(
        membership_id=membership.id,
        email=user.email,
        role=membership.role,
        status=membership.status.value,
        invite_url=invite_url,
        email_sent=email_sent,
        email_error=email_error,
    )


@router.delete("/credentials/{membership_id}", response_model=PlatformCredentialWriteResult)
def delete_platform_credential(
    membership_id: uuid.UUID,
    actor: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> PlatformCredentialWriteResult:
    row = db.execute(
        select(Membership, User, Tenant)
        .join(User, User.id == Membership.user_id)
        .outerjoin(Tenant, Tenant.id == Membership.tenant_id)
        .where(Membership.id == membership_id)
    ).one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Credential not found")
    membership, user, tenant = row
    if tenant is None and (membership.workforce_type or "").upper() != "STUDENT":
        raise HTTPException(status_code=404, detail="Credential not found")
    if tenant is not None:
        set_tenant_context(db, str(tenant.id))
    _guard_last_elevated_admin(db, membership)

    email = user.email
    role = membership.role
    status_value = membership.status.value
    remaining = db.scalars(
        select(Membership).where(
            Membership.user_id == user.id,
            Membership.id != membership.id,
        )
    ).all()
    excel_rows = list(
        db.scalars(select(ExcelTimesheet).where(ExcelTimesheet.membership_id == membership.id)).all()
    )
    excel_keys = [row.object_key for row in excel_rows]
    for excel_row in excel_rows:
        db.delete(excel_row)
    db.delete(membership)
    if not remaining and user.email.lower() not in settings.admin_email_set:
        # Free the unique email so another credential can reuse the address.
        _release_login_email(user)

    db.add(
        AuditEvent(
            tenant_id=tenant.id if tenant is not None else None,
            actor_id=actor.user.id,
            action="platform.credential.delete",
            resource_type="membership",
            resource_id=str(membership_id),
            reason=role,
        )
    )
    db.commit()
    for object_key in excel_keys:
        delete_object_key(object_key, settings)
    return PlatformCredentialWriteResult(
        membership_id=membership_id,
        email=email,
        role=role,
        status=status_value,
    )
