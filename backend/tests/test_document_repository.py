import uuid
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app.models import Tenant, User
from app.workforce_models import ExtractionJob
from tests.test_operational_onboarding import seed_tenant
from tests.test_workforce_documents import project_payload, setup_chain


def test_repository_company_routes_are_closed(client: TestClient, engine: Engine) -> None:
    seed_tenant(engine, "repository", "admin@repository.test")
    headers = {"X-User-Email": "admin@repository.test"}
    closed = [
        ("GET", "/api/v1/t/repository/document-categories"),
        ("POST", "/api/v1/t/repository/document-categories"),
        ("GET", "/api/v1/t/repository/retention-policies"),
        ("GET", "/api/v1/t/repository/documents"),
        ("POST", "/api/v1/t/repository/documents"),
        ("GET", "/api/v1/t/repository/disposal-jobs"),
        ("POST", "/api/v1/t/repository/legal-holds"),
    ]
    for method, path in closed:
        response = client.request(method, path, headers=headers)
        assert response.status_code == 404, path


def test_extraction_callback_authentication_and_tenant_binding(
    client: TestClient, engine: Engine
) -> None:
    seed_tenant(engine, "callback", "admin@callback.test")
    headers = {
        "X-User-Email": "admin@callback.test",
        "Idempotency-Key": "callback-chain",
    }
    client_id, implementation_id, vendor_id = setup_chain(client, headers, "callback")
    project = client.post(
        "/api/v1/t/callback/projects",
        json=project_payload(client_id, implementation_id, vendor_id),
        headers=headers,
    ).json()
    pdf = b"%PDF-1.4\ncallback\n%%EOF"
    uploaded = client.post(
        f"/api/v1/t/callback/projects/{project['id']}/documents",
        data={"document_type": "MSA"},
        files={"file": ("contract.pdf", pdf, "application/pdf")},
        headers=headers,
    )
    assert uploaded.status_code == 201, uploaded.text
    document_id = uploaded.json()["document"]["id"]
    with Session(engine) as db:
        tenant = db.scalar(select(Tenant).where(Tenant.slug == "callback"))
        admin = db.scalar(select(User).where(User.email == "admin@callback.test"))
        assert tenant is not None and admin is not None
        job = ExtractionJob(
            tenant_id=tenant.id,
            document_id=uuid.UUID(document_id),
            provider="local",
            status="QUEUED",
            created_by=admin.id,
        )
        db.add(job)
        db.commit()
        job_id = str(job.id)
        tenant_id = str(tenant.id)
    payload = {
        "job_id": job_id,
        "tenant_id": tenant_id,
        "status": "SUCCEEDED",
        "proposed_expiry_date": "2028-01-01",
        "confidence": "0.91",
    }
    denied = client.post("/internal/v1/extraction-callbacks/local", json=payload)
    assert denied.status_code == 401
    accepted = client.post(
        "/internal/v1/extraction-callbacks/local",
        json=payload,
        headers={"X-Extraction-Secret": "local-development-only"},
    )
    assert accepted.status_code == 200
    assert accepted.json()["status"] == "SUCCEEDED"

    migration = (
        Path(__file__).parents[1] / "migrations" / "versions" / "0004_document_repository.py"
    ).read_text(encoding="utf-8")
    assert migration.count("FORCE ROW LEVEL SECURITY") >= 1
    assert "client_documents" in migration
    assert "implementation_documents" in migration
    assert "vendor_documents" in migration
    assert "DEFERRABLE INITIALLY DEFERRED" in migration
