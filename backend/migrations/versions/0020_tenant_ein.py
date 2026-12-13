"""Add unique nullable EIN on tenants.

Revision ID: 0020
Revises: 0019
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0020"
down_revision: str | None = "0019"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("tenants", sa.Column("ein", sa.String(length=20), nullable=True))
    op.create_index("ix_tenants_ein", "tenants", ["ein"], unique=True)


def downgrade() -> None:
    op.drop_index("ix_tenants_ein", table_name="tenants")
    op.drop_column("tenants", "ein")
