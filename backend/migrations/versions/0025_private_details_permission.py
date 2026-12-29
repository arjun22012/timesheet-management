"""Give stored Company Admin and Compliance Manager roles the private details permission.

Compliance Manager memberships linked to a tenant_roles row read their permissions from
that row, so without this they would lose passport and visa access. Other stored roles
are left alone: a company admin has to grant them the permission.

Rows with an empty list are skipped because ensure_system_roles fills those with the full
defaults, which include this permission. Adding it here would stop that.

Revision ID: 0025
Revises: 0024
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0025"
down_revision: str | None = "0024"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        sa.text(
            """
            UPDATE tenant_roles
            SET permissions = permissions || CAST('["workforce.private.read"]' AS jsonb)
            WHERE code IN ('COMPANY_ADMIN', 'COMPLIANCE_MANAGER')
              AND permissions <> CAST('[]' AS jsonb)
              AND NOT permissions @> CAST('["workforce.private.read"]' AS jsonb)
            """
        )
    )


def downgrade() -> None:
    op.execute(
        sa.text("UPDATE tenant_roles SET permissions = permissions - 'workforce.private.read'")
    )
