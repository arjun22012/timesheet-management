from pathlib import Path
from uuid import UUID

from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from app.models import (
    Client,
    Implementation,
    Membership,
    MembershipStatus,
    Tenant,
    TenantStatus,
    User,
    Vendor,
)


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
        "tax_identifier": "12-3456789",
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
        "address_line1": "3 Implementation Way",
        "city": "Austin",
        "region": "TX",
        "postal_code": "78701",
        "country": "US",
        "primary_contact_name": "Morgan Manager",
        "primary_contact_email": "morgan@client.co.uk",
        "primary_contact_phone": "+442071234568",
    }


def vendor_payload(client_id: str, implementation_id: str) -> dict[str, object]:
    return {
        "client_id": client_id,
        "implementation_id": implementation_id,
        "code": "VENDOR1",
        "legal_name": "Example Vendor Ltd",
        "trading_name": "Example Vendor",
        "vendor_type": "Prime vendor",
        "accounts_contact_name": "Casey Accounts",
        "accounts_contact_email": "casey@vendor.co.uk",
        "accounts_contact_phone": "+441612345680",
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


def required_party_fields() -> dict[str, object]:
    return {
        "address_line1": "10 Market Street",
        "city": "Austin",
        "region": "TX",
        "postal_code": "78701",
        "country": "US",
        "primary_contact_name": "Jamie Ops",
        "primary_contact_email": "jamie@example.com",
        "primary_contact_phone": "+15125550100",
    }


def vendor_required_fields() -> dict[str, object]:
    return {
        **required_party_fields(),
        "vendor_type": "Prime vendor",
        "accounts_contact_name": "Casey Accounts",
        "accounts_contact_email": "casey@example.com",
        "accounts_contact_phone": "+15125550199",
    }


def test_client_primary_contact_is_optional(client: TestClient, engine: Engine) -> None:
    """Client create and edit succeed when primary contact is left blank."""
    seed_tenant(engine, "optional-contact", "owner@optional-contact.example")
    headers = {
        "X-User-Email": "owner@optional-contact.example",
        "Idempotency-Key": "optional-contact-client",
    }
    created = client.post(
        "/api/v1/t/optional-contact/clients",
        json={
            "code": "NOCTC",
            "legal_name": "No Contact Client",
            "address_line1": "10 Market Street",
            "city": "Austin",
            "region": "TX",
            "postal_code": "78701",
            "country": "US",
        },
        headers=headers,
    )
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["primary_contact_name"] == ""
    assert body["primary_contact_email"] == ""
    assert body["primary_contact_phone"] is None

    patched = client.patch(
        f"/api/v1/t/optional-contact/clients/{body['id']}",
        json={
            "primary_contact_name": "",
            "primary_contact_email": "",
            "primary_contact_phone": "",
        },
        headers={"X-User-Email": "owner@optional-contact.example"},
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["primary_contact_name"] == ""
    assert patched.json()["primary_contact_email"] == ""
    assert patched.json()["primary_contact_phone"] is None


def test_minimal_creates_and_partial_patch(client: TestClient, engine: Engine) -> None:
    """Create requires address/contact; omitted optional details still fill drafts."""
    seed_tenant(engine, "phase-c", "owner@phase-c.example")
    headers = {
        "X-User-Email": "owner@phase-c.example",
        "Idempotency-Key": "phase-c-client-min",
    }

    missing = client.post(
        "/api/v1/t/phase-c/clients",
        json={"code": "ACME", "legal_name": "Acme Corp"},
        headers=headers,
    )
    assert missing.status_code == 422, missing.text

    created = client.post(
        "/api/v1/t/phase-c/clients",
        json={"code": "ACME", "legal_name": "Acme Corp", **required_party_fields()},
        headers={**headers, "Idempotency-Key": "phase-c-client-required"},
    )
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["display_name"] == "Acme Corp"
    assert body["country"] == "US"
    assert body["city"] == "Austin"
    assert body["region"] == "TX"
    assert body["postal_code"] == "78701"
    assert body["industry"] == "Professional Services"
    assert body["primary_contact_email"] == "jamie@example.com"
    client_id = body["id"]

    patched = client.patch(
        f"/api/v1/t/phase-c/clients/{client_id}",
        json={"primary_contact_name": "Jamie Ops", "industry": "Healthcare"},
        headers={"X-User-Email": "owner@phase-c.example"},
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["primary_contact_name"] == "Jamie Ops"
    assert patched.json()["industry"] == "Healthcare"
    assert patched.json()["legal_name"] == "Acme Corp"
    assert patched.json()["city"] == "Austin"

    blank_zip = client.patch(
        f"/api/v1/t/phase-c/clients/{client_id}",
        json={"postal_code": ""},
        headers={"X-User-Email": "owner@phase-c.example"},
    )
    assert blank_zip.status_code == 422, blank_zip.text

    missing_impl = client.post(
        "/api/v1/t/phase-c/implementations",
        json={"client_id": client_id, "code": "IMPL1", "name": "Core rollout"},
        headers={
            "X-User-Email": "owner@phase-c.example",
            "Idempotency-Key": "phase-c-impl-miss",
        },
    )
    assert missing_impl.status_code == 422, missing_impl.text

    impl = client.post(
        "/api/v1/t/phase-c/implementations",
        json={
            "client_id": client_id,
            "code": "IMPL1",
            "name": "Core rollout",
            **required_party_fields(),
        },
        headers={
            "X-User-Email": "owner@phase-c.example",
            "Idempotency-Key": "phase-c-impl-min",
        },
    )
    assert impl.status_code == 201, impl.text
    impl_body = impl.json()
    assert impl_body["technology_stack"] == ["TBD"]
    assert impl_body["support_timezone"] == "America/New_York"
    assert impl_body["hosting_model"] == "CLOUD"
    assert impl_body["city"] == "Austin"
    assert impl_body["primary_contact_email"] == "jamie@example.com"
    impl_id = impl_body["id"]

    impl_patch = client.patch(
        f"/api/v1/t/phase-c/implementations/{impl_id}",
        json={"description": "Enriched description for go-live"},
        headers={"X-User-Email": "owner@phase-c.example"},
    )
    assert impl_patch.status_code == 200, impl_patch.text
    assert impl_patch.json()["description"] == "Enriched description for go-live"
    assert impl_patch.json()["name"] == "Core rollout"

    vendor = client.post(
        "/api/v1/t/phase-c/vendors",
        json={
            "client_id": client_id,
            "implementation_id": impl_id,
            "code": "VND1",
            "legal_name": "Vendor LLC",
            **vendor_required_fields(),
        },
        headers={
            "X-User-Email": "owner@phase-c.example",
            "Idempotency-Key": "phase-c-vendor-min",
        },
    )
    assert vendor.status_code == 201, vendor.text
    vendor_body = vendor.json()
    assert vendor_body["country"] == "US"
    assert vendor_body["vendor_type"] == "Prime vendor"
    assert vendor_body["technology_products"] == ["TBD"]
    assert vendor_body["implementation_id"] == impl_id
    vendor_id = vendor_body["id"]

    vendor_patch = client.patch(
        f"/api/v1/t/phase-c/vendors/{vendor_id}",
        json={"support_tier": "GOLD"},
        headers={"X-User-Email": "owner@phase-c.example"},
    )
    assert vendor_patch.status_code == 200, vendor_patch.text
    assert vendor_patch.json()["support_tier"] == "GOLD"
    assert vendor_patch.json()["legal_name"] == "Vendor LLC"
    assert vendor_patch.json()["implementation_id"] == impl_id

    independent = client.post(
        "/api/v1/t/phase-c/vendors",
        json={
            "client_id": client_id,
            "code": "VND2",
            "legal_name": "Direct Vendor",
            **vendor_required_fields(),
        },
        headers={
            "X-User-Email": "owner@phase-c.example",
            "Idempotency-Key": "phase-c-vendor-indep",
        },
    )
    assert independent.status_code == 201, independent.text
    assert independent.json()["implementation_id"] is None

    # Independent entity create: no client on impl or vendor.
    free_impl = client.post(
        "/api/v1/t/phase-c/implementations",
        json={"code": "IMPL-FREE", "name": "Independent partner", **required_party_fields()},
        headers={
            "X-User-Email": "owner@phase-c.example",
            "Idempotency-Key": "phase-c-impl-free",
        },
    )
    assert free_impl.status_code == 201, free_impl.text
    assert free_impl.json()["client_id"] is None
    assert free_impl.json()["country"] == "US"

    missing_vendor = client.post(
        "/api/v1/t/phase-c/vendors",
        json={"code": "VND-MISS", "legal_name": "Missing Address Vendor"},
        headers={
            "X-User-Email": "owner@phase-c.example",
            "Idempotency-Key": "phase-c-vendor-miss",
        },
    )
    assert missing_vendor.status_code == 422, missing_vendor.text

    free_vendor = client.post(
        "/api/v1/t/phase-c/vendors",
        json={
            "code": "VND-FREE",
            "legal_name": "Independent Vendor LLC",
            **vendor_required_fields(),
        },
        headers={
            "X-User-Email": "owner@phase-c.example",
            "Idempotency-Key": "phase-c-vendor-free",
        },
    )
    assert free_vendor.status_code == 201, free_vendor.text
    assert free_vendor.json()["client_id"] is None
    assert free_vendor.json()["implementation_id"] is None


def test_optional_ein_and_empty_project_stack(client: TestClient, engine: Engine) -> None:
    """R1/R5: empty EIN and empty project stack save; filled EIN must be XX-XXXXXXX."""
    seed_tenant(engine, "ein-stack", "owner@ein-stack.example")
    headers = {
        "X-User-Email": "owner@ein-stack.example",
        "Idempotency-Key": "ein-stack-empty",
    }
    empty_ein = client.post(
        "/api/v1/t/ein-stack/clients",
        json={"code": "NOEIN", "legal_name": "No EIN Client", **required_party_fields()},
        headers=headers,
    )
    assert empty_ein.status_code == 201, empty_ein.text
    assert empty_ein.json()["tax_identifier"] in (None, "")

    bad_ein = client.post(
        "/api/v1/t/ein-stack/clients",
        json={
            "code": "BADEIN",
            "legal_name": "Bad EIN Client",
            "tax_identifier": "12-34",
            **required_party_fields(),
        },
        headers={**headers, "Idempotency-Key": "ein-stack-bad"},
    )
    assert bad_ein.status_code == 422

    digits = client.post(
        "/api/v1/t/ein-stack/clients",
        json={
            "code": "DIGEIN",
            "legal_name": "Digit EIN Client",
            "tax_identifier": "123456789",
            **required_party_fields(),
        },
        headers={**headers, "Idempotency-Key": "ein-stack-digits"},
    )
    assert digits.status_code == 201, digits.text
    assert digits.json()["tax_identifier"] == "12-3456789"

    project = client.post(
        "/api/v1/t/ein-stack/projects",
        json={
            "code": "NOSTK",
            "name": "No Stack Project",
            "description": "Project saved without a technology stack.",
            "technology_stack": [],
            "status": "PLANNED",
            "start_date": "2026-03-01",
            "location_type": "REMOTE",
            "location_country": "US",
            "manager_name": "Morgan Manager",
            "manager_email": "morgan@example.com",
        },
        headers={**headers, "Idempotency-Key": "ein-stack-project"},
    )
    assert project.status_code == 201, project.text
    assert project.json()["technology_stack"] == []


def test_list_parties_with_historical_null_phone(client: TestClient, engine: Engine) -> None:
    """Listing must accept stored null phones left from earlier drafts."""
    seed_tenant(engine, "null-phone", "owner@null-phone.example")
    headers = {
        "X-User-Email": "owner@null-phone.example",
        "Idempotency-Key": "null-phone-client",
    }
    created_client = client.post(
        "/api/v1/t/null-phone/clients",
        json={"code": "NULLC", "legal_name": "Null Phone Client", **required_party_fields()},
        headers=headers,
    )
    assert created_client.status_code == 201, created_client.text
    created_vendor = client.post(
        "/api/v1/t/null-phone/vendors",
        json={"code": "NULLV", "legal_name": "Null Phone Vendor", **vendor_required_fields()},
        headers={**headers, "Idempotency-Key": "null-phone-vendor"},
    )
    assert created_vendor.status_code == 201, created_vendor.text
    created_impl = client.post(
        "/api/v1/t/null-phone/implementations",
        json={"code": "NULLI", "name": "Null Phone Impl", **required_party_fields()},
        headers={**headers, "Idempotency-Key": "null-phone-impl"},
    )
    assert created_impl.status_code == 201, created_impl.text

    with Session(engine) as db:
        stored_client = db.get(Client, UUID(created_client.json()["id"]))
        stored_vendor = db.get(Vendor, UUID(created_vendor.json()["id"]))
        stored_impl = db.get(Implementation, UUID(created_impl.json()["id"]))
        assert stored_client is not None
        assert stored_vendor is not None
        assert stored_impl is not None
        stored_client.primary_contact_phone = None
        stored_vendor.primary_contact_phone = None
        stored_impl.primary_contact_phone = None
        stored_impl.address_line1 = None
        stored_impl.city = None
        stored_impl.region = None
        stored_impl.postal_code = None
        stored_impl.country = None
        stored_impl.primary_contact_name = None
        stored_impl.primary_contact_email = None
        db.commit()

    listed_clients = client.get(
        "/api/v1/t/null-phone/clients",
        headers={"X-User-Email": "owner@null-phone.example"},
    )
    listed_vendors = client.get(
        "/api/v1/t/null-phone/vendors",
        headers={"X-User-Email": "owner@null-phone.example"},
    )
    listed_impls = client.get(
        "/api/v1/t/null-phone/implementations",
        headers={"X-User-Email": "owner@null-phone.example"},
    )
    assert listed_clients.status_code == 200, listed_clients.text
    assert listed_vendors.status_code == 200, listed_vendors.text
    assert listed_impls.status_code == 200, listed_impls.text
    assert listed_clients.json()[0]["primary_contact_phone"] is None
    assert listed_vendors.json()[0]["primary_contact_phone"] is None
    assert listed_impls.json()[0]["primary_contact_phone"] is None
    assert listed_impls.json()[0]["address_line1"] is None

    missing_phone = client.post(
        "/api/v1/t/null-phone/vendors",
        json={
            "code": "NEEDPH",
            "legal_name": "Needs Phone Vendor",
            **{
                key: value
                for key, value in required_party_fields().items()
                if key != "primary_contact_phone"
            },
        },
        headers={**headers, "Idempotency-Key": "null-phone-missing"},
    )
    assert missing_phone.status_code == 422, missing_phone.text


def test_vendor_contract_dates_are_optional(client: TestClient, engine: Engine) -> None:
    """Vendor create and edit succeed when contract dates are left blank."""
    seed_tenant(engine, "blank-contract", "owner@blank-contract.example")
    headers = {
        "X-User-Email": "owner@blank-contract.example",
        "Idempotency-Key": "blank-contract-omit",
    }
    omitted = client.post(
        "/api/v1/t/blank-contract/vendors",
        json={"code": "NODATE", "legal_name": "No Date Vendor", **vendor_required_fields()},
        headers=headers,
    )
    assert omitted.status_code == 201, omitted.text
    assert omitted.json()["contract_start_date"] is None
    assert omitted.json()["contract_end_date"] is None

    nulled = client.post(
        "/api/v1/t/blank-contract/vendors",
        json={
            "code": "NULLDT",
            "legal_name": "Null Date Vendor",
            "contract_start_date": None,
            "contract_end_date": None,
            **vendor_required_fields(),
        },
        headers={**headers, "Idempotency-Key": "blank-contract-null"},
    )
    assert nulled.status_code == 201, nulled.text
    assert nulled.json()["contract_start_date"] is None
    assert nulled.json()["contract_end_date"] is None

    blank = client.post(
        "/api/v1/t/blank-contract/vendors",
        json={
            "code": "BLANKDT",
            "legal_name": "Blank Date Vendor",
            "contract_start_date": "",
            "contract_end_date": "",
            **vendor_required_fields(),
        },
        headers={**headers, "Idempotency-Key": "blank-contract-empty"},
    )
    assert blank.status_code == 201, blank.text
    vendor_id = blank.json()["id"]
    assert blank.json()["contract_start_date"] is None
    assert blank.json()["contract_end_date"] is None

    patched = client.patch(
        f"/api/v1/t/blank-contract/vendors/{vendor_id}",
        json={"contract_start_date": "", "contract_end_date": "", "notes": "dates stay optional"},
        headers={"X-User-Email": "owner@blank-contract.example"},
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["contract_start_date"] is None
    assert patched.json()["contract_end_date"] is None
    assert patched.json()["notes"] == "dates stay optional"


def test_vendor_support_portal_url_is_optional(client: TestClient, engine: Engine) -> None:
    """Vendor create and edit succeed when Support portal URL is left blank."""
    seed_tenant(engine, "blank-portal", "owner@blank-portal.example")
    headers = {
        "X-User-Email": "owner@blank-portal.example",
        "Idempotency-Key": "blank-portal-omit",
    }
    omitted = client.post(
        "/api/v1/t/blank-portal/vendors",
        json={"code": "NOPORT", "legal_name": "No Portal Vendor", **vendor_required_fields()},
        headers=headers,
    )
    assert omitted.status_code == 201, omitted.text
    assert omitted.json()["support_portal_url"] is None

    nulled = client.post(
        "/api/v1/t/blank-portal/vendors",
        json={
            "code": "NULLPT",
            "legal_name": "Null Portal Vendor",
            "support_portal_url": None,
            **vendor_required_fields(),
        },
        headers={**headers, "Idempotency-Key": "blank-portal-null"},
    )
    assert nulled.status_code == 201, nulled.text
    assert nulled.json()["support_portal_url"] is None

    blank = client.post(
        "/api/v1/t/blank-portal/vendors",
        json={
            "code": "BLANKPT",
            "legal_name": "Blank Portal Vendor",
            "support_portal_url": "",
            **vendor_required_fields(),
        },
        headers={**headers, "Idempotency-Key": "blank-portal-empty"},
    )
    assert blank.status_code == 201, blank.text
    vendor_id = blank.json()["id"]
    assert blank.json()["support_portal_url"] is None

    patched = client.patch(
        f"/api/v1/t/blank-portal/vendors/{vendor_id}",
        json={"support_portal_url": "", "notes": "portal stays optional"},
        headers={"X-User-Email": "owner@blank-portal.example"},
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["support_portal_url"] is None
    assert patched.json()["notes"] == "portal stays optional"
