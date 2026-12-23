"""Company-admin hierarchy credential invitation coverage."""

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


def test_company_admin_invites_hierarchy_roles_and_blocks_duplicates(
    client: TestClient, tmp_path: Path
) -> None:
    slug, token = _active_company(client, "Staff Co", "staff.admin@example.com")
    headers = {"Authorization": f"Bearer {token}"}

    created = client.post(
        f"/api/v1/t/{slug}/staff/invitations",
        headers=headers,
        json={
            "email": "ops.lead@example.com",
            "display_name": "Ops Lead",
            "role": "OPERATIONS_MANAGER",
        },
    )
    assert created.status_code == 201
    assert created.json()["role"] == "OPERATIONS_MANAGER"
    assert created.json()["status"] == "INVITED"

    mail = sorted((tmp_path / "mail").glob("*.eml"))[-1].read_text(encoding="utf-8")
    invite_token = mail.split("/invitations/")[1].split()[0].strip()
    accepted = client.post(
        f"/api/v1/invitations/{invite_token}/accept",
        json={"password": "OpsLead-Pass-2026!!"},
    )
    assert accepted.status_code == 200

    login = client.post(
        "/api/v1/auth/login",
        json={"email": "ops.lead@example.com", "password": "OpsLead-Pass-2026!!"},
    )
    assert login.status_code == 200
    assert login.json()["membership_role"] == "OPERATIONS_MANAGER"

    duplicate = client.post(
        f"/api/v1/t/{slug}/staff/invitations",
        headers=headers,
        json={
            "email": "ops.lead@example.com",
            "display_name": "Ops Lead",
            "role": "OPERATIONS_MANAGER",
        },
    )
    assert duplicate.status_code == 409

    bad_role = client.post(
        f"/api/v1/t/{slug}/staff/invitations",
        headers=headers,
        json={
            "email": "mystery@example.com",
            "display_name": "Mystery",
            "role": "SUPERUSER",
        },
    )
    assert bad_role.status_code == 422

    listed = client.get(f"/api/v1/t/{slug}/staff", headers=headers)
    assert listed.status_code == 200
    emails = {row["email"] for row in listed.json()}
    assert "staff.admin@example.com" in emails
    assert "ops.lead@example.com" in emails


def test_resend_pending_invite_only(client: TestClient, tmp_path: Path) -> None:
    slug, token = _active_company(client, "Resend Co", "resend.admin@example.com")
    headers = {"Authorization": f"Bearer {token}"}
    created = client.post(
        f"/api/v1/t/{slug}/staff/invitations",
        headers=headers,
        json={
            "email": "pending.ops@example.com",
            "display_name": "Pending Ops",
            "role": "OPERATIONS_MANAGER",
        },
    )
    assert created.status_code == 201
    membership_id = created.json()["membership_id"]
    before = len(list((tmp_path / "mail").glob("*.eml")))
    resent = client.post(
        f"/api/v1/t/{slug}/staff/{membership_id}/resend",
        headers=headers,
    )
    assert resent.status_code == 200
    assert len(list((tmp_path / "mail").glob("*.eml"))) == before + 1

    invite_token = (
        sorted((tmp_path / "mail").glob("*.eml"))[-1]
        .read_text(encoding="utf-8")
        .split("/invitations/")[1]
        .split()[0]
        .strip()
    )
    client.post(
        f"/api/v1/invitations/{invite_token}/accept",
        json={"password": "PendingOps-Pass-2026!"},
    )
    blocked = client.post(
        f"/api/v1/t/{slug}/staff/{membership_id}/resend",
        headers=headers,
    )
    assert blocked.status_code == 409


def test_operations_manager_can_list_staff_but_not_invite(
    client: TestClient, tmp_path: Path
) -> None:
    slug, admin_token = _active_company(client, "Ops Directory Co", "ops.dir.admin@example.com")
    admin_headers_auth = {"Authorization": f"Bearer {admin_token}"}
    invite = client.post(
        f"/api/v1/t/{slug}/staff/invitations",
        headers=admin_headers_auth,
        json={
            "email": "ops.directory@example.com",
            "display_name": "Ops Directory",
            "role": "OPERATIONS_MANAGER",
        },
    )
    assert invite.status_code == 201
    mail = sorted((tmp_path / "mail").glob("*.eml"))[-1].read_text(encoding="utf-8")
    invite_token = mail.split("/invitations/")[1].split()[0].strip()
    client.post(
        f"/api/v1/invitations/{invite_token}/accept",
        json={"password": "OpsDirectory-Pass-2026!"},
    )
    ops_login = client.post(
        "/api/v1/auth/login",
        json={"email": "ops.directory@example.com", "password": "OpsDirectory-Pass-2026!"},
    )
    assert ops_login.status_code == 200
    ops_headers = {"Authorization": f"Bearer {ops_login.json()['access_token']}"}

    listed = client.get(f"/api/v1/t/{slug}/staff", headers=ops_headers)
    assert listed.status_code == 200
    assert any(row["email"] == "ops.directory@example.com" for row in listed.json())

    denied = client.post(
        f"/api/v1/t/{slug}/staff/invitations",
        headers=ops_headers,
        json={
            "email": "blocked.invite@example.com",
            "display_name": "Blocked",
            "role": "WORKER",
        },
    )
    assert denied.status_code == 403


def test_non_admin_cannot_invite_staff(client: TestClient, tmp_path: Path) -> None:
    slug, admin_token = _active_company(client, "Gate Co", "gate.admin@example.com")
    admin_headers_auth = {"Authorization": f"Bearer {admin_token}"}
    invite = client.post(
        f"/api/v1/t/{slug}/staff/invitations",
        headers=admin_headers_auth,
        json={
            "email": "worker.only@example.com",
            "display_name": "Worker Only",
            "role": "WORKER",
        },
    )
    assert invite.status_code == 201
    mail = sorted((tmp_path / "mail").glob("*.eml"))[-1].read_text(encoding="utf-8")
    invite_token = mail.split("/invitations/")[1].split()[0].strip()
    client.post(
        f"/api/v1/invitations/{invite_token}/accept",
        json={"password": "WorkerOnly-Pass-2026!"},
    )
    worker_login = client.post(
        "/api/v1/auth/login",
        json={"email": "worker.only@example.com", "password": "WorkerOnly-Pass-2026!"},
    )
    assert worker_login.status_code == 200
    denied = client.post(
        f"/api/v1/t/{slug}/staff/invitations",
        headers={"Authorization": f"Bearer {worker_login.json()['access_token']}"},
        json={
            "email": "another@example.com",
            "display_name": "Another",
            "role": "FINANCE_MANAGER",
        },
    )
    assert denied.status_code == 403


def test_staff_password_create_activates_login_without_mail(
    client: TestClient, tmp_path: Path
) -> None:
    slug, token = _active_company(client, "Password Create Co", "password.create.admin@example.com")
    headers = {"Authorization": f"Bearer {token}"}
    before = len(list((tmp_path / "mail").glob("*.eml")))
    created = client.post(
        f"/api/v1/t/{slug}/staff/invitations",
        headers=headers,
        json={
            "email": "password.user@example.com",
            "display_name": "Password User",
            "role": "OPERATIONS_MANAGER",
            "password": "PolicyPass-2026!",
        },
    )
    assert created.status_code == 201
    body = created.json()
    assert body["status"] == "ACTIVE"
    assert body["invite_url"] is None
    assert body["email_sent"] is False
    assert "password" not in body
    assert len(list((tmp_path / "mail").glob("*.eml"))) == before

    login = client.post(
        "/api/v1/auth/login",
        json={"email": "password.user@example.com", "password": "PolicyPass-2026!"},
    )
    assert login.status_code == 200
    assert login.json()["membership_role"] == "OPERATIONS_MANAGER"


def test_staff_password_create_rejects_a_password_that_misses_the_policy(
    client: TestClient, tmp_path: Path
) -> None:
    slug, token = _active_company(client, "Weak Password Co", "weak.password.admin@example.com")
    headers = {"Authorization": f"Bearer {token}"}
    before = len(list((tmp_path / "mail").glob("*.eml")))
    weak = client.post(
        f"/api/v1/t/{slug}/staff/invitations",
        headers=headers,
        json={
            "email": "weak.user@example.com",
            "display_name": "Weak User",
            "role": "OPERATIONS_MANAGER",
            "password": "Pass12!!",
        },
    )
    assert weak.status_code == 422
    detail = weak.json().get("detail")
    text = detail if isinstance(detail, str) else " ".join(
        str(item.get("msg", item)) for item in detail
    )
    assert "three numbers" in text.lower()
    listed = client.get(f"/api/v1/t/{slug}/staff", headers=headers)
    emails = {row["email"] for row in listed.json()}
    assert "weak.user@example.com" not in emails
    assert len(list((tmp_path / "mail").glob("*.eml"))) == before
