"""Person-scoped profile document vault."""

from __future__ import annotations

import uuid
from io import BytesIO

from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from app.models import Membership, MembershipStatus, User
from app.passwords import hash_password
from tests.test_operational_onboarding import seed_tenant


def _add_member(engine: Engine, tenant_id: uuid.UUID, email: str, role: str, name: str) -> uuid.UUID:
    with Session(engine) as db:
        user = User(email=email, display_name=name, password_hash=hash_password("ValidPass-12!"))
        db.add(user)
        db.flush()
        membership = Membership(
            user_id=user.id,
            tenant_id=tenant_id,
            role=role,
            status=MembershipStatus.ACTIVE,
        )
        db.add(membership)
        db.commit()
        return membership.id


def _tenant_id(engine: Engine, slug: str) -> uuid.UUID:
    from app.models import Tenant

    with Session(engine) as db:
        tenant = db.query(Tenant).filter(Tenant.slug == slug).one()
        return tenant.id


PDF = b"%PDF-1.4\nvault resume\n%%EOF"
TEXT = b"bank details copy\n"


def test_admin_uploads_vault_docs_and_owner_can_download(
    client: TestClient, engine: Engine
) -> None:
    seed_tenant(engine, "vault-co", "admin@vault-co.example")
    tenant_id = _tenant_id(engine, "vault-co")
    consultant_id = _add_member(
        engine, tenant_id, "casey@vault-co.example", "WORKER", "Casey Consultant"
    )
    other_id = _add_member(engine, tenant_id, "other@vault-co.example", "WORKER", "Other Worker")
    admin = {"X-User-Email": "admin@vault-co.example"}
    consultant = {"X-User-Email": "casey@vault-co.example"}
    other = {"X-User-Email": "other@vault-co.example"}

    resume = client.post(
        f"/api/v1/t/vault-co/staff/{consultant_id}/vault-documents",
        data={"document_type": "Resume"},
        files={"file": ("resume.pdf", BytesIO(PDF), "application/pdf")},
        headers=admin,
    )
    assert resume.status_code == 201, resume.text
    body = resume.json()
    assert body["document_type"] == "Resume"
    assert body["expiry_date"] is None
    assert body["uploaded_by_name"]
    assert body["membership_id"] == str(consultant_id)

    missing_expiry = client.post(
        f"/api/v1/t/vault-co/staff/{consultant_id}/vault-documents",
        data={"document_type": "Passport"},
        files={"file": ("passport.pdf", BytesIO(PDF), "application/pdf")},
        headers=admin,
    )
    assert missing_expiry.status_code == 422

    passport = client.post(
        f"/api/v1/t/vault-co/staff/{consultant_id}/vault-documents",
        data={"document_type": "Passport", "expiry_date": "2028-12-31"},
        files={"file": ("passport.pdf", BytesIO(PDF), "application/pdf")},
        headers=admin,
    )
    assert passport.status_code == 201, passport.text
    assert passport.json()["expiry_date"] == "2028-12-31"

    bank = client.post(
        f"/api/v1/t/vault-co/staff/{consultant_id}/vault-documents",
        data={"document_type": "Bank copy (bank details)"},
        files={"file": ("bank.txt", BytesIO(TEXT), "text/plain")},
        headers=admin,
    )
    assert bank.status_code == 201, bank.text
    assert bank.json()["detected_mime"] == "text/plain"

    listed = client.get("/api/v1/t/vault-co/me/vault-documents", headers=consultant)
    assert listed.status_code == 200, listed.text
    types = {row["document_type"] for row in listed.json()}
    assert types == {"Resume", "Passport", "Bank copy (bank details)"}

    download = client.get(
        f"/api/v1/t/vault-co/me/vault-documents/{resume.json()['id']}/download",
        headers=consultant,
    )
    assert download.status_code == 200, download.text
    assert download.content.startswith(b"%PDF-")
    assert "private" in download.headers.get("cache-control", "")

    preview = client.get(
        f"/api/v1/t/vault-co/me/vault-documents/{resume.json()['id']}/download?inline=true",
        headers=consultant,
    )
    assert preview.status_code == 200
    assert "inline" in preview.headers.get("content-disposition", "").lower()

    denied_list = client.get(
        f"/api/v1/t/vault-co/staff/{consultant_id}/vault-documents",
        headers=other,
    )
    assert denied_list.status_code == 403

    denied_download = client.get(
        f"/api/v1/t/vault-co/staff/{consultant_id}/vault-documents/{resume.json()['id']}/download",
        headers=other,
    )
    assert denied_download.status_code == 403

    own_other = client.get("/api/v1/t/vault-co/me/vault-documents", headers=other)
    assert own_other.status_code == 200
    assert own_other.json() == []

    worker_upload = client.post(
        "/api/v1/t/vault-co/me/vault-documents",
        data={"document_type": "Resume"},
        files={"file": ("resume.pdf", BytesIO(PDF), "application/pdf")},
        headers=consultant,
    )
    assert worker_upload.status_code == 403

    admin_list = client.get(
        f"/api/v1/t/vault-co/staff/{consultant_id}/vault-documents",
        headers=admin,
    )
    assert admin_list.status_code == 200
    assert len(admin_list.json()) == 3

    deleted = client.delete(
        f"/api/v1/t/vault-co/staff/{consultant_id}/vault-documents/{bank.json()['id']}",
        headers=admin,
    )
    assert deleted.status_code == 204
    remaining = client.get("/api/v1/t/vault-co/me/vault-documents", headers=consultant)
    assert {row["document_type"] for row in remaining.json()} == {"Resume", "Passport"}
    _ = other_id


def test_vault_stays_inside_the_company(client: TestClient, engine: Engine) -> None:
    seed_tenant(engine, "vault-a", "admin@vault-a.example")
    seed_tenant(engine, "vault-b", "admin@vault-b.example")
    tenant_id = _tenant_id(engine, "vault-a")
    consultant_id = _add_member(
        engine, tenant_id, "casey@vault-a.example", "WORKER", "Casey Consultant"
    )
    uploaded = client.post(
        f"/api/v1/t/vault-a/staff/{consultant_id}/vault-documents",
        data={"document_type": "NDA"},
        files={"file": ("nda.pdf", BytesIO(PDF), "application/pdf")},
        headers={"X-User-Email": "admin@vault-a.example"},
    )
    assert uploaded.status_code == 201, uploaded.text
    denied = client.get(
        f"/api/v1/t/vault-a/staff/{consultant_id}/vault-documents",
        headers={"X-User-Email": "admin@vault-b.example"},
    )
    assert denied.status_code in {403, 404}


def test_invalid_vault_type_is_rejected(client: TestClient, engine: Engine) -> None:
    seed_tenant(engine, "vault-type", "admin@vault-type.example")
    tenant_id = _tenant_id(engine, "vault-type")
    consultant_id = _add_member(
        engine, tenant_id, "casey@vault-type.example", "WORKER", "Casey Consultant"
    )
    rejected = client.post(
        f"/api/v1/t/vault-type/staff/{consultant_id}/vault-documents",
        data={"document_type": "OTHER_CONTRACT"},
        files={"file": ("notes.pdf", BytesIO(PDF), "application/pdf")},
        headers={"X-User-Email": "admin@vault-type.example"},
    )
    assert rejected.status_code == 422
