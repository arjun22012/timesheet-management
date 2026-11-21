from datetime import UTC, datetime

from sqlalchemy import select

from app.database import SessionLocal, set_tenant_context
from app.models import Membership, MembershipStatus, Tenant, TenantStatus, User


def seed() -> None:
    with SessionLocal() as db:
        admin = db.scalar(select(User).where(User.email == "admin@platform.local"))
        if admin is None:
            admin = User(email="admin@platform.local", display_name="Platform Admin")
            db.add(admin)
            db.flush()

        for slug, name, email in (
            ("acme-demo", "Acme Demo Ltd", "owner@acme.local"),
            ("northstar-demo", "Northstar Demo Ltd", "owner@northstar.local"),
        ):
            tenant = db.scalar(select(Tenant).where(Tenant.slug == slug))
            if tenant is None:
                tenant = Tenant(
                    slug=slug,
                    legal_name=name,
                    display_name=name,
                    status=TenantStatus.ACTIVE,
                    timezone="Europe/London",
                    locale="en-GB",
                    currency="GBP",
                )
                db.add(tenant)
                db.flush()
            set_tenant_context(db, str(tenant.id))
            user = db.scalar(select(User).where(User.email == email))
            if user is None:
                user = User(email=email, display_name=f"{name} Owner")
                db.add(user)
                db.flush()
            membership = db.scalar(
                select(Membership).where(
                    Membership.tenant_id == tenant.id, Membership.user_id == user.id
                )
            )
            if membership is None:
                db.add(
                    Membership(
                        tenant_id=tenant.id,
                        user_id=user.id,
                        role="COMPANY_ADMIN",
                        status=MembershipStatus.ACTIVE,
                        accepted_at=datetime.now(UTC),
                    )
                )
            db.commit()
    print("Seeded platform admin and two isolated demo tenants.")


if __name__ == "__main__":
    seed()
