"""Helpers for writing tenant inbox notifications with preference + dedupe checks."""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.notifications_models import InboxNotification, NotificationPreference


def preferences_allow_in_app(
    db: Session,
    *,
    tenant_id: uuid.UUID,
    user_id: uuid.UUID,
    event_type: str,
) -> bool:
    pref = db.scalar(
        select(NotificationPreference).where(
            NotificationPreference.tenant_id == tenant_id,
            NotificationPreference.user_id == user_id,
            NotificationPreference.event_type == event_type,
        )
    )
    return True if pref is None else pref.in_app_enabled


def create_inbox_notification(
    db: Session,
    *,
    tenant_id: uuid.UUID,
    recipient_user_id: uuid.UUID,
    event_type: str,
    title: str,
    body: str,
    deduplication_key: str,
    resource_type: str | None = None,
    resource_id: str | None = None,
    link_path: str | None = None,
) -> InboxNotification | None:
    existing = db.scalar(
        select(InboxNotification).where(InboxNotification.deduplication_key == deduplication_key)
    )
    if existing is not None:
        return existing
    if not preferences_allow_in_app(
        db, tenant_id=tenant_id, user_id=recipient_user_id, event_type=event_type
    ):
        return None
    notification = InboxNotification(
        tenant_id=tenant_id,
        recipient_user_id=recipient_user_id,
        event_type=event_type,
        title=title,
        body=body,
        resource_type=resource_type,
        resource_id=resource_id,
        link_path=link_path,
        channel="IN_APP",
        status="UNREAD",
        deduplication_key=deduplication_key,
    )
    db.add(notification)
    return notification
