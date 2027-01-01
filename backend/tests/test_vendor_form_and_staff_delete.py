"""Vendor type, accounts contact, and company-admin soft delete."""

from uuid import UUID

from fastapi.testclient import TestClient
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app.models import Membership, MembershipStatus, User, Vendor
from app.passwords import hash_password
from app.workforce_models import Worker
from tests.test_operational_onboarding import seed_tenant, vendor_required_fields
from tests.test_staff_invites import _active_company


def _vendor_body(**overrides: object) -> dict[str, object]:
    body: dict[str, object] = {
        "code": "VNDNEW",
        "legal_name": "Northwind Vendor",
        **vendor_required_fields(),
    }
    body.update(overrides)
    return body


def test_vendor_create_requires_type_and_accounts_contact(
    client: TestClient, engine: Engine
) -> None:
    seed_tenant(engine, "vendor-form", "owner@vendor-form.example")
    headers = {
        "X-User-Email": "owner@vendor-form.example",
        "Idempotency-Key": "vendor-form-missing",
    }
    missing_type = client.post(
        "/api/v1/t/vendor-form/vendors",
        json=_vendor_body(vendor_type=""),
        headers=headers,
    )
    assert missing_type.status_code == 422, missing_type.text

    missing_accounts = client.post(
        "/api/v1/t/vendor-form/vendors",
        json={
            key: value
            for key, value in _vendor_body().items()
            if key != "accounts_contact_email"
        },
        headers={**headers, "Idempotency-Key": "vendor-form-accounts"},
    )
    assert missing_accounts.status_code == 422, missing_accounts.text

    created = client.post(
        "/api/v1/t/vendor-form/vendors",
        json=_vendor_body(vendor_type="Sub vendor"),
        headers={**headers, "Idempotency-Key": "vendor-form-ok"},
    )
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["legal_name"] == "Northwind Vendor"
    assert body["vendor_type"] == "Sub vendor"
    assert body["accounts_contact_email"] == "casey@example.com"
    assert body["technology_products"] == ["TBD"]


def test_old_vendor_type_stays_until_edit_chooses_prime_or_sub(
    client: TestClient, engine: Engine
) -> None:
    seed_tenant(engine, "old-type", "owner@old-type.example")
    headers = {"X-User-Email": "owner@old-type.example", "Idempotency-Key": "old-type-create"}
    created = client.post(
        "/api/v1/t/old-type/vendors",
        json=_vendor_body(code="OLDTYP"),
        headers=headers,
    )
    assert created.status_code == 201, created.text
    vendor_id = created.json()["id"]
    with Session(engine) as db:
        vendor = db.get(Vendor, UUID(vendor_id))
        assert vendor is not None
        vendor.vendor_type = "SaaS Provider"
        vendor.accounts_contact_name = None
        vendor.accounts_contact_email = None
        vendor.accounts_contact_phone = None
        db.commit()

    listed = client.get(
        "/api/v1/t/old-type/vendors",
        headers={"X-User-Email": "owner@old-type.example"},
    )
    assert listed.status_code == 200, listed.text
    assert listed.json()[0]["vendor_type"] == "SaaS Provider"

    rejected = client.patch(
        f"/api/v1/t/old-type/vendors/{vendor_id}",
        json={
            "vendor_type": "SaaS Provider",
            "accounts_contact_name": "Casey Accounts",
            "accounts_contact_email": "casey@example.com",
            "accounts_contact_phone": "+15125550199",
        },
        headers={"X-User-Email": "owner@old-type.example"},
    )
    assert rejected.status_code == 422, rejected.text

    saved = client.patch(
        f"/api/v1/t/old-type/vendors/{vendor_id}",
        json={
            "vendor_type": "Prime vendor",
            "accounts_contact_name": "Casey Accounts",
            "accounts_contact_email": "casey@example.com",
            "accounts_contact_phone": "+15125550199",
            "legal_name": "Northwind Vendor",
        },
        headers={"X-User-Email": "owner@old-type.example"},
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["vendor_type"] == "Prime vendor"
    assert saved.json()["accounts_contact_name"] == "Casey Accounts"


def _ensure_role(
    client: TestClient, slug: str, token: str, code: str, permissions: list[str]
) -> None:
    created = client.post(
        f"/api/v1/t/{slug}/roles",
        headers={"Authorization": f"Bearer {token}"},
        json={"code": code, "display_name": code.title(), "permissions": permissions},
    )
    assert created.status_code in {201, 409}, created.text


def _invite_active(
    client: TestClient,
    slug: str,
    token: str,
    email: str,
    name: str,
    role: str,
    password: str,
    workforce_type: str = "CLIENT",
) -> str:
    invited = client.post(
        f"/api/v1/t/{slug}/staff/invitations",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "email": email,
            "display_name": name,
            "role": role,
            "password": password,
            "workforce_type": workforce_type,
        },
    )
    assert invited.status_code == 201, invited.text
    return invited.json()["membership_id"]


def test_company_admin_soft_deletes_allowed_people_and_blocks_sign_in(
    client: TestClient, engine: Engine
) -> None:
    slug, token = _active_company(client, "Delete Co", "delete.admin@example.com")
    headers = {"Authorization": f"Bearer {token}"}
    fill = ["timesheets.fill", "timesheets.read", "company.read", "notifications.read"]
    _ensure_role(client, slug, token, "EMPLOYEE", fill)
    _ensure_role(client, slug, token, "CONSULTANT", fill)
    _ensure_role(client, slug, token, "HR", ["users.manage", "company.read", "notifications.read"])
    employee_id = _invite_active(
        client,
        slug,
        token,
        "pat.employee@example.com",
        "Pat Employee",
        "EMPLOYEE",
        "Employee-Pass-2026!",
    )
    consultant_id = _invite_active(
        client,
        slug,
        token,
        "casey.consultant@example.com",
        "Casey Consultant",
        "CONSULTANT",
        "Consultant-Pass-2026!",
    )
    inhouse_id = _invite_active(
        client,
        slug,
        token,
        "erin.inhouse@example.com",
        "Erin Inhouse",
        "EMPLOYEE",
        "Inhouse-Pass-2026!",
        "INHOUSE",
    )
    hr_id = _invite_active(
        client,
        slug,
        token,
        "harper.hr@example.com",
        "Harper HR",
        "HR",
        "Hr-Person-Pass-2026!",
    )
    office_id = _invite_active(
        client,
        slug,
        token,
        "owen.office@example.com",
        "Owen Office",
        "OPERATIONS_MANAGER",
        "Office-Pass-2026!",
    )

    listed_before = client.get(f"/api/v1/t/{slug}/staff", headers=headers)
    assert listed_before.status_code == 200
    emails_before = {row["email"] for row in listed_before.json()}
    assert "pat.employee@example.com" in emails_before

    picked = client.post(
        f"/api/v1/t/{slug}/workers/not-set-up/{employee_id}",
        headers=headers,
        json={},
    )
    assert picked.status_code == 200, picked.text

    deleted = client.delete(f"/api/v1/t/{slug}/staff/{employee_id}", headers=headers)
    assert deleted.status_code == 204, deleted.text

    blocked = client.post(
        "/api/v1/auth/login",
        json={"email": "pat.employee@example.com", "password": "Employee-Pass-2026!"},
    )
    assert blocked.status_code == 403, blocked.text

    listed = client.get(f"/api/v1/t/{slug}/staff", headers=headers)
    emails = {row["email"] for row in listed.json()}
    assert "pat.employee@example.com" not in emails

    workers = client.get(f"/api/v1/t/{slug}/workers", headers=headers)
    assert workers.status_code == 200, workers.text
    deleted_workers = [
        row for row in workers.json() if row["work_email"] == "pat.employee@example.com"
    ]
    assert deleted_workers
    assert deleted_workers[0]["status"] == "INACTIVE"

    with Session(engine) as db:
        membership = db.get(Membership, UUID(employee_id))
        user = db.scalar(select(User).where(User.email == "pat.employee@example.com"))
        worker = db.scalar(select(Worker).where(Worker.work_email == "pat.employee@example.com"))
        assert membership is not None
        assert membership.status == MembershipStatus.DISABLED
        assert user is not None
        assert user.email == "pat.employee@example.com"
        assert user.password_hash is not None
        if worker is not None:
            assert worker.status == "INACTIVE"

    reserved = client.post(
        f"/api/v1/t/{slug}/staff/invitations",
        headers=headers,
        json={
            "email": "pat.employee@example.com",
            "display_name": "Pat Employee",
            "role": "EMPLOYEE",
        },
    )
    assert reserved.status_code == 409, reserved.text

    inhouse_before = client.get(f"/api/v1/t/{slug}/inhouse-students", headers=headers)
    assert inhouse_before.status_code == 200, inhouse_before.text
    assert any(row["email"] == "erin.inhouse@example.com" for row in inhouse_before.json())

    for membership_id in (consultant_id, inhouse_id, hr_id, office_id):
        removed = client.delete(f"/api/v1/t/{slug}/staff/{membership_id}", headers=headers)
        assert removed.status_code == 204, removed.text

    inhouse_after = client.get(f"/api/v1/t/{slug}/inhouse-students", headers=headers)
    assert inhouse_after.status_code == 200, inhouse_after.text
    assert all(row["email"] != "erin.inhouse@example.com" for row in inhouse_after.json())


def test_delete_refuses_self_other_admin_student_and_operations_manager(
    client: TestClient, engine: Engine
) -> None:
    slug, token = _active_company(client, "Refuse Co", "refuse.admin@example.com")
    headers = {"Authorization": f"Bearer {token}"}
    staff = client.get(f"/api/v1/t/{slug}/staff", headers=headers).json()
    admin_row = next(row for row in staff if row["email"] == "refuse.admin@example.com")

    own = client.delete(f"/api/v1/t/{slug}/staff/{admin_row['membership_id']}", headers=headers)
    assert own.status_code == 409, own.text

    with Session(engine) as db:
        tenant_id = db.get(Membership, UUID(admin_row["membership_id"])).tenant_id
        other = User(
            email="other.admin@example.com",
            display_name="Other Admin",
            password_hash=hash_password("Other-Admin-Pass-2026!"),
        )
        student = User(
            email="student.person@example.com",
            display_name="Student Person",
            password_hash=hash_password("Student-Pass-2026!"),
        )
        db.add_all([other, student])
        db.flush()
        other_membership = Membership(
            tenant_id=tenant_id,
            user_id=other.id,
            role="COMPANY_ADMIN",
            status=MembershipStatus.ACTIVE,
            workforce_type="CLIENT",
        )
        student_membership = Membership(
            tenant_id=tenant_id,
            user_id=student.id,
            role="CONSULTANT",
            status=MembershipStatus.ACTIVE,
            workforce_type="STUDENT",
        )
        db.add_all([other_membership, student_membership])
        db.commit()
        other_id = str(other_membership.id)
        student_id = str(student_membership.id)

    other_admin = client.delete(f"/api/v1/t/{slug}/staff/{other_id}", headers=headers)
    assert other_admin.status_code == 409, other_admin.text
    student_delete = client.delete(f"/api/v1/t/{slug}/staff/{student_id}", headers=headers)
    assert student_delete.status_code == 409, student_delete.text

    ops_id = _invite_active(
        client,
        slug,
        token,
        "ops.refuse@example.com",
        "Ops Refuse",
        "OPERATIONS_MANAGER",
        "Ops-Refuse-Pass-2026!",
    )
    ops_login = client.post(
        "/api/v1/auth/login",
        json={"email": "ops.refuse@example.com", "password": "Ops-Refuse-Pass-2026!"},
    )
    assert ops_login.status_code == 200, ops_login.text
    ops_headers = {"Authorization": f"Bearer {ops_login.json()['access_token']}"}
    refused = client.delete(f"/api/v1/t/{slug}/staff/{ops_id}", headers=ops_headers)
    assert refused.status_code == 403, refused.text
