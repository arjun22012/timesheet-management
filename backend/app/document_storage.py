import hashlib
import re
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO

from fastapi import HTTPException, status

from app.config import Settings

ALLOWED_MIME = {
    "application/pdf": ".pdf",
    "image/jpeg": ".jpg",
    "image/png": ".png",
}


@dataclass(frozen=True)
class StoredDocument:
    object_key: str
    safe_filename: str
    detected_mime: str
    byte_size: int
    checksum_sha256: str
    path: Path


def sniff_mime(data: bytes) -> str | None:
    if data.startswith(b"%PDF-"):
        return "application/pdf"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    return None


def safe_filename(filename: str, extension: str) -> str:
    stem = Path(filename).stem[:100]
    normalized = re.sub(r"[^A-Za-z0-9._-]+", "_", stem).strip("._") or "document"
    return f"{normalized}{extension}"


def validate_and_store(
    stream: BinaryIO,
    original_filename: str,
    tenant_id: uuid.UUID,
    document_id: uuid.UUID,
    settings: Settings,
) -> StoredDocument:
    if settings.document_storage_backend != "local":
        raise HTTPException(
            status_code=status.HTTP_501_NOT_IMPLEMENTED,
            detail="Configured object-storage adapter is not available in this slice",
        )
    data = stream.read(settings.document_max_bytes + 1)
    if not data:
        raise HTTPException(status_code=422, detail="Uploaded file is empty")
    if len(data) > settings.document_max_bytes:
        raise HTTPException(status_code=413, detail="Uploaded file exceeds the 20 MB limit")

    detected_mime = sniff_mime(data)
    if detected_mime not in ALLOWED_MIME:
        raise HTTPException(status_code=415, detail="Only PDF, JPEG, and PNG files are accepted")
    if detected_mime == "application/pdf" and b"/Encrypt" in data:
        raise HTTPException(status_code=422, detail="Encrypted PDFs are not accepted")
    if data.startswith(b"MZ") or b"<script" in data[:4096].lower():
        raise HTTPException(status_code=422, detail="Executable or polyglot content was rejected")

    extension = ALLOWED_MIME[detected_mime]
    object_key = f"{tenant_id}/{document_id}{extension}"
    destination = settings.document_storage_path / object_key
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = destination.with_suffix(f"{destination.suffix}.tmp")
    temporary.write_bytes(data)
    temporary.replace(destination)
    return StoredDocument(
        object_key=object_key,
        safe_filename=safe_filename(original_filename, extension),
        detected_mime=detected_mime,
        byte_size=len(data),
        checksum_sha256=hashlib.sha256(data).hexdigest(),
        path=destination,
    )


def resolve_document_path(object_key: str, settings: Settings) -> Path:
    root = settings.document_storage_path.resolve()
    path = (root / object_key).resolve()
    if root not in path.parents:
        raise HTTPException(status_code=404, detail="Document not found")
    return path
