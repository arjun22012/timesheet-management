"""USA address region + configurable tenant roles.

Revision ID: 0015
Revises: 0014
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0015"
down_revision: str | None = "0014"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UUID = postgresql.UUID(as_uuid=True)


def upgrade() -> None:
    op.add_column("company_applications", sa.Column("region", sa.String(120), nullable=True))
    op.create_table(
        "tenant_roles",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("code", sa.String(40), nullable=False),
        sa.Column("display_name", sa.String(120), nullable=False),
        sa.Column("description", sa.Text()),
        sa.Column("base_role", sa.String(40), nullable=False),
        sa.Column("is_system", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("tenant_id", "code", name="uq_tenant_roles_tenant_code"),
    )
    op.create_index("ix_tenant_roles_tenant_id", "tenant_roles", ["tenant_id"])
    op.add_column(
        "memberships",
        sa.Column("custom_role_id", UUID, sa.ForeignKey("tenant_roles.id"), nullable=True),
    )
    op.create_index("ix_memberships_custom_role_id", "memberships", ["custom_role_id"])


def downgrade() -> None:
    op.drop_index("ix_memberships_custom_role_id", table_name="memberships")
    op.drop_column("memberships", "custom_role_id")
    op.drop_index("ix_tenant_roles_tenant_id", table_name="tenant_roles")
    op.drop_table("tenant_roles")
    op.drop_column("company_applications", "region")
