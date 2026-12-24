"""Inhouse and Student Excel timesheets."""

from __future__ import annotations

import uuid
from datetime import date
from io import BytesIO

from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from app.excel_timesheet import build_blank_template, scan_filled_workbook, stamp_template_dates
from app.models import Membership, MembershipStatus, User
from app.passwords import hash_password
from tests.test_staff_invites import _active_company


def _add_member(
    engine: Engine,
    tenant_id: uuid.UUID,
    email: str,
    role: str,
    name: str,
    workforce_type: str = "CLIENT",
) -> uuid.UUID:
    with Session(engine) as db:
        user = User(email=email, display_name=name, password_hash=hash_password("ValidPass-12!"))
        db.add(user)
        db.flush()
        membership = Membership(
            user_id=user.id,
            tenant_id=tenant_id,
            role=role,
            status=MembershipStatus.ACTIVE,
            workforce_type=workforce_type,
        )
        db.add(membership)
        db.commit()
        return membership.id


def _tenant_id(engine: Engine, slug: str) -> uuid.UUID:
    from app.models import Tenant

    with Session(engine) as db:
        return db.query(Tenant).filter(Tenant.slug == slug).one().id


def _filled_workbook(hours: float = 8) -> bytes:
    workbook = Workbook()
    sheet = workbook.active
    sheet["A1"] = "Date"
    sheet["B1"] = "Hours"
    sheet["C1"] = "Notes"
    sheet["A2"] = "12/21/2026"
    sheet["B2"] = hours
    sheet["C2"] = "Build"
    output = BytesIO()
    workbook.save(output)
    return output.getvalue()


def test_stamp_writes_usa_dates() -> None:
    stamped = stamp_template_dates(build_blank_template(), date(2026, 12, 21), date(2026, 12, 27))
    workbook = load_workbook(BytesIO(stamped))
    sheet = workbook.active
    assert sheet["A2"].value == "12/21/2026"
    assert sheet["A8"].value == "12/27/2026"


def test_scan_reads_hours() -> None:
    start, end, rows = scan_filled_workbook(_filled_workbook(7.5))
    assert start == date(2026, 12, 21)
    assert end == date(2026, 12, 21)
    assert rows[0]["date"] == "12/21/2026"
    assert rows[0]["hours"] == 7.5


def test_invite_stores_workforce_type_and_inhouse_uploads(
    client: TestClient, engine: Engine
) -> None:
    slug, token = _active_company(client, "Excel Co", "admin@excel-co.example")
    tenant_id = _tenant_id(engine, slug)
    admin = {"Authorization": f"Bearer {token}"}
    platform = {"X-User-Email": "admin@gftconnect.com"}
    created_role = client.post(
        f"/api/v1/t/{slug}/roles",
        headers=admin,
        json={
            "code": "CONSULTANT",
            "display_name": "Consultant",
            "permissions": [
                "timesheets.read",
                "timesheets.fill",
                "company.read",
                "notifications.read",
            ],
        },
    )
    assert created_role.status_code == 201, created_role.text
    password = "ValidPass-123!"

    invited = client.post(
        f"/api/v1/t/{slug}/staff/invitations",
        json={
            "email": "lee@excel-co.example",
            "display_name": "Lee Inhouse",
            "role": "CONSULTANT",
            "password": password,
            "workforce_type": "INHOUSE",
        },
        headers=admin,
    )
    assert invited.status_code == 201, invited.text
    assert invited.json()["workforce_type"] == "INHOUSE"

    client_invite = client.post(
        f"/api/v1/t/{slug}/staff/invitations",
        json={
            "email": "pat@excel-co.example",
            "display_name": "Pat Client",
            "role": "CONSULTANT",
            "password": password,
            "workforce_type": "CLIENT",
        },
        headers=admin,
    )
    assert client_invite.status_code == 201, client_invite.text
    assert client_invite.json()["workforce_type"] == "CLIENT"

    login = client.post(
        "/api/v1/auth/login",
        json={"email": "lee@excel-co.example", "password": password},
    )
    assert login.status_code == 200, login.text
    assert login.json()["workforce_type"] == "INHOUSE"

    missing_template = client.get(
        f"/api/v1/t/{slug}/excel-timesheets/template",
        headers={"X-User-Email": "lee@excel-co.example"},
    )
    assert missing_template.status_code == 404

    uploaded = client.post(
        "/api/v1/platform/excel-template",
        files={
            "file": (
                "template.xlsx",
                BytesIO(build_blank_template()),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
        headers=platform,
    )
    assert uploaded.status_code == 201, uploaded.text

    denied = client.get(
        f"/api/v1/t/{slug}/excel-timesheets/template",
        headers={"X-User-Email": "pat@excel-co.example"},
    )
    assert denied.status_code == 403

    download = client.get(
        f"/api/v1/t/{slug}/excel-timesheets/template",
        headers={"X-User-Email": "lee@excel-co.example"},
    )
    assert download.status_code == 200, download.text
    stamped = load_workbook(BytesIO(download.content))
    assert stamped.active["A2"].value
    assert "/" in str(stamped.active["A2"].value)

    filled = client.post(
        f"/api/v1/t/{slug}/excel-timesheets",
        files={
            "file": (
                "filled.xlsx",
                BytesIO(_filled_workbook()),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
        headers={"X-User-Email": "lee@excel-co.example"},
    )
    assert filled.status_code == 201, filled.text
    body = filled.json()
    assert body["scanned_rows"][0]["hours"] == 8
    assert body["scanned_rows"][0]["date"] == "12/21/2026"

    listed = client.get("/api/v1/platform/inhouse-students", headers=platform)
    assert listed.status_code == 200, listed.text
    people = listed.json()
    lee = next(row for row in people if row["email"] == "lee@excel-co.example")
    assert lee["workforce_type"] == "INHOUSE"
    assert lee["profile"]["preferred_name"]
    assert lee["timesheets"][0]["scanned_rows"][0]["hours"] == 8

    other = _add_member(engine, tenant_id, "other@excel-co.example", "WORKER", "Other", "STUDENT")
    stolen = client.get(
        f"/api/v1/t/{slug}/excel-timesheets/{body['id']}/download",
        headers={"X-User-Email": "other@excel-co.example"},
    )
    assert stolen.status_code == 404

    outsider = client.get("/api/v1/platform/inhouse-students", headers=admin)
    assert outsider.status_code == 403
    _ = other
