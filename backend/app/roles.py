"""Tenant-configurable permission roles (elevated reserved types + custom bits)."""

from __future__ import annotations

import re
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import TenantRole
from app.permissions import (
    COMPANY_ADMIN_PERMISSIONS,
    DEPRECATED_SYSTEM_ROLE_CODES,
    ELEVATED_ROLE_CODES,
    OPERATIONS_MANAGER_PERMISSIONS,
    normalize_permissions,
)

# Reserved elevated membership types — seeded for assignment, never offered as
# create-role templates. Other legacy codes are not seeded.
ELEVATED_ROLE_DEFINITIONS: tuple[tuple[str, str, str, frozenset[str]], ...] = (
    (
        "COMPANY_ADMIN",
        "Company Administrator",
        "Full company administration including user and role management",
        COMPANY_ADMIN_PERMISSIONS,
    ),
    (
        "OPERATIONS_MANAGER",
        "Operations Manager",
        "Full company operations (employees, documents, timesheets, audit)",
        OPERATIONS_MANAGER_PERMISSIONS,
    ),
)

ROLE_CODE_PATTERN = re.compile(r"^[A-Z][A-Z0-9_]{1,39}$")
RESERVED_ROLE_CODES = ELEVATED_ROLE_CODES | DEPRECATED_SYSTEM_ROLE_CODES


def ensure_system_roles(db: Session, tenant_id: uuid.UUID) -> list[TenantRole]:
    """Idempotently seed reserved elevated roles; deactivate deprecated templates."""
    existing = {
        row.code: row
        for row in db.scalars(select(TenantRole).where(TenantRole.tenant_id == tenant_id)).all()
    }
    created: list[TenantRole] = []
    for code, display_name, description, permissions in ELEVATED_ROLE_DEFINITIONS:
        row = existing.get(code)
        permission_list = sorted(permissions)
        if row is None:
            row = TenantRole(
                tenant_id=tenant_id,
                code=code,
                display_name=display_name,
                description=description,
                base_role=code,
                permissions=permission_list,
                is_system=True,
                is_active=True,
            )
            db.add(row)
            created.append(row)
            existing[code] = row
        else:
            row.display_name = display_name
            row.description = description
            row.base_role = code
            row.permissions = permission_list
            row.is_system = True
            row.is_active = True

    for code in DEPRECATED_SYSTEM_ROLE_CODES:
        row = existing.get(code)
        if row is None:
            continue
        # Keep historical rows for existing memberships, but hide from assignment.
        row.is_system = False
        row.is_active = False
        if not row.permissions:
            from app.permissions import LEGACY_ROLE_PERMISSIONS

            row.permissions = sorted(LEGACY_ROLE_PERMISSIONS.get(code, frozenset()))

    if created:
        db.flush()
    return list(existing.values())


def resolve_tenant_role(
    db: Session,
    tenant_id: uuid.UUID,
    role_code: str,
    *,
    require_active: bool = True,
) -> TenantRole:
    ensure_system_roles(db, tenant_id)
    code = role_code.strip().upper()
    row = db.scalar(
        select(TenantRole).where(
            TenantRole.tenant_id == tenant_id,
            TenantRole.code == code,
        )
    )
    if row is None:
        raise LookupError(f"Unknown role {code}")
    if require_active and not row.is_active:
        raise LookupError(f"Role {code} is inactive")
    return row


def validate_custom_role_code(code: str) -> str:
    normalized = code.strip().upper().replace(" ", "_").replace("-", "_")
    if not ROLE_CODE_PATTERN.fullmatch(normalized):
        raise ValueError(
            "code must start with a letter and use only A-Z, 0-9, or underscore"
        )
    if normalized in RESERVED_ROLE_CODES:
        raise ValueError("Role code is reserved; choose a different code")
    return normalized


def permissions_payload(values: list[str] | None) -> list[str]:
    return normalize_permissions(values)
