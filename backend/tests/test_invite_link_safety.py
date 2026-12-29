"""A company may not set the password of a login that already belongs to someone else."""

from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app.mail import Mail, MailDelivery, Mailer
from app.models import Membership, MembershipStatus, Tenant, User
from tests.test_client_mapping_tracks import seed_tenant
from tests.test_timesheets import setup_timesheet_chain

OWN_PASSWORD = "Owner-Own-Pass-2026!"
NEW_PASSWORD = "Set-By-Someone-2026!"
SUPERADMIN = "admin@gftconnect.com"
SUPERADMIN_PASSWORD = "ChangeMe-GFT-Admin-2026!"
OTHER_COMPANY = "worker@else-co.example"
ADMIN = {"X-User-Email": "admin@invite-co.example"}
STAFF = "/api/v1/t/invite-co/staff"


@pytest.fixture(autouse=True)
def company(client: TestClient, engine: Engine) -> None:
    seed_tenant(engine, "invite-co", ADMIN["X-User-Email"])
    seed_tenant(engine, "else-co", "admin@else-co.example")
    created = client.post(
        "/api/v1/t/else-co/staff/invitations",
        headers={"X-User-Email": "admin@else-co.example"},
        json={
            "email": OTHER_COMPANY,
            "display_name": "Else Worker",
            "role": "OPERATIONS_MANAGER",
            "password": OWN_PASSWORD,
        },
    )
    assert created.status_code == 201, created.text


def invite(client: TestClient, email: str, **extra: str):
    return client.post(
        f"{STAFF}/invitations",
        headers=ADMIN,
        json={
            "email": email,
            "display_name": "Invited Person",
            "role": "OPERATIONS_MANAGER",
            **extra,
        },
    )


def signs_in(client: TestClient, email: str, password: str) -> bool:
    answer = client.post("/api/v1/auth/login", json={"email": email, "password": password})
    return answer.status_code == 200


def accept(client: TestClient, link: str, password: str):
    token = link.split("/invitations/", 1)[1].split()[0]
    return client.post(f"/api/v1/invitations/{token}/accept", json={"password": password})


def mailed_links(folder: Path) -> list[str]:
    return [
        text
        for text in (item.read_text(encoding="utf-8") for item in (folder / "mail").glob("*.eml"))
        if "/invitations/" in text
    ]


def assert_link_hidden(result: dict) -> None:
    assert result["link_by_email_only"] is True
    assert result["invite_url"] is None
    assert result["invitation_preview"] is None
    assert "/invitations/" not in str(result)


def test_new_person_still_gets_a_password_or_a_link_to_copy(client: TestClient) -> None:
    with_password = invite(client, "direct@invite-co.example", password=NEW_PASSWORD)
    assert with_password.status_code == 201, with_password.text
    assert signs_in(client, "direct@invite-co.example", NEW_PASSWORD)

    invited = invite(client, "link@invite-co.example").json()
    assert invited["link_by_email_only"] is False
    assert "/invitations/" in invited["invite_url"]
    resent = client.post(f"{STAFF}/{invited['membership_id']}/resend", headers=ADMIN).json()
    assert resent["link_by_email_only"] is False
    assert accept(client, resent["invite_url"], NEW_PASSWORD).status_code == 200
    assert signs_in(client, "link@invite-co.example", NEW_PASSWORD)

    edited = client.patch(
        f"{STAFF}/{invited['membership_id']}", headers=ADMIN, json={"password": OWN_PASSWORD}
    )
    assert edited.status_code == 200, edited.text
    assert signs_in(client, "link@invite-co.example", OWN_PASSWORD)


@pytest.mark.parametrize(
    ("email", "password"),
    [(OTHER_COMPANY, OWN_PASSWORD), (SUPERADMIN, SUPERADMIN_PASSWORD)],
    ids=["other company", "superadmin"],
)
def test_existing_login_gets_the_link_only_by_email(
    client: TestClient, tmp_path: Path, email: str, password: str
) -> None:
    assert invite(client, email, password=NEW_PASSWORD).status_code == 409

    invited = invite(client, email)
    assert invited.status_code == 201, invited.text
    assert_link_hidden(invited.json())
    member = f"{STAFF}/{invited.json()['membership_id']}"
    resent = client.post(f"{member}/resend", headers=ADMIN)
    assert resent.status_code == 200, resent.text
    assert_link_hidden(resent.json())
    assert len(mailed_links(tmp_path)) == 2

    for change in (
        {"password": NEW_PASSWORD},
        {"status": "ACTIVE", "password": NEW_PASSWORD},
        {"status": "ACTIVE"},
        {"password": NEW_PASSWORD},
    ):
        edited = client.patch(member, headers=ADMIN, json=change)
        assert edited.status_code == (403 if "password" in change else 200), edited.text
    assert signs_in(client, email, password)
    assert not signs_in(client, email, NEW_PASSWORD)


def test_owner_can_join_with_the_emailed_link(client: TestClient, tmp_path: Path) -> None:
    assert_link_hidden(invite(client, OTHER_COMPANY).json())
    (link,) = mailed_links(tmp_path)
    assert accept(client, link, NEW_PASSWORD).status_code == 200
    assert signs_in(client, OTHER_COMPANY, NEW_PASSWORD)


def test_making_someone_active_does_not_hand_over_a_login_left_elsewhere(
    client: TestClient, engine: Engine
) -> None:
    with Session(engine) as db:
        db.scalars(
            select(Membership)
            .join(User, User.id == Membership.user_id)
            .where(User.email == OTHER_COMPANY)
        ).one().status = MembershipStatus.DISABLED
        db.commit()
    invited = invite(client, OTHER_COMPANY).json()
    assert_link_hidden(invited)
    member = f"{STAFF}/{invited['membership_id']}"
    assert client.patch(member, headers=ADMIN, json={"status": "ACTIVE"}).status_code == 200
    refused = client.patch(member, headers=ADMIN, json={"password": NEW_PASSWORD})
    assert refused.status_code == 403


def test_a_copied_link_stops_working_once_the_person_joins(client: TestClient) -> None:
    email = "both@invite-co.example"
    copied = invite(client, email).json()["invite_url"]
    newer = invite(client, email).json()["invite_url"]
    assert accept(client, newer, OWN_PASSWORD).status_code == 200
    late = accept(client, copied, NEW_PASSWORD)
    assert late.status_code == 404
    assert "new invitation" in late.json()["detail"]
    assert signs_in(client, email, OWN_PASSWORD)


def test_failed_email_never_reveals_an_owner_only_link(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail(self: Mailer, mail: Mail, *, raise_on_error: bool = False) -> MailDelivery:
        return MailDelivery(sent=False, error=f"Rejected message: {mail.text}")

    monkeypatch.setattr(Mailer, "deliver", fail)
    invited = invite(client, OTHER_COMPANY).json()
    resent = client.post(f"{STAFF}/{invited['membership_id']}/resend", headers=ADMIN).json()
    for result in (invited, resent):
        assert_link_hidden(result)
        assert result["email_sent"] is False
        assert result["email_error"] == "The invitation email could not be sent."

    new_person = invite(client, "fresh@invite-co.example").json()
    assert new_person["email_sent"] is False
    assert "/invitations/" in new_person["invite_url"]


def test_timesheet_portal_invite_hides_the_link_for_a_login_in_use(
    client: TestClient, engine: Engine
) -> None:
    chain = setup_timesheet_chain(client, engine)
    url = f"/api/v1/t/timeco/timesheet-setups/{chain['setup_id']}/invite"
    headers = {"X-User-Email": chain["admin_email"]}

    def send() -> dict:
        return client.post(url, headers=headers, json={"display_name": "Worker One"}).json()

    first = send()
    assert "/invitations/" in first["invite_url"]
    with Session(engine, expire_on_commit=False) as db:
        worker = db.scalars(select(User).where(User.email == first["email"])).one()
        other = db.scalars(select(Tenant).where(Tenant.slug == "else-co")).one()
        db.add(
            Membership(
                tenant_id=other.id,
                user_id=worker.id,
                role="WORKER",
                status=MembershipStatus.ACTIVE,
            )
        )
        db.commit()
    assert_link_hidden(send())

    with Session(engine) as db:
        shared = select(Membership).where(
            Membership.tenant_id == other.id, Membership.user_id == worker.id
        )
        db.delete(db.scalars(shared).one())
        db.commit()
    assert accept(client, first["invite_url"], OWN_PASSWORD).status_code == 200
    assert_link_hidden(send())
