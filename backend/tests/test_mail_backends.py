"""Mail backend routing and config guards (no live network)."""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest
from fastapi import HTTPException

from app.config import Settings
from app.mail import Mail, Mailer


def test_brevo_requires_api_key_and_from(monkeypatch: pytest.MonkeyPatch) -> None:
    for key in (
        "WORKFORCE_BREVO_API_KEY",
        "WORKFORCE_SMTP_FROM",
        "WORKFORCE_SMTP_USERNAME",
        "WORKFORCE_MAIL_BACKEND",
    ):
        monkeypatch.delenv(key, raising=False)
    with pytest.raises(ValueError, match="BREVO_API_KEY"):
        Settings(
            _env_file=None,  # type: ignore[call-arg]
            environment="development",
            mail_backend="brevo",
            smtp_from="a@b.com",
            smtp_username=None,
            brevo_api_key=None,
        )
    with pytest.raises(ValueError, match="SMTP_FROM"):
        Settings(
            _env_file=None,  # type: ignore[call-arg]
            environment="development",
            mail_backend="brevo",
            brevo_api_key="xkeysib-test",
            smtp_from=None,
            smtp_username=None,
        )


def test_webhook_requires_url(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("WORKFORCE_MAIL_WEBHOOK_URL", raising=False)
    monkeypatch.delenv("WORKFORCE_MAIL_BACKEND", raising=False)
    with pytest.raises(ValueError, match="MAIL_WEBHOOK_URL"):
        Settings(
            _env_file=None,  # type: ignore[call-arg]
            environment="development",
            mail_backend="webhook",
            mail_webhook_url=None,
        )


def test_brevo_posts_to_api(tmp_path: Path) -> None:
    settings = Settings(
        _env_file=None,  # type: ignore[call-arg]
        environment="development",
        mail_backend="brevo",
        brevo_api_key="xkeysib-test",
        smtp_from="sender@example.com",
        mail_outbox_path=tmp_path,
    )
    captured: dict[str, object] = {}

    class _Resp:
        status = 201

        def read(self) -> bytes:
            return b'{"messageId":"1"}'

        def __enter__(self) -> "_Resp":
            return self

        def __exit__(self, *args: object) -> None:
            return None

    def fake_urlopen(request: object, timeout: int = 0):  # noqa: ARG001
        captured["url"] = request.full_url  # type: ignore[attr-defined]
        captured["headers"] = dict(request.headers)  # type: ignore[attr-defined]
        captured["body"] = json.loads(request.data.decode())  # type: ignore[attr-defined]
        return _Resp()

    with patch("app.mail.urllib.request.urlopen", fake_urlopen):
        result = Mailer(settings).deliver(
            Mail(recipient="invitee@example.com", subject="Join", text="Hello"),
        )

    assert result.sent is True
    assert captured["url"] == "https://api.brevo.com/v3/smtp/email"
    assert captured["body"]["sender"]["email"] == "sender@example.com"
    assert captured["body"]["to"] == [{"email": "invitee@example.com"}]
    assert "api-key" in {k.lower() for k in captured["headers"]}  # type: ignore[union-attr]


def test_webhook_posts_secret(tmp_path: Path) -> None:
    settings = Settings(
        _env_file=None,  # type: ignore[call-arg]
        environment="development",
        mail_backend="webhook",
        mail_webhook_url="https://example.com/hooks/mail",
        mail_webhook_secret="s3cret",
        mail_outbox_path=tmp_path,
    )

    class _Resp:
        status = 200

        def read(self) -> bytes:
            return b'{"ok":true}'

        def __enter__(self) -> "_Resp":
            return self

        def __exit__(self, *args: object) -> None:
            return None

    bodies: list[dict] = []

    def fake_urlopen(request: object, timeout: int = 0):  # noqa: ARG001
        bodies.append(json.loads(request.data.decode()))  # type: ignore[attr-defined]
        return _Resp()

    with patch("app.mail.urllib.request.urlopen", fake_urlopen):
        result = Mailer(settings).deliver(
            Mail(recipient="invitee@example.com", subject="Join", text="Hello"),
        )

    assert result.sent is True
    assert bodies[0]["secret"] == "s3cret"
    assert bodies[0]["to"] == "invitee@example.com"


def test_brevo_soft_fail_on_http_error(tmp_path: Path) -> None:
    settings = Settings(
        _env_file=None,  # type: ignore[call-arg]
        environment="development",
        mail_backend="brevo",
        brevo_api_key="xkeysib-test",
        smtp_from="sender@example.com",
        mail_outbox_path=tmp_path,
    )
    import urllib.error

    def boom(*args: object, **kwargs: object):  # noqa: ANN001
        raise urllib.error.HTTPError(
            "https://api.brevo.com/v3/smtp/email",
            401,
            "Unauthorized",
            hdrs=None,  # type: ignore[arg-type]
            fp=MagicMock(read=lambda: b'{"message":"Key not found"}'),
        )

    with patch("app.mail.urllib.request.urlopen", boom):
        result = Mailer(settings).deliver(
            Mail(recipient="invitee@example.com", subject="Join", text="Hello"),
            raise_on_error=False,
        )
    assert result.sent is False
    assert result.error and "Brevo HTTP 401" in result.error

    with patch("app.mail.urllib.request.urlopen", boom):
        with pytest.raises(HTTPException):
            Mailer(settings).deliver(
                Mail(recipient="invitee@example.com", subject="Join", text="Hello"),
                raise_on_error=True,
            )
