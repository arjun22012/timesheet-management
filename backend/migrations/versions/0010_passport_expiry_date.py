"""Add passport_expiry_date to worker private details.

Revision ID: 0010_passport_expiry
Revises: 0009_password_reset
Create Date: 2026-11-25
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "worker_private_details",
        sa.Column("passport_expiry_date", sa.Date(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("worker_private_details", "passport_expiry_date")
