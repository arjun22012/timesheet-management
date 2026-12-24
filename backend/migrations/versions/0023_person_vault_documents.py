"""Add person-scoped profile document vault.

Revision ID: 0023
Revises: 0022
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0023"
down_revision: str | None = "0022"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UUID = postgresql.UUID(as_uuid=True)

VAULT_TYPES = (
    "'Offer letter', 'Passport', 'Employment agreement', 'Visa copy', "
    "'MSA', 'PO', 'I9', 'NDA', 'NCA', 'W9', 'E-Verify', 'W4', "
    "'Photo ID (Driving license / State ID)', 'Resume', "
    "'Bank copy (bank details)', 'Work authorization'"
)


def upgrade() -> None:
    op.create_table(
        "person_vault_documents",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("membership_id", UUID, sa.ForeignKey("memberships.id"), nullable=False),
        sa.Column("document_type", sa.String(length=80), nullable=False),
        sa.Column("object_key", sa.String(length=500), nullable=False),
        sa.Column("original_filename", sa.String(length=255), nullable=False),
        sa.Column("safe_filename", sa.String(length=255), nullable=False),
        sa.Column("detected_mime", sa.String(length=120), nullable=False),
        sa.Column("byte_size", sa.Integer(), nullable=False),
        sa.Column("checksum_sha256", sa.String(length=64), nullable=False),
        sa.Column("expiry_date", sa.Date(), nullable=True),
        sa.Column("uploaded_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("uploaded_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            f"document_type IN ({VAULT_TYPES})",
            name="ck_person_vault_documents_type",
        ),
        sa.CheckConstraint(
            "byte_size > 0 AND byte_size < 5242880",
            name="ck_person_vault_documents_size",
        ),
        sa.UniqueConstraint("id", "tenant_id", name="uq_person_vault_documents_id_tenant"),
        sa.UniqueConstraint(
            "tenant_id",
            "object_key",
            name="uq_person_vault_documents_tenant_object_key",
        ),
    )
    op.create_index(
        "ix_person_vault_documents_tenant_id", "person_vault_documents", ["tenant_id"]
    )
    op.create_index(
        "ix_person_vault_documents_membership_id",
        "person_vault_documents",
        ["membership_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_person_vault_documents_membership_id", table_name="person_vault_documents")
    op.drop_index("ix_person_vault_documents_tenant_id", table_name="person_vault_documents")
    op.drop_table("person_vault_documents")
