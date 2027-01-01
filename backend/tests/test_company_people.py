"""A company's own Inhouse and students section: who opens it, and only its own people."""

from __future__ import annotations

import uuid
from io import BytesIO

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from app.document_storage import XLSX_MIME
from tests.test_excel_timesheets import _add_member, _filled_workbook
from tests.test_platform_people import PLATFORM, _company, _invite, _student

CONTENT = _filled_workbook()


def _as(email: str) -> dict[str, str]:
    return {"X-User-Email": email}


def _role(client: TestClient, slug: str, admin: dict, code: str, permissions: list[str]) -> None:
    created = client.post(
        f"/api/v1/t/{slug}/roles",
        headers=admin,
        json={"code": code, "display_name": code.title(), "permissions": permissions},
    )
    assert created.status_code == 201, created.text


def _member(
    client: TestClient, slug: str, admin: dict, email: str, role: str, workforce_type: str = "CLIENT"
) -> str:
    created = client.post(
        f"/api/v1/t/{slug}/staff/invitations",
        headers=admin,
        json={
            "email": email,
            "display_name": email.split("@")[0].title(),
            "role": role,
            "password": "ValidPass-123!",
            "workforce_type": workforce_type,
        },
    )
    assert created.status_code == 201, created.text
    return created.json()["membership_id"]


def _upload(client: TestClient, slug: str, email: str) -> str:
    uploaded = client.post(
        f"/api/v1/t/{slug}/excel-timesheets",
        headers=_as(email),
        files={"file": ("week.xlsx", BytesIO(CONTENT), XLSX_MIME)},
    )
    assert uploaded.status_code == 201, uploaded.text
    return uploaded.json()["id"]


def test_admin_sees_people_registered_by_either_admin(client: TestClient, engine: Engine) -> None:
    slug, tenant_id, admin = _company(client, engine, "Own Co", "admin@own-co.example")
    base = f"/api/v1/t/{slug}/inhouse-students"
    assert client.get(base, headers=admin).json() == []

    ina = _member(client, slug, admin, "ina@own-co.example", "CONSULTANT", "INHOUSE")
    _member(client, slug, admin, "cli@own-co.example", "CONSULTANT", "CLIENT")
    invited = _student(client, "stu@own-co.example")
    assert invited.status_code == 201, invited.text

    people = {row["email"]: row for row in client.get(base, headers=admin).json()}
    assert {email: row["workforce_type"] for email, row in people.items()} == {
        "ina@own-co.example": "INHOUSE",
    }
    assert all("profile" not in row for row in people.values())
    student_id = invited.json()["membership_id"]
    assert client.get(f"{base}/{student_id}", headers=admin).status_code == 404

    directory = client.get(f"/api/v1/t/{slug}/staff", headers=admin).json()
    assert {"ina@own-co.example", "cli@own-co.example"} <= {row["email"] for row in directory}
    assert "stu@own-co.example" not in {row["email"] for row in directory}

    sheet = _upload(client, slug, "ina@own-co.example")
    person = client.get(f"{base}/{ina}", headers=admin).json()
    assert [row["id"] for row in person["timesheets"]] == [sheet]
    assert person["timesheets"][0]["scanned_rows"][0]["hours"] == 8
    download = client.get(f"{base}/{ina}/timesheets/{sheet}/download", headers=admin)
    assert download.status_code == 200
    assert download.content == CONTENT


def test_one_company_never_reaches_another(client: TestClient, engine: Engine) -> None:
    slug_a, _, admin_a = _company(client, engine, "Alpha Co", "admin@one.alpha")
    slug_b, tenant_b, admin_b = _company(client, engine, "Beta Co", "admin@two.betaco")
    ina = _member(client, slug_a, admin_a, "ina@one.alpha", "CONSULTANT", "INHOUSE")
    bea = _member(client, slug_b, admin_b, "bea@two.betaco", "CONSULTANT", "INHOUSE")
    invited_student = _student(client, "stu@two.betaco", password="ValidPass-123!")
    assert invited_student.status_code == 201, invited_student.text
    sheet_a = _upload(client, slug_a, "ina@one.alpha")
    sheet_b = _upload(client, slug_b, "bea@two.betaco")

    base_a = f"/api/v1/t/{slug_a}/inhouse-students"
    base_b = f"/api/v1/t/{slug_b}/inhouse-students"
    listed = client.get(base_a, headers=admin_a).json()
    assert [row["membership_id"] for row in listed] == [ina]
    assert [sheet["id"] for sheet in listed[0]["timesheets"]] == [sheet_a]

    assert client.get(f"{base_a}/{bea}", headers=admin_a).status_code == 404
    student_b = invited_student.json()["membership_id"]
    assert client.get(f"{base_b}/{student_b}", headers=admin_b).status_code == 404
    for member in (ina, bea):
        crossed = client.get(f"{base_a}/{member}/timesheets/{sheet_b}/download", headers=admin_a)
        assert crossed.status_code == 404
    for path in ("", f"/{bea}", f"/{bea}/timesheets/{sheet_b}/download"):
        assert client.get(f"{base_b}{path}", headers=admin_a).status_code in (403, 404), path
        assert client.get(f"{base_b}{path}", headers=admin_b).status_code == 200, path


def test_client_people_and_unknown_ids_are_not_found(client: TestClient, engine: Engine) -> None:
    slug, tenant_id, admin = _company(client, engine, "Type Co", "admin@type-co.example")
    cli = _member(client, slug, admin, "cli@type-co.example", "CONSULTANT", "CLIENT")
    ina = _member(client, slug, admin, "ina@type-co.example", "CONSULTANT", "INHOUSE")
    invited = _student(client, "stu@type-co.example", password="ValidPass-123!")
    assert invited.status_code == 201, invited.text
    stu = invited.json()["membership_id"]
    sheet = _upload(client, slug, "ina@type-co.example")
    base = f"/api/v1/t/{slug}/inhouse-students"
    for path in (cli, str(uuid.uuid4()), f"{stu}/timesheets/{sheet}/download"):
        assert client.get(f"{base}/{path}", headers=admin).status_code == 404, path


@pytest.mark.parametrize(
    "who", ["operations", "timesheets", "inhouse", "student", "client", "superadmin", "nobody"]
)
def test_other_roles_are_denied(client: TestClient, engine: Engine, who: str) -> None:
    slug, tenant_id, admin = _company(client, engine, "Deny Co", "admin@deny-co.example")
    ina = _member(client, slug, admin, "inhouse@deny-co.example", "CONSULTANT", "INHOUSE")
    invited = _student(client, "student@deny-co.example", password="ValidPass-123!")
    assert invited.status_code == 201, invited.text
    _member(client, slug, admin, "client@deny-co.example", "CONSULTANT", "CLIENT")
    _role(client, slug, admin, "SHEETS", ["timesheets.manage", "company.read"])
    _member(client, slug, admin, "timesheets@deny-co.example", "SHEETS")
    _add_member(
        engine,
        uuid.UUID(tenant_id),
        "operations@deny-co.example",
        "OPERATIONS_MANAGER",
        "Operations",
    )
    sheet = _upload(client, slug, "inhouse@deny-co.example")

    headers = {"superadmin": PLATFORM, "nobody": {}}.get(who, _as(f"{who}@deny-co.example"))
    # A company-free student has no membership in this company, so tenant routes 404.
    expected = {"superadmin": 404, "student": 404, "nobody": 401}.get(who, 403)
    for path in ("", f"/{ina}", f"/{ina}/timesheets/{sheet}/download"):
        response = client.get(f"/api/v1/t/{slug}/inhouse-students{path}", headers=headers)
        assert response.status_code == expected, (path, response.text)


def test_custom_roles_gain_nothing_new(client: TestClient, engine: Engine) -> None:
    slug, _, admin = _company(client, engine, "Custom Co", "admin@custom-co.example")
    ina = _member(client, slug, admin, "ina@custom-co.example", "CONSULTANT", "INHOUSE")
    sheet = _upload(client, slug, "ina@custom-co.example")
    _role(client, slug, admin, "PEOPLE", ["users.manage", "timesheets.read"])
    _role(client, slug, admin, "PEOPLE_SHEETS", ["users.manage", "timesheets.manage"])
    _member(client, slug, admin, "people@custom-co.example", "PEOPLE")
    _member(client, slug, admin, "both@custom-co.example", "PEOPLE_SHEETS")
    base = f"/api/v1/t/{slug}/inhouse-students"
    download = f"{base}/{ina}/timesheets/{sheet}/download"

    people_only = client.get(base, headers=_as("people@custom-co.example"))
    assert people_only.status_code == 200
    assert people_only.json()[0]["timesheets"] == []
    assert client.get(download, headers=_as("people@custom-co.example")).status_code == 403

    both = client.get(f"{base}/{ina}", headers=_as("both@custom-co.example"))
    assert [row["id"] for row in both.json()["timesheets"]] == [sheet]
    assert client.get(download, headers=_as("both@custom-co.example")).status_code == 200

    profile = client.get(
        f"/api/v1/t/{slug}/staff/{ina}/profile", headers=_as("both@custom-co.example")
    )
    assert profile.json()["address_hidden"] is True


def test_company_admin_cannot_invite_a_student(client: TestClient, engine: Engine) -> None:
    slug, tenant_id, admin = _company(client, engine, "Invite Co", "admin@invite-co.example")
    refused = client.post(
        f"/api/v1/t/{slug}/staff/invitations",
        headers=admin,
        json={
            "email": "stu@invite-co.example",
            "display_name": "Stu Dent",
            "role": "CONSULTANT",
            "password": "ValidPass-123!",
            "workforce_type": "STUDENT",
        },
    )
    assert refused.status_code == 422, refused.text
    allowed = _student(client, "stu@invite-co.example", password="ValidPass-123!")
    assert allowed.status_code == 201, allowed.text
    company_student = _invite(
        client, tenant_id, "stu@invite-co.example", "STUDENT", password="ValidPass-123!"
    )
    assert company_student.status_code == 422, company_student.text
    inhouse = _member(client, slug, admin, "ina@invite-co.example", "CONSULTANT", "INHOUSE")
    assert inhouse


def test_sign_in_list_says_what_each_role_is(client: TestClient, engine: Engine) -> None:
    slug, _, admin = _company(client, engine, "Label Co", "admin@label-co.example")
    _member(client, slug, admin, "ina@label-co.example", "CONSULTANT", "INHOUSE")
    rows = {
        row["email"]: row
        for row in client.get("/api/v1/platform/credentials", headers=PLATFORM).json()
    }
    assert rows["ina@label-co.example"]["role_label"] == "Consultant"
    assert "timesheets.fill" in rows["ina@label-co.example"]["permissions"]
    assert "users.manage" in rows["admin@label-co.example"]["permissions"]
