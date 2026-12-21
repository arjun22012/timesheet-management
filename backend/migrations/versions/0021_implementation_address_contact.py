"""Add nullable implementation address and primary-contact columns.

Revision ID: 0021
Revises: 0020
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0021"
down_revision: str | None = "0020"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("implementations", sa.Column("address_line1", sa.String(length=200), nullable=True))
    op.add_column("implementations", sa.Column("address_line2", sa.String(length=200), nullable=True))
    op.add_column("implementations", sa.Column("city", sa.String(length=120), nullable=True))
    op.add_column("implementations", sa.Column("region", sa.String(length=120), nullable=True))
    op.add_column("implementations", sa.Column("postal_code", sa.String(length=30), nullable=True))
    op.add_column("implementations", sa.Column("country", sa.String(length=2), nullable=True))
    op.add_column(
        "implementations", sa.Column("primary_contact_name", sa.String(length=160), nullable=True)
    )
    op.add_column(
        "implementations", sa.Column("primary_contact_title", sa.String(length=120), nullable=True)
    )
    op.add_column(
        "implementations", sa.Column("primary_contact_email", sa.String(length=320), nullable=True)
    )
    op.add_column(
        "implementations", sa.Column("primary_contact_phone", sa.String(length=20), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("implementations", "primary_contact_phone")
    op.drop_column("implementations", "primary_contact_email")
    op.drop_column("implementations", "primary_contact_title")
    op.drop_column("implementations", "primary_contact_name")
    op.drop_column("implementations", "country")
    op.drop_column("implementations", "postal_code")
    op.drop_column("implementations", "region")
    op.drop_column("implementations", "city")
    op.drop_column("implementations", "address_line2")
    op.drop_column("implementations", "address_line1")
