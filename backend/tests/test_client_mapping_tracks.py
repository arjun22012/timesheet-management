"""Independent client→impl / client→vendor / client→worker tracks + cyclic edges."""

from __future__ import annotations

from fastapi.testclient import TestClient
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app.models import Membership, MembershipStatus, Tenant, TenantStatus, User
from app.workforce_models import Worker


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
        "legal_name": "Mapping Client Ltd",
        "display_name": "Mapping Client",
        "status": "ACTIVE",
        "industry": "Technology",
        "website": "https://client.example.com",
        "tax_identifier": "12-3456789",
        "address_line1": "1 Client Street",
        "address_line2": "",
        "city": "New York",
        "region": "NY",
        "postal_code": "10001",
        "country": "US",
        "primary_contact_name": "Jamie Client",
        "primary_contact_title": "Director",
        "primary_contact_email": "jamie@client.example.com",
        "primary_contact_phone": "+12125550100",
        "billing_contact_name": "Bill Client",
        "billing_contact_email": "bill@client.example.com",
        "notes": "Mapping track client.",
    }


def implementation_payload(client_id: str, code: str = "IMPL-MAP") -> dict[str, object]:
    return {
        "client_id": client_id,
        "code": code,
        "name": "Portal Rollout",
        "description": "Implement the workforce portal.",
        "status": "IN_PROGRESS",
        "technology_stack": ["React", "FastAPI"],
        "hosting_model": "CLOUD",
        "source_control_url": "https://code.example.com/portal",
        "data_classification": "CONFIDENTIAL",
        "planned_start_date": "2026-01-01",
        "target_go_live_date": "2026-06-01",
        "project_manager_name": "Morgan Manager",
        "project_manager_email": "morgan@client.example.com",
        "project_manager_phone": "+12125550101",
        "support_model": "BUSINESS_HOURS",
        "support_timezone": "America/New_York",
        "support_hours": "Monday-Friday 09:00-17:00",
        "support_email": "support@client.example.com",
        "support_phone": "+12125550102",
        "escalation_contact_name": "Casey Escalation",
        "escalation_contact_email": "casey@client.example.com",
        "escalation_contact_phone": "+12125550103",
        "address_line1": "3 Implementation Way",
        "city": "Austin",
        "region": "TX",
        "postal_code": "78701",
        "country": "US",
        "primary_contact_name": "Morgan Manager",
        "primary_contact_email": "morgan@client.example.com",
        "primary_contact_phone": "+12125550101",
    }


def vendor_payload(client_id: str, implementation_id: str | None, code: str) -> dict[str, object]:
    body: dict[str, object] = {
        "client_id": client_id,
        "code": code,
        "legal_name": f"Vendor {code}",
        "trading_name": f"Vendor {code}",
        "vendor_type": "Prime vendor",
        "accounts_contact_name": "Casey Accounts",
        "accounts_contact_email": "casey@vendor.example.com",
        "accounts_contact_phone": "+15125550119",
        "status": "ACTIVE",
        "website": "https://vendor.example.com",
        "address_line1": "2 Vendor Road",
        "address_line2": "",
        "city": "Austin",
        "region": "TX",
        "postal_code": "78701",
        "country": "US",
        "primary_contact_name": "Alex Vendor",
        "primary_contact_title": "Account Director",
        "primary_contact_email": "alex@vendor.example.com",
        "primary_contact_phone": "+15125550111",
        "technical_contact_name": "Sam Technical",
        "technical_contact_email": "sam@vendor.example.com",
        "technical_contact_phone": "+15125550112",
        "technology_products": ["Identity API"],
        "service_description": "Hosted identity integration.",
        "integration_method": "REST API",
        "data_access_level": "LIMITED",
        "support_tier": "GOLD",
        "support_timezone": "America/New_York",
        "support_hours": "24x7",
        "support_email": "support@vendor.example.com",
        "support_phone": "+15125550113",
        "support_portal_url": "https://vendor.example.com/support",
        "escalation_contact_name": "Robin Escalation",
        "escalation_contact_email": "robin@vendor.example.com",
        "escalation_contact_phone": "+15125550114",
        "contract_start_date": "2026-01-01",
        "contract_end_date": "2026-12-31",
        "notes": "Mapping track vendor.",
    }
    if implementation_id is not None:
        body["implementation_id"] = implementation_id
    return body


def test_three_independent_tracks_and_cyclic_edges(
    client: TestClient, engine: Engine
) -> None:
    seed_tenant(engine, "map-a", "owner-map-a@tenant.co.uk")
    headers = {
        "X-User-Email": "owner-map-a@tenant.co.uk",
        "Idempotency-Key": "map-a-onboarding",
    }

    created_client = client.post(
        "/api/v1/t/map-a/clients",
        json=client_payload("MAPC1"),
        headers=headers,
    )
    assert created_client.status_code == 201, created_client.text
    client_id = created_client.json()["id"]

    # R1.1 client→implementation without vendor/worker
    impl = client.post(
        "/api/v1/t/map-a/implementations",
        json=implementation_payload(client_id),
        headers={**headers, "Idempotency-Key": "map-a-impl"},
    )
    assert impl.status_code == 201, impl.text
    impl_id = impl.json()["id"]
    assert impl.json()["client_id"] == client_id

    # R1.3 client→vendor independently (no implementation)
    vendor = client.post(
        "/api/v1/t/map-a/vendors",
        json=vendor_payload(client_id, None, "VEND-DIRECT"),
        headers={**headers, "Idempotency-Key": "map-a-vendor-direct"},
    )
    assert vendor.status_code == 201, vendor.text
    assert vendor.json()["implementation_id"] is None
    assert vendor.json()["client_id"] == client_id
    vendor_id = vendor.json()["id"]

    # Chained vendor still works for commercial path
    chained = client.post(
        "/api/v1/t/map-a/vendors",
        json=vendor_payload(client_id, impl_id, "VEND-CHAIN"),
        headers={**headers, "Idempotency-Key": "map-a-vendor-chain"},
    )
    assert chained.status_code == 201, chained.text
    assert chained.json()["implementation_id"] == impl_id

    # R1.2 client→worker association (work then leave) — fully separate from vendor
    with Session(engine) as db:
        tenant = db.scalar(select(Tenant).where(Tenant.slug == "map-a"))
        assert tenant is not None
        user = db.scalar(select(User).where(User.email == "owner-map-a@tenant.co.uk"))
        assert user is not None
        worker = Worker(
            tenant_id=tenant.id,
            employee_number="E-200",
            legal_first_name="Sam",
            legal_last_name="Worker",
            work_email="sam@map-a.example",
            technology_skills=["React"],
            status="ACTIVE",
            created_by=user.id,
        )
        db.add(worker)
        db.commit()
        worker_id = str(worker.id)

    assoc = client.post(
        "/api/v1/t/map-a/client-worker-associations",
        json={
            "client_id": client_id,
            "worker_id": worker_id,
            "association_kind": "WORK",
            "status": "ACTIVE",
            "start_date": "2026-01-15",
            "end_date": None,
            "leave_reason": None,
            "notes": "Student placement",
        },
        headers=headers,
    )
    assert assoc.status_code == 201, assoc.text
    assoc_id = assoc.json()["id"]

    leave = client.patch(
        f"/api/v1/t/map-a/client-worker-associations/{assoc_id}",
        json={
            "client_id": client_id,
            "worker_id": worker_id,
            "association_kind": "LEAVE",
            "status": "ON_LEAVE",
            "start_date": "2026-01-15",
            "end_date": "2026-06-30",
            "leave_reason": "End of internship",
            "notes": "Student placement",
        },
        headers=headers,
    )
    assert leave.status_code == 200, leave.text
    assert leave.json()["association_kind"] == "LEAVE"
    assert leave.json()["leave_reason"] == "End of internship"

    vendors = client.get("/api/v1/t/map-a/vendors", headers=headers)
    assert vendors.status_code == 200
    assert {row["code"] for row in vendors.json()} >= {"VEND-DIRECT", "VEND-CHAIN"}

    associations = client.get("/api/v1/t/map-a/client-worker-associations", headers=headers)
    assert associations.status_code == 200
    assert len(associations.json()) == 1
    assert associations.json()[0]["worker_id"] == worker_id

    # R3 project-level + cyclic entity mappings
    project = client.post(
        "/api/v1/t/map-a/projects",
        json={
            "client_id": client_id,
            "implementation_id": impl_id,
            "vendor_id": chained.json()["id"],
            "code": "PRJ-MAP",
            "name": "Mapping Project",
            "description": "Commercial project for edge tests.",
            "technology_stack": ["Python"],
            "status": "ACTIVE",
            "start_date": "2026-02-01",
            "end_date": None,
            "location_type": "REMOTE",
            "location_city": None,
            "location_country": "US",
            "manager_name": "Morgan Manager",
            "manager_email": "morgan@client.example.com",
            "manager_phone": None,
        },
        headers={**headers, "Idempotency-Key": "map-a-project"},
    )
    assert project.status_code == 201, project.text
    project_id = project.json()["id"]

    forward = client.post(
        "/api/v1/t/map-a/entity-mappings",
        json={
            "source_type": "CLIENT",
            "source_id": client_id,
            "target_type": "VENDOR",
            "target_id": vendor_id,
            "mapping_track": "PROJECT_LINK",
            "project_id": project_id,
            "notes": "Project-scoped client→vendor",
        },
        headers=headers,
    )
    assert forward.status_code == 201, forward.text

    reverse = client.post(
        "/api/v1/t/map-a/entity-mappings",
        json={
            "source_type": "VENDOR",
            "source_id": vendor_id,
            "target_type": "CLIENT",
            "target_id": client_id,
            "mapping_track": "PROJECT_LINK",
            "project_id": project_id,
            "notes": "Reverse edge (cycle)",
        },
        headers=headers,
    )
    assert reverse.status_code == 201, reverse.text

    edges = client.get(
        f"/api/v1/t/map-a/entity-mappings?project_id={project_id}",
        headers=headers,
    )
    assert edges.status_code == 200
    assert len(edges.json()) == 2

    settings = client.get("/api/v1/t/map-a/settings", headers=headers)
    assert settings.status_code == 200
    assert settings.json()["worker_display_label"] == "consultant"

    # Person label is permanent; PATCH may omit it and still returns consultant.
    updated = client.patch(
        "/api/v1/t/map-a/settings",
        json={},
        headers=headers,
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["worker_display_label"] == "consultant"

    edited = client.patch(
        f"/api/v1/t/map-a/entity-mappings/{forward.json()['id']}",
        json={
            "source_type": "CLIENT",
            "source_id": client_id,
            "target_type": "VENDOR",
            "target_id": vendor_id,
            "mapping_track": "PROJECT_LINK",
            "project_id": project_id,
            "notes": "Updated project-scoped client→vendor",
        },
        headers=headers,
    )
    assert edited.status_code == 200, edited.text
    assert edited.json()["notes"] == "Updated project-scoped client→vendor"
