"""Company-admin CRUD for permission-bit tenant roles."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.access_guard import UNLIMITED, Authority, authority_for, refuse
from app.database import get_db, set_tenant_context
from app.models import AuditEvent, Membership, TenantRole
from app.permissions import (
    ELEVATED_ROLE_CODES,
    permission_catalog,
    permissions_for_tenant_role,
    require_permission,
)
from app.roles import (
    ROLE_CODE_PATTERN,
    ensure_system_roles,
    permissions_payload,
    validate_custom_role_code,
)
from app.security import Actor, get_actor, resolve_tenant

router = APIRouter(prefix="/api/v1/t/{tenant_slug}/roles", tags=["tenant roles"])


class TenantRoleCreate(BaseModel):
    code: str = Field(min_length=2, max_length=40)
    display_name: str = Field(min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    permissions: list[str] = Field(default_factory=list)

    @field_validator("code", mode="after")
    @classmethod
    def normalize_code(cls, value: str) -> str:
        try:
            return validate_custom_role_code(value)
        except ValueError as error:
            raise ValueError(str(error)) from error

    @field_validator("display_name", "description", mode="before")
    @classmethod
    def normalize_text(cls, value: object) -> object:
        if value is None:
            return value
        return " ".join(str(value).split())

    @field_validator("permissions", mode="after")
    @classmethod
    def normalize_permissions(cls, value: list[str]) -> list[str]:
        try:
            return permissions_payload(value)
        except ValueError as error:
            raise ValueError(str(error)) from error


class TenantRoleUpdate(BaseModel):
    display_name: str | None = Field(default=None, min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    permissions: list[str] | None = None
    is_active: bool | None = None

    @field_validator("display_name", "description", mode="before")
    @classmethod
    def normalize_text(cls, value: object) -> object:
        if value is None:
            return value
        return " ".join(str(value).split())

    @field_validator("permissions", mode="after")
    @classmethod
    def normalize_permissions(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        try:
            return permissions_payload(value)
        except ValueError as error:
            raise ValueError(str(error)) from error


class TenantRoleRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    code: str
    display_name: str
    description: str | None
    permissions: list[str]
    is_system: bool
    is_elevated: bool
    is_active: bool
    assignment_count: int = 0
    can_grant: bool = True
    grant_note: str | None = None
    created_at: datetime
    updated_at: datetime


class PermissionCatalogItem(BaseModel):
    code: str
    category: str
    label: str
    can_grant: bool = True


def role_read(
    row: TenantRole, assignment_count: int = 0, authority: Authority = UNLIMITED
) -> TenantRoleRead:
    grant_note = authority.role_refusal(row)
    permissions = sorted(permissions_for_tenant_role(row))
    return TenantRoleRead(
        id=row.id,
        code=row.code,
        display_name=row.display_name,
        description=row.description,
        permissions=permissions,
        is_system=row.is_system,
        is_elevated=row.code in ELEVATED_ROLE_CODES,
        is_active=row.is_active,
        assignment_count=assignment_count,
        can_grant=grant_note is None,
        grant_note=grant_note,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def _assignment_counts(db: Session, tenant_id: uuid.UUID) -> dict[uuid.UUID, int]:
    rows = db.execute(
        select(Membership.custom_role_id, func.count())
        .where(
            Membership.tenant_id == tenant_id,
            Membership.custom_role_id.is_not(None),
        )
        .group_by(Membership.custom_role_id)
    ).all()
    return {role_id: count for role_id, count in rows if role_id is not None}


@router.get("/catalog", response_model=list[PermissionCatalogItem])
def list_permission_catalog(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[PermissionCatalogItem]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_permission(db, context.membership, "users.manage", detail="Role management requires users.manage")
    authority = authority_for(db, actor, context.membership)
    return [
        PermissionCatalogItem(
            **item, can_grant=authority.permission_refusal([item["code"]]) is None
        )
        for item in permission_catalog()
    ]


@router.get("", response_model=list[TenantRoleRead])
def list_roles(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[TenantRoleRead]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_permission(db, context.membership, "users.manage", detail="Role management requires users.manage")
    set_tenant_context(db, str(context.tenant.id))
    ensure_system_roles(db, context.tenant.id)
    db.commit()
    counts = _assignment_counts(db, context.tenant.id)
    rows = db.scalars(
        select(TenantRole)
        .where(TenantRole.tenant_id == context.tenant.id)
        .order_by(TenantRole.is_system.desc(), TenantRole.display_name.asc())
    ).all()
    # Elevated reserved types always appear; inactive customs only if still assigned.
    visible = [
        row
        for row in rows
        if row.code in ELEVATED_ROLE_CODES
        or row.is_active
        or counts.get(row.id, 0) > 0
    ]
    authority = authority_for(db, actor, context.membership)
    return [role_read(row, counts.get(row.id, 0), authority) for row in visible]


@router.post("", response_model=TenantRoleRead, status_code=status.HTTP_201_CREATED)
def create_role(
    tenant_slug: str,
    payload: TenantRoleCreate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> TenantRoleRead:
    context = resolve_tenant(tenant_slug, actor, db)
    require_permission(db, context.membership, "users.manage", detail="Role management requires users.manage")
    set_tenant_context(db, str(context.tenant.id))
    ensure_system_roles(db, context.tenant.id)

    if not ROLE_CODE_PATTERN.fullmatch(payload.code):
        raise HTTPException(status_code=422, detail="Invalid role code")
    if not payload.permissions:
        raise HTTPException(
            status_code=422,
            detail="Select at least one permission for a custom role",
        )
    authority = authority_for(db, actor, context.membership)
    refuse(authority.permission_refusal(payload.permissions))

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
        base_role="CUSTOM",
        permissions=payload.permissions,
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
    return role_read(row, 0, authority)


@router.patch("/{role_id}", response_model=TenantRoleRead)
def update_role(
    tenant_slug: str,
    role_id: uuid.UUID,
    payload: TenantRoleUpdate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> TenantRoleRead:
    context = resolve_tenant(tenant_slug, actor, db)
    require_permission(db, context.membership, "users.manage", detail="Role management requires users.manage")
    set_tenant_context(db, str(context.tenant.id))
    # Fills in older built-in roles stored without permissions before they are compared.
    ensure_system_roles(db, context.tenant.id)

    row = db.scalar(
        select(TenantRole).where(
            TenantRole.id == role_id,
            TenantRole.tenant_id == context.tenant.id,
        )
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Role not found")
    authority = authority_for(db, actor, context.membership)
    refuse(authority.role_refusal(row))

    if row.code in ELEVATED_ROLE_CODES or row.is_system:
        if payload.permissions is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Elevated system roles cannot change their permission set",
            )
        if payload.is_active is False:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Elevated system roles cannot be deactivated",
            )

    if payload.permissions is not None:
        # An emptied older built-in role would be refilled with its full default access.
        if not payload.permissions:
            raise HTTPException(status_code=422, detail="Select at least one permission")
        refuse(authority.permission_refusal(payload.permissions))
    if payload.display_name is not None:
        row.display_name = payload.display_name
    if payload.description is not None:
        row.description = payload.description
    if payload.permissions is not None and not row.is_system:
        row.permissions = payload.permissions
        row.base_role = "CUSTOM"
    if payload.is_active is not None and not row.is_system:
        if payload.is_active is False:
            in_use = db.scalar(
                select(func.count())
                .select_from(Membership)
                .where(Membership.custom_role_id == row.id)
            )
            if in_use:
                # Allow deactivate while assigned; assignment UI filters inactive.
                pass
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
    counts = _assignment_counts(db, context.tenant.id)
    return role_read(row, counts.get(row.id, 0), authority)


@router.delete("/{role_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_role(
    tenant_slug: str,
    role_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> None:
    context = resolve_tenant(tenant_slug, actor, db)
    require_permission(db, context.membership, "users.manage", detail="Role management requires users.manage")
    set_tenant_context(db, str(context.tenant.id))
    # Fills in older built-in roles stored without permissions before they are compared.
    ensure_system_roles(db, context.tenant.id)

    row = db.scalar(
        select(TenantRole).where(
            TenantRole.id == role_id,
            TenantRole.tenant_id == context.tenant.id,
        )
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Role not found")
    authority = authority_for(db, actor, context.membership)
    refuse(authority.role_refusal(row))
    if row.is_system or row.code in ELEVATED_ROLE_CODES:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Elevated system roles cannot be deleted",
        )

    in_use = db.scalar(
        select(func.count()).select_from(Membership).where(Membership.custom_role_id == row.id)
    )
    if in_use:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"Role is assigned to {in_use} user(s). "
                "Reassign or deactivate those memberships before deleting."
            ),
        )

    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="role.delete",
            resource_type="tenant_role",
            resource_id=str(row.id),
            reason=row.code,
        )
    )
    db.delete(row)
    db.commit()
