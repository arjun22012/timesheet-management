"""S3 document storage adapter coverage with a stubbed boto3 client."""

from __future__ import annotations

import io
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.config import Settings
from app.document_storage import discard_stored, resolve_document_path, validate_and_store


PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc\xf8\x0f\x00"
    b"\x00\x01\x01\x00\x05\x18\xd8N\x00\x00\x00\x00IEND\xaeB`\x82"
)


class FakeS3:
    def __init__(self) -> None:
        self.objects: dict[tuple[str, str], bytes] = {}

    def put_object(self, *, Bucket: str, Key: str, Body: bytes, **_: object) -> None:
        self.objects[(Bucket, Key)] = Body

    def download_file(self, bucket: str, key: str, filename: str) -> None:
        data = self.objects[(bucket, key)]
        Path(filename).write_bytes(data)

    def delete_object(self, *, Bucket: str, Key: str) -> None:
        self.objects.pop((Bucket, Key), None)


def test_s3_validate_store_resolve_and_discard(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    fake = FakeS3()
    settings = Settings(
        environment="test",
        database_url="sqlite+psycopg://",
        document_storage_backend="s3",
        document_s3_bucket="uploads",
        document_s3_endpoint="https://example.invalid",
        document_s3_region="us-east-2",
        document_storage_path=tmp_path,
        mail_backend="file",
        mail_outbox_path=tmp_path / "mail",
        session_secret="x" * 40,
        extraction_callback_secret="y" * 40,
        super_admin_password="Strong-Test-Password-2026!",
    )
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "test")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "test")
    monkeypatch.setattr("app.document_storage._s3_client", lambda _settings: fake)

    tenant_id = uuid4()
    document_id = uuid4()
    stored = validate_and_store(io.BytesIO(PNG), "passport.png", tenant_id, document_id, settings)
    assert stored.backend == "s3"
    assert stored.detected_mime == "image/png"
    assert stored.path.exists()
    assert ( "uploads", stored.object_key) in fake.objects

    resolved = resolve_document_path(stored.object_key, settings)
    assert resolved.read_bytes() == PNG
    resolved.unlink(missing_ok=True)

    discard_stored(stored, settings)
    assert ("uploads", stored.object_key) not in fake.objects


def test_rejects_files_5mb_or_larger(tmp_path: Path) -> None:
    from fastapi import HTTPException

    settings = Settings(
        environment="test",
        database_url="sqlite+psycopg://",
        document_storage_backend="local",
        document_storage_path=tmp_path,
        mail_backend="file",
        mail_outbox_path=tmp_path / "mail",
        session_secret="x" * 40,
        extraction_callback_secret="y" * 40,
        super_admin_password="Strong-Test-Password-2026!",
    )
    too_big = b"%PDF-1.4\n" + (b"a" * (5 * 1024 * 1024))
    try:
        validate_and_store(io.BytesIO(too_big), "big.pdf", uuid4(), uuid4(), settings)
        raise AssertionError("expected 5 MB rejection")
    except HTTPException as error:
        assert error.status_code == 413
        assert "under 5 MB" in str(error.detail)
