import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator


class ReferralCreate(BaseModel):
    candidate_name: str = Field(min_length=2, max_length=160)
    candidate_email: EmailStr
    candidate_phone: str | None = Field(default=None, max_length=20)
    role_interest: str = Field(min_length=2, max_length=160)
    notes: str | None = Field(default=None, max_length=4000)

    @field_validator("candidate_phone")
    @classmethod
    def validate_phone(cls, value: str | None) -> str | None:
        if value in (None, ""):
            return None
        cleaned = value.strip()
        if not cleaned.startswith("+") or not cleaned[1:].isdigit() or len(cleaned) < 8:
            raise ValueError("phone must be E.164 (+ and digits)")
        return cleaned


class ReferralStatusUpdate(BaseModel):
    status: str = Field(pattern=r"^(SUBMITTED|CONTACTED|HIRED|DECLINED|WITHDRAWN)$")
    admin_notes: str | None = Field(default=None, max_length=4000)


class ReferralRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    candidate_name: str
    candidate_email: str
    candidate_phone: str | None
    role_interest: str
    notes: str | None
    status: str
    admin_notes: str | None
    referrer_user_id: uuid.UUID
    referrer_name: str | None = None
    referrer_email: str | None = None
    created_at: datetime
    updated_at: datetime
