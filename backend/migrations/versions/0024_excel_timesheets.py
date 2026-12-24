"""Add workforce type and Excel timesheet storage.

Revision ID: 0024
Revises: 0023
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0024"
down_revision: str | None = "0023"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UUID = postgresql.UUID(as_uuid=True)


def upgrade() -> None:
    op.add_column(
        "memberships",
        sa.Column("workforce_type", sa.String(length=20), nullable=False, server_default="CLIENT"),
    )
    op.create_table(
        "excel_timesheet_templates",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("object_key", sa.String(length=500), nullable=False),
        sa.Column("original_filename", sa.String(length=255), nullable=False),
        sa.Column("safe_filename", sa.String(length=255), nullable=False),
        sa.Column("detected_mime", sa.String(length=120), nullable=False),
        sa.Column("byte_size", sa.Integer(), nullable=False),
        sa.Column("checksum_sha256", sa.String(length=64), nullable=False),
        sa.Column("uploaded_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("uploaded_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        "excel_timesheets",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("membership_id", UUID, sa.ForeignKey("memberships.id"), nullable=False),
        sa.Column("user_id", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("period_start", sa.Date(), nullable=False),
        sa.Column("period_end", sa.Date(), nullable=False),
        sa.Column("object_key", sa.String(length=500), nullable=False),
        sa.Column("original_filename", sa.String(length=255), nullable=False),
        sa.Column("safe_filename", sa.String(length=255), nullable=False),
        sa.Column("detected_mime", sa.String(length=120), nullable=False),
        sa.Column("byte_size", sa.Integer(), nullable=False),
        sa.Column("checksum_sha256", sa.String(length=64), nullable=False),
        sa.Column("scanned_rows", sa.JSON(), nullable=False),
        sa.Column("uploaded_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("uploaded_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint(
            "tenant_id",
            "membership_id",
            "period_start",
            "period_end",
            name="uq_excel_timesheets_membership_period",
        ),
    )
    op.create_index("ix_excel_timesheets_tenant_id", "excel_timesheets", ["tenant_id"])
    op.create_index("ix_excel_timesheets_membership_id", "excel_timesheets", ["membership_id"])
    op.create_index("ix_excel_timesheets_user_id", "excel_timesheets", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_excel_timesheets_user_id", table_name="excel_timesheets")
    op.drop_index("ix_excel_timesheets_membership_id", table_name="excel_timesheets")
    op.drop_index("ix_excel_timesheets_tenant_id", table_name="excel_timesheets")
    op.drop_table("excel_timesheets")
    op.drop_table("excel_timesheet_templates")
    op.drop_column("memberships", "workforce_type")
