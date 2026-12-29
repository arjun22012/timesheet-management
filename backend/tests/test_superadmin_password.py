"""The superadmin's own password outlives sign-ins, page loads and server restarts."""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app.auth_api import _hash_reset_token, ensure_super_admin
from app.config import Settings, get_settings
from app.main import app
from app.models import IdempotencyKey, Membership, MembershipStatus, PasswordResetToken, User
from app.passwords import hash_password
from tests.test_operational_onboarding import seed_tenant
from tests.test_person_vault import _tenant_id

EMAIL = "admin@gftconnect.com"
HOST_PASSWORD = "ChangeMe-GFT-Admin-2026!"
NEW_PASSWORD = "OwnersChoice-2026!"
RECOVERY_PASSWORD = "Recovery-Value-2027!"

Restart = Callable[..., None]


def _sign_in(client: TestClient, password: str) -> int:
    return client.post(
        "/api/v1/auth/login", json={"email": EMAIL, "password": password}
    ).status_code


@pytest.fixture
def restart(client: TestClient, engine: Engine) -> Restart:
    """Start the server again on the same database, optionally with a new host password."""

    def _restart(host_password: str | None = None) -> None:
        settings: Settings = app.dependency_overrides[get_settings]()
        if host_password is not None:
            settings = settings.model_copy(update={"super_admin_password": host_password})
        app.dependency_overrides[get_settings] = lambda: settings
        engine.dispose()
        with Session(engine) as db:
            ensure_super_admin(db, settings)
        assert client.get("/api/v1/auth/status").status_code == 200

    return _restart


def _reset_link(engine: Engine, raw: str) -> None:
    with Session(engine) as db:
        admin = db.scalars(select(User).where(User.email == EMAIL)).one()
        db.add(
            PasswordResetToken(
                user_id=admin.id,
                email=EMAIL,
                token_hash=_hash_reset_token(raw),
                expires_at=datetime.now(UTC) + timedelta(hours=1),
            )
        )
        db.commit()


def _change_by_email(client: TestClient, engine: Engine, password: str) -> None:
    raw = "emailed-link-token-0123456789"
    _reset_link(engine, raw)
    changed = client.post(
        "/api/v1/auth/reset-password", json={"token": raw, "password": password}
    )
    assert changed.status_code == 200, changed.text


def _change_in_app(client: TestClient, engine: Engine, password: str) -> None:
    signed_in = client.post(
        "/api/v1/auth/login", json={"email": EMAIL, "password": HOST_PASSWORD}
    ).json()
    changed = client.post(
        "/api/v1/auth/set-password",
        headers={"Authorization": f"Bearer {signed_in['access_token']}"},
        json={"password": password},
    )
    assert changed.status_code == 200, changed.text


@pytest.mark.parametrize("change", [_change_by_email, _change_in_app])
def test_changed_password_survives_sign_ins_and_restarts(
    client: TestClient, engine: Engine, restart: Restart, change: Callable[..., None]
) -> None:
    restart()
    change(client, engine, NEW_PASSWORD)
    for _ in range(2):
        assert _sign_in(client, HOST_PASSWORD) == 401
        assert _sign_in(client, NEW_PASSWORD) == 200
        restart()
    assert _sign_in(client, HOST_PASSWORD) == 401
    assert _sign_in(client, NEW_PASSWORD) == 200


def test_reset_as_the_first_thing_after_the_update_survives(
    client: TestClient, engine: Engine, restart: Restart
) -> None:
    _change_by_email(client, engine, NEW_PASSWORD)
    restart()
    assert _sign_in(client, HOST_PASSWORD) == 401
    assert _sign_in(client, NEW_PASSWORD) == 200


def test_current_password_keeps_working_through_the_update(
    client: TestClient, engine: Engine, restart: Restart
) -> None:
    with Session(engine) as db:
        before = db.scalars(select(User.password_hash).where(User.email == EMAIL)).one()
        assert db.scalar(select(IdempotencyKey)) is None
    restart()
    assert _sign_in(client, HOST_PASSWORD) == 200
    with Session(engine) as db:
        assert db.scalars(select(User.password_hash).where(User.email == EMAIL)).one() == before
        record = db.scalars(select(IdempotencyKey)).one()
        assert HOST_PASSWORD not in f"{record.key}{record.resource_id}"


def test_new_host_value_is_the_way_back_in_and_applies_once(
    client: TestClient, engine: Engine, restart: Restart
) -> None:
    restart()
    _change_by_email(client, engine, NEW_PASSWORD)
    stolen = "unused-link-in-a-lost-mailbox"
    _reset_link(engine, stolen)

    restart(RECOVERY_PASSWORD)
    assert _sign_in(client, RECOVERY_PASSWORD) == 200
    assert _sign_in(client, NEW_PASSWORD) == 401
    assert _sign_in(client, HOST_PASSWORD) == 401
    reused = client.post(
        "/api/v1/auth/reset-password", json={"token": stolen, "password": "Attacker-2027!!"}
    )
    assert reused.status_code == 404

    second_choice = "SecondChoice-2027!"
    raw = "a-later-emailed-link-0123456789"
    _reset_link(engine, raw)
    assert (
        client.post(
            "/api/v1/auth/reset-password",
            json={"token": raw, "password": second_choice},
        ).status_code
        == 200
    )
    restart()
    assert _sign_in(client, second_choice) == 200
    assert _sign_in(client, RECOVERY_PASSWORD) == 401

    # A value used before never comes back, even if an old server copy still has it.
    restart(HOST_PASSWORD)
    assert _sign_in(client, second_choice) == 200
    assert _sign_in(client, HOST_PASSWORD) == 401


def test_empty_database_starts_with_the_host_password(engine: Engine) -> None:
    settings = Settings(
        environment="test",
        database_url="sqlite+pysqlite://",
        super_admin_email="first@gftconnect.com",
        super_admin_password=HOST_PASSWORD,
    )
    with Session(engine) as db:
        first = ensure_super_admin(db, settings).password_hash
        assert first
    with Session(engine) as db:
        assert ensure_super_admin(db, settings).password_hash == first


def test_superadmin_screens_never_release_the_superadmin_login(
    client: TestClient, engine: Engine, restart: Restart
) -> None:
    restart()
    _change_by_email(client, engine, NEW_PASSWORD)
    seed_tenant(engine, "keep-co", "owner@keep-co.example")
    with Session(engine) as db:
        admin = db.scalars(select(User).where(User.email == EMAIL)).one()
        other = User(
            email="other@keep-co.example",
            display_name="Other",
            password_hash=hash_password(NEW_PASSWORD),
        )
        db.add(other)
        db.flush()
        rows = [
            Membership(
                tenant_id=_tenant_id(engine, "keep-co"),
                user_id=user.id,
                role="OPERATIONS_MANAGER",
                status=MembershipStatus.ACTIVE,
            )
            for user in (admin, other)
        ]
        db.add_all(rows)
        db.commit()
        admin_row, other_row = (row.id for row in rows)
    platform = {"X-User-Email": "admin@platform.local"}

    renamed = client.patch(
        f"/api/v1/platform/credentials/{admin_row}",
        headers=platform,
        json={"email": "someone@keep-co.example"},
    )
    assert renamed.status_code == 409
    removed = client.delete(f"/api/v1/platform/credentials/{admin_row}", headers=platform)
    assert removed.status_code == 200
    taken = client.patch(
        f"/api/v1/platform/credentials/{other_row}", headers=platform, json={"email": EMAIL}
    )
    assert taken.status_code == 409

    restart()
    assert _sign_in(client, NEW_PASSWORD) == 200
    assert _sign_in(client, HOST_PASSWORD) == 401
