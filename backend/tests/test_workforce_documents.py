import hashlib
import uuid
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app.models import Membership, MembershipStatus, User
from app.workforce_models import Document, ProjectDocument, WorkerDocument
from tests.test_operational_onboarding import (
    client_payload,
    implementation_payload,
    seed_tenant,
    vendor_payload,
)


def worker_payload() -> dict[str, object]:
    return {
        "employee_number": "EMP100",
        "legal_first_name": "Avery",
        "legal_last_name": "Engineer",
        "preferred_name": "Avery",
        "work_email": "avery@worker.co.uk",
        "phone": "+442071234590",
        "technology_skills": ["Python", "React"],
        "university": "Example University",
        "status": "ACTIVE",
        "address_line1": "40 Private Street",
        "address_line2": "",
        "city": "London",
        "region": "London",
        "postal_code": "SE1 2AA",
        "country": "GB",
        "passport_number": "SYNTHETIC-P123456",
        "visa_status": "Skilled Worker",
        "visa_expiry_date": None,
    }


def project_payload(client_id: str, implementation_id: str, vendor_id: str) -> dict[str, object]:
    return {
        "client_id": client_id,
        "implementation_id": implementation_id,
        "vendor_id": vendor_id,
        "code": "PROJECT1",
        "name": "Secure Workforce Project",
        "description": "Synthetic project for secure workforce testing.",
        "technology_stack": ["Python", "PostgreSQL"],
        "status": "ACTIVE",
        "start_date": "2026-02-01",
        "end_date": "2026-12-01",
        "location_type": "HYBRID",
        "location_city": "London",
        "location_country": "GB",
        "manager_name": "Morgan Manager",
        "manager_email": "morgan@manager.co.uk",
        "manager_phone": "+442071234591",
    }


def setup_chain(
    client: TestClient,
    headers: dict[str, str],
    tenant_slug: str = "workforce",
) -> tuple[str, str, str]:
    created_client = client.post(
        f"/api/v1/t/{tenant_slug}/clients",
        json=client_payload("WFCLIENT"),
        headers=headers,
    ).json()
    implementation = client.post(
        f"/api/v1/t/{tenant_slug}/implementations",
        json=implementation_payload(created_client["id"]),
        headers=headers,
    ).json()
    vendor = client.post(
        f"/api/v1/t/{tenant_slug}/vendors",
        json=vendor_payload(created_client["id"], implementation["id"]),
        headers=headers,
    ).json()
    return created_client["id"], implementation["id"], vendor["id"]


def test_worker_private_authorization_project_mapping_and_secure_upload(
    client: TestClient, engine: Engine
) -> None:
    seed_tenant(engine, "workforce", "admin@workforce.co.uk")
    with Session(engine) as db:
        tenant_membership = db.scalar(
            select(Membership).join(User).where(User.email == "admin@workforce.co.uk")
        )
        assert tenant_membership is not None
        operations_user = User(email="operations@workforce.co.uk", display_name="Operations")
        db.add(operations_user)
        db.flush()
        db.add(
            Membership(
                tenant_id=tenant_membership.tenant_id,
                user_id=operations_user.id,
                role="OPERATIONS_MANAGER",
                status=MembershipStatus.ACTIVE,
            )
        )
        db.commit()

    headers = {
        "X-User-Email": "admin@workforce.co.uk",
        "Idempotency-Key": "workforce-sequence",
    }
    client_id, implementation_id, vendor_id = setup_chain(client, headers)
    worker = client.post(
        "/api/v1/t/workforce/workers",
        json=worker_payload(),
        headers=headers,
    )
    assert worker.status_code == 201
    worker_id = worker.json()["id"]
    assert "passport_number" not in worker.json()

    forbidden_private = client.get(
        f"/api/v1/t/workforce/workers/{worker_id}/private",
        headers={"X-User-Email": "operations@workforce.co.uk"},
    )
    assert forbidden_private.status_code == 403
    private = client.get(
        f"/api/v1/t/workforce/workers/{worker_id}/private",
        headers={"X-User-Email": "admin@workforce.co.uk"},
    )
    assert private.status_code == 200
    assert private.json()["passport_number"] == "SYNTHETIC-P123456"

    project = client.post(
        "/api/v1/t/workforce/projects",
        json=project_payload(client_id, implementation_id, vendor_id),
        headers=headers,
    )
    assert project.status_code == 201
    project_id = project.json()["id"]
    assignment = client.post(
        "/api/v1/t/workforce/worker-project-assignments",
        json={
            "worker_id": worker_id,
            "project_id": project_id,
            "role_title": "Software Engineer",
            "start_date": "2026-02-01",
            "end_date": "2026-12-01",
        },
        headers={"X-User-Email": "admin@workforce.co.uk"},
    )
    assert assignment.status_code == 201
    assert assignment.json()["vendor_id"] == vendor_id

    seed_tenant(engine, "other-workforce", "admin@other-workforce.co.uk")
    cross_tenant_project = client.post(
        "/api/v1/t/other-workforce/projects",
        json=project_payload(client_id, implementation_id, vendor_id),
        headers={
            "X-User-Email": "admin@other-workforce.co.uk",
            "Idempotency-Key": "cross-tenant-project",
        },
    )
    assert cross_tenant_project.status_code == 404

    pdf = b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF"
    uploaded = client.post(
        f"/api/v1/t/workforce/workers/{worker_id}/documents",
        data={"document_type": "VISA"},
        files={"file": ("visa.txt", pdf, "text/plain")},
        headers={"X-User-Email": "admin@workforce.co.uk"},
    )
    assert uploaded.status_code == 201
    result = uploaded.json()
    assert result["document"]["detected_mime"] == "application/pdf"
    assert result["document"]["checksum_sha256"] == hashlib.sha256(pdf).hexdigest()
    assert result["extraction"]["status"] == "MANUAL_REVIEW"
    assert result["extraction"]["requires_manual_review"] is True
    assert DecimalLike(result["extraction"]["confidence"]) == 0
    assert result["extraction"].get("proposed_fields") in (None, {})

    confirmed = client.post(
        f"/api/v1/t/workforce/documents/{result['document']['id']}/extraction/confirm",
        json={
            "expiry_date": "2028-12-31",
            "review_reason": "Checked against source",
            "applied_fields": {"visa_status": "Skilled Worker"},
        },
        headers={"X-User-Email": "admin@workforce.co.uk"},
    )
    assert confirmed.status_code == 200
    assert confirmed.json()["status"] == "CONFIRMED"
    private_after = client.get(
        f"/api/v1/t/workforce/workers/{worker_id}/private",
        headers={"X-User-Email": "admin@workforce.co.uk"},
    )
    assert private_after.status_code == 200
    assert private_after.json()["visa_expiry_date"] == "2028-12-31"
    assert private_after.json()["visa_status"] == "Skilled Worker"

    labeled = (
        b"%PDF-1.4\n"
        b"Passport number: P998877\n"
        b"Given names: Casey\n"
        b"Surname: Traveller\n"
        b"Nationality code: GB\n"
        b"Date of expiry: 2031-08-20\n"
        b"Date of birth: 1991-03-04\n"
        b"%%EOF"
    )
    scanned = client.post(
        "/api/v1/t/workforce/identity-scans",
        data={"document_type": "PASSPORT"},
        files={"file": ("passport-scan.pdf", labeled, "application/pdf")},
        headers={"X-User-Email": "admin@workforce.co.uk"},
    )
    assert scanned.status_code == 201, scanned.text
    scan = scanned.json()
    assert scan["document"]["status"] == "AWAITING_OWNER"
    fields = scan["extraction"]["proposed_fields"]
    assert fields["legal_first_name"] == "Casey"
    assert fields["legal_last_name"] == "Traveller"
    assert fields["passport_number"] == "P998877"
    assert fields["passport_expiry_date"] == "2031-08-20"
    assert fields["country"] == "GB"
    assert fields["date_of_birth"] == "1991-03-04"

    attached = client.post(
        f"/api/v1/t/workforce/workers/{worker_id}/documents/{scan['document']['id']}/attach",
        headers={"X-User-Email": "admin@workforce.co.uk"},
    )
    assert attached.status_code == 200
    assert attached.json()["status"] == "PENDING_REVIEW"
    confirm_scan = client.post(
        f"/api/v1/t/workforce/documents/{scan['document']['id']}/extraction/confirm",
        json={
            "expiry_date": "2031-08-20",
            "review_reason": "Fields reviewed against passport photo",
            "applied_fields": {
                "legal_first_name": "Casey",
                "legal_last_name": "Traveller",
                "passport_number": "P998877",
                "passport_expiry_date": "2031-08-20",
                "country": "GB",
            },
        },
        headers={"X-User-Email": "admin@workforce.co.uk"},
    )
    assert confirm_scan.status_code == 200
    worker_after = client.get(
        "/api/v1/t/workforce/workers",
        headers={"X-User-Email": "admin@workforce.co.uk"},
    )
    assert worker_after.status_code == 200
    updated = next(item for item in worker_after.json() if item["id"] == worker_id)
    assert updated["legal_first_name"] == "Casey"
    assert updated["legal_last_name"] == "Traveller"

    png = b"\x89PNG\r\n\x1a\nsynthetic"
    contract = client.post(
        f"/api/v1/t/workforce/projects/{project_id}/documents",
        data={"document_type": "MSA"},
        files={"file": ("msa.png", png, "image/png")},
        headers={"X-User-Email": "admin@workforce.co.uk"},
    )
    assert contract.status_code == 201
    listed = client.get(
        f"/api/v1/t/workforce/projects/{project_id}/documents",
        headers={"X-User-Email": "admin@workforce.co.uk"},
    )
    assert listed.status_code == 200, listed.text
    assert any(
        row["original_filename"] == "msa.png" and row["can_open"]
        for row in listed.json()["documents"]
    )

    rejected = client.post(
        f"/api/v1/t/workforce/projects/{project_id}/documents",
        data={"document_type": "PO"},
        files={"file": ("po.pdf", b"not a real pdf", "application/pdf")},
        headers={"X-User-Email": "admin@workforce.co.uk"},
    )
    assert rejected.status_code == 415

    with Session(engine) as db:
        assert db.scalar(
            select(WorkerDocument).where(WorkerDocument.worker_id == uuid.UUID(worker_id))
        )
        assert db.scalar(
            select(ProjectDocument).where(ProjectDocument.project_id == uuid.UUID(project_id))
        )
        assert len(db.scalars(select(Document)).all()) == 3

    migration = (
        Path(__file__).parents[1]
        / "migrations"
        / "versions"
        / "0003_workforce_projects_documents.py"
    ).read_text(encoding="utf-8")
    assert "FORCE ROW LEVEL SECURITY" in migration
    assert "DEFERRABLE INITIALLY DEFERRED" in migration
    assert "pg_advisory_xact_lock" in migration


def test_worker_patch_updates_public_and_private_fields(
    client: TestClient, engine: Engine
) -> None:
    seed_tenant(engine, "workforce-patch", "admin@workforce-patch.co.uk")
    headers = {
        "X-User-Email": "admin@workforce-patch.co.uk",
        "Idempotency-Key": "workforce-patch-create",
    }
    created = client.post(
        "/api/v1/t/workforce-patch/workers",
        json=worker_payload(),
        headers=headers,
    )
    assert created.status_code == 201
    worker_id = created.json()["id"]

    updated = client.patch(
        f"/api/v1/t/workforce-patch/workers/{worker_id}",
        json={
            "preferred_name": "Ave",
            "city": "New York",
            "region": "NY",
            "postal_code": "10001",
            "country": "US",
        },
        headers={"X-User-Email": "admin@workforce-patch.co.uk"},
    )
    assert updated.status_code == 200
    body = updated.json()
    assert body["preferred_name"] == "Ave"
    assert body["status"] == "ACTIVE"

    private = client.get(
        f"/api/v1/t/workforce-patch/workers/{worker_id}/private",
        headers={"X-User-Email": "admin@workforce-patch.co.uk"},
    )
    assert private.status_code == 200
    assert private.json()["city"] == "New York"
    assert private.json()["region"] == "NY"
    assert private.json()["postal_code"] == "10001"
    assert private.json()["country"] == "US"

    blocked = client.patch(
        f"/api/v1/t/workforce-patch/workers/{worker_id}",
        json={"status": "INACTIVE"},
        headers={"X-User-Email": "admin@workforce-patch.co.uk"},
    )
    assert blocked.status_code == 422
    assert "Active consultants cannot change status" in blocked.json()["detail"]

    deleted = client.delete(
        f"/api/v1/t/workforce-patch/workers/{worker_id}",
        headers={"X-User-Email": "admin@workforce-patch.co.uk"},
    )
    assert deleted.status_code == 204
    listed = client.get(
        "/api/v1/t/workforce-patch/workers",
        headers={"X-User-Email": "admin@workforce-patch.co.uk"},
    )
    assert listed.status_code == 200
    match = next(item for item in listed.json() if item["id"] == worker_id)
    assert match["status"] == "INACTIVE"


def DecimalLike(value: str | float) -> float:
    return float(value)


def test_worker_minimal_draft_create_usa_defaults(
    client: TestClient, engine: Engine
) -> None:
    """Worker create needs only identity fields; unknown address and travel details stay empty."""
    seed_tenant(engine, "worker-min", "admin@worker-min.example")
    created = client.post(
        "/api/v1/t/worker-min/workers",
        json={
            "employee_number": "E100",
            "legal_first_name": "Sam",
            "legal_last_name": "Draft",
            "work_email": "sam.draft@example.com",
        },
        headers={
            "X-User-Email": "admin@worker-min.example",
            "Idempotency-Key": "worker-min-create",
        },
    )
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["status"] == "DRAFT"
    assert body["technology_skills"] == ["General"]
    worker_id = body["id"]

    private = client.get(
        f"/api/v1/t/worker-min/workers/{worker_id}/private",
        headers={"X-User-Email": "admin@worker-min.example"},
    )
    assert private.status_code == 200, private.text
    priv = private.json()
    assert priv["country"] == ""
    assert priv["city"] == ""
    assert priv["postal_code"] == ""
    assert priv["passport_number"] == ""
    assert priv["visa_status"] == ""
    assert priv["address_line1"] == ""
