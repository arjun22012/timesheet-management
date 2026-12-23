"""Basic user profile for signed-in users without requiring a consultant row."""

import uuid

from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from app.models import Membership, MembershipStatus, User
from app.passwords import hash_password
from tests.test_operational_onboarding import seed_tenant
from tests.test_workforce_documents import worker_payload


def _add_member(engine: Engine, tenant_id: uuid.UUID, email: str, role: str, name: str) -> None:
    with Session(engine) as db:
        user = User(email=email, display_name=name, password_hash=hash_password("ValidPass-12!"))
        db.add(user)
        db.flush()
        db.add(
            Membership(
                user_id=user.id,
                tenant_id=tenant_id,
                role=role,
                status=MembershipStatus.ACTIVE,
            )
        )
        db.commit()


def test_unlinked_admin_can_read_and_save_basic_profile(
    client: TestClient, engine: Engine
) -> None:
    seed_tenant(engine, "profile-co", "admin@profile-co.example")
    headers = {"X-User-Email": "admin@profile-co.example"}

    missing = client.get("/api/v1/t/profile-co/me/consultant-profile", headers=headers)
    assert missing.status_code == 200
    assert missing.json()["linked"] is False

    profile = client.get("/api/v1/t/profile-co/me/profile", headers=headers)
    assert profile.status_code == 200, profile.text
    body = profile.json()
    assert body["linked"] is False
    assert body["work_email"] == "admin@profile-co.example"
    assert body["can_edit"] is True
    assert body["preferred_name"]

    saved = client.patch(
        "/api/v1/t/profile-co/me/profile",
        json={
            "preferred_name": "Pat Admin",
            "legal_first_name": "Pat",
            "legal_last_name": "Admin",
            "employee_number": "A100",
            "phone": "5125550100",
            "address_line1": "100 Congress Ave",
            "city": "Austin",
            "region": "TX",
            "postal_code": "78701",
            "country": "US",
        },
        headers=headers,
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["legal_last_name"] == "Admin"
    assert saved.json()["city"] == "Austin"
    assert saved.json()["work_email"] == "admin@profile-co.example"

    again = client.get("/api/v1/t/profile-co/me/profile", headers=headers)
    assert again.json()["phone"] == "5125550100"
    assert again.json()["linked"] is False


def test_admin_updates_company_user_and_consultant_cannot(
    client: TestClient, engine: Engine
) -> None:
    seed_tenant(engine, "profile-co", "admin@profile-co.example")
    with Session(engine) as db:
        from app.models import Tenant

        tenant = db.query(Tenant).filter(Tenant.slug == "profile-co").one()
        tenant_id = tenant.id
    _add_member(engine, tenant_id, "casey@profile-co.example", "WORKER", "Casey Worker")
    _add_member(engine, tenant_id, "other@profile-co.example", "WORKER", "Other Worker")

    staff = client.get(
        "/api/v1/t/profile-co/staff",
        headers={"X-User-Email": "admin@profile-co.example"},
    )
    assert staff.status_code == 200, staff.text
    casey = next(row for row in staff.json() if row["email"] == "casey@profile-co.example")

    updated = client.patch(
        f"/api/v1/t/profile-co/staff/{casey['membership_id']}/profile",
        json={
            "preferred_name": "Casey Updated",
            "legal_first_name": "Casey",
            "legal_last_name": "Worker",
            "phone": "5125550199",
            "city": "Dallas",
            "country": "US",
        },
        headers={"X-User-Email": "admin@profile-co.example"},
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["preferred_name"] == "Casey Updated"
    assert updated.json()["phone"] == "5125550199"

    seen = client.get(
        "/api/v1/t/profile-co/me/profile",
        headers={"X-User-Email": "casey@profile-co.example"},
    )
    assert seen.json()["preferred_name"] == "Casey Updated"

    denied = client.patch(
        f"/api/v1/t/profile-co/staff/{casey['membership_id']}/profile",
        json={"preferred_name": "Hacked"},
        headers={"X-User-Email": "other@profile-co.example"},
    )
    assert denied.status_code == 403


def test_cannot_edit_another_company_user(client: TestClient, engine: Engine) -> None:
    seed_tenant(engine, "alpha-co", "admin@alpha-co.example")
    seed_tenant(engine, "beta-co", "admin@beta-co.example")
    staff = client.get(
        "/api/v1/t/beta-co/staff",
        headers={"X-User-Email": "admin@beta-co.example"},
    )
    target = staff.json()[0]["membership_id"]
    denied = client.patch(
        f"/api/v1/t/beta-co/staff/{target}/profile",
        json={"preferred_name": "Nope"},
        headers={"X-User-Email": "admin@alpha-co.example"},
    )
    assert denied.status_code in {403, 404}


def test_linked_consultant_keeps_workforce_fields(client: TestClient, engine: Engine) -> None:
    seed_tenant(engine, "consult-co", "admin@consult-co.example")
    admin = {"X-User-Email": "admin@consult-co.example"}
    created = client.post(
        "/api/v1/t/consult-co/workers",
        json={
            **worker_payload(),
            "employee_number": "C200",
            "work_email": "consultant@consult-co.example",
            "preferred_name": "Casey",
            "legal_first_name": "Casey",
            "legal_last_name": "Consultant",
        },
        headers={**admin, "Idempotency-Key": "consult-co-worker"},
    )
    assert created.status_code == 201, created.text
    with Session(engine) as db:
        user = User(email="consultant@consult-co.example", display_name="Casey Consultant")
        db.add(user)
        db.flush()
        db.add(
            Membership(
                user_id=user.id,
                tenant_id=uuid.UUID(created.json()["tenant_id"]),
                role="WORKER",
                status=MembershipStatus.ACTIVE,
            )
        )
        db.commit()

    profile = client.get(
        "/api/v1/t/consult-co/me/profile",
        headers={"X-User-Email": "consultant@consult-co.example"},
    )
    assert profile.status_code == 200, profile.text
    body = profile.json()
    assert body["linked"] is True
    assert body["employee_number"] == "C200"
    assert body["city"] == "London"

    saved = client.patch(
        "/api/v1/t/consult-co/me/profile",
        json={
            "preferred_name": "Case",
            "legal_first_name": "Casey",
            "legal_last_name": "Consultant",
            "employee_number": "C200",
            "phone": "+442071234590",
            "address_line1": "41 Private Street",
            "city": "London",
            "region": "London",
            "postal_code": "SE1 2AA",
            "country": "GB",
        },
        headers={"X-User-Email": "consultant@consult-co.example"},
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["preferred_name"] == "Case"
    assert saved.json()["address_line1"] == "41 Private Street"
    assert saved.json()["linked"] is True


def test_platform_admin_profile_does_not_change_password(
    client: TestClient, engine: Engine
) -> None:
    headers = {"X-User-Email": "admin@gftconnect.com"}
    profile = client.get("/api/v1/auth/me/profile", headers=headers)
    assert profile.status_code == 200, profile.text
    assert profile.json()["can_edit"] is True

    saved = client.patch(
        "/api/v1/auth/me/profile",
        json={
            "preferred_name": "Platform Owner",
            "legal_first_name": "Platform",
            "legal_last_name": "Owner",
            "phone": "5125550111",
            "password": "Should-Not-Apply-99!",
        },
        headers=headers,
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["preferred_name"] == "Platform Owner"

    login = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@gftconnect.com", "password": "ChangeMe-GFT-Admin-2026!"},
    )
    assert login.status_code == 200, login.text
