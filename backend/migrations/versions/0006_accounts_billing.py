"""Add legal-entity billing, invoices, credits, and payment ledger.

Revision ID: 0006
Revises: 0005
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0006"
down_revision: str | None = "0005"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UUID = postgresql.UUID(as_uuid=True)


def base_columns() -> list[sa.Column]:
    return [
        sa.Column("id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
    ]


def upgrade() -> None:
    op.create_unique_constraint(
        "uq_projects_id_tenant_client",
        "projects",
        ["id", "tenant_id", "client_id"],
    )
    op.create_unique_constraint(
        "uq_timesheet_entries_id_tenant",
        "timesheet_entries",
        ["id", "tenant_id"],
    )
    op.drop_constraint("ck_documents_type", "documents", type_="check")
    op.create_check_constraint(
        "ck_documents_type",
        "documents",
        "document_type IN ('VISA', 'PASSPORT', 'MSA', 'PO', 'OTHER_CONTRACT', "
        "'TIMESHEET_SUPPORT', 'INVOICE_PDF')",
    )
    op.create_table(
        "legal_entities",
        *base_columns(),
        sa.Column("code", sa.String(30), nullable=False),
        sa.Column("registered_name", sa.String(200), nullable=False),
        sa.Column("registration_number", sa.String(100), nullable=False),
        sa.Column("jurisdiction", sa.String(2), nullable=False),
        sa.Column("tax_identifier", sa.String(100), nullable=False),
        sa.Column("address_line1", sa.String(200), nullable=False),
        sa.Column("city", sa.String(120), nullable=False),
        sa.Column("postal_code", sa.String(30), nullable=False),
        sa.Column("country", sa.String(2), nullable=False),
        sa.Column("base_currency", sa.String(3), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("created_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("tenant_id", "code", name="uq_legal_entities_tenant_code"),
        sa.UniqueConstraint("id", "tenant_id", name="uq_legal_entities_id_tenant"),
        sa.CheckConstraint(
            "status IN ('ACTIVE', 'INACTIVE')",
            name="ck_legal_entity_status",
        ),
    )
    op.create_table(
        "project_billing_terms",
        *base_columns(),
        sa.Column("project_id", UUID, nullable=False),
        sa.Column("client_id", UUID, nullable=False),
        sa.Column("legal_entity_id", UUID, nullable=False),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("payment_terms_days", sa.Integer(), nullable=False),
        sa.Column("tax_rate_basis_points", sa.Integer(), nullable=False),
        sa.Column("purchase_order_reference", sa.String(100)),
        sa.Column("billing_recipient_email", sa.String(320), nullable=False),
        sa.Column("created_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["project_id", "tenant_id", "client_id"],
            ["projects.id", "projects.tenant_id", "projects.client_id"],
            name="fk_billing_terms_project_tenant_client",
        ),
        sa.ForeignKeyConstraint(
            ["legal_entity_id", "tenant_id"],
            ["legal_entities.id", "legal_entities.tenant_id"],
            name="fk_billing_terms_legal_entity_tenant",
        ),
        sa.UniqueConstraint("tenant_id", "project_id", name="uq_billing_terms_project"),
        sa.UniqueConstraint("id", "tenant_id", name="uq_billing_terms_id_tenant"),
    )
    op.create_table(
        "assignment_billing_rates",
        *base_columns(),
        sa.Column("worker_project_assignment_id", UUID, nullable=False),
        sa.Column("rate_type", sa.String(20), nullable=False),
        sa.Column("unit", sa.String(20), nullable=False),
        sa.Column("amount_minor", sa.Integer(), nullable=False),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("effective_start", sa.Date(), nullable=False),
        sa.Column("effective_end", sa.Date()),
        sa.Column("created_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["worker_project_assignment_id", "tenant_id"],
            ["worker_project_assignments.id", "worker_project_assignments.tenant_id"],
            name="fk_billing_rate_assignment_tenant",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "worker_project_assignment_id",
            "rate_type",
            "effective_start",
            name="uq_billing_rate_effective",
        ),
        sa.UniqueConstraint("id", "tenant_id", name="uq_billing_rates_id_tenant"),
        sa.CheckConstraint(
            "rate_type IN ('REGULAR', 'OVERTIME', 'OTHER')",
            name="ck_billing_rate_type",
        ),
        sa.CheckConstraint("amount_minor > 0", name="ck_billing_rate_positive"),
        sa.CheckConstraint(
            "effective_end IS NULL OR effective_end >= effective_start",
            name="ck_billing_rate_dates",
        ),
    )
    op.create_table(
        "invoice_settings",
        *base_columns(),
        sa.Column("legal_entity_id", UUID, nullable=False),
        sa.Column("invoice_prefix", sa.String(20), nullable=False),
        sa.Column("credit_prefix", sa.String(20), nullable=False),
        sa.Column("default_payment_terms_days", sa.Integer(), nullable=False),
        sa.Column("bank_instructions", sa.Text(), nullable=False),
        sa.Column("created_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["legal_entity_id", "tenant_id"],
            ["legal_entities.id", "legal_entities.tenant_id"],
            name="fk_invoice_settings_entity_tenant",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "legal_entity_id",
            name="uq_invoice_settings_entity",
        ),
    )
    op.create_table(
        "invoice_sequences",
        *base_columns(),
        sa.Column("legal_entity_id", UUID, nullable=False),
        sa.Column("document_kind", sa.String(20), nullable=False),
        sa.Column("fiscal_year", sa.Integer(), nullable=False),
        sa.Column("prefix", sa.String(20), nullable=False),
        sa.Column("next_number", sa.Integer(), nullable=False),
        sa.Column("last_issued_at", sa.DateTime(timezone=True)),
        sa.ForeignKeyConstraint(
            ["legal_entity_id", "tenant_id"],
            ["legal_entities.id", "legal_entities.tenant_id"],
            name="fk_invoice_sequence_entity_tenant",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "legal_entity_id",
            "document_kind",
            "fiscal_year",
            name="uq_invoice_sequence_scope",
        ),
    )
    op.create_table(
        "invoices",
        *base_columns(),
        sa.Column("legal_entity_id", UUID, nullable=False),
        sa.Column("client_id", UUID, nullable=False),
        sa.Column("project_id", UUID, nullable=False),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("status", sa.String(30), nullable=False),
        sa.Column("invoice_number", sa.String(60)),
        sa.Column("issue_date", sa.Date()),
        sa.Column("due_date", sa.Date()),
        sa.Column("recipient_email", sa.String(320), nullable=False),
        sa.Column("purchase_order_reference", sa.String(100)),
        sa.Column("subtotal_minor", sa.Integer(), nullable=False),
        sa.Column("tax_minor", sa.Integer(), nullable=False),
        sa.Column("adjustment_minor", sa.Integer(), nullable=False),
        sa.Column("adjustment_reason", sa.Text()),
        sa.Column("total_minor", sa.Integer(), nullable=False),
        sa.Column("snapshot", postgresql.JSONB(), nullable=False),
        sa.Column("etag", sa.Integer(), nullable=False),
        sa.Column("created_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("issued_by", UUID, sa.ForeignKey("users.id")),
        sa.Column("issued_at", sa.DateTime(timezone=True)),
        sa.ForeignKeyConstraint(
            ["legal_entity_id", "tenant_id"],
            ["legal_entities.id", "legal_entities.tenant_id"],
            name="fk_invoices_entity_tenant",
        ),
        sa.ForeignKeyConstraint(
            ["client_id", "tenant_id"],
            ["clients.id", "clients.tenant_id"],
            name="fk_invoices_client_tenant",
        ),
        sa.ForeignKeyConstraint(
            ["project_id", "tenant_id"],
            ["projects.id", "projects.tenant_id"],
            name="fk_invoices_project_tenant",
        ),
        sa.UniqueConstraint("id", "tenant_id", name="uq_invoices_id_tenant"),
        sa.UniqueConstraint("tenant_id", "invoice_number", name="uq_invoice_number"),
        sa.CheckConstraint(
            "status IN ('DRAFT', 'PENDING_REVIEW', 'APPROVED_FOR_ISSUE', 'ISSUED', "
            "'PARTIALLY_PAID', 'PAID', 'CREDITED', 'VOIDED', 'CANCELED')",
            name="ck_invoice_status",
        ),
    )
    op.create_table(
        "invoice_lines",
        *base_columns(),
        sa.Column("invoice_id", UUID, nullable=False),
        sa.Column("description", sa.String(500), nullable=False),
        sa.Column("rate_type", sa.String(20), nullable=False),
        sa.Column("quantity_minutes", sa.Integer(), nullable=False),
        sa.Column("unit_rate_minor", sa.Integer(), nullable=False),
        sa.Column("net_minor", sa.Integer(), nullable=False),
        sa.Column("tax_rate_basis_points", sa.Integer(), nullable=False),
        sa.Column("tax_minor", sa.Integer(), nullable=False),
        sa.Column("gross_minor", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["invoice_id", "tenant_id"],
            ["invoices.id", "invoices.tenant_id"],
            name="fk_invoice_lines_invoice_tenant",
        ),
        sa.UniqueConstraint("id", "tenant_id", name="uq_invoice_lines_id_tenant"),
    )
    op.create_table(
        "invoice_sources",
        *base_columns(),
        sa.Column("invoice_line_id", UUID, nullable=False),
        sa.Column("timesheet_version_id", UUID, nullable=False),
        sa.Column("timesheet_entry_id", UUID, nullable=False),
        sa.Column("billing_rate_id", UUID, nullable=False),
        sa.Column("rate_type", sa.String(20), nullable=False),
        sa.Column("minutes", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["invoice_line_id", "tenant_id"],
            ["invoice_lines.id", "invoice_lines.tenant_id"],
            name="fk_invoice_sources_line_tenant",
        ),
        sa.ForeignKeyConstraint(
            ["timesheet_version_id", "tenant_id"],
            ["timesheet_versions.id", "timesheet_versions.tenant_id"],
            name="fk_invoice_sources_version_tenant",
        ),
        sa.ForeignKeyConstraint(
            ["timesheet_entry_id", "tenant_id"],
            ["timesheet_entries.id", "timesheet_entries.tenant_id"],
            name="fk_invoice_sources_entry_tenant",
        ),
        sa.ForeignKeyConstraint(
            ["billing_rate_id", "tenant_id"],
            ["assignment_billing_rates.id", "assignment_billing_rates.tenant_id"],
            name="fk_invoice_sources_rate_tenant",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "timesheet_entry_id",
            "rate_type",
            name="uq_invoice_source_entry_type",
        ),
    )
    op.create_table(
        "invoice_reviews",
        *base_columns(),
        sa.Column("invoice_id", UUID, nullable=False),
        sa.Column("reviewer_id", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("decision", sa.String(20), nullable=False),
        sa.Column("comment", sa.Text()),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["invoice_id", "tenant_id"],
            ["invoices.id", "invoices.tenant_id"],
            name="fk_invoice_reviews_invoice_tenant",
        ),
    )
    op.create_table(
        "invoice_history",
        *base_columns(),
        sa.Column("invoice_id", UUID, nullable=False),
        sa.Column("action", sa.String(60), nullable=False),
        sa.Column("from_status", sa.String(30)),
        sa.Column("to_status", sa.String(30), nullable=False),
        sa.Column("actor_id", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("comment", sa.Text()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["invoice_id", "tenant_id"],
            ["invoices.id", "invoices.tenant_id"],
            name="fk_invoice_history_invoice_tenant",
        ),
    )
    op.create_table(
        "invoice_documents",
        sa.Column("document_id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("invoice_id", UUID, nullable=False),
        sa.Column("is_primary", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(
            ["document_id", "tenant_id"],
            ["documents.id", "documents.tenant_id"],
            name="fk_invoice_documents_document_tenant",
        ),
        sa.ForeignKeyConstraint(
            ["invoice_id", "tenant_id"],
            ["invoices.id", "invoices.tenant_id"],
            name="fk_invoice_documents_invoice_tenant",
        ),
        sa.UniqueConstraint("document_id", name="uq_invoice_documents_document"),
    )
    op.create_table(
        "credit_notes",
        *base_columns(),
        sa.Column("invoice_id", UUID, nullable=False),
        sa.Column("credit_number", sa.String(60), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("net_minor", sa.Integer(), nullable=False),
        sa.Column("tax_minor", sa.Integer(), nullable=False),
        sa.Column("total_minor", sa.Integer(), nullable=False),
        sa.Column("snapshot", postgresql.JSONB(), nullable=False),
        sa.Column("issued_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("issued_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["invoice_id", "tenant_id"],
            ["invoices.id", "invoices.tenant_id"],
            name="fk_credit_notes_invoice_tenant",
        ),
        sa.UniqueConstraint("id", "tenant_id", name="uq_credit_notes_id_tenant"),
        sa.UniqueConstraint("tenant_id", "credit_number", name="uq_credit_note_number"),
    )
    op.create_table(
        "credit_note_lines",
        *base_columns(),
        sa.Column("credit_note_id", UUID, nullable=False),
        sa.Column("invoice_line_id", UUID, nullable=True),
        sa.Column("description", sa.String(500), nullable=False),
        sa.Column("net_minor", sa.Integer(), nullable=False),
        sa.Column("tax_minor", sa.Integer(), nullable=False),
        sa.Column("total_minor", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["credit_note_id", "tenant_id"],
            ["credit_notes.id", "credit_notes.tenant_id"],
            name="fk_credit_note_lines_credit_tenant",
        ),
        sa.ForeignKeyConstraint(
            ["invoice_line_id", "tenant_id"],
            ["invoice_lines.id", "invoice_lines.tenant_id"],
            name="fk_credit_note_lines_invoice_line_tenant",
        ),
    )
    op.create_table(
        "payments",
        *base_columns(),
        sa.Column("client_id", UUID, nullable=False),
        sa.Column("received_date", sa.Date(), nullable=False),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("amount_minor", sa.Integer(), nullable=False),
        sa.Column("method", sa.String(40), nullable=False),
        sa.Column("external_reference", sa.String(120), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("recorded_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["client_id", "tenant_id"],
            ["clients.id", "clients.tenant_id"],
            name="fk_payments_client_tenant",
        ),
        sa.UniqueConstraint("id", "tenant_id", name="uq_payments_id_tenant"),
        sa.CheckConstraint("amount_minor > 0", name="ck_payment_amount_positive"),
        sa.CheckConstraint(
            "status IN ('POSTED', 'REVERSED')",
            name="ck_payment_status",
        ),
    )
    op.create_table(
        "payment_allocations",
        *base_columns(),
        sa.Column("payment_id", UUID, nullable=False),
        sa.Column("invoice_id", UUID, nullable=False),
        sa.Column("amount_minor", sa.Integer(), nullable=False),
        sa.Column("allocated_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("allocated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["payment_id", "tenant_id"],
            ["payments.id", "payments.tenant_id"],
            name="fk_allocations_payment_tenant",
        ),
        sa.ForeignKeyConstraint(
            ["invoice_id", "tenant_id"],
            ["invoices.id", "invoices.tenant_id"],
            name="fk_allocations_invoice_tenant",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "payment_id",
            "invoice_id",
            name="uq_payment_invoice_allocation",
        ),
        sa.CheckConstraint(
            "amount_minor > 0",
            name="ck_allocation_amount_positive",
        ),
    )
    op.create_table(
        "payment_reversals",
        *base_columns(),
        sa.Column("payment_id", UUID, nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("reversed_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("reversed_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["payment_id", "tenant_id"],
            ["payments.id", "payments.tenant_id"],
            name="fk_reversals_payment_tenant",
        ),
        sa.UniqueConstraint("tenant_id", "payment_id", name="uq_payment_reversal"),
    )
    tenant_tables = (
        "legal_entities",
        "project_billing_terms",
        "assignment_billing_rates",
        "invoice_settings",
        "invoice_sequences",
        "invoices",
        "invoice_lines",
        "invoice_sources",
        "invoice_reviews",
        "invoice_history",
        "invoice_documents",
        "credit_notes",
        "credit_note_lines",
        "payments",
        "payment_allocations",
        "payment_reversals",
    )
    for table in tenant_tables:
        op.create_index(f"ix_{table}_tenant_id", table, ["tenant_id"])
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
        CREATE OR REPLACE FUNCTION enforce_issued_invoice_immutable()
        RETURNS trigger
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
        AS $$
        BEGIN
            IF TG_OP = 'DELETE' AND OLD.invoice_number IS NOT NULL THEN
                RAISE EXCEPTION 'issued invoices are immutable';
            END IF;
            IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
            IF OLD.invoice_number IS NOT NULL AND (
                NEW.legal_entity_id IS DISTINCT FROM OLD.legal_entity_id
                OR NEW.client_id IS DISTINCT FROM OLD.client_id
                OR NEW.project_id IS DISTINCT FROM OLD.project_id
                OR NEW.currency IS DISTINCT FROM OLD.currency
                OR NEW.invoice_number IS DISTINCT FROM OLD.invoice_number
                OR NEW.issue_date IS DISTINCT FROM OLD.issue_date
                OR NEW.due_date IS DISTINCT FROM OLD.due_date
                OR NEW.recipient_email IS DISTINCT FROM OLD.recipient_email
                OR NEW.purchase_order_reference IS DISTINCT FROM OLD.purchase_order_reference
                OR NEW.subtotal_minor IS DISTINCT FROM OLD.subtotal_minor
                OR NEW.tax_minor IS DISTINCT FROM OLD.tax_minor
                OR NEW.adjustment_minor IS DISTINCT FROM OLD.adjustment_minor
                OR NEW.total_minor IS DISTINCT FROM OLD.total_minor
                OR NEW.snapshot IS DISTINCT FROM OLD.snapshot
            ) THEN
                RAISE EXCEPTION 'issued invoice financial contents are immutable';
            END IF;
            RETURN NEW;
        END;
        $$
        """
    )
    op.execute(
        """
        CREATE TRIGGER invoices_issued_immutable
        BEFORE UPDATE OR DELETE ON invoices
        FOR EACH ROW EXECUTE FUNCTION enforce_issued_invoice_immutable()
        """
    )
    op.execute(
        """
        CREATE OR REPLACE FUNCTION reject_financial_history_mutation()
        RETURNS trigger
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
        AS $$
        BEGIN
            RAISE EXCEPTION 'financial history is append-only';
        END;
        $$
        """
    )
    for table in (
        "credit_notes",
        "credit_note_lines",
        "payment_allocations",
        "payment_reversals",
        "invoice_history",
    ):
        op.execute(
            f"""
            CREATE TRIGGER {table}_append_only
            BEFORE UPDATE OR DELETE ON {table}
            FOR EACH ROW EXECUTE FUNCTION reject_financial_history_mutation()
            """
        )
    op.execute(
        """
        CREATE OR REPLACE FUNCTION enforce_payment_reversal_only()
        RETURNS trigger
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
        AS $$
        BEGIN
            IF TG_OP = 'DELETE' THEN
                RAISE EXCEPTION 'posted payments are immutable';
            END IF;
            IF NEW.client_id IS DISTINCT FROM OLD.client_id
                OR NEW.received_date IS DISTINCT FROM OLD.received_date
                OR NEW.currency IS DISTINCT FROM OLD.currency
                OR NEW.amount_minor IS DISTINCT FROM OLD.amount_minor
                OR NEW.method IS DISTINCT FROM OLD.method
                OR NEW.external_reference IS DISTINCT FROM OLD.external_reference
                OR NOT (OLD.status = 'POSTED' AND NEW.status = 'REVERSED')
            THEN
                RAISE EXCEPTION 'payments may only transition from posted to reversed';
            END IF;
            RETURN NEW;
        END;
        $$
        """
    )
    op.execute(
        """
        CREATE TRIGGER payments_reversal_only
        BEFORE UPDATE OR DELETE ON payments
        FOR EACH ROW EXECUTE FUNCTION enforce_payment_reversal_only()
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
              + (SELECT count(*) FROM public.timesheet_version_documents
                 WHERE document_id = target_id AND is_primary)
              + (SELECT count(*) FROM public.invoice_documents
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
    op.execute(
        """
        CREATE CONSTRAINT TRIGGER invoice_documents_exactly_one_primary_owner
        AFTER INSERT OR UPDATE OR DELETE ON invoice_documents
        DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION enforce_document_primary_owner()
        """
    )


def downgrade() -> None:
    op.execute(
        "DROP TRIGGER IF EXISTS invoice_documents_exactly_one_primary_owner ON invoice_documents"
    )
    op.execute("DROP TRIGGER IF EXISTS payments_reversal_only ON payments")
    op.execute("DROP FUNCTION IF EXISTS enforce_payment_reversal_only()")
    for table in (
        "credit_notes",
        "credit_note_lines",
        "payment_allocations",
        "payment_reversals",
        "invoice_history",
    ):
        op.execute(f"DROP TRIGGER IF EXISTS {table}_append_only ON {table}")
    op.execute("DROP FUNCTION IF EXISTS reject_financial_history_mutation()")
    op.execute("DROP TRIGGER IF EXISTS invoices_issued_immutable ON invoices")
    op.execute("DROP FUNCTION IF EXISTS enforce_issued_invoice_immutable()")
    for table in (
        "payment_reversals",
        "payment_allocations",
        "payments",
        "credit_note_lines",
        "credit_notes",
        "invoice_documents",
        "invoice_history",
        "invoice_reviews",
        "invoice_sources",
        "invoice_lines",
        "invoices",
        "invoice_sequences",
        "invoice_settings",
        "assignment_billing_rates",
        "project_billing_terms",
        "legal_entities",
    ):
        op.drop_table(table)
    op.drop_constraint("ck_documents_type", "documents", type_="check")
    op.create_check_constraint(
        "ck_documents_type",
        "documents",
        "document_type IN ('VISA', 'PASSPORT', 'MSA', 'PO', 'OTHER_CONTRACT', 'TIMESHEET_SUPPORT')",
    )
    op.drop_constraint(
        "uq_timesheet_entries_id_tenant",
        "timesheet_entries",
        type_="unique",
    )
    op.drop_constraint(
        "uq_projects_id_tenant_client",
        "projects",
        type_="unique",
    )
