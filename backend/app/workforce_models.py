import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.models import utcnow


class Worker(Base):
    __tablename__ = "workers"
    __table_args__ = (
        UniqueConstraint("tenant_id", "employee_number", name="uq_workers_tenant_number"),
        UniqueConstraint("id", "tenant_id", name="uq_workers_id_tenant"),
        CheckConstraint("status IN ('DRAFT', 'ACTIVE', 'INACTIVE')", name="ck_workers_status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    employee_number: Mapped[str] = mapped_column(String(30))
    legal_first_name: Mapped[str] = mapped_column(String(100))
    legal_last_name: Mapped[str] = mapped_column(String(100))
    preferred_name: Mapped[str | None] = mapped_column(String(100))
    work_email: Mapped[str] = mapped_column(String(320))
    phone: Mapped[str | None] = mapped_column(String(20))
    technology_skills: Mapped[list[str]] = mapped_column(JSON)
    university: Mapped[str | None] = mapped_column(String(200))
    status: Mapped[str] = mapped_column(String(20), default="DRAFT")
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class WorkerPrivateDetails(Base):
    __tablename__ = "worker_private_details"
    __table_args__ = (
        ForeignKeyConstraint(
            ["worker_id", "tenant_id"],
            ["workers.id", "workers.tenant_id"],
            name="fk_worker_private_worker_tenant",
        ),
    )

    worker_id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    address_line1: Mapped[str] = mapped_column(String(200))
    address_line2: Mapped[str | None] = mapped_column(String(200))
    city: Mapped[str] = mapped_column(String(120))
    region: Mapped[str | None] = mapped_column(String(120))
    postal_code: Mapped[str] = mapped_column(String(30))
    country: Mapped[str] = mapped_column(String(2))
    passport_number: Mapped[str] = mapped_column(String(100))
    passport_expiry_date: Mapped[date | None] = mapped_column(Date)
    visa_status: Mapped[str] = mapped_column(String(50))
    visa_expiry_date: Mapped[date | None] = mapped_column(Date)
    version: Mapped[int] = mapped_column(Integer, default=1)
    updated_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Project(Base):
    __tablename__ = "projects"
    __table_args__ = (
        ForeignKeyConstraint(
            ["client_id", "tenant_id"],
            ["clients.id", "clients.tenant_id"],
            name="fk_projects_client_tenant",
        ),
        ForeignKeyConstraint(
            ["implementation_id", "tenant_id"],
            ["implementations.id", "implementations.tenant_id"],
            name="fk_projects_implementation_tenant",
        ),
        ForeignKeyConstraint(
            ["vendor_id", "tenant_id"],
            ["vendors.id", "vendors.tenant_id"],
            name="fk_projects_vendor_tenant",
        ),
        UniqueConstraint("tenant_id", "code", name="uq_projects_tenant_code"),
        UniqueConstraint("id", "tenant_id", name="uq_projects_id_tenant"),
        UniqueConstraint(
            "id",
            "tenant_id",
            "client_id",
            name="uq_projects_id_tenant_client",
        ),
        CheckConstraint(
            "status IN ('PLANNED', 'ACTIVE', 'ON_HOLD', 'COMPLETED')",
            name="ck_projects_status",
        ),
        CheckConstraint(
            "end_date IS NULL OR start_date IS NULL OR end_date >= start_date",
            name="ck_projects_date_order",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    # Denormalized primary trio (A6 dual-write from project_party_links); optional.
    client_id: Mapped[uuid.UUID | None] = mapped_column(index=True)
    implementation_id: Mapped[uuid.UUID | None] = mapped_column(index=True)
    vendor_id: Mapped[uuid.UUID | None] = mapped_column(index=True)
    code: Mapped[str] = mapped_column(String(30))
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text)
    technology_stack: Mapped[list[str]] = mapped_column(JSON)
    status: Mapped[str] = mapped_column(String(20), default="PLANNED")
    start_date: Mapped[date] = mapped_column(Date)
    end_date: Mapped[date | None] = mapped_column(Date)
    location_type: Mapped[str] = mapped_column(String(20))
    location_city: Mapped[str | None] = mapped_column(String(120))
    location_country: Mapped[str] = mapped_column(String(2))
    manager_name: Mapped[str] = mapped_column(String(160))
    manager_email: Mapped[str] = mapped_column(String(320))
    manager_phone: Mapped[str | None] = mapped_column(String(20))
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class WorkerProjectAssignment(Base):
    __tablename__ = "worker_project_assignments"
    __table_args__ = (
        ForeignKeyConstraint(
            ["worker_id", "tenant_id"],
            ["workers.id", "workers.tenant_id"],
            name="fk_worker_project_worker_tenant",
        ),
        ForeignKeyConstraint(
            ["project_id", "tenant_id"],
            ["projects.id", "projects.tenant_id"],
            name="fk_worker_project_assignment_project_tenant",
        ),
        UniqueConstraint(
            "tenant_id",
            "worker_id",
            "project_id",
            name="uq_worker_project_assignment",
        ),
        UniqueConstraint("id", "tenant_id", name="uq_worker_project_assignment_id_tenant"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    worker_id: Mapped[uuid.UUID] = mapped_column(index=True)
    project_id: Mapped[uuid.UUID] = mapped_column(index=True)
    client_id: Mapped[uuid.UUID] = mapped_column(index=True)
    implementation_id: Mapped[uuid.UUID] = mapped_column(index=True)
    vendor_id: Mapped[uuid.UUID] = mapped_column(index=True)
    role_title: Mapped[str] = mapped_column(String(120))
    start_date: Mapped[date] = mapped_column(Date)
    end_date: Mapped[date | None] = mapped_column(Date)
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Document(Base):
    __tablename__ = "documents"
    __table_args__ = (
        UniqueConstraint("tenant_id", "object_key", name="uq_documents_tenant_object_key"),
        UniqueConstraint("id", "tenant_id", name="uq_documents_id_tenant"),
        CheckConstraint(
            "document_type IN ('VISA', 'PASSPORT', 'MSA', 'PO', "
            "'OTHER_CONTRACT', 'TIMESHEET_SUPPORT', 'INVOICE_PDF')",
            name="ck_documents_type",
        ),
        CheckConstraint(
            "status IN ('PENDING_REVIEW', 'AWAITING_OWNER', 'VERIFIED', 'REJECTED', 'EXPIRED', 'ARCHIVED')",
            name="ck_documents_status",
        ),
        CheckConstraint("byte_size > 0 AND byte_size <= 20971520", name="ck_documents_size"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    document_type: Mapped[str] = mapped_column(String(30))
    status: Mapped[str] = mapped_column(String(30), default="PENDING_REVIEW")
    object_key: Mapped[str] = mapped_column(String(500))
    original_filename: Mapped[str] = mapped_column(String(255))
    safe_filename: Mapped[str] = mapped_column(String(255))
    detected_mime: Mapped[str] = mapped_column(String(100))
    byte_size: Mapped[int] = mapped_column(Integer)
    checksum_sha256: Mapped[str] = mapped_column(String(64))
    uploaded_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    category_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("document_categories.id"), index=True
    )
    retention_policy_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("retention_policies.id"), index=True
    )
    title: Mapped[str | None] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text)
    expiration_date: Mapped[date | None] = mapped_column(Date, index=True)
    metadata_json: Mapped[dict[str, object]] = mapped_column(JSON, default=dict)
    current_version_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("document_versions.id"),
        index=True,
    )
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class WorkerDocument(Base):
    __tablename__ = "worker_documents"
    __table_args__ = (
        ForeignKeyConstraint(
            ["document_id", "tenant_id"],
            ["documents.id", "documents.tenant_id"],
            name="fk_worker_documents_document_tenant",
        ),
        ForeignKeyConstraint(
            ["worker_id", "tenant_id"],
            ["workers.id", "workers.tenant_id"],
            name="fk_worker_documents_worker_tenant",
        ),
        UniqueConstraint("document_id", name="uq_worker_documents_document"),
    )

    document_id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    worker_id: Mapped[uuid.UUID] = mapped_column(index=True)
    is_primary: Mapped[bool] = mapped_column(Boolean, default=True)


class ProjectDocument(Base):
    __tablename__ = "project_documents"
    __table_args__ = (
        ForeignKeyConstraint(
            ["document_id", "tenant_id"],
            ["documents.id", "documents.tenant_id"],
            name="fk_project_documents_document_tenant",
        ),
        ForeignKeyConstraint(
            ["project_id", "tenant_id"],
            ["projects.id", "projects.tenant_id"],
            name="fk_project_documents_project_tenant",
        ),
        UniqueConstraint("document_id", name="uq_project_documents_document"),
    )

    document_id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    project_id: Mapped[uuid.UUID] = mapped_column(index=True)
    is_primary: Mapped[bool] = mapped_column(Boolean, default=True)


class DocumentExtraction(Base):
    __tablename__ = "document_extractions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["document_id", "tenant_id"],
            ["documents.id", "documents.tenant_id"],
            name="fk_document_extractions_document_tenant",
        ),
        CheckConstraint(
            "status IN ('MANUAL_REVIEW', 'CONFIRMED', 'REJECTED')",
            name="ck_document_extractions_status",
        ),
        CheckConstraint("confidence >= 0 AND confidence <= 1", name="ck_extractions_confidence"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    document_id: Mapped[uuid.UUID] = mapped_column(index=True)
    provider: Mapped[str] = mapped_column(String(100))
    provider_version: Mapped[str] = mapped_column(String(50))
    proposed_expiry_date: Mapped[date | None] = mapped_column(Date)
    proposed_fields: Mapped[dict[str, object] | None] = mapped_column(JSON)
    confidence: Mapped[Decimal] = mapped_column(Numeric(5, 4))
    status: Mapped[str] = mapped_column(String(30), default="MANUAL_REVIEW")
    requires_manual_review: Mapped[bool] = mapped_column(Boolean, default=True)
    reviewer_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class DocumentCategory(Base):
    __tablename__ = "document_categories"
    __table_args__ = (
        UniqueConstraint("tenant_id", "name", name="uq_document_categories_tenant_name"),
        UniqueConstraint("id", "tenant_id", name="uq_document_categories_id_tenant"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    name: Mapped[str] = mapped_column(String(100))
    description: Mapped[str | None] = mapped_column(Text)
    allowed_document_types: Mapped[list[str]] = mapped_column(JSON)
    expiry_required: Mapped[bool] = mapped_column(Boolean, default=False)
    sensitivity: Mapped[str] = mapped_column(String(30), default="CONFIDENTIAL")
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class RetentionPolicy(Base):
    __tablename__ = "retention_policies"
    __table_args__ = (
        ForeignKeyConstraint(
            ["category_id", "tenant_id"],
            ["document_categories.id", "document_categories.tenant_id"],
            name="fk_retention_policy_category_tenant",
        ),
        UniqueConstraint("tenant_id", "name", name="uq_retention_policies_tenant_name"),
        UniqueConstraint("id", "tenant_id", name="uq_retention_policies_id_tenant"),
        CheckConstraint("retention_days > 0", name="ck_retention_policy_days"),
        CheckConstraint("disposal_action IN ('ARCHIVE', 'DELETE')", name="ck_retention_action"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    category_id: Mapped[uuid.UUID | None] = mapped_column(index=True)
    name: Mapped[str] = mapped_column(String(100))
    retention_days: Mapped[int] = mapped_column(Integer)
    disposal_action: Mapped[str] = mapped_column(String(20))
    review_required: Mapped[bool] = mapped_column(Boolean, default=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class DocumentVersion(Base):
    __tablename__ = "document_versions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["document_id", "tenant_id"],
            ["documents.id", "documents.tenant_id"],
            name="fk_document_versions_document_tenant",
        ),
        UniqueConstraint(
            "tenant_id",
            "document_id",
            "version_number",
            name="uq_document_versions_number",
        ),
        UniqueConstraint("id", "tenant_id", name="uq_document_versions_id_tenant"),
        CheckConstraint("byte_size > 0 AND byte_size <= 20971520", name="ck_versions_size"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    document_id: Mapped[uuid.UUID] = mapped_column(index=True)
    version_number: Mapped[int] = mapped_column(Integer)
    object_key: Mapped[str] = mapped_column(String(500))
    original_filename: Mapped[str] = mapped_column(String(255))
    safe_filename: Mapped[str] = mapped_column(String(255))
    detected_mime: Mapped[str] = mapped_column(String(100))
    byte_size: Mapped[int] = mapped_column(Integer)
    checksum_sha256: Mapped[str] = mapped_column(String(64))
    uploaded_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    replaced_version_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("document_versions.id")
    )


class ClientDocument(Base):
    __tablename__ = "client_documents"
    __table_args__ = (
        ForeignKeyConstraint(
            ["document_id", "tenant_id"],
            ["documents.id", "documents.tenant_id"],
            name="fk_client_documents_document_tenant",
        ),
        ForeignKeyConstraint(
            ["client_id", "tenant_id"],
            ["clients.id", "clients.tenant_id"],
            name="fk_client_documents_client_tenant",
        ),
        UniqueConstraint("document_id", name="uq_client_documents_document"),
    )

    document_id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    client_id: Mapped[uuid.UUID] = mapped_column(index=True)
    is_primary: Mapped[bool] = mapped_column(Boolean, default=True)


class ImplementationDocument(Base):
    __tablename__ = "implementation_documents"
    __table_args__ = (
        ForeignKeyConstraint(
            ["document_id", "tenant_id"],
            ["documents.id", "documents.tenant_id"],
            name="fk_implementation_documents_document_tenant",
        ),
        ForeignKeyConstraint(
            ["implementation_id", "tenant_id"],
            ["implementations.id", "implementations.tenant_id"],
            name="fk_implementation_documents_implementation_tenant",
        ),
        UniqueConstraint("document_id", name="uq_implementation_documents_document"),
    )

    document_id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    implementation_id: Mapped[uuid.UUID] = mapped_column(index=True)
    is_primary: Mapped[bool] = mapped_column(Boolean, default=True)


class VendorDocument(Base):
    __tablename__ = "vendor_documents"
    __table_args__ = (
        ForeignKeyConstraint(
            ["document_id", "tenant_id"],
            ["documents.id", "documents.tenant_id"],
            name="fk_vendor_documents_document_tenant",
        ),
        ForeignKeyConstraint(
            ["vendor_id", "tenant_id"],
            ["vendors.id", "vendors.tenant_id"],
            name="fk_vendor_documents_vendor_tenant",
        ),
        UniqueConstraint("document_id", name="uq_vendor_documents_document"),
    )

    document_id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    vendor_id: Mapped[uuid.UUID] = mapped_column(index=True)
    is_primary: Mapped[bool] = mapped_column(Boolean, default=True)


class LegalHold(Base):
    __tablename__ = "legal_holds"
    __table_args__ = (
        ForeignKeyConstraint(
            ["document_id", "tenant_id"],
            ["documents.id", "documents.tenant_id"],
            name="fk_legal_holds_document_tenant",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    document_id: Mapped[uuid.UUID] = mapped_column(index=True)
    reason: Mapped[str] = mapped_column(Text)
    authority: Mapped[str] = mapped_column(String(200))
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    released_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    released_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    release_reason: Mapped[str | None] = mapped_column(Text)


class DisposalJob(Base):
    __tablename__ = "disposal_jobs"
    __table_args__ = (
        ForeignKeyConstraint(
            ["document_id", "tenant_id"],
            ["documents.id", "documents.tenant_id"],
            name="fk_disposal_jobs_document_tenant",
        ),
        CheckConstraint(
            "status IN ('PENDING_APPROVAL', 'COMPLETED', 'BLOCKED')",
            name="ck_disposal_jobs_status",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    document_id: Mapped[uuid.UUID] = mapped_column(index=True)
    action: Mapped[str] = mapped_column(String(20))
    status: Mapped[str] = mapped_column(String(30))
    reason: Mapped[str] = mapped_column(Text)
    evidence: Mapped[str | None] = mapped_column(Text)
    requested_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    requested_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    completed_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ExtractionJob(Base):
    __tablename__ = "extraction_jobs"
    __table_args__ = (
        ForeignKeyConstraint(
            ["document_id", "tenant_id"],
            ["documents.id", "documents.tenant_id"],
            name="fk_extraction_jobs_document_tenant",
        ),
        CheckConstraint(
            "status IN ('QUEUED', 'MANUAL_REVIEW', 'SUCCEEDED', 'FAILED')",
            name="ck_extraction_jobs_status",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    document_id: Mapped[uuid.UUID] = mapped_column(index=True)
    provider: Mapped[str] = mapped_column(String(100))
    status: Mapped[str] = mapped_column(String(30))
    attempts: Mapped[int] = mapped_column(Integer, default=1)
    last_error: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ClientWorkerAssociation(Base):
    """Independent client→worker track (work or leave). Separate from vendor mapping."""

    __tablename__ = "client_worker_associations"
    __table_args__ = (
        ForeignKeyConstraint(
            ["client_id", "tenant_id"],
            ["clients.id", "clients.tenant_id"],
            name="fk_client_worker_assoc_client_tenant",
        ),
        ForeignKeyConstraint(
            ["worker_id", "tenant_id"],
            ["workers.id", "workers.tenant_id"],
            name="fk_client_worker_assoc_worker_tenant",
        ),
        UniqueConstraint(
            "tenant_id",
            "client_id",
            "worker_id",
            name="uq_client_worker_association",
        ),
        CheckConstraint(
            "association_kind IN ('WORK', 'LEAVE')",
            name="ck_client_worker_assoc_kind",
        ),
        CheckConstraint(
            "status IN ('ACTIVE', 'LEFT', 'ON_LEAVE')",
            name="ck_client_worker_assoc_status",
        ),
        CheckConstraint(
            "end_date IS NULL OR end_date >= start_date",
            name="ck_client_worker_assoc_dates",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    client_id: Mapped[uuid.UUID] = mapped_column(index=True)
    worker_id: Mapped[uuid.UUID] = mapped_column(index=True)
    association_kind: Mapped[str] = mapped_column(String(20), default="WORK")
    status: Mapped[str] = mapped_column(String(20), default="ACTIVE")
    start_date: Mapped[date] = mapped_column(Date)
    end_date: Mapped[date | None] = mapped_column(Date)
    leave_reason: Mapped[str | None] = mapped_column(String(500))
    notes: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class EntityMapping(Base):
    """Directed entity edge for project-level and cyclic mappings across tracks."""

    __tablename__ = "entity_mappings"
    __table_args__ = (
        ForeignKeyConstraint(
            ["project_id", "tenant_id"],
            ["projects.id", "projects.tenant_id"],
            name="fk_entity_mappings_project_tenant",
        ),
        UniqueConstraint(
            "tenant_id",
            "source_type",
            "source_id",
            "target_type",
            "target_id",
            "project_id",
            name="uq_entity_mapping_edge",
        ),
        CheckConstraint(
            "source_type IN ('CLIENT', 'IMPLEMENTATION', 'VENDOR', 'WORKER', 'PROJECT')",
            name="ck_entity_mappings_source_type",
        ),
        CheckConstraint(
            "target_type IN ('CLIENT', 'IMPLEMENTATION', 'VENDOR', 'WORKER', 'PROJECT')",
            name="ck_entity_mappings_target_type",
        ),
        CheckConstraint(
            "mapping_track IN ("
            "'CLIENT_IMPLEMENTATION', 'CLIENT_VENDOR', 'CLIENT_WORKER', 'PROJECT_LINK')",
            name="ck_entity_mappings_track",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    source_type: Mapped[str] = mapped_column(String(30))
    source_id: Mapped[uuid.UUID] = mapped_column(index=True)
    target_type: Mapped[str] = mapped_column(String(30))
    target_id: Mapped[uuid.UUID] = mapped_column(index=True)
    mapping_track: Mapped[str] = mapped_column(String(40))
    project_id: Mapped[uuid.UUID | None] = mapped_column(index=True)
    notes: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ProjectPartyLink(Base):
    """Undirected per-project commercial pair among client / impl / vendor."""

    __tablename__ = "project_party_links"
    __table_args__ = (
        ForeignKeyConstraint(
            ["project_id", "tenant_id"],
            ["projects.id", "projects.tenant_id"],
            name="fk_project_party_links_project_tenant",
        ),
        UniqueConstraint(
            "tenant_id",
            "project_id",
            "left_type",
            "left_id",
            "right_type",
            "right_id",
            name="uq_project_party_link_endpoints",
        ),
        CheckConstraint(
            "left_type IN ('CLIENT', 'IMPLEMENTATION', 'VENDOR')",
            name="ck_project_party_links_left_type",
        ),
        CheckConstraint(
            "right_type IN ('CLIENT', 'IMPLEMENTATION', 'VENDOR')",
            name="ck_project_party_links_right_type",
        ),
        CheckConstraint(
            "pair_kind IN ("
            "'CLIENT_VENDOR', 'CLIENT_IMPLEMENTATION', 'VENDOR_IMPLEMENTATION')",
            name="ck_project_party_links_pair_kind",
        ),
        CheckConstraint(
            "left_type <> right_type",
            name="ck_project_party_links_distinct_types",
        ),
        CheckConstraint(
            "("
            "(pair_kind = 'CLIENT_VENDOR' AND left_type = 'CLIENT' "
            "AND right_type = 'VENDOR') OR "
            "(pair_kind = 'CLIENT_IMPLEMENTATION' AND left_type = 'CLIENT' "
            "AND right_type = 'IMPLEMENTATION') OR "
            "(pair_kind = 'VENDOR_IMPLEMENTATION' AND left_type = 'IMPLEMENTATION' "
            "AND right_type = 'VENDOR')"
            ")",
            name="ck_project_party_links_pair_matches_types",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    project_id: Mapped[uuid.UUID] = mapped_column(index=True)
    left_type: Mapped[str] = mapped_column(String(30))
    left_id: Mapped[uuid.UUID] = mapped_column(index=True)
    right_type: Mapped[str] = mapped_column(String(30))
    right_id: Mapped[uuid.UUID] = mapped_column(index=True)
    pair_kind: Mapped[str] = mapped_column(String(40))
    is_primary: Mapped[bool] = mapped_column(Boolean, default=False)
    notes: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
