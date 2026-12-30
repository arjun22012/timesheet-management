"""Onboarding creates no employee record. A person enters Workforce when picked."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app.models import Invitation, Membership, MembershipStatus, User
from app.workforce_models import Worker, WorkerPrivateDetails
from tests.test_platform_people import _company, _invite

PASSWORD = "ValidPass-123!"


def _workers(client: TestClient, slug: str, headers: dict) -> list[dict]:
    response = client.get(f"/api/v1/t/{slug}/workers", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def _emails(client: TestClient, slug: str, headers: dict) -> set[str]:
    return {row["work_email"] for row in _workers(client, slug, headers)}


def _invite_link(
    client: TestClient,
    slug: str,
    headers: dict,
    email: str,
    workforce_type: str,
    role: str = "CONSULTANT",
) -> None:
    created = client.post(
        f"/api/v1/t/{slug}/staff/invitations",
        headers=headers,
        json={
            "email": email,
            "display_name": "Link Person",
            "role": role,
            "workforce_type": workforce_type,
        },
    )
    assert created.status_code == 201, created.text
    assert created.json()["status"] == "INVITED"


def _token(tmp_path: Path) -> str:
    mail = sorted((tmp_path / "mail").glob("*.eml"))[-1].read_text(encoding="utf-8")
    return mail.split("/invitations/")[1].split()[0].strip()


def _pick(client: TestClient, slug: str, admin: dict, membership_id: str) -> dict:
    created = client.post(
        f"/api/v1/t/{slug}/workers/not-set-up/{membership_id}",
        headers=admin,
        json={},
    )
    assert created.status_code == 200, created.text
    return created.json()


def test_password_invite_does_not_create_a_workforce_record(
    client: TestClient, engine: Engine
) -> None:
    slug, tenant_id, admin = _company(client, engine, "Onboard Co", "admin@onboard-co.example")
    memberships = {}
    for kind in ("CLIENT", "INHOUSE"):
        email = f"{kind.lower()}@onboard-co.example"
        created = client.post(
            f"/api/v1/t/{slug}/staff/invitations",
            headers=admin,
            json={
                "email": email,
                "display_name": f"{kind.title()} Person",
                "role": "CONSULTANT",
                "password": PASSWORD,
                "workforce_type": kind,
            },
        )
        assert created.status_code == 201, created.text
        memberships[email] = created.json()["membership_id"]
    refused = client.post(
        f"/api/v1/t/{slug}/staff/invitations",
        headers=admin,
        json={
            "email": "student@onboard-co.example",
            "display_name": "Student Person",
            "role": "CONSULTANT",
            "password": PASSWORD,
            "workforce_type": "STUDENT",
        },
    )
    assert refused.status_code == 422, refused.text
    student = _invite(client, tenant_id, "student@onboard-co.example", "STUDENT", password=PASSWORD)
    assert student.status_code == 201, student.text

    assert _emails(client, slug, admin) == set()
    waiting = {
        row["email"]
        for row in client.get(f"/api/v1/t/{slug}/workers/not-set-up", headers=admin).json()
    }
    assert waiting == {"client@onboard-co.example", "inhouse@onboard-co.example"}

    picked = _pick(client, slug, admin, memberships["inhouse@onboard-co.example"])
    assert picked["work_email"] == "inhouse@onboard-co.example"
    with Session(engine) as db:
        worker = db.scalar(select(Worker).where(Worker.work_email == "inhouse@onboard-co.example"))
        private = db.get(WorkerPrivateDetails, worker.id)
        assert private is not None
        assert private.address_line1 == ""
        assert private.city == ""
        assert private.passport_number == ""
        assert private.visa_status == ""
        assert "New York" not in {private.city, private.address_line1}
        assert private.passport_number != "PENDING"


def test_pending_expired_and_cancelled_invites_create_no_record(
    client: TestClient, engine: Engine, tmp_path: Path
) -> None:
    slug, _, admin = _company(client, engine, "Wait Co", "admin@wait-co.example")
    _invite_link(client, slug, admin, "pending@wait-co.example", "CLIENT")
    assert "pending@wait-co.example" not in _emails(client, slug, admin)
    waiting = client.get(f"/api/v1/t/{slug}/workers/not-set-up", headers=admin).json()
    assert waiting == []

    _invite_link(client, slug, admin, "expired@wait-co.example", "INHOUSE")
    token = _token(tmp_path)
    with Session(engine) as db:
        invitation = db.scalar(
            select(Invitation).where(Invitation.email == "expired@wait-co.example")
        )
        assert invitation is not None
        invitation.expires_at = datetime.now(UTC) - timedelta(hours=1)
        db.commit()
    expired = client.post(f"/api/v1/invitations/{token}/accept", json={"password": PASSWORD})
    assert expired.status_code == 404
    assert "expired@wait-co.example" not in _emails(client, slug, admin)

    _invite_link(client, slug, admin, "cancel@wait-co.example", "INHOUSE")
    with Session(engine) as db:
        user = db.scalar(select(User).where(User.email == "cancel@wait-co.example"))
        membership = db.scalar(select(Membership).where(Membership.user_id == user.id))
        membership.status = MembershipStatus.DISABLED
        db.commit()
    assert "cancel@wait-co.example" not in _emails(client, slug, admin)
    names = {
        row["email"]
        for row in client.get(f"/api/v1/t/{slug}/workers/not-set-up", headers=admin).json()
    }
    assert names == set()


def test_accepting_a_link_does_not_create_the_record(
    client: TestClient, engine: Engine, tmp_path: Path
) -> None:
    slug, _, admin = _company(client, engine, "Accept Co", "admin@accept-co.example")
    _invite_link(client, slug, admin, "lee@accept-co.example", "CLIENT")
    assert "lee@accept-co.example" not in _emails(client, slug, admin)
    accepted = client.post(
        f"/api/v1/invitations/{_token(tmp_path)}/accept",
        json={"password": PASSWORD},
    )
    assert accepted.status_code == 200, accepted.text
    assert "lee@accept-co.example" not in _emails(client, slug, admin)
    waiting = client.get(f"/api/v1/t/{slug}/workers/not-set-up", headers=admin).json()
    assert [row["email"] for row in waiting] == ["lee@accept-co.example"]
    _pick(client, slug, admin, waiting[0]["membership_id"])
    assert "lee@accept-co.example" in _emails(client, slug, admin)


def test_existing_account_accept_and_superadmin_invite(
    client: TestClient, engine: Engine, tmp_path: Path
) -> None:
    first, _, first_admin = _company(client, engine, "First Co", "admin@first-co.example")
    second, second_id, second_admin = _company(
        client, engine, "Second Co", "admin@second-co.example"
    )
    created = client.post(
        f"/api/v1/t/{first}/staff/invitations",
        headers=first_admin,
        json={
            "email": "pat@first-co.example",
            "display_name": "Pat Person",
            "role": "CONSULTANT",
            "password": PASSWORD,
            "workforce_type": "CLIENT",
        },
    )
    assert created.status_code == 201, created.text
    invited = _invite(client, second_id, "pat@first-co.example", "INHOUSE")
    assert invited.status_code == 201, invited.text
    assert invited.json()["status"] == "INVITED"
    assert "pat@first-co.example" not in _emails(client, second, second_admin)
    accepted = client.post(
        f"/api/v1/invitations/{_token(tmp_path)}/accept",
        json={"password": PASSWORD},
    )
    assert accepted.status_code == 200, accepted.text
    assert "pat@first-co.example" not in _emails(client, first, first_admin)
    assert "pat@first-co.example" not in _emails(client, second, second_admin)

    other = _invite(client, second_id, "sam@second-co.example", "STUDENT", password=PASSWORD)
    assert other.status_code == 201, other.text
    assert "sam@second-co.example" not in _emails(client, second, second_admin)
    waiting = {
        row["email"]
        for row in client.get(f"/api/v1/t/{second}/workers/not-set-up", headers=second_admin).json()
    }
    assert "sam@second-co.example" not in waiting


def test_office_roles_get_no_record(client: TestClient, engine: Engine) -> None:
    slug, _, admin = _company(client, engine, "Office Co", "admin@office-co.example")
    for role, email in (
        ("OPERATIONS_MANAGER", "ops@office-co.example"),
        ("COMPANY_ADMIN", "boss@office-co.example"),
    ):
        created = client.post(
            f"/api/v1/t/{slug}/staff/invitations",
            headers=admin,
            json={
                "email": email,
                "display_name": role.title(),
                "role": role,
                "password": PASSWORD,
            },
        )
        assert created.status_code == 201, created.text
    assert _emails(client, slug, admin) == set()


def test_existing_active_person_shows_until_set_up(client: TestClient, engine: Engine) -> None:
    slug, tenant_id, admin = _company(client, engine, "Later Co", "admin@later-co.example")
    with Session(engine) as db:
        user = User(
            email="old@later-co.example",
            display_name="Old Person",
            password_hash="already-set",
        )
        db.add(user)
        db.flush()
        db.add(
            Membership(
                tenant_id=uuid.UUID(tenant_id),
                user_id=user.id,
                role="CONSULTANT",
                status=MembershipStatus.ACTIVE,
                workforce_type="INHOUSE",
                accepted_at=datetime.now(UTC),
            )
        )
        db.commit()
    assert "old@later-co.example" not in _emails(client, slug, admin)
    waiting = client.get(f"/api/v1/t/{slug}/workers/not-set-up", headers=admin).json()
    assert [row["email"] for row in waiting] == ["old@later-co.example"]
    assert "Address" in waiting[0]["missing"]
    membership_id = waiting[0]["membership_id"]
    first = client.post(
        f"/api/v1/t/{slug}/workers/not-set-up/{membership_id}",
        headers=admin,
        json={"employee_number": waiting[0]["employee_number"]},
    )
    second = client.post(
        f"/api/v1/t/{slug}/workers/not-set-up/{membership_id}",
        headers=admin,
        json={},
    )
    assert first.status_code == 200, first.text
    assert second.status_code == 200, second.text
    assert first.json()["id"] == second.json()["id"]
    assert client.get(f"/api/v1/t/{slug}/workers/not-set-up", headers=admin).json() == []


def test_operations_cannot_see_address_on_set_up(client: TestClient, engine: Engine) -> None:
    slug, tenant_id, admin = _company(client, engine, "Hide Co", "admin@hide-co.example")
    ops = client.post(
        f"/api/v1/t/{slug}/staff/invitations",
        headers=admin,
        json={
            "email": "ops@hide-co.example",
            "display_name": "Olive Ops",
            "role": "OPERATIONS_MANAGER",
            "password": PASSWORD,
        },
    )
    assert ops.status_code == 201, ops.text
    with Session(engine) as db:
        user = User(email="hid@hide-co.example", display_name="Hid Person", password_hash="set")
        db.add(user)
        db.flush()
        db.add(
            Membership(
                tenant_id=uuid.UUID(tenant_id),
                user_id=user.id,
                role="CONSULTANT",
                status=MembershipStatus.ACTIVE,
                workforce_type="CLIENT",
                accepted_at=datetime.now(UTC),
            )
        )
        db.commit()
    login = client.post(
        "/api/v1/auth/login",
        json={"email": "ops@hide-co.example", "password": PASSWORD},
    )
    assert login.status_code == 200, login.text
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
    rows = client.get(f"/api/v1/t/{slug}/workers/not-set-up", headers=headers).json()
    assert rows[0]["address_hidden"] is True
    assert rows[0]["address_line1"] is None
    created = client.post(
        f"/api/v1/t/{slug}/workers/not-set-up/{rows[0]['membership_id']}",
        headers=headers,
        json={},
    )
    assert created.status_code == 200, created.text


def test_failed_record_create_leaves_onboarding_done(
    client: TestClient, engine: Engine, monkeypatch
) -> None:
    slug, _, admin = _company(client, engine, "Fail Co", "admin@fail-co.example")

    def boom(*_args, **_kwargs):
        raise RuntimeError("record failed")

    monkeypatch.setattr("app.worker_onboarding.ensure_worker_for_membership", boom)
    created = client.post(
        f"/api/v1/t/{slug}/staff/invitations",
        headers=admin,
        json={
            "email": "fail@fail-co.example",
            "display_name": "Fail Person",
            "role": "CONSULTANT",
            "password": PASSWORD,
            "workforce_type": "CLIENT",
        },
    )
    assert created.status_code == 201, created.text
    assert created.json()["status"] == "ACTIVE"
    login = client.post(
        "/api/v1/auth/login",
        json={"email": "fail@fail-co.example", "password": PASSWORD},
    )
    assert login.status_code == 200, login.text
    assert "fail@fail-co.example" not in _emails(client, slug, admin)
    waiting = client.get(f"/api/v1/t/{slug}/workers/not-set-up", headers=admin).json()
    assert [row["email"] for row in waiting] == ["fail@fail-co.example"]


def test_other_company_cannot_set_up_this_person(client: TestClient, engine: Engine) -> None:
    slug, tenant_id, admin = _company(client, engine, "Home Co", "admin@home-co.example")
    other, _, other_admin = _company(client, engine, "Other Co", "admin@other-co.example")
    with Session(engine) as db:
        user = User(email="home@home-co.example", display_name="Home Person", password_hash="set")
        db.add(user)
        db.flush()
        membership = Membership(
            tenant_id=uuid.UUID(tenant_id),
            user_id=user.id,
            role="CONSULTANT",
            status=MembershipStatus.ACTIVE,
            workforce_type="CLIENT",
            accepted_at=datetime.now(UTC),
        )
        db.add(membership)
        db.commit()
        membership_id = str(membership.id)
    denied = client.post(
        f"/api/v1/t/{other}/workers/not-set-up/{membership_id}",
        headers=other_admin,
        json={},
    )
    assert denied.status_code == 404
    assert "home@home-co.example" not in _emails(client, slug, admin)


def test_inhouse_worker_cannot_get_hours_setup(client: TestClient, engine: Engine) -> None:
    slug, _, admin = _company(client, engine, "Excel Co", "admin@excel-co.example")
    created = client.post(
        f"/api/v1/t/{slug}/staff/invitations",
        headers=admin,
        json={
            "email": "ina@excel-co.example",
            "display_name": "Ina House",
            "role": "CONSULTANT",
            "password": PASSWORD,
            "workforce_type": "INHOUSE",
        },
    )
    assert created.status_code == 201, created.text
    worker_id = _pick(client, slug, admin, created.json()["membership_id"])["id"]

    client_invite = client.post(
        f"/api/v1/t/{slug}/staff/invitations",
        headers=admin,
        json={
            "email": "cli@excel-co.example",
            "display_name": "Cli Ent",
            "role": "CONSULTANT",
            "password": PASSWORD,
            "workforce_type": "CLIENT",
        },
    )
    assert client_invite.status_code == 201, client_invite.text
    client_worker = _pick(client, slug, admin, client_invite.json()["membership_id"])

    from tests.test_workforce_documents import project_payload, setup_chain

    headers = {**admin, "Idempotency-Key": "excel-chain"}
    client_id, implementation_id, vendor_id = setup_chain(client, headers, slug)
    project = client.post(
        f"/api/v1/t/{slug}/projects",
        headers=headers,
        json=project_payload(client_id, implementation_id, vendor_id),
    )
    assert project.status_code == 201, project.text
    assigned = client.post(
        f"/api/v1/t/{slug}/worker-project-assignments",
        headers=admin,
        json={
            "worker_id": worker_id,
            "project_id": project.json()["id"],
            "role_title": "Analyst",
            "start_date": "2026-01-01",
            "end_date": "2026-12-31",
        },
    )
    assert assigned.status_code == 201, assigned.text
    client_assigned = client.post(
        f"/api/v1/t/{slug}/worker-project-assignments",
        headers=admin,
        json={
            "worker_id": client_worker["id"],
            "project_id": project.json()["id"],
            "role_title": "Consultant",
            "start_date": "2026-01-01",
            "end_date": "2026-12-31",
        },
    )
    assert client_assigned.status_code == 201, client_assigned.text
    policy = client.post(
        f"/api/v1/t/{slug}/timesheet-policies",
        headers=admin,
        json={
            "name": "Weekly",
            "cadence": "WEEKLY",
            "timezone": "America/New_York",
            "week_start": 0,
            "increment_minutes": 15,
            "standard_weekly_minutes": 2400,
            "standard_work_days": 5,
            "standard_daily_minutes": 480,
            "maximum_daily_minutes": 960,
            "maximum_weekly_minutes": 4800,
            "notes_required": False,
            "project_code_required": False,
            "submission_deadline_days": 2,
            "grace_period_days": 1,
            "reminder_days": [1],
            "late_behavior": "ALLOW_WITH_WARNING",
            "approval_route": "EMPLOYER_ONLY",
            "allow_withdrawal": True,
        },
    )
    assert policy.status_code == 201, policy.text
    refused = client.post(
        f"/api/v1/t/{slug}/timesheet-setups",
        headers=admin,
        json={
            "worker_project_assignment_id": assigned.json()["id"],
            "policy_id": policy.json()["id"],
            "effective_start": "2026-01-01",
            "effective_end": "2026-12-31",
            "employer_reviewer_email": "admin@excel-co.example",
        },
    )
    assert refused.status_code == 409, refused.text


def test_editing_an_active_person_does_not_create_a_record(
    client: TestClient, engine: Engine
) -> None:
    slug, tenant_id, admin = _company(client, engine, "Edit Co", "admin@edit-co.example")
    with Session(engine) as db:
        user = User(email="stay@edit-co.example", display_name="Stay Person", password_hash="set")
        db.add(user)
        db.flush()
        membership = Membership(
            tenant_id=uuid.UUID(tenant_id),
            user_id=user.id,
            role="CONSULTANT",
            status=MembershipStatus.ACTIVE,
            workforce_type="CLIENT",
            accepted_at=datetime.now(UTC),
        )
        db.add(membership)
        db.commit()
        membership_id = str(membership.id)
    updated = client.patch(
        f"/api/v1/t/{slug}/staff/{membership_id}",
        headers=admin,
        json={"display_name": "Stay Person"},
    )
    assert updated.status_code == 200, updated.text
    assert "stay@edit-co.example" not in _emails(client, slug, admin)
    waiting = client.get(f"/api/v1/t/{slug}/workers/not-set-up", headers=admin).json()
    assert [row["email"] for row in waiting] == ["stay@edit-co.example"]


def test_duplicate_email_returns_the_same_record(client: TestClient, engine: Engine) -> None:
    slug, _, admin = _company(client, engine, "Once Co", "admin@once-co.example")
    payload = {
        "email": "once@once-co.example",
        "display_name": "Once Person",
        "role": "CONSULTANT",
        "password": PASSWORD,
        "workforce_type": "CLIENT",
    }
    first = client.post(f"/api/v1/t/{slug}/staff/invitations", headers=admin, json=payload)
    assert first.status_code == 201, first.text
    again = client.post(
        f"/api/v1/t/{slug}/workers/not-set-up/{first.json()['membership_id']}",
        headers=admin,
        json={},
    )
    assert again.status_code == 200, again.text
    rows = [
        row
        for row in _workers(client, slug, admin)
        if row["work_email"] == "once@once-co.example"
    ]
    assert len(rows) == 1
    assert rows[0]["id"] == again.json()["id"]
