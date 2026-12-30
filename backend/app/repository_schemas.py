import uuid
from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field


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
