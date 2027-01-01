"""Add vendor accounts contact columns.

Existing vendor rows stay as they are. The new columns are nullable so old
vendors can keep a blank accounts contact until someone edits them.

Revision ID: 0026
Revises: 0025
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0026"
down_revision: str | None = "0025"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "vendors",
        sa.Column("accounts_contact_name", sa.String(length=160), nullable=True),
    )
    op.add_column(
        "vendors",
        sa.Column("accounts_contact_title", sa.String(length=120), nullable=True),
    )
    op.add_column(
        "vendors",
        sa.Column("accounts_contact_email", sa.String(length=320), nullable=True),
    )
    op.add_column(
        "vendors",
        sa.Column("accounts_contact_phone", sa.String(length=20), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("vendors", "accounts_contact_phone")
    op.drop_column("vendors", "accounts_contact_email")
    op.drop_column("vendors", "accounts_contact_title")
    op.drop_column("vendors", "accounts_contact_name")
