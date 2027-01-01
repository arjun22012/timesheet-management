"""Superadmin invites, Inhouse/Student details, and access denial."""

from __future__ import annotations

from io import BytesIO

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app.models import AuditEvent, Tenant, TenantStatus
from tests.test_staff_invites import _active_company

PLATFORM = {"X-User-Email": "admin@gftconnect.com"}
PASSWORD = "ValidPass-123!"


def _company(
    client: TestClient, engine: Engine, name: str, admin_email: str
) -> tuple[str, str, dict]:
    slug, token = _active_company(client, name, admin_email)
    admin = {"Authorization": f"Bearer {token}"}
    created = client.post(
        f"/api/v1/t/{slug}/roles",
        headers=admin,
        json={
            "code": "CONSULTANT",
            "display_name": "Consultant",
            "permissions": ["timesheets.read", "timesheets.fill", "company.read"],
        },
    )
    assert created.status_code == 201, created.text
    with Session(engine) as db:
        tenant_id = str(db.scalar(select(Tenant.id).where(Tenant.slug == slug)))
    return slug, tenant_id, admin


def _student(client: TestClient, email: str, **extra: object):
    payload = {
        "email": email,
        "display_name": extra.pop("display_name", "Student Person"),
        **extra,
    }
    return client.post("/api/v1/platform/students/invitations", headers=PLATFORM, json=payload)


def _invite(client: TestClient, tenant_id: str, email: str, workforce_type: str, **extra: object):
    return client.post(
        f"/api/v1/platform/tenants/{tenant_id}/invitations",
        headers=PLATFORM,
        json={
            "email": email,
            "display_name": f"{workforce_type.title()} Person",
            "role": "CONSULTANT",
            "workforce_type": workforce_type,
            **extra,
        },
    )


def test_superadmin_invites_each_type_and_sees_it(client: TestClient, engine: Engine) -> None:
    slug, tenant_id, admin = _company(client, engine, "People Co", "admin@people-co.example")

    roles = client.get(f"/api/v1/platform/tenants/{tenant_id}/roles", headers=PLATFORM)
    assert roles.status_code == 200, roles.text
    codes = {row["code"] for row in roles.json()}
    assert {"CONSULTANT", "COMPANY_ADMIN"} <= codes
    assert all(row["is_active"] for row in roles.json())

    for workforce_type in ("INHOUSE", "CLIENT"):
        email = f"{workforce_type.lower()}@people-co.example"
        result = _invite(client, tenant_id, email, workforce_type, password=PASSWORD)
        assert result.status_code == 201, result.text
        assert result.json()["workforce_type"] == workforce_type
        assert result.json()["status"] == "ACTIVE"
        login = client.post("/api/v1/auth/login", json={"email": email, "password": PASSWORD})
        assert login.status_code == 200, login.text
        assert login.json()["workforce_type"] == workforce_type

    blocked_student = _invite(
        client, tenant_id, "student@people-co.example", "STUDENT", password=PASSWORD
    )
    assert blocked_student.status_code == 422, blocked_student.text

    student = client.post(
        "/api/v1/platform/students/invitations",
        headers=PLATFORM,
        json={
            "email": "student@people-co.example",
            "display_name": "Student Person",
            "password": PASSWORD,
        },
    )
    assert student.status_code == 201, student.text
    assert student.json()["workforce_type"] == "STUDENT"
    login = client.post(
        "/api/v1/auth/login", json={"email": "student@people-co.example", "password": PASSWORD}
    )
    assert login.status_code == 200, login.text
    assert login.json()["workforce_type"] == "STUDENT"
    assert login.json()["tenant_slug"] is None

    link = client.post(
        "/api/v1/platform/students/invitations",
        headers=PLATFORM,
        json={"email": "link@people-co.example", "display_name": "Link Student"},
    )
    assert link.status_code == 201, link.text
    assert link.json()["status"] == "INVITED"
    assert "/invitations/" in link.json()["invite_url"]

    weak = _invite(client, tenant_id, "weak@people-co.example", "INHOUSE", password="password")
    assert weak.status_code == 422

    credentials = client.get("/api/v1/platform/credentials", headers=PLATFORM).json()
    types = {row["email"]: row["workforce_type"] for row in credentials}
    assert types["inhouse@people-co.example"] == "INHOUSE"
    assert types["client@people-co.example"] == "CLIENT"

    directory = client.get(f"/api/v1/t/{slug}/staff", headers=admin).json()
    assert {row["workforce_type"] for row in directory} == {"INHOUSE", "CLIENT"}
    people = client.get("/api/v1/platform/inhouse-students", headers=PLATFORM).json()
    created = next(row for row in people if row["email"] == "student@people-co.example")
    assert created["tenant_slug"] is None
    assert created["tenant_name"] is None


def test_superadmin_invite_needs_active_company(client: TestClient, engine: Engine) -> None:
    slug, tenant_id, _admin = _company(client, engine, "Paused Co", "admin@paused-co.example")
    with Session(engine) as db:
        tenant = db.scalar(select(Tenant).where(Tenant.slug == slug))
        tenant.status = next(item for item in TenantStatus if item != TenantStatus.ACTIVE)
        db.commit()
    blocked = _invite(client, tenant_id, "nobody@paused-co.example", "INHOUSE")
    assert blocked.status_code == 409


def test_superadmin_opens_and_edits_person_details(client: TestClient, engine: Engine) -> None:
    slug, tenant_id, _admin = _company(client, engine, "Detail Co", "admin@detail-co.example")
    member = _invite(
        client, tenant_id, "ina@detail-co.example", "INHOUSE", password=PASSWORD
    ).json()["membership_id"]
    base = f"/api/v1/platform/inhouse-students/{member}"

    person = client.get(base, headers=PLATFORM)
    assert person.status_code == 200, person.text
    assert person.json()["tenant_name"]
    assert person.json()["timesheets"] == []

    profile = client.get(f"{base}/profile", headers=PLATFORM)
    assert profile.status_code == 200, profile.text
    assert profile.json()["can_edit"] is True

    saved = client.patch(
        f"{base}/profile",
        headers=PLATFORM,
        json={
            "preferred_name": "Ina Updated",
            "legal_first_name": profile.json()["legal_first_name"],
            "legal_last_name": profile.json()["legal_last_name"],
            "phone": "555-0100",
            "country": "us",
        },
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["preferred_name"] == "Ina Updated"
    assert saved.json()["country"] == "US"
    own = client.get(
        f"/api/v1/t/{slug}/me/profile", headers={"X-User-Email": "ina@detail-co.example"}
    )
    assert own.json()["phone"] == "555-0100"
    with Session(engine) as db:
        actions = set(db.scalars(select(AuditEvent.action)).all())
    assert "platform.person.profile.update" in actions

    content = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"
    uploaded = client.post(
        f"{base}/vault-documents",
        headers=PLATFORM,
        data={"document_type": "Resume"},
        files={"file": ("resume.pdf", BytesIO(content), "application/pdf")},
    )
    assert uploaded.status_code == 201, uploaded.text
    documents = client.get(f"{base}/vault-documents", headers=PLATFORM).json()
    assert [row["document_type"] for row in documents] == ["Resume"]
    download = client.get(
        f"{base}/vault-documents/{documents[0]['id']}/download", headers=PLATFORM
    )
    assert download.status_code == 200
    assert download.content == content

    other = _student(client, "stu@detail-co.example", password=PASSWORD).json()["membership_id"]
    crossed = client.get(
        f"/api/v1/platform/inhouse-students/{other}/vault-documents/{documents[0]['id']}/download",
        headers=PLATFORM,
    )
    assert crossed.status_code == 404


def test_client_details_and_tenant_routes_stay_closed(client: TestClient, engine: Engine) -> None:
    slug, tenant_id, _admin = _company(client, engine, "Closed Co", "admin@closed-co.example")
    member = _invite(
        client, tenant_id, "cli@closed-co.example", "CLIENT", password=PASSWORD
    ).json()["membership_id"]
    for suffix in ("", "/profile", "/vault-documents"):
        response = client.get(
            f"/api/v1/platform/inhouse-students/{member}{suffix}", headers=PLATFORM
        )
        assert response.status_code == 404, suffix
    assert client.get(f"/api/v1/t/{slug}/staff", headers=PLATFORM).status_code == 404


@pytest.mark.parametrize("who", ["admin", "person"])
def test_non_superadmin_is_denied(client: TestClient, engine: Engine, who: str) -> None:
    _slug, tenant_id, admin = _company(client, engine, "Deny Co", "admin@deny-co.example")
    member = _invite(
        client, tenant_id, "ina@deny-co.example", "INHOUSE", password=PASSWORD
    ).json()["membership_id"]
    headers = admin if who == "admin" else {"X-User-Email": "ina@deny-co.example"}
    person = f"/api/v1/platform/inhouse-students/{member}"
    tenant = f"/api/v1/platform/tenants/{tenant_id}"
    invite = {
        "email": "x@deny-co.example",
        "display_name": "X Person",
        "role": "CONSULTANT",
        "workforce_type": "INHOUSE",
    }
    responses = [
        client.get(f"{tenant}/roles", headers=headers),
        client.post(f"{tenant}/invitations", headers=headers, json=invite),
        client.get(person, headers=headers),
        client.get(f"{person}/profile", headers=headers),
        client.patch(f"{person}/profile", headers=headers, json={"phone": "1"}),
        client.get(f"{person}/vault-documents", headers=headers),
        client.post(
            f"{person}/vault-documents",
            headers=headers,
            data={"document_type": "Resume"},
            files={"file": ("a.pdf", BytesIO(b"%PDF-1.4\n%%EOF\n"), "application/pdf")},
        ),
        client.get(f"{person}/vault-documents/{member}/download", headers=headers),
    ]
    assert [row.status_code for row in responses] == [403] * len(responses)
