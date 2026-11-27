"""Platform / super admin inherits tenant timesheet admin authority."""

from fastapi.testclient import TestClient
from sqlalchemy import Engine

from tests.test_timesheets import accept_worker_invitation, setup_timesheet_chain


def test_platform_admin_can_generate_timesheets_without_membership(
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

    # Platform super admin has no tenant membership, but hierarchy grants access.
    platform_headers = {"X-User-Email": "admin@gftconnect.com"}
    generated = client.post(
        "/api/v1/t/timeco/timesheets/generate",
        json={"mode": "MONTH", "year": 2026, "month": 7, "all_employees": True},
        headers=platform_headers,
    )
    assert generated.status_code == 201, generated.text
    assert generated.json()["created_count"] == 1

    listed = client.get("/api/v1/t/timeco/timesheets", headers=platform_headers)
    assert listed.status_code == 200
    assert any(row["status"] == "PENDING_SUBMISSION" for row in listed.json())
