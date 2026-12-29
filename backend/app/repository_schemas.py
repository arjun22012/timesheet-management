import uuid
from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas import clean_text

DOCUMENT_TYPES = {
    "MSA",
    "PO",
    "OTHER_CONTRACT",
    "VISA",
    "PASSPORT",
    "TIMESHEET_SUPPORT",
    "INVOICE_PDF",
}


class RepositoryBase(BaseModel):
    @field_validator("*", mode="before")
    @classmethod
    def normalize_strings(cls, value: object) -> object:
        if isinstance(value, str):
            normalized = clean_text(value)
            return normalized or None
        return value


class CategoryCreate(RepositoryBase):
    name: str = Field(min_length=2, max_length=100)
    description: str | None = Field(default=None, max_length=1000)
    allowed_document_types: list[str] = Field(min_length=1, max_length=10)
    expiry_required: bool = False
    sensitivity: str = Field(
        default="CONFIDENTIAL",
        pattern=r"^(INTERNAL|CONFIDENTIAL|RESTRICTED)$",
    )

    @field_validator("allowed_document_types")
    @classmethod
    def validate_types(cls, values: list[str]) -> list[str]:
        normalized = [value.upper() for value in values]
        if any(value not in DOCUMENT_TYPES for value in normalized):
            raise ValueError("unsupported document type")
        return list(dict.fromkeys(normalized))


class CategoryRead(CategoryCreate):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    active: bool


class RetentionPolicyCreate(RepositoryBase):
    category_id: uuid.UUID | None = None
    name: str = Field(min_length=2, max_length=100)
    retention_days: int = Field(gt=0, le=36500)
    disposal_action: str = Field(pattern=r"^(ARCHIVE|DELETE)$")
    review_required: bool = True


class RetentionPolicyRead(RetentionPolicyCreate):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    active: bool


class RepositoryDocumentUpdate(RepositoryBase):
    title: str | None = Field(default=None, min_length=2, max_length=200)
    description: str | None = Field(default=None, max_length=4000)
    expiration_date: date | None = None
    category_id: uuid.UUID | None = None
    document_type: str | None = Field(
        default=None,
        pattern=r"^(MSA|PO|OTHER_CONTRACT|VISA|PASSPORT|TIMESHEET_SUPPORT|INVOICE_PDF)$",
    )


class RepositoryDocumentRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    category_id: uuid.UUID | None
    retention_policy_id: uuid.UUID | None
    document_type: str
    title: str | None
    description: str | None
    status: str
    expiration_date: date | None
    metadata_json: dict[str, object]
    current_version_id: uuid.UUID | None
    uploaded_at: datetime
    # True when private fields were removed because the reader's role can't see them.
    restricted: bool = False


class DocumentVersionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    document_id: uuid.UUID
    version_number: int
    original_filename: str
    detected_mime: str
    byte_size: int
    checksum_sha256: str
    uploaded_at: datetime
    replaced_version_id: uuid.UUID | None


class LegalHoldCreate(RepositoryBase):
    document_id: uuid.UUID
    reason: str = Field(min_length=3, max_length=2000)
    authority: str = Field(min_length=2, max_length=200)


class LegalHoldRead(LegalHoldCreate):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    active: bool
    created_at: datetime
    released_at: datetime | None


class HoldRelease(RepositoryBase):
    reason: str = Field(min_length=3, max_length=2000)


class DisposalRequest(RepositoryBase):
    document_id: uuid.UUID
    reason: str = Field(min_length=3, max_length=2000)


class DisposalComplete(RepositoryBase):
    evidence: str = Field(min_length=3, max_length=4000)


class DisposalRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    document_id: uuid.UUID
    action: str
    status: str
    reason: str
    evidence: str | None
    requested_at: datetime
    completed_at: datetime | None


class ExtractionJobRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    document_id: uuid.UUID
    provider: str
    status: str
    attempts: int
    last_error: str | None
    updated_at: datetime


class ExtractionCallback(BaseModel):
    job_id: uuid.UUID
    tenant_id: uuid.UUID
    status: str = Field(pattern=r"^(SUCCEEDED|FAILED|MANUAL_REVIEW)$")
    proposed_expiry_date: date | None = None
    confidence: Decimal = Field(default=Decimal("0"), ge=0, le=1)
    error: str | None = Field(default=None, max_length=2000)
