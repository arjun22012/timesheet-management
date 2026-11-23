from pathlib import Path

from fastapi.testclient import TestClient


def application_payload(name: str, email: str) -> dict[str, object]:
    # Unique registration per application so duplicate-hardening tests stay precise.
    unique = "".join(ch for ch in email.upper() if ch.isalnum())[-10:].rjust(10, "0")
    return {
        "legal_name": name,
        "trading_name": name,
        "registration_number": unique,
        "jurisdiction": "GB",
        "admin_name": f"{name} Owner",
        "admin_email": email,
        "address_line1": "1 Example Street",
        "city": "London",
        "postal_code": "SW1A 1AA",
        "country": "GB",
        "timezone": "Europe/London",
        "locale": "en-GB",
        "currency": "GBP",
        "operating_countries": ["GB"],
        "terms_version": "2026-01",
        "accept_terms": True,
    }


def admin_headers(key: str = "test-key-123") -> dict[str, str]:
    return {"X-User-Email": "admin@platform.local", "Idempotency-Key": key}


def test_company_application_activation_and_tenant_isolation(
    client: TestClient, tmp_path: Path
) -> None:
    first = client.post(
        "/api/v1/company-applications",
        json=application_payload("Acme Test", "owner@acme.co.uk"),
    )
    assert first.status_code == 201
    application_id = first.json()["id"]

    approved = client.post(
        f"/api/v1/platform/company-applications/{application_id}/approve",
        json={"reason": "Verified registration"},
        headers=admin_headers("approve-acme"),
    )
    assert approved.status_code == 200
    tenant = approved.json()
    assert tenant["status"] == "APPROVED"

    activated = client.post(
        f"/api/v1/platform/tenants/{tenant['id']}/activate",
        headers=admin_headers("activate-acme"),
    )
    assert activated.status_code == 200
    assert activated.json()["tenant"]["status"] == "ACTIVE"
    preview_path = Path(activated.json()["invitation_preview"])
    assert preview_path.is_file()
    token = preview_path.read_text(encoding="utf-8").split("/invitations/", 1)[1].strip()

    accepted = client.post(
        f"/api/v1/invitations/{token}/accept",
        json={"password": "AcmeOwner-Pass-2026!"},
    )
    assert accepted.status_code == 200
    assert accepted.json()["status"] == "ACTIVE"

    own_context = client.get(
        f"/api/v1/t/{tenant['slug']}/context",
        headers={"X-User-Email": "owner@acme.co.uk"},
    )
    assert own_context.status_code == 200
    assert own_context.json()["tenant"]["id"] == tenant["id"]

    second = client.post(
        "/api/v1/company-applications",
        json=application_payload("Northstar Test", "owner@northstar.co.uk"),
    )
    second_approved = client.post(
        f"/api/v1/platform/company-applications/{second.json()['id']}/approve",
        json={"reason": "Verified registration"},
        headers=admin_headers("approve-northstar"),
    ).json()
    client.post(
        f"/api/v1/platform/tenants/{second_approved['id']}/activate",
        headers=admin_headers("activate-northstar"),
    )

    cross_tenant = client.get(
        f"/api/v1/t/{second_approved['slug']}/context",
        headers={"X-User-Email": "owner@acme.co.uk"},
    )
    assert cross_tenant.status_code == 404


def test_rejection_requires_platform_admin_and_reason(client: TestClient) -> None:
    application = client.post(
        "/api/v1/company-applications",
        json=application_payload("Rejected Test", "owner@rejected.co.uk"),
    ).json()
    unauthorized = client.post(
        f"/api/v1/platform/company-applications/{application['id']}/reject",
        json={"reason": "Invalid registration"},
        headers={"X-User-Email": "missing@example.test", "Idempotency-Key": "test-key-123"},
    )
    assert unauthorized.status_code == 401

    rejected = client.post(
        f"/api/v1/platform/company-applications/{application['id']}/reject",
        json={"reason": "Registration could not be verified"},
        headers=admin_headers("reject-company"),
    )
    assert rejected.status_code == 200
    assert rejected.json()["status"] == "REJECTED"
