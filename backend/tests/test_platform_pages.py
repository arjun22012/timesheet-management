"""Data behind the superadmin's Home, Credentials and Company applications pages."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app.models import AuditEvent, Invitation
from tests.test_lifecycle import admin_headers, application_payload
from tests.test_platform_people import PASSWORD, PLATFORM, _company, _invite

ACTIVITY = "/api/v1/platform/activity"
APPLICATIONS = "/api/v1/platform/company-applications"
CREDENTIALS = "/api/v1/platform/credentials"


def test_activity_names_people_and_companies_newest_first(
    client: TestClient, engine: Engine
) -> None:
    _slug, tenant_id, _admin = _company(client, engine, "Active Co", "admin@active-co.example")
    member = _invite(client, tenant_id, "ina@active-co.example", "INHOUSE", password=PASSWORD)
    assert member.status_code == 201, member.text

    rows = client.get(ACTIVITY, headers=PLATFORM)
    assert rows.status_code == 200, rows.text
    newest = rows.json()[0]
    assert newest["action"] == "staff.create"
    assert newest["subject"] == "Inhouse Person"
    assert newest["company"] == "Active Co"
    assert newest["actor"] == "GFT Connect Super Admin"
    assert newest["created_at"].endswith(("Z", "+00:00"))
    moments = [row["created_at"] for row in rows.json()]
    assert moments == sorted(moments, reverse=True)
    approved = next(row for row in rows.json() if row["action"] == "company_application.approve")
    assert approved["subject"] == "Active Co"

    assert len(client.get(f"{ACTIVITY}?limit=2", headers=PLATFORM).json()) == 2
    assert client.get(f"{ACTIVITY}?limit=500", headers=PLATFORM).status_code == 422


def test_activity_hides_private_events_and_reasons(client: TestClient, engine: Engine) -> None:
    _slug, tenant_id, _admin = _company(client, engine, "Quiet Co", "admin@quiet-co.example")
    member = _invite(
        client, tenant_id, "ina@quiet-co.example", "INHOUSE", password=PASSWORD
    ).json()["membership_id"]
    with Session(engine) as db:
        known = db.scalar(select(AuditEvent).where(AuditEvent.resource_id == member))
        for action in ("worker.private.read", "document.worker.attach"):
            db.add(
                AuditEvent(
                    tenant_id=known.tenant_id,
                    actor_id=known.actor_id,
                    action=action,
                    resource_type="worker",
                    resource_id="not-a-uuid",
                    reason="private",
                )
            )
        db.commit()
    rows = client.get(f"{ACTIVITY}?limit=50", headers=PLATFORM).json()
    assert {"worker.private.read", "document.worker.attach"}.isdisjoint(
        row["action"] for row in rows
    )
    assert all("reason" not in row for row in rows)


def test_activity_keeps_events_of_deleted_sign_ins(client: TestClient, engine: Engine) -> None:
    _slug, tenant_id, _admin = _company(client, engine, "Left Co", "admin@left-co.example")
    member = _invite(
        client, tenant_id, "gone@left-co.example", "STUDENT", password=PASSWORD
    ).json()["membership_id"]
    assert client.delete(f"{CREDENTIALS}/{member}", headers=PLATFORM).status_code == 200
    newest = client.get(ACTIVITY, headers=PLATFORM).json()[0]
    assert newest["action"] == "platform.credential.delete"
    assert newest["subject"] is None
    assert newest["company"] == "Left Co"


def test_credentials_show_when_an_invitation_link_ends(client: TestClient, engine: Engine) -> None:
    _slug, tenant_id, _admin = _company(client, engine, "Link Co", "admin@link-co.example")
    member = _invite(client, tenant_id, "wait@link-co.example", "STUDENT").json()["membership_id"]

    def expiry(email: str) -> str | None:
        rows = client.get(CREDENTIALS, headers=PLATFORM).json()
        return next(row for row in rows if row["email"] == email)["invitation_expires_at"]

    now = datetime.now(UTC)
    assert datetime.fromisoformat(expiry("wait@link-co.example")) > now
    assert expiry("admin@link-co.example") is None

    with Session(engine) as db:
        invitation = db.scalar(select(Invitation).where(Invitation.email == "wait@link-co.example"))
        invitation.expires_at = now - timedelta(days=1)
        db.commit()
    assert datetime.fromisoformat(expiry("wait@link-co.example")) < now

    assert client.post(f"{CREDENTIALS}/{member}/resend", headers=PLATFORM).status_code == 200
    assert datetime.fromisoformat(expiry("wait@link-co.example")) > now


def test_full_application_is_for_the_superadmin_only(client: TestClient) -> None:
    payload = application_payload("Detail Co", "owner@detail-app.example")
    public = client.post("/api/v1/company-applications", json=payload)
    assert public.status_code == 201
    private_fields = {"registration_number", "address_line1", "postal_code", "terms_accepted_at"}
    assert private_fields.isdisjoint(public.json())

    row = client.get(APPLICATIONS, headers=PLATFORM).json()[0]
    assert row["registration_number"] == payload["registration_number"]
    assert row["address_line1"] == "1 Example Street"
    assert row["operating_countries"] == ["GB"]
    assert row["reviewed_at"] is None

    client.post(
        f"{APPLICATIONS}/{row['id']}/reject",
        json={"reason": "Duplicate company"},
        headers=admin_headers("reject-detail-app"),
    )
    reviewed = client.get(APPLICATIONS, headers=PLATFORM).json()[0]
    assert reviewed["decision_reason"] == "Duplicate company"
    assert reviewed["reviewed_at"] is not None


@pytest.mark.parametrize("path", [ACTIVITY, APPLICATIONS, CREDENTIALS])
def test_only_the_superadmin_reads_platform_data(
    client: TestClient, engine: Engine, path: str
) -> None:
    _slug, tenant_id, admin = _company(client, engine, "Denied Co", "admin@denied-co.example")
    _invite(client, tenant_id, "stu@denied-co.example", "STUDENT", password=PASSWORD)
    login = client.post(
        "/api/v1/auth/login", json={"email": "stu@denied-co.example", "password": PASSWORD}
    ).json()
    assert client.get(path).status_code == 401
    assert client.get(path, headers=admin).status_code == 403
    student = {"Authorization": f"Bearer {login['access_token']}"}
    assert client.get(path, headers=student).status_code == 403
