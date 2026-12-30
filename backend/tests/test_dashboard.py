import uuid
from datetime import UTC, date, datetime, timedelta

from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import sessionmaker

from app.models import Membership, MembershipStatus, Tenant, TenantStatus, User
from app.notifications_models import InboxNotification
from app.workforce_models import Document


def _bootstrap_tenant(engine: Engine) -> None:
    testing_session = sessionmaker(bind=engine, expire_on_commit=False)
    with testing_session() as db:
        tenant = Tenant(
            slug="acme-demo",
            legal_name="Acme Demo Ltd",
            display_name="Acme Demo Ltd",
            status=TenantStatus.ACTIVE,
            timezone="Europe/London",
            locale="en-GB",
            currency="GBP",
        )
        northstar = Tenant(
            slug="northstar-demo",
            legal_name="Northstar Demo Ltd",
            display_name="Northstar Demo Ltd",
            status=TenantStatus.ACTIVE,
            timezone="Europe/London",
            locale="en-GB",
            currency="GBP",
        )
        db.add_all([tenant, northstar])
        db.flush()
        owner = User(email="owner@acme.local", display_name="Acme Owner")
        finance = User(email="finance@acme-demo.local", display_name="Finance")
        db.add_all([owner, finance])
        db.flush()
        db.add_all(
            [
                Membership(
                    tenant_id=tenant.id,
                    user_id=owner.id,
                    role="COMPANY_ADMIN",
                    status=MembershipStatus.ACTIVE,
                    accepted_at=datetime.now(UTC),
                ),
                Membership(
                    tenant_id=northstar.id,
                    user_id=owner.id,
                    role="COMPANY_ADMIN",
                    status=MembershipStatus.ACTIVE,
                    accepted_at=datetime.now(UTC),
                ),
                Membership(
                    tenant_id=tenant.id,
                    user_id=finance.id,
                    role="FINANCE_MANAGER",
                    status=MembershipStatus.ACTIVE,
                    accepted_at=datetime.now(UTC),
                ),
            ]
        )
        db.add(
            InboxNotification(
                tenant_id=tenant.id,
                recipient_user_id=owner.id,
                event_type="timesheet.due",
                title="Due",
                body="Submit",
                status="UNREAD",
                deduplication_key="dash-test-unread",
            )
        )
        db.add(
            Document(
                tenant_id=tenant.id,
                document_type="PO",
                title="Expiring PO",
                object_key=f"synthetic/{uuid.uuid4()}",
                original_filename="po.pdf",
                safe_filename="po.pdf",
                detected_mime="application/pdf",
                byte_size=100,
                checksum_sha256="0" * 64,
                expiration_date=date.today() + timedelta(days=10),
                uploaded_by=owner.id,
            )
        )
        db.commit()


def test_timesheet_column_alias_for_dashboard() -> None:
    from app.timesheet_models import Timesheet

    assert hasattr(Timesheet, "setup_id")
    assert not hasattr(Timesheet, "timesheet_setup_id")


def test_memberships_and_dashboard(client: TestClient, engine: Engine) -> None:
    _bootstrap_tenant(engine)

    memberships = client.get(
        "/api/v1/auth/memberships",
        headers={"X-User-Email": "owner@acme.local"},
    )
    assert memberships.status_code == 200
    rows = memberships.json()
    assert {row["tenant_slug"] for row in rows} == {"acme-demo", "northstar-demo"}

    dashboard = client.get(
        "/api/v1/t/acme-demo/dashboard",
        headers={"X-User-Email": "owner@acme.local"},
    )
    assert dashboard.status_code == 200
    body = dashboard.json()
    assert body["tenant_slug"] == "acme-demo"
    assert body["unread_notifications"] >= 1
    assert body["documents_expiring_30"] >= 1
    assert len(body["invoice_aging"]) == 4
    assert body["quick_links"]
    assert all(link["to"] != "/documents" for link in body["quick_links"])

    aging = client.get(
        "/api/v1/t/acme-demo/accounts/aging",
        headers={"X-User-Email": "finance@acme-demo.local"},
    )
    assert aging.status_code == 200
    report = aging.json()
    assert report["currency"] == "GBP"
    assert len(report["buckets"]) == 4
    assert report["total_outstanding_minor"] == 0
