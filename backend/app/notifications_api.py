import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import AuditEvent
from app.notifications_models import InboxNotification, NotificationPreference
from app.notifications_schemas import (
    InboxNotificationRead,
    NotificationPreferenceRead,
    NotificationPreferencesUpdate,
    UnreadCount,
)
from app.security import Actor, get_actor, resolve_tenant

router = APIRouter(prefix="/api/v1/t/{tenant_slug}", tags=["notifications"])

DEFAULT_EVENT_TYPES = (
    "timesheet.due",
    "timesheet.submitted",
    "timesheet.approved",
    "timesheet.rejected",
    "document.review_required",
    "document.expiry_approaching",
    "invoice.issued",
    "invoice.overdue",
    "invoice.paid",
    "security.role_changed",
)


def tenant_context(tenant_slug: str, actor: Actor = Depends(get_actor), db: Session = Depends(get_db)):
    return resolve_tenant(tenant_slug, actor, db)


@router.get("/notifications", response_model=list[InboxNotificationRead])
def list_notifications(
    status_filter: str | None = Query(default=None, alias="status"),
    limit: int = Query(default=50, ge=1, le=100),
    actor: Actor = Depends(get_actor),
    context=Depends(tenant_context),
    db: Session = Depends(get_db),
) -> list[InboxNotification]:
    statement = (
        select(InboxNotification)
        .where(
            InboxNotification.tenant_id == context.tenant.id,
            InboxNotification.recipient_user_id == actor.user.id,
            InboxNotification.channel == "IN_APP",
        )
        .order_by(InboxNotification.created_at.desc())
        .limit(limit)
    )
    if status_filter:
        normalized = status_filter.strip().upper()
        if normalized not in {"UNREAD", "READ"}:
            raise HTTPException(status_code=422, detail="status must be UNREAD or READ")
        statement = statement.where(InboxNotification.status == normalized)
    return list(db.scalars(statement).all())


@router.get("/notifications/unread-count", response_model=UnreadCount)
def unread_count(
    actor: Actor = Depends(get_actor),
    context=Depends(tenant_context),
    db: Session = Depends(get_db),
) -> UnreadCount:
    total = db.scalar(
        select(func.count())
        .select_from(InboxNotification)
        .where(
            InboxNotification.tenant_id == context.tenant.id,
            InboxNotification.recipient_user_id == actor.user.id,
            InboxNotification.status == "UNREAD",
            InboxNotification.channel == "IN_APP",
        )
    )
    return UnreadCount(unread=int(total or 0))


@router.post("/notifications/{notification_id}/read", response_model=InboxNotificationRead)
def mark_notification_read(
    notification_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    context=Depends(tenant_context),
    db: Session = Depends(get_db),
) -> InboxNotification:
    notification = db.scalar(
        select(InboxNotification).where(
            InboxNotification.id == notification_id,
            InboxNotification.tenant_id == context.tenant.id,
            InboxNotification.recipient_user_id == actor.user.id,
        )
    )
    if notification is None:
        raise HTTPException(status_code=404, detail="Notification not found")
    if notification.status != "READ":
        notification.status = "READ"
        notification.read_at = datetime.now(UTC)
        db.add(
            AuditEvent(
                tenant_id=context.tenant.id,
                actor_id=actor.user.id,
                action="notification.read",
                resource_type="inbox_notification",
                resource_id=str(notification.id),
            )
        )
        db.commit()
        db.refresh(notification)
    return notification


@router.post("/notifications/read-all", response_model=UnreadCount)
def mark_all_read(
    actor: Actor = Depends(get_actor),
    context=Depends(tenant_context),
    db: Session = Depends(get_db),
) -> UnreadCount:
    unread = list(
        db.scalars(
            select(InboxNotification).where(
                InboxNotification.tenant_id == context.tenant.id,
                InboxNotification.recipient_user_id == actor.user.id,
                InboxNotification.status == "UNREAD",
            )
        ).all()
    )
    now = datetime.now(UTC)
    for notification in unread:
        notification.status = "READ"
        notification.read_at = now
    if unread:
        db.add(
            AuditEvent(
                tenant_id=context.tenant.id,
                actor_id=actor.user.id,
                action="notification.read_all",
                resource_type="inbox_notification",
                resource_id=str(context.tenant.id),
                reason=f"Marked {len(unread)} notifications read",
            )
        )
        db.commit()
    return UnreadCount(unread=0)


@router.get("/notification-preferences", response_model=list[NotificationPreferenceRead])
def get_preferences(
    actor: Actor = Depends(get_actor),
    context=Depends(tenant_context),
    db: Session = Depends(get_db),
) -> list[NotificationPreferenceRead]:
    stored = {
        pref.event_type: pref
        for pref in db.scalars(
            select(NotificationPreference).where(
                NotificationPreference.tenant_id == context.tenant.id,
                NotificationPreference.user_id == actor.user.id,
            )
        ).all()
    }
    return [
        NotificationPreferenceRead(
            event_type=event_type,
            email_enabled=stored[event_type].email_enabled if event_type in stored else True,
            in_app_enabled=stored[event_type].in_app_enabled if event_type in stored else True,
        )
        for event_type in DEFAULT_EVENT_TYPES
    ]


@router.put("/notification-preferences", response_model=list[NotificationPreferenceRead])
def update_preferences(
    payload: NotificationPreferencesUpdate,
    actor: Actor = Depends(get_actor),
    context=Depends(tenant_context),
    db: Session = Depends(get_db),
) -> list[NotificationPreferenceRead]:
    allowed = set(DEFAULT_EVENT_TYPES)
    for item in payload.preferences:
        if item.event_type not in allowed:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Unknown event type: {item.event_type}",
            )
        existing = db.scalar(
            select(NotificationPreference).where(
                NotificationPreference.tenant_id == context.tenant.id,
                NotificationPreference.user_id == actor.user.id,
                NotificationPreference.event_type == item.event_type,
            )
        )
        if existing is None:
            existing = NotificationPreference(
                tenant_id=context.tenant.id,
                user_id=actor.user.id,
                event_type=item.event_type,
            )
            db.add(existing)
        existing.email_enabled = item.email_enabled
        existing.in_app_enabled = item.in_app_enabled
        existing.updated_at = datetime.now(UTC)
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="notification.preferences.update",
            resource_type="notification_preference",
            resource_id=str(actor.user.id),
        )
    )
    db.commit()
    stored = {
        pref.event_type: pref
        for pref in db.scalars(
            select(NotificationPreference).where(
                NotificationPreference.tenant_id == context.tenant.id,
                NotificationPreference.user_id == actor.user.id,
            )
        ).all()
    }
    return [
        NotificationPreferenceRead(
            event_type=event_type,
            email_enabled=stored[event_type].email_enabled if event_type in stored else True,
            in_app_enabled=stored[event_type].in_app_enabled if event_type in stored else True,
        )
        for event_type in DEFAULT_EVENT_TYPES
    ]
