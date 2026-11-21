import uuid
from datetime import date, datetime

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

from app.schemas import clean_text


class BillingBase(BaseModel):
    @field_validator("*", mode="before")
    @classmethod
    def normalize_strings(cls, value: object) -> object:
        if isinstance(value, str):
            normalized = clean_text(value)
            return normalized or None
        return value


class LegalEntityCreate(BillingBase):
    code: str = Field(min_length=2, max_length=30, pattern=r"^[A-Za-z0-9_-]+$")
    registered_name: str = Field(min_length=2, max_length=200)
    registration_number: str = Field(min_length=2, max_length=100)
    jurisdiction: str = Field(pattern=r"^[A-Za-z]{2}$")
    tax_identifier: str = Field(min_length=2, max_length=100)
    address_line1: str = Field(min_length=3, max_length=200)
    city: str = Field(min_length=2, max_length=120)
    postal_code: str = Field(min_length=2, max_length=30)
    country: str = Field(pattern=r"^[A-Za-z]{2}$")
    base_currency: str = Field(pattern=r"^[A-Za-z]{3}$")


class LegalEntityRead(LegalEntityCreate):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    status: str


class BillingTermsCreate(BillingBase):
    project_id: uuid.UUID
    legal_entity_id: uuid.UUID
    currency: str = Field(pattern=r"^[A-Za-z]{3}$")
    payment_terms_days: int = Field(default=30, ge=0, le=365)
    tax_rate_basis_points: int = Field(default=2000, ge=0, le=10000)
    purchase_order_reference: str | None = Field(default=None, max_length=100)
    billing_recipient_email: EmailStr


class BillingTermsRead(BillingTermsCreate):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    client_id: uuid.UUID


class BillingRateCreate(BillingBase):
    worker_project_assignment_id: uuid.UUID
    rate_type: str = Field(pattern=r"^(REGULAR|OVERTIME|OTHER)$")
    amount_minor: int = Field(gt=0, le=100_000_000)
    currency: str = Field(pattern=r"^[A-Za-z]{3}$")
    effective_start: date
    effective_end: date | None = None

    @model_validator(mode="after")
    def validate_dates(self) -> "BillingRateCreate":
        if self.effective_end and self.effective_end < self.effective_start:
            raise ValueError("rate end cannot precede start")
        return self


class BillingRateRead(BillingRateCreate):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    unit: str


class InvoiceSettingsCreate(BillingBase):
    legal_entity_id: uuid.UUID
    invoice_prefix: str = Field(default="INV", min_length=1, max_length=20)
    credit_prefix: str = Field(default="CN", min_length=1, max_length=20)
    default_payment_terms_days: int = Field(default=30, ge=0, le=365)
    bank_instructions: str = Field(min_length=3, max_length=4000)


class InvoiceSettingsRead(InvoiceSettingsCreate):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID


class InvoiceDraftCreate(BillingBase):
    legal_entity_id: uuid.UUID
    project_id: uuid.UUID
    timesheet_version_ids: list[uuid.UUID] = Field(min_length=1, max_length=100)
    adjustment_minor: int = Field(default=0, ge=-100_000_000, le=100_000_000)
    adjustment_reason: str | None = Field(default=None, max_length=1000)

    @model_validator(mode="after")
    def validate_adjustment(self) -> "InvoiceDraftCreate":
        if self.adjustment_minor and not self.adjustment_reason:
            raise ValueError("adjustment reason is required")
        return self


class InvoiceLineRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    description: str
    rate_type: str
    quantity_minutes: int
    unit_rate_minor: int
    net_minor: int
    tax_rate_basis_points: int
    tax_minor: int
    gross_minor: int


class InvoiceRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    legal_entity_id: uuid.UUID
    client_id: uuid.UUID
    project_id: uuid.UUID
    currency: str
    status: str
    invoice_number: str | None
    issue_date: date | None
    due_date: date | None
    recipient_email: EmailStr
    purchase_order_reference: str | None
    subtotal_minor: int
    tax_minor: int
    adjustment_minor: int
    adjustment_reason: str | None
    total_minor: int
    snapshot: dict[str, object]
    etag: int
    created_at: datetime


class InvoiceDetail(InvoiceRead):
    lines: list[InvoiceLineRead]
    allocated_minor: int
    credited_minor: int
    outstanding_minor: int


class InvoiceReviewCommand(BillingBase):
    decision: str = Field(pattern=r"^(APPROVE|REJECT)$")
    comment: str | None = Field(default=None, max_length=2000)

    @model_validator(mode="after")
    def require_reject_comment(self) -> "InvoiceReviewCommand":
        if self.decision == "REJECT" and (not self.comment or len(self.comment) < 3):
            raise ValueError("rejection requires a comment")
        return self


class CreditNoteCreate(BillingBase):
    reason: str = Field(min_length=3, max_length=2000)
    invoice_line_id: uuid.UUID | None = None
    net_minor: int = Field(gt=0)
    tax_minor: int = Field(default=0, ge=0)


class CreditNoteRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    invoice_id: uuid.UUID
    credit_number: str
    reason: str
    net_minor: int
    tax_minor: int
    total_minor: int
    issued_at: datetime


class PaymentCreate(BillingBase):
    client_id: uuid.UUID
    received_date: date
    currency: str = Field(pattern=r"^[A-Za-z]{3}$")
    amount_minor: int = Field(gt=0)
    method: str = Field(min_length=2, max_length=40)
    external_reference: str = Field(min_length=2, max_length=120)


class PaymentRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    client_id: uuid.UUID
    received_date: date
    currency: str
    amount_minor: int
    method: str
    external_reference: str
    status: str
    recorded_at: datetime


class AllocationItem(BaseModel):
    invoice_id: uuid.UUID
    amount_minor: int = Field(gt=0)


class AllocationCreate(BaseModel):
    allocations: list[AllocationItem] = Field(min_length=1, max_length=100)


class PaymentHistoryItem(BaseModel):
    payment: PaymentRead
    allocated_minor: int
    remaining_minor: int
    allocations: list[dict[str, object]]
    reversal: dict[str, object] | None


class ReversalCreate(BillingBase):
    reason: str = Field(min_length=3, max_length=2000)
