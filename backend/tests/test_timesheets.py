import re
import uuid
from datetime import date
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app.models import Membership, MembershipStatus, User
from app.timesheet_api import generate_period_windows, period_bounds
from app.timesheet_models import TimesheetEntry, TimesheetPolicy, TimesheetVersion
from tests.test_operational_onboarding import seed_tenant
from tests.test_workforce_documents import (
    project_payload,
    setup_chain,
    worker_payload,
)


def add_reviewer(
    engine: Engine,
    tenant_email: str,
    email: str,
    role: str,
) -> None:
    with Session(engine) as db:
        admin_membership = db.scalar(
            select(Membership).join(User).where(User.email == tenant_email)
        )
        assert admin_membership is not None
        user = User(email=email, display_name=role.title())
        db.add(user)
        db.flush()
        db.add(
            Membership(
                tenant_id=admin_membership.tenant_id,
                user_id=user.id,
                role=role,
                status=MembershipStatus.ACTIVE,
            )
        )
        db.commit()


def setup_timesheet_chain(client: TestClient, engine: Engine) -> dict[str, str]:
    seed_tenant(engine, "timeco", "admin@timeco.test")
    add_reviewer(engine, "admin@timeco.test", "client-reviewer@timeco.co.uk", "CLIENT_REVIEWER")
    add_reviewer(engine, "admin@timeco.test", "approver@timeco.co.uk", "TIMESHEET_APPROVER")
    headers = {
        "X-User-Email": "admin@timeco.test",
        "Idempotency-Key": "timesheet-chain",
    }
    client_id, implementation_id, vendor_id = setup_chain(client, headers, "timeco")
    worker_data = worker_payload()
    worker_data["work_email"] = "worker@timeco.co.uk"
    worker_response = client.post(
        "/api/v1/t/timeco/workers",
        json=worker_data,
        headers=headers,
    )
    assert worker_response.status_code == 201, worker_response.text
    worker = worker_response.json()
    project_response = client.post(
        "/api/v1/t/timeco/projects",
        json=project_payload(client_id, implementation_id, vendor_id),
        headers=headers,
    )
    assert project_response.status_code == 201, project_response.text
    project = project_response.json()
    assignment = client.post(
        "/api/v1/t/timeco/worker-project-assignments",
        json={
            "worker_id": worker["id"],
            "project_id": project["id"],
            "role_title": "Engineer",
            "start_date": "2026-01-01",
            "end_date": "2026-12-31",
        },
        headers=headers,
    ).json()
    policy = client.post(
        "/api/v1/t/timeco/timesheet-policies",
        json={
            "name": "Sequential weekly",
            "cadence": "WEEKLY",
            "timezone": "Europe/London",
            "week_start": 0,
            "increment_minutes": 15,
            "standard_weekly_minutes": 2400,
            "standard_work_days": 5,
            "standard_daily_minutes": 480,
            "maximum_daily_minutes": 960,
            "maximum_weekly_minutes": 4800,
            "notes_required": True,
            "project_code_required": True,
            "submission_deadline_days": 2,
            "grace_period_days": 1,
            "reminder_days": [2, 1, 0],
            "late_behavior": "ALLOW_WITH_WARNING",
            "approval_route": "CLIENT_THEN_EMPLOYER",
            "allow_withdrawal": True,
        },
        headers=headers,
    )
    assert policy.status_code == 201
    setup = client.post(
        "/api/v1/t/timeco/timesheet-setups",
        json={
            "worker_project_assignment_id": assignment["id"],
            "policy_id": policy.json()["id"],
            "effective_start": "2026-01-01",
            "effective_end": "2026-12-31",
            "client_reviewer_email": "client-reviewer@timeco.co.uk",
            "employer_reviewer_email": "approver@timeco.co.uk",
        },
        headers=headers,
    )
    assert setup.status_code == 201
    return {
        "setup_id": setup.json()["id"],
        "worker_id": worker["id"],
        "assignment_id": assignment["id"],
        "project_id": project["id"],
        "client_id": client_id,
        "admin_email": "admin@timeco.test",
    }


def accept_worker_invitation(client: TestClient, preview_path: str) -> None:
    preview = Path(preview_path).read_text(encoding="utf-8")
    match = re.search(r"/invitations/([A-Za-z0-9_-]+)", preview)
    assert match
    accepted = client.post(f"/api/v1/invitations/{match.group(1)}/accept", json={"password": "WorkerPortal-Pass-2026!"})
    assert accepted.status_code == 200


def test_complete_sequential_timesheet_workflow_and_immutable_versions(
    client: TestClient,
    engine: Engine,
) -> None:
    chain = setup_timesheet_chain(client, engine)
    admin_headers = {"X-User-Email": chain["admin_email"]}
    invited = client.post(
        f"/api/v1/t/timeco/timesheet-setups/{chain['setup_id']}/invite",
        json={"display_name": "Worker One"},
        headers=admin_headers,
    )
    assert invited.status_code == 200
    accept_worker_invitation(client, invited.json()["invitation_preview"])
    worker_headers = {"X-User-Email": "worker@timeco.co.uk"}

    period = client.post(
        "/api/v1/t/timeco/timesheets/periods",
        json={"setup_id": chain["setup_id"], "anchor_date": "2026-06-10"},
        headers=worker_headers,
    )
    assert period.status_code == 201
    sheet = period.json()
    assert sheet["period_start"] == "2026-06-08"
    assert sheet["period_end"] == "2026-06-14"
    # F-P0-2 / BUG-OPEN-TS: weekday draft rows exist so worker can open and fill.
    assert len(sheet["entries"]) == 5
    assert all(entry["regular_minutes"] == 0 for entry in sheet["entries"])
    assert [entry["work_date"] for entry in sheet["entries"]] == [
        "2026-06-08",
        "2026-06-09",
        "2026-06-10",
        "2026-06-11",
        "2026-06-12",
    ]

    entries = [
        {
            "work_date": f"2026-06-{day:02d}",
            "regular_minutes": 480,
            "overtime_minutes": 0,
            "other_minutes": 0,
            "description": "Client delivery",
            "project_code": "TIMECO",
        }
        for day in range(8, 13)
    ]
    saved = client.put(
        f"/api/v1/t/timeco/timesheets/{sheet['id']}/entries",
        json={"entries": entries},
        headers={**worker_headers, "If-Match": '"1"'},
    )
    assert saved.status_code == 200
    assert saved.json()["version"]["total_minutes"] == 2400

    pdf = b"%PDF-1.4\ntimesheet evidence\n%%EOF"
    uploaded = client.post(
        f"/api/v1/t/timeco/timesheets/{sheet['id']}/supporting-documents",
        files={"file": ("evidence.pdf", pdf, "application/pdf")},
        headers=worker_headers,
    )
    assert uploaded.status_code == 201
    assert uploaded.json()["detected_mime"] == "application/pdf"

    # MTWO-80: non-PDF attachments are rejected with a clear message.
    png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 16
    rejected_png = client.post(
        f"/api/v1/t/timeco/timesheets/{sheet['id']}/supporting-documents",
        files={"file": ("shot.png", png, "image/png")},
        headers=worker_headers,
    )
    assert rejected_png.status_code == 415
    assert "PDF" in rejected_png.json()["detail"]
    rejected_ext = client.post(
        f"/api/v1/t/timeco/timesheets/{sheet['id']}/supporting-documents",
        files={"file": ("evidence.txt", pdf, "application/pdf")},
        headers=worker_headers,
    )
    assert rejected_ext.status_code == 415
    assert "PDF" in rejected_ext.json()["detail"]

    too_big = b"%PDF-1.4\n" + (b"a" * (5 * 1024 * 1024))
    rejected_size = client.post(
        f"/api/v1/t/timeco/timesheets/{sheet['id']}/supporting-documents",
        files={"file": ("huge.pdf", too_big, "application/pdf")},
        headers=worker_headers,
    )
    assert rejected_size.status_code == 413
    assert "under 5 MB" in rejected_size.json()["detail"]

    pdf_v2 = b"%PDF-1.4\ntimesheet evidence v2\n%%EOF"
    replaced = client.post(
        f"/api/v1/t/timeco/timesheets/{sheet['id']}/supporting-documents/{uploaded.json()['id']}/replace",
        files={"file": ("evidence-v2.pdf", pdf_v2, "application/pdf")},
        headers=worker_headers,
    )
    assert replaced.status_code == 200
    assert replaced.json()["filename"] == "evidence-v2.pdf"
    assert replaced.json()["version_number"] == 2

    submitted = client.post(
        f"/api/v1/t/timeco/timesheets/{sheet['id']}/submit",
        headers={**worker_headers, "If-Match": '"2"'},
    )
    assert submitted.status_code == 200
    assert submitted.json()["version"]["state"] == "SUBMITTED"
    version_one = submitted.json()["version"]["id"]
    assert submitted.json()["version"]["policy_snapshot"]["standard_weekly_minutes"] == 2400

    immutable_save = client.put(
        f"/api/v1/t/timeco/timesheets/{sheet['id']}/entries",
        json={"entries": entries},
        headers={**worker_headers, "If-Match": '"3"'},
    )
    assert immutable_save.status_code == 409

    out_of_order = client.post(
        f"/api/v1/t/timeco/timesheets/{sheet['id']}/versions/{version_one}/review",
        json={"decision": "APPROVE", "comment": "Employer approval"},
        headers={"X-User-Email": "approver@timeco.co.uk", "If-Match": '"3"'},
    )
    assert out_of_order.status_code == 403
    client_approved = client.post(
        f"/api/v1/t/timeco/timesheets/{sheet['id']}/versions/{version_one}/review",
        json={"decision": "APPROVE", "comment": "Client approved"},
        headers={"X-User-Email": "client-reviewer@timeco.co.uk", "If-Match": '"3"'},
    )
    assert client_approved.status_code == 200
    assert client_approved.json()["status"] == "IN_REVIEW"
    rejected = client.post(
        f"/api/v1/t/timeco/timesheets/{sheet['id']}/versions/{version_one}/review",
        json={"decision": "REJECT", "comment": "Correct the supporting narrative"},
        headers={"X-User-Email": "approver@timeco.co.uk", "If-Match": '"4"'},
    )
    assert rejected.status_code == 200
    assert rejected.json()["version"]["version_number"] == 2
    assert rejected.json()["version"]["state"] == "DRAFT"
    assert [
        {key: item[key] for key in entries[0]} for item in rejected.json()["entries"]
    ] == entries

    resaved = client.put(
        f"/api/v1/t/timeco/timesheets/{sheet['id']}/entries",
        json={"entries": entries},
        headers={**worker_headers, "If-Match": '"5"'},
    )
    assert resaved.status_code == 200
    resubmitted = client.post(
        f"/api/v1/t/timeco/timesheets/{sheet['id']}/submit",
        headers={**worker_headers, "If-Match": '"6"'},
    )
    version_two = resubmitted.json()["version"]["id"]
    first_review = client.post(
        f"/api/v1/t/timeco/timesheets/{sheet['id']}/versions/{version_two}/review",
        json={"decision": "APPROVE", "comment": "Client approved correction"},
        headers={"X-User-Email": "client-reviewer@timeco.co.uk", "If-Match": '"7"'},
    )
    assert first_review.status_code == 200
    approved = client.post(
        f"/api/v1/t/timeco/timesheets/{sheet['id']}/versions/{version_two}/review",
        json={"decision": "APPROVE", "comment": "Employer approved correction"},
        headers={"X-User-Email": "approver@timeco.co.uk", "If-Match": '"8"'},
    )
    assert approved.status_code == 200
    assert approved.json()["status"] == "APPROVED"

    correction = client.post(
        f"/api/v1/t/timeco/timesheets/{sheet['id']}/corrections",
        headers={**worker_headers, "If-Match": '"9"'},
    )
    assert correction.status_code == 200
    assert correction.json()["version"]["version_number"] == 3
    versions = client.get(
        f"/api/v1/t/timeco/timesheets/{sheet['id']}/versions",
        headers=worker_headers,
    )
    assert [(item["version_number"], item["state"]) for item in versions.json()] == [
        (3, "DRAFT"),
        (2, "APPROVED"),
        (1, "REJECTED"),
    ]
    reviews = client.get(
        f"/api/v1/t/timeco/timesheets/{sheet['id']}/reviews",
        headers=worker_headers,
    )
    assert len(reviews.json()) == 4
    dashboard = client.get("/api/v1/t/timeco/timesheet-dashboard", headers=worker_headers)
    assert dashboard.status_code == 200
    assert len(dashboard.json()["active_setups"]) == 1

    with Session(engine) as db:
        stored_one = db.get(TimesheetVersion, uuid.UUID(version_one))
        assert stored_one is not None
        assert stored_one.state == "REJECTED"
        assert stored_one.total_minutes == 2400
        assert (
            len(
                db.scalars(
                    select(TimesheetEntry).where(TimesheetEntry.version_id == stored_one.id)
                ).all()
            )
            == 5
        )


def test_admin_generate_clock_entries_and_admin_decision(
    client: TestClient,
    engine: Engine,
) -> None:
    chain = setup_timesheet_chain(client, engine)
    admin_headers = {"X-User-Email": chain["admin_email"]}
    invited = client.post(
        f"/api/v1/t/timeco/timesheet-setups/{chain['setup_id']}/invite",
        json={"display_name": "Worker One"},
        headers=admin_headers,
    )
    assert invited.status_code == 200
    accept_worker_invitation(client, invited.json()["invitation_preview"])
    worker_headers = {"X-User-Email": "worker@timeco.co.uk"}

    generated = client.post(
        "/api/v1/t/timeco/timesheets/generate",
        json={
            "mode": "MONTH",
            "start_date": "2026-06-01",
            "all_employees": True,
        },
        headers=admin_headers,
    )
    assert generated.status_code == 201, generated.text
    body = generated.json()
    # Monthly = 4 weekly sheets from start_date (not one calendar-month sheet).
    assert body["created_count"] == 4
    assert body["period_start"] == "2026-06-01"
    assert body["period_end"] == "2026-06-28"
    sheet_id = body["timesheet_ids"][0]

    listed = client.get("/api/v1/t/timeco/timesheets", headers=worker_headers)
    assert listed.status_code == 200
    mine = [row for row in listed.json() if row["id"] == sheet_id]
    assert len(mine) == 1
    assert mine[0]["status"] == "PENDING_SUBMISSION"
    assert mine[0]["employee_number"]

    detail = client.get(f"/api/v1/t/timeco/timesheets/{sheet_id}", headers=worker_headers).json()
    # First weekly sheet of the monthly batch should already expose weekday rows.
    assert len(detail["entries"]) >= 5
    assert all(entry["regular_minutes"] == 0 for entry in detail["entries"])
    saved = client.put(
        f"/api/v1/t/timeco/timesheets/{sheet_id}/entries",
        json={
            "entries": [
                {
                    "work_date": "2026-06-02",
                    "check_in": "09:00:00",
                    "check_out": "17:00:00",
                    "break_minutes": 60,
                    "overtime_minutes": 0,
                    "other_minutes": 0,
                    "description": "Delivery work",
                    "project_code": "PRJ-1",
                    "task_name": "Implementation",
                }
            ]
        },
        headers={**worker_headers, "If-Match": f'"{detail["etag"]}"'},
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["status"] == "DRAFT"
    assert saved.json()["entries"][0]["regular_minutes"] == 420
    assert saved.json()["version"]["total_minutes"] == 420

    submitted = client.post(
        f"/api/v1/t/timeco/timesheets/{sheet_id}/submit",
        headers={**worker_headers, "If-Match": f'"{saved.json()["etag"]}"'},
    )
    assert submitted.status_code == 200
    assert submitted.json()["status"] == "SUBMITTED"

    decided = client.post(
        f"/api/v1/t/timeco/timesheets/{sheet_id}/admin-decision",
        json={"decision": "REQUEST_REVISION", "comment": "Please add Friday hours"},
        headers={**admin_headers, "If-Match": f'"{submitted.json()["etag"]}"'},
    )
    assert decided.status_code == 200, decided.text
    assert decided.json()["status"] == "REVISION_REQUESTED"
    assert decided.json()["version"]["state"] == "DRAFT"


def test_period_cadences_cross_tenant_scope_and_migration_guards(
    client: TestClient,
    engine: Engine,
) -> None:
    chain = setup_timesheet_chain(client, engine)
    weekly = TimesheetPolicy(
        name="unit",
        cadence="WEEKLY",
        timezone="UTC",
        week_start=0,
        increment_minutes=15,
        standard_weekly_minutes=2400,
        standard_work_days=5,
        standard_daily_minutes=480,
        maximum_daily_minutes=960,
        maximum_weekly_minutes=4800,
        reminder_days=[],
        approval_route="CLIENT_ONLY",
    )
    weekly.cadence = "BIWEEKLY"
    assert period_bounds(weekly, date(2026, 6, 17), date(2026, 6, 1)) == (
        date(2026, 6, 15),
        date(2026, 6, 28),
    )
    weekly.cadence = "MONTHLY"
    assert period_bounds(weekly, date(2026, 2, 15), date(2026, 1, 1)) == (
        date(2026, 2, 1),
        date(2026, 2, 28),
    )

    seed_tenant(engine, "other-timeco", "admin@other-timeco.test")
    hidden = client.get(
        "/api/v1/t/other-timeco/timesheet-setups",
        headers={"X-User-Email": "admin@other-timeco.test"},
    )
    assert hidden.status_code == 200
    assert all(item["id"] != chain["setup_id"] for item in hidden.json())

    migration = (
        Path(__file__).parents[1] / "migrations" / "versions" / "0005_timesheet_workflow.py"
    ).read_text(encoding="utf-8")
    assert "FORCE ROW LEVEL SECURITY" in migration
    assert "enforce_immutable_timesheet_version" in migration
    assert "entries may change only on draft versions" in migration
    assert "DEFERRABLE INITIALLY DEFERRED" in migration
    assert "timesheet_version_documents" in migration


def test_generate_period_windows_cover_weekly_biweekly_monthly_custom() -> None:
    # Monthly = exactly 4 weekly sheets from start_date (legacy year/month → 1st).
    assert generate_period_windows("MONTH", year=2026, month=6) == [
        (date(2026, 6, 1), date(2026, 6, 7)),
        (date(2026, 6, 8), date(2026, 6, 14)),
        (date(2026, 6, 15), date(2026, 6, 21)),
        (date(2026, 6, 22), date(2026, 6, 28)),
    ]
    assert generate_period_windows(
        "MONTH",
        start_date=date(2026, 6, 1),
        week_start=0,
    ) == [
        (date(2026, 6, 1), date(2026, 6, 7)),
        (date(2026, 6, 8), date(2026, 6, 14)),
        (date(2026, 6, 15), date(2026, 6, 21)),
        (date(2026, 6, 22), date(2026, 6, 28)),
    ]
    # Mid-week start: clip first week; never create a partial 5th week past start+27.
    assert generate_period_windows(
        "MONTH",
        start_date=date(2026, 6, 3),
        week_start=0,
    ) == [
        (date(2026, 6, 3), date(2026, 6, 7)),
        (date(2026, 6, 8), date(2026, 6, 14)),
        (date(2026, 6, 15), date(2026, 6, 21)),
        (date(2026, 6, 22), date(2026, 6, 28)),
    ]
    # CUSTOM same policy week → one exact start–end sheet.
    assert generate_period_windows(
        "CUSTOM",
        start_date=date(2026, 6, 3),
        end_date=date(2026, 6, 5),
        week_start=0,
    ) == [(date(2026, 6, 3), date(2026, 6, 5))]
    # CUSTOM cross-week → one clipped sheet per intersecting policy week (same as WEEKLY).
    assert generate_period_windows(
        "CUSTOM",
        start_date=date(2026, 6, 3),
        end_date=date(2026, 6, 10),
        week_start=0,
    ) == [
        (date(2026, 6, 3), date(2026, 6, 7)),
        (date(2026, 6, 8), date(2026, 6, 10)),
    ]
    weekly = generate_period_windows(
        "WEEKLY",
        start_date=date(2026, 6, 1),
        end_date=date(2026, 6, 14),
        week_start=0,
    )
    assert weekly == [
        (date(2026, 6, 1), date(2026, 6, 7)),
        (date(2026, 6, 8), date(2026, 6, 14)),
    ]
    # BUG-07: mid-week selection must clip to the picked range (not expand to full weeks).
    weekly_clipped = generate_period_windows(
        "WEEKLY",
        start_date=date(2026, 6, 3),
        end_date=date(2026, 6, 10),
        week_start=0,
    )
    assert weekly_clipped == [
        (date(2026, 6, 3), date(2026, 6, 7)),
        (date(2026, 6, 8), date(2026, 6, 10)),
    ]
    biweekly = generate_period_windows(
        "BIWEEKLY",
        start_date=date(2026, 6, 1),
        end_date=date(2026, 6, 28),
        week_start=0,
    )
    assert biweekly == [
        (date(2026, 6, 1), date(2026, 6, 14)),
        (date(2026, 6, 15), date(2026, 6, 28)),
    ]


def test_admin_generate_weekly_biweekly_and_custom_ranges(
    client: TestClient,
    engine: Engine,
) -> None:
    chain = setup_timesheet_chain(client, engine)
    admin_headers = {"X-User-Email": chain["admin_email"]}

    weekly = client.post(
        "/api/v1/t/timeco/timesheets/generate",
        json={
            "mode": "WEEKLY",
            "start_date": "2026-06-01",
            "end_date": "2026-06-14",
            "all_employees": True,
        },
        headers=admin_headers,
    )
    assert weekly.status_code == 201, weekly.text
    weekly_body = weekly.json()
    assert weekly_body["created_count"] == 2
    assert weekly_body["period_start"] == "2026-06-01"
    assert weekly_body["period_end"] == "2026-06-14"

    biweekly = client.post(
        "/api/v1/t/timeco/timesheets/generate",
        json={
            "mode": "BIWEEKLY",
            "start_date": "2026-07-06",
            "end_date": "2026-08-02",
            "all_employees": True,
        },
        headers=admin_headers,
    )
    assert biweekly.status_code == 201, biweekly.text
    assert biweekly.json()["created_count"] == 2
    assert biweekly.json()["period_start"] == "2026-07-06"
    assert biweekly.json()["period_end"] == "2026-08-02"

    # Same-week CUSTOM (Mon–Sun) → one exact start–end sheet.
    custom = client.post(
        "/api/v1/t/timeco/timesheets/generate",
        json={
            "mode": "CUSTOM",
            "start_date": "2026-08-03",
            "end_date": "2026-08-09",
            "all_employees": True,
        },
        headers=admin_headers,
    )
    assert custom.status_code == 201, custom.text
    assert custom.json()["created_count"] == 1
    assert custom.json()["period_start"] == "2026-08-03"
    assert custom.json()["period_end"] == "2026-08-09"


def test_admin_generate_custom_cross_week_splits_into_weekly_sheets(
    client: TestClient,
    engine: Engine,
) -> None:
    """CUSTOM that crosses a policy week boundary creates one clipped sheet per week."""
    chain = setup_timesheet_chain(client, engine)
    admin_headers = {"X-User-Email": chain["admin_email"]}

    generated = client.post(
        "/api/v1/t/timeco/timesheets/generate",
        json={
            "mode": "CUSTOM",
            "start_date": "2026-11-04",
            "end_date": "2026-11-12",
            "week_start": 0,
            "all_employees": True,
        },
        headers=admin_headers,
    )
    assert generated.status_code == 201, generated.text
    body = generated.json()
    assert body["created_count"] == 2
    assert body["period_start"] == "2026-11-04"
    assert body["period_end"] == "2026-11-12"
    assert len(body["timesheet_ids"]) == 2

    listed = client.get("/api/v1/t/timeco/timesheets", headers=admin_headers)
    assert listed.status_code == 200
    created = {
        (row["period_start"], row["period_end"])
        for row in listed.json()
        if row["id"] in body["timesheet_ids"]
    }
    # Wed 11/04–Sun 11/08, then Mon 11/09–Thu 11/12 (week_start=Monday).
    assert created == {
        ("2026-11-04", "2026-11-08"),
        ("2026-11-09", "2026-11-12"),
    }

    again = client.post(
        "/api/v1/t/timeco/timesheets/generate",
        json={
            "mode": "CUSTOM",
            "start_date": "2026-11-04",
            "end_date": "2026-11-12",
            "week_start": 0,
            "all_employees": True,
        },
        headers=admin_headers,
    )
    assert again.status_code == 200, again.text
    assert again.json()["created_count"] == 0
    assert again.json()["existing_count"] == 2


def test_admin_generate_monthly_creates_four_weekly_sheets(
    client: TestClient,
    engine: Engine,
) -> None:
    """Monthly generate creates exactly four weekly sheets from a fixed start_date."""
    chain = setup_timesheet_chain(client, engine)
    admin_headers = {"X-User-Email": chain["admin_email"]}

    generated = client.post(
        "/api/v1/t/timeco/timesheets/generate",
        json={
            "mode": "MONTH",
            "start_date": "2026-10-05",
            "week_start": 0,
            "all_employees": True,
        },
        headers=admin_headers,
    )
    assert generated.status_code == 201, generated.text
    body = generated.json()
    assert body["created_count"] == 4
    assert body["period_start"] == "2026-10-05"
    assert body["period_end"] == "2026-11-01"
    assert len(body["timesheet_ids"]) == 4

    listed = client.get("/api/v1/t/timeco/timesheets", headers=admin_headers)
    assert listed.status_code == 200
    created = {
        (row["period_start"], row["period_end"])
        for row in listed.json()
        if row["id"] in body["timesheet_ids"]
    }
    assert created == {
        ("2026-10-05", "2026-10-11"),
        ("2026-10-12", "2026-10-18"),
        ("2026-10-19", "2026-10-25"),
        ("2026-10-26", "2026-11-01"),
    }

    # Idempotent re-generate reports existing sheets instead of duplicating.
    again = client.post(
        "/api/v1/t/timeco/timesheets/generate",
        json={
            "mode": "MONTH",
            "start_date": "2026-10-05",
            "week_start": 0,
            "all_employees": True,
        },
        headers=admin_headers,
    )
    assert again.status_code == 200, again.text
    assert again.json()["created_count"] == 0
    assert again.json()["existing_count"] == 4


def test_generate_rejects_overlapping_periods_across_modes(
    client: TestClient,
    engine: Engine,
) -> None:
    """BUG-05: weekly sheet then overlapping custom range must 422."""
    chain = setup_timesheet_chain(client, engine)
    admin_headers = {"X-User-Email": chain["admin_email"]}
    weekly = client.post(
        "/api/v1/t/timeco/timesheets/generate",
        json={
            "mode": "WEEKLY",
            "start_date": "2026-09-07",
            "end_date": "2026-09-13",
            "all_employees": True,
        },
        headers=admin_headers,
    )
    assert weekly.status_code == 201, weekly.text
    assert weekly.json()["created_count"] == 1

    overlap = client.post(
        "/api/v1/t/timeco/timesheets/generate",
        json={
            "mode": "CUSTOM",
            "start_date": "2026-09-10",
            "end_date": "2026-09-12",
            "all_employees": True,
        },
        headers=admin_headers,
    )
    assert overlap.status_code == 422
    assert "overlap" in overlap.json()["detail"].lower()


def test_generate_reports_assignment_without_setup(
    client: TestClient,
    engine: Engine,
) -> None:
    """BUG-GEN-EMPTY: selected worker with assignment but no setup gets a precise skip reason."""
    seed_tenant(engine, "timeco", "admin@timeco.test")
    headers = {
        "X-User-Email": "admin@timeco.test",
        "Idempotency-Key": "generate-empty-diag",
    }
    client_id, implementation_id, vendor_id = setup_chain(client, headers, "timeco")
    worker_data = worker_payload()
    worker_data["work_email"] = "nosetup@timeco.co.uk"
    worker_data["employee_number"] = "11233"
    worker_data["legal_first_name"] = "Padmavathi"
    worker_data["legal_last_name"] = "Kurri"
    worker = client.post(
        "/api/v1/t/timeco/workers",
        json=worker_data,
        headers=headers,
    )
    assert worker.status_code == 201, worker.text
    worker_id = worker.json()["id"]
    project = client.post(
        "/api/v1/t/timeco/projects",
        json=project_payload(client_id, implementation_id, vendor_id),
        headers=headers,
    )
    assert project.status_code == 201, project.text
    assignment = client.post(
        "/api/v1/t/timeco/worker-project-assignments",
        json={
            "worker_id": worker_id,
            "project_id": project.json()["id"],
            "role_title": "Developer",
            "start_date": "2026-12-07",
            "end_date": "2026-12-14",
        },
        headers=headers,
    )
    assert assignment.status_code == 201, assignment.text

    generated = client.post(
        "/api/v1/t/timeco/timesheets/generate",
        json={
            "mode": "CUSTOM",
            "start_date": "2026-12-01",
            "end_date": "2026-12-07",
            "all_employees": False,
            "worker_ids": [worker_id],
        },
        headers={"X-User-Email": "admin@timeco.test"},
    )
    assert generated.status_code == 200, generated.text
    body = generated.json()
    assert body["created_count"] == 0
    assert body["existing_count"] == 0
    assert body["eligible_employees"] == 0
    assert body["skip_reasons"]
    reason = body["skip_reasons"][0]
    assert reason["code"] == "ASSIGNMENT_WITHOUT_SETUP"
    assert "11233" in reason["message"]
    assert "no timesheet setup" in reason["message"].lower()
    assert reason["assignment_id"] == assignment.json()["id"]


def test_generate_reports_setup_date_no_overlap(
    client: TestClient,
    engine: Engine,
) -> None:
    """BUG-GEN-EMPTY: active setup outside the selected range is named in skip_reasons."""
    chain = setup_timesheet_chain(client, engine)
    admin_headers = {"X-User-Email": chain["admin_email"]}
    generated = client.post(
        "/api/v1/t/timeco/timesheets/generate",
        json={
            "mode": "CUSTOM",
            "start_date": "2027-01-01",
            "end_date": "2027-01-07",
            "all_employees": False,
            "worker_ids": [chain["worker_id"]],
        },
        headers=admin_headers,
    )
    assert generated.status_code == 200, generated.text
    body = generated.json()
    assert body["created_count"] == 0
    assert body["skip_reasons"]
    assert body["skip_reasons"][0]["code"] == "SETUP_DATE_NO_OVERLAP"
    assert body["skip_reasons"][0]["setup_id"] == chain["setup_id"]


def test_employer_only_setup_accepts_company_admin_without_client_reviewer(
    client: TestClient,
    engine: Engine,
) -> None:
    """F-P0-1: MVP Connect path uses EMPLOYER_ONLY + COMPANY_ADMIN; no CLIENT_REVIEWER."""
    seed_tenant(engine, "employeronly", "admin@employeronly.example.com")
    headers = {
        "X-User-Email": "admin@employeronly.example.com",
        "Idempotency-Key": "employer-only-chain",
    }
    client_id, implementation_id, vendor_id = setup_chain(client, headers, "employeronly")
    worker_data = worker_payload()
    worker_data["work_email"] = "worker@employeronly.example.com"
    worker = client.post(
        "/api/v1/t/employeronly/workers",
        json=worker_data,
        headers=headers,
    )
    assert worker.status_code == 201, worker.text
    project = client.post(
        "/api/v1/t/employeronly/projects",
        json=project_payload(client_id, implementation_id, vendor_id),
        headers=headers,
    )
    assert project.status_code == 201, project.text
    assignment = client.post(
        "/api/v1/t/employeronly/worker-project-assignments",
        json={
            "worker_id": worker.json()["id"],
            "project_id": project.json()["id"],
            "role_title": "Engineer",
            "start_date": "2026-01-01",
            "end_date": "2026-12-31",
        },
        headers=headers,
    )
    assert assignment.status_code == 201, assignment.text
    policy = client.post(
        "/api/v1/t/employeronly/timesheet-policies",
        json={
            "name": "Employer only weekly",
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
            "reminder_days": [2, 1, 0],
            "late_behavior": "ALLOW_WITH_WARNING",
            "approval_route": "EMPLOYER_ONLY",
            "allow_withdrawal": True,
        },
        headers=headers,
    )
    assert policy.status_code == 201, policy.text
    assert policy.json()["approval_route"] == "EMPLOYER_ONLY"

    missing_employer = client.post(
        "/api/v1/t/employeronly/timesheet-setups",
        json={
            "worker_project_assignment_id": assignment.json()["id"],
            "policy_id": policy.json()["id"],
            "effective_start": "2026-01-01",
            "effective_end": "2026-12-31",
        },
        headers=headers,
    )
    assert missing_employer.status_code == 422
    assert "Employer reviewer" in missing_employer.json()["detail"]

    setup = client.post(
        "/api/v1/t/employeronly/timesheet-setups",
        json={
            "worker_project_assignment_id": assignment.json()["id"],
            "policy_id": policy.json()["id"],
            "effective_start": "2026-01-01",
            "effective_end": "2026-12-31",
            "employer_reviewer_email": "admin@employeronly.example.com",
        },
        headers=headers,
    )
    assert setup.status_code == 201, setup.text
    body = setup.json()
    assert body["client_reviewer_user_id"] is None
    assert body["employer_reviewer_user_id"] is not None

    generated = client.post(
        "/api/v1/t/employeronly/timesheets/generate",
        json={
            "mode": "CUSTOM",
            "start_date": "2026-01-05",
            "end_date": "2026-01-11",
            "all_employees": False,
            "worker_ids": [worker.json()["id"]],
        },
        headers=headers,
    )
    assert generated.status_code in {200, 201}, generated.text
    assert generated.json()["created_count"] == 1


def test_assignment_delete_cascades_setups_and_sheets(
    client: TestClient, engine: Engine
) -> None:
    seed_tenant(engine, "assign-cascade", "admin@assign-cascade.example.com")
    headers = {
        "X-User-Email": "admin@assign-cascade.example.com",
        "Idempotency-Key": "assign-cascade-chain",
    }
    client_id, implementation_id, vendor_id = setup_chain(client, headers, "assign-cascade")
    worker_data = worker_payload()
    worker_data["work_email"] = "worker@assign-cascade.example.com"
    worker_data["employee_number"] = "EMP-CASCADE-1"
    worker = client.post("/api/v1/t/assign-cascade/workers", json=worker_data, headers=headers)
    assert worker.status_code == 201, worker.text
    project = client.post(
        "/api/v1/t/assign-cascade/projects",
        json=project_payload(client_id, implementation_id, vendor_id),
        headers=headers,
    )
    assert project.status_code == 201, project.text
    assignment = client.post(
        "/api/v1/t/assign-cascade/worker-project-assignments",
        json={
            "worker_id": worker.json()["id"],
            "project_id": project.json()["id"],
            "role_title": "Engineer",
            "start_date": "2026-01-01",
            "end_date": None,
        },
        headers=headers,
    )
    assert assignment.status_code == 201, assignment.text
    assignment_id = assignment.json()["id"]

    policy = client.post(
        "/api/v1/t/assign-cascade/timesheet-policies",
        json={
            "name": "Cascade weekly",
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
        headers=headers,
    )
    assert policy.status_code == 201, policy.text
    setup = client.post(
        "/api/v1/t/assign-cascade/timesheet-setups",
        json={
            "worker_project_assignment_id": assignment_id,
            "policy_id": policy.json()["id"],
            "effective_start": "2026-01-01",
            "effective_end": "2026-12-31",
            "employer_reviewer_email": "admin@assign-cascade.example.com",
        },
        headers=headers,
    )
    assert setup.status_code == 201, setup.text
    setup_id = setup.json()["id"]

    generated = client.post(
        "/api/v1/t/assign-cascade/timesheets/generate",
        json={
            "mode": "CUSTOM",
            "start_date": "2026-01-05",
            "end_date": "2026-01-11",
            "all_employees": False,
            "worker_ids": [worker.json()["id"]],
        },
        headers=headers,
    )
    assert generated.status_code in {200, 201}, generated.text
    assert generated.json()["created_count"] == 1

    impact = client.get(
        f"/api/v1/t/assign-cascade/worker-project-assignments/{assignment_id}/delete-impact",
        headers=headers,
    )
    assert impact.status_code == 200, impact.text
    body = impact.json()
    assert "permanently delete" in body["warning"]
    types = {item["type"] for item in body["dependents"]}
    assert "timesheet_setup" in types
    assert "timesheet" in types

    deleted = client.delete(
        f"/api/v1/t/assign-cascade/worker-project-assignments/{assignment_id}",
        headers=headers,
    )
    assert deleted.status_code == 204, deleted.text

    setups = client.get("/api/v1/t/assign-cascade/timesheet-setups", headers=headers)
    assert setups.status_code == 200
    assert all(item["id"] != setup_id for item in setups.json())

    assignments = client.get("/api/v1/t/assign-cascade/timesheet-assignments", headers=headers)
    assert assignments.status_code == 200
    assert all(item["id"] != assignment_id for item in assignments.json())



def test_timesheet_policy_update_and_delete_blocks_when_in_use(
    client: TestClient,
    engine: Engine,
) -> None:
    """Timing policy Edit/Delete: update works; delete blocked while setups reference it."""
    seed_tenant(engine, "policyedit", "admin@policyedit.example.com")
    headers = {
        "X-User-Email": "admin@policyedit.example.com",
        "Idempotency-Key": "policy-edit-chain",
    }
    client_id, implementation_id, vendor_id = setup_chain(client, headers, "policyedit")
    worker_data = worker_payload()
    worker_data["work_email"] = "worker@policyedit.example.com"
    worker = client.post("/api/v1/t/policyedit/workers", json=worker_data, headers=headers)
    assert worker.status_code == 201, worker.text
    project = client.post(
        "/api/v1/t/policyedit/projects",
        json=project_payload(client_id, implementation_id, vendor_id),
        headers=headers,
    )
    assert project.status_code == 201, project.text
    assignment = client.post(
        "/api/v1/t/policyedit/worker-project-assignments",
        json={
            "worker_id": worker.json()["id"],
            "project_id": project.json()["id"],
            "role_title": "Engineer",
            "start_date": "2026-01-01",
            "end_date": "2026-12-31",
        },
        headers=headers,
    )
    assert assignment.status_code == 201, assignment.text

    policy_body = {
        "name": "Editable weekly",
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
        "reminder_days": [2, 1, 0],
        "late_behavior": "ALLOW_WITH_WARNING",
        "approval_route": "EMPLOYER_ONLY",
        "allow_withdrawal": True,
    }
    created = client.post("/api/v1/t/policyedit/timesheet-policies", json=policy_body, headers=headers)
    assert created.status_code == 201, created.text
    policy_id = created.json()["id"]

    updated = client.put(
        f"/api/v1/t/policyedit/timesheet-policies/{policy_id}",
        json={**policy_body, "name": "Edited biweekly", "cadence": "BIWEEKLY"},
        headers=headers,
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["name"] == "Edited biweekly"
    assert updated.json()["cadence"] == "BIWEEKLY"

    spare = client.post(
        "/api/v1/t/policyedit/timesheet-policies",
        json={**policy_body, "name": "Spare unused"},
        headers=headers,
    )
    assert spare.status_code == 201, spare.text
    spare_id = spare.json()["id"]
    deleted_spare = client.delete(
        f"/api/v1/t/policyedit/timesheet-policies/{spare_id}",
        headers=headers,
    )
    assert deleted_spare.status_code == 204, deleted_spare.text

    setup = client.post(
        "/api/v1/t/policyedit/timesheet-setups",
        json={
            "worker_project_assignment_id": assignment.json()["id"],
            "policy_id": policy_id,
            "effective_start": "2026-01-01",
            "effective_end": "2026-12-31",
            "employer_reviewer_email": "admin@policyedit.example.com",
        },
        headers=headers,
    )
    assert setup.status_code == 201, setup.text

    blocked = client.delete(
        f"/api/v1/t/policyedit/timesheet-policies/{policy_id}",
        headers=headers,
    )
    assert blocked.status_code == 409, blocked.text
    assert "timesheet setup" in blocked.json()["detail"].lower()
