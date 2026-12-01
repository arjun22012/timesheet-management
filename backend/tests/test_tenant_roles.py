"""Configurable tenant roles + US EIN validation."""

from pathlib import Path

from fastapi.testclient import TestClient

from tests.test_lifecycle import admin_headers, application_payload


def _active_company(client: TestClient, name: str, email: str) -> tuple[str, str]:
    application = client.post(
        "/api/v1/company-applications",
        json=application_payload(name, email),
    ).json()
    tenant = client.post(
        f"/api/v1/platform/company-applications/{application['id']}/approve",
        json={"reason": "Verified"},
        headers=admin_headers(f"approve-{email}"),
    ).json()
    activated = client.post(
        f"/api/v1/platform/tenants/{tenant['id']}/activate",
        headers=admin_headers(f"activate-{email}"),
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
        json={"email": email, "password": "CompanyAdmin-Pass-2026!"},
    )
    assert login.status_code == 200
    return tenant["slug"], login.json()["access_token"]


def test_us_ein_and_state_required(client: TestClient) -> None:
    payload = application_payload("US Co", "us.owner@example.com")
    payload.update(
        {
            "jurisdiction": "US",
            "country": "US",
            "region": "NY",
            "timezone": "America/New_York",
            "locale": "en-US",
            "currency": "USD",
            "operating_countries": ["US"],
            "postal_code": "10001",
            "city": "New York",
            "registration_number": "12-3456789",
        }
    )
    ok = client.post("/api/v1/company-applications", json=payload)
    assert ok.status_code == 201

    bad = application_payload("Bad EIN Co", "bad.ein@example.com")
    bad.update(
        {
            "jurisdiction": "US",
            "country": "US",
            "region": "CA",
            "registration_number": "NOT-AN-EIN",
            "timezone": "America/New_York",
            "locale": "en-US",
            "currency": "USD",
            "operating_countries": ["US"],
        }
    )
    rejected = client.post("/api/v1/company-applications", json=bad)
    assert rejected.status_code == 422


def test_company_admin_creates_and_assigns_custom_role(client: TestClient) -> None:
    slug, token = _active_company(client, "Role Co", "role.admin@example.com")
    headers = {"Authorization": f"Bearer {token}"}

    listed = client.get(f"/api/v1/t/{slug}/roles", headers=headers)
    assert listed.status_code == 200
    codes = {row["code"] for row in listed.json()}
    assert "COMPANY_ADMIN" in codes
    assert "OPERATIONS_MANAGER" in codes

    created = client.post(
        f"/api/v1/t/{slug}/roles",
        headers=headers,
        json={
            "code": "SITE_LEAD",
            "display_name": "Site Lead",
            "description": "Coordinates a site",
            "base_role": "OPERATIONS_MANAGER",
        },
    )
    assert created.status_code == 201
    assert created.json()["code"] == "SITE_LEAD"
    assert created.json()["base_role"] == "OPERATIONS_MANAGER"

    invited = client.post(
        f"/api/v1/t/{slug}/staff/invitations",
        headers=headers,
        json={
            "email": "site.lead@example.com",
            "display_name": "Site Lead",
            "role": "SITE_LEAD",
        },
    )
    assert invited.status_code == 201
    body = invited.json()
    assert body["role"] == "OPERATIONS_MANAGER"
    assert body["role_code"] == "SITE_LEAD"
    assert body["role_label"] == "Site Lead"
