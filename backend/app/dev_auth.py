"""Local development login helpers aligned with seed demo users."""

from __future__ import annotations

from dataclasses import dataclass

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db
from app.models import Membership, MembershipStatus, Tenant, TenantStatus, User
from app.security import Actor, get_actor


@dataclass(frozen=True)
class DemoCredential:
    email: str
    password: str
    persona: str
    display_name: str


DEMO_CREDENTIALS: tuple[DemoCredential, ...] = (
    DemoCredential("admin@platform.local", "demo-admin", "platform_admin", "Platform Admin"),
    DemoCredential("owner@acme.local", "demo-owner", "company_admin", "Acme Demo Ltd Owner"),
    DemoCredential("avery.worker@example.com", "demo-employee", "employee", "Avery Worker"),
    DemoCredential(
        "client-reviewer@acme-demo.local",
        "demo-reviewer",
        "timesheet_reviewer",
        "Client Reviewer",
    ),
    DemoCredential(
        "approver@acme-demo.local",
        "demo-reviewer",
        "timesheet_reviewer",
        "Employer Approver",
    ),
    DemoCredential("finance@acme-demo.local", "demo-finance", "accounts", "Finance Manager"),
)

DEMO_PASSWORD_BY_EMAIL = {item.email: item for item in DEMO_CREDENTIALS}


class DevLoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=320)
    password: str = Field(min_length=4, max_length=128)
    persona: str | None = Field(default=None, max_length=40)

    @field_validator("email", mode="before")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        normalized = str(value).strip().lower()
        if "@" not in normalized:
            raise ValueError("Enter a valid email")
        return normalized


class MembershipSummary(BaseModel):
    tenant_slug: str
    tenant_name: str
    role: str


class DevLoginResult(BaseModel):
    email: str
    display_name: str
    persona: str
    is_platform_admin: bool
    tenant_slug: str | None = None
    membership_role: str | None = None
    memberships: list[MembershipSummary]


router = APIRouter(prefix="/api/v1/auth", tags=["authentication"])


@router.get("/status")
def auth_status(settings: Settings = Depends(get_settings)) -> dict[str, object]:
    return {
        "dev_auth_enabled": settings.dev_auth_enabled,
        "mode": "development" if settings.dev_auth_enabled else "production",
        "demo_credentials_available": settings.dev_auth_enabled,
    }


@router.post("/dev-login", response_model=DevLoginResult)
def dev_login(
    payload: DevLoginRequest,
    settings: Settings = Depends(get_settings),
    db: Session = Depends(get_db),
) -> DevLoginResult:
    if not settings.dev_auth_enabled:
        raise HTTPException(
            status_code=status.HTTP_501_NOT_IMPLEMENTED,
            detail="Development login is disabled",
        )

    email = payload.email
    demo = DEMO_PASSWORD_BY_EMAIL.get(email)
    if demo is None or demo.password != payload.password:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )
    if payload.persona and payload.persona != demo.persona:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account cannot sign in with the selected role",
        )

    user = db.scalar(select(User).where(User.email == email))
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Unknown development user — run the local seed first",
        )

    memberships = list(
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
        )
        for membership, tenant in memberships
    ]
    primary = summaries[0] if summaries else None
    return DevLoginResult(
        email=user.email,
        display_name=user.display_name or demo.display_name,
        persona=demo.persona,
        is_platform_admin=email in settings.admin_email_set,
        tenant_slug=primary.tenant_slug if primary else None,
        membership_role=primary.role if primary else None,
        memberships=summaries,
    )


@router.get("/me", response_model=DevLoginResult)
def auth_me(
    actor: Actor = Depends(get_actor),
    settings: Settings = Depends(get_settings),
    db: Session = Depends(get_db),
) -> DevLoginResult:
    email = actor.user.email.lower()
    demo = DEMO_PASSWORD_BY_EMAIL.get(email)
    memberships = list(
        db.execute(
            select(Membership, Tenant)
            .join(Tenant, Tenant.id == Membership.tenant_id)
            .where(
                Membership.user_id == actor.user.id,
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
        )
        for membership, tenant in memberships
    ]
    primary = summaries[0] if summaries else None
    persona = demo.persona if demo else ("platform_admin" if actor.is_platform_admin else "company_admin")
    return DevLoginResult(
        email=actor.user.email,
        display_name=actor.user.display_name,
        persona=persona,
        is_platform_admin=actor.is_platform_admin,
        tenant_slug=primary.tenant_slug if primary else None,
        membership_role=primary.role if primary else None,
        memberships=summaries,
    )
