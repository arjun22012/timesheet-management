from datetime import UTC, datetime

from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import sessionmaker

from app.models import Membership, MembershipStatus, Tenant, TenantStatus, User
from app.notifications_service import create_inbox_notification


def _seed_member(engine: Engine, slug: str, email: str, role: str = "COMPANY_ADMIN") -> None:
    testing_session = sessionmaker(bind=engine, expire_on_commit=False)
    with testing_session() as db:
        tenant = Tenant(
            slug=slug,
            legal_name=f"{slug} Ltd",
            display_name=slug.title(),
            status=TenantStatus.ACTIVE,
            timezone="Europe/London",
            locale="en-GB",
            currency="GBP",
        )
        user = User(email=email, display_name=f"{slug} User")
        db.add_all([tenant, user])
        db.flush()
        db.add(
            Membership(
                tenant_id=tenant.id,
                user_id=user.id,
                role=role,
                status=MembershipStatus.ACTIVE,
                accepted_at=datetime.now(UTC),
            )
        )
        create_inbox_notification(
            db,
            tenant_id=tenant.id,
            recipient_user_id=user.id,
            event_type="timesheet.due",
            title="Timesheet due",
            body="Please submit your timesheet.",
            deduplication_key=f"test:{slug}:timesheet.due",
            link_path="/timesheets",
        )
        db.commit()


def test_inbox_list_mark_read_and_preferences(client: TestClient, engine: Engine) -> None:
    _seed_member(engine, "notify-co", "owner@notify.co.uk")
    headers = {"X-User-Email": "owner@notify.co.uk"}

    listed = client.get("/api/v1/t/notify-co/notifications", headers=headers)
    assert listed.status_code == 200
    assert len(listed.json()) == 1
    assert listed.json()[0]["status"] == "UNREAD"
    notification_id = listed.json()[0]["id"]

    unread = client.get("/api/v1/t/notify-co/notifications/unread-count", headers=headers)
    assert unread.status_code == 200
    assert unread.json()["unread"] == 1

    marked = client.post(
        f"/api/v1/t/notify-co/notifications/{notification_id}/read",
        headers=headers,
    )
    assert marked.status_code == 200
    assert marked.json()["status"] == "READ"

    unread_after = client.get("/api/v1/t/notify-co/notifications/unread-count", headers=headers)
    assert unread_after.json()["unread"] == 0

    prefs = client.get("/api/v1/t/notify-co/notification-preferences", headers=headers)
    assert prefs.status_code == 200
    assert any(row["event_type"] == "timesheet.due" for row in prefs.json())

    updated = client.put(
        "/api/v1/t/notify-co/notification-preferences",
        headers=headers,
        json={
            "preferences": [
                {
                    "event_type": "timesheet.due",
                    "email_enabled": False,
                    "in_app_enabled": True,
                }
            ]
        },
    )
    assert updated.status_code == 200
    due = next(row for row in updated.json() if row["event_type"] == "timesheet.due")
    assert due["email_enabled"] is False
    assert due["in_app_enabled"] is True


def test_notifications_are_tenant_and_recipient_scoped(client: TestClient, engine: Engine) -> None:
    _seed_member(engine, "notify-a", "owner-a@notify.co.uk")
    _seed_member(engine, "notify-b", "owner-b@notify.co.uk")

    cross = client.get(
        "/api/v1/t/notify-b/notifications",
        headers={"X-User-Email": "owner-a@notify.co.uk"},
    )
    assert cross.status_code == 404

    own = client.get(
        "/api/v1/t/notify-a/notifications",
        headers={"X-User-Email": "owner-a@notify.co.uk"},
    )
    assert own.status_code == 200
    assert len(own.json()) == 1
