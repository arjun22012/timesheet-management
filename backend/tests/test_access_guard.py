"""Nobody can hand out, or take over, more access than they have."""

from __future__ import annotations

import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app.models import Membership, MembershipStatus, TenantRole, User
from app.permissions import PRIVATE_DETAILS_PERMISSION
from app.roles import ensure_system_roles
from tests.test_operational_onboarding import seed_tenant
from tests.test_person_vault import _tenant_id
from tests.test_private_details_access import Company
from tests.test_timesheets import setup_timesheet_chain

PASSWORD = "ValidPass-123!"
USER_LEAD = ["users.manage", "workforce.read", "company.read"]


@pytest.fixture
def company(client: TestClient, engine: Engine) -> Company:
    return Company(client, engine, "guard-co")


def _role(company: Company, code: str, permissions: list[str]) -> str:
    created = company.client.post(
        f"{company.api}/roles",
        headers=company.admin,
        json={"code": code, "display_name": code.title(), "permissions": permissions},
    )
    assert created.status_code == 201, created.text
    return created.json()["id"]


def _invite(company: Company, headers: dict[str, str], role: str, email: str, **extra: object):
    return company.client.post(
        f"{company.api}/staff/invitations",
        headers=headers,
        json={"email": email, "display_name": "New Person", "role": role, **extra},
    )


def _edit(company: Company, headers: dict[str, str], person: object, **changes: object):
    return company.client.patch(
        f"{company.api}/staff/{person}", headers=headers, json=changes
    )


def _membership(company: Company, person: object) -> Membership:
    with Session(company.engine) as db:
        return db.scalars(
            select(Membership).where(Membership.id == uuid.UUID(str(person)))
        ).one()


def _set_status(company: Company, person: object, status: MembershipStatus) -> None:
    with Session(company.engine) as db:
        db.scalars(
            select(Membership).where(Membership.id == uuid.UUID(str(person)))
        ).one().status = status
        db.commit()


def test_user_lead_creates_and_edits_only_roles_within_their_own_access(
    company: Company,
) -> None:
    _, lead = company.custom_member("lead", USER_LEAD)
    roles = f"{company.api}/roles"

    def create(code: str, permissions: list[str]):
        return company.client.post(
            roles,
            headers=lead,
            json={"code": code, "display_name": code, "permissions": permissions},
        )

    allowed = create("READER", ["workforce.read"])
    assert allowed.status_code == 201, allowed.text
    assert allowed.json()["can_grant"] is True
    wider = create("PAYER", ["workforce.read", "accounts.manage"])
    assert wider.status_code == 403
    assert "Create and manage invoices" in wider.json()["detail"]
    assert create("PEEKER", [PRIVATE_DETAILS_PERMISSION]).status_code == 403

    reader = f"{roles}/{allowed.json()['id']}"
    widened = company.client.patch(
        reader, headers=lead, json={"permissions": ["workforce.read", "audit.read"]}
    )
    assert widened.status_code == 403
    assert company.client.patch(reader, headers=lead, json={"permissions": []}).status_code == 422
    assert company.client.patch(
        reader, headers=lead, json={"permissions": ["company.read"]}
    ).status_code == 200

    finance = f"{roles}/{_role(company, 'FINANCE_LEAD', ['accounts.manage'])}"
    for change in ({"display_name": "Mine"}, {"permissions": ["company.read"]}, {"is_active": False}):
        assert company.client.patch(finance, headers=lead, json=change).status_code == 403
    assert company.client.delete(finance, headers=lead).status_code == 403
    assert company.client.delete(reader, headers=lead).status_code == 204


def test_user_lead_cannot_widen_the_role_they_hold(company: Company) -> None:
    person, lead = company.custom_member("lead", USER_LEAD)
    own_role = _membership(company, person).custom_role_id
    widened = company.client.patch(
        f"{company.api}/roles/{own_role}",
        headers=lead,
        json={"permissions": [*USER_LEAD, "accounts.manage"]},
    )
    assert widened.status_code == 403


def test_user_lead_assigns_only_roles_within_their_own_access(company: Company) -> None:
    person, lead = company.custom_member("lead", USER_LEAD)
    _role(company, "READER", ["workforce.read"])
    _role(company, "PAYER", ["accounts.manage"])

    assert _invite(company, lead, "READER", "ok@guard-co.example").status_code == 201
    for role in ("COMPANY_ADMIN", "OPERATIONS_MANAGER", "PAYER"):
        refused = _invite(company, lead, role, f"{role.lower()}@guard-co.example")
        assert refused.status_code == 403, role
        refused = _invite(
            company, lead, role, f"{role.lower()}@guard-co.example", password=PASSWORD
        )
        assert refused.status_code == 403, role
        assert _edit(company, lead, person, role=role).status_code == 403, role
    with Session(company.engine) as db:
        assert db.scalar(select(User).where(User.email == "payer@guard-co.example")) is None


def test_only_a_company_admin_or_the_superadmin_gives_private_details(company: Company) -> None:
    wide = [*USER_LEAD, PRIVATE_DETAILS_PERMISSION]
    lead_id, lead = company.custom_member("lead", wide)
    role = _role(company, "PRIVATE_READER", ["workforce.read", PRIVATE_DETAILS_PERMISSION])
    reader, _ = company.member("reader", "WORKER")

    assert _invite(company, lead, "PRIVATE_READER", "a@guard-co.example").status_code == 403
    assert _edit(company, lead, reader, role="PRIVATE_READER").status_code == 403
    assert company.client.patch(
        f"{company.api}/roles/{role}", headers=lead, json={"display_name": "X1"}
    ).status_code == 403

    invited = _invite(company, company.admin, "PRIVATE_READER", "b@guard-co.example")
    assert invited.status_code == 201, invited.text
    pending = invited.json()["membership_id"]
    resend = f"{company.api}/staff/{pending}/resend"
    assert company.client.post(resend, headers=lead).status_code == 403
    for change in ({"status": "ACTIVE"}, {"password": PASSWORD}):
        assert _edit(company, lead, pending, **change).status_code == 403
    assert _membership(company, pending).status == MembershipStatus.INVITED
    assert company.client.post(resend, headers=company.admin).status_code == 200

    # Changes that give nobody anything stay open to someone with the same access.
    assert _edit(company, lead, lead_id, display_name="Lead Person").status_code == 200
    assert _edit(company, lead, pending, display_name="Pending Person").status_code == 200

    platform = company.client.post(
        f"/api/v1/platform/tenants/{company.tenant_id}/invitations",
        headers={"X-User-Email": "admin@gftconnect.com"},
        json={"email": "c@guard-co.example", "display_name": "Cee", "role": "PRIVATE_READER"},
    )
    assert platform.status_code == 201, platform.text


def test_user_lead_cannot_touch_a_company_admin(company: Company) -> None:
    _, lead = company.custom_member("lead", USER_LEAD)
    owner, _ = company.member("owner", "COMPANY_ADMIN")
    _role(company, "READER", ["workforce.read"])
    changes: tuple[dict[str, str], ...] = (
        {"display_name": "Renamed"},
        {"role": "READER"},
        {"password": PASSWORD},
        {"status": "INVITED"},
        {"status": "DISABLED"},
    )
    for change in changes:
        refused = _edit(company, lead, owner, **change)
        assert refused.status_code == 403, change
        assert "Company Admin" in refused.json()["detail"]
    row = _membership(company, owner)
    assert (row.role, row.status) == ("COMPANY_ADMIN", MembershipStatus.ACTIVE)
    profile = f"{company.api}/staff/{owner}/profile"
    renamed = {"preferred_name": "Renamed"}
    assert company.client.get(profile, headers=lead).json()["can_edit"] is False
    assert company.client.patch(profile, headers=lead, json=renamed).status_code == 403
    assert company.client.get(profile, headers=company.admin).json()["can_edit"] is True
    assert company.client.patch(profile, headers=company.admin, json=renamed).status_code == 200
    _set_status(company, owner, MembershipStatus.INVITED)
    resend = f"{company.api}/staff/{owner}/resend"
    assert company.client.post(resend, headers=lead).status_code == 403
    assert _edit(company, company.admin, owner, password=PASSWORD).status_code == 200


def test_admin_role_given_through_a_linked_role_is_protected_too(company: Company) -> None:
    _, lead = company.custom_member("lead", USER_LEAD)
    person, _ = company.member("linked", "CUSTOM")
    with Session(company.engine) as db:
        ensure_system_roles(db, company.tenant_id)
        admin_role = db.scalars(
            select(TenantRole).where(
                TenantRole.tenant_id == company.tenant_id, TenantRole.code == "COMPANY_ADMIN"
            )
        ).one()
        db.scalars(select(Membership).where(Membership.id == person)).one().custom_role_id = (
            admin_role.id
        )
        db.commit()
    assert _edit(company, lead, person, password=PASSWORD).status_code == 403


def test_user_lead_cannot_take_over_someone_with_more_access(company: Company) -> None:
    lead_id, lead = company.custom_member("lead", USER_LEAD)
    payer, _ = company.custom_member("payer", ["accounts.manage"])
    peer, _ = company.custom_member("peer", ["workforce.read"])
    assert _edit(company, lead, payer, password=PASSWORD).status_code == 403
    assert _edit(company, lead, peer, password=PASSWORD).status_code == 200
    assert _edit(company, lead, lead_id, password=PASSWORD, status="ACTIVE").status_code == 200

    people = {
        row["email"].split("@")[0]: row
        for row in company.client.get(f"{company.api}/staff", headers=lead).json()
    }
    assert people["payer"]["can_manage"] is False
    assert "Company Admin" in people["payer"]["manage_note"]
    assert people["admin"]["can_manage"] is False
    assert people["peer"]["can_manage"] is True


def test_company_admin_keeps_full_control(company: Company) -> None:
    person, _ = company.member("person", "WORKER")
    _role(company, "PRIVATE_READER", [PRIVATE_DETAILS_PERMISSION])
    for role in ("PRIVATE_READER", "OPERATIONS_MANAGER", "COMPANY_ADMIN"):
        changed = _edit(company, company.admin, person, role=role, password=PASSWORD)
        assert changed.status_code == 200, changed.text
        assert changed.json()["can_manage"] is True
    roles = company.client.get(f"{company.api}/roles", headers=company.admin).json()
    assert all(row["can_grant"] for row in roles)


def test_saving_someone_with_an_older_role_unchanged_still_works(company: Company) -> None:
    person, _ = company.member("older", "WORKER")
    saved = _edit(
        company, company.admin, person, role="WORKER", status="ACTIVE", display_name="Older Name"
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["display_name"] == "Older Name"
    assert saved.json()["role"] == "WORKER"


def test_role_and_permission_lists_say_what_the_viewer_may_give(company: Company) -> None:
    _, lead = company.custom_member("lead", USER_LEAD)
    roles = {
        row["code"]: row
        for row in company.client.get(f"{company.api}/roles", headers=lead).json()
    }
    assert roles["COMPANY_ADMIN"]["can_grant"] is False
    assert roles["OPERATIONS_MANAGER"]["can_grant"] is False
    assert roles["ROLE_LEAD"]["can_grant"] is True
    catalog = {
        row["code"]: row["can_grant"]
        for row in company.client.get(f"{company.api}/roles/catalog", headers=lead).json()
    }
    assert {code for code, allowed in catalog.items() if allowed} == set(USER_LEAD)


@pytest.mark.parametrize("target", ["superadmin", "other company"])
def test_one_company_cannot_take_over_a_login_used_elsewhere(
    company: Company, tmp_path, target: str
) -> None:
    seed_tenant(company.engine, "else-co", "owner@else-co.example")
    email = "admin@gftconnect.com" if target == "superadmin" else "owner@else-co.example"
    _role(company, "READER", ["workforce.read"])
    with Session(company.engine) as db:
        name = db.scalars(select(User.display_name).where(User.email == email)).one()

    refused = _invite(company, company.admin, "READER", email, password=PASSWORD)
    assert refused.status_code == 409

    invited = _invite(company, company.admin, "READER", email)
    assert invited.status_code == 201, invited.text
    person = invited.json()["membership_id"]
    resent = company.client.post(
        f"{company.api}/staff/{person}/resend", headers=company.admin
    )
    for result in (invited.json(), resent.json()):
        assert result["link_by_email_only"] is True
        assert result["invite_url"] is None
        assert result["invitation_preview"] is None
    assert any(
        "/invitations/" in mail.read_text(encoding="utf-8")
        for mail in (tmp_path / "mail").glob("*.eml")
    )
    assert _edit(company, company.admin, person, password=PASSWORD).status_code == 403
    with Session(company.engine) as db:
        assert db.scalars(select(User.display_name).where(User.email == email)).one() == name

    new_person = _invite(company, company.admin, "READER", "brand.new@guard-co.example")
    assert "/invitations/" in new_person.json()["invite_url"]


def test_timesheet_portal_invite_cannot_reset_or_restore_a_person(
    client: TestClient, engine: Engine
) -> None:
    chain = setup_timesheet_chain(client, engine)
    headers = {"X-User-Email": chain["admin_email"]}
    url = f"/api/v1/t/timeco/timesheet-setups/{chain['setup_id']}/invite"

    def invite():
        return client.post(url, headers=headers, json={"display_name": "Worker One"})

    first = invite()
    assert "/invitations/" in first.json()["invite_url"]

    def set_status(status: MembershipStatus) -> None:
        with Session(engine) as db:
            db.scalars(
                select(Membership)
                .join(User, User.id == Membership.user_id)
                .where(
                    User.email == "worker@timeco.co.uk",
                    Membership.tenant_id == _tenant_id(engine, "timeco"),
                )
            ).one().status = status
            db.commit()

    set_status(MembershipStatus.ACTIVE)
    in_use = invite()
    assert in_use.status_code == 200
    assert in_use.json()["invite_url"] is None
    assert in_use.json()["invitation_preview"] is None
    set_status(MembershipStatus.DISABLED)
    assert invite().status_code == 409
