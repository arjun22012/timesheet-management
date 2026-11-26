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
            "role": "FINANCE_MANAGER",
            "password": "OpsCred-Updated-2026!!",
        },
    )
    assert patched.status_code == 200
    assert patched.json()["role"] == "FINANCE_MANAGER"
    assert patched.json()["status"] == "ACTIVE"

    refreshed = client.get("/api/v1/platform/credentials", headers=headers)
    row = next(item for item in refreshed.json() if item["membership_id"] == membership_id)
    assert row["display_name"] == "Ops Credential Updated"
    assert row["role"] == "FINANCE_MANAGER"
    assert row["status"] == "ACTIVE"
    assert row["has_password"] is True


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
