"""Existing password rules apply to reset, set, invite, and staff edit."""

from pathlib import Path

from fastapi.testclient import TestClient

from tests.test_lifecycle import admin_headers, application_payload

WEAK = "Pass12!!"
STRONG = "PolicyPass-2026!"


def _detail_text(response) -> str:
    detail = response.json().get("detail")
    if isinstance(detail, str):
        return detail
    if isinstance(detail, list):
        return " ".join(str(item.get("msg", item)) for item in detail)
    return str(detail)


def test_reset_password_rejects_a_password_that_misses_the_policy(
    client: TestClient, tmp_path: Path
) -> None:
    requested = client.post(
        "/api/v1/auth/forgot-password",
        json={"email": "admin@gftconnect.com"},
    )
    assert requested.status_code == 200
    mail = sorted((tmp_path / "mail").glob("*.eml"))[-1].read_text(encoding="utf-8")
    raw = mail.split("/reset-password/")[1].split()[0].strip()

    weak = client.post(
        "/api/v1/auth/reset-password",
        json={"token": raw, "password": WEAK},
    )
    assert weak.status_code == 422
    assert "three numbers" in _detail_text(weak).lower()

    strong = client.post(
        "/api/v1/auth/reset-password",
        json={"token": raw, "password": STRONG},
    )
    assert strong.status_code == 200


def test_set_password_rejects_a_password_that_misses_the_policy(client: TestClient) -> None:
    login = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@gftconnect.com", "password": "ChangeMe-GFT-Admin-2026!"},
    )
    assert login.status_code == 200
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

    weak = client.post(
        "/api/v1/auth/set-password",
        headers=headers,
        json={"password": WEAK},
    )
    assert weak.status_code == 422
    assert "three numbers" in _detail_text(weak).lower()


def test_invitation_accept_rejects_a_password_that_misses_the_policy(
    client: TestClient, tmp_path: Path
) -> None:
    application = client.post(
        "/api/v1/company-applications",
        json=application_payload("Policy Invite Co", "policy.owner@example.com"),
    ).json()
    tenant = client.post(
        f"/api/v1/platform/company-applications/{application['id']}/approve",
        json={"reason": "Verified"},
        headers=admin_headers("approve-policy-owner"),
    ).json()
    activated = client.post(
        f"/api/v1/platform/tenants/{tenant['id']}/activate",
        headers=admin_headers("activate-policy-owner"),
    ).json()
    token = (
        Path(activated["invitation_preview"])
        .read_text(encoding="utf-8")
        .split("/invitations/", 1)[1]
        .strip()
    )
    weak = client.post(
        f"/api/v1/invitations/{token}/accept",
        json={"password": WEAK},
    )
    assert weak.status_code == 422
    assert "three numbers" in _detail_text(weak).lower()


def test_staff_password_edit_rejects_a_password_that_misses_the_policy(
    client: TestClient, tmp_path: Path
) -> None:
    application = client.post(
        "/api/v1/company-applications",
        json=application_payload("Policy Staff Co", "policy.admin@example.com"),
    ).json()
    tenant = client.post(
        f"/api/v1/platform/company-applications/{application['id']}/approve",
        json={"reason": "Verified"},
        headers=admin_headers("approve-policy-admin"),
    ).json()
    activated = client.post(
        f"/api/v1/platform/tenants/{tenant['id']}/activate",
        headers=admin_headers("activate-policy-admin"),
    ).json()
    token = (
        Path(activated["invitation_preview"])
        .read_text(encoding="utf-8")
        .split("/invitations/", 1)[1]
        .strip()
    )
    accepted = client.post(
        f"/api/v1/invitations/{token}/accept",
        json={"password": "CompanyAdmin-Pass-2026!"},
    )
    assert accepted.status_code == 200
    login = client.post(
        "/api/v1/auth/login",
        json={"email": "policy.admin@example.com", "password": "CompanyAdmin-Pass-2026!"},
    )
    assert login.status_code == 200
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
    staff = client.get(f"/api/v1/t/{tenant['slug']}/staff", headers=headers)
    assert staff.status_code == 200
    membership_id = staff.json()[0]["membership_id"]

    weak = client.patch(
        f"/api/v1/t/{tenant['slug']}/staff/{membership_id}",
        headers=headers,
        json={"password": WEAK},
    )
    assert weak.status_code == 422
    assert "three numbers" in _detail_text(weak).lower()
