import re
import uuid
from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

from app.schemas import clean_text

PHONE_PATTERN = re.compile(r"^\+[1-9]\d{7,14}$")
CODE_PATTERN = re.compile(r"^[A-Z0-9][A-Z0-9_-]{1,29}$")


class WorkforceBase(BaseModel):
    @field_validator("*", mode="before")
    @classmethod
    def normalize_strings(cls, value: object) -> object:
        if isinstance(value, str):
            normalized = clean_text(value)
            return normalized or None
        return value


class WorkerCreate(WorkforceBase):
    """Minimal create: employee number, names, work email. USA draft defaults for the rest."""

    employee_number: str = Field(min_length=2, max_length=30)
    legal_first_name: str = Field(min_length=1, max_length=100)
    legal_last_name: str = Field(min_length=1, max_length=100)
    preferred_name: str | None = Field(default=None, max_length=100)
    work_email: EmailStr
    phone: str | None = Field(default=None, max_length=20)
    technology_skills: list[str] = Field(
        default_factory=lambda: ["General"], min_length=1, max_length=50
    )
    university: str | None = Field(default=None, max_length=200)
    status: str = Field(default="DRAFT", pattern=r"^(DRAFT|ACTIVE|INACTIVE)$")
    address_line1: str = Field(default="", max_length=200)
    address_line2: str | None = Field(default=None, max_length=200)
    city: str = Field(default="", max_length=120)
    region: str | None = Field(default=None, max_length=120)
    postal_code: str = Field(default="", max_length=30)
    country: str = Field(default="", max_length=2)
    passport_number: str = Field(default="", max_length=100)
    passport_expiry_date: date | None = None
    visa_status: str = Field(default="", max_length=50)
    visa_expiry_date: date | None = None

    @field_validator("employee_number")
    @classmethod
    def validate_number(cls, value: str) -> str:
        normalized = value.upper()
        if not CODE_PATTERN.fullmatch(normalized):
            raise ValueError("invalid employee number")
        return normalized

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, value: str | None) -> str | None:
        if value and not PHONE_PATTERN.fullmatch(value):
            raise ValueError("phone must use E.164 format")
        return value

    @field_validator("technology_skills")
    @classmethod
    def validate_skills(cls, values: list[str]) -> list[str]:
        cleaned = [clean_text(value) for value in values]
        if any(not value or len(value) > 100 for value in cleaned):
            raise ValueError("technology skills must contain 1 to 100 characters")
        return list(dict.fromkeys(cleaned))

    @field_validator("country")
    @classmethod
    def uppercase_country(cls, value: str | None) -> str:
        country = (value or "").strip().upper()
        if country and not re.fullmatch(r"[A-Z]{2}", country):
            raise ValueError("country must be a two-letter code")
        return country


class WorkerRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    tenant_id: uuid.UUID
    employee_number: str
    legal_first_name: str
    legal_last_name: str
    preferred_name: str | None
    work_email: EmailStr
    phone: str | None
    technology_skills: list[str]
    university: str | None
    status: str
    version: int
    created_at: datetime


class WorkerUpdate(WorkforceBase):
    """Partial update for Employee 360 / HR edits. Omitted fields stay unchanged."""

    employee_number: str | None = Field(default=None, min_length=2, max_length=30)
    legal_first_name: str | None = Field(default=None, min_length=1, max_length=100)
    legal_last_name: str | None = Field(default=None, min_length=1, max_length=100)
    preferred_name: str | None = Field(default=None, max_length=100)
    work_email: EmailStr | None = None
    phone: str | None = Field(default=None, max_length=20)
    technology_skills: list[str] | None = Field(default=None, min_length=1, max_length=50)
    university: str | None = Field(default=None, max_length=200)
    status: str | None = Field(default=None, pattern=r"^(DRAFT|ACTIVE|INACTIVE)$")
    address_line1: str | None = Field(default=None, max_length=200)
    address_line2: str | None = Field(default=None, max_length=200)
    city: str | None = Field(default=None, max_length=120)
    region: str | None = Field(default=None, max_length=120)
    postal_code: str | None = Field(default=None, max_length=30)
    country: str | None = Field(default=None, max_length=2)
    passport_number: str | None = Field(default=None, max_length=100)
    passport_expiry_date: date | None = None
    visa_status: str | None = Field(default=None, max_length=50)
    visa_expiry_date: date | None = None

    @field_validator("country")
    @classmethod
    def uppercase_update_country(cls, value: str | None) -> str | None:
        if value is None:
            return value
        country = value.strip().upper()
        if country and not re.fullmatch(r"[A-Z]{2}", country):
            raise ValueError("country must be a two-letter code")
        return country or None

    @field_validator("employee_number")
    @classmethod
    def validate_number(cls, value: str | None) -> str | None:
        if value is None:
            return value
        normalized = value.upper()
        if not CODE_PATTERN.fullmatch(normalized):
            raise ValueError("invalid employee number")
        return normalized

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, value: str | None) -> str | None:
        if value and not PHONE_PATTERN.fullmatch(value):
            raise ValueError("phone must use E.164 format")
        return value

    @field_validator("technology_skills")
    @classmethod
    def validate_skills(cls, values: list[str] | None) -> list[str] | None:
        if values is None:
            return values
        cleaned = [clean_text(value) for value in values]
        if any(not value or len(value) > 100 for value in cleaned):
            raise ValueError("technology skills must contain 1 to 100 characters")
        return list(dict.fromkeys(cleaned))


class WorkerPrivateRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    worker_id: uuid.UUID
    address_line1: str
    address_line2: str | None
    city: str
    region: str | None
    postal_code: str
    country: str
    passport_number: str
    passport_expiry_date: date | None
    visa_status: str
    visa_expiry_date: date | None
    version: int


class ConsultantProfileRead(BaseModel):
    """Self-service consultant profile (no passport/visa)."""

    linked: bool
    employee_number: str | None = None
    legal_first_name: str | None = None
    legal_last_name: str | None = None
    preferred_name: str | None = None
    work_email: EmailStr | None = None
    phone: str | None = None
    status: str | None = None
    address_line1: str | None = None
    address_line2: str | None = None
    city: str | None = None
    region: str | None = None
    postal_code: str | None = None
    country: str | None = None


class ProjectCreate(WorkforceBase):
    # Optional primary parties — prefer project_party_links; denormalized for A6.
    client_id: uuid.UUID | None = None
    implementation_id: uuid.UUID | None = None
    vendor_id: uuid.UUID | None = None
    code: str = Field(min_length=2, max_length=30)
    name: str = Field(min_length=2, max_length=200)
    description: str = Field(min_length=5, max_length=4000)
    technology_stack: list[str] = Field(default_factory=list, max_length=50)
    status: str = Field(default="PLANNED", pattern=r"^(PLANNED|ACTIVE|ON_HOLD|COMPLETED)$")
    start_date: date
    end_date: date | None = None
    location_type: str = Field(pattern=r"^(REMOTE|HYBRID|ONSITE)$")
    location_city: str | None = Field(default=None, max_length=120)
    location_country: str = Field(pattern=r"^[A-Za-z]{2}$")
    manager_name: str = Field(min_length=2, max_length=160)
    manager_email: EmailStr
    manager_phone: str | None = Field(default=None, max_length=20)

    @field_validator("code")
    @classmethod
    def validate_code(cls, value: str) -> str:
        normalized = value.upper()
        if not CODE_PATTERN.fullmatch(normalized):
            raise ValueError("invalid project code")
        return normalized

    @field_validator("manager_phone")
    @classmethod
    def validate_phone(cls, value: str | None) -> str | None:
        if value and not PHONE_PATTERN.fullmatch(value):
            raise ValueError("phone must use E.164 format")
        return value

    @field_validator("technology_stack")
    @classmethod
    def validate_stack(cls, values: list[str]) -> list[str]:
        cleaned = [clean_text(value) for value in values]
        if any(not value or len(value) > 100 for value in cleaned):
            raise ValueError("technology names must contain 1 to 100 characters")
        return list(dict.fromkeys(cleaned))

    @field_validator("location_country")
    @classmethod
    def uppercase_country(cls, value: str) -> str:
        return value.upper()

    @model_validator(mode="after")
    def validate_dates_and_location(self) -> "ProjectCreate":
        if self.end_date and self.end_date < self.start_date:
            raise ValueError("project end date cannot precede start date")
        if self.location_type != "REMOTE" and not self.location_city:
            raise ValueError("location city is required for hybrid and onsite projects")
        return self


class ProjectRead(ProjectCreate):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    tenant_id: uuid.UUID
    version: int
    created_at: datetime


class ProjectUpdate(ProjectCreate):
    """Full replace payload for project edits."""


class WorkerAssignmentCreate(WorkforceBase):
    worker_id: uuid.UUID
    project_id: uuid.UUID
    role_title: str = Field(min_length=2, max_length=120)
    start_date: date
    end_date: date | None = None

    @model_validator(mode="after")
    def validate_dates(self) -> "WorkerAssignmentCreate":
        if self.end_date and self.end_date < self.start_date:
            raise ValueError("assignment end date cannot precede start date")
        return self


class WorkerAssignmentUpdate(WorkforceBase):
    worker_id: uuid.UUID
    project_id: uuid.UUID
    role_title: str = Field(min_length=2, max_length=120)
    start_date: date
    end_date: date | None = None

    @model_validator(mode="after")
    def validate_dates(self) -> "WorkerAssignmentUpdate":
        if self.end_date and self.end_date < self.start_date:
            raise ValueError("assignment end date cannot precede start date")
        return self


class WorkerAssignmentRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    tenant_id: uuid.UUID
    worker_id: uuid.UUID
    project_id: uuid.UUID
    client_id: uuid.UUID
    implementation_id: uuid.UUID
    vendor_id: uuid.UUID
    role_title: str
    start_date: date
    end_date: date | None


class AssignmentDeleteImpactItem(BaseModel):
    type: str
    count: int
    label: str


class WorkerAssignmentDeleteImpact(BaseModel):
    assignment_id: uuid.UUID
    dependents: list[AssignmentDeleteImpactItem]
    warning: str


class ProjectDeleteImpact(BaseModel):
    project_id: uuid.UUID
    dependents: list[AssignmentDeleteImpactItem]
    warning: str


class DocumentRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    document_type: str
    status: str
    original_filename: str
    detected_mime: str
    byte_size: int
    checksum_sha256: str
    uploaded_at: datetime


class StoredDocumentRead(BaseModel):
    id: uuid.UUID
    document_type: str
    original_filename: str
    uploaded_at: datetime
    can_open: bool


class StoredDocumentList(BaseModel):
    documents: list[StoredDocumentRead]
    hidden_count: int = 0


class ExtractionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    document_id: uuid.UUID
    provider: str
    proposed_expiry_date: date | None
    proposed_fields: dict[str, str] | None = None
    confidence: Decimal
    status: str
    requires_manual_review: bool


class ExtractionConfirm(WorkforceBase):
    expiry_date: date
    review_reason: str = Field(min_length=3, max_length=1000)
    applied_fields: dict[str, str] = Field(default_factory=dict)


class DocumentUploadResult(BaseModel):
    document: DocumentRead
    extraction: ExtractionRead | None = None
