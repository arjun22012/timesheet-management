"""Who can see passport, visa and home address details."""

from __future__ import annotations

import uuid
from io import BytesIO

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app.models import Membership, MembershipStatus, TenantRole
from app.permissions import (
    ALL_PERMISSIONS,
    PERMISSION_DEFINITIONS,
    PRIVATE_DETAILS_PERMISSION,
    membership_permissions,
)
from app.roles import ensure_system_roles
from tests.test_operational_onboarding import seed_tenant
from tests.test_person_vault import _add_member, _tenant_id
from tests.test_platform_people import PASSWORD, PLATFORM, _company, _invite
from tests.test_workforce_documents import worker_payload

PDF = b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF"
PASSPORT_PDF = (
    b"%PDF-1.4\nPassport number: P998877\nGiven names: Casey\nSurname: Traveller\n"
    b"Nationality code: GB\nDate of expiry: 2031-08-20\n%%EOF"
)
PHOTO_ID = "Photo ID (Driving license / State ID)"
PRIVATE_VAULT_TYPES = ("Passport", "Visa copy", PHOTO_ID, "I9", "Work authorization")
WIDE_PERMISSIONS = [
    "users.manage",
    "workforce.read",
    "workforce.manage",
    "workforce.documents",
    "documents.read",
    "documents.upload",
    "documents.governance",
    "documents.verify",
]


class Company:
    def __init__(self, client: TestClient, engine: Engine, slug: str) -> None:
        self.client = client
        self.engine = engine
        self.slug = slug
        self.api = f"/api/v1/t/{slug}"
        seed_tenant(engine, slug, f"admin@{slug}.example")
        self.tenant_id = _tenant_id(engine, slug)
        self.admin = {"X-User-Email": f"admin@{slug}.example"}

    def member(self, name: str, role: str) -> tuple[uuid.UUID, dict[str, str]]:
        email = f"{name}@{self.slug}.example"
        membership_id = _add_member(self.engine, self.tenant_id, email, role, name.title())
        return membership_id, {"X-User-Email": email}

    def custom_member(
        self, name: str, permissions: list[str], code: str | None = None, role: str = "CUSTOM"
    ) -> tuple[uuid.UUID, dict[str, str]]:
        membership_id, headers = self.member(name, role)
        code = code or f"ROLE_{name.upper()}"
        with Session(self.engine) as db:
            row = db.scalar(
                select(TenantRole).where(
                    TenantRole.tenant_id == self.tenant_id, TenantRole.code == code
                )
            )
            if row is None:
                row = TenantRole(
                    tenant_id=self.tenant_id, code=code, display_name=name.title(), base_role=role
                )
                db.add(row)
            row.permissions = permissions
            db.flush()
            db.get(Membership, membership_id).custom_role_id = row.id
            db.commit()
        return membership_id, headers

    def worker(self, email: str = "avery@worker.example", number: str = "EMP100") -> str:
        created = self.client.post(
            f"{self.api}/workers",
            json={**worker_payload(), "work_email": email, "employee_number": number},
            headers={**self.admin, "Idempotency-Key": f"worker-{self.slug}-{number}"},
        )
        assert created.status_code == 201, created.text
        return created.json()["id"]

    def upload(self, worker_id: str, headers: dict[str, str], content: bytes = PASSPORT_PDF):
        return self.client.post(
            f"{self.api}/workers/{worker_id}/documents",
            data={"document_type": "PASSPORT"},
            files={"file": ("passport.pdf", BytesIO(content), "application/pdf")},
            headers=headers,
        )

    def vault_upload(self, owner: uuid.UUID, document_type: str, headers: dict[str, str]):
        return self.client.post(
            f"{self.api}/staff/{owner}/vault-documents",
            data={"document_type": document_type, "expiry_date": "2030-01-31"},
            files={"file": ("P998877.pdf", BytesIO(PDF), "application/pdf")},
            headers=headers,
        )


@pytest.fixture
def company(client: TestClient, engine: Engine) -> Company:
    return Company(client, engine, "private-co")


def confirm_body() -> dict[str, object]:
    return {"expiry_date": "2031-08-20", "review_reason": "Checked against source"}


def test_permission_is_separate_and_labelled(company: Company) -> None:
    labels = {code: label for code, _category, label in PERMISSION_DEFINITIONS}
    for word in ("passport", "visa", "home address", "photo ID", "I9", "work authorization"):
        assert word in labels[PRIVATE_DETAILS_PERMISSION]
    operations_id, _ = company.member("operations", "OPERATIONS_MANAGER")
    with Session(company.engine) as db:
        operations = membership_permissions(db, db.get(Membership, operations_id))
    assert ALL_PERMISSIONS - operations == {"users.manage", PRIVATE_DETAILS_PERMISSION}


@pytest.mark.parametrize(
    ("who", "allowed"),
    [
        ("operations", False),
        ("custom_without", False),
        ("custom_with", True),
        ("compliance", True),
        ("compliance_stored", True),
        ("company_admin", True),
    ],
)
def test_private_details_and_identity_files_by_role(
    company: Company, who: str, allowed: bool
) -> None:
    if who == "operations":
        _, headers = company.member(who, "OPERATIONS_MANAGER")
    elif who == "compliance":
        _, headers = company.member(who, "COMPLIANCE_MANAGER")
    elif who == "compliance_stored":
        with Session(company.engine) as db:
            ensure_system_roles(db, company.tenant_id)
            db.commit()
            stored = db.scalar(
                select(TenantRole).where(
                    TenantRole.tenant_id == company.tenant_id,
                    TenantRole.code == "COMPLIANCE_MANAGER",
                )
            )
            permissions = list(stored.permissions) if stored else []
        permissions = permissions or [
            "workforce.read",
            "workforce.documents",
            "documents.read",
            "documents.verify",
        ]
        # The row as migration 0025 leaves it.
        permissions = sorted({*permissions, PRIVATE_DETAILS_PERMISSION})
        _, headers = company.custom_member(
            who, permissions, code="COMPLIANCE_MANAGER", role="COMPLIANCE_MANAGER"
        )
    elif who == "company_admin":
        headers = company.admin
    else:
        extra = [PRIVATE_DETAILS_PERMISSION] if who == "custom_with" else []
        _, headers = company.custom_member(who, WIDE_PERMISSIONS + extra)

    client, api = company.client, company.api
    worker_id = company.worker()
    uploaded = company.upload(worker_id, company.admin).json()
    document_id = uploaded["document"]["id"]
    assert uploaded["extraction"]["proposed_fields"]["passport_number"] == "P998877"

    expected = 200 if allowed else 403
    private = client.get(f"{api}/workers/{worker_id}/private", headers=headers)
    download = client.get(f"{api}/documents/{document_id}/download", headers=headers)
    confirmed = client.post(
        f"{api}/documents/{document_id}/extraction/confirm", json=confirm_body(), headers=headers
    )
    results = [row.status_code for row in (private, download, confirmed)]
    assert results == [expected] * 3
    if not allowed:
        assert "SYNTHETIC-P123456" not in private.text
        assert "company admin" in private.json()["detail"]

    listed = client.get(f"{api}/workers/{worker_id}/documents", headers=headers)
    assert listed.status_code == 200, listed.text
    row = next(item for item in listed.json()["documents"] if item["id"] == document_id)
    assert row["can_open"] is allowed
    closed = client.get(f"{api}/documents", headers=headers)
    assert closed.status_code == 404


def test_operations_keeps_working_without_private_details(company: Company) -> None:
    _, operations = company.member("operations", "OPERATIONS_MANAGER")
    client, api = company.client, company.api
    worker_id = company.worker()

    uploaded = company.upload(worker_id, operations)
    assert uploaded.status_code == 201, uploaded.text
    assert uploaded.json()["extraction"]["proposed_fields"] is None
    assert uploaded.json()["extraction"]["proposed_expiry_date"] is None
    scanned = client.post(
        f"{api}/identity-scans",
        data={"document_type": "PASSPORT"},
        files={"file": ("scan.pdf", BytesIO(PASSPORT_PDF), "application/pdf")},
        headers=operations,
    )
    assert scanned.status_code == 201, scanned.text

    renamed = client.patch(
        f"{api}/workers/{worker_id}", json={"preferred_name": "Ave"}, headers=operations
    )
    assert renamed.status_code == 200, renamed.text
    refused = client.patch(
        f"{api}/workers/{worker_id}", json={"city": "Austin"}, headers=operations
    )
    assert refused.status_code == 403
    private = client.get(f"{api}/workers/{worker_id}/private", headers=company.admin)
    assert private.json()["city"] == "London"
    assert client.get(f"{api}/workers", headers=operations).status_code == 200


def test_operations_cannot_work_around_the_block(company: Company) -> None:
    _, operations = company.member("operations", "OPERATIONS_MANAGER")
    client, api = company.client, company.api
    worker_id = company.worker()
    document_id = company.upload(worker_id, company.admin).json()["document"]["id"]
    confirmed = client.post(
        f"{api}/documents/{document_id}/extraction/confirm",
        json=confirm_body(),
        headers=company.admin,
    )
    assert confirmed.status_code == 200, confirmed.text

    relabelled = client.patch(
        f"{api}/documents/{document_id}", json={"document_type": "MSA"}, headers=operations
    )
    assert relabelled.status_code == 404
    searched = client.get(f"{api}/documents?expires_before=2040-01-01", headers=operations)
    assert searched.status_code == 404
    listed = client.get(f"{api}/workers/{worker_id}/documents", headers=operations)
    assert listed.status_code == 200, listed.text
    row = next(item for item in listed.json()["documents"] if item["id"] == document_id)
    assert row["can_open"] is False

    taken_over = client.patch(
        f"{api}/workers/{worker_id}",
        json={"work_email": operations["X-User-Email"]},
        headers=operations,
    )
    assert taken_over.status_code == 403

    scan = client.post(
        f"{api}/identity-scans",
        data={"document_type": "PASSPORT"},
        files={"file": ("scan.pdf", BytesIO(PASSPORT_PDF), "application/pdf")},
        headers=company.admin,
    ).json()["document"]["id"]
    own_worker = company.worker(operations["X-User-Email"], "EMP200")
    attached = client.post(
        f"{api}/workers/{own_worker}/documents/{scan}/attach", headers=operations
    )
    assert attached.status_code == 403
    download = client.get(f"{api}/documents/{scan}/download", headers=operations)
    assert download.status_code == 403


def test_people_keep_their_own_files(company: Company) -> None:
    owner_id, owner = company.member("owner", "OPERATIONS_MANAGER")
    client, api = company.client, company.api
    own_worker = company.worker(owner["X-User-Email"])
    document_id = company.upload(own_worker, company.admin).json()["document"]["id"]
    assert client.get(f"{api}/documents/{document_id}/download", headers=owner).status_code == 200
    row = next(
        item
        for item in client.get(f"{api}/workers/{own_worker}/documents", headers=owner).json()[
            "documents"
        ]
        if item["id"] == document_id
    )
    assert row["can_open"] is True

    for document_type in PRIVATE_VAULT_TYPES:
        vault = company.vault_upload(owner_id, document_type, company.admin)
        assert vault.status_code == 201, vault.text
    for base in (f"{api}/me", f"{api}/staff/{owner_id}"):
        listed = client.get(f"{base}/vault-documents", headers=owner).json()
        assert {item["document_type"] for item in listed} == set(PRIVATE_VAULT_TYPES)
        for item in listed:
            assert item["restricted"] is False
            assert item["original_filename"] == "P998877.pdf"
            # An I9 has no expiry date.
            assert item["expiry_date"] == (
                None if item["document_type"] == "I9" else "2030-01-31"
            )
            opened = client.get(
                f"{base}/vault-documents/{item['id']}/download?inline=true", headers=owner
            )
            assert opened.status_code == 200
    profile = client.get(f"{api}/me/profile", headers=owner).json()
    assert profile["address_line1"] == "40 Private Street"


@pytest.mark.parametrize(
    ("who", "allowed"), [("custom", False), ("custom", True), ("company_admin", True)]
)
def test_vault_and_home_address_for_user_managers(
    company: Company, who: str, allowed: bool
) -> None:
    extra = [PRIVATE_DETAILS_PERMISSION] if allowed else []
    if who == "company_admin":
        manager = company.admin
    else:
        _, manager = company.custom_member("manager", WIDE_PERMISSIONS + extra)
    owner_id, owner = company.member("casey", "WORKER")
    company.worker(owner["X-User-Email"])
    client, api = company.client, company.api
    base = f"{api}/staff/{owner_id}/vault-documents"

    for document_type in (*PRIVATE_VAULT_TYPES, "Resume"):
        saved = company.vault_upload(owner_id, document_type, manager)
        assert saved.status_code == 201, saved.text
    rows = {row["document_type"]: row for row in client.get(base, headers=manager).json()}
    for document_type in PRIVATE_VAULT_TYPES:
        row = rows[document_type]
        assert row["restricted"] is not allowed
        expected_expiry = "2030-01-31" if allowed and document_type != "I9" else None
        assert row["expiry_date"] == expected_expiry
        assert ("P998877" in row["original_filename"]) is allowed
        for query in ("", "?inline=true"):
            opened = client.get(f"{base}/{row['id']}/download{query}", headers=manager)
            assert opened.status_code == (200 if allowed else 403)
    resume = client.get(f"{base}/{rows['Resume']['id']}/download", headers=manager)
    assert resume.status_code == 200
    # Operations and Compliance Manager can't open other people's vaults at all.
    for role in ("OPERATIONS_MANAGER", "COMPLIANCE_MANAGER"):
        _, reader = company.member(role.lower(), role)
        assert client.get(base, headers=reader).status_code == 403
        for row in rows.values():
            opened = client.get(f"{base}/{row['id']}/download", headers=reader)
            assert opened.status_code == 403

    profile_url = f"{api}/staff/{owner_id}/profile"
    profile = client.get(profile_url, headers=manager).json()
    assert profile["address_hidden"] is not allowed
    assert profile["address_line1"] == ("40 Private Street" if allowed else None)
    if allowed:
        return
    names = {"legal_first_name": "Casey", "legal_last_name": "Worker", "phone": "+12125550100"}
    saved = client.patch(profile_url, json={**names, "city": ""}, headers=manager)
    assert saved.status_code == 200, saved.text
    assert saved.json()["address_line1"] is None
    refused = client.patch(profile_url, json={**names, "city": "Austin"}, headers=manager)
    assert refused.status_code == 403
    own = client.get(f"{api}/me/profile", headers=owner).json()
    assert own["phone"] == "+12125550100"
    assert (own["address_line1"], own["city"], own["region"]) == (
        "40 Private Street",
        "London",
        "London",
    )


def test_superadmin_keeps_people_details_and_documents(client: TestClient, engine: Engine) -> None:
    slug, tenant_id, admin = _company(client, engine, "Super Co", "admin@super-co.example")
    member = _invite(
        client, tenant_id, "ina@super-co.example", "INHOUSE", password=PASSWORD
    ).json()["membership_id"]
    _add_member(
        engine,
        uuid.UUID(tenant_id),
        "operations@super-co.example",
        "OPERATIONS_MANAGER",
        "Operations",
    )
    operations = {"X-User-Email": "operations@super-co.example"}
    base = f"/api/v1/platform/inhouse-students/{member}"
    address = client.patch(
        f"{base}/profile", headers=PLATFORM, json={"address_line1": "1 Main Street"}
    )
    assert address.status_code == 200, address.text
    assert address.json()["address_line1"] == "1 Main Street"
    assert address.json()["address_hidden"] is False
    for document_type in PRIVATE_VAULT_TYPES:
        uploaded = client.post(
            f"{base}/vault-documents",
            headers=PLATFORM,
            data={"document_type": document_type, "expiry_date": "2030-01-31"},
            files={"file": ("private.pdf", BytesIO(PDF), "application/pdf")},
        )
        assert uploaded.status_code == 201, uploaded.text
    rows = client.get(f"{base}/vault-documents", headers=PLATFORM).json()
    assert {row["document_type"] for row in rows} == set(PRIVATE_VAULT_TYPES)
    for row in rows:
        assert row["restricted"] is False
        assert row["original_filename"] == "private.pdf"
        assert row["expiry_date"] == (None if row["document_type"] == "I9" else "2030-01-31")
        download = f"{base}/vault-documents/{row['id']}/download"
        assert client.get(download, headers=PLATFORM).status_code == 200

    for headers in (operations, admin):
        for url in (base, f"{base}/profile", f"{base}/vault-documents", download):
            assert client.get(url, headers=headers).status_code == 403
    tenant_vault = f"/api/v1/t/{slug}/staff/{member}/vault-documents"
    assert client.get(tenant_vault, headers=operations).status_code == 403
    assert client.get(tenant_vault, headers=admin).json()[0]["restricted"] is False


def test_dashboard_counts_visible_vault_identity_expiry(company: Company) -> None:
    from datetime import date, timedelta

    owner_id, owner = company.member("casey", "WORKER")
    expiry = (date.today() + timedelta(days=10)).isoformat()
    vault = company.client.post(
        f"{company.api}/staff/{owner_id}/vault-documents",
        data={"document_type": "Passport", "expiry_date": expiry},
        files={"file": ("passport.pdf", BytesIO(PDF), "application/pdf")},
        headers=company.admin,
    )
    assert vault.status_code == 201, vault.text
    admin = company.client.get(f"{company.api}/dashboard", headers=company.admin)
    assert admin.status_code == 200, admin.text
    assert admin.json()["documents_expiring_30"] >= 1
    _, operations = company.member("operations", "OPERATIONS_MANAGER")
    operations_dash = company.client.get(f"{company.api}/dashboard", headers=operations)
    assert operations_dash.status_code == 200
    assert operations_dash.json()["documents_expiring_30"] == 0
    own = company.client.get(f"{company.api}/dashboard", headers=owner)
    assert own.status_code == 200
    assert own.json()["documents_expiring_30"] >= 1


def test_membership_status_is_still_required(company: Company) -> None:
    membership_id, headers = company.member("former", "COMPLIANCE_MANAGER")
    worker_id = company.worker()
    with Session(company.engine) as db:
        db.get(Membership, membership_id).status = next(
            item for item in MembershipStatus if item != MembershipStatus.ACTIVE
        )
        db.commit()
    response = company.client.get(
        f"{company.api}/workers/{worker_id}/private", headers=headers
    )
    assert response.status_code in {403, 404}
