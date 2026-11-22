"""Add inbox notifications and preference tables.

Revision ID: 0007
Revises: 0006
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0007"
down_revision: str | None = "0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UUID = postgresql.UUID(as_uuid=True)


def upgrade() -> None:
    op.create_table(
        "inbox_notifications",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("recipient_user_id", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("event_type", sa.String(100), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("resource_type", sa.String(100)),
        sa.Column("resource_id", sa.String(100)),
        sa.Column("link_path", sa.String(300)),
        sa.Column("channel", sa.String(20), nullable=False, server_default="IN_APP"),
        sa.Column("status", sa.String(20), nullable=False, server_default="UNREAD"),
        sa.Column("deduplication_key", sa.String(200), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("read_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint("status IN ('UNREAD', 'READ')", name="ck_inbox_notification_status"),
        sa.CheckConstraint("channel IN ('IN_APP', 'EMAIL')", name="ck_inbox_notification_channel"),
        sa.UniqueConstraint("deduplication_key", name="uq_inbox_notification_dedup"),
    )
    op.create_index("ix_inbox_notifications_tenant_id", "inbox_notifications", ["tenant_id"])
    op.create_index(
        "ix_inbox_notifications_recipient_user_id",
        "inbox_notifications",
        ["recipient_user_id"],
    )
    op.create_index("ix_inbox_notifications_event_type", "inbox_notifications", ["event_type"])
    op.create_index("ix_inbox_notifications_status", "inbox_notifications", ["status"])

    op.create_table(
        "notification_preferences",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("user_id", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("event_type", sa.String(100), nullable=False),
        sa.Column("email_enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("in_app_enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint(
            "tenant_id",
            "user_id",
            "event_type",
            name="uq_notification_pref_tenant_user_event",
        ),
    )
    op.create_index(
        "ix_notification_preferences_tenant_id",
        "notification_preferences",
        ["tenant_id"],
    )
    op.create_index(
        "ix_notification_preferences_user_id",
        "notification_preferences",
        ["user_id"],
    )


def downgrade() -> None:
    op.drop_table("notification_preferences")
    op.drop_table("inbox_notifications")
