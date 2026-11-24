"""Extract passport/visa expiry dates from uploaded identity images via AI gateway."""

from __future__ import annotations

import base64
import json
import os
import re
import urllib.error
import urllib.request
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path

from app.config import Settings

_DATE_PATTERNS = (
    re.compile(r"\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b"),
    re.compile(r"\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})\b"),
    re.compile(
        r"\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(20\d{2})\b",
        re.IGNORECASE,
    ),
)
_MONTHS = {
    "jan": 1,
    "feb": 2,
    "mar": 3,
    "apr": 4,
    "may": 5,
    "jun": 6,
    "jul": 7,
    "aug": 8,
    "sep": 9,
    "oct": 10,
    "nov": 11,
    "dec": 12,
}


def extract_identity_expiry(
    *,
    document_type: str,
    mime: str,
    path: Path,
    settings: Settings,
) -> tuple[date | None, Decimal, str]:
    """Return (proposed_expiry, confidence 0-1, provider_name)."""
    gateway = (os.getenv("NEON_AI_GATEWAY_BASE_URL") or "").rstrip("/")
    token = os.getenv("NEON_AI_GATEWAY_TOKEN") or ""
    if gateway and token and mime.startswith("image/"):
        try:
            proposed = _extract_with_vision(
                gateway=gateway,
                token=token,
                document_type=document_type,
                mime=mime,
                path=path,
            )
            if proposed is not None:
                return proposed, Decimal("0.82"), "neon-ai-gateway-vision"
        except Exception:  # noqa: BLE001 - fall back to manual review
            pass

    # Lightweight heuristic for any text-like payload (rare for scans).
    try:
        text = path.read_bytes()[:80_000].decode("utf-8", errors="ignore")
        proposed = _first_future_date(text)
        if proposed is not None:
            return proposed, Decimal("0.35"), "local-text-heuristic"
    except Exception:  # noqa: BLE001
        pass

    _ = settings
    return None, Decimal("0"), "local-safe-fallback"


def _extract_with_vision(
    *,
    gateway: str,
    token: str,
    document_type: str,
    mime: str,
    path: Path,
) -> date | None:
    encoded = base64.b64encode(path.read_bytes()).decode("ascii")
    data_url = f"data:{mime};base64,{encoded}"
    prompt = (
        f"You are extracting fields from a {document_type.lower()} identity document image. "
        "Return ONLY compact JSON with keys expiry_date (YYYY-MM-DD or null) and "
        "document_number (string or null). Do not invent values you cannot read."
    )
    payload = {
        "model": os.getenv("WORKFORCE_EXTRACTION_MODEL", "gpt-4o-mini"),
        "temperature": 0,
        "response_format": {"type": "json_object"},
        "messages": [
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": prompt},
                    {"type": "image_url", "image_url": {"url": data_url}},
                ],
            }
        ],
    }
    request = urllib.request.Request(
        f"{gateway}/v1/chat/completions",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": "GFT-Connect/1.0",
        },
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=45) as response:
        body = json.loads(response.read().decode("utf-8"))
    content = body["choices"][0]["message"]["content"]
    if isinstance(content, list):
        content = "".join(
            part.get("text", "") if isinstance(part, dict) else str(part) for part in content
        )
    parsed = json.loads(content)
    raw = parsed.get("expiry_date")
    if not raw:
        return None
    return date.fromisoformat(str(raw)[:10])


def _first_future_date(text: str) -> date | None:
    today = date.today()
    candidates: list[date] = []
    for pattern in _DATE_PATTERNS:
        for match in pattern.finditer(text):
            groups = match.groups()
            try:
                if len(groups) == 3 and groups[1].isalpha():
                    day, mon, year = int(groups[0]), _MONTHS[groups[1][:3].lower()], int(groups[2])
                    candidates.append(date(year, mon, day))
                elif len(groups) == 3 and len(groups[0]) == 4:
                    candidates.append(date(int(groups[0]), int(groups[1]), int(groups[2])))
                else:
                    # Prefer DMY for identity docs common outside US.
                    day, month, year = int(groups[0]), int(groups[1]), int(groups[2])
                    if month > 12 and day <= 12:
                        day, month = month, day
                    candidates.append(date(year, month, day))
            except ValueError:
                continue
    future = [item for item in candidates if item >= today]
    if not future:
        return None
    return min(future)


def parse_iso_date(value: str | None) -> date | None:
    if not value:
        return None
    try:
        return datetime.strptime(value[:10], "%Y-%m-%d").date()
    except ValueError:
        return None
