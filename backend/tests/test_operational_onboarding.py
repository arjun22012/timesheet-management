from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from app.models import Membership, MembershipStatus, Tenant, TenantStatus, User


def seed_tenant(engine: Engine, slug: str, email: str) -> None:
    with Session(engine) as db:
        tenant = Tenant(
            slug=slug,
            legal_name=f"{slug} Ltd",
            display_name=slug.title(),
            status=TenantStatus.ACTIVE,
            timezone="Europe/London",
            locale="en-GB",
            currency="GBP",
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
        "legal_name": "Example Client Ltd",
        "display_name": "Example Client",
        "status": "ACTIVE",
        "industry": "Technology",
        "website": "https://client.example.com",
        "tax_identifier": "GB123456789",
        "address_line1": "1 Client Street",
        "address_line2": "",
        "city": "London",
        "region": "London",
        "postal_code": "EC1A 1AA",
        "country": "GB",
        "primary_contact_name": "Jamie Client",
        "primary_contact_title": "Director",
        "primary_contact_email": "jamie@client.co.uk",
        "primary_contact_phone": "+442071234567",
        "billing_contact_name": "Bill Client",
        "billing_contact_email": "bill@client.co.uk",
        "notes": "Synthetic client.",
    }


def implementation_payload(client_id: str) -> dict[str, object]:
    return {
        "client_id": client_id,
        "code": "IMPL1",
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
        "project_manager_email": "morgan@client.co.uk",
        "project_manager_phone": "+442071234568",
        "support_model": "BUSINESS_HOURS",
        "support_timezone": "Europe/London",
        "support_hours": "Monday-Friday 09:00-17:00",
        "support_email": "support@client.co.uk",
        "support_phone": "+442071234569",
        "escalation_contact_name": "Casey Escalation",
        "escalation_contact_email": "casey@client.co.uk",
        "escalation_contact_phone": "+442071234570",
    }


def vendor_payload(client_id: str, implementation_id: str) -> dict[str, object]:
    return {
        "client_id": client_id,
        "implementation_id": implementation_id,
        "code": "VENDOR1",
        "legal_name": "Example Vendor Ltd",
        "trading_name": "Example Vendor",
        "vendor_type": "SaaS",
        "status": "ACTIVE",
        "website": "https://vendor.example.com",
        "address_line1": "2 Vendor Road",
        "address_line2": "",
        "city": "Manchester",
        "region": "Greater Manchester",
        "postal_code": "M1 1AA",
        "country": "GB",
        "primary_contact_name": "Alex Vendor",
        "primary_contact_title": "Account Director",
        "primary_contact_email": "alex@vendor.co.uk",
        "primary_contact_phone": "+441612345671",
        "technical_contact_name": "Sam Technical",
        "technical_contact_email": "sam@vendor.co.uk",
        "technical_contact_phone": "+441612345672",
        "technology_products": ["Identity API"],
        "service_description": "Hosted identity integration.",
        "integration_method": "REST API",
        "data_access_level": "LIMITED",
        "support_tier": "GOLD",
        "support_timezone": "Europe/London",
        "support_hours": "24x7",
        "support_email": "support@vendor.co.uk",
        "support_phone": "+441612345673",
        "support_portal_url": "https://vendor.example.com/support",
        "escalation_contact_name": "Robin Escalation",
        "escalation_contact_email": "robin@vendor.co.uk",
        "escalation_contact_phone": "+441612345674",
        "contract_start_date": "2026-01-01",
        "contract_end_date": "2026-12-31",
        "notes": "Synthetic vendor.",
    }


def test_operational_onboarding_and_cross_tenant_isolation(
    client: TestClient, engine: Engine
) -> None:
    seed_tenant(engine, "tenant-a", "owner-a@tenant.co.uk")
    seed_tenant(engine, "tenant-b", "owner-b@tenant.co.uk")
    headers_a = {
        "X-User-Email": "owner-a@tenant.co.uk",
        "Idempotency-Key": "tenant-a-onboarding",
    }
    headers_b = {
        "X-User-Email": "owner-b@tenant.co.uk",
        "Idempotency-Key": "tenant-b-onboarding",
    }

    created_client = client.post(
        "/api/v1/t/tenant-a/clients",
        json=client_payload("CLIENT1"),
        headers=headers_a,
    )
    assert created_client.status_code == 201
    client_id = created_client.json()["id"]
    replayed_client = client.post(
        "/api/v1/t/tenant-a/clients",
        json=client_payload("CLIENT1"),
        headers=headers_a,
    )
    assert replayed_client.status_code == 201
    assert replayed_client.json()["id"] == client_id

    implementation = client.post(
        "/api/v1/t/tenant-a/implementations",
        json=implementation_payload(client_id),
        headers=headers_a,
    )
    assert implementation.status_code == 201

    vendor = client.post(
        "/api/v1/t/tenant-a/vendors",
        json=vendor_payload(client_id, implementation.json()["id"]),
        headers=headers_a,
    )
    assert vendor.status_code == 201

    assert len(client.get("/api/v1/t/tenant-a/vendors", headers=headers_a).json()) == 1
    assert client.get("/api/v1/t/tenant-b/clients", headers=headers_b).json() == []

    cross_tenant = client.post(
        "/api/v1/t/tenant-b/implementations",
        json=implementation_payload(client_id),
        headers=headers_b,
    )
    assert cross_tenant.status_code == 404


def test_onboarding_validation_and_audit_migration(client: TestClient, engine: Engine) -> None:
    seed_tenant(engine, "validation", "owner@validation.co.uk")
    invalid = client.post(
        "/api/v1/t/validation/clients",
        json={**client_payload("CLIENT2"), "primary_contact_phone": "020 1234 5678"},
        headers={
            "X-User-Email": "owner@validation.co.uk",
            "Idempotency-Key": "invalid-client",
        },
    )
    assert invalid.status_code == 422

    migration = (
        Path(__file__).parents[1] / "migrations" / "versions" / "0002_operational_onboarding.py"
    ).read_text(encoding="utf-8")
    assert "FORCE ROW LEVEL SECURITY" in migration
    assert "audit_events_no_update_delete" in migration
    assert "audit_events_no_truncate" in migration
