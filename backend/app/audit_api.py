import csv
import io
import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import AuditEvent, User
from app.security import Actor, get_actor, resolve_tenant

router = APIRouter(prefix="/api/v1/t/{tenant_slug}", tags=["audit"])

from app.permissions import require_permission

AUDIT_ROLES = {"COMPANY_ADMIN", "COMPLIANCE_MANAGER"}


class AuditEventRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    action: str
    resource_type: str
    resource_id: str
    outcome: str
    reason: str | None
    actor_id: uuid.UUID | None
    actor_email: str | None = None
    created_at: datetime


def require_audit_role(db, membership) -> None:
    require_permission(db, membership, "audit.read", detail="Audit read required")


def tenant_context(tenant_slug: str, actor: Actor = Depends(get_actor), db: Session = Depends(get_db)):
    return resolve_tenant(tenant_slug, actor, db)


def _filtered_events(
    db: Session,
    tenant_id: uuid.UUID,
    *,
    action: str | None,
    resource_type: str | None,
    limit: int,
):
    statement = (
        select(AuditEvent, User.email)
        .outerjoin(User, User.id == AuditEvent.actor_id)
        .where(AuditEvent.tenant_id == tenant_id)
        .order_by(AuditEvent.created_at.desc())
        .limit(limit)
    )
    if action:
        statement = statement.where(AuditEvent.action == action.strip())
    if resource_type:
        statement = statement.where(AuditEvent.resource_type == resource_type.strip())
    return db.execute(statement).all()


@router.get("/audit-events", response_model=list[AuditEventRead])
def list_audit_events(
    action: str | None = Query(default=None, max_length=100),
    resource_type: str | None = Query(default=None, max_length=100),
    limit: int = Query(default=100, ge=1, le=500),
    actor: Actor = Depends(get_actor),
    context=Depends(tenant_context),
    db: Session = Depends(get_db),
) -> list[AuditEventRead]:
    require_audit_role(db, context.membership)
    rows = _filtered_events(
        db,
        context.tenant.id,
        action=action,
        resource_type=resource_type,
        limit=limit,
    )
    return [
        AuditEventRead(
            id=event.id,
            action=event.action,
            resource_type=event.resource_type,
            resource_id=event.resource_id,
            outcome=event.outcome,
            reason=event.reason,
            actor_id=event.actor_id,
            actor_email=email,
            created_at=event.created_at,
        )
        for event, email in rows
    ]


@router.get("/exports/audit-events.csv")
def export_audit_events_csv(
    action: str | None = Query(default=None, max_length=100),
    resource_type: str | None = Query(default=None, max_length=100),
    limit: int = Query(default=1000, ge=1, le=5000),
    actor: Actor = Depends(get_actor),
    context=Depends(tenant_context),
    db: Session = Depends(get_db),
) -> StreamingResponse:
    require_audit_role(db, context.membership)
    rows = _filtered_events(
        db,
        context.tenant.id,
        action=action,
        resource_type=resource_type,
        limit=limit,
    )
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(
        [
            "id",
            "created_at",
            "action",
            "resource_type",
            "resource_id",
            "outcome",
            "actor_email",
            "reason",
        ]
    )
    for event, email in rows:
        writer.writerow(
            [
                str(event.id),
                event.created_at.isoformat(),
                event.action,
                event.resource_type,
                event.resource_id,
                event.outcome,
                email or "",
                event.reason or "",
            ]
        )
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="audit.export",
            resource_type="audit_event",
            resource_id=str(context.tenant.id),
            reason=f"Exported {len(rows)} audit events",
        )
    )
    db.commit()
    payload = buffer.getvalue()
    return StreamingResponse(
        iter([payload]),
        media_type="text/csv",
        headers={
            "Content-Disposition": f'attachment; filename="audit-events-{context.tenant.slug}.csv"'
        },
    )
