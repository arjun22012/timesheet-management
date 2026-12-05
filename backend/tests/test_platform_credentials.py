"""Platform super-admin credential directory CRUD."""

from pathlib import Path

from fastapi.testclient import TestClient

from tests.test_lifecycle import admin_headers, application_payload
from tests.test_staff_invites import _active_company


def test_platform_admin_lists_creates_and_updates_credentials(
    client: TestClient, tmp_path: Path
) -> None:
    slug, _ = _active_company(client, "Cred Co", "cred.owner@example.com")
    headers = admin_headers("platform-cred-list")

    tenants = client.get("/api/v1/platform/tenants", headers=headers)
    assert tenants.status_code == 200
    assert any(row["slug"] == slug for row in tenants.json())

    listed = client.get("/api/v1/platform/credentials", headers=headers)
    assert listed.status_code == 200
    before = {row["email"] for row in listed.json()}
    assert "cred.owner@example.com" in before

    created = client.post(
        "/api/v1/platform/credentials",
        headers=headers,
        json={
            "tenant_slug": slug,
            "email": "ops.cred@example.com",
            "display_name": "Ops Credential",
            "role": "OPERATIONS_MANAGER",
            "password": "OpsCred-Pass-2026!!",
            "send_invite": False,
        },
    )
    assert created.status_code == 201
    body = created.json()
    assert body["email"] == "ops.cred@example.com"
    assert body["role"] == "OPERATIONS_MANAGER"
    assert body["status"] == "ACTIVE"
    membership_id = body["membership_id"]

    after = client.get("/api/v1/platform/credentials", headers=headers)
    assert after.status_code == 200
    emails = {row["email"] for row in after.json()}
    assert "ops.cred@example.com" in emails

    patched = client.patch(
        f"/api/v1/platform/credentials/{membership_id}",
        headers=headers,
        json={
            "display_name": "Ops Credential Updated",
            "email": "ops.cred.updated@example.com",
            "role": "COMPANY_ADMIN",
            "password": "OpsCred-Updated-2026!!",
        },
    )
    assert patched.status_code == 200
    assert patched.json()["email"] == "ops.cred.updated@example.com"
    assert patched.json()["role"] == "COMPANY_ADMIN"
    assert patched.json()["status"] == "ACTIVE"

    blocked = client.patch(
        f"/api/v1/platform/credentials/{membership_id}",
        headers=headers,
        json={"status": "DISABLED"},
    )
    assert blocked.status_code == 200
    assert blocked.json()["status"] == "DISABLED"

    activated = client.patch(
        f"/api/v1/platform/credentials/{membership_id}",
        headers=headers,
        json={"status": "ACTIVE"},
    )
    assert activated.status_code == 200
    assert activated.json()["status"] == "ACTIVE"

    refreshed = client.get("/api/v1/platform/credentials", headers=headers)
    row = next(item for item in refreshed.json() if item["membership_id"] == membership_id)
    assert row["display_name"] == "Ops Credential Updated"
    assert row["email"] == "ops.cred.updated@example.com"
    assert row["role"] == "COMPANY_ADMIN"
    assert row["status"] == "ACTIVE"
    assert row["has_password"] is True

    deleted = client.delete(
        f"/api/v1/platform/credentials/{membership_id}",
        headers=headers,
    )
    assert deleted.status_code == 200
    assert deleted.json()["email"] == "ops.cred.updated@example.com"
    after_delete = client.get("/api/v1/platform/credentials", headers=headers)
    assert membership_id not in {
        item["membership_id"] for item in after_delete.json()
    }


def test_platform_admin_email_change_rejects_duplicates(client: TestClient) -> None:
    slug, _ = _active_company(client, "Mail Co", "mail.owner@example.com")
    headers = admin_headers("platform-cred-email")

    first = client.post(
        "/api/v1/platform/credentials",
        headers=headers,
        json={
            "tenant_slug": slug,
            "email": "first.mail@example.com",
            "display_name": "First Mail",
            "role": "COMPANY_ADMIN",
            "password": "MailCred-Pass-2026!!",
            "send_invite": False,
        },
    )
    assert first.status_code == 201
    second = client.post(
        "/api/v1/platform/credentials",
        headers=headers,
        json={
            "tenant_slug": slug,
            "email": "second.mail@example.com",
            "display_name": "Second Mail",
            "role": "OPERATIONS_MANAGER",
            "password": "MailCred-Pass-2026!!",
            "send_invite": False,
        },
    )
    assert second.status_code == 201
    conflict = client.patch(
        f"/api/v1/platform/credentials/{second.json()['membership_id']}",
        headers=headers,
        json={"email": "first.mail@example.com"},
    )
    assert conflict.status_code == 409


def test_non_platform_admin_cannot_access_credentials(client: TestClient) -> None:
    _, token = _active_company(client, "Denied Co", "denied.owner@example.com")
    headers = {"Authorization": f"Bearer {token}"}
    listed = client.get("/api/v1/platform/credentials", headers=headers)
    assert listed.status_code == 403
    created = client.post(
        "/api/v1/platform/credentials",
        headers=headers,
        json={
            "tenant_slug": "denied-co",
            "email": "x@example.com",
            "display_name": "Nope",
            "role": "WORKER",
        },
    )
    assert created.status_code == 403
