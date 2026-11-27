"""Extract identity document fields from uploaded photos via AI gateway."""

from __future__ import annotations

import base64
import json
import os
import re
import urllib.request
from dataclasses import asdict, dataclass
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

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


@dataclass
class IdentityProposal:
    given_names: str | None = None
    surname: str | None = None
    full_name: str | None = None
    date_of_birth: str | None = None
    nationality: str | None = None
    nationality_code: str | None = None
    document_number: str | None = None
    expiry_date: str | None = None
    sex: str | None = None
    place_of_birth: str | None = None
    visa_type: str | None = None
    issuing_country: str | None = None

    def as_public_dict(self) -> dict[str, str]:
        return {key: value for key, value in asdict(self).items() if value}


def extract_identity_fields(
    *,
    document_type: str,
    mime: str,
    path: Path,
    settings: Settings,
) -> tuple[IdentityProposal, Decimal, str]:
    """Return (proposal, confidence 0-1, provider_name)."""
    gateway = (os.getenv("NEON_AI_GATEWAY_BASE_URL") or "").rstrip("/")
    token = os.getenv("NEON_AI_GATEWAY_TOKEN") or ""
    if gateway and token and mime.startswith("image/"):
        try:
            proposal = _extract_with_vision(
                gateway=gateway,
                token=token,
                document_type=document_type,
                mime=mime,
                path=path,
            )
            if proposal.as_public_dict():
                return proposal, Decimal("0.82"), "neon-ai-gateway-vision"
        except Exception:  # noqa: BLE001 - fall back to manual review
            pass

    try:
        text = path.read_bytes()[:80_000].decode("utf-8", errors="ignore")
        proposal = _extract_from_plain_text(text, document_type=document_type)
        if proposal.as_public_dict():
            confidence = Decimal("0.45") if proposal.document_number or proposal.given_names else Decimal("0.35")
            return proposal, confidence, "local-text-heuristic"
    except Exception:  # noqa: BLE001
        pass

    _ = settings
    return IdentityProposal(), Decimal("0"), "local-safe-fallback"


def extract_identity_expiry(
    *,
    document_type: str,
    mime: str,
    path: Path,
    settings: Settings,
) -> tuple[date | None, Decimal, str]:
    """Back-compat wrapper used by older call sites."""
    proposal, confidence, provider = extract_identity_fields(
        document_type=document_type,
        mime=mime,
        path=path,
        settings=settings,
    )
    return parse_iso_date(proposal.expiry_date), confidence, provider


def _extract_with_vision(
    *,
    gateway: str,
    token: str,
    document_type: str,
    mime: str,
    path: Path,
) -> IdentityProposal:
    encoded = base64.b64encode(path.read_bytes()).decode("ascii")
    data_url = f"data:{mime};base64,{encoded}"
    prompt = (
        f"You are extracting fields from a {document_type.lower()} identity document image. "
        "Return ONLY compact JSON with these keys (use null when unreadable, never invent): "
        "given_names, surname, full_name, date_of_birth (YYYY-MM-DD), nationality (text), "
        "nationality_code (ISO-3166 alpha-2 when known), document_number, expiry_date (YYYY-MM-DD), "
        "sex (M/F/X), place_of_birth, visa_type, issuing_country (ISO-2 when known)."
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
    with urllib.request.urlopen(request, timeout=60) as response:
        body = json.loads(response.read().decode("utf-8"))
    content = body["choices"][0]["message"]["content"]
    if isinstance(content, list):
        content = "".join(
            part.get("text", "") if isinstance(part, dict) else str(part) for part in content
        )
    parsed = json.loads(content)
    if not isinstance(parsed, dict):
        return IdentityProposal()
    return _normalize_proposal(parsed, document_type=document_type)


def _clean_str(value: Any, *, max_len: int = 160) -> str | None:
    if value is None:
        return None
    text = " ".join(str(value).split()).strip()
    if not text or text.lower() in {"null", "none", "n/a", "na"}:
        return None
    return text[:max_len]


def _normalize_date(value: Any) -> str | None:
    text = _clean_str(value, max_len=32)
    if not text:
        return None
    parsed = parse_iso_date(text)
    return parsed.isoformat() if parsed else None


def _normalize_country(value: Any) -> str | None:
    text = _clean_str(value, max_len=80)
    if not text:
        return None
    if len(text) == 2 and text.isalpha():
        return text.upper()
    return text


def _normalize_proposal(parsed: dict[str, Any], *, document_type: str) -> IdentityProposal:
    given = _clean_str(parsed.get("given_names") or parsed.get("first_name"))
    surname = _clean_str(parsed.get("surname") or parsed.get("last_name"))
    full_name = _clean_str(parsed.get("full_name"))
    if not full_name and (given or surname):
        full_name = " ".join(part for part in (given, surname) if part)
    if full_name and not (given and surname):
        parts = full_name.split()
        if len(parts) >= 2:
            given = given or " ".join(parts[:-1])
            surname = surname or parts[-1]
        elif len(parts) == 1:
            given = given or parts[0]

    nationality_code = _normalize_country(parsed.get("nationality_code"))
    if nationality_code and len(nationality_code) != 2:
        nationality_code = None
    issuing = _normalize_country(parsed.get("issuing_country"))
    if issuing and len(issuing) != 2:
        issuing = None

    visa_type = _clean_str(parsed.get("visa_type") or parsed.get("visa_status"))
    if document_type.upper() == "VISA" and not visa_type:
        visa_type = _clean_str(parsed.get("document_class")) or "Visa"

    return IdentityProposal(
        given_names=given,
        surname=surname,
        full_name=full_name,
        date_of_birth=_normalize_date(parsed.get("date_of_birth") or parsed.get("dob")),
        nationality=_clean_str(parsed.get("nationality")),
        nationality_code=nationality_code,
        document_number=_clean_str(
            parsed.get("document_number") or parsed.get("passport_number") or parsed.get("visa_number"),
            max_len=100,
        ),
        expiry_date=_normalize_date(parsed.get("expiry_date") or parsed.get("expiration_date")),
        sex=_clean_str(parsed.get("sex") or parsed.get("gender"), max_len=1),
        place_of_birth=_clean_str(parsed.get("place_of_birth")),
        visa_type=visa_type,
        issuing_country=issuing,
    )


def proposal_to_form_fields(proposal: IdentityProposal, document_type: str) -> dict[str, str]:
    """Map extraction proposal onto worker onboarding form keys."""
    mapped: dict[str, str] = {}
    if proposal.given_names:
        mapped["legal_first_name"] = proposal.given_names
    if proposal.surname:
        mapped["legal_last_name"] = proposal.surname
    if proposal.nationality_code:
        mapped["country"] = proposal.nationality_code
    elif proposal.issuing_country:
        mapped["country"] = proposal.issuing_country
    if document_type.upper() == "PASSPORT":
        if proposal.document_number:
            mapped["passport_number"] = proposal.document_number
        if proposal.expiry_date:
            mapped["passport_expiry_date"] = proposal.expiry_date
    elif document_type.upper() == "VISA":
        if proposal.visa_type:
            mapped["visa_status"] = proposal.visa_type
        if proposal.expiry_date:
            mapped["visa_expiry_date"] = proposal.expiry_date
        if proposal.document_number and "passport_number" not in mapped:
            # Keep visa number visible in review payload only; form uses visa_status/expiry.
            mapped["visa_document_number"] = proposal.document_number
    # Informational fields for review UI (not all persist on worker today).
    if proposal.date_of_birth:
        mapped["date_of_birth"] = proposal.date_of_birth
    if proposal.nationality:
        mapped["nationality"] = proposal.nationality
    if proposal.full_name:
        mapped["full_name"] = proposal.full_name
    if proposal.sex:
        mapped["sex"] = proposal.sex
    if proposal.place_of_birth:
        mapped["place_of_birth"] = proposal.place_of_birth
    return mapped


def _label_value(text: str, labels: tuple[str, ...]) -> str | None:
    for label in labels:
        match = re.search(
            rf"{re.escape(label)}\s*[:\-]\s*([^\n\r;|]{{2,80}})",
            text,
            flags=re.IGNORECASE,
        )
        if match:
            return _clean_str(match.group(1))
    return None


def _extract_from_plain_text(text: str, *, document_type: str) -> IdentityProposal:
    given = _label_value(text, ("Given names", "Given name", "First name", "Forenames"))
    surname = _label_value(text, ("Surname", "Last name", "Family name"))
    full_name = _label_value(text, ("Full name", "Name"))
    nationality = _label_value(text, ("Nationality", "Nationality/Citizenship"))
    nationality_code = _label_value(text, ("Nationality code", "Country code", "Issuing country"))
    document_number = _label_value(
        text,
        ("Passport no", "Passport number", "Document number", "Visa number", "No."),
    )
    dob = _normalize_date(_label_value(text, ("Date of birth", "DOB", "Birth date")))
    labelled_expiry = _normalize_date(
        _label_value(text, ("Date of expiry", "Expiry date", "Expiration date", "Valid until"))
    )
    heuristic_expiry = _first_future_date(text)
    expiry = labelled_expiry or (heuristic_expiry.isoformat() if heuristic_expiry else None)
    visa_type = _label_value(text, ("Visa type", "Visa status", "Category"))
    code = None
    if nationality_code and len(nationality_code) == 2 and nationality_code.isalpha():
        code = nationality_code.upper()
    return IdentityProposal(
        given_names=given,
        surname=surname,
        full_name=full_name,
        date_of_birth=dob,
        nationality=nationality,
        nationality_code=code,
        document_number=document_number,
        expiry_date=expiry,
        visa_type=visa_type if document_type.upper() == "VISA" else None,
        issuing_country=code,
    )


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
