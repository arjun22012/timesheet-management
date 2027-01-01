"""Per-project party links + A6 dual-write onto projects.*."""

from __future__ import annotations

from uuid import UUID

from fastapi.testclient import TestClient
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app.models import Membership, MembershipStatus, Tenant, TenantStatus, User
from app.workforce_models import Project


def seed_tenant(engine: Engine, slug: str, email: str) -> None:
    with Session(engine) as db:
        tenant = Tenant(
            slug=slug,
            legal_name=f"{slug} Ltd",
            display_name=slug.title(),
            status=TenantStatus.ACTIVE,
            timezone="America/New_York",
            locale="en-US",
            currency="USD",
            worker_display_label="consultant",
        )
        user = User(email=email, display_name=f"{slug} Owner")
        db.add_all([tenant, user])
        db.flush()
        db.add(
            Membership(
                tenant_id=tenant.id,
                user_id=user.id,
                role="COMPANY_ADMIN",
                status=MembershipStatus.ACTIVE,
            )
        )
        db.commit()


def client_payload(code: str) -> dict[str, object]:
    return {
        "code": code,
        "legal_name": f"{code} Client Ltd",
        "display_name": f"{code} Client",
        "status": "ACTIVE",
        "industry": "Technology",
        "address_line1": "1 Client Street",
        "city": "New York",
        "region": "NY",
        "postal_code": "10001",
        "country": "US",
        "primary_contact_name": "Jamie Client",
        "primary_contact_email": "jamie@client.example.com",
        "primary_contact_phone": "+12125550100",
    }


def vendor_payload(code: str, legal_name: str) -> dict[str, object]:
    return {
        "code": code,
        "legal_name": legal_name,
        "address_line1": "2 Vendor Road",
        "city": "Austin",
        "region": "TX",
        "postal_code": "78701",
        "country": "US",
        "primary_contact_name": "Alex Vendor",
        "primary_contact_email": "alex@vendor.example.com",
        "primary_contact_phone": "+15125550111",
        "vendor_type": "Prime vendor",
        "accounts_contact_name": "Casey Accounts",
        "accounts_contact_email": "casey@vendor.example.com",
        "accounts_contact_phone": "+15125550119",
    }


def test_party_links_dual_write_and_multi_vendor(
    client: TestClient, engine: Engine
) -> None:
    seed_tenant(engine, "party-a", "owner-party-a@tenant.co.uk")
    headers = {
        "X-User-Email": "owner-party-a@tenant.co.uk",
        "Idempotency-Key": "party-a-base",
    }

    created_client = client.post(
        "/api/v1/t/party-a/clients",
        json=client_payload("PARTYC"),
        headers=headers,
    )
    assert created_client.status_code == 201, created_client.text
    client_id = created_client.json()["id"]

    impl = client.post(
        "/api/v1/t/party-a/implementations",
        json={
            "code": "PARTIMP",
            "name": "Independent Impl",
            "address_line1": "3 Implementation Way",
            "city": "Austin",
            "region": "TX",
            "postal_code": "78701",
            "country": "US",
            "primary_contact_name": "Morgan Manager",
            "primary_contact_email": "morgan@impl.example.com",
            "primary_contact_phone": "+15125550121",
        },
        headers={**headers, "Idempotency-Key": "party-a-impl"},
    )
    assert impl.status_code == 201, impl.text
    impl_id = impl.json()["id"]
    assert impl.json()["client_id"] is None

    vendor_a = client.post(
        "/api/v1/t/party-a/vendors",
        json=vendor_payload("PARTVA", "Vendor A LLC"),
        headers={**headers, "Idempotency-Key": "party-a-va"},
    )
    vendor_b = client.post(
        "/api/v1/t/party-a/vendors",
        json=vendor_payload("PARTVB", "Vendor B LLC"),
        headers={**headers, "Idempotency-Key": "party-a-vb"},
    )
    assert vendor_a.status_code == 201, vendor_a.text
    assert vendor_b.status_code == 201, vendor_b.text
    vendor_a_id = vendor_a.json()["id"]
    vendor_b_id = vendor_b.json()["id"]

    project = client.post(
        "/api/v1/t/party-a/projects",
        json={
            "code": "PRJ-PARTY",
            "name": "Party Project",
            "description": "Shell project for party mapping.",
            "technology_stack": ["Python"],
            "status": "ACTIVE",
            "start_date": "2026-02-01",
            "location_type": "REMOTE",
            "location_country": "US",
            "manager_name": "Morgan Manager",
            "manager_email": "morgan@client.example.com",
        },
        headers={**headers, "Idempotency-Key": "party-a-project"},
    )
    assert project.status_code == 201, project.text
    project_id = project.json()["id"]
    assert project.json()["client_id"] is None

    link_cv = client.post(
        f"/api/v1/t/party-a/projects/{project_id}/party-links",
        json={
            "pair_kind": "CLIENT_VENDOR",
            "a_type": "CLIENT",
            "a_id": client_id,
            "b_type": "VENDOR",
            "b_id": vendor_a_id,
            "is_primary": True,
        },
        headers=headers,
    )
    assert link_cv.status_code == 201, link_cv.text
    edited_cv = client.patch(
        f"/api/v1/t/party-a/project-party-links/{link_cv.json()['id']}",
        json={
            "pair_kind": "CLIENT_VENDOR",
            "a_type": "CLIENT",
            "a_id": client_id,
            "b_type": "VENDOR",
            "b_id": vendor_a_id,
            "is_primary": True,
            "notes": "Primary client-vendor pair",
        },
        headers=headers,
    )
    assert edited_cv.status_code == 200, edited_cv.text
    assert edited_cv.json()["notes"] == "Primary client-vendor pair"
    assert edited_cv.json()["is_primary"] is True

    link_ci = client.post(
        f"/api/v1/t/party-a/projects/{project_id}/party-links",
        json={
            "pair_kind": "CLIENT_IMPLEMENTATION",
            "a_type": "CLIENT",
            "a_id": client_id,
            "b_type": "IMPLEMENTATION",
            "b_id": impl_id,
            "is_primary": True,
        },
        headers=headers,
    )
    assert link_ci.status_code == 201, link_ci.text

    link_vi = client.post(
        f"/api/v1/t/party-a/projects/{project_id}/party-links",
        json={
            "pair_kind": "VENDOR_IMPLEMENTATION",
            "a_type": "VENDOR",
            "a_id": vendor_a_id,
            "b_type": "IMPLEMENTATION",
            "b_id": impl_id,
            "is_primary": True,
        },
        headers=headers,
    )
    assert link_vi.status_code == 201, link_vi.text

    with Session(engine) as db:
        row = db.scalar(select(Project).where(Project.id == UUID(str(project_id))))
        assert row is not None
        assert str(row.client_id) == client_id
        assert str(row.implementation_id) == impl_id
        assert str(row.vendor_id) == vendor_a_id

    # Second vendor on same project (multi-vendor allowed).
    second = client.post(
        f"/api/v1/t/party-a/projects/{project_id}/party-links",
        json={
            "pair_kind": "CLIENT_VENDOR",
            "a_type": "VENDOR",
            "a_id": vendor_b_id,
            "b_type": "CLIENT",
            "b_id": client_id,
            "is_primary": False,
        },
        headers=headers,
    )
    assert second.status_code == 201, second.text

    dup = client.post(
        f"/api/v1/t/party-a/projects/{project_id}/party-links",
        json={
            "pair_kind": "CLIENT_VENDOR",
            "a_type": "CLIENT",
            "a_id": client_id,
            "b_type": "VENDOR",
            "b_id": vendor_a_id,
        },
        headers=headers,
    )
    assert dup.status_code == 409, dup.text

    listed = client.get(
        f"/api/v1/t/party-a/projects/{project_id}/party-links",
        headers=headers,
    )
    assert listed.status_code == 200
    assert len(listed.json()) == 4


def test_project_delete_cascades_party_links(client: TestClient, engine: Engine) -> None:
    seed_tenant(engine, "party-del", "owner-party-del@tenant.co.uk")
    headers = {
        "X-User-Email": "owner-party-del@tenant.co.uk",
        "Idempotency-Key": "party-del-base",
    }

    created_client = client.post(
        "/api/v1/t/party-del/clients",
        json=client_payload("PDCL"),
        headers=headers,
    )
    assert created_client.status_code == 201, created_client.text
    client_id = created_client.json()["id"]

    vendor = client.post(
        "/api/v1/t/party-del/vendors",
        json=vendor_payload("PDV", "Party Del Vendor"),
        headers={**headers, "Idempotency-Key": "party-del-vendor"},
    )
    assert vendor.status_code == 201, vendor.text
    vendor_id = vendor.json()["id"]

    project = client.post(
        "/api/v1/t/party-del/projects",
        json={
            "code": "PPE7AE",
            "name": "Party Project Smoke",
            "description": "Cascade delete smoke.",
            "technology_stack": ["Python"],
            "status": "ACTIVE",
            "start_date": "2026-02-01",
            "location_type": "REMOTE",
            "location_country": "US",
            "manager_name": "Morgan Manager",
            "manager_email": "morgan@client.example.com",
        },
        headers={**headers, "Idempotency-Key": "party-del-project"},
    )
    assert project.status_code == 201, project.text
    project_id = project.json()["id"]

    link = client.post(
        f"/api/v1/t/party-del/projects/{project_id}/party-links",
        json={
            "pair_kind": "CLIENT_VENDOR",
            "a_type": "CLIENT",
            "a_id": client_id,
            "b_type": "VENDOR",
            "b_id": vendor_id,
            "is_primary": True,
        },
        headers=headers,
    )
    assert link.status_code == 201, link.text

    impact = client.get(
        f"/api/v1/t/party-del/projects/{project_id}/delete-impact",
        headers=headers,
    )
    assert impact.status_code == 200, impact.text
    body = impact.json()
    assert "permanently delete" in body["warning"]
    types = {item["type"] for item in body["dependents"]}
    assert "party_link" in types

    deleted = client.delete(
        f"/api/v1/t/party-del/projects/{project_id}",
        headers=headers,
    )
    assert deleted.status_code == 204, deleted.text

    remaining = client.get("/api/v1/t/party-del/projects", headers=headers)
    assert remaining.status_code == 200
    assert all(item["id"] != project_id for item in remaining.json())

    links = client.get(
        f"/api/v1/t/party-del/projects/{project_id}/party-links",
        headers=headers,
    )
    assert links.status_code == 404
