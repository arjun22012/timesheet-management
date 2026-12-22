"""Self-service consultant profile endpoint."""

import uuid

from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from app.models import Membership, MembershipStatus, User
from tests.test_operational_onboarding import seed_tenant
from tests.test_workforce_documents import worker_payload


def test_consultant_profile_self_read(client: TestClient, engine: Engine) -> None:
    seed_tenant(engine, "consult-me", "admin@consult-me.example")
    admin = {"X-User-Email": "admin@consult-me.example"}

    created = client.post(
        "/api/v1/t/consult-me/workers",
        json={
            **worker_payload(),
            "employee_number": "C200",
            "work_email": "consultant@consult-me.example",
            "preferred_name": "Casey",
            "legal_first_name": "Casey",
            "legal_last_name": "Consultant",
        },
        headers={**admin, "Idempotency-Key": "consult-me-worker"},
    )
    assert created.status_code == 201, created.text

    with Session(engine) as db:
        user = User(email="consultant@consult-me.example", display_name="Casey Consultant")
        db.add(user)
        db.flush()
        tenant_id = uuid.UUID(created.json()["tenant_id"])
        db.add(
            Membership(
                user_id=user.id,
                tenant_id=tenant_id,
                role="WORKER",
                status=MembershipStatus.ACTIVE,
            )
        )
        db.commit()

    linked = client.get(
        "/api/v1/t/consult-me/me/consultant-profile",
        headers={"X-User-Email": "consultant@consult-me.example"},
    )
    assert linked.status_code == 200, linked.text
    body = linked.json()
    assert body["linked"] is True
    assert body["employee_number"] == "C200"
    assert body["preferred_name"] == "Casey"
    assert body["work_email"] == "consultant@consult-me.example"
    assert body["city"] == "London"
    assert "passport_number" not in body

    missing = client.get(
        "/api/v1/t/consult-me/me/consultant-profile",
        headers={"X-User-Email": "admin@consult-me.example"},
    )
    assert missing.status_code == 200, missing.text
    assert missing.json()["linked"] is False
