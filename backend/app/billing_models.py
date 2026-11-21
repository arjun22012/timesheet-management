import uuid
from datetime import date, datetime

from sqlalchemy import (
    JSON,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.models import utcnow


class LegalEntity(Base):
    __tablename__ = "legal_entities"
    __table_args__ = (
        UniqueConstraint("tenant_id", "code", name="uq_legal_entities_tenant_code"),
        UniqueConstraint("id", "tenant_id", name="uq_legal_entities_id_tenant"),
        CheckConstraint("status IN ('ACTIVE', 'INACTIVE')", name="ck_legal_entity_status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    code: Mapped[str] = mapped_column(String(30))
    registered_name: Mapped[str] = mapped_column(String(200))
    registration_number: Mapped[str] = mapped_column(String(100))
    jurisdiction: Mapped[str] = mapped_column(String(2))
    tax_identifier: Mapped[str] = mapped_column(String(100))
    address_line1: Mapped[str] = mapped_column(String(200))
    city: Mapped[str] = mapped_column(String(120))
    postal_code: Mapped[str] = mapped_column(String(30))
    country: Mapped[str] = mapped_column(String(2))
    base_currency: Mapped[str] = mapped_column(String(3))
    status: Mapped[str] = mapped_column(String(20), default="ACTIVE")
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ProjectBillingTerms(Base):
    __tablename__ = "project_billing_terms"
    __table_args__ = (
        ForeignKeyConstraint(
            ["project_id", "tenant_id", "client_id"],
            ["projects.id", "projects.tenant_id", "projects.client_id"],
            name="fk_billing_terms_project_tenant_client",
        ),
        ForeignKeyConstraint(
            ["legal_entity_id", "tenant_id"],
            ["legal_entities.id", "legal_entities.tenant_id"],
            name="fk_billing_terms_legal_entity_tenant",
        ),
        UniqueConstraint("tenant_id", "project_id", name="uq_billing_terms_project"),
        UniqueConstraint("id", "tenant_id", name="uq_billing_terms_id_tenant"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    project_id: Mapped[uuid.UUID] = mapped_column(index=True)
    client_id: Mapped[uuid.UUID] = mapped_column(index=True)
    legal_entity_id: Mapped[uuid.UUID] = mapped_column(index=True)
    currency: Mapped[str] = mapped_column(String(3))
    payment_terms_days: Mapped[int] = mapped_column(Integer, default=30)
    tax_rate_basis_points: Mapped[int] = mapped_column(Integer, default=2000)
    purchase_order_reference: Mapped[str | None] = mapped_column(String(100))
    billing_recipient_email: Mapped[str] = mapped_column(String(320))
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AssignmentBillingRate(Base):
    __tablename__ = "assignment_billing_rates"
    __table_args__ = (
        ForeignKeyConstraint(
            ["worker_project_assignment_id", "tenant_id"],
            ["worker_project_assignments.id", "worker_project_assignments.tenant_id"],
            name="fk_billing_rate_assignment_tenant",
        ),
        UniqueConstraint(
            "tenant_id",
            "worker_project_assignment_id",
            "rate_type",
            "effective_start",
            name="uq_billing_rate_effective",
        ),
        UniqueConstraint("id", "tenant_id", name="uq_billing_rates_id_tenant"),
        CheckConstraint(
            "rate_type IN ('REGULAR', 'OVERTIME', 'OTHER')",
            name="ck_billing_rate_type",
        ),
        CheckConstraint("amount_minor > 0", name="ck_billing_rate_positive"),
        CheckConstraint(
            "effective_end IS NULL OR effective_end >= effective_start",
            name="ck_billing_rate_dates",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    worker_project_assignment_id: Mapped[uuid.UUID] = mapped_column(index=True)
    rate_type: Mapped[str] = mapped_column(String(20))
    unit: Mapped[str] = mapped_column(String(20), default="HOUR")
    amount_minor: Mapped[int] = mapped_column(Integer)
    currency: Mapped[str] = mapped_column(String(3))
    effective_start: Mapped[date] = mapped_column(Date)
    effective_end: Mapped[date | None] = mapped_column(Date)
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class InvoiceSettings(Base):
    __tablename__ = "invoice_settings"
    __table_args__ = (
        ForeignKeyConstraint(
            ["legal_entity_id", "tenant_id"],
            ["legal_entities.id", "legal_entities.tenant_id"],
            name="fk_invoice_settings_entity_tenant",
        ),
        UniqueConstraint("tenant_id", "legal_entity_id", name="uq_invoice_settings_entity"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    legal_entity_id: Mapped[uuid.UUID] = mapped_column(index=True)
    invoice_prefix: Mapped[str] = mapped_column(String(20), default="INV")
    credit_prefix: Mapped[str] = mapped_column(String(20), default="CN")
    default_payment_terms_days: Mapped[int] = mapped_column(Integer, default=30)
    bank_instructions: Mapped[str] = mapped_column(Text)
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class InvoiceSequence(Base):
    __tablename__ = "invoice_sequences"
    __table_args__ = (
        ForeignKeyConstraint(
            ["legal_entity_id", "tenant_id"],
            ["legal_entities.id", "legal_entities.tenant_id"],
            name="fk_invoice_sequence_entity_tenant",
        ),
        UniqueConstraint(
            "tenant_id",
            "legal_entity_id",
            "document_kind",
            "fiscal_year",
            name="uq_invoice_sequence_scope",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    legal_entity_id: Mapped[uuid.UUID] = mapped_column(index=True)
    document_kind: Mapped[str] = mapped_column(String(20))
    fiscal_year: Mapped[int] = mapped_column(Integer)
    prefix: Mapped[str] = mapped_column(String(20))
    next_number: Mapped[int] = mapped_column(Integer, default=1)
    last_issued_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Invoice(Base):
    __tablename__ = "invoices"
    __table_args__ = (
        ForeignKeyConstraint(
            ["legal_entity_id", "tenant_id"],
            ["legal_entities.id", "legal_entities.tenant_id"],
            name="fk_invoices_entity_tenant",
        ),
        ForeignKeyConstraint(
            ["client_id", "tenant_id"],
            ["clients.id", "clients.tenant_id"],
            name="fk_invoices_client_tenant",
        ),
        ForeignKeyConstraint(
            ["project_id", "tenant_id"],
            ["projects.id", "projects.tenant_id"],
            name="fk_invoices_project_tenant",
        ),
        UniqueConstraint("id", "tenant_id", name="uq_invoices_id_tenant"),
        UniqueConstraint("tenant_id", "invoice_number", name="uq_invoice_number"),
        CheckConstraint(
            "status IN ('DRAFT', 'PENDING_REVIEW', 'APPROVED_FOR_ISSUE', 'ISSUED', "
            "'PARTIALLY_PAID', 'PAID', 'CREDITED', 'VOIDED', 'CANCELED')",
            name="ck_invoice_status",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    legal_entity_id: Mapped[uuid.UUID] = mapped_column(index=True)
    client_id: Mapped[uuid.UUID] = mapped_column(index=True)
    project_id: Mapped[uuid.UUID] = mapped_column(index=True)
    currency: Mapped[str] = mapped_column(String(3))
    status: Mapped[str] = mapped_column(String(30), default="DRAFT")
    invoice_number: Mapped[str | None] = mapped_column(String(60))
    issue_date: Mapped[date | None] = mapped_column(Date)
    due_date: Mapped[date | None] = mapped_column(Date)
    recipient_email: Mapped[str] = mapped_column(String(320))
    purchase_order_reference: Mapped[str | None] = mapped_column(String(100))
    subtotal_minor: Mapped[int] = mapped_column(Integer)
    tax_minor: Mapped[int] = mapped_column(Integer)
    adjustment_minor: Mapped[int] = mapped_column(Integer, default=0)
    adjustment_reason: Mapped[str | None] = mapped_column(Text)
    total_minor: Mapped[int] = mapped_column(Integer)
    snapshot: Mapped[dict[str, object]] = mapped_column(JSON, default=dict)
    etag: Mapped[int] = mapped_column(Integer, default=1)
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    issued_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    issued_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class InvoiceLine(Base):
    __tablename__ = "invoice_lines"
    __table_args__ = (
        ForeignKeyConstraint(
            ["invoice_id", "tenant_id"],
            ["invoices.id", "invoices.tenant_id"],
            name="fk_invoice_lines_invoice_tenant",
        ),
        UniqueConstraint("id", "tenant_id", name="uq_invoice_lines_id_tenant"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    invoice_id: Mapped[uuid.UUID] = mapped_column(index=True)
    description: Mapped[str] = mapped_column(String(500))
    rate_type: Mapped[str] = mapped_column(String(20))
    quantity_minutes: Mapped[int] = mapped_column(Integer)
    unit_rate_minor: Mapped[int] = mapped_column(Integer)
    net_minor: Mapped[int] = mapped_column(Integer)
    tax_rate_basis_points: Mapped[int] = mapped_column(Integer)
    tax_minor: Mapped[int] = mapped_column(Integer)
    gross_minor: Mapped[int] = mapped_column(Integer)


class InvoiceSource(Base):
    __tablename__ = "invoice_sources"
    __table_args__ = (
        ForeignKeyConstraint(
            ["invoice_line_id", "tenant_id"],
            ["invoice_lines.id", "invoice_lines.tenant_id"],
            name="fk_invoice_sources_line_tenant",
        ),
        ForeignKeyConstraint(
            ["timesheet_version_id", "tenant_id"],
            ["timesheet_versions.id", "timesheet_versions.tenant_id"],
            name="fk_invoice_sources_version_tenant",
        ),
        ForeignKeyConstraint(
            ["timesheet_entry_id", "tenant_id"],
            ["timesheet_entries.id", "timesheet_entries.tenant_id"],
            name="fk_invoice_sources_entry_tenant",
        ),
        ForeignKeyConstraint(
            ["billing_rate_id", "tenant_id"],
            ["assignment_billing_rates.id", "assignment_billing_rates.tenant_id"],
            name="fk_invoice_sources_rate_tenant",
        ),
        UniqueConstraint(
            "tenant_id",
            "timesheet_entry_id",
            "rate_type",
            name="uq_invoice_source_entry_type",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    invoice_line_id: Mapped[uuid.UUID] = mapped_column(index=True)
    timesheet_version_id: Mapped[uuid.UUID] = mapped_column(index=True)
    timesheet_entry_id: Mapped[uuid.UUID] = mapped_column(index=True)
    billing_rate_id: Mapped[uuid.UUID] = mapped_column(index=True)
    rate_type: Mapped[str] = mapped_column(String(20))
    minutes: Mapped[int] = mapped_column(Integer)


class InvoiceReview(Base):
    __tablename__ = "invoice_reviews"
    __table_args__ = (
        ForeignKeyConstraint(
            ["invoice_id", "tenant_id"],
            ["invoices.id", "invoices.tenant_id"],
            name="fk_invoice_reviews_invoice_tenant",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    invoice_id: Mapped[uuid.UUID] = mapped_column(index=True)
    reviewer_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    decision: Mapped[str] = mapped_column(String(20))
    comment: Mapped[str | None] = mapped_column(Text)
    decided_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class InvoiceHistory(Base):
    __tablename__ = "invoice_history"
    __table_args__ = (
        ForeignKeyConstraint(
            ["invoice_id", "tenant_id"],
            ["invoices.id", "invoices.tenant_id"],
            name="fk_invoice_history_invoice_tenant",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    invoice_id: Mapped[uuid.UUID] = mapped_column(index=True)
    action: Mapped[str] = mapped_column(String(60))
    from_status: Mapped[str | None] = mapped_column(String(30))
    to_status: Mapped[str] = mapped_column(String(30))
    actor_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    comment: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class InvoiceDocument(Base):
    __tablename__ = "invoice_documents"
    __table_args__ = (
        ForeignKeyConstraint(
            ["document_id", "tenant_id"],
            ["documents.id", "documents.tenant_id"],
            name="fk_invoice_documents_document_tenant",
        ),
        ForeignKeyConstraint(
            ["invoice_id", "tenant_id"],
            ["invoices.id", "invoices.tenant_id"],
            name="fk_invoice_documents_invoice_tenant",
        ),
        UniqueConstraint("document_id", name="uq_invoice_documents_document"),
    )

    document_id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    invoice_id: Mapped[uuid.UUID] = mapped_column(index=True)
    is_primary: Mapped[bool] = mapped_column(default=True)


class CreditNote(Base):
    __tablename__ = "credit_notes"
    __table_args__ = (
        ForeignKeyConstraint(
            ["invoice_id", "tenant_id"],
            ["invoices.id", "invoices.tenant_id"],
            name="fk_credit_notes_invoice_tenant",
        ),
        UniqueConstraint("id", "tenant_id", name="uq_credit_notes_id_tenant"),
        UniqueConstraint("tenant_id", "credit_number", name="uq_credit_note_number"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    invoice_id: Mapped[uuid.UUID] = mapped_column(index=True)
    credit_number: Mapped[str] = mapped_column(String(60))
    reason: Mapped[str] = mapped_column(Text)
    net_minor: Mapped[int] = mapped_column(Integer)
    tax_minor: Mapped[int] = mapped_column(Integer)
    total_minor: Mapped[int] = mapped_column(Integer)
    snapshot: Mapped[dict[str, object]] = mapped_column(JSON)
    issued_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    issued_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class CreditNoteLine(Base):
    __tablename__ = "credit_note_lines"
    __table_args__ = (
        ForeignKeyConstraint(
            ["credit_note_id", "tenant_id"],
            ["credit_notes.id", "credit_notes.tenant_id"],
            name="fk_credit_note_lines_credit_tenant",
        ),
        ForeignKeyConstraint(
            ["invoice_line_id", "tenant_id"],
            ["invoice_lines.id", "invoice_lines.tenant_id"],
            name="fk_credit_note_lines_invoice_line_tenant",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    credit_note_id: Mapped[uuid.UUID] = mapped_column(index=True)
    invoice_line_id: Mapped[uuid.UUID | None] = mapped_column(index=True)
    description: Mapped[str] = mapped_column(String(500))
    net_minor: Mapped[int] = mapped_column(Integer)
    tax_minor: Mapped[int] = mapped_column(Integer)
    total_minor: Mapped[int] = mapped_column(Integer)


class Payment(Base):
    __tablename__ = "payments"
    __table_args__ = (
        ForeignKeyConstraint(
            ["client_id", "tenant_id"],
            ["clients.id", "clients.tenant_id"],
            name="fk_payments_client_tenant",
        ),
        UniqueConstraint("id", "tenant_id", name="uq_payments_id_tenant"),
        CheckConstraint("amount_minor > 0", name="ck_payment_amount_positive"),
        CheckConstraint("status IN ('POSTED', 'REVERSED')", name="ck_payment_status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    client_id: Mapped[uuid.UUID] = mapped_column(index=True)
    received_date: Mapped[date] = mapped_column(Date)
    currency: Mapped[str] = mapped_column(String(3))
    amount_minor: Mapped[int] = mapped_column(Integer)
    method: Mapped[str] = mapped_column(String(40))
    external_reference: Mapped[str] = mapped_column(String(120))
    status: Mapped[str] = mapped_column(String(20), default="POSTED")
    recorded_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class PaymentAllocation(Base):
    __tablename__ = "payment_allocations"
    __table_args__ = (
        ForeignKeyConstraint(
            ["payment_id", "tenant_id"],
            ["payments.id", "payments.tenant_id"],
            name="fk_allocations_payment_tenant",
        ),
        ForeignKeyConstraint(
            ["invoice_id", "tenant_id"],
            ["invoices.id", "invoices.tenant_id"],
            name="fk_allocations_invoice_tenant",
        ),
        UniqueConstraint(
            "tenant_id",
            "payment_id",
            "invoice_id",
            name="uq_payment_invoice_allocation",
        ),
        CheckConstraint("amount_minor > 0", name="ck_allocation_amount_positive"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    payment_id: Mapped[uuid.UUID] = mapped_column(index=True)
    invoice_id: Mapped[uuid.UUID] = mapped_column(index=True)
    amount_minor: Mapped[int] = mapped_column(Integer)
    allocated_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    allocated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class PaymentReversal(Base):
    __tablename__ = "payment_reversals"
    __table_args__ = (
        ForeignKeyConstraint(
            ["payment_id", "tenant_id"],
            ["payments.id", "payments.tenant_id"],
            name="fk_reversals_payment_tenant",
        ),
        UniqueConstraint("tenant_id", "payment_id", name="uq_payment_reversal"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    payment_id: Mapped[uuid.UUID] = mapped_column(index=True)
    reason: Mapped[str] = mapped_column(Text)
    reversed_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    reversed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
