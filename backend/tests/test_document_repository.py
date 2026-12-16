import hashlib
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app.models import Tenant
from app.workforce_models import DocumentVersion, LegalHold
from tests.test_operational_onboarding import seed_tenant
from tests.test_workforce_documents import project_payload, setup_chain


def test_repository_versioning_tenant_ownership_and_governance(
    client: TestClient, engine: Engine
) -> None:
    seed_tenant(engine, "repository", "admin@repository.test")
    headers = {
        "X-User-Email": "admin@repository.test",
        "Idempotency-Key": "repository-chain",
    }
    client_id, implementation_id, vendor_id = setup_chain(client, headers, "repository")
    project = client.post(
        "/api/v1/t/repository/projects",
        json=project_payload(client_id, implementation_id, vendor_id),
        headers=headers,
    )
    assert project.status_code == 201
    project_id = project.json()["id"]

    category = client.post(
        "/api/v1/t/repository/document-categories",
        json={
            "name": "Purchase orders",
            "allowed_document_types": ["PO"],
            "expiry_required": True,
            "sensitivity": "CONFIDENTIAL",
        },
        headers=headers,
    )
    assert category.status_code == 201
    policy = client.post(
        "/api/v1/t/repository/retention-policies",
        json={
            "category_id": category.json()["id"],
            "name": "Delete after seven years",
            "retention_days": 2557,
            "disposal_action": "DELETE",
            "review_required": True,
        },
        headers=headers,
    )
    assert policy.status_code == 201

    pdf_v1 = b"%PDF-1.4\nrepository version one\n%%EOF"
    missing_expiry = client.post(
        "/api/v1/t/repository/documents",
        data={
            "category_id": category.json()["id"],
            "document_type": "PO",
            "title": "PO 2026-001",
            "owner_type": "PROJECT",
            "owner_id": project_id,
        },
        files={"file": ("po.pdf", pdf_v1, "text/plain")},
        headers=headers,
    )
    assert missing_expiry.status_code == 422

    uploaded = client.post(
        "/api/v1/t/repository/documents",
        data={
            "category_id": category.json()["id"],
            "retention_policy_id": policy.json()["id"],
            "document_type": "PO",
            "title": "PO 2026-001",
            "description": "Synthetic purchase order",
            "expiration_date": "2027-12-31",
            "owner_type": "PROJECT",
            "owner_id": project_id,
            "metadata_json": '{"purchase_order_number":"2026-001"}',
        },
        files={"file": ("po.txt", pdf_v1, "text/plain")},
        headers=headers,
    )
    assert uploaded.status_code == 201
    document_id = uploaded.json()["id"]
    assert uploaded.json()["metadata_json"]["purchase_order_number"] == "2026-001"
    edited = client.patch(
        f"/api/v1/t/repository/documents/{document_id}",
        json={
            "title": "PO 2026-001 revised",
            "description": "Edited purchase order title",
            "expiration_date": "2028-01-15",
        },
        headers=headers,
    )
    assert edited.status_code == 200, edited.text
    assert edited.json()["title"] == "PO 2026-001 revised"
    assert edited.json()["description"] == "Edited purchase order title"

    pdf_v2 = b"%PDF-1.4\nrepository version two\n%%EOF"
    replacement = client.post(
        f"/api/v1/t/repository/documents/{document_id}/replace",
        files={"file": ("po-v2.pdf", pdf_v2, "application/pdf")},
        headers=headers,
    )
    assert replacement.status_code == 200
    assert replacement.json()["version_number"] == 2
    assert replacement.json()["checksum_sha256"] == hashlib.sha256(pdf_v2).hexdigest()
    versions = client.get(
        f"/api/v1/t/repository/documents/{document_id}/versions",
        headers=headers,
    )
    assert [item["version_number"] for item in versions.json()] == [2, 1]

    hold = client.post(
        "/api/v1/t/repository/legal-holds",
        json={
            "document_id": document_id,
            "reason": "Active litigation preservation",
            "authority": "CASE-SYNTHETIC-1",
        },
        headers=headers,
    )
    assert hold.status_code == 201
    blocked = client.post(
        "/api/v1/t/repository/disposal-jobs",
        json={"document_id": document_id, "reason": "Retention period elapsed"},
        headers=headers,
    )
    assert blocked.status_code == 201
    assert blocked.json()["status"] == "BLOCKED"
    released = client.post(
        f"/api/v1/t/repository/legal-holds/{hold.json()['id']}/release",
        json={"reason": "Matter closed and release authorized"},
        headers=headers,
    )
    assert released.status_code == 200
    pending = client.post(
        "/api/v1/t/repository/disposal-jobs",
        json={"document_id": document_id, "reason": "Approved retention disposal"},
        headers=headers,
    )
    assert pending.json()["status"] == "PENDING_APPROVAL"

    extraction = client.get(
        f"/api/v1/t/repository/documents/{document_id}/extractions",
        headers=headers,
    )
    assert extraction.json()[0]["status"] == "MANUAL_REVIEW"
    retried = client.post(
        f"/api/v1/t/repository/documents/{document_id}/extractions/retry",
        headers=headers,
    )
    assert retried.json()["attempts"] == 2

    seed_tenant(engine, "repository-other", "admin@repository-other.test")
    cross_tenant = client.post(
        "/api/v1/t/repository-other/documents",
        data={
            "category_id": category.json()["id"],
            "document_type": "PO",
            "title": "Cross tenant attempt",
            "expiration_date": "2027-12-31",
            "owner_type": "PROJECT",
            "owner_id": project_id,
        },
        files={"file": ("cross.pdf", pdf_v1, "application/pdf")},
        headers={"X-User-Email": "admin@repository-other.test"},
    )
    assert cross_tenant.status_code in {404, 422}

    with Session(engine) as db:
        tenant = db.scalar(select(Tenant).where(Tenant.slug == "repository"))
        assert tenant is not None
        assert len(db.scalars(select(DocumentVersion)).all()) == 2
        assert db.scalar(
            select(LegalHold).where(
                LegalHold.tenant_id == tenant.id,
                LegalHold.active.is_(False),
            )
        )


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
    category = client.post(
        "/api/v1/t/callback/document-categories",
        json={
            "name": "Contracts",
            "allowed_document_types": ["MSA"],
            "expiry_required": False,
            "sensitivity": "CONFIDENTIAL",
        },
        headers=headers,
    ).json()
    pdf = b"%PDF-1.4\ncallback\n%%EOF"
    document = client.post(
        "/api/v1/t/callback/documents",
        data={
            "category_id": category["id"],
            "document_type": "MSA",
            "title": "Callback test",
            "owner_type": "PROJECT",
            "owner_id": project["id"],
        },
        files={"file": ("contract.pdf", pdf, "application/pdf")},
        headers=headers,
    ).json()
    job = client.get(
        f"/api/v1/t/callback/documents/{document['id']}/extractions",
        headers=headers,
    ).json()[0]
    with Session(engine) as db:
        tenant = db.scalar(select(Tenant).where(Tenant.slug == "callback"))
        assert tenant is not None
        tenant_id = str(tenant.id)
    payload = {
        "job_id": job["id"],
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
