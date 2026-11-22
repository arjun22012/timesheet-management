from datetime import UTC, datetime

from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import sessionmaker

from app.models import Membership, MembershipStatus, Tenant, TenantStatus, User


def test_dev_login_status_and_platform_admin(client: TestClient) -> None:
    status = client.get("/api/v1/auth/status")
    assert status.status_code == 200
    assert status.json()["dev_auth_enabled"] is True

    bad = client.post(
        "/api/v1/auth/dev-login",
        json={"email": "admin@platform.local", "password": "wrong", "persona": "platform_admin"},
    )
    assert bad.status_code == 401

    wrong_role = client.post(
        "/api/v1/auth/dev-login",
        json={
            "email": "admin@platform.local",
            "password": "demo-admin",
            "persona": "employee",
        },
    )
    assert wrong_role.status_code == 403

    ok = client.post(
        "/api/v1/auth/dev-login",
        json={
            "email": "admin@platform.local",
            "password": "demo-admin",
            "persona": "platform_admin",
        },
    )
    assert ok.status_code == 200
    body = ok.json()
    assert body["email"] == "admin@platform.local"
    assert body["persona"] == "platform_admin"
    assert body["is_platform_admin"] is True


def test_dev_login_returns_tenant_membership(client: TestClient, engine: Engine) -> None:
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
        db.add(tenant)
        db.flush()
        worker = User(email="avery.worker@example.com", display_name="Avery Worker")
        db.add(worker)
        db.flush()
        db.add(
            Membership(
                tenant_id=tenant.id,
                user_id=worker.id,
                role="WORKER",
                status=MembershipStatus.ACTIVE,
                accepted_at=datetime.now(UTC),
            )
        )
        db.commit()

    employee = client.post(
        "/api/v1/auth/dev-login",
        json={
            "email": "avery.worker@example.com",
            "password": "demo-employee",
            "persona": "employee",
        },
    )
    assert employee.status_code == 200
    assert employee.json()["membership_role"] == "WORKER"
    assert employee.json()["tenant_slug"] == "acme-demo"
