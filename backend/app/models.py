import uuid
from datetime import UTC, date, datetime
from enum import StrEnum

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Enum,
    ForeignKey,
    ForeignKeyConstraint,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def utcnow() -> datetime:
    return datetime.now(UTC)


class ApplicationStatus(StrEnum):
    SUBMITTED = "SUBMITTED"
    APPROVED = "APPROVED"
    REJECTED = "REJECTED"


class TenantStatus(StrEnum):
    APPROVED = "APPROVED"
    ACTIVE = "ACTIVE"
    SUSPENDED = "SUSPENDED"


class MembershipStatus(StrEnum):
    INVITED = "INVITED"
    ACTIVE = "ACTIVE"
    DISABLED = "DISABLED"


class User(Base):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    email: Mapped[str] = mapped_column(String(320), unique=True, index=True)
    display_name: Mapped[str] = mapped_column(String(160))
    password_hash: Mapped[str | None] = mapped_column(String(255))
    email_verified: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class UserBasicProfile(Base):
    """Sign-in profile details that do not require a workforce consultant row."""

    __tablename__ = "user_basic_profiles"
    __table_args__ = (
        UniqueConstraint("user_id", "tenant_id", name="uq_user_basic_profiles_user_tenant"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("tenants.id"), index=True, nullable=True
    )
    preferred_name: Mapped[str | None] = mapped_column(String(100))
    legal_first_name: Mapped[str | None] = mapped_column(String(100))
    legal_last_name: Mapped[str | None] = mapped_column(String(100))
    employee_number: Mapped[str | None] = mapped_column(String(30))
    phone: Mapped[str | None] = mapped_column(String(20))
    address_line1: Mapped[str | None] = mapped_column(String(200))
    address_line2: Mapped[str | None] = mapped_column(String(200))
    city: Mapped[str | None] = mapped_column(String(120))
    region: Mapped[str | None] = mapped_column(String(120))
    postal_code: Mapped[str | None] = mapped_column(String(30))
    country: Mapped[str | None] = mapped_column(String(2))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class PersonVaultDocument(Base):
    """Private document stored on one person's company profile."""

    __tablename__ = "person_vault_documents"
    __table_args__ = (
        UniqueConstraint("id", "tenant_id", name="uq_person_vault_documents_id_tenant"),
        UniqueConstraint("tenant_id", "object_key", name="uq_person_vault_documents_tenant_object_key"),
        CheckConstraint(
            "document_type IN ("
            "'Offer letter', 'Passport', 'Employment agreement', 'Visa copy', "
            "'MSA', 'PO', 'I9', 'NDA', 'NCA', 'W9', 'E-Verify', 'W4', "
            "'Photo ID (Driving license / State ID)', 'Resume', "
            "'Bank copy (bank details)', 'Work authorization')",
            name="ck_person_vault_documents_type",
        ),
        CheckConstraint("byte_size > 0 AND byte_size < 5242880", name="ck_person_vault_documents_size"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("tenants.id"), index=True, nullable=True
    )
    membership_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("memberships.id"), index=True)
    document_type: Mapped[str] = mapped_column(String(80))
    object_key: Mapped[str] = mapped_column(String(500))
    original_filename: Mapped[str] = mapped_column(String(255))
    safe_filename: Mapped[str] = mapped_column(String(255))
    detected_mime: Mapped[str] = mapped_column(String(120))
    byte_size: Mapped[int] = mapped_column(Integer)
    checksum_sha256: Mapped[str] = mapped_column(String(64))
    expiry_date: Mapped[date | None] = mapped_column(Date)
    uploaded_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class CompanyApplication(Base):
    __tablename__ = "company_applications"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    legal_name: Mapped[str] = mapped_column(String(200))
    trading_name: Mapped[str | None] = mapped_column(String(200))
    registration_number: Mapped[str] = mapped_column(String(100))
    jurisdiction: Mapped[str] = mapped_column(String(2))
    admin_name: Mapped[str] = mapped_column(String(160))
    admin_email: Mapped[str] = mapped_column(String(320), index=True)
    address_line1: Mapped[str] = mapped_column(String(200))
    city: Mapped[str] = mapped_column(String(120))
    region: Mapped[str | None] = mapped_column(String(120))
    postal_code: Mapped[str] = mapped_column(String(30))
    country: Mapped[str] = mapped_column(String(2))
    timezone: Mapped[str] = mapped_column(String(64))
    locale: Mapped[str] = mapped_column(String(16))
    currency: Mapped[str] = mapped_column(String(3))
    operating_countries: Mapped[list[str]] = mapped_column(JSON)
    terms_version: Mapped[str] = mapped_column(String(30))
    terms_accepted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    status: Mapped[ApplicationStatus] = mapped_column(
        Enum(ApplicationStatus, native_enum=False), default=ApplicationStatus.SUBMITTED, index=True
    )
    decision_reason: Mapped[str | None] = mapped_column(Text)
    reviewed_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("tenants.id"), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Tenant(Base):
    __tablename__ = "tenants"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    slug: Mapped[str] = mapped_column(String(63), unique=True, index=True)
    legal_name: Mapped[str] = mapped_column(String(200))
    display_name: Mapped[str] = mapped_column(String(200))
    # USA EIN (XX-XXXXXXX). Nullable for tenants created before this column.
    ein: Mapped[str | None] = mapped_column(String(20), unique=True, nullable=True)
    status: Mapped[TenantStatus] = mapped_column(
        Enum(TenantStatus, native_enum=False), default=TenantStatus.APPROVED, index=True
    )
    timezone: Mapped[str] = mapped_column(String(64))
    locale: Mapped[str] = mapped_column(String(16))
    currency: Mapped[str] = mapped_column(String(3))
    # Legacy column; UI noun is permanently "consultant" (API identifiers stay worker_*).
    worker_display_label: Mapped[str] = mapped_column(String(20), default="consultant")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class TenantRole(Base):
    __tablename__ = "tenant_roles"
    __table_args__ = (UniqueConstraint("tenant_id", "code", name="uq_tenant_roles_tenant_code"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    code: Mapped[str] = mapped_column(String(40))
    display_name: Mapped[str] = mapped_column(String(120))
    description: Mapped[str | None] = mapped_column(Text)
    # Legacy capability hint retained for older rows; custom roles use permissions.
    base_role: Mapped[str] = mapped_column(String(40), default="CUSTOM")
    permissions: Mapped[list] = mapped_column(JSON, default=list)
    is_system: Mapped[bool] = mapped_column(Boolean, default=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Membership(Base):
    __tablename__ = "memberships"
    __table_args__ = (UniqueConstraint("tenant_id", "user_id", name="uq_membership_tenant_user"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("tenants.id"), index=True, nullable=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    role: Mapped[str] = mapped_column(String(40), default="COMPANY_ADMIN")
    custom_role_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("tenant_roles.id"), index=True
    )
    status: Mapped[MembershipStatus] = mapped_column(
        Enum(MembershipStatus, native_enum=False), default=MembershipStatus.INVITED
    )
    invited_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    tenant: Mapped[Tenant | None] = relationship()
    user: Mapped[User] = relationship()
    custom_role: Mapped[TenantRole | None] = relationship()
    workforce_type: Mapped[str] = mapped_column(String(20), default="CLIENT")


class Invitation(Base):
    __tablename__ = "invitations"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("tenants.id"), index=True, nullable=True
    )
    email: Mapped[str] = mapped_column(String(320))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class PasswordResetToken(Base):
    __tablename__ = "password_reset_tokens"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    email: Mapped[str] = mapped_column(String(320), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class OutboxEvent(Base):
    __tablename__ = "outbox_events"
    __table_args__ = (UniqueConstraint("deduplication_key", name="uq_outbox_deduplication_key"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("tenants.id"), index=True)
    event_type: Mapped[str] = mapped_column(String(100), index=True)
    payload: Mapped[dict[str, object]] = mapped_column(JSON)
    deduplication_key: Mapped[str] = mapped_column(String(200))
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AuditEvent(Base):
    __tablename__ = "audit_events"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("tenants.id"), index=True)
    actor_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    action: Mapped[str] = mapped_column(String(100), index=True)
    resource_type: Mapped[str] = mapped_column(String(100))
    resource_id: Mapped[str] = mapped_column(String(100))
    outcome: Mapped[str] = mapped_column(String(20), default="SUCCESS")
    reason: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class IdempotencyKey(Base):
    __tablename__ = "idempotency_keys"
    __table_args__ = (
        UniqueConstraint("actor_id", "operation", "key", name="uq_idempotency_actor_operation_key"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    actor_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("tenants.id"), index=True)
    operation: Mapped[str] = mapped_column(String(100))
    key: Mapped[str] = mapped_column(String(200))
    resource_id: Mapped[str] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Client(Base):
    __tablename__ = "clients"
    __table_args__ = (
        UniqueConstraint("tenant_id", "code", name="uq_clients_tenant_code"),
        UniqueConstraint("id", "tenant_id", name="uq_clients_id_tenant"),
        CheckConstraint("status IN ('ACTIVE', 'INACTIVE')", name="ck_clients_status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    code: Mapped[str] = mapped_column(String(30))
    legal_name: Mapped[str] = mapped_column(String(200))
    display_name: Mapped[str] = mapped_column(String(200))
    status: Mapped[str] = mapped_column(String(20), default="ACTIVE")
    industry: Mapped[str] = mapped_column(String(100))
    website: Mapped[str | None] = mapped_column(String(500))
    tax_identifier: Mapped[str | None] = mapped_column(String(100))
    address_line1: Mapped[str] = mapped_column(String(200))
    address_line2: Mapped[str | None] = mapped_column(String(200))
    city: Mapped[str] = mapped_column(String(120))
    region: Mapped[str | None] = mapped_column(String(120))
    postal_code: Mapped[str] = mapped_column(String(30))
    country: Mapped[str] = mapped_column(String(2))
    primary_contact_name: Mapped[str] = mapped_column(String(160))
    primary_contact_title: Mapped[str | None] = mapped_column(String(120))
    primary_contact_email: Mapped[str] = mapped_column(String(320))
    primary_contact_phone: Mapped[str | None] = mapped_column(String(20))
    billing_contact_name: Mapped[str | None] = mapped_column(String(160))
    billing_contact_email: Mapped[str | None] = mapped_column(String(320))
    notes: Mapped[str | None] = mapped_column(Text)
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class Implementation(Base):
    __tablename__ = "implementations"
    __table_args__ = (
        ForeignKeyConstraint(
            ["client_id", "tenant_id"],
            ["clients.id", "clients.tenant_id"],
            name="fk_implementations_client_tenant",
        ),
        UniqueConstraint("tenant_id", "code", name="uq_implementations_tenant_code"),
        UniqueConstraint("id", "tenant_id", name="uq_implementations_id_tenant"),
        UniqueConstraint(
            "id",
            "tenant_id",
            "client_id",
            name="uq_implementations_id_tenant_client",
        ),
        CheckConstraint(
            "status IN ('PLANNED', 'IN_PROGRESS', 'LIVE', 'ON_HOLD', 'CLOSED')",
            name="ck_implementations_status",
        ),
        CheckConstraint(
            "target_go_live_date IS NULL OR planned_start_date IS NULL "
            "OR target_go_live_date >= planned_start_date",
            name="ck_implementations_date_order",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    # Null = independent implementation partner (no owning client).
    client_id: Mapped[uuid.UUID | None] = mapped_column(index=True)
    code: Mapped[str] = mapped_column(String(30))
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(20), default="PLANNED")
    technology_stack: Mapped[list[str]] = mapped_column(JSON)
    hosting_model: Mapped[str] = mapped_column(String(30))
    source_control_url: Mapped[str | None] = mapped_column(String(500))
    data_classification: Mapped[str] = mapped_column(String(30))
    planned_start_date: Mapped[date | None] = mapped_column(Date)
    target_go_live_date: Mapped[date | None] = mapped_column(Date)
    project_manager_name: Mapped[str] = mapped_column(String(160))
    project_manager_email: Mapped[str] = mapped_column(String(320))
    project_manager_phone: Mapped[str | None] = mapped_column(String(20))
    support_model: Mapped[str] = mapped_column(String(40))
    support_timezone: Mapped[str] = mapped_column(String(64))
    support_hours: Mapped[str] = mapped_column(String(120))
    support_email: Mapped[str] = mapped_column(String(320))
    support_phone: Mapped[str | None] = mapped_column(String(20))
    escalation_contact_name: Mapped[str] = mapped_column(String(160))
    escalation_contact_email: Mapped[str] = mapped_column(String(320))
    escalation_contact_phone: Mapped[str | None] = mapped_column(String(20))
    # Historical rows may be null; create requires these address and contact fields.
    address_line1: Mapped[str | None] = mapped_column(String(200))
    address_line2: Mapped[str | None] = mapped_column(String(200))
    city: Mapped[str | None] = mapped_column(String(120))
    region: Mapped[str | None] = mapped_column(String(120))
    postal_code: Mapped[str | None] = mapped_column(String(30))
    country: Mapped[str | None] = mapped_column(String(2))
    primary_contact_name: Mapped[str | None] = mapped_column(String(160))
    primary_contact_title: Mapped[str | None] = mapped_column(String(120))
    primary_contact_email: Mapped[str | None] = mapped_column(String(320))
    primary_contact_phone: Mapped[str | None] = mapped_column(String(20))
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class Vendor(Base):
    __tablename__ = "vendors"
    __table_args__ = (
        ForeignKeyConstraint(
            ["client_id", "tenant_id"],
            ["clients.id", "clients.tenant_id"],
            name="fk_vendors_client_tenant",
        ),
        ForeignKeyConstraint(
            ["implementation_id", "tenant_id", "client_id"],
            ["implementations.id", "implementations.tenant_id", "implementations.client_id"],
            name="fk_vendors_implementation_tenant_client",
        ),
        UniqueConstraint("tenant_id", "code", name="uq_vendors_tenant_code"),
        UniqueConstraint("id", "tenant_id", name="uq_vendors_id_tenant"),
        UniqueConstraint(
            "id",
            "tenant_id",
            "client_id",
            "implementation_id",
            name="uq_vendors_assignment_chain",
        ),
        CheckConstraint("status IN ('ACTIVE', 'INACTIVE')", name="ck_vendors_status"),
        CheckConstraint(
            "contract_end_date IS NULL OR contract_start_date IS NULL "
            "OR contract_end_date >= contract_start_date",
            name="ck_vendors_contract_date_order",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    # Null = independent vendor entity (no owning client).
    client_id: Mapped[uuid.UUID | None] = mapped_column(index=True)
    # Null = no implementation partner linked on the vendor row.
    implementation_id: Mapped[uuid.UUID | None] = mapped_column(index=True)
    code: Mapped[str] = mapped_column(String(30))
    legal_name: Mapped[str] = mapped_column(String(200))
    trading_name: Mapped[str | None] = mapped_column(String(200))
    vendor_type: Mapped[str] = mapped_column(String(80))
    status: Mapped[str] = mapped_column(String(20), default="ACTIVE")
    website: Mapped[str | None] = mapped_column(String(500))
    address_line1: Mapped[str] = mapped_column(String(200))
    address_line2: Mapped[str | None] = mapped_column(String(200))
    city: Mapped[str] = mapped_column(String(120))
    region: Mapped[str | None] = mapped_column(String(120))
    postal_code: Mapped[str] = mapped_column(String(30))
    country: Mapped[str] = mapped_column(String(2))
    primary_contact_name: Mapped[str] = mapped_column(String(160))
    primary_contact_title: Mapped[str | None] = mapped_column(String(120))
    primary_contact_email: Mapped[str] = mapped_column(String(320))
    primary_contact_phone: Mapped[str | None] = mapped_column(String(20))
    accounts_contact_name: Mapped[str | None] = mapped_column(String(160))
    accounts_contact_title: Mapped[str | None] = mapped_column(String(120))
    accounts_contact_email: Mapped[str | None] = mapped_column(String(320))
    accounts_contact_phone: Mapped[str | None] = mapped_column(String(20))
    technical_contact_name: Mapped[str] = mapped_column(String(160))
    technical_contact_email: Mapped[str] = mapped_column(String(320))
    technical_contact_phone: Mapped[str | None] = mapped_column(String(20))
    technology_products: Mapped[list[str]] = mapped_column(JSON)
    service_description: Mapped[str] = mapped_column(Text)
    integration_method: Mapped[str] = mapped_column(String(80))
    data_access_level: Mapped[str] = mapped_column(String(30))
    support_tier: Mapped[str] = mapped_column(String(40))
    support_timezone: Mapped[str] = mapped_column(String(64))
    support_hours: Mapped[str] = mapped_column(String(120))
    support_email: Mapped[str] = mapped_column(String(320))
    support_phone: Mapped[str | None] = mapped_column(String(20))
    support_portal_url: Mapped[str | None] = mapped_column(String(500))
    escalation_contact_name: Mapped[str] = mapped_column(String(160))
    escalation_contact_email: Mapped[str] = mapped_column(String(320))
    escalation_contact_phone: Mapped[str | None] = mapped_column(String(20))
    contract_start_date: Mapped[date | None] = mapped_column(Date)
    contract_end_date: Mapped[date | None] = mapped_column(Date)
    notes: Mapped[str | None] = mapped_column(Text)
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class ExcelTimesheetTemplate(Base):
    """The GFT Excel timesheet template uploaded by the platform superadmin."""

    __tablename__ = "excel_timesheet_templates"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    object_key: Mapped[str] = mapped_column(String(500))
    original_filename: Mapped[str] = mapped_column(String(255))
    safe_filename: Mapped[str] = mapped_column(String(255))
    detected_mime: Mapped[str] = mapped_column(String(120))
    byte_size: Mapped[int] = mapped_column(Integer)
    checksum_sha256: Mapped[str] = mapped_column(String(64))
    uploaded_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ExcelTimesheet(Base):
    """Scanned Excel timesheet for one Inhouse or Student membership."""

    __tablename__ = "excel_timesheets"
    __table_args__ = (
        UniqueConstraint(
            "tenant_id",
            "membership_id",
            "period_start",
            "period_end",
            name="uq_excel_timesheets_membership_period",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("tenants.id"), index=True, nullable=True
    )
    membership_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("memberships.id"), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    period_start: Mapped[date] = mapped_column(Date)
    period_end: Mapped[date] = mapped_column(Date)
    object_key: Mapped[str] = mapped_column(String(500))
    original_filename: Mapped[str] = mapped_column(String(255))
    safe_filename: Mapped[str] = mapped_column(String(255))
    detected_mime: Mapped[str] = mapped_column(String(120))
    byte_size: Mapped[int] = mapped_column(Integer)
    checksum_sha256: Mapped[str] = mapped_column(String(64))
    scanned_rows: Mapped[list[dict[str, object]]] = mapped_column(JSON)
    uploaded_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
