import uuid
from datetime import UTC, date, datetime, timedelta

from sqlalchemy import select

from app.billing_models import (
    AssignmentBillingRate,
    InvoiceSettings,
    LegalEntity,
    ProjectBillingTerms,
)
from app.database import SessionLocal, set_tenant_context
from app.models import (
    Client,
    Implementation,
    Membership,
    MembershipStatus,
    Tenant,
    TenantStatus,
    User,
    Vendor,
)
from app.notifications_service import create_inbox_notification
from app.timesheet_models import (
    Timesheet,
    TimesheetEntry,
    TimesheetPolicy,
    TimesheetSetup,
    TimesheetVersion,
)
from app.workforce_models import (
    DocumentCategory,
    Project,
    RetentionPolicy,
    Worker,
    WorkerPrivateDetails,
    WorkerProjectAssignment,
)


def seed() -> None:
    from app.auth_api import ensure_super_admin
    from app.config import get_settings

    settings = get_settings()
    with SessionLocal() as db:
        admin = ensure_super_admin(db, settings)
        if not settings.seed_demo_data:
            print(
                f"Bootstrapped {settings.app_name} super admin only "
                f"({settings.super_admin_email}). Set WORKFORCE_SEED_DEMO_DATA=true for sample tenants."
            )
            return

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
            for category_name, allowed_types, expiry_required in (
                ("Master Service Agreements", ["MSA"], False),
                ("Purchase Orders", ["PO"], True),
                ("Contracts", ["OTHER_CONTRACT"], True),
            ):
                category = db.scalar(
                    select(DocumentCategory).where(
                        DocumentCategory.tenant_id == tenant.id,
                        DocumentCategory.name == category_name,
                    )
                )
                if category is None:
                    db.add(
                        DocumentCategory(
                            tenant_id=tenant.id,
                            name=category_name,
                            description=f"Default {category_name.lower()} repository category.",
                            allowed_document_types=allowed_types,
                            expiry_required=expiry_required,
                            sensitivity="CONFIDENTIAL",
                            created_by=admin.id,
                        )
                    )
            db.flush()
            retention = db.scalar(
                select(RetentionPolicy).where(
                    RetentionPolicy.tenant_id == tenant.id,
                    RetentionPolicy.name == "Standard seven-year retention",
                )
            )
            if retention is None:
                db.add(
                    RetentionPolicy(
                        tenant_id=tenant.id,
                        name="Standard seven-year retention",
                        retention_days=2557,
                        disposal_action="ARCHIVE",
                        review_required=True,
                        created_by=admin.id,
                    )
                )
            demo_client = db.scalar(
                select(Client).where(Client.tenant_id == tenant.id, Client.code == "DEMOCLIENT")
            )
            if demo_client is None:
                demo_client = Client(
                    tenant_id=tenant.id,
                    code="DEMOCLIENT",
                    legal_name="Demo Client Services Ltd",
                    display_name="Demo Client",
                    industry="Professional Services",
                    website="https://example.com",
                    address_line1="10 Example Square",
                    city="London",
                    postal_code="EC1A 1AA",
                    country="GB",
                    primary_contact_name="Jordan Client",
                    primary_contact_title="Operations Director",
                    primary_contact_email="jordan.client@example.com",
                    primary_contact_phone="+442071234567",
                    billing_contact_name="Taylor Billing",
                    billing_contact_email="taylor.billing@example.com",
                    notes="Synthetic demonstration client.",
                    created_by=admin.id,
                )
                db.add(demo_client)
                db.flush()
            demo_implementation = db.scalar(
                select(Implementation).where(
                    Implementation.tenant_id == tenant.id,
                    Implementation.code == "DEMOIMPL",
                )
            )
            if demo_implementation is None:
                demo_implementation = Implementation(
                    tenant_id=tenant.id,
                    client_id=demo_client.id,
                    code="DEMOIMPL",
                    name="Workforce Portal Rollout",
                    description="Synthetic implementation used for local onboarding demos.",
                    status="IN_PROGRESS",
                    technology_stack=["React", "FastAPI", "PostgreSQL"],
                    hosting_model="CLOUD",
                    source_control_url="https://example.com/demo/repository",
                    data_classification="CONFIDENTIAL",
                    planned_start_date=date(2026, 1, 12),
                    target_go_live_date=date(2026, 6, 1),
                    project_manager_name="Morgan Manager",
                    project_manager_email="morgan.manager@example.com",
                    project_manager_phone="+442071234568",
                    support_model="BUSINESS_HOURS",
                    support_timezone="Europe/London",
                    support_hours="Monday-Friday 09:00-17:00",
                    support_email="implementation.support@example.com",
                    support_phone="+442071234569",
                    escalation_contact_name="Casey Escalation",
                    escalation_contact_email="casey.escalation@example.com",
                    escalation_contact_phone="+442071234570",
                    address_line1="1 Demo Street",
                    city="London",
                    region="London",
                    postal_code="EC1A 1AA",
                    country="GB",
                    primary_contact_name="Morgan Manager",
                    primary_contact_email="morgan.manager@example.com",
                    primary_contact_phone="+442071234568",
                    created_by=admin.id,
                )
                db.add(demo_implementation)
                db.flush()
            demo_vendor = db.scalar(
                select(Vendor).where(Vendor.tenant_id == tenant.id, Vendor.code == "DEMOVENDOR")
            )
            if demo_vendor is None:
                demo_vendor = Vendor(
                    tenant_id=tenant.id,
                    client_id=demo_client.id,
                    implementation_id=demo_implementation.id,
                    code="DEMOVENDOR",
                    legal_name="Demo Technology Vendor Ltd",
                    trading_name="DemoTech",
                    vendor_type="SaaS Provider",
                    website="https://example.com/vendor",
                    address_line1="20 Supplier Road",
                    city="Manchester",
                    postal_code="M1 1AA",
                    country="GB",
                    primary_contact_name="Alex Vendor",
                    primary_contact_title="Account Director",
                    primary_contact_email="alex.vendor@example.com",
                    primary_contact_phone="+441612345671",
                    technical_contact_name="Sam Technical",
                    technical_contact_email="sam.technical@example.com",
                    technical_contact_phone="+441612345672",
                    technology_products=["Identity API", "Support Portal"],
                    service_description="Synthetic hosted identity and integration support.",
                    integration_method="REST API",
                    data_access_level="LIMITED",
                    support_tier="GOLD",
                    support_timezone="Europe/London",
                    support_hours="24x7",
                    support_email="vendor.support@example.com",
                    support_phone="+441612345673",
                    support_portal_url="https://example.com/vendor/support",
                    escalation_contact_name="Robin Escalation",
                    escalation_contact_email="robin.escalation@example.com",
                    escalation_contact_phone="+441612345674",
                    contract_start_date=date(2026, 1, 1),
                    contract_end_date=date(2026, 12, 31),
                    notes="Synthetic demonstration vendor.",
                    created_by=admin.id,
                )
                db.add(demo_vendor)
                db.flush()
            demo_worker = db.scalar(
                select(Worker).where(
                    Worker.tenant_id == tenant.id,
                    Worker.employee_number == "EMP001",
                )
            )
            if demo_worker is None:
                demo_worker = Worker(
                    tenant_id=tenant.id,
                    employee_number="EMP001",
                    legal_first_name="Avery",
                    legal_last_name="Worker",
                    preferred_name="Avery",
                    work_email="avery.worker@example.com",
                    phone="+442071234580",
                    technology_skills=["React", "Python", "PostgreSQL"],
                    university="Example University",
                    status="ACTIVE",
                    created_by=admin.id,
                )
                db.add(demo_worker)
                db.flush()
                db.add(
                    WorkerPrivateDetails(
                        worker_id=demo_worker.id,
                        tenant_id=tenant.id,
                        address_line1="30 Workforce Avenue",
                        city="London",
                        postal_code="SE1 1AA",
                        country="GB",
                        passport_number="SYNTHETIC-PASSPORT-001",
                        visa_status="Skilled Worker",
                        visa_expiry_date=date(2028, 12, 31),
                        updated_by=admin.id,
                    )
                )
            demo_project = db.scalar(
                select(Project).where(
                    Project.tenant_id == tenant.id,
                    Project.code == "DEMOPROJECT",
                )
            )
            if demo_project is None:
                demo_project = Project(
                    tenant_id=tenant.id,
                    client_id=demo_client.id,
                    implementation_id=demo_implementation.id,
                    vendor_id=demo_vendor.id,
                    code="DEMOPROJECT",
                    name="Demo Workforce Deployment",
                    description="Synthetic project for employee placement and contract uploads.",
                    technology_stack=["React", "FastAPI", "PostgreSQL"],
                    status="ACTIVE",
                    start_date=date(2026, 2, 1),
                    end_date=date(2026, 11, 30),
                    location_type="HYBRID",
                    location_city="London",
                    location_country="GB",
                    manager_name="Morgan Manager",
                    manager_email="morgan.manager@example.com",
                    manager_phone="+442071234581",
                    created_by=admin.id,
                )
                db.add(demo_project)
                db.flush()
            assignment = db.scalar(
                select(WorkerProjectAssignment).where(
                    WorkerProjectAssignment.tenant_id == tenant.id,
                    WorkerProjectAssignment.worker_id == demo_worker.id,
                    WorkerProjectAssignment.project_id == demo_project.id,
                )
            )
            if assignment is None:
                assignment = WorkerProjectAssignment(
                    tenant_id=tenant.id,
                    worker_id=demo_worker.id,
                    project_id=demo_project.id,
                    client_id=demo_client.id,
                    implementation_id=demo_implementation.id,
                    vendor_id=demo_vendor.id,
                    role_title="Software Engineer",
                    start_date=date(2026, 2, 1),
                    end_date=date(2026, 11, 30),
                    created_by=admin.id,
                )
                db.add(assignment)
                db.flush()
            seeded_policies: dict[str, TimesheetPolicy] = {}
            for cadence in ("WEEKLY", "BIWEEKLY", "MONTHLY"):
                policy = db.scalar(
                    select(TimesheetPolicy).where(
                        TimesheetPolicy.tenant_id == tenant.id,
                        TimesheetPolicy.name == f"Standard {cadence.lower()}",
                    )
                )
                if policy is None:
                    policy = TimesheetPolicy(
                        tenant_id=tenant.id,
                        name=f"Standard {cadence.lower()}",
                        cadence=cadence,
                        timezone="Europe/London",
                        week_start=0,
                        increment_minutes=15,
                        standard_weekly_minutes=2400,
                        standard_work_days=5,
                        standard_daily_minutes=480,
                        maximum_daily_minutes=960,
                        maximum_weekly_minutes=4800,
                        reminder_days=[2, 1, 0],
                        approval_route="CLIENT_THEN_EMPLOYER",
                        created_by=admin.id,
                    )
                    db.add(policy)
                    db.flush()
                seeded_policies[cadence] = policy
            reviewer_ids: dict[str, uuid.UUID] = {}
            for role, reviewer_email, reviewer_name in (
                ("CLIENT_REVIEWER", f"client-reviewer@{slug}.local", "Client Reviewer"),
                ("TIMESHEET_APPROVER", f"approver@{slug}.local", "Employer Approver"),
                ("WORKER", demo_worker.work_email, "Avery Worker"),
                ("FINANCE_MANAGER", f"finance@{slug}.local", "Finance Manager"),
            ):
                reviewer = db.scalar(select(User).where(User.email == reviewer_email))
                if reviewer is None:
                    reviewer = User(email=reviewer_email, display_name=reviewer_name)
                    db.add(reviewer)
                    db.flush()
                reviewer_membership = db.scalar(
                    select(Membership).where(
                        Membership.tenant_id == tenant.id,
                        Membership.user_id == reviewer.id,
                    )
                )
                if reviewer_membership is None:
                    db.add(
                        Membership(
                            tenant_id=tenant.id,
                            user_id=reviewer.id,
                            role=role,
                            status=MembershipStatus.ACTIVE,
                            accepted_at=datetime.now(UTC),
                        )
                    )
                reviewer_ids[role] = reviewer.id
            setup = db.scalar(
                select(TimesheetSetup).where(
                    TimesheetSetup.tenant_id == tenant.id,
                    TimesheetSetup.worker_project_assignment_id == assignment.id,
                )
            )
            if setup is None:
                setup = TimesheetSetup(
                    tenant_id=tenant.id,
                    worker_project_assignment_id=assignment.id,
                    worker_id=assignment.worker_id,
                    project_id=assignment.project_id,
                    client_id=assignment.client_id,
                    implementation_id=assignment.implementation_id,
                    vendor_id=assignment.vendor_id,
                    policy_id=seeded_policies["WEEKLY"].id,
                    effective_start=assignment.start_date,
                    effective_end=assignment.end_date,
                    employee_user_id=reviewer_ids["WORKER"],
                    client_reviewer_user_id=reviewer_ids["CLIENT_REVIEWER"],
                    employer_reviewer_user_id=reviewer_ids["TIMESHEET_APPROVER"],
                    created_by=admin.id,
                )
                db.add(setup)
                db.flush()
            demo_timesheet = db.scalar(
                select(Timesheet).where(
                    Timesheet.tenant_id == tenant.id,
                    Timesheet.setup_id == setup.id,
                    Timesheet.period_start == date(2026, 11, 16),
                )
            )
            if demo_timesheet is None:
                demo_timesheet = Timesheet(
                    tenant_id=tenant.id,
                    setup_id=setup.id,
                    worker_id=setup.worker_id,
                    period_start=date(2026, 11, 16),
                    period_end=date(2026, 11, 22),
                )
                db.add(demo_timesheet)
                db.flush()
                demo_version = TimesheetVersion(
                    tenant_id=tenant.id,
                    timesheet_id=demo_timesheet.id,
                    version_number=1,
                    state="DRAFT",
                    regular_minutes=2400,
                    total_minutes=2400,
                    created_by=reviewer_ids["WORKER"],
                )
                db.add(demo_version)
                db.flush()
                demo_timesheet.current_version_id = demo_version.id
                for offset in range(5):
                    db.add(
                        TimesheetEntry(
                            tenant_id=tenant.id,
                            version_id=demo_version.id,
                            work_date=date(2026, 11, 16) + timedelta(days=offset),
                            regular_minutes=480,
                            description="Synthetic delivery work.",
                            project_code="DEMO",
                        )
                    )
            legal_entity = db.scalar(
                select(LegalEntity).where(
                    LegalEntity.tenant_id == tenant.id,
                    LegalEntity.code == "DEMOLEGAL",
                )
            )
            if legal_entity is None:
                legal_entity = LegalEntity(
                    tenant_id=tenant.id,
                    code="DEMOLEGAL",
                    registered_name=name,
                    registration_number=f"SYNTH-{slug.upper()}",
                    jurisdiction="GB",
                    tax_identifier="GB-SYNTHETIC",
                    address_line1="1 Finance Square",
                    city="London",
                    postal_code="EC1A 1BB",
                    country="GB",
                    base_currency="GBP",
                    created_by=admin.id,
                )
                db.add(legal_entity)
                db.flush()
            invoice_settings = db.scalar(
                select(InvoiceSettings).where(
                    InvoiceSettings.tenant_id == tenant.id,
                    InvoiceSettings.legal_entity_id == legal_entity.id,
                )
            )
            if invoice_settings is None:
                db.add(
                    InvoiceSettings(
                        tenant_id=tenant.id,
                        legal_entity_id=legal_entity.id,
                        invoice_prefix="INV",
                        credit_prefix="CN",
                        default_payment_terms_days=30,
                        bank_instructions="Synthetic local bank instructions. Do not pay.",
                        created_by=admin.id,
                    )
                )
            terms = db.scalar(
                select(ProjectBillingTerms).where(
                    ProjectBillingTerms.tenant_id == tenant.id,
                    ProjectBillingTerms.project_id == demo_project.id,
                )
            )
            if terms is None:
                terms = ProjectBillingTerms(
                    tenant_id=tenant.id,
                    project_id=demo_project.id,
                    client_id=demo_client.id,
                    legal_entity_id=legal_entity.id,
                    currency="GBP",
                    payment_terms_days=30,
                    tax_rate_basis_points=2000,
                    purchase_order_reference="PO-SYNTHETIC-2026",
                    billing_recipient_email="billing@example.com",
                    created_by=admin.id,
                )
                db.add(terms)
            for rate_type, amount_minor in (
                ("REGULAR", 10000),
                ("OVERTIME", 15000),
                ("OTHER", 8000),
            ):
                rate = db.scalar(
                    select(AssignmentBillingRate).where(
                        AssignmentBillingRate.tenant_id == tenant.id,
                        AssignmentBillingRate.worker_project_assignment_id == assignment.id,
                        AssignmentBillingRate.rate_type == rate_type,
                    )
                )
                if rate is None:
                    db.add(
                        AssignmentBillingRate(
                            tenant_id=tenant.id,
                            worker_project_assignment_id=assignment.id,
                            rate_type=rate_type,
                            amount_minor=amount_minor,
                            currency="GBP",
                            effective_start=assignment.start_date,
                            effective_end=assignment.end_date,
                            created_by=admin.id,
                        )
                    )
            approved_sheet = db.scalar(
                select(Timesheet).where(
                    Timesheet.tenant_id == tenant.id,
                    Timesheet.setup_id == setup.id,
                    Timesheet.period_start == date(2026, 11, 9),
                )
            )
            if approved_sheet is None:
                approved_sheet = Timesheet(
                    tenant_id=tenant.id,
                    setup_id=setup.id,
                    worker_id=setup.worker_id,
                    period_start=date(2026, 11, 9),
                    period_end=date(2026, 11, 15),
                    status="APPROVED",
                )
                db.add(approved_sheet)
                db.flush()
                approved_version = TimesheetVersion(
                    tenant_id=tenant.id,
                    timesheet_id=approved_sheet.id,
                    version_number=1,
                    state="APPROVED",
                    regular_minutes=2400,
                    total_minutes=2400,
                    policy_snapshot={"cadence": "WEEKLY", "approval_route": "CLIENT_THEN_EMPLOYER"},
                    assignment_snapshot={
                        "worker_id": str(setup.worker_id),
                        "project_id": str(setup.project_id),
                        "client_id": str(setup.client_id),
                    },
                    created_by=reviewer_ids["WORKER"],
                    submitted_by=reviewer_ids["WORKER"],
                    submitted_at=datetime(2026, 11, 15, 17, 0, tzinfo=UTC),
                )
                db.add(approved_version)
                db.flush()
                approved_sheet.current_version_id = approved_version.id
                for offset in range(5):
                    db.add(
                        TimesheetEntry(
                            tenant_id=tenant.id,
                            version_id=approved_version.id,
                            work_date=date(2026, 11, 9) + timedelta(days=offset),
                            regular_minutes=480,
                            description="Approved synthetic billable work.",
                            project_code="DEMO",
                        )
                    )
            db.commit()

        # Multi-tenant picker demo: Acme owner also administers Northstar.
        owner = db.scalar(select(User).where(User.email == "owner@acme.local"))
        northstar = db.scalar(select(Tenant).where(Tenant.slug == "northstar-demo"))
        if owner is not None and northstar is not None:
            set_tenant_context(db, str(northstar.id))
            cross = db.scalar(
                select(Membership).where(
                    Membership.tenant_id == northstar.id,
                    Membership.user_id == owner.id,
                )
            )
            if cross is None:
                db.add(
                    Membership(
                        tenant_id=northstar.id,
                        user_id=owner.id,
                        role="COMPANY_ADMIN",
                        status=MembershipStatus.ACTIVE,
                        accepted_at=datetime.now(UTC),
                    )
                )
                db.commit()

        # Tenant inbox notifications for local notification-center demos.
        worker = db.scalar(select(User).where(User.email == "avery.worker@example.com"))
        finance = db.scalar(select(User).where(User.email == "finance@acme-demo.local"))
        reviewer = db.scalar(select(User).where(User.email == "client-reviewer@acme-demo.local"))
        acme = db.scalar(select(Tenant).where(Tenant.slug == "acme-demo"))
        if acme is not None:
            set_tenant_context(db, str(acme.id))
            demos = [
                (
                    owner,
                    "invoice.issued",
                    "Invoice INV-2026-000001 issued",
                    "A new invoice is ready for finance review and delivery.",
                    "/accounts",
                    "invoice",
                ),
                (
                    worker,
                    "timesheet.due",
                    "Timesheet due this week",
                    "Submit your current period timesheet before the deadline.",
                    "/timesheets",
                    "timesheet",
                ),
                (
                    reviewer,
                    "timesheet.submitted",
                    "Timesheet awaiting client review",
                    "An employee submitted a timesheet that needs your decision.",
                    "/timesheets",
                    "timesheet",
                ),
                (
                    finance,
                    "invoice.overdue",
                    "Invoice overdue reminder",
                    "An issued invoice has passed its due date without full payment.",
                    "/accounts",
                    "invoice",
                ),
            ]
            for recipient, event_type, title, body, link, resource_type in demos:
                if recipient is None:
                    continue
                create_inbox_notification(
                    db,
                    tenant_id=acme.id,
                    recipient_user_id=recipient.id,
                    event_type=event_type,
                    title=title,
                    body=body,
                    deduplication_key=f"seed:{acme.slug}:{recipient.email}:{event_type}",
                    resource_type=resource_type,
                    resource_id=str(acme.id),
                    link_path=link,
                )
            db.commit()
    print("Seeded tenants, workforce, timesheets, rates, accounts, and notifications demos.")


if __name__ == "__main__":
    seed()
