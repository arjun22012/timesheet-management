import re
import uuid
from datetime import date, datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

from app.schemas import US_EIN_PATTERN, clean_text, normalize_ein

PHONE_PATTERN = re.compile(r"^\+[1-9]\d{7,14}$")
CODE_PATTERN = re.compile(r"^[A-Z0-9][A-Z0-9_-]{1,29}$")
URL_PATTERN = re.compile(r"^https?://[^\s]+$")

# USA draft defaults for staged creates (enrich later via PATCH / edit).
USA_ADDRESS_LINE1 = "1 Main Street"
USA_CITY = "New York"
USA_REGION = "NY"
USA_POSTAL_CODE = "10001"
USA_COUNTRY = "US"
USA_TIMEZONE = "America/New_York"
DRAFT_CONTACT_NAME = "Primary contact"
DRAFT_CONTACT_EMAIL = "pending@example.com"
DRAFT_INDUSTRY = "Professional Services"
DRAFT_DESCRIPTION = "Draft — enrich later"
DRAFT_TECH = ["TBD"]
DRAFT_SUPPORT_HOURS = "Monday-Friday 09:00-17:00 ET"


class OperationalBase(BaseModel):
    @field_validator("*", mode="before")
    @classmethod
    def normalize_strings(cls, value: object) -> object:
        if isinstance(value, str):
            normalized = clean_text(value)
            return normalized or None
        return value


class ContactFields(OperationalBase):
    primary_contact_name: str = Field(default=DRAFT_CONTACT_NAME, min_length=2, max_length=160)
    primary_contact_title: str | None = Field(default=None, max_length=120)
    primary_contact_email: EmailStr = Field(default=DRAFT_CONTACT_EMAIL)
    primary_contact_phone: str | None = Field(default=None, max_length=20)

    @field_validator("primary_contact_phone")
    @classmethod
    def validate_primary_phone(cls, value: str | None) -> str | None:
        if value and not PHONE_PATTERN.fullmatch(value):
            raise ValueError("phone must use E.164 format, for example +12025550100")
        return value


class AddressFields(OperationalBase):
    address_line1: str = Field(default=USA_ADDRESS_LINE1, min_length=3, max_length=200)
    address_line2: str | None = Field(default=None, max_length=200)
    city: str = Field(default=USA_CITY, min_length=2, max_length=120)
    region: str | None = Field(default=USA_REGION, max_length=120)
    postal_code: str = Field(default=USA_POSTAL_CODE, min_length=2, max_length=30)
    country: str = Field(default=USA_COUNTRY, pattern=r"^[A-Za-z]{2}$")

    @field_validator("country")
    @classmethod
    def uppercase_country(cls, value: str) -> str:
        return value.upper()


class ClientCreate(AddressFields, ContactFields):
    code: str = Field(min_length=2, max_length=30)
    legal_name: str = Field(min_length=2, max_length=200)
    display_name: str | None = Field(default=None, min_length=2, max_length=200)
    status: str = Field(default="ACTIVE", pattern=r"^(ACTIVE|INACTIVE)$")
    industry: str = Field(default=DRAFT_INDUSTRY, min_length=2, max_length=100)
    website: str | None = Field(default=None, max_length=500)
    tax_identifier: str | None = Field(default=None, max_length=100)
    billing_contact_name: str | None = Field(default=None, max_length=160)

    @field_validator("tax_identifier", mode="before")
    @classmethod
    def validate_optional_ein(cls, value: object) -> object:
        if value is None:
            return None
        text = str(value).strip()
        if not text:
            return None
        normalized = normalize_ein(text)
        if not US_EIN_PATTERN.fullmatch(normalized):
            raise ValueError("Enter EIN as XX-XXXXXXX")
        return normalized
    billing_contact_email: EmailStr | None = None
    notes: str | None = Field(default=None, max_length=4000)

    @field_validator("code")
    @classmethod
    def validate_code(cls, value: str) -> str:
        normalized = value.upper()
        if not CODE_PATTERN.fullmatch(normalized):
            raise ValueError("code must contain only letters, numbers, underscores, or hyphens")
        return normalized

    @field_validator("website")
    @classmethod
    def validate_website(cls, value: str | None) -> str | None:
        if value and not URL_PATTERN.fullmatch(value):
            raise ValueError("website must be an http or https URL")
        return value

    @model_validator(mode="after")
    def default_display_name(self) -> "ClientCreate":
        if not self.display_name:
            self.display_name = self.legal_name
        return self


class ClientRead(ClientCreate):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    tenant_id: uuid.UUID
    version: int
    created_at: datetime
    updated_at: datetime
    display_name: str = Field(min_length=2, max_length=200)
    tax_identifier: str | None = Field(default=None, max_length=100)

    @field_validator("tax_identifier", mode="before")
    @classmethod
    def keep_stored_tax_identifier(cls, value: object) -> object:
        # Reads keep historical values; create/update enforce EIN format.
        if value is None:
            return None
        text = str(value).strip()
        return text or None


class ClientUpdate(OperationalBase):
    """Partial update — omitted fields stay unchanged."""

    code: str | None = Field(default=None, min_length=2, max_length=30)
    legal_name: str | None = Field(default=None, min_length=2, max_length=200)
    display_name: str | None = Field(default=None, min_length=2, max_length=200)
    status: str | None = Field(default=None, pattern=r"^(ACTIVE|INACTIVE)$")
    industry: str | None = Field(default=None, min_length=2, max_length=100)
    website: str | None = Field(default=None, max_length=500)
    tax_identifier: str | None = Field(default=None, max_length=100)
    address_line1: str | None = Field(default=None, min_length=3, max_length=200)

    @field_validator("tax_identifier", mode="before")
    @classmethod
    def validate_optional_ein(cls, value: object) -> object:
        if value is None:
            return None
        text = str(value).strip()
        if not text:
            return None
        normalized = normalize_ein(text)
        if not US_EIN_PATTERN.fullmatch(normalized):
            raise ValueError("Enter EIN as XX-XXXXXXX")
        return normalized
    address_line2: str | None = Field(default=None, max_length=200)
    city: str | None = Field(default=None, min_length=2, max_length=120)
    region: str | None = Field(default=None, max_length=120)
    postal_code: str | None = Field(default=None, min_length=2, max_length=30)
    country: str | None = Field(default=None, pattern=r"^[A-Za-z]{2}$")
    primary_contact_name: str | None = Field(default=None, min_length=2, max_length=160)
    primary_contact_title: str | None = Field(default=None, max_length=120)
    primary_contact_email: EmailStr | None = None
    primary_contact_phone: str | None = Field(default=None, max_length=20)
    billing_contact_name: str | None = Field(default=None, max_length=160)
    billing_contact_email: EmailStr | None = None
    notes: str | None = Field(default=None, max_length=4000)

    @field_validator("code")
    @classmethod
    def validate_code(cls, value: str | None) -> str | None:
        if value is None:
            return value
        normalized = value.upper()
        if not CODE_PATTERN.fullmatch(normalized):
            raise ValueError("code must contain only letters, numbers, underscores, or hyphens")
        return normalized

    @field_validator("website")
    @classmethod
    def validate_website(cls, value: str | None) -> str | None:
        if value and not URL_PATTERN.fullmatch(value):
            raise ValueError("website must be an http or https URL")
        return value

    @field_validator("primary_contact_phone")
    @classmethod
    def validate_primary_phone(cls, value: str | None) -> str | None:
        if value and not PHONE_PATTERN.fullmatch(value):
            raise ValueError("phone must use E.164 format, for example +12025550100")
        return value

    @field_validator("country")
    @classmethod
    def uppercase_country(cls, value: str | None) -> str | None:
        return value.upper() if value else value


class ImplementationCreate(OperationalBase):
    # Optional: omit for independent implementation-partner create.
    client_id: uuid.UUID | None = None
    code: str = Field(min_length=2, max_length=30)
    name: str = Field(min_length=2, max_length=200)
    description: str = Field(default=DRAFT_DESCRIPTION, min_length=5, max_length=4000)
    status: str = Field(default="PLANNED", pattern=r"^(PLANNED|IN_PROGRESS|LIVE|ON_HOLD|CLOSED)$")
    technology_stack: list[str] = Field(default_factory=lambda: list(DRAFT_TECH), min_length=1, max_length=50)
    hosting_model: str = Field(default="CLOUD", min_length=2, max_length=30)
    source_control_url: str | None = Field(default=None, max_length=500)
    data_classification: str = Field(default="INTERNAL", min_length=2, max_length=30)
    planned_start_date: date | None = None
    target_go_live_date: date | None = None
    project_manager_name: str = Field(default="To be assigned", min_length=2, max_length=160)
    project_manager_email: EmailStr = Field(default=DRAFT_CONTACT_EMAIL)
    project_manager_phone: str | None = Field(default=None, max_length=20)
    support_model: str = Field(default="BUSINESS_HOURS", min_length=2, max_length=40)
    support_timezone: str = Field(default=USA_TIMEZONE, min_length=3, max_length=64)
    support_hours: str = Field(default=DRAFT_SUPPORT_HOURS, min_length=2, max_length=120)
    support_email: EmailStr = Field(default=DRAFT_CONTACT_EMAIL)
    support_phone: str | None = Field(default=None, max_length=20)
    escalation_contact_name: str = Field(default="To be assigned", min_length=2, max_length=160)
    escalation_contact_email: EmailStr = Field(default=DRAFT_CONTACT_EMAIL)
    escalation_contact_phone: str | None = Field(default=None, max_length=20)

    @field_validator("code")
    @classmethod
    def validate_code(cls, value: str) -> str:
        normalized = value.upper()
        if not CODE_PATTERN.fullmatch(normalized):
            raise ValueError("invalid implementation code")
        return normalized

    @field_validator("technology_stack")
    @classmethod
    def normalize_technologies(cls, values: list[str]) -> list[str]:
        cleaned = [clean_text(value) for value in values]
        if any(not value or len(value) > 100 for value in cleaned):
            raise ValueError("technology names must contain 1 to 100 characters")
        return list(dict.fromkeys(cleaned))

    @field_validator("source_control_url")
    @classmethod
    def validate_source_url(cls, value: str | None) -> str | None:
        if value and not URL_PATTERN.fullmatch(value):
            raise ValueError("source control URL must use http or https")
        return value

    @field_validator(
        "project_manager_phone",
        "support_phone",
        "escalation_contact_phone",
    )
    @classmethod
    def validate_phone(cls, value: str | None) -> str | None:
        if value and not PHONE_PATTERN.fullmatch(value):
            raise ValueError("phone must use E.164 format")
        return value

    @field_validator("support_timezone")
    @classmethod
    def validate_timezone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except ZoneInfoNotFoundError as error:
            raise ValueError("unknown IANA timezone") from error
        return value

    @model_validator(mode="after")
    def validate_dates(self) -> "ImplementationCreate":
        if (
            self.planned_start_date
            and self.target_go_live_date
            and self.target_go_live_date < self.planned_start_date
        ):
            raise ValueError("target go-live date cannot precede planned start date")
        return self


class ImplementationRead(ImplementationCreate):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    tenant_id: uuid.UUID
    version: int
    created_at: datetime
    updated_at: datetime


class ImplementationUpdate(OperationalBase):
    """Partial update — omitted fields stay unchanged."""

    client_id: uuid.UUID | None = None
    code: str | None = Field(default=None, min_length=2, max_length=30)
    name: str | None = Field(default=None, min_length=2, max_length=200)
    description: str | None = Field(default=None, min_length=5, max_length=4000)
    status: str | None = Field(
        default=None, pattern=r"^(PLANNED|IN_PROGRESS|LIVE|ON_HOLD|CLOSED)$"
    )
    technology_stack: list[str] | None = Field(default=None, min_length=1, max_length=50)
    hosting_model: str | None = Field(default=None, min_length=2, max_length=30)
    source_control_url: str | None = Field(default=None, max_length=500)
    data_classification: str | None = Field(default=None, min_length=2, max_length=30)
    planned_start_date: date | None = None
    target_go_live_date: date | None = None
    project_manager_name: str | None = Field(default=None, min_length=2, max_length=160)
    project_manager_email: EmailStr | None = None
    project_manager_phone: str | None = Field(default=None, max_length=20)
    support_model: str | None = Field(default=None, min_length=2, max_length=40)
    support_timezone: str | None = Field(default=None, min_length=3, max_length=64)
    support_hours: str | None = Field(default=None, min_length=2, max_length=120)
    support_email: EmailStr | None = None
    support_phone: str | None = Field(default=None, max_length=20)
    escalation_contact_name: str | None = Field(default=None, min_length=2, max_length=160)
    escalation_contact_email: EmailStr | None = None
    escalation_contact_phone: str | None = Field(default=None, max_length=20)

    @field_validator("code")
    @classmethod
    def validate_code(cls, value: str | None) -> str | None:
        if value is None:
            return value
        normalized = value.upper()
        if not CODE_PATTERN.fullmatch(normalized):
            raise ValueError("invalid implementation code")
        return normalized

    @field_validator("technology_stack")
    @classmethod
    def normalize_technologies(cls, values: list[str] | None) -> list[str] | None:
        if values is None:
            return values
        cleaned = [clean_text(value) for value in values]
        if any(not value or len(value) > 100 for value in cleaned):
            raise ValueError("technology names must contain 1 to 100 characters")
        return list(dict.fromkeys(cleaned))

    @field_validator("source_control_url")
    @classmethod
    def validate_source_url(cls, value: str | None) -> str | None:
        if value and not URL_PATTERN.fullmatch(value):
            raise ValueError("source control URL must use http or https")
        return value

    @field_validator(
        "project_manager_phone",
        "support_phone",
        "escalation_contact_phone",
    )
    @classmethod
    def validate_phone(cls, value: str | None) -> str | None:
        if value and not PHONE_PATTERN.fullmatch(value):
            raise ValueError("phone must use E.164 format")
        return value

    @field_validator("support_timezone")
    @classmethod
    def validate_timezone(cls, value: str | None) -> str | None:
        if value is None:
            return value
        try:
            ZoneInfo(value)
        except ZoneInfoNotFoundError as error:
            raise ValueError("unknown IANA timezone") from error
        return value


class VendorCreate(AddressFields, ContactFields):
    # Optional: omit for independent vendor create (no owning client).
    client_id: uuid.UUID | None = None
    # Optional: omit when not linking an implementation on the vendor row.
    implementation_id: uuid.UUID | None = None
    code: str = Field(min_length=2, max_length=30)
    legal_name: str = Field(min_length=2, max_length=200)
    trading_name: str | None = Field(default=None, max_length=200)
    vendor_type: str = Field(default="Staffing", min_length=2, max_length=80)
    status: str = Field(default="ACTIVE", pattern=r"^(ACTIVE|INACTIVE)$")
    website: str | None = Field(default=None, max_length=500)
    technical_contact_name: str = Field(default=DRAFT_CONTACT_NAME, min_length=2, max_length=160)
    technical_contact_email: EmailStr = Field(default=DRAFT_CONTACT_EMAIL)
    technical_contact_phone: str | None = Field(default=None, max_length=20)
    technology_products: list[str] = Field(
        default_factory=lambda: list(DRAFT_TECH), min_length=1, max_length=50
    )
    service_description: str = Field(default=DRAFT_DESCRIPTION, min_length=5, max_length=4000)
    integration_method: str = Field(default="REST API", min_length=2, max_length=80)
    data_access_level: str = Field(default="LIMITED", min_length=2, max_length=30)
    support_tier: str = Field(default="STANDARD", min_length=2, max_length=40)
    support_timezone: str = Field(default=USA_TIMEZONE, min_length=3, max_length=64)
    support_hours: str = Field(default=DRAFT_SUPPORT_HOURS, min_length=2, max_length=120)
    support_email: EmailStr = Field(default=DRAFT_CONTACT_EMAIL)
    support_phone: str | None = Field(default=None, max_length=20)
    support_portal_url: str | None = Field(default=None, max_length=500)
    escalation_contact_name: str = Field(default="To be assigned", min_length=2, max_length=160)
    escalation_contact_email: EmailStr = Field(default=DRAFT_CONTACT_EMAIL)
    escalation_contact_phone: str | None = Field(default=None, max_length=20)
    contract_start_date: date | None = None
    contract_end_date: date | None = None
    notes: str | None = Field(default=None, max_length=4000)

    @field_validator("code")
    @classmethod
    def validate_code(cls, value: str) -> str:
        normalized = value.upper()
        if not CODE_PATTERN.fullmatch(normalized):
            raise ValueError("invalid vendor code")
        return normalized

    @field_validator("technology_products")
    @classmethod
    def normalize_products(cls, values: list[str]) -> list[str]:
        cleaned = [clean_text(value) for value in values]
        if any(not value or len(value) > 100 for value in cleaned):
            raise ValueError("technology products must contain 1 to 100 characters")
        return list(dict.fromkeys(cleaned))

    @field_validator(
        "technical_contact_phone",
        "support_phone",
        "escalation_contact_phone",
    )
    @classmethod
    def validate_phone(cls, value: str | None) -> str | None:
        if value and not PHONE_PATTERN.fullmatch(value):
            raise ValueError("phone must use E.164 format")
        return value

    @field_validator("website", "support_portal_url")
    @classmethod
    def validate_url(cls, value: str | None) -> str | None:
        if value and not URL_PATTERN.fullmatch(value):
            raise ValueError("URL must use http or https")
        return value

    @field_validator("support_timezone")
    @classmethod
    def validate_timezone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except ZoneInfoNotFoundError as error:
            raise ValueError("unknown IANA timezone") from error
        return value

    @model_validator(mode="after")
    def validate_contract_dates(self) -> "VendorCreate":
        if (
            self.contract_start_date
            and self.contract_end_date
            and self.contract_end_date < self.contract_start_date
        ):
            raise ValueError("contract end date cannot precede contract start date")
        return self


class VendorRead(VendorCreate):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    tenant_id: uuid.UUID
    version: int
    created_at: datetime
    updated_at: datetime


class VendorUpdate(OperationalBase):
    """Partial update — omitted fields stay unchanged."""

    client_id: uuid.UUID | None = None
    implementation_id: uuid.UUID | None = None
    code: str | None = Field(default=None, min_length=2, max_length=30)
    legal_name: str | None = Field(default=None, min_length=2, max_length=200)
    trading_name: str | None = Field(default=None, max_length=200)
    vendor_type: str | None = Field(default=None, min_length=2, max_length=80)
    status: str | None = Field(default=None, pattern=r"^(ACTIVE|INACTIVE)$")
    website: str | None = Field(default=None, max_length=500)
    address_line1: str | None = Field(default=None, min_length=3, max_length=200)
    address_line2: str | None = Field(default=None, max_length=200)
    city: str | None = Field(default=None, min_length=2, max_length=120)
    region: str | None = Field(default=None, max_length=120)
    postal_code: str | None = Field(default=None, min_length=2, max_length=30)
    country: str | None = Field(default=None, pattern=r"^[A-Za-z]{2}$")
    primary_contact_name: str | None = Field(default=None, min_length=2, max_length=160)
    primary_contact_title: str | None = Field(default=None, max_length=120)
    primary_contact_email: EmailStr | None = None
    primary_contact_phone: str | None = Field(default=None, max_length=20)
    technical_contact_name: str | None = Field(default=None, min_length=2, max_length=160)
    technical_contact_email: EmailStr | None = None
    technical_contact_phone: str | None = Field(default=None, max_length=20)
    technology_products: list[str] | None = Field(default=None, min_length=1, max_length=50)
    service_description: str | None = Field(default=None, min_length=5, max_length=4000)
    integration_method: str | None = Field(default=None, min_length=2, max_length=80)
    data_access_level: str | None = Field(default=None, min_length=2, max_length=30)
    support_tier: str | None = Field(default=None, min_length=2, max_length=40)
    support_timezone: str | None = Field(default=None, min_length=3, max_length=64)
    support_hours: str | None = Field(default=None, min_length=2, max_length=120)
    support_email: EmailStr | None = None
    support_phone: str | None = Field(default=None, max_length=20)
    support_portal_url: str | None = Field(default=None, max_length=500)
    escalation_contact_name: str | None = Field(default=None, min_length=2, max_length=160)
    escalation_contact_email: EmailStr | None = None
    escalation_contact_phone: str | None = Field(default=None, max_length=20)
    contract_start_date: date | None = None
    contract_end_date: date | None = None
    notes: str | None = Field(default=None, max_length=4000)

    @field_validator("code")
    @classmethod
    def validate_code(cls, value: str | None) -> str | None:
        if value is None:
            return value
        normalized = value.upper()
        if not CODE_PATTERN.fullmatch(normalized):
            raise ValueError("invalid vendor code")
        return normalized

    @field_validator("technology_products")
    @classmethod
    def normalize_products(cls, values: list[str] | None) -> list[str] | None:
        if values is None:
            return values
        cleaned = [clean_text(value) for value in values]
        if any(not value or len(value) > 100 for value in cleaned):
            raise ValueError("technology products must contain 1 to 100 characters")
        return list(dict.fromkeys(cleaned))

    @field_validator(
        "primary_contact_phone",
        "technical_contact_phone",
        "support_phone",
        "escalation_contact_phone",
    )
    @classmethod
    def validate_phone(cls, value: str | None) -> str | None:
        if value and not PHONE_PATTERN.fullmatch(value):
            raise ValueError("phone must use E.164 format")
        return value

    @field_validator("website", "support_portal_url")
    @classmethod
    def validate_url(cls, value: str | None) -> str | None:
        if value and not URL_PATTERN.fullmatch(value):
            raise ValueError("URL must use http or https")
        return value

    @field_validator("support_timezone")
    @classmethod
    def validate_timezone(cls, value: str | None) -> str | None:
        if value is None:
            return value
        try:
            ZoneInfo(value)
        except ZoneInfoNotFoundError as error:
            raise ValueError("unknown IANA timezone") from error
        return value

    @field_validator("country")
    @classmethod
    def uppercase_country(cls, value: str | None) -> str | None:
        return value.upper() if value else value
