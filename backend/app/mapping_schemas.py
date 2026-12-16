"""Schemas for independent client mapping tracks and project-level entity edges."""

from __future__ import annotations

import uuid
from datetime import date, datetime

from pydantic import BaseModel, ConfigDict, Field, model_validator


class ClientWorkerAssociationCreate(BaseModel):
    client_id: uuid.UUID
    worker_id: uuid.UUID
    association_kind: str = Field(default="WORK", pattern=r"^(WORK|LEAVE)$")
    status: str = Field(default="ACTIVE", pattern=r"^(ACTIVE|LEFT|ON_LEAVE)$")
    start_date: date
    end_date: date | None = None
    leave_reason: str | None = Field(default=None, max_length=500)
    notes: str | None = Field(default=None, max_length=4000)

    @model_validator(mode="after")
    def validate_dates_and_leave(self) -> "ClientWorkerAssociationCreate":
        if self.end_date and self.end_date < self.start_date:
            raise ValueError("end date cannot precede start date")
        if self.association_kind == "LEAVE" and self.status == "ACTIVE":
            self.status = "ON_LEAVE"
        return self


class ClientWorkerAssociationUpdate(ClientWorkerAssociationCreate):
    """Full replace for client↔worker association edits."""


class ClientWorkerAssociationRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    tenant_id: uuid.UUID
    client_id: uuid.UUID
    worker_id: uuid.UUID
    association_kind: str
    status: str
    start_date: date
    end_date: date | None
    leave_reason: str | None
    notes: str | None
    created_at: datetime
    updated_at: datetime


class EntityMappingCreate(BaseModel):
    source_type: str = Field(
        pattern=r"^(CLIENT|IMPLEMENTATION|VENDOR|WORKER|PROJECT)$",
    )
    source_id: uuid.UUID
    target_type: str = Field(
        pattern=r"^(CLIENT|IMPLEMENTATION|VENDOR|WORKER|PROJECT)$",
    )
    target_id: uuid.UUID
    mapping_track: str = Field(
        pattern=r"^(CLIENT_IMPLEMENTATION|CLIENT_VENDOR|CLIENT_WORKER|PROJECT_LINK)$",
    )
    project_id: uuid.UUID | None = None
    notes: str | None = Field(default=None, max_length=4000)

    @model_validator(mode="after")
    def validate_edge(self) -> "EntityMappingCreate":
        if (
            self.source_type == self.target_type
            and self.source_id == self.target_id
            and self.mapping_track != "PROJECT_LINK"
        ):
            raise ValueError("self-loops are only allowed for PROJECT_LINK track review")
        if self.mapping_track == "CLIENT_IMPLEMENTATION" and (
            self.source_type != "CLIENT" or self.target_type != "IMPLEMENTATION"
        ):
            raise ValueError("CLIENT_IMPLEMENTATION track requires CLIENT → IMPLEMENTATION")
        if self.mapping_track == "CLIENT_VENDOR" and (
            self.source_type != "CLIENT" or self.target_type != "VENDOR"
        ):
            raise ValueError("CLIENT_VENDOR track requires CLIENT → VENDOR")
        if self.mapping_track == "CLIENT_WORKER" and (
            self.source_type != "CLIENT" or self.target_type != "WORKER"
        ):
            raise ValueError("CLIENT_WORKER track requires CLIENT → WORKER")
        return self


class EntityMappingUpdate(EntityMappingCreate):
    """Full replace for entity-mapping edits."""


class EntityMappingRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    tenant_id: uuid.UUID
    source_type: str
    source_id: uuid.UUID
    target_type: str
    target_id: uuid.UUID
    mapping_track: str
    project_id: uuid.UUID | None
    notes: str | None
    created_at: datetime


class TenantSettingsRead(BaseModel):
    """worker_display_label is fixed to consultant; column kept for schema stability."""

    worker_display_label: str = "consultant"
    timezone: str
    locale: str
    currency: str


class TenantSettingsUpdate(BaseModel):
    """No person-label writes — label is permanently consultant."""

    timezone: str | None = None
    locale: str | None = None
    currency: str | None = None


class ProjectPartyLinkCreate(BaseModel):
    pair_kind: str = Field(
        pattern=r"^(CLIENT_VENDOR|CLIENT_IMPLEMENTATION|VENDOR_IMPLEMENTATION)$",
    )
    a_type: str = Field(pattern=r"^(CLIENT|IMPLEMENTATION|VENDOR)$")
    a_id: uuid.UUID
    b_type: str = Field(pattern=r"^(CLIENT|IMPLEMENTATION|VENDOR)$")
    b_id: uuid.UUID
    is_primary: bool = False
    notes: str | None = Field(default=None, max_length=4000)

    @model_validator(mode="after")
    def validate_pair(self) -> "ProjectPartyLinkCreate":
        if self.a_type == self.b_type:
            raise ValueError("pair endpoints must use different entity types")
        expected = {
            "CLIENT_VENDOR": {"CLIENT", "VENDOR"},
            "CLIENT_IMPLEMENTATION": {"CLIENT", "IMPLEMENTATION"},
            "VENDOR_IMPLEMENTATION": {"VENDOR", "IMPLEMENTATION"},
        }[self.pair_kind]
        if {self.a_type, self.b_type} != expected:
            raise ValueError(f"{self.pair_kind} requires types {sorted(expected)}")
        return self


class ProjectPartyLinkUpdate(ProjectPartyLinkCreate):
    """Full replace for party-link edits. Project stays on the existing row."""


class ProjectPartyLinkRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    tenant_id: uuid.UUID
    project_id: uuid.UUID
    left_type: str
    left_id: uuid.UUID
    right_type: str
    right_id: uuid.UUID
    pair_kind: str
    is_primary: bool
    notes: str | None
    created_at: datetime
    updated_at: datetime
