import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class InboxNotificationRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    event_type: str
    title: str
    body: str
    resource_type: str | None
    resource_id: str | None
    link_path: str | None
    channel: str
    status: str
    created_at: datetime
    read_at: datetime | None


class UnreadCount(BaseModel):
    unread: int


class NotificationPreferenceRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    event_type: str
    email_enabled: bool
    in_app_enabled: bool


class NotificationPreferenceUpdate(BaseModel):
    event_type: str = Field(min_length=3, max_length=100)
    email_enabled: bool = True
    in_app_enabled: bool = True


class NotificationPreferencesUpdate(BaseModel):
    preferences: list[NotificationPreferenceUpdate] = Field(min_length=1, max_length=40)
