import re
import uuid
from datetime import date, datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

from app.schemas import US_EIN_PATTERN, clean_text, normalize_ein

PHONE_PATTERN = re.compile(r"^\+[1-9]\d{7,14}$")
VENDOR_TYPE_CHOICES = ("Prime vendor", "Sub vendor")
CODE_PATTERN = re.compile(r"^[A-Z0-9][A-Z0-9_-]{1,29}$")
URL_PATTERN = re.compile(r"^https?://[^\s]+$")

# Country may default to US. Address is required on create.
# Client primary contact is optional. Vendor and implementation primary contact stay required.
USA_COUNTRY = "US"
USA_TIMEZONE = "America/New_York"
DRAFT_CONTACT_NAME = "Primary contact"
DRAFT_CONTACT_EMAIL = "pending@example.com"
DRAFT_INDUSTRY = "Professional Services"
DRAFT_DESCRIPTION = "Draft — enrich later"
DRAFT_TECH = ["TBD"]
DRAFT_SUPPORT_HOURS = "Monday-Friday 09:00-17:00 ET"
REQUIRED_ADDRESS_FIELDS = (
    "address_line1",
    "city",
    "region",
    "postal_code",
    "country",
)
REQUIRED_PARTY_FIELDS = (
    *REQUIRED_ADDRESS_FIELDS,
    "primary_contact_name",
    "primary_contact_email",
    "primary_contact_phone",
)


class OperationalBase(BaseModel):
    @field_validator("*", mode="before")
    @classmethod
    def normalize_strings(cls, value: object) -> object:
        if isinstance(value, str):
            normalized = clean_text(value)
            return normalized or None
        return value


class ContactFields(OperationalBase):
    primary_contact_name: str = Field(min_length=2, max_length=160)
    primary_contact_title: str | None = Field(default=None, max_length=120)
    primary_contact_email: EmailStr
    primary_contact_phone: str = Field(min_length=8, max_length=20)

    @field_validator("primary_contact_phone")
    @classmethod
    def validate_primary_phone(cls, value: str | None) -> str | None:
        # Reads may see a historical null phone. Create still requires a value.
        if value is None:
            return value
        if not PHONE_PATTERN.fullmatch(value):
            raise ValueError("phone must use E.164 format, for example +12025550100")
        return value


class AddressFields(OperationalBase):
    address_line1: str = Field(min_length=3, max_length=200)
    address_line2: str | None = Field(default=None, max_length=200)
    city: str = Field(min_length=2, max_length=120)
    region: str = Field(min_length=1, max_length=120)
    postal_code: str = Field(min_length=2, max_length=30)
    country: str = Field(default=USA_COUNTRY, pattern=r"^[A-Za-z]{2}$")

    @field_validator("country")
    @classmethod
    def uppercase_country(cls, value: str) -> str:
        return value.upper()


def reject_blank_required_party_fields(
    model: BaseModel, names: tuple[str, ...] = REQUIRED_PARTY_FIELDS
) -> None:
    for name in names:
        if name in model.model_fields_set and not getattr(model, name):
            raise ValueError(f"{name} is required")


class ClientCreate(AddressFields):
    code: str = Field(min_length=2, max_length=30)
    legal_name: str = Field(min_length=2, max_length=200)
    display_name: str | None = Field(default=None, min_length=2, max_length=200)
    status: str = Field(default="ACTIVE", pattern=r"^(ACTIVE|INACTIVE)$")
    industry: str | None = Field(default=DRAFT_INDUSTRY, min_length=2, max_length=100)
    website: str | None = Field(default=None, max_length=500)
    tax_identifier: str | None = Field(default=None, max_length=100)
    primary_contact_name: str | None = Field(default=None, max_length=160)
    primary_contact_title: str | None = Field(default=None, max_length=120)
    primary_contact_email: str | None = Field(default=None, max_length=320)
    primary_contact_phone: str | None = Field(default=None, max_length=20)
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

    @field_validator("primary_contact_name")
    @classmethod
    def validate_optional_contact_name(cls, value: str | None) -> str | None:
        if value and len(value) < 2:
            raise ValueError("primary contact name must contain at least 2 characters")
        return value

    @field_validator("primary_contact_email")
    @classmethod
    def validate_optional_contact_email(cls, value: str | None) -> str | None:
        if not value:
            return value
        if "@" not in value or value.startswith("@") or value.endswith("@"):
            raise ValueError("primary contact email must be a valid email")
        return value

    @field_validator("primary_contact_phone")
    @classmethod
    def validate_primary_phone(cls, value: str | None) -> str | None:
        if value and not PHONE_PATTERN.fullmatch(value):
            raise ValueError("phone must use E.164 format, for example +12025550100")
        return value

    @model_validator(mode="after")
    def default_display_name(self) -> "ClientCreate":
        if not self.display_name:
            self.display_name = self.legal_name
        if not self.industry:
            self.industry = DRAFT_INDUSTRY
        # Name and email columns stay NOT NULL; store a blank contact as "".
        if not self.primary_contact_name:
            self.primary_contact_name = ""
        if not self.primary_contact_email:
            self.primary_contact_email = ""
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
    region: str | None = Field(default=None, max_length=120)
    primary_contact_name: str | None = Field(default="", max_length=160)
    primary_contact_email: str | None = Field(default="", max_length=320)
    primary_contact_phone: str | None = Field(default=None, max_length=20)

    @field_validator("primary_contact_name", "primary_contact_email", mode="before")
    @classmethod
    def keep_blank_optional_contact(cls, value: object) -> object:
        # Reads keep a stored blank contact; OperationalBase would turn "" into None.
        if value is None:
            return ""
        return value

    @model_validator(mode="after")
    def restore_blank_optional_contact(self) -> "ClientRead":
        if self.primary_contact_name is None:
            self.primary_contact_name = ""
        if self.primary_contact_email is None:
            self.primary_contact_email = ""
        return self

    @field_validator("tax_identifier", mode="before")
    @classmethod
    def keep_stored_tax_identifier(cls, value: object) -> object:
        # Reads keep historical values; create/update enforce EIN format.
        if value is None:
            return None
        text = str(value).strip()
        return text or None

    @field_validator("primary_contact_phone")
    @classmethod
    def validate_primary_phone(cls, value: str | None) -> str | None:
        if value and not PHONE_PATTERN.fullmatch(value):
            raise ValueError("phone must use E.164 format, for example +12025550100")
        return value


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
    primary_contact_name: str | None = Field(default=None, max_length=160)
    primary_contact_title: str | None = Field(default=None, max_length=120)
    primary_contact_email: str | None = Field(default=None, max_length=320)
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

    @field_validator("primary_contact_name")
    @classmethod
    def validate_optional_contact_name(cls, value: str | None) -> str | None:
        if value and len(value) < 2:
            raise ValueError("primary contact name must contain at least 2 characters")
        return value

    @field_validator("primary_contact_email")
    @classmethod
    def validate_optional_contact_email(cls, value: str | None) -> str | None:
        if not value:
            return value
        if "@" not in value or value.startswith("@") or value.endswith("@"):
            raise ValueError("primary contact email must be a valid email")
        return value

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

    @model_validator(mode="after")
    def require_sent_party_fields(self) -> "ClientUpdate":
        reject_blank_required_party_fields(self, REQUIRED_ADDRESS_FIELDS)
        return self


class ImplementationCreate(AddressFields, ContactFields):
    # Optional: omit for independent implementation-partner create.
    client_id: uuid.UUID | None = None
    code: str = Field(min_length=2, max_length=30)
    name: str = Field(min_length=2, max_length=200)
    description: str | None = Field(default=DRAFT_DESCRIPTION, min_length=5, max_length=4000)
    status: str = Field(default="PLANNED", pattern=r"^(PLANNED|IN_PROGRESS|LIVE|ON_HOLD|CLOSED)$")
    technology_stack: list[str] | None = Field(default_factory=lambda: list(DRAFT_TECH), max_length=50)
    hosting_model: str | None = Field(default="CLOUD", min_length=2, max_length=30)
    source_control_url: str | None = Field(default=None, max_length=500)
    data_classification: str | None = Field(default="INTERNAL", min_length=2, max_length=30)
    planned_start_date: date | None = None
    target_go_live_date: date | None = None
    project_manager_name: str | None = Field(default="To be assigned", min_length=2, max_length=160)
    project_manager_email: EmailStr | None = Field(default=DRAFT_CONTACT_EMAIL)
    project_manager_phone: str | None = Field(default=None, max_length=20)
    support_model: str | None = Field(default="BUSINESS_HOURS", min_length=2, max_length=40)
    support_timezone: str | None = Field(default=USA_TIMEZONE, min_length=3, max_length=64)
    support_hours: str | None = Field(default=DRAFT_SUPPORT_HOURS, min_length=2, max_length=120)
    support_email: EmailStr | None = Field(default=DRAFT_CONTACT_EMAIL)
    support_phone: str | None = Field(default=None, max_length=20)
    escalation_contact_name: str | None = Field(default="To be assigned", min_length=2, max_length=160)
    escalation_contact_email: EmailStr | None = Field(default=DRAFT_CONTACT_EMAIL)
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
    def normalize_technologies(cls, values: list[str] | None) -> list[str] | None:
        if values is None:
            return values
        cleaned = [clean_text(value) for value in values if clean_text(value)]
        if any(len(value) > 100 for value in cleaned):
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

    @model_validator(mode="after")
    def fill_optional_db_fields(self) -> "ImplementationCreate":
        if not self.description:
            self.description = DRAFT_DESCRIPTION
        if not self.technology_stack:
            self.technology_stack = list(DRAFT_TECH)
        if not self.hosting_model:
            self.hosting_model = "CLOUD"
        if not self.data_classification:
            self.data_classification = "INTERNAL"
        if not self.project_manager_name:
            self.project_manager_name = self.primary_contact_name or "To be assigned"
        if not self.project_manager_email:
            self.project_manager_email = self.primary_contact_email or DRAFT_CONTACT_EMAIL
        if not self.project_manager_phone and self.primary_contact_phone:
            self.project_manager_phone = self.primary_contact_phone
        if not self.support_model:
            self.support_model = "BUSINESS_HOURS"
        if not self.support_timezone:
            self.support_timezone = USA_TIMEZONE
        if not self.support_hours:
            self.support_hours = DRAFT_SUPPORT_HOURS
        if not self.support_email:
            self.support_email = self.primary_contact_email or DRAFT_CONTACT_EMAIL
        if not self.escalation_contact_name:
            self.escalation_contact_name = self.primary_contact_name or "To be assigned"
        if not self.escalation_contact_email:
            self.escalation_contact_email = self.primary_contact_email or DRAFT_CONTACT_EMAIL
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
    address_line1: str | None = Field(default=None, max_length=200)
    city: str | None = Field(default=None, max_length=120)
    region: str | None = Field(default=None, max_length=120)
    postal_code: str | None = Field(default=None, max_length=30)
    country: str | None = Field(default=None, max_length=2)
    primary_contact_name: str | None = Field(default=None, max_length=160)
    primary_contact_email: str | None = Field(default=None, max_length=320)
    primary_contact_phone: str | None = Field(default=None, max_length=20)

    @field_validator("country")
    @classmethod
    def uppercase_country(cls, value: str | None) -> str | None:
        return value.upper() if value else value

    @field_validator("primary_contact_phone")
    @classmethod
    def validate_primary_phone(cls, value: str | None) -> str | None:
        if value and not PHONE_PATTERN.fullmatch(value):
            raise ValueError("phone must use E.164 format, for example +12025550100")
        return value


class ImplementationUpdate(OperationalBase):
    """Partial update — omitted fields stay unchanged."""

    client_id: uuid.UUID | None = None
    code: str | None = Field(default=None, min_length=2, max_length=30)
    name: str | None = Field(default=None, min_length=2, max_length=200)
    description: str | None = Field(default=None, min_length=5, max_length=4000)
    status: str | None = Field(
        default=None, pattern=r"^(PLANNED|IN_PROGRESS|LIVE|ON_HOLD|CLOSED)$"
    )
    technology_stack: list[str] | None = Field(default=None, max_length=50)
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

    @field_validator("code")
    @classmethod
    def validate_code(cls, value: str | None) -> str | None:
        if value is None:
            return value
        normalized = value.upper()
        if not CODE_PATTERN.fullmatch(normalized):
            raise ValueError("invalid implementation code")
        return normalized

    @field_validator("country")
    @classmethod
    def uppercase_country(cls, value: str | None) -> str | None:
        return value.upper() if value else value

    @field_validator("primary_contact_phone")
    @classmethod
    def validate_primary_phone(cls, value: str | None) -> str | None:
        if value and not PHONE_PATTERN.fullmatch(value):
            raise ValueError("phone must use E.164 format, for example +12025550100")
        return value

    @model_validator(mode="after")
    def require_sent_party_fields(self) -> "ImplementationUpdate":
        reject_blank_required_party_fields(self)
        return self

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
    vendor_type: str = Field(min_length=2, max_length=80)
    status: str = Field(default="ACTIVE", pattern=r"^(ACTIVE|INACTIVE)$")
    website: str | None = Field(default=None, max_length=500)
    accounts_contact_name: str = Field(min_length=2, max_length=160)
    accounts_contact_title: str | None = Field(default=None, max_length=120)
    accounts_contact_email: EmailStr
    accounts_contact_phone: str = Field(min_length=8, max_length=20)
    technical_contact_name: str | None = Field(default=None, min_length=2, max_length=160)
    technical_contact_email: EmailStr | None = None
    technical_contact_phone: str | None = Field(default=None, max_length=20)
    technology_products: list[str] | None = Field(
        default_factory=lambda: list(DRAFT_TECH), max_length=50
    )
    service_description: str | None = Field(default=DRAFT_DESCRIPTION, min_length=5, max_length=4000)
    integration_method: str | None = Field(default="REST API", min_length=2, max_length=80)
    data_access_level: str | None = Field(default="LIMITED", min_length=2, max_length=30)
    support_tier: str | None = Field(default="STANDARD", min_length=2, max_length=40)
    support_timezone: str | None = Field(default=USA_TIMEZONE, min_length=3, max_length=64)
    support_hours: str | None = Field(default=DRAFT_SUPPORT_HOURS, min_length=2, max_length=120)
    support_email: EmailStr | None = Field(default=None)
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
    def validate_code(cls, value: str) -> str:
        normalized = value.upper()
        if not CODE_PATTERN.fullmatch(normalized):
            raise ValueError("invalid vendor code")
        return normalized

    @field_validator("vendor_type")
    @classmethod
    def validate_vendor_type(cls, value: str) -> str:
        if value not in VENDOR_TYPE_CHOICES:
            raise ValueError("vendor type must be Prime vendor or Sub vendor")
        return value

    @field_validator("accounts_contact_phone")
    @classmethod
    def validate_accounts_phone(cls, value: str) -> str:
        if not PHONE_PATTERN.fullmatch(value):
            raise ValueError("phone must use E.164 format, for example +12025550100")
        return value

    @field_validator("technology_products")
    @classmethod
    def normalize_products(cls, values: list[str] | None) -> list[str] | None:
        if values is None:
            return values
        cleaned = [clean_text(value) for value in values if clean_text(value)]
        if any(len(value) > 100 for value in cleaned):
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
    def validate_timezone(cls, value: str | None) -> str | None:
        if value is None:
            return value
        try:
            ZoneInfo(value)
        except ZoneInfoNotFoundError as error:
            raise ValueError("unknown IANA timezone") from error
        return value

    @model_validator(mode="after")
    def fill_optional_db_fields(self) -> "VendorCreate":
        if not self.technical_contact_name:
            self.technical_contact_name = self.primary_contact_name
        if not self.technical_contact_email:
            self.technical_contact_email = self.primary_contact_email
        if not self.technology_products:
            self.technology_products = list(DRAFT_TECH)
        if not self.service_description:
            self.service_description = DRAFT_DESCRIPTION
        if not self.integration_method:
            self.integration_method = "REST API"
        if not self.data_access_level:
            self.data_access_level = "LIMITED"
        if not self.support_tier:
            self.support_tier = "STANDARD"
        if not self.support_timezone:
            self.support_timezone = USA_TIMEZONE
        if not self.support_hours:
            self.support_hours = DRAFT_SUPPORT_HOURS
        if not self.support_email:
            self.support_email = self.primary_contact_email
        if not self.escalation_contact_name:
            self.escalation_contact_name = self.primary_contact_name
        if not self.escalation_contact_email:
            self.escalation_contact_email = self.primary_contact_email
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
    region: str | None = Field(default=None, max_length=120)
    primary_contact_phone: str | None = Field(default=None, max_length=20)
    vendor_type: str | None = Field(default=None, max_length=80)
    accounts_contact_name: str | None = Field(default=None, max_length=160)
    accounts_contact_title: str | None = Field(default=None, max_length=120)
    accounts_contact_email: str | None = Field(default=None, max_length=320)
    accounts_contact_phone: str | None = Field(default=None, max_length=20)

    @field_validator("primary_contact_phone")
    @classmethod
    def validate_primary_phone(cls, value: str | None) -> str | None:
        if value and not PHONE_PATTERN.fullmatch(value):
            raise ValueError("phone must use E.164 format, for example +12025550100")
        return value

    @field_validator("accounts_contact_phone")
    @classmethod
    def validate_accounts_phone(cls, value: str | None) -> str | None:
        # Reads return a blank accounts phone for vendors saved before this field.
        if value and not PHONE_PATTERN.fullmatch(value):
            raise ValueError("phone must use E.164 format, for example +12025550100")
        return value

    @field_validator("vendor_type")
    @classmethod
    def validate_vendor_type(cls, value: str | None) -> str | None:
        # Reads return the stored type, including values saved before Prime/Sub.
        return value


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
    accounts_contact_name: str | None = Field(default=None, min_length=2, max_length=160)
    accounts_contact_title: str | None = Field(default=None, max_length=120)
    accounts_contact_email: EmailStr | None = None
    accounts_contact_phone: str | None = Field(default=None, max_length=20)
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
        "accounts_contact_phone",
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

    @model_validator(mode="after")
    def require_sent_party_fields(self) -> "VendorUpdate":
        reject_blank_required_party_fields(self)
        if self.vendor_type is not None and self.vendor_type not in VENDOR_TYPE_CHOICES:
            raise ValueError("vendor type must be Prime vendor or Sub vendor")
        for name in (
            "accounts_contact_name",
            "accounts_contact_email",
            "accounts_contact_phone",
        ):
            if name in self.model_fields_set and not getattr(self, name):
                raise ValueError(f"{name} is required")
        return self
