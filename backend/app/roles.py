"""Tenant-configurable roles with built-in capability bases."""

from __future__ import annotations

import re
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import TenantRole

SYSTEM_ROLE_DEFINITIONS: tuple[tuple[str, str, str], ...] = (
    ("COMPANY_ADMIN", "Company Administrator", "Full company administration"),
    ("OPERATIONS_MANAGER", "Operations Manager", "Clients, projects, and workforce operations"),
    ("FINANCE_MANAGER", "Finance Manager", "Billing, invoices, and accounts"),
    ("TIMESHEET_APPROVER", "Timesheet Approver", "Employer-side timesheet review"),
    ("CLIENT_REVIEWER", "Client Reviewer", "Client-side timesheet review"),
    ("COMPLIANCE_MANAGER", "Compliance Manager", "Documents, audit, and compliance"),
    ("WORKER", "Worker", "Employee timesheet portal"),
)

SYSTEM_ROLE_CODES = {code for code, _, _ in SYSTEM_ROLE_DEFINITIONS}
BASE_ROLE_CODES = SYSTEM_ROLE_CODES

ROLE_CODE_PATTERN = re.compile(r"^[A-Z][A-Z0-9_]{1,39}$")


def ensure_system_roles(db: Session, tenant_id: uuid.UUID) -> list[TenantRole]:
    """Idempotently seed built-in roles for a tenant."""
    existing = {
        row.code: row
        for row in db.scalars(select(TenantRole).where(TenantRole.tenant_id == tenant_id)).all()
    }
    created: list[TenantRole] = []
    for code, display_name, description in SYSTEM_ROLE_DEFINITIONS:
        row = existing.get(code)
        if row is None:
            row = TenantRole(
                tenant_id=tenant_id,
                code=code,
                display_name=display_name,
                description=description,
                base_role=code,
                is_system=True,
                is_active=True,
            )
            db.add(row)
            created.append(row)
        else:
            row.display_name = display_name
            row.description = description
            row.base_role = code
            row.is_system = True
            row.is_active = True
    if created:
        db.flush()
    return list(existing.values()) + created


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
