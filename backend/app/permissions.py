"""Granular company permission catalog and membership resolution."""

from __future__ import annotations

import uuid
from typing import Iterable

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models import Membership, TenantRole

PRIVATE_DETAILS_PERMISSION = "workforce.private.read"
PRIVATE_DETAILS_DENIED = (
    "Your role can't view home address, passport, visa, photo ID, I9, or work authorization "
    "details. Ask a company admin if you need access."
)
IDENTITY_DOCUMENT_TYPES: frozenset[str] = frozenset({"PASSPORT", "VISA"})

# (code, category, label)
PERMISSION_DEFINITIONS: tuple[tuple[str, str, str], ...] = (
    ("users.manage", "Users", "Invite and manage company users and roles"),
    ("operations.clients", "Operations", "Manage clients"),
    ("operations.vendors", "Operations", "Manage vendors"),
    ("operations.implementations", "Operations", "Manage implementations"),
    ("operations.mapping", "Operations", "Manage client–vendor mapping"),
    ("workforce.read", "Workforce", "View employees and projects"),
    ("workforce.manage", "Workforce", "Create and update employees and projects"),
    ("workforce.documents", "Workforce", "Upload and attach workforce documents"),
    (
        PRIVATE_DETAILS_PERMISSION,
        "Workforce",
        "View passport, visa, and home address details, and open passport, visa, photo ID, I9, "
        "and work authorization files",
    ),
    ("documents.read", "Documents", "View document repository"),
    ("documents.upload", "Documents", "Upload and replace repository documents"),
    ("documents.governance", "Documents", "Categories, retention, legal hold, disposal"),
    ("documents.verify", "Documents", "Confirm details read from documents"),
    ("timesheets.read", "Timesheets", "View timesheets"),
    ("timesheets.manage", "Timesheets", "Set up, generate, and administer timesheets"),
    ("timesheets.fill", "Timesheets", "Fill and submit own timesheets"),
    ("timesheets.approve", "Timesheets", "Review and approve timesheets"),
    ("accounts.read", "Accounts", "View invoices and billing"),
    ("accounts.manage", "Accounts", "Create and manage invoices and billing"),
    ("audit.read", "Audit", "View company audit trail"),
    ("notifications.read", "Alerts", "View inbox notifications"),
    ("company.read", "Company", "View company profile"),
    ("company.configure", "Company", "Configure company settings"),
)

ALL_PERMISSIONS: frozenset[str] = frozenset(code for code, _, _ in PERMISSION_DEFINITIONS)
PERMISSION_CODES: frozenset[str] = ALL_PERMISSIONS

# Reserved elevated membership types — full company access (not create-role templates).
ELEVATED_ROLE_CODES: frozenset[str] = frozenset({"COMPANY_ADMIN", "OPERATIONS_MANAGER"})

COMPANY_ADMIN_PERMISSIONS: frozenset[str] = ALL_PERMISSIONS
OPERATIONS_MANAGER_PERMISSIONS: frozenset[str] = ALL_PERMISSIONS - {
    "users.manage",
    PRIVATE_DETAILS_PERMISSION,
}

ELEVATED_PERMISSIONS: dict[str, frozenset[str]] = {
    "COMPANY_ADMIN": COMPANY_ADMIN_PERMISSIONS,
    "OPERATIONS_MANAGER": OPERATIONS_MANAGER_PERMISSIONS,
}

# Legacy fixed roles kept for existing memberships while companies migrate to custom roles.
LEGACY_ROLE_PERMISSIONS: dict[str, frozenset[str]] = {
    "FINANCE_MANAGER": frozenset(
        {"accounts.read", "accounts.manage", "notifications.read", "company.read"}
    ),
    "COMPLIANCE_MANAGER": frozenset(
        {
            "workforce.read",
            "workforce.documents",
            PRIVATE_DETAILS_PERMISSION,
            "documents.read",
            "documents.upload",
            "documents.governance",
            "documents.verify",
            "audit.read",
            "notifications.read",
            "company.read",
        }
    ),
    "TIMESHEET_APPROVER": frozenset(
        {"timesheets.read", "timesheets.approve", "notifications.read", "company.read"}
    ),
    "CLIENT_REVIEWER": frozenset(
        {"timesheets.read", "timesheets.approve", "notifications.read", "company.read"}
    ),
    "WORKER": frozenset(
        {"timesheets.read", "timesheets.fill", "notifications.read", "company.read"}
    ),
}

# Deprecated built-in templates no longer seeded or offered when creating custom roles.
DEPRECATED_SYSTEM_ROLE_CODES: frozenset[str] = frozenset(LEGACY_ROLE_PERMISSIONS.keys())


def permission_catalog() -> list[dict[str, str]]:
    return [
        {"code": code, "category": category, "label": label}
        for code, category, label in PERMISSION_DEFINITIONS
    ]


def normalize_permissions(values: Iterable[str] | None) -> list[str]:
    if not values:
        return []
    cleaned: list[str] = []
    seen: set[str] = set()
    for raw in values:
        code = str(raw).strip().lower()
        if not code or code in seen:
            continue
        if code not in PERMISSION_CODES:
            raise ValueError(f"Unknown permission: {code}")
        seen.add(code)
        cleaned.append(code)
    return sorted(cleaned)


def permissions_for_role_code(role_code: str) -> frozenset[str]:
    code = (role_code or "").strip().upper()
    if code in ELEVATED_PERMISSIONS:
        return ELEVATED_PERMISSIONS[code]
    return LEGACY_ROLE_PERMISSIONS.get(code, frozenset())


def permissions_for_tenant_role(row: TenantRole | None) -> frozenset[str]:
    if row is None:
        return frozenset()
    if row.code in ELEVATED_PERMISSIONS:
        return ELEVATED_PERMISSIONS[row.code]
    stored = row.permissions if isinstance(row.permissions, list) else []
    valid = {str(item).strip().lower() for item in stored if str(item).strip()}
    return frozenset(code for code in valid if code in PERMISSION_CODES)


def load_tenant_role(db: Session, role_id: uuid.UUID | None) -> TenantRole | None:
    if role_id is None:
        return None
    return db.get(TenantRole, role_id)


def membership_permissions(db: Session, membership: Membership) -> frozenset[str]:
    role_code = (membership.role or "").strip().upper()
    if role_code in ELEVATED_PERMISSIONS:
        return ELEVATED_PERMISSIONS[role_code]

    custom = load_tenant_role(db, membership.custom_role_id)
    if custom is not None:
        if custom.code in ELEVATED_PERMISSIONS:
            return ELEVATED_PERMISSIONS[custom.code]
        return permissions_for_tenant_role(custom)

    return permissions_for_role_code(role_code)


def has_permission(db: Session, membership: Membership, permission: str) -> bool:
    code = permission.strip().lower()
    return code in membership_permissions(db, membership)


def has_any_permission(
    db: Session, membership: Membership, permissions: Iterable[str]
) -> bool:
    granted = membership_permissions(db, membership)
    return any(permission.strip().lower() in granted for permission in permissions)


def require_permission(
    db: Session,
    membership: Membership,
    permission: str,
    *,
    detail: str | None = None,
) -> None:
    if not has_permission(db, membership, permission):
        raise HTTPException(
            status_code=403,
            detail=detail or f"Permission required: {permission}",
        )


def require_any_permission(
    db: Session,
    membership: Membership,
    permissions: Iterable[str],
    *,
    detail: str,
) -> None:
    if not has_any_permission(db, membership, permissions):
        raise HTTPException(status_code=403, detail=detail)


def can_read_private_details(db: Session, membership: Membership) -> bool:
    return has_permission(db, membership, PRIVATE_DETAILS_PERMISSION)


def require_private_details(db: Session, membership: Membership) -> None:
    require_permission(
        db, membership, PRIVATE_DETAILS_PERMISSION, detail=PRIVATE_DETAILS_DENIED
    )


def is_elevated_membership(membership: Membership) -> bool:
    return (membership.role or "").strip().upper() in ELEVATED_ROLE_CODES


def effective_membership_role(tenant_role: TenantRole) -> str:
    """Value stored on memberships.role for enforcement and personas."""
    if tenant_role.code in ELEVATED_ROLE_CODES:
        return tenant_role.code
    # Custom roles keep their own code; access is permission-bit based.
    return tenant_role.code


def persona_from_permissions(role_code: str, permissions: Iterable[str]) -> str:
    code = (role_code or "").strip().upper()
    if code in ELEVATED_ROLE_CODES:
        return "company_admin"
    granted = {str(item).strip().lower() for item in permissions}
    if "users.manage" in granted or "workforce.manage" in granted or "operations.clients" in granted:
        return "company_admin"
    if "accounts.manage" in granted or "accounts.read" in granted:
        if not (
            granted
            & {
                "workforce.read",
                "documents.read",
                "timesheets.manage",
                "operations.clients",
            }
        ):
            return "accounts"
    if "timesheets.approve" in granted and "timesheets.manage" not in granted:
        return "timesheet_reviewer"
    if "timesheets.fill" in granted and "timesheets.manage" not in granted:
        return "employee"
    if granted:
        return "company_admin"
    return "employee"
