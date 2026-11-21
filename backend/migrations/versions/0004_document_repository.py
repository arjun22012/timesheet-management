"""Add document repository lifecycle, governance, and extraction jobs.

Revision ID: 0004
Revises: 0003
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0004"
down_revision: str | None = "0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UUID = postgresql.UUID(as_uuid=True)


def upgrade() -> None:
    op.create_table(
        "document_categories",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("description", sa.Text()),
        sa.Column("allowed_document_types", postgresql.JSONB(), nullable=False),
        sa.Column("expiry_required", sa.Boolean(), nullable=False),
        sa.Column("sensitivity", sa.String(30), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("created_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("tenant_id", "name", name="uq_document_categories_tenant_name"),
        sa.UniqueConstraint("id", "tenant_id", name="uq_document_categories_id_tenant"),
    )
    op.create_index("ix_document_categories_tenant_id", "document_categories", ["tenant_id"])
    op.create_table(
        "retention_policies",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("category_id", UUID),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("retention_days", sa.Integer(), nullable=False),
        sa.Column("disposal_action", sa.String(20), nullable=False),
        sa.Column("review_required", sa.Boolean(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("created_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("tenant_id", "name", name="uq_retention_policies_tenant_name"),
        sa.UniqueConstraint("id", "tenant_id", name="uq_retention_policies_id_tenant"),
        sa.ForeignKeyConstraint(
            ["category_id", "tenant_id"],
            ["document_categories.id", "document_categories.tenant_id"],
            name="fk_retention_policy_category_tenant",
        ),
        sa.CheckConstraint("retention_days > 0", name="ck_retention_policy_days"),
        sa.CheckConstraint(
            "disposal_action IN ('ARCHIVE', 'DELETE')",
            name="ck_retention_action",
        ),
    )
    op.create_index("ix_retention_policies_tenant_id", "retention_policies", ["tenant_id"])
    op.add_column("documents", sa.Column("category_id", UUID))
    op.add_column("documents", sa.Column("retention_policy_id", UUID))
    op.add_column("documents", sa.Column("title", sa.String(200)))
    op.add_column("documents", sa.Column("description", sa.Text()))
    op.add_column("documents", sa.Column("expiration_date", sa.Date()))
    op.add_column(
        "documents",
        sa.Column(
            "metadata_json",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )
    op.add_column("documents", sa.Column("current_version_id", UUID))
    op.add_column(
        "documents",
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_foreign_key(
        "fk_documents_category",
        "documents",
        "document_categories",
        ["category_id"],
        ["id"],
    )
    op.create_foreign_key(
        "fk_documents_retention",
        "documents",
        "retention_policies",
        ["retention_policy_id"],
        ["id"],
    )
    op.drop_constraint("ck_documents_status", "documents", type_="check")
    op.create_check_constraint(
        "ck_documents_status",
        "documents",
        "status IN ('PENDING_REVIEW', 'VERIFIED', 'REJECTED', 'EXPIRED', 'ARCHIVED')",
    )
    op.create_table(
        "document_versions",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("document_id", UUID, nullable=False),
        sa.Column("version_number", sa.Integer(), nullable=False),
        sa.Column("object_key", sa.String(500), nullable=False),
        sa.Column("original_filename", sa.String(255), nullable=False),
        sa.Column("safe_filename", sa.String(255), nullable=False),
        sa.Column("detected_mime", sa.String(100), nullable=False),
        sa.Column("byte_size", sa.Integer(), nullable=False),
        sa.Column("checksum_sha256", sa.String(64), nullable=False),
        sa.Column("uploaded_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("uploaded_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("replaced_version_id", UUID, sa.ForeignKey("document_versions.id")),
        sa.ForeignKeyConstraint(
            ["document_id", "tenant_id"],
            ["documents.id", "documents.tenant_id"],
            name="fk_document_versions_document_tenant",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "document_id",
            "version_number",
            name="uq_document_versions_number",
        ),
        sa.UniqueConstraint("id", "tenant_id", name="uq_document_versions_id_tenant"),
        sa.CheckConstraint("byte_size > 0 AND byte_size <= 20971520", name="ck_versions_size"),
    )
    op.create_index("ix_document_versions_tenant_id", "document_versions", ["tenant_id"])
    op.execute(
        """
        INSERT INTO document_versions (
            id, tenant_id, document_id, version_number, object_key, original_filename,
            safe_filename, detected_mime, byte_size, checksum_sha256, uploaded_by, uploaded_at
        )
        SELECT
            id, tenant_id, id, 1, object_key, original_filename, safe_filename,
            detected_mime, byte_size, checksum_sha256, uploaded_by, uploaded_at
        FROM documents
        """
    )
    op.execute("UPDATE documents SET current_version_id = id")
    op.create_foreign_key(
        "fk_documents_current_version",
        "documents",
        "document_versions",
        ["current_version_id"],
        ["id"],
    )
    for table, resource, resource_table, unique_name in (
        ("client_documents", "client_id", "clients", "uq_client_documents_document"),
        (
            "implementation_documents",
            "implementation_id",
            "implementations",
            "uq_implementation_documents_document",
        ),
        ("vendor_documents", "vendor_id", "vendors", "uq_vendor_documents_document"),
    ):
        op.create_table(
            table,
            sa.Column("document_id", UUID, primary_key=True),
            sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
            sa.Column(resource, UUID, nullable=False),
            sa.Column("is_primary", sa.Boolean(), nullable=False),
            sa.ForeignKeyConstraint(
                ["document_id", "tenant_id"],
                ["documents.id", "documents.tenant_id"],
                name=f"fk_{table}_document_tenant",
            ),
            sa.ForeignKeyConstraint(
                [resource, "tenant_id"],
                [f"{resource_table}.id", f"{resource_table}.tenant_id"],
                name=f"fk_{table}_resource_tenant",
            ),
            sa.UniqueConstraint("document_id", name=unique_name),
        )
        op.create_index(f"ix_{table}_tenant_id", table, ["tenant_id"])
        op.create_index(f"ix_{table}_{resource}", table, [resource])
    op.create_table(
        "legal_holds",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("document_id", UUID, nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("authority", sa.String(200), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("created_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("released_by", UUID, sa.ForeignKey("users.id")),
        sa.Column("released_at", sa.DateTime(timezone=True)),
        sa.Column("release_reason", sa.Text()),
        sa.ForeignKeyConstraint(
            ["document_id", "tenant_id"],
            ["documents.id", "documents.tenant_id"],
            name="fk_legal_holds_document_tenant",
        ),
    )
    op.create_index("ix_legal_holds_tenant_id", "legal_holds", ["tenant_id"])
    op.create_table(
        "disposal_jobs",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("document_id", UUID, nullable=False),
        sa.Column("action", sa.String(20), nullable=False),
        sa.Column("status", sa.String(30), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("evidence", sa.Text()),
        sa.Column("requested_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("requested_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("completed_by", UUID, sa.ForeignKey("users.id")),
        sa.Column("completed_at", sa.DateTime(timezone=True)),
        sa.ForeignKeyConstraint(
            ["document_id", "tenant_id"],
            ["documents.id", "documents.tenant_id"],
            name="fk_disposal_jobs_document_tenant",
        ),
        sa.CheckConstraint(
            "status IN ('PENDING_APPROVAL', 'COMPLETED', 'BLOCKED')",
            name="ck_disposal_jobs_status",
        ),
    )
    op.create_index("ix_disposal_jobs_tenant_id", "disposal_jobs", ["tenant_id"])
    op.create_table(
        "extraction_jobs",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("document_id", UUID, nullable=False),
        sa.Column("provider", sa.String(100), nullable=False),
        sa.Column("status", sa.String(30), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("last_error", sa.Text()),
        sa.Column("created_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["document_id", "tenant_id"],
            ["documents.id", "documents.tenant_id"],
            name="fk_extraction_jobs_document_tenant",
        ),
        sa.CheckConstraint(
            "status IN ('QUEUED', 'MANUAL_REVIEW', 'SUCCEEDED', 'FAILED')",
            name="ck_extraction_jobs_status",
        ),
    )
    op.create_index("ix_extraction_jobs_tenant_id", "extraction_jobs", ["tenant_id"])
    tenant_tables = (
        "document_categories",
        "retention_policies",
        "document_versions",
        "client_documents",
        "implementation_documents",
        "vendor_documents",
        "legal_holds",
        "disposal_jobs",
        "extraction_jobs",
    )
    for table in tenant_tables:
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(
            f"""
            CREATE POLICY {table}_tenant_isolation ON {table}
            USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
            WITH CHECK (
                tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
            )
            """
        )
    op.execute(
        """
        CREATE OR REPLACE FUNCTION enforce_document_primary_owner()
        RETURNS trigger
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
        AS $$
        DECLARE
            target_id uuid;
            owner_count integer;
        BEGIN
            IF TG_TABLE_NAME = 'documents' THEN
                target_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END;
            ELSE
                target_id := CASE
                    WHEN TG_OP = 'DELETE' THEN OLD.document_id
                    ELSE NEW.document_id
                END;
            END IF;
            PERFORM pg_advisory_xact_lock(hashtextextended(target_id::text, 0));
            SELECT
                (SELECT count(*) FROM public.worker_documents
                 WHERE document_id = target_id AND is_primary)
              + (SELECT count(*) FROM public.project_documents
                 WHERE document_id = target_id AND is_primary)
              + (SELECT count(*) FROM public.client_documents
                 WHERE document_id = target_id AND is_primary)
              + (SELECT count(*) FROM public.implementation_documents
                 WHERE document_id = target_id AND is_primary)
              + (SELECT count(*) FROM public.vendor_documents
                 WHERE document_id = target_id AND is_primary)
            INTO owner_count;
            IF owner_count <> 1 THEN
                RAISE EXCEPTION 'document % must have exactly one primary owner', target_id;
            END IF;
            IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
            RETURN NEW;
        END;
        $$
        """
    )
    for table in ("client_documents", "implementation_documents", "vendor_documents"):
        op.execute(
            f"""
            CREATE CONSTRAINT TRIGGER {table}_exactly_one_primary_owner
            AFTER INSERT OR UPDATE OR DELETE ON {table}
            DEFERRABLE INITIALLY DEFERRED
            FOR EACH ROW EXECUTE FUNCTION enforce_document_primary_owner()
            """
        )


def downgrade() -> None:
    for table in ("client_documents", "implementation_documents", "vendor_documents"):
        op.execute(f"DROP TRIGGER IF EXISTS {table}_exactly_one_primary_owner ON {table}")
    for table in (
        "extraction_jobs",
        "disposal_jobs",
        "legal_holds",
        "vendor_documents",
        "implementation_documents",
        "client_documents",
    ):
        op.drop_table(table)
    op.drop_constraint("fk_documents_current_version", "documents", type_="foreignkey")
    op.drop_table("document_versions")
    op.drop_constraint("ck_documents_status", "documents", type_="check")
    op.create_check_constraint(
        "ck_documents_status",
        "documents",
        "status IN ('PENDING_REVIEW', 'VERIFIED', 'REJECTED')",
    )
    for column in (
        "updated_at",
        "current_version_id",
        "metadata_json",
        "expiration_date",
        "description",
        "title",
        "retention_policy_id",
        "category_id",
    ):
        op.drop_column("documents", column)
    op.drop_table("retention_policies")
    op.drop_table("document_categories")
