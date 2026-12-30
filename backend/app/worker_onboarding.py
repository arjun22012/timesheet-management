"""Create one employee record when an employee sign-in becomes active.

The record is matched to the sign-in by email inside the company. A failure here
must not undo onboarding: the person can finish, then show as Not set up.
"""

from __future__ import annotations

import logging
import re
import uuid

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.excel_timesheet import WORKFORCE_TYPES
from app.models import AuditEvent, Membership, MembershipStatus, Tenant, User, UserBasicProfile
from app.permissions import ELEVATED_ROLE_CODES, membership_permissions
from app.workforce_models import Worker, WorkerPrivateDetails
from app.workforce_schemas import PHONE_PATTERN

logger = logging.getLogger("uvicorn.error")

EMPLOYEE_ROLE_CODES = frozenset(
    {"WORKER", "CONSULTANT", "CON", "PERMANENT_CONSULTANT", "CLIENT_WORKER", "EMPLOYEE", "EMP"}
)
OFFICE_PERMISSIONS = frozenset(
    {
        "users.manage",
        "company.configure",
        "accounts.manage",
        "accounts.read",
        "audit.read",
        "roles.manage",
        "workforce.manage",
        "operations.clients",
        "operations.vendors",
        "operations.implementations",
        "operations.mapping",
    }
)
NUMBER_PATTERN = re.compile(r"^EMP-(\d+)$")


def is_employee_membership(db: Session, membership: Membership) -> bool:
    role = (membership.role or "").strip().upper()
    if role in ELEVATED_ROLE_CODES:
        return False
    kind = (membership.workforce_type or "CLIENT").strip().upper()
    if kind not in WORKFORCE_TYPES:
        return False
    granted = membership_permissions(db, membership)
    if granted & OFFICE_PERMISSIONS:
        return False
    if role in EMPLOYEE_ROLE_CODES:
        return True
    return "timesheets.fill" in granted


def worker_for_email(db: Session, tenant_id: uuid.UUID, email: str) -> Worker | None:
    return db.scalar(
        select(Worker)
        .where(
            Worker.tenant_id == tenant_id,
            func.lower(Worker.work_email) == email.strip().lower(),
        )
        .order_by(Worker.created_at, Worker.id)
    )


def _profile(db: Session, user_id: uuid.UUID, tenant_id: uuid.UUID) -> UserBasicProfile | None:
    return db.scalar(
        select(UserBasicProfile).where(
            UserBasicProfile.user_id == user_id,
            UserBasicProfile.tenant_id == tenant_id,
        )
    )


def _split_name(display_name: str) -> tuple[str, str]:
    parts = display_name.strip().split()
    if not parts:
        return "", ""
    if len(parts) == 1:
        return parts[0], ""
    return parts[0], " ".join(parts[1:])


def _phone(value: str | None) -> str | None:
    text = (value or "").strip()
    if text and PHONE_PATTERN.fullmatch(text):
        return text
    return None


def next_employee_number(db: Session, tenant_id: uuid.UUID) -> str:
    numbers = db.scalars(select(Worker.employee_number).where(Worker.tenant_id == tenant_id)).all()
    highest = 0
    taken = {number.upper() for number in numbers}
    for number in taken:
        match = NUMBER_PATTERN.fullmatch(number)
        if match:
            highest = max(highest, int(match.group(1)))
    candidate = highest + 1
    while f"EMP-{candidate:04d}" in taken:
        candidate += 1
    return f"EMP-{candidate:04d}"


def copied_details(db: Session, membership: Membership, user: User) -> dict[str, str | None]:
    stored = _profile(db, user.id, membership.tenant_id)
    first_fallback, last_fallback = _split_name(user.display_name or "")
    first_source = (stored.legal_first_name if stored else None) or first_fallback
    first = (first_source or user.email.split("@")[0])[:100]
    last = ((stored.legal_last_name if stored else None) or last_fallback or first)[:100]
    preferred = ((stored.preferred_name if stored else None) or user.display_name or None)
    return {
        "legal_first_name": first,
        "legal_last_name": last,
        "preferred_name": preferred[:100] if preferred else None,
        "work_email": user.email.strip().lower(),
        "phone": _phone(stored.phone if stored else None),
        "address_line1": (stored.address_line1 if stored else None) or "",
        "address_line2": (stored.address_line2 if stored else None) or None,
        "city": (stored.city if stored else None) or "",
        "region": (stored.region if stored else None) or None,
        "postal_code": (stored.postal_code if stored else None) or "",
        "country": (stored.country if stored else None) or "",
    }


def ensure_worker_for_membership(
    db: Session,
    membership: Membership,
    *,
    actor_id: uuid.UUID,
    employee_number: str | None = None,
) -> Worker | None:
    """Return the company's record for this active employee, creating it once."""
    if membership.status != MembershipStatus.ACTIVE or not is_employee_membership(db, membership):
        return None
    user = db.get(User, membership.user_id)
    if user is None:
        return None
    if db.bind is not None and db.bind.dialect.name == "postgresql":
        db.scalar(select(Tenant.id).where(Tenant.id == membership.tenant_id).with_for_update())
    existing = worker_for_email(db, membership.tenant_id, user.email)
    if existing is not None:
        return existing

    details = copied_details(db, membership, user)
    number = (employee_number or next_employee_number(db, membership.tenant_id)).strip().upper()
    worker = Worker(
        id=uuid.uuid4(),
        tenant_id=membership.tenant_id,
        employee_number=number,
        legal_first_name=str(details["legal_first_name"]),
        legal_last_name=str(details["legal_last_name"]),
        preferred_name=details["preferred_name"],
        work_email=str(details["work_email"]),
        phone=details["phone"],
        technology_skills=["General"],
        status="ACTIVE",
        created_by=actor_id,
    )
    private = WorkerPrivateDetails(
        worker_id=worker.id,
        tenant_id=membership.tenant_id,
        address_line1=str(details["address_line1"]),
        address_line2=details["address_line2"],
        city=str(details["city"]),
        region=details["region"],
        postal_code=str(details["postal_code"]),
        country=str(details["country"]),
        passport_number="",
        visa_status="",
        updated_by=actor_id,
    )
    db.add_all([worker, private])
    db.add(
        AuditEvent(
            tenant_id=membership.tenant_id,
            actor_id=actor_id,
            action="worker.onboard",
            resource_type="worker",
            resource_id=str(worker.id),
            reason="Created when onboarding succeeded",
        )
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        found = worker_for_email(db, membership.tenant_id, user.email)
        if found is not None or employee_number:
            return found
        return ensure_worker_for_membership(db, membership, actor_id=actor_id)
    db.refresh(worker)
    return worker


def finish_onboarding(db: Session, membership: Membership, actor_id: uuid.UUID) -> None:
    """Create the record after onboarding has already been saved."""
    try:
        db.refresh(membership)
        ensure_worker_for_membership(db, membership, actor_id=actor_id)
    except Exception:
        db.rollback()
        logger.exception("Employee record was not created after onboarding")


def missing_private_fields(private: WorkerPrivateDetails | None) -> list[str]:
    if private is None:
        return ["Address", "Passport", "Visa"]
    missing: list[str] = []
    if not (private.address_line1 and private.city and private.postal_code and private.country):
        missing.append("Address")
    if not private.passport_number:
        missing.append("Passport")
    if not private.visa_status:
        missing.append("Visa")
    return missing
