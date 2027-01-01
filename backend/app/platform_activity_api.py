"""Recent account and company events for the superadmin's Home page."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session, aliased

from app.database import get_db
from app.models import AuditEvent, CompanyApplication, Membership, Tenant, User
from app.security import Actor, require_platform_admin

router = APIRouter(prefix="/api/v1/platform", tags=["platform activity"])

# Only account and company events. Private-data reads, documents and hours stay
# with the company, so new audit actions are hidden here until added on purpose.
VISIBLE_ACTIONS = (
    "company_application.approve",
    "company_application.reject",
    "company_application.clear",
    "tenant.activate",
    "platform.tenant.create",
    "platform.tenant.update",
    "platform.credential.create",
    "platform.credential.update",
    "platform.credential.delete",
    "platform.credential.invite.resend",
    "platform.person.profile.update",
    "staff.create",
    "staff.invite",
    "staff.update",
    "staff.invite.resend",
    "invitation.accept",
    "platform.student.create",
    "platform.student.invite",
)


class PlatformActivityRead(BaseModel):
    id: uuid.UUID
    action: str
    subject: str | None
    company: str | None
    actor: str | None
    created_at: datetime


def _ids(events: list[AuditEvent], resource_type: str) -> list[uuid.UUID]:
    return [
        uuid.UUID(event.resource_id) for event in events if event.resource_type == resource_type
    ]


@router.get("/activity", response_model=list[PlatformActivityRead])
def list_platform_activity(
    limit: int = Query(default=8, ge=1, le=50),
    _: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
) -> list[PlatformActivityRead]:
    actor = aliased(User)
    rows = db.execute(
        select(AuditEvent, actor.display_name, Tenant.display_name)
        .outerjoin(actor, actor.id == AuditEvent.actor_id)
        .outerjoin(Tenant, Tenant.id == AuditEvent.tenant_id)
        .where(AuditEvent.action.in_(VISIBLE_ACTIONS))
        .order_by(AuditEvent.created_at.desc())
        .limit(limit)
    ).all()
    events = [row[0] for row in rows]

    # A deleted sign-in or cleared application has no name left to show.
    subjects: dict[str, str] = {
        str(membership_id): name
        for membership_id, name in db.execute(
            select(Membership.id, User.display_name)
            .join(User, User.id == Membership.user_id)
            .where(Membership.id.in_(_ids(events, "membership")))
        )
    }
    subjects.update(
        (str(application_id), name)
        for application_id, name in db.execute(
            select(CompanyApplication.id, CompanyApplication.legal_name).where(
                CompanyApplication.id.in_(_ids(events, "company_application"))
            )
        )
    )
    return [
        PlatformActivityRead(
            id=event.id,
            action=event.action,
            subject=subjects.get(event.resource_id),
            company=company,
            actor=actor_name,
            created_at=(
                event.created_at
                if event.created_at.tzinfo
                else event.created_at.replace(tzinfo=UTC)
            ),
        )
        for event, actor_name, company in rows
    ]
