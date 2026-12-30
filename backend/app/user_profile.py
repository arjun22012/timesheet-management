"""Read and write basic user profiles, overlaying consultant records when linked."""

from __future__ import annotations

import re
import uuid

from fastapi import HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import Membership, User, UserBasicProfile, utcnow
from app.permissions import PRIVATE_DETAILS_DENIED
from app.schemas import clean_text
from app.workforce_models import Worker, WorkerPrivateDetails
from app.workforce_schemas import CODE_PATTERN

ADDRESS_FIELDS: tuple[str, ...] = (
    "address_line1",
    "address_line2",
    "city",
    "region",
    "postal_code",
    "country",
)


class UserProfileRead(BaseModel):
    linked: bool
    membership_id: uuid.UUID | None = None
    user_id: uuid.UUID
    preferred_name: str | None = None
    legal_first_name: str | None = None
    legal_last_name: str | None = None
    employee_number: str | None = None
    status: str | None = None
    work_email: str | None = None
    phone: str | None = None
    address_line1: str | None = None
    address_line2: str | None = None
    city: str | None = None
    region: str | None = None
    postal_code: str | None = None
    country: str | None = None
    can_edit: bool = True
    # True when the reader's role can't see this person's home address.
    address_hidden: bool = False


class UserProfileUpdate(BaseModel):
    preferred_name: str | None = Field(default=None, max_length=100)
    legal_first_name: str | None = Field(default=None, max_length=100)
    legal_last_name: str | None = Field(default=None, max_length=100)
    employee_number: str | None = Field(default=None, max_length=30)
    phone: str | None = Field(default=None, max_length=20)
    address_line1: str | None = Field(default=None, max_length=200)
    address_line2: str | None = Field(default=None, max_length=200)
    city: str | None = Field(default=None, max_length=120)
    region: str | None = Field(default=None, max_length=120)
    postal_code: str | None = Field(default=None, max_length=30)
    country: str | None = Field(default=None, max_length=2)

    @field_validator("*", mode="before")
    @classmethod
    def normalize_strings(cls, value: object) -> object:
        if isinstance(value, str):
            normalized = clean_text(value)
            return normalized or None
        return value

    @field_validator("country")
    @classmethod
    def uppercase_country(cls, value: str | None) -> str | None:
        if value is None:
            return None
        country = value.upper()
        if not re.fullmatch(r"[A-Z]{2}", country):
            raise ValueError("Use a two-letter country code")
        return country


def _split_display_name(display_name: str) -> tuple[str, str]:
    parts = display_name.strip().split()
    if not parts:
        return "", ""
    if len(parts) == 1:
        return parts[0], ""
    return parts[0], " ".join(parts[1:])


def _profile_row(
    db: Session, user_id: uuid.UUID, tenant_id: uuid.UUID | None
) -> UserBasicProfile | None:
    query = select(UserBasicProfile).where(UserBasicProfile.user_id == user_id)
    if tenant_id is None:
        query = query.where(UserBasicProfile.tenant_id.is_(None))
    else:
        query = query.where(UserBasicProfile.tenant_id == tenant_id)
    return db.scalar(query)


def _linked_worker(db: Session, tenant_id: uuid.UUID, email: str) -> Worker | None:
    return db.scalar(
        select(Worker).where(
            Worker.tenant_id == tenant_id,
            func.lower(Worker.work_email) == email.strip().lower(),
        )
    )


def read_profile(
    db: Session,
    *,
    user: User,
    tenant_id: uuid.UUID | None,
    membership: Membership | None,
    can_edit: bool,
    hide_address: bool = False,
) -> UserProfileRead:
    stored = _profile_row(db, user.id, tenant_id)
    first_fallback, last_fallback = _split_display_name(user.display_name or "")
    worker = _linked_worker(db, tenant_id, user.email) if tenant_id is not None else None
    private = None
    if worker is not None and tenant_id is not None:
        private = db.scalar(
            select(WorkerPrivateDetails).where(
                WorkerPrivateDetails.worker_id == worker.id,
                WorkerPrivateDetails.tenant_id == tenant_id,
            )
        )

    preferred = (
        (worker.preferred_name if worker else None)
        or (stored.preferred_name if stored else None)
        or user.display_name
    )
    first_name = (
        (worker.legal_first_name if worker else None)
        or (stored.legal_first_name if stored else None)
        or first_fallback
        or None
    )
    last_name = (
        (worker.legal_last_name if worker else None)
        or (stored.legal_last_name if stored else None)
        or last_fallback
        or None
    )
    employee_number = (worker.employee_number if worker else None) or (
        stored.employee_number if stored else None
    )
    phone = (worker.phone if worker else None) or (stored.phone if stored else None)
    status = worker.status if worker else (membership.status.value if membership else "ACTIVE")

    address_line1 = (private.address_line1 if private else None) or (
        stored.address_line1 if stored else None
    )
    address_line2 = (private.address_line2 if private else None) or (
        stored.address_line2 if stored else None
    )
    city = (private.city if private else None) or (stored.city if stored else None)
    region = (private.region if private else None) or (stored.region if stored else None)
    postal_code = (private.postal_code if private else None) or (
        stored.postal_code if stored else None
    )
    country = (private.country if private else None) or (stored.country if stored else None)

    profile = UserProfileRead(
        linked=worker is not None,
        membership_id=membership.id if membership else None,
        user_id=user.id,
        preferred_name=preferred,
        legal_first_name=first_name,
        legal_last_name=last_name,
        employee_number=employee_number,
        status=status,
        work_email=user.email,
        phone=phone,
        address_line1=address_line1,
        address_line2=address_line2,
        city=city,
        region=region,
        postal_code=postal_code,
        country=country,
        can_edit=can_edit,
    )
    if not hide_address:
        return profile
    return profile.model_copy(
        update={**dict.fromkeys(ADDRESS_FIELDS), "address_hidden": True}
    )


def _apply_stored(
    row: UserBasicProfile, payload: UserProfileUpdate, *, keep_address: bool
) -> None:
    data = payload.model_dump(exclude=set(ADDRESS_FIELDS) if keep_address else None)
    for field, value in data.items():
        setattr(row, field, value)
    row.updated_at = utcnow()


def save_profile(
    db: Session,
    *,
    user: User,
    tenant_id: uuid.UUID | None,
    membership: Membership | None,
    payload: UserProfileUpdate,
    actor_id: uuid.UUID,
    hide_address: bool = False,
) -> UserProfileRead:
    if hide_address and any(getattr(payload, field) for field in ADDRESS_FIELDS):
        raise HTTPException(status_code=403, detail=PRIVATE_DETAILS_DENIED)
    worker = _linked_worker(db, tenant_id, user.email) if tenant_id is not None else None
    if worker is not None:
        if not payload.legal_first_name:
            payload.legal_first_name = worker.legal_first_name or None
        if not payload.legal_last_name:
            payload.legal_last_name = worker.legal_last_name or None
        if not payload.legal_first_name or not payload.legal_last_name:
            raise HTTPException(
                status_code=422,
                detail="Legal first name and legal last name are required when a consultant record is linked",
            )
        if payload.employee_number:
            number = payload.employee_number.upper()
            if not CODE_PATTERN.fullmatch(number):
                raise HTTPException(status_code=422, detail="invalid employee number")
            payload.employee_number = number
        elif worker.employee_number:
            payload.employee_number = worker.employee_number

    row = _profile_row(db, user.id, tenant_id)
    if row is None:
        row = UserBasicProfile(user_id=user.id, tenant_id=tenant_id, updated_at=utcnow())
        db.add(row)
    _apply_stored(row, payload, keep_address=hide_address)

    display = payload.preferred_name or " ".join(
        part for part in (payload.legal_first_name, payload.legal_last_name) if part
    )
    if display:
        user.display_name = display[:160]

    if worker is not None and tenant_id is not None:
        if payload.legal_first_name:
            worker.legal_first_name = payload.legal_first_name
        if payload.legal_last_name:
            worker.legal_last_name = payload.legal_last_name
        worker.preferred_name = payload.preferred_name
        worker.phone = payload.phone
        if payload.employee_number:
            worker.employee_number = payload.employee_number
        private = db.scalar(
            select(WorkerPrivateDetails).where(
                WorkerPrivateDetails.worker_id == worker.id,
                WorkerPrivateDetails.tenant_id == tenant_id,
            )
        )
        if private is not None and not hide_address:
            if payload.address_line1:
                private.address_line1 = payload.address_line1
            private.address_line2 = payload.address_line2
            if payload.city:
                private.city = payload.city
            private.region = payload.region
            if payload.postal_code:
                private.postal_code = payload.postal_code
            if payload.country:
                private.country = payload.country
            private.updated_by = actor_id
            private.updated_at = utcnow()

    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(status_code=409, detail="Employee number is already in use") from error
    db.refresh(user)
    return read_profile(
        db,
        user=user,
        tenant_id=tenant_id,
        membership=membership,
        can_edit=True,
        hide_address=hide_address,
    )
