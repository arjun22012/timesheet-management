import re
import uuid
from datetime import datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

from app.models import ApplicationStatus, TenantStatus

CONTROL_CHARACTERS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
US_EIN_PATTERN = re.compile(r"^\d{2}-\d{7}$")
US_STATE_PATTERN = re.compile(r"^[A-Z]{2}$")


def clean_text(value: str) -> str:
    normalized = value.strip()
    if CONTROL_CHARACTERS.search(normalized):
        raise ValueError("control characters are not allowed")
    return normalized


def normalize_ein(value: str) -> str:
    """Accept 12-3456789 or 123456789 and normalize to XX-XXXXXXX."""
    digits = re.sub(r"\D", "", value)
    if len(digits) == 9:
        return f"{digits[:2]}-{digits[2:]}"
    return value.strip()


class CompanyApplicationCreate(BaseModel):
    legal_name: str = Field(min_length=2, max_length=200)
    trading_name: str | None = Field(default=None, max_length=200)
    registration_number: str = Field(min_length=2, max_length=100)
    jurisdiction: str = Field(pattern=r"^[A-Za-z]{2}$")
    admin_name: str = Field(min_length=2, max_length=160)
    admin_email: EmailStr
    address_line1: str = Field(min_length=3, max_length=200)
    city: str = Field(min_length=2, max_length=120)
    region: str | None = Field(default=None, max_length=120)
    postal_code: str = Field(min_length=2, max_length=30)
    country: str = Field(pattern=r"^[A-Za-z]{2}$")
    timezone: str = Field(min_length=3, max_length=64)
    locale: str = Field(pattern=r"^[a-z]{2}(?:-[A-Z]{2})?$")
    currency: str = Field(pattern=r"^[A-Za-z]{3}$")
    operating_countries: list[str] = Field(min_length=1, max_length=20)
    terms_version: str = Field(min_length=1, max_length=30)
    accept_terms: bool

    @field_validator(
        "legal_name",
        "trading_name",
        "admin_name",
        "address_line1",
        "city",
        "region",
        "postal_code",
        mode="before",
    )
    @classmethod
    def normalize_text(cls, value: str | None) -> str | None:
        return clean_text(value) if value is not None else value

    @field_validator("registration_number", mode="before")
    @classmethod
    def normalize_registration(cls, value: str) -> str:
        return normalize_ein(clean_text(value))

    @field_validator("jurisdiction", "country", mode="after")
    @classmethod
    def uppercase_country(cls, value: str) -> str:
        return value.upper()

    @field_validator("region", mode="after")
    @classmethod
    def uppercase_region(cls, value: str | None) -> str | None:
        return value.upper() if value else value

    @field_validator("currency", mode="after")
    @classmethod
    def uppercase_currency(cls, value: str) -> str:
        return value.upper()

    @field_validator("operating_countries", mode="after")
    @classmethod
    def validate_operating_countries(cls, values: list[str]) -> list[str]:
        normalized = [value.upper() for value in values]
        if any(not re.fullmatch(r"[A-Z]{2}", value) for value in normalized):
            raise ValueError("operating countries must be ISO 3166-1 alpha-2 codes")
        return list(dict.fromkeys(normalized))

    @field_validator("timezone", mode="after")
    @classmethod
    def validate_timezone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except ZoneInfoNotFoundError as error:
            raise ValueError("unknown IANA timezone") from error
        return value

    @model_validator(mode="after")
    def terms_and_us_rules(self) -> "CompanyApplicationCreate":
        if not self.accept_terms:
            raise ValueError("terms and privacy notice must be accepted")
        if self.jurisdiction == "US" or self.country == "US":
            if not US_EIN_PATTERN.fullmatch(self.registration_number):
                raise ValueError("US EIN must use format XX-XXXXXXX")
            if not self.region or not US_STATE_PATTERN.fullmatch(self.region):
                raise ValueError("US applications require a two-letter state code")
        return self


class CompanyApplicationRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    legal_name: str
    trading_name: str | None
    admin_name: str
    admin_email: EmailStr
    jurisdiction: str
    status: ApplicationStatus
    decision_reason: str | None
    tenant_id: uuid.UUID | None
    tenant_status: TenantStatus | None = None
    created_at: datetime


class CompanyApplicationDetail(CompanyApplicationRead):
    """Everything the applicant entered. Superadmin only; the public form never returns it."""

    registration_number: str
    address_line1: str
    city: str
    region: str | None
    postal_code: str
    country: str
    timezone: str
    currency: str
    operating_countries: list[str]
    terms_version: str
    terms_accepted_at: datetime
    reviewed_at: datetime | None


class DecisionRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=1000)

    @field_validator("reason", mode="before")
    @classmethod
    def normalize_reason(cls, value: str) -> str:
        return clean_text(value)


class TenantRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    slug: str
    legal_name: str
    display_name: str
    status: TenantStatus
    timezone: str
    locale: str
    currency: str


class TenantContext(BaseModel):
    tenant: TenantRead
    membership_id: uuid.UUID
    role: str
    permissions: list[str]


class ActivationResult(BaseModel):
    tenant: TenantRead
    invitation_preview: str | None = None
    invite_url: str | None = None
    email_sent: bool = True
    email_error: str | None = None


class CompanyApplicationClearResult(BaseModel):
    id: uuid.UUID
    legal_name: str
    status: ApplicationStatus
    cleared_invites: int = 0


class HealthResponse(BaseModel):
    status: str
