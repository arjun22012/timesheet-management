from fastapi.testclient import TestClient
from sqlalchemy import Engine, select
from sqlalchemy.orm import sessionmaker

from app.auth_api import ensure_super_admin
from app.config import Settings
from app.models import PasswordResetToken, User
from app.passwords import hash_password, verify_password


def test_password_login_super_admin(client: TestClient, engine: Engine) -> None:
    status = client.get("/api/v1/auth/status")
    assert status.status_code == 200
    body = status.json()
    assert body["demo_credentials_available"] is False
    assert body["password_login"] is True
    assert body["app_name"] == "GFT Connect"

    bad = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@gftconnect.com", "password": "wrong-password"},
    )
    assert bad.status_code == 401

    ok = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@gftconnect.com", "password": "ChangeMe-GFT-Admin-2026!"},
    )
    assert ok.status_code == 200
    payload = ok.json()
    assert payload["email"] == "admin@gftconnect.com"
    assert payload["is_platform_admin"] is True
    assert payload["persona"] == "platform_admin"
    assert payload["tenant_slug"] is None
    assert payload["membership_role"] is None
    assert payload["access_token"]

    me = client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {payload['access_token']}"},
    )
    assert me.status_code == 200
    assert me.json()["email"] == "admin@gftconnect.com"


def test_platform_admin_login_ignores_tenant_membership(
    client: TestClient, engine: Engine
) -> None:
    """Leftover COMPANY_ADMIN membership must not expand platform chrome."""
    from datetime import UTC, datetime

    from app.models import Membership, MembershipStatus, Tenant, TenantStatus

    testing_session = sessionmaker(bind=engine, expire_on_commit=False)
    with testing_session() as db:
        admin = db.scalar(select(User).where(User.email == "admin@gftconnect.com"))
        assert admin is not None
        tenant = Tenant(
            slug="gft",
            legal_name="GFT Demo",
            display_name="GFT Demo",
            status=TenantStatus.ACTIVE,
            timezone="America/New_York",
            locale="en-US",
            currency="USD",
        )
        db.add(tenant)
        db.flush()
        db.add(
            Membership(
                tenant_id=tenant.id,
                user_id=admin.id,
                role="COMPANY_ADMIN",
                status=MembershipStatus.ACTIVE,
                accepted_at=datetime.now(UTC),
            )
        )
        db.commit()

    ok = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@gftconnect.com", "password": "ChangeMe-GFT-Admin-2026!"},
    )
    assert ok.status_code == 200
    payload = ok.json()
    assert payload["is_platform_admin"] is True
    assert payload["persona"] == "platform_admin"
    assert payload["tenant_slug"] is None
    assert payload["membership_role"] is None
    assert payload["memberships"] == []


def test_membership_user_login(client: TestClient, engine: Engine) -> None:
    testing_session = sessionmaker(bind=engine, expire_on_commit=False)
    settings = Settings(
        environment="test",
        database_url="sqlite+pysqlite://",
        session_secret="test-session-secret-at-least-32-chars",
        super_admin_email="admin@gftconnect.com",
        super_admin_password="ChangeMe-GFT-Admin-2026!",
    )
    with testing_session() as db:
        ensure_super_admin(db, settings)
        worker = User(
            email="worker@example.com",
            display_name="Worker",
            password_hash=hash_password("worker-pass-123"),
        )
        db.add(worker)
        db.commit()

    login = client.post(
        "/api/v1/auth/login",
        json={"email": "worker@example.com", "password": "worker-pass-123"},
    )
    assert login.status_code == 200
    assert login.json()["email"] == "worker@example.com"


def test_forgot_and_reset_password(client: TestClient, engine: Engine, tmp_path) -> None:
    unknown = client.post(
        "/api/v1/auth/forgot-password",
        json={"email": "missing@example.com"},
    )
    assert unknown.status_code == 200
    assert "reset link" in unknown.json()["message"].lower()

    requested = client.post(
        "/api/v1/auth/forgot-password",
        json={"email": "admin@gftconnect.com"},
    )
    assert requested.status_code == 200

    mail_files = list((tmp_path / "mail").glob("*.eml"))
    assert mail_files, "expected a password-reset email in the file outbox"
    body = mail_files[-1].read_text(encoding="utf-8")
    assert "/reset-password/" in body
    raw = body.split("/reset-password/")[1].split()[0].strip()

    testing_session = sessionmaker(bind=engine, expire_on_commit=False)
    with testing_session() as db:
        assert db.scalar(select(PasswordResetToken)) is not None

    changed = client.post(
        "/api/v1/auth/reset-password",
        json={"token": raw, "password": "NewAdminPass-2026!"},
    )
    assert changed.status_code == 200
    assert changed.json()["email"] == "admin@gftconnect.com"

    old = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@gftconnect.com", "password": "ChangeMe-GFT-Admin-2026!"},
    )
    assert old.status_code == 401

    fresh = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@gftconnect.com", "password": "NewAdminPass-2026!"},
    )
    assert fresh.status_code == 200
    # Loading the sign-in page used to put the host password back.
    assert client.get("/api/v1/auth/status").status_code == 200

    with testing_session() as db:
        admin = db.scalar(select(User).where(User.email == "admin@gftconnect.com"))
        assert admin is not None
        assert verify_password("NewAdminPass-2026!", admin.password_hash)
