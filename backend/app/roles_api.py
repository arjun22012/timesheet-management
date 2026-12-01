"""Company-admin CRUD for tenant-configurable roles."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db, set_tenant_context
from app.models import AuditEvent, Membership, TenantRole
from app.roles import (
    BASE_ROLE_CODES,
    ROLE_CODE_PATTERN,
    ensure_system_roles,
)
from app.security import Actor, get_actor, resolve_tenant

router = APIRouter(prefix="/api/v1/t/{tenant_slug}/roles", tags=["tenant roles"])

MANAGER_ROLES = {"COMPANY_ADMIN"}


class TenantRoleCreate(BaseModel):
    code: str = Field(min_length=2, max_length=40)
    display_name: str = Field(min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    base_role: str = Field(min_length=2, max_length=40)

    @field_validator("code", mode="after")
    @classmethod
    def normalize_code(cls, value: str) -> str:
        code = value.strip().upper().replace(" ", "_").replace("-", "_")
        if not ROLE_CODE_PATTERN.fullmatch(code):
            raise ValueError(
                "code must start with a letter and use only A-Z, 0-9, or underscore"
            )
        return code

    @field_validator("display_name", "description", mode="before")
    @classmethod
    def normalize_text(cls, value: object) -> object:
        if value is None:
            return value
        return " ".join(str(value).split())

    @field_validator("base_role", mode="after")
    @classmethod
    def normalize_base(cls, value: str) -> str:
        base = value.strip().upper()
        if base not in BASE_ROLE_CODES:
            raise ValueError("base_role must be one of: " + ", ".join(sorted(BASE_ROLE_CODES)))
        return base


class TenantRoleUpdate(BaseModel):
    display_name: str | None = Field(default=None, min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    base_role: str | None = Field(default=None, min_length=2, max_length=40)
    is_active: bool | None = None

    @field_validator("display_name", "description", mode="before")
    @classmethod
    def normalize_text(cls, value: object) -> object:
        if value is None:
            return value
        return " ".join(str(value).split())

    @field_validator("base_role", mode="after")
    @classmethod
    def normalize_base(cls, value: str | None) -> str | None:
        if value is None:
            return None
        base = value.strip().upper()
        if base not in BASE_ROLE_CODES:
            raise ValueError("base_role must be one of: " + ", ".join(sorted(BASE_ROLE_CODES)))
        return base


class TenantRoleRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    code: str
    display_name: str
    description: str | None
    base_role: str
    is_system: bool
    is_active: bool
    created_at: datetime
    updated_at: datetime


def _require_manager(role: str) -> None:
    if role not in MANAGER_ROLES:
        raise HTTPException(
            status_code=403,
            detail="Role management requires a company administrator role",
        )


def _to_read(row: TenantRole) -> TenantRoleRead:
    return TenantRoleRead(
        id=row.id,
        code=row.code,
        display_name=row.display_name,
        description=row.description,
        base_role=row.base_role,
        is_system=row.is_system,
        is_active=row.is_active,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


@router.get("", response_model=list[TenantRoleRead])
def list_roles(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[TenantRoleRead]:
    context = resolve_tenant(tenant_slug, actor, db)
    _require_manager(context.membership.role)
    set_tenant_context(db, str(context.tenant.id))
    ensure_system_roles(db, context.tenant.id)
    db.commit()
    rows = db.scalars(
        select(TenantRole)
        .where(TenantRole.tenant_id == context.tenant.id)
        .order_by(TenantRole.is_system.desc(), TenantRole.display_name.asc())
    ).all()
    return [_to_read(row) for row in rows]


@router.post("", response_model=TenantRoleRead, status_code=status.HTTP_201_CREATED)
def create_role(
    tenant_slug: str,
    payload: TenantRoleCreate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> TenantRoleRead:
    context = resolve_tenant(tenant_slug, actor, db)
    _require_manager(context.membership.role)
    set_tenant_context(db, str(context.tenant.id))
    ensure_system_roles(db, context.tenant.id)

    if payload.code in BASE_ROLE_CODES:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Built-in role codes are reserved; choose a different code",
        )
    existing = db.scalar(
        select(TenantRole).where(
            TenantRole.tenant_id == context.tenant.id,
            TenantRole.code == payload.code,
        )
    )
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Role code {payload.code} already exists",
        )

    now = datetime.now(UTC)
    row = TenantRole(
        tenant_id=context.tenant.id,
        code=payload.code,
        display_name=payload.display_name,
        description=payload.description,
        base_role=payload.base_role,
        is_system=False,
        is_active=True,
        created_at=now,
        updated_at=now,
    )
    db.add(row)
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="role.create",
            resource_type="tenant_role",
            resource_id=str(row.id),
            reason=payload.code,
        )
    )
    db.commit()
    db.refresh(row)
    return _to_read(row)


@router.patch("/{role_id}", response_model=TenantRoleRead)
def update_role(
    tenant_slug: str,
    role_id: uuid.UUID,
    payload: TenantRoleUpdate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> TenantRoleRead:
    context = resolve_tenant(tenant_slug, actor, db)
    _require_manager(context.membership.role)
    set_tenant_context(db, str(context.tenant.id))

    row = db.scalar(
        select(TenantRole).where(
            TenantRole.id == role_id,
            TenantRole.tenant_id == context.tenant.id,
        )
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Role not found")

    if row.is_system:
        if payload.base_role is not None and payload.base_role != row.base_role:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Built-in roles cannot change their capability base",
            )
        if payload.is_active is False:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Built-in roles cannot be deactivated",
            )

    if payload.display_name is not None:
        row.display_name = payload.display_name
    if payload.description is not None:
        row.description = payload.description
    if payload.base_role is not None and not row.is_system:
        row.base_role = payload.base_role
        # Keep assigned memberships aligned with the capability base.
        members = db.scalars(
            select(Membership).where(Membership.custom_role_id == row.id)
        ).all()
        for membership in members:
            membership.role = row.base_role
    if payload.is_active is not None and not row.is_system:
        row.is_active = payload.is_active
    row.updated_at = datetime.now(UTC)

    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="role.update",
            resource_type="tenant_role",
            resource_id=str(row.id),
            reason=row.code,
        )
    )
    db.commit()
    db.refresh(row)
    return _to_read(row)
