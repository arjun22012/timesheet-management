"""Add permission bits to tenant_roles; migrate away from template bases.

Revision ID: 0016
Revises: 0015
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0016"
down_revision: str | None = "0015"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

LEGACY_PERMISSIONS = {
    "COMPANY_ADMIN": [
        "users.manage",
        "operations.clients",
        "operations.vendors",
        "operations.implementations",
        "operations.mapping",
        "workforce.read",
        "workforce.manage",
        "workforce.documents",
        "documents.read",
        "documents.upload",
        "documents.governance",
        "documents.verify",
        "timesheets.read",
        "timesheets.manage",
        "timesheets.fill",
        "timesheets.approve",
        "accounts.read",
        "accounts.manage",
        "audit.read",
        "notifications.read",
        "company.read",
        "company.configure",
    ],
    "OPERATIONS_MANAGER": [
        "operations.clients",
        "operations.vendors",
        "operations.implementations",
        "operations.mapping",
        "workforce.read",
        "workforce.manage",
        "workforce.documents",
        "documents.read",
        "documents.upload",
        "documents.governance",
        "documents.verify",
        "timesheets.read",
        "timesheets.manage",
        "timesheets.fill",
        "timesheets.approve",
        "accounts.read",
        "accounts.manage",
        "audit.read",
        "notifications.read",
        "company.read",
        "company.configure",
    ],
    "FINANCE_MANAGER": [
        "accounts.read",
        "accounts.manage",
        "notifications.read",
        "company.read",
    ],
    "COMPLIANCE_MANAGER": [
        "workforce.read",
        "workforce.documents",
        "documents.read",
        "documents.upload",
        "documents.governance",
        "documents.verify",
        "audit.read",
        "notifications.read",
        "company.read",
    ],
    "TIMESHEET_APPROVER": [
        "timesheets.read",
        "timesheets.approve",
        "notifications.read",
        "company.read",
    ],
    "CLIENT_REVIEWER": [
        "timesheets.read",
        "timesheets.approve",
        "notifications.read",
        "company.read",
    ],
    "WORKER": [
        "timesheets.read",
        "timesheets.fill",
        "notifications.read",
        "company.read",
    ],
}


def upgrade() -> None:
    op.add_column(
        "tenant_roles",
        sa.Column(
            "permissions",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )

    bind = op.get_bind()
    rows = bind.execute(
        sa.text("SELECT id, code, base_role, is_system FROM tenant_roles")
    ).fetchall()
    for row in rows:
        role_id, code, base_role, is_system = row
        perms = LEGACY_PERMISSIONS.get(code) or LEGACY_PERMISSIONS.get(base_role) or []
        bind.execute(
            sa.text("UPDATE tenant_roles SET permissions = CAST(:perms AS jsonb) WHERE id = :id"),
            {"perms": json.dumps(perms), "id": str(role_id)},
        )
        if code in {
            "FINANCE_MANAGER",
            "COMPLIANCE_MANAGER",
            "TIMESHEET_APPROVER",
            "CLIENT_REVIEWER",
            "WORKER",
        }:
            bind.execute(
                sa.text(
                    "UPDATE tenant_roles SET is_system = false, is_active = false, "
                    "base_role = 'CUSTOM' WHERE id = :id"
                ),
                {"id": str(role_id)},
            )
        elif code in {"COMPANY_ADMIN", "OPERATIONS_MANAGER"}:
            bind.execute(
                sa.text(
                    "UPDATE tenant_roles SET is_system = true, is_active = true, "
                    "base_role = :code WHERE id = :id"
                ),
                {"id": str(role_id), "code": code},
            )
        elif not is_system:
            bind.execute(
                sa.text("UPDATE tenant_roles SET base_role = 'CUSTOM' WHERE id = :id"),
                {"id": str(role_id)},
            )

    # Sync membership.role to elevated/custom code instead of inherited base for customs.
    bind.execute(
        sa.text(
            """
            UPDATE memberships AS m
            SET role = tr.code
            FROM tenant_roles AS tr
            WHERE m.custom_role_id = tr.id
              AND tr.code NOT IN ('COMPANY_ADMIN', 'OPERATIONS_MANAGER')
              AND tr.is_system = false
            """
        )
    )


def downgrade() -> None:
    op.drop_column("tenant_roles", "permissions")
