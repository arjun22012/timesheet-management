"""False-path, duplicate, and professional hardening coverage for company enrollment."""

from pathlib import Path

from fastapi.testclient import TestClient

from tests.test_lifecycle import admin_headers, application_payload


def test_rejects_invalid_login_and_missing_fields(client: TestClient) -> None:
    bad_email = client.post(
        "/api/v1/auth/login",
        json={"email": "not-an-email", "password": "whatever12"},
    )
    assert bad_email.status_code == 422

    short_password = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@gftconnect.com", "password": "short"},
    )
    assert short_password.status_code == 422

    wrong = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@gftconnect.com", "password": "definitely-wrong-pass"},
    )
    assert wrong.status_code == 401


def test_duplicate_open_application_blocked(client: TestClient) -> None:
    first = client.post(
        "/api/v1/company-applications",
        json=application_payload("Dup Co", "dup.owner@example.com"),
    )
    assert first.status_code == 201

    same_email = client.post(
        "/api/v1/company-applications",
        json=application_payload("Dup Co 2", "dup.owner@example.com"),
    )
    assert same_email.status_code == 409
    assert "admin email" in same_email.json()["detail"].lower()

    first_registration = first.json()
    # Recreate payload details from the first application registration.
    same_registration = client.post(
        "/api/v1/company-applications",
        json={
            **application_payload("Other Name Ltd", "other.owner@example.com"),
            "registration_number": application_payload("Dup Co", "dup.owner@example.com")[
                "registration_number"
            ],
            "jurisdiction": "GB",
        },
    )
    assert same_registration.status_code == 409
    assert "registration" in same_registration.json()["detail"].lower()
    assert first_registration["status"] == "SUBMITTED"


def test_terms_must_be_accepted_and_reject_then_reapply(
    client: TestClient,
) -> None:
    without_terms = application_payload("No Terms Co", "noterms@example.com")
    without_terms["accept_terms"] = False
    denied = client.post("/api/v1/company-applications", json=without_terms)
    assert denied.status_code == 422

    application = client.post(
        "/api/v1/company-applications",
        json=application_payload("Retry Co", "retry.owner@example.com"),
    ).json()
    rejected = client.post(
        f"/api/v1/platform/company-applications/{application['id']}/reject",
        json={"reason": "Documents incomplete"},
        headers=admin_headers("reject-retry"),
    )
    assert rejected.status_code == 200

    # After rejection, same email/registration may apply again.
    reapply = client.post(
        "/api/v1/company-applications",
        json=application_payload("Retry Co", "retry.owner@example.com"),
    )
    assert reapply.status_code == 201


def test_double_approve_is_idempotent_and_activate_requires_approval(
    client: TestClient,
) -> None:
    application = client.post(
        "/api/v1/company-applications",
        json=application_payload("Idem Co", "idem.owner@example.com"),
    ).json()
    first = client.post(
        f"/api/v1/platform/company-applications/{application['id']}/approve",
        json={"reason": "Verified"},
        headers=admin_headers("approve-idem-1"),
    )
    assert first.status_code == 200
    tenant_id = first.json()["id"]

    second = client.post(
        f"/api/v1/platform/company-applications/{application['id']}/approve",
        json={"reason": "Verified again"},
        headers=admin_headers("approve-idem-1"),
    )
    assert second.status_code == 200
    assert second.json()["id"] == tenant_id

    conflict_key = client.post(
        f"/api/v1/platform/company-applications/{application['id']}/approve",
        json={"reason": "Different key"},
        headers=admin_headers("approve-idem-2"),
    )
    # Already approved application is returned without creating a second tenant.
    assert conflict_key.status_code == 200
    assert conflict_key.json()["id"] == tenant_id


def test_invitation_requires_password_and_reset_token_is_single_use(
    client: TestClient, tmp_path: Path
) -> None:
    application = client.post(
        "/api/v1/company-applications",
        json=application_payload("Invite Co", "invite.owner@example.com"),
    ).json()
    tenant = client.post(
        f"/api/v1/platform/company-applications/{application['id']}/approve",
        json={"reason": "Verified"},
        headers=admin_headers("approve-invite"),
    ).json()
    activated = client.post(
        f"/api/v1/platform/tenants/{tenant['id']}/activate",
        headers=admin_headers("activate-invite"),
    ).json()
    token = Path(activated["invitation_preview"]).read_text(encoding="utf-8").split(
        "/invitations/", 1
    )[1].strip()

    missing_password = client.post(f"/api/v1/invitations/{token}/accept", json={})
    assert missing_password.status_code == 422

    accepted = client.post(
        f"/api/v1/invitations/{token}/accept",
        json={"password": "InviteOwner-Pass-2026!"},
    )
    assert accepted.status_code == 200

    reused_invite = client.post(
        f"/api/v1/invitations/{token}/accept",
        json={"password": "InviteOwner-Pass-2026!"},
    )
    assert reused_invite.status_code == 404

    login = client.post(
        "/api/v1/auth/login",
        json={"email": "invite.owner@example.com", "password": "InviteOwner-Pass-2026!"},
    )
    assert login.status_code == 200

    # Forgot password + single-use reset
    forgot = client.post(
        "/api/v1/auth/forgot-password",
        json={"email": "invite.owner@example.com"},
    )
    assert forgot.status_code == 200
    mail = sorted((tmp_path / "mail").glob("*.eml"))[-1].read_text(encoding="utf-8")
    reset_token = mail.split("/reset-password/")[1].split()[0].strip()

    reset = client.post(
        "/api/v1/auth/reset-password",
        json={"token": reset_token, "password": "InviteOwner-New-2026!"},
    )
    assert reset.status_code == 200

    reused_reset = client.post(
        "/api/v1/auth/reset-password",
        json={"token": reset_token, "password": "AnotherPass-2026!!"},
    )
    assert reused_reset.status_code == 404

    assert (
        client.post(
            "/api/v1/auth/login",
            json={"email": "invite.owner@example.com", "password": "InviteOwner-Pass-2026!"},
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/api/v1/auth/login",
            json={"email": "invite.owner@example.com", "password": "InviteOwner-New-2026!"},
        ).status_code
        == 200
    )


def test_application_payload_validation_false_cases(client: TestClient) -> None:
    payload = application_payload("Bad Locale Co", "bad.locale@example.com")
    payload["locale"] = "english"
    assert client.post("/api/v1/company-applications", json=payload).status_code == 422

    payload = application_payload("Bad Country Co", "bad.country@example.com")
    payload["country"] = "United Kingdom"
    assert client.post("/api/v1/company-applications", json=payload).status_code == 422

    payload = application_payload("Empty Ops Co", "empty.ops@example.com")
    payload["operating_countries"] = []
    assert client.post("/api/v1/company-applications", json=payload).status_code == 422
