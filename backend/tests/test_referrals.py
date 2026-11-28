from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from app.models import Membership, MembershipStatus, Tenant, TenantStatus, User


def _seed(engine: Engine, slug: str, email: str, role: str = "COMPANY_ADMIN") -> None:
    with Session(engine) as db:
        tenant = db.query(Tenant).filter(Tenant.slug == slug).one_or_none()
        if tenant is None:
            tenant = Tenant(
                slug=slug,
                legal_name=f"{slug} Ltd",
                display_name=slug.title(),
                status=TenantStatus.ACTIVE,
                timezone="Europe/London",
                locale="en-GB",
                currency="GBP",
            )
            db.add(tenant)
            db.flush()
        user = db.query(User).filter(User.email == email).one_or_none()
        if user is None:
            user = User(email=email, display_name=email.split("@")[0])
            db.add(user)
            db.flush()
        existing = (
            db.query(Membership)
            .filter(Membership.tenant_id == tenant.id, Membership.user_id == user.id)
            .one_or_none()
        )
        if existing is None:
            db.add(
                Membership(
                    tenant_id=tenant.id,
                    user_id=user.id,
                    role=role,
                    status=MembershipStatus.ACTIVE,
                )
            )
        db.commit()


def test_referral_create_list_and_admin_status(client: TestClient, engine: Engine) -> None:
    _seed(engine, "refer-co", "owner@refer.co.uk", "COMPANY_ADMIN")
    _seed(engine, "refer-co", "worker@refer.co.uk", "WORKER")
    headers_worker = {"X-User-Email": "worker@refer.co.uk"}
    headers_admin = {"X-User-Email": "owner@refer.co.uk"}

    created = client.post(
        "/api/v1/t/refer-co/referrals",
        json={
            "candidate_name": "Casey Candidate",
            "candidate_email": "casey@example.com",
            "role_interest": "React engineer",
            "notes": "Former teammate",
        },
        headers=headers_worker,
    )
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["status"] == "SUBMITTED"
    assert body["candidate_name"] == "Casey Candidate"

    mine = client.get("/api/v1/t/refer-co/referrals?scope=mine", headers=headers_worker)
    assert mine.status_code == 200
    assert len(mine.json()) == 1

    all_rows = client.get("/api/v1/t/refer-co/referrals?scope=all", headers=headers_admin)
    assert all_rows.status_code == 200
    assert len(all_rows.json()) == 1

    forbidden = client.get("/api/v1/t/refer-co/referrals?scope=all", headers=headers_worker)
    assert forbidden.status_code == 403

    updated = client.patch(
        f"/api/v1/t/refer-co/referrals/{body['id']}",
        json={"status": "CONTACTED"},
        headers=headers_admin,
    )
    assert updated.status_code == 200
    assert updated.json()["status"] == "CONTACTED"
