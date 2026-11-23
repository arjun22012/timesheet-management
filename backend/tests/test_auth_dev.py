from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import sessionmaker

from app.auth_api import ensure_super_admin
from app.config import Settings
from app.models import User
from app.passwords import hash_password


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
    assert payload["access_token"]

    me = client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {payload['access_token']}"},
    )
    assert me.status_code == 200
    assert me.json()["email"] == "admin@gftconnect.com"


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
