"""Add workers, projects, typed documents, and safe extraction review.

Revision ID: 0003
Revises: 0002
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0003"
down_revision: str | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UUID = postgresql.UUID(as_uuid=True)


def audit_columns() -> list[sa.Column]:
    return [
        sa.Column("created_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    ]


def upgrade() -> None:
    op.create_unique_constraint(
        "uq_vendors_assignment_chain",
        "vendors",
        ["id", "tenant_id", "client_id", "implementation_id"],
    )
    op.create_table(
        "workers",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("employee_number", sa.String(30), nullable=False),
        sa.Column("legal_first_name", sa.String(100), nullable=False),
        sa.Column("legal_last_name", sa.String(100), nullable=False),
        sa.Column("preferred_name", sa.String(100)),
        sa.Column("work_email", sa.String(320), nullable=False),
        sa.Column("phone", sa.String(20)),
        sa.Column("technology_skills", postgresql.JSONB(), nullable=False),
        sa.Column("university", sa.String(200)),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        *audit_columns(),
        sa.UniqueConstraint("tenant_id", "employee_number", name="uq_workers_tenant_number"),
        sa.UniqueConstraint("id", "tenant_id", name="uq_workers_id_tenant"),
        sa.CheckConstraint(
            "status IN ('DRAFT', 'ACTIVE', 'INACTIVE')",
            name="ck_workers_status",
        ),
    )
    op.create_index("ix_workers_tenant_id", "workers", ["tenant_id"])
    op.create_table(
        "worker_private_details",
        sa.Column("worker_id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("address_line1", sa.String(200), nullable=False),
        sa.Column("address_line2", sa.String(200)),
        sa.Column("city", sa.String(120), nullable=False),
        sa.Column("region", sa.String(120)),
        sa.Column("postal_code", sa.String(30), nullable=False),
        sa.Column("country", sa.String(2), nullable=False),
        sa.Column("passport_number", sa.String(100), nullable=False),
        sa.Column("visa_status", sa.String(50), nullable=False),
        sa.Column("visa_expiry_date", sa.Date()),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("updated_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["worker_id", "tenant_id"],
            ["workers.id", "workers.tenant_id"],
            name="fk_worker_private_worker_tenant",
        ),
    )
    op.create_index(
        "ix_worker_private_details_tenant_id",
        "worker_private_details",
        ["tenant_id"],
    )
    op.create_table(
        "projects",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("client_id", UUID, nullable=False),
        sa.Column("implementation_id", UUID, nullable=False),
        sa.Column("vendor_id", UUID, nullable=False),
        sa.Column("code", sa.String(30), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("technology_stack", postgresql.JSONB(), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date()),
        sa.Column("location_type", sa.String(20), nullable=False),
        sa.Column("location_city", sa.String(120)),
        sa.Column("location_country", sa.String(2), nullable=False),
        sa.Column("manager_name", sa.String(160), nullable=False),
        sa.Column("manager_email", sa.String(320), nullable=False),
        sa.Column("manager_phone", sa.String(20)),
        sa.Column("version", sa.Integer(), nullable=False),
        *audit_columns(),
        sa.ForeignKeyConstraint(
            ["client_id", "tenant_id"],
            ["clients.id", "clients.tenant_id"],
            name="fk_projects_client_tenant",
        ),
        sa.ForeignKeyConstraint(
            ["implementation_id", "tenant_id", "client_id"],
            ["implementations.id", "implementations.tenant_id", "implementations.client_id"],
            name="fk_projects_implementation_tenant_client",
        ),
        sa.ForeignKeyConstraint(
            ["vendor_id", "tenant_id", "client_id", "implementation_id"],
            [
                "vendors.id",
                "vendors.tenant_id",
                "vendors.client_id",
                "vendors.implementation_id",
            ],
            name="fk_projects_vendor_tenant_chain",
        ),
        sa.UniqueConstraint("tenant_id", "code", name="uq_projects_tenant_code"),
        sa.UniqueConstraint("id", "tenant_id", name="uq_projects_id_tenant"),
        sa.UniqueConstraint(
            "id",
            "tenant_id",
            "client_id",
            "implementation_id",
            "vendor_id",
            name="uq_projects_assignment_chain",
        ),
        sa.CheckConstraint(
            "status IN ('PLANNED', 'ACTIVE', 'ON_HOLD', 'COMPLETED')",
            name="ck_projects_status",
        ),
        sa.CheckConstraint(
            "end_date IS NULL OR end_date >= start_date",
            name="ck_projects_date_order",
        ),
    )
    for column in ("tenant_id", "client_id", "implementation_id", "vendor_id"):
        op.create_index(f"ix_projects_{column}", "projects", [column])
    op.create_table(
        "worker_project_assignments",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("worker_id", UUID, nullable=False),
        sa.Column("project_id", UUID, nullable=False),
        sa.Column("client_id", UUID, nullable=False),
        sa.Column("implementation_id", UUID, nullable=False),
        sa.Column("vendor_id", UUID, nullable=False),
        sa.Column("role_title", sa.String(120), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date()),
        sa.Column("created_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["worker_id", "tenant_id"],
            ["workers.id", "workers.tenant_id"],
            name="fk_worker_project_worker_tenant",
        ),
        sa.ForeignKeyConstraint(
            ["project_id", "tenant_id", "client_id", "implementation_id", "vendor_id"],
            [
                "projects.id",
                "projects.tenant_id",
                "projects.client_id",
                "projects.implementation_id",
                "projects.vendor_id",
            ],
            name="fk_worker_project_assignment_chain",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "worker_id",
            "project_id",
            name="uq_worker_project_assignment",
        ),
        sa.CheckConstraint(
            "end_date IS NULL OR end_date >= start_date",
            name="ck_worker_project_assignment_dates",
        ),
    )
    for column in ("tenant_id", "worker_id", "project_id"):
        op.create_index(
            f"ix_worker_project_assignments_{column}",
            "worker_project_assignments",
            [column],
        )
    op.create_table(
        "documents",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("document_type", sa.String(30), nullable=False),
        sa.Column("status", sa.String(30), nullable=False),
        sa.Column("object_key", sa.String(500), nullable=False),
        sa.Column("original_filename", sa.String(255), nullable=False),
        sa.Column("safe_filename", sa.String(255), nullable=False),
        sa.Column("detected_mime", sa.String(100), nullable=False),
        sa.Column("byte_size", sa.Integer(), nullable=False),
        sa.Column("checksum_sha256", sa.String(64), nullable=False),
        sa.Column("uploaded_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("uploaded_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("tenant_id", "object_key", name="uq_documents_tenant_object_key"),
        sa.UniqueConstraint("id", "tenant_id", name="uq_documents_id_tenant"),
        sa.CheckConstraint(
            "document_type IN ('VISA', 'PASSPORT', 'MSA', 'PO', 'OTHER_CONTRACT')",
            name="ck_documents_type",
        ),
        sa.CheckConstraint(
            "status IN ('PENDING_REVIEW', 'VERIFIED', 'REJECTED')",
            name="ck_documents_status",
        ),
        sa.CheckConstraint(
            "byte_size > 0 AND byte_size <= 20971520",
            name="ck_documents_size",
        ),
    )
    op.create_index("ix_documents_tenant_id", "documents", ["tenant_id"])
    op.create_table(
        "worker_documents",
        sa.Column("document_id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("worker_id", UUID, nullable=False),
        sa.Column("is_primary", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(
            ["document_id", "tenant_id"],
            ["documents.id", "documents.tenant_id"],
            name="fk_worker_documents_document_tenant",
        ),
        sa.ForeignKeyConstraint(
            ["worker_id", "tenant_id"],
            ["workers.id", "workers.tenant_id"],
            name="fk_worker_documents_worker_tenant",
        ),
        sa.UniqueConstraint("document_id", name="uq_worker_documents_document"),
    )
    op.create_index("ix_worker_documents_tenant_id", "worker_documents", ["tenant_id"])
    op.create_index("ix_worker_documents_worker_id", "worker_documents", ["worker_id"])
    op.create_table(
        "project_documents",
        sa.Column("document_id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("project_id", UUID, nullable=False),
        sa.Column("is_primary", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(
            ["document_id", "tenant_id"],
            ["documents.id", "documents.tenant_id"],
            name="fk_project_documents_document_tenant",
        ),
        sa.ForeignKeyConstraint(
            ["project_id", "tenant_id"],
            ["projects.id", "projects.tenant_id"],
            name="fk_project_documents_project_tenant",
        ),
        sa.UniqueConstraint("document_id", name="uq_project_documents_document"),
    )
    op.create_index("ix_project_documents_tenant_id", "project_documents", ["tenant_id"])
    op.create_index("ix_project_documents_project_id", "project_documents", ["project_id"])
    op.create_table(
        "document_extractions",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("document_id", UUID, nullable=False),
        sa.Column("provider", sa.String(100), nullable=False),
        sa.Column("provider_version", sa.String(50), nullable=False),
        sa.Column("proposed_expiry_date", sa.Date()),
        sa.Column("confidence", sa.Numeric(5, 4), nullable=False),
        sa.Column("status", sa.String(30), nullable=False),
        sa.Column("requires_manual_review", sa.Boolean(), nullable=False),
        sa.Column("reviewer_id", UUID, sa.ForeignKey("users.id")),
        sa.Column("reviewed_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["document_id", "tenant_id"],
            ["documents.id", "documents.tenant_id"],
            name="fk_document_extractions_document_tenant",
        ),
        sa.CheckConstraint(
            "status IN ('MANUAL_REVIEW', 'CONFIRMED', 'REJECTED')",
            name="ck_document_extractions_status",
        ),
        sa.CheckConstraint(
            "confidence >= 0 AND confidence <= 1",
            name="ck_extractions_confidence",
        ),
    )
    op.create_index("ix_document_extractions_tenant_id", "document_extractions", ["tenant_id"])
    for table in (
        "workers",
        "worker_private_details",
        "projects",
        "worker_project_assignments",
        "documents",
        "worker_documents",
        "project_documents",
        "document_extractions",
    ):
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
        CREATE FUNCTION enforce_document_primary_owner()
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
            INTO owner_count;
            IF owner_count <> 1 THEN
                RAISE EXCEPTION 'document % must have exactly one primary owner', target_id;
            END IF;
            IF TG_OP = 'DELETE' THEN
                RETURN OLD;
            END IF;
            RETURN NEW;
        END;
        $$
        """
    )
    for table in ("documents", "worker_documents", "project_documents"):
        op.execute(
            f"""
            CREATE CONSTRAINT TRIGGER {table}_exactly_one_primary_owner
            AFTER INSERT OR UPDATE OR DELETE ON {table}
            DEFERRABLE INITIALLY DEFERRED
            FOR EACH ROW EXECUTE FUNCTION enforce_document_primary_owner()
            """
        )


def downgrade() -> None:
    for table in ("documents", "worker_documents", "project_documents"):
        op.execute(f"DROP TRIGGER IF EXISTS {table}_exactly_one_primary_owner ON {table}")
    op.execute("DROP FUNCTION IF EXISTS enforce_document_primary_owner()")
    for table in (
        "document_extractions",
        "project_documents",
        "worker_documents",
        "documents",
        "worker_project_assignments",
        "projects",
        "worker_private_details",
        "workers",
    ):
        op.drop_table(table)
    op.drop_constraint("uq_vendors_assignment_chain", "vendors", type_="unique")
