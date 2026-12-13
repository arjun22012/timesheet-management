from __future__ import annotations

import hashlib
import hmac
import re
import secrets

PASSWORD_MIN_LENGTH = 8
PASSWORD_MIN_DIGITS = 3

_DIGIT_RE = re.compile(r"\d")
_UPPER_RE = re.compile(r"[A-Z]")
_SPECIAL_RE = re.compile(r"[^A-Za-z0-9]")


def password_policy_errors(password: str) -> list[str]:
    """R3: min 8 chars, 1 uppercase, 3 digits, 1 special character."""
    errors: list[str] = []
    if len(password) < PASSWORD_MIN_LENGTH:
        errors.append("Password must be at least 8 characters.")
    if not _UPPER_RE.search(password):
        errors.append("Password must include at least one uppercase letter.")
    if len(_DIGIT_RE.findall(password)) < PASSWORD_MIN_DIGITS:
        errors.append("Password must include at least three numbers.")
    if not _SPECIAL_RE.search(password):
        errors.append("Password must include at least one special character.")
    return errors


def require_password_policy(password: str) -> str:
    errors = password_policy_errors(password)
    if errors:
        raise ValueError(" ".join(errors))
    return password


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 390_000)
    return f"pbkdf2_sha256$390000${salt}${digest.hex()}"


def verify_password(password: str, encoded: str | None) -> bool:
    if not encoded or not encoded.startswith("pbkdf2_sha256$"):
        return False
    try:
        _, iterations, salt, expected = encoded.split("$", 3)
        digest = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode("utf-8"),
            salt.encode("utf-8"),
            int(iterations),
        )
        return hmac.compare_digest(digest.hex(), expected)
    except (TypeError, ValueError):
        return False
