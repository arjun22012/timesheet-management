"""A crash must reach the browser as a readable 500, without internal details."""

import logging
import re

import pytest
from fastapi.testclient import TestClient

from app import auth_api
from app.main import settings as app_settings

SECRET = "postgresql://owner:hunter2@db.internal/live"
PREVIEW = "https://185e244e.gft-connect.pages.dev"
LOGIN = {"email": "someone@example.com", "password": "not-the-password"}


@pytest.fixture
def crashing_login(monkeypatch: pytest.MonkeyPatch) -> None:
    def crash(*_args: object) -> None:
        raise RuntimeError(SECRET)

    monkeypatch.setattr(auth_api, "ensure_super_admin", crash)


@pytest.mark.parametrize("origin", [app_settings.allowed_cors_origins[0], PREVIEW])
def test_crash_is_readable_from_an_allowed_origin(
    client: TestClient,
    crashing_login: None,
    caplog: pytest.LogCaptureFixture,
    origin: str,
) -> None:
    with caplog.at_level(logging.ERROR):
        response = client.post("/api/v1/auth/login", json=LOGIN, headers={"Origin": origin})

    assert response.status_code == 500
    assert response.headers["access-control-allow-origin"] == origin
    assert response.headers["x-content-type-options"] == "nosniff"
    body = response.json()
    assert re.fullmatch(r"[0-9A-F]{8}", body["reference"])
    assert body["detail"] == (
        f"Something went wrong on our side. Reference: {body['reference']}"
    )
    assert SECRET not in response.text
    assert "RuntimeError" not in response.text

    assert body["reference"] in caplog.text
    assert "Traceback" in caplog.text
    assert SECRET in caplog.text
    assert LOGIN["password"] not in caplog.text


@pytest.mark.parametrize(
    "origin",
    [
        "https://evil.example",
        "https://gft-connect.pages.dev.evil.example",
        "http://gft-connect.pages.dev",
        "null",
    ],
)
def test_crash_has_no_cors_header_for_a_refused_origin(
    client: TestClient, crashing_login: None, origin: str
) -> None:
    response = client.post("/api/v1/auth/login", json=LOGIN, headers={"Origin": origin})

    assert response.status_code == 500
    assert "access-control-allow-origin" not in response.headers
    assert SECRET not in response.text


def test_wrong_password_is_still_a_401_with_cors(client: TestClient) -> None:
    origin = app_settings.allowed_cors_origins[0]
    response = client.post("/api/v1/auth/login", json=LOGIN, headers={"Origin": origin})

    assert response.status_code == 401
    assert response.json()["detail"] == "Invalid email or password"
    assert response.headers["access-control-allow-origin"] == origin


def test_health_check_needs_no_preflight_and_allows_the_site(client: TestClient) -> None:
    response = client.get("/api/v1/health", headers={"Origin": PREVIEW})

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == PREVIEW
