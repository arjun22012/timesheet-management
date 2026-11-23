from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from typing import Any


def _b64encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _b64decode(raw: str) -> bytes:
    padding = "=" * (-len(raw) % 4)
    return base64.urlsafe_b64decode(raw + padding)


def issue_session_token(*, email: str, secret: str, ttl_seconds: int = 60 * 60 * 12) -> str:
    payload = {
        "email": email.lower().strip(),
        "exp": int(time.time()) + ttl_seconds,
    }
    body = _b64encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    signature = hmac.new(secret.encode("utf-8"), body.encode("ascii"), hashlib.sha256).digest()
    return f"{body}.{_b64encode(signature)}"


def verify_session_token(token: str, secret: str) -> dict[str, Any] | None:
    try:
        body, signature = token.split(".", 1)
        expected = hmac.new(secret.encode("utf-8"), body.encode("ascii"), hashlib.sha256).digest()
        if not hmac.compare_digest(_b64encode(expected), signature):
            return None
        payload = json.loads(_b64decode(body).decode("utf-8"))
        if int(payload["exp"]) < int(time.time()):
            return None
        email = str(payload["email"]).strip().lower()
        if "@" not in email:
            return None
        return {"email": email}
    except (ValueError, KeyError, TypeError, json.JSONDecodeError):
        return None
