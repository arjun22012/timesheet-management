"""Add basic user profiles that do not require a consultant row.

Revision ID: 0022
Revises: 0021
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0022"
down_revision: str | None = "0021"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UUID = postgresql.UUID(as_uuid=True)


def upgrade() -> None:
    op.create_table(
        "user_basic_profiles",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("user_id", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=True),
        sa.Column("preferred_name", sa.String(100)),
        sa.Column("legal_first_name", sa.String(100)),
        sa.Column("legal_last_name", sa.String(100)),
        sa.Column("employee_number", sa.String(30)),
        sa.Column("phone", sa.String(20)),
        sa.Column("address_line1", sa.String(200)),
        sa.Column("address_line2", sa.String(200)),
        sa.Column("city", sa.String(120)),
        sa.Column("region", sa.String(120)),
        sa.Column("postal_code", sa.String(30)),
        sa.Column("country", sa.String(2)),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("user_id", "tenant_id", name="uq_user_basic_profiles_user_tenant"),
    )
    op.create_index("ix_user_basic_profiles_user_id", "user_basic_profiles", ["user_id"])
    op.create_index("ix_user_basic_profiles_tenant_id", "user_basic_profiles", ["tenant_id"])


def downgrade() -> None:
    op.drop_index("ix_user_basic_profiles_tenant_id", table_name="user_basic_profiles")
    op.drop_index("ix_user_basic_profiles_user_id", table_name="user_basic_profiles")
    op.drop_table("user_basic_profiles")
