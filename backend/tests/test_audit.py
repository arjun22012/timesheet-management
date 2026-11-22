from datetime import UTC, datetime

from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import sessionmaker

from app.models import AuditEvent, Membership, MembershipStatus, Tenant, TenantStatus, User


def _seed(engine: Engine, slug: str, email: str, role: str = "COMPANY_ADMIN") -> None:
    testing_session = sessionmaker(bind=engine, expire_on_commit=False)
    with testing_session() as db:
        tenant = Tenant(
            slug=slug,
            legal_name=f"{slug} Ltd",
            display_name=slug.title(),
            status=TenantStatus.ACTIVE,
            timezone="Europe/London",
            locale="en-GB",
            currency="GBP",
        )
        user = User(email=email, display_name=f"{slug} User")
        db.add_all([tenant, user])
        db.flush()
        db.add(
            Membership(
                tenant_id=tenant.id,
                user_id=user.id,
                role=role,
                status=MembershipStatus.ACTIVE,
                accepted_at=datetime.now(UTC),
            )
        )
        db.add(
            AuditEvent(
                tenant_id=tenant.id,
                actor_id=user.id,
                action="invoice.issue",
                resource_type="invoice",
                resource_id="inv-1",
                reason="Issued demo invoice",
            )
        )
        db.commit()


def test_audit_list_and_csv_export(client: TestClient, engine: Engine) -> None:
    _seed(engine, "audit-co", "owner@audit.co.uk")
    headers = {"X-User-Email": "owner@audit.co.uk"}

    listed = client.get("/api/v1/t/audit-co/audit-events", headers=headers)
    assert listed.status_code == 200
    assert len(listed.json()) >= 1
    assert listed.json()[0]["action"] == "invoice.issue"
    assert listed.json()[0]["actor_email"] == "owner@audit.co.uk"

    filtered = client.get(
        "/api/v1/t/audit-co/audit-events",
        headers=headers,
        params={"resource_type": "invoice"},
    )
    assert filtered.status_code == 200
    assert all(row["resource_type"] == "invoice" for row in filtered.json())

    exported = client.get("/api/v1/t/audit-co/exports/audit-events.csv", headers=headers)
    assert exported.status_code == 200
    assert "text/csv" in exported.headers["content-type"]
    body = exported.text
    assert "invoice.issue" in body
    assert "owner@audit.co.uk" in body


def test_audit_requires_authorized_role(client: TestClient, engine: Engine) -> None:
    _seed(engine, "audit-worker", "worker@audit.co.uk", role="WORKER")
    denied = client.get(
        "/api/v1/t/audit-worker/audit-events",
        headers={"X-User-Email": "worker@audit.co.uk"},
    )
    assert denied.status_code == 403
