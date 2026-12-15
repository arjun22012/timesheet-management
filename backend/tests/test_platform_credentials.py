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


def test_email_update_allows_case_only_and_reclaims_orphan(
    client: TestClient,
) -> None:
    """Same-address case fold is not a collision; orphaned logins free the email."""
    slug, _ = _active_company(client, "Case Mail Co", "case.mail.owner@example.com")
    headers = admin_headers("platform-cred-email-case")

    created = client.post(
        "/api/v1/platform/credentials",
        headers=headers,
        json={
            "tenant_slug": slug,
            "email": "holder.mail@example.com",
            "display_name": "Holder",
            "role": "OPERATIONS_MANAGER",
            "password": "Holder-Mail-Pass-2026!!",
            "send_invite": False,
        },
    )
    assert created.status_code == 201
    holder_id = created.json()["membership_id"]

    # Create a second admin so the holder can be deleted without GAP-04.
    spare = client.post(
        "/api/v1/platform/credentials",
        headers=headers,
        json={
            "tenant_slug": slug,
            "email": "spare.mail@example.com",
            "display_name": "Spare",
            "role": "COMPANY_ADMIN",
            "password": "Spare-Mail-Pass-2026!!",
            "send_invite": False,
        },
    )
    assert spare.status_code == 201
    target_id = spare.json()["membership_id"]

    deleted = client.delete(
        f"/api/v1/platform/credentials/{holder_id}",
        headers=headers,
    )
    assert deleted.status_code == 200

    # Orphan previously blocked this; reclaim should succeed.
    reclaimed = client.patch(
        f"/api/v1/platform/credentials/{target_id}",
        headers=headers,
        json={"email": "holder.mail@example.com"},
    )
    assert reclaimed.status_code == 200
    assert reclaimed.json()["email"] == "holder.mail@example.com"

    # Case-only rewrite of the same address must not 409.
    same_case = client.patch(
        f"/api/v1/platform/credentials/{target_id}",
        headers=headers,
        json={"email": "Holder.Mail@Example.com"},
    )
    assert same_case.status_code == 200
    assert same_case.json()["email"] == "holder.mail@example.com"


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


def test_blocked_credential_cannot_login_and_invite_reopens_disabled(
    client: TestClient,
) -> None:
    """BUG-02 / BUG-03: DISABLED blocks password login; invite recreate → INVITED."""
    slug, _ = _active_company(client, "Block Co", "block.owner@example.com")
    headers = admin_headers("platform-cred-block-login")
    created = client.post(
        "/api/v1/platform/credentials",
        headers=headers,
        json={
            "tenant_slug": slug,
            "email": "block.ops@example.com",
            "display_name": "Block Ops",
            "role": "OPERATIONS_MANAGER",
            "password": "BlockOps-Pass-2026!!",
            "send_invite": False,
        },
    )
    assert created.status_code == 201
    membership_id = created.json()["membership_id"]

    blocked = client.patch(
        f"/api/v1/platform/credentials/{membership_id}",
        headers=headers,
        json={"status": "DISABLED"},
    )
    assert blocked.status_code == 200

    denied = client.post(
        "/api/v1/auth/login",
        json={"email": "block.ops@example.com", "password": "BlockOps-Pass-2026!!"},
    )
    assert denied.status_code == 403
    assert "blocked" in denied.json()["detail"].lower()

    reopened = client.post(
        "/api/v1/platform/credentials",
        headers=headers,
        json={
            "tenant_slug": slug,
            "email": "block.ops@example.com",
            "display_name": "Block Ops",
            "role": "OPERATIONS_MANAGER",
            "send_invite": True,
        },
    )
    assert reopened.status_code == 201
    assert reopened.json()["status"] == "INVITED"


def test_platform_admin_can_create_company_with_optional_admin(client: TestClient) -> None:
    """R1/R3: super admin creates ACTIVE tenant + EIN; display and admin names required."""
    headers = admin_headers("platform-create-company")

    missing_ein = client.post(
        "/api/v1/platform/tenants",
        headers=headers,
        json={"legal_name": "No Ein Co LLC"},
    )
    assert missing_ein.status_code == 422

    missing_display = client.post(
        "/api/v1/platform/tenants",
        headers=headers,
        json={
            "legal_name": "No Display Co LLC",
            "ein": "66-6666666",
            "admin_display_name": "No Display Admin",
        },
    )
    assert missing_display.status_code == 422

    missing_admin_name = client.post(
        "/api/v1/platform/tenants",
        headers=headers,
        json={
            "legal_name": "No Admin Name Co LLC",
            "display_name": "No Admin Name Co",
            "ein": "77-7777777",
        },
    )
    assert missing_admin_name.status_code == 422

    weak = client.post(
        "/api/v1/platform/tenants",
        headers=headers,
        json={
            "legal_name": "Weak Pass Co LLC",
            "display_name": "Weak Pass Co",
            "ein": "11-1111111",
            "admin_email": "weak.admin@example.com",
            "admin_display_name": "Weak Admin",
            "admin_password": "Pass12!!",
            "send_invite": False,
        },
    )
    assert weak.status_code == 422

    bare = client.post(
        "/api/v1/platform/tenants",
        headers=headers,
        json={
            "legal_name": "Bare Manual Co LLC",
            "display_name": "Bare Manual Co",
            "ein": "12-3456789",
            "slug": "bare-manual-co",
            "admin_display_name": "Bare Admin",
        },
    )
    assert bare.status_code == 201
    bare_body = bare.json()
    assert bare_body["tenant"]["slug"] == "bare-manual-co"
    assert bare_body["tenant"]["ein"] == "12-3456789"
    assert bare_body["tenant"]["status"] == "ACTIVE"
    assert bare_body["credential"] is None

    derived = client.post(
        "/api/v1/platform/tenants",
        headers=headers,
        json={
            "legal_name": "Derived Slug Co LLC",
            "display_name": "Derived Slug Co",
            "ein": "98-7654321",
            "admin_display_name": "Derived Admin",
        },
    )
    assert derived.status_code == 201
    assert derived.json()["tenant"]["slug"] == "ein-987654321"
    assert derived.json()["tenant"]["ein"] == "98-7654321"

    with_admin = client.post(
        "/api/v1/platform/tenants",
        headers=headers,
        json={
            "legal_name": "Manual Admin Co LLC",
            "display_name": "Manual Admin Co",
            "ein": "33-3333333",
            "slug": "manual-admin-co",
            "admin_email": "manual.admin@example.com",
            "admin_display_name": "Manual Admin",
            "admin_password": "ManualAdmin-Pass-2026!!",
            "send_invite": False,
        },
    )
    assert with_admin.status_code == 201
    admin_body = with_admin.json()
    assert admin_body["tenant"]["slug"] == "manual-admin-co"
    assert admin_body["tenant"]["status"] == "ACTIVE"
    assert admin_body["credential"]["email"] == "manual.admin@example.com"
    assert admin_body["credential"]["role"] == "COMPANY_ADMIN"
    assert admin_body["credential"]["status"] == "ACTIVE"

    tenants = client.get("/api/v1/platform/tenants", headers=headers)
    assert tenants.status_code == 200
    slugs = {row["slug"] for row in tenants.json()}
    assert "bare-manual-co" in slugs
    assert "manual-admin-co" in slugs

    credentials = client.get("/api/v1/platform/credentials", headers=headers)
    assert credentials.status_code == 200
    assert any(
        row["email"] == "manual.admin@example.com" and row["tenant_slug"] == "manual-admin-co"
        for row in credentials.json()
    )

    login = client.post(
        "/api/v1/auth/login",
        json={"email": "manual.admin@example.com", "password": "ManualAdmin-Pass-2026!!"},
    )
    assert login.status_code == 200
    assert login.json()["tenant_slug"] == "manual-admin-co"

    conflict = client.post(
        "/api/v1/platform/tenants",
        headers=headers,
        json={
            "legal_name": "Dup",
            "display_name": "Dup",
            "ein": "44-4444444",
            "slug": "bare-manual-co",
            "admin_display_name": "Dup Admin",
        },
    )
    assert conflict.status_code == 409

    ein_conflict = client.post(
        "/api/v1/platform/tenants",
        headers=headers,
        json={
            "legal_name": "Dup Ein",
            "display_name": "Dup Ein",
            "ein": "12-3456789",
            "admin_display_name": "Dup Ein Admin",
        },
    )
    assert ein_conflict.status_code == 409

    patched = client.patch(
        f"/api/v1/platform/tenants/{bare_body['tenant']['id']}",
        headers=headers,
        json={
            "legal_name": "Bare Manual Co Updated LLC",
            "display_name": "Bare Updated",
            "ein": "55-5555555",
        },
    )
    assert patched.status_code == 200
    assert patched.json()["legal_name"] == "Bare Manual Co Updated LLC"
    assert patched.json()["display_name"] == "Bare Updated"
    assert patched.json()["ein"] == "55-5555555"

    blank_display = client.patch(
        f"/api/v1/platform/tenants/{bare_body['tenant']['id']}",
        headers=headers,
        json={"display_name": " "},
    )
    assert blank_display.status_code == 422


def test_cannot_delete_or_block_last_elevated_admin(client: TestClient) -> None:
    """GAP-04: last COMPANY_ADMIN / OPERATIONS_MANAGER cannot be removed."""
    slug, _ = _active_company(client, "Solo Co", "solo.owner@example.com")
    headers = admin_headers("platform-cred-last-admin")
    listed = client.get("/api/v1/platform/credentials", headers=headers)
    owner = next(
        row
        for row in listed.json()
        if row["email"] == "solo.owner@example.com" and row["tenant_slug"] == slug
    )
    blocked = client.patch(
        f"/api/v1/platform/credentials/{owner['membership_id']}",
        headers=headers,
        json={"status": "DISABLED"},
    )
    assert blocked.status_code == 409
    deleted = client.delete(
        f"/api/v1/platform/credentials/{owner['membership_id']}",
        headers=headers,
    )
    assert deleted.status_code == 409


def test_email_change_reissues_invite_to_new_address(
    client: TestClient, tmp_path: Path
) -> None:
    """Changing an INVITED login email must mail a fresh token to the new address."""
    slug, _ = _active_company(client, "Invite Mail Co", "invite.mail.owner@example.com")
    headers = admin_headers("platform-cred-invite-email-change")
    mail_dir = tmp_path / "mail"

    created = client.post(
        "/api/v1/platform/credentials",
        headers=headers,
        json={
            "tenant_slug": slug,
            "email": "old.invite@example.com",
            "display_name": "Invitee",
            "role": "OPERATIONS_MANAGER",
            "send_invite": True,
        },
    )
    assert created.status_code == 201
    membership_id = created.json()["membership_id"]
    assert created.json()["status"] == "INVITED"
    first_mail = sorted(mail_dir.glob("*.eml"))[-1].read_text(encoding="utf-8")
    assert "To: old.invite@example.com" in first_mail
    old_token = first_mail.split("/invitations/")[1].split()[0].strip()

    patched = client.patch(
        f"/api/v1/platform/credentials/{membership_id}",
        headers=headers,
        json={"email": "new.invite@example.com"},
    )
    assert patched.status_code == 200
    body = patched.json()
    assert body["email"] == "new.invite@example.com"
    assert body["status"] == "INVITED"
    assert body["email_sent"] is True
    assert body["invite_url"]

    second_mail = sorted(mail_dir.glob("*.eml"))[-1].read_text(encoding="utf-8")
    assert "To: new.invite@example.com" in second_mail
    assert "To: old.invite@example.com" not in second_mail.split("\n\n", 1)[0]
    new_token = second_mail.split("/invitations/")[1].split()[0].strip()
    assert new_token != old_token

    stale = client.post(
        f"/api/v1/invitations/{old_token}/accept",
        json={"password": "Invitee-Pass-2026!!"},
    )
    assert stale.status_code == 404

    accepted = client.post(
        f"/api/v1/invitations/{new_token}/accept",
        json={"password": "Invitee-Pass-2026!!"},
    )
    assert accepted.status_code == 200

    login = client.post(
        "/api/v1/auth/login",
        json={"email": "new.invite@example.com", "password": "Invitee-Pass-2026!!"},
    )
    assert login.status_code == 200

    resent_active = client.post(
        f"/api/v1/platform/credentials/{membership_id}/resend",
        headers=headers,
    )
    assert resent_active.status_code == 409


def test_platform_resend_invite_uses_current_email(
    client: TestClient, tmp_path: Path
) -> None:
    slug, _ = _active_company(client, "Resend Platform Co", "resend.plat.owner@example.com")
    headers = admin_headers("platform-cred-resend")
    mail_dir = tmp_path / "mail"

    created = client.post(
        "/api/v1/platform/credentials",
        headers=headers,
        json={
            "tenant_slug": slug,
            "email": "pending.plat@example.com",
            "display_name": "Pending Plat",
            "role": "COMPANY_ADMIN",
            "send_invite": True,
        },
    )
    assert created.status_code == 201
    membership_id = created.json()["membership_id"]
    before = len(list(mail_dir.glob("*.eml")))

    resent = client.post(
        f"/api/v1/platform/credentials/{membership_id}/resend",
        headers=headers,
    )
    assert resent.status_code == 200
    assert resent.json()["email"] == "pending.plat@example.com"
    assert resent.json()["email_sent"] is True
    assert len(list(mail_dir.glob("*.eml"))) == before + 1
    mail = sorted(mail_dir.glob("*.eml"))[-1].read_text(encoding="utf-8")
    assert "To: pending.plat@example.com" in mail
