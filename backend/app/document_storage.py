"""Local and S3-compatible document storage (Neon Object Storage / AWS S3)."""

from __future__ import annotations

import hashlib
import os
import re
import tempfile
import uuid
from dataclasses import dataclass
from functools import lru_cache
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
    backend: str = "local"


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


def _read_and_validate(
    stream: BinaryIO,
    settings: Settings,
    *,
    allowed_mime: dict[str, str] | None = None,
    reject_detail: str | None = None,
) -> tuple[bytes, str, str]:
    data = stream.read(settings.document_max_bytes)
    if not data:
        raise HTTPException(status_code=422, detail="Uploaded file is empty")
    extra = stream.read(1)
    if extra or len(data) >= settings.document_max_bytes:
        raise HTTPException(status_code=413, detail="Uploaded file must be under 5 MB")

    allowed = allowed_mime or ALLOWED_MIME
    detected_mime = sniff_mime(data)
    if detected_mime not in allowed:
        raise HTTPException(
            status_code=415,
            detail=reject_detail
            or (
                "Only PDF files are accepted"
                if allowed == {"application/pdf": ".pdf"}
                else "Only PDF, JPEG, and PNG files are accepted"
            ),
        )
    if detected_mime == "application/pdf" and b"/Encrypt" in data:
        raise HTTPException(status_code=422, detail="Encrypted PDFs are not accepted")
    if data.startswith(b"MZ") or b"<script" in data[:4096].lower():
        raise HTTPException(status_code=422, detail="Executable or polyglot content was rejected")
    return data, detected_mime, allowed[detected_mime]


@lru_cache(maxsize=1)
def _s3_client_fingerprint(endpoint: str, region: str, access_key: str) -> str:
    return f"{endpoint}|{region}|{access_key}"


def _s3_client(settings: Settings):
    try:
        import boto3
        from botocore.config import Config
    except ImportError as error:  # pragma: no cover - dependency packaging
        raise HTTPException(
            status_code=status.HTTP_501_NOT_IMPLEMENTED,
            detail="S3 document storage requires the boto3 package",
        ) from error

    endpoint = (
        settings.document_s3_endpoint
        or os.getenv("AWS_ENDPOINT_URL_S3")
        or os.getenv("AWS_ENDPOINT_URL")
        or ""
    ).strip()
    region = (settings.document_s3_region or os.getenv("AWS_REGION") or "us-east-2").strip()
    access_key = (os.getenv("AWS_ACCESS_KEY_ID") or "").strip()
    secret_key = (os.getenv("AWS_SECRET_ACCESS_KEY") or "").strip()
    if not endpoint or not access_key or not secret_key:
        raise HTTPException(
            status_code=status.HTTP_501_NOT_IMPLEMENTED,
            detail="S3 document storage is missing endpoint or credentials",
        )
    _ = _s3_client_fingerprint(endpoint, region, access_key)
    return boto3.client(
        "s3",
        endpoint_url=endpoint,
        region_name=region,
        aws_access_key_id=access_key,
        aws_secret_access_key=secret_key,
        config=Config(s3={"addressing_style": "path"}, signature_version="s3v4"),
    )


def _s3_bucket(settings: Settings) -> str:
    bucket = (settings.document_s3_bucket or os.getenv("AWS_S3_BUCKET") or "").strip()
    if not bucket:
        raise HTTPException(
            status_code=status.HTTP_501_NOT_IMPLEMENTED,
            detail="WORKFORCE_DOCUMENT_S3_BUCKET is required for S3 document storage",
        )
    return bucket


def _write_temp(data: bytes, extension: str) -> Path:
    handle = tempfile.NamedTemporaryFile(prefix="gft-doc-", suffix=extension, delete=False)
    handle.write(data)
    handle.flush()
    handle.close()
    return Path(handle.name)


PDF_ONLY_MIME = {"application/pdf": ".pdf"}

VAULT_MIME_BY_SUFFIX = {
    ".pdf": "application/pdf",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".txt": "text/plain",
    ".csv": "text/csv",
    ".doc": "application/msword",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xls": "application/vnd.ms-excel",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}


def _vault_extension(filename: str) -> str:
    suffix = Path(filename).suffix.lower()
    if re.fullmatch(r"\.[a-z0-9]{1,8}", suffix or ""):
        return suffix
    return ".bin"


def store_vault_file(
    stream: BinaryIO,
    original_filename: str,
    tenant_id: uuid.UUID | None,
    membership_id: uuid.UUID,
    document_id: uuid.UUID,
    settings: Settings,
) -> StoredDocument:
    """Store a profile-vault file of any format, reusing the private storage backend."""
    data = stream.read(settings.document_max_bytes)
    if not data:
        raise HTTPException(status_code=422, detail="Uploaded file is empty")
    extra = stream.read(1)
    if extra or len(data) >= settings.document_max_bytes:
        raise HTTPException(status_code=413, detail="Uploaded file must be under 5 MB")
    if data.startswith(b"MZ") or b"<script" in data[:4096].lower():
        raise HTTPException(status_code=422, detail="Executable or polyglot content was rejected")

    extension = _vault_extension(original_filename)
    detected_mime = sniff_mime(data) or VAULT_MIME_BY_SUFFIX.get(extension, "application/octet-stream")
    folder = str(tenant_id) if tenant_id is not None else "students"
    object_key = f"vault/{folder}/{membership_id}/{document_id}{extension}"
    filename = safe_filename(original_filename, extension)
    checksum = hashlib.sha256(data).hexdigest()

    if settings.document_storage_backend == "local":
        destination = settings.document_storage_path / object_key
        destination.parent.mkdir(parents=True, exist_ok=True)
        temporary = destination.with_suffix(f"{destination.suffix}.tmp")
        temporary.write_bytes(data)
        temporary.replace(destination)
        return StoredDocument(
            object_key=object_key,
            safe_filename=filename,
            detected_mime=detected_mime,
            byte_size=len(data),
            checksum_sha256=checksum,
            path=destination,
            backend="local",
        )

    if settings.document_storage_backend == "s3":
        client = _s3_client(settings)
        bucket = _s3_bucket(settings)
        try:
            client.put_object(
                Bucket=bucket,
                Key=object_key,
                Body=data,
                ContentType=detected_mime,
                Metadata={"checksum-sha256": checksum, "safe-filename": filename[:180]},
            )
        except Exception as error:  # noqa: BLE001
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Object storage upload failed: {error}",
            ) from error
        local_path = _write_temp(data, extension)
        return StoredDocument(
            object_key=object_key,
            safe_filename=filename,
            detected_mime=detected_mime,
            byte_size=len(data),
            checksum_sha256=checksum,
            path=local_path,
            backend="s3",
        )

    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail="Configured object-storage adapter is not available in this slice",
    )


XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def store_xlsx_file(
    data: bytes,
    original_filename: str,
    object_key: str,
    settings: Settings,
) -> StoredDocument:
    """Store a private .xlsx file (template or filled timesheet)."""
    if not data:
        raise HTTPException(status_code=422, detail="Uploaded file is empty")
    if len(data) >= settings.document_max_bytes:
        raise HTTPException(status_code=413, detail="Uploaded file must be under 5 MB")
    if not data.startswith(b"PK"):
        raise HTTPException(status_code=422, detail="Upload an Excel .xlsx file")
    if data.startswith(b"MZ") or b"<script" in data[:4096].lower():
        raise HTTPException(status_code=422, detail="Executable or polyglot content was rejected")
    filename = safe_filename(original_filename, ".xlsx")
    checksum = hashlib.sha256(data).hexdigest()

    if settings.document_storage_backend == "local":
        destination = settings.document_storage_path / object_key
        destination.parent.mkdir(parents=True, exist_ok=True)
        temporary = destination.with_suffix(f"{destination.suffix}.tmp")
        temporary.write_bytes(data)
        temporary.replace(destination)
        return StoredDocument(
            object_key=object_key,
            safe_filename=filename,
            detected_mime=XLSX_MIME,
            byte_size=len(data),
            checksum_sha256=checksum,
            path=destination,
            backend="local",
        )

    if settings.document_storage_backend == "s3":
        client = _s3_client(settings)
        bucket = _s3_bucket(settings)
        try:
            client.put_object(
                Bucket=bucket,
                Key=object_key,
                Body=data,
                ContentType=XLSX_MIME,
                Metadata={"checksum-sha256": checksum, "safe-filename": filename[:180]},
            )
        except Exception as error:  # noqa: BLE001
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Object storage upload failed: {error}",
            ) from error
        local_path = _write_temp(data, ".xlsx")
        return StoredDocument(
            object_key=object_key,
            safe_filename=filename,
            detected_mime=XLSX_MIME,
            byte_size=len(data),
            checksum_sha256=checksum,
            path=local_path,
            backend="s3",
        )

    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail="Configured object-storage adapter is not available in this slice",
    )


def validate_and_store(
    stream: BinaryIO,
    original_filename: str,
    tenant_id: uuid.UUID,
    document_id: uuid.UUID,
    settings: Settings,
    *,
    allowed_mime: dict[str, str] | None = None,
    reject_detail: str | None = None,
) -> StoredDocument:
    data, detected_mime, extension = _read_and_validate(
        stream,
        settings,
        allowed_mime=allowed_mime,
        reject_detail=reject_detail,
    )
    object_key = f"{tenant_id}/{document_id}{extension}"
    filename = safe_filename(original_filename, extension)
    checksum = hashlib.sha256(data).hexdigest()

    if settings.document_storage_backend == "local":
        destination = settings.document_storage_path / object_key
        destination.parent.mkdir(parents=True, exist_ok=True)
        temporary = destination.with_suffix(f"{destination.suffix}.tmp")
        temporary.write_bytes(data)
        temporary.replace(destination)
        return StoredDocument(
            object_key=object_key,
            safe_filename=filename,
            detected_mime=detected_mime,
            byte_size=len(data),
            checksum_sha256=checksum,
            path=destination,
            backend="local",
        )

    if settings.document_storage_backend == "s3":
        client = _s3_client(settings)
        bucket = _s3_bucket(settings)
        try:
            client.put_object(
                Bucket=bucket,
                Key=object_key,
                Body=data,
                ContentType=detected_mime,
                Metadata={"checksum-sha256": checksum, "safe-filename": filename[:180]},
            )
        except Exception as error:  # noqa: BLE001
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Object storage upload failed: {error}",
            ) from error
        # Keep a local temp copy so extraction and FileResponse callers can use a Path.
        local_path = _write_temp(data, extension)
        return StoredDocument(
            object_key=object_key,
            safe_filename=filename,
            detected_mime=detected_mime,
            byte_size=len(data),
            checksum_sha256=checksum,
            path=local_path,
            backend="s3",
        )

    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail="Configured object-storage adapter is not available in this slice",
    )


def delete_object_key(object_key: str, settings: Settings) -> None:
    """Best-effort delete of a stored object (local file and/or S3 key)."""
    if settings.document_storage_backend == "s3":
        try:
            _s3_client(settings).delete_object(Bucket=_s3_bucket(settings), Key=object_key)
        except Exception:  # noqa: BLE001
            pass
        return
    try:
        resolve_document_path(object_key, settings).unlink(missing_ok=True)
    except Exception:  # noqa: BLE001
        pass


def discard_stored(stored: StoredDocument, settings: Settings) -> None:
    """Best-effort cleanup after a failed DB commit."""
    if stored.backend == "s3" or settings.document_storage_backend == "s3":
        try:
            _s3_client(settings).delete_object(Bucket=_s3_bucket(settings), Key=stored.object_key)
        except Exception:  # noqa: BLE001
            pass
    try:
        stored.path.unlink(missing_ok=True)
    except Exception:  # noqa: BLE001
        pass


def resolve_document_path(object_key: str, settings: Settings) -> Path:
    if settings.document_storage_backend == "local":
        root = settings.document_storage_path.resolve()
        path = (root / object_key).resolve()
        if root not in path.parents and path != root:
            raise HTTPException(status_code=404, detail="Document not found")
        if not path.is_file():
            raise HTTPException(status_code=404, detail="Document not found")
        return path

    if settings.document_storage_backend == "s3":
        client = _s3_client(settings)
        bucket = _s3_bucket(settings)
        extension = Path(object_key).suffix or ".bin"
        handle = tempfile.NamedTemporaryFile(prefix="gft-doc-", suffix=extension, delete=False)
        destination = Path(handle.name)
        handle.close()
        try:
            client.download_file(bucket, object_key, str(destination))
        except Exception as error:  # noqa: BLE001
            destination.unlink(missing_ok=True)
            raise HTTPException(status_code=404, detail="Document not found") from error
        return destination

    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail="Configured object-storage adapter is not available in this slice",
    )
