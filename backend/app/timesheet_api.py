import hashlib
import secrets
import uuid
from collections import defaultdict
from datetime import UTC, date, datetime, time, timedelta

from fastapi import APIRouter, Depends, File, Header, HTTPException, Query, Response, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db, set_tenant_context
from app.document_storage import (
    PDF_ONLY_MIME,
    discard_stored,
    resolve_document_path,
    validate_and_store,
)
from app.mail import Mail, Mailer
from app.login_ownership import login_used_elsewhere, shareable_link
from app.models import (
    AuditEvent,
    Client,
    Invitation,
    Membership,
    MembershipStatus,
    OutboxEvent,
    User,
)
from app.notifications_service import create_inbox_notification
from app.security import Actor, get_actor, is_setup_admin, resolve_tenant
from app.timesheet_models import (
    Timesheet,
    TimesheetEntry,
    TimesheetNotification,
    TimesheetPolicy,
    TimesheetReview,
    TimesheetSetup,
    TimesheetVersion,
    TimesheetVersionDocument,
)
from app.timesheet_schemas import (
    AdminDecisionCommand,
    Dashboard,
    EntriesSave,
    FillProjectOption,
    GenerateSkipReason,
    GenerateTimesheetsRequest,
    GenerateTimesheetsResult,
    NotificationRead,
    PeriodRequest,
    PolicyCreate,
    PolicyRead,
    PortalInviteRequest,
    PortalInviteResult,
    ReviewCommand,
    ReviewRead,
    SetupCreate,
    SetupRead,
    TimesheetDetail,
    TimesheetRead,
    VersionRead,
)
from app.workforce_models import (
    Document,
    DocumentVersion,
    Project,
    Worker,
    WorkerProjectAssignment,
)
from app.workforce_schemas import WorkerAssignmentRead

router = APIRouter(prefix="/api/v1/t/{tenant_slug}", tags=["timesheets"])
SETUP_ROLES = {"COMPANY_ADMIN", "OPERATIONS_MANAGER"}
# Legacy role codes still accepted for existing memberships; permission bits win for customs.
EMPLOYER_REVIEW_ROLES = {"COMPANY_ADMIN", "OPERATIONS_MANAGER", "TIMESHEET_APPROVER"}
CLIENT_REVIEW_ROLES = {"CLIENT_REVIEWER", "COMPANY_ADMIN", "OPERATIONS_MANAGER", "TIMESHEET_APPROVER"}
REVIEWER_PERMISSIONS = ("timesheets.approve", "timesheets.manage")


from app.permissions import has_any_permission, require_any_permission, require_permission


def require_role(
    role: str,
    allowed: set[str],
    detail: str,
    actor: Actor | None = None,
    db=None,
    membership=None,
) -> None:
    del actor  # Platform admins no longer inherit tenant timesheet ops.
    if membership is not None and db is not None:
        if role in allowed:
            return
        if allowed <= SETUP_ROLES or allowed == SETUP_ROLES:
            require_permission(db, membership, "timesheets.manage", detail=detail)
            return
        if allowed == {"COMPANY_ADMIN"}:
            require_permission(db, membership, "users.manage", detail=detail)
            return
        if "TIMESHEET_APPROVER" in allowed:
            require_any_permission(
                db,
                membership,
                ("timesheets.approve", "timesheets.manage"),
                detail=detail,
            )
            return
        if has_any_permission(db, membership, ("timesheets.read", "timesheets.manage", "timesheets.fill", "timesheets.approve")):
            if role in allowed:
                return
        raise HTTPException(status_code=403, detail=detail)
    if role not in allowed:
        raise HTTPException(status_code=403, detail=detail)


def add_audit(
    db: Session,
    tenant_id: uuid.UUID,
    actor_id: uuid.UUID,
    action: str,
    resource_type: str,
    resource_id: uuid.UUID,
    reason: str | None = None,
) -> None:
    db.add(
        AuditEvent(
            tenant_id=tenant_id,
            actor_id=actor_id,
            action=action,
            resource_type=resource_type,
            resource_id=str(resource_id),
            reason=reason,
        )
    )


def assert_etag(timesheet: Timesheet, value: str | None) -> None:
    if value is None or value.strip('"') != str(timesheet.etag):
        raise HTTPException(status_code=409, detail="Timesheet changed; refresh and retry")


def period_bounds(policy: TimesheetPolicy, anchor: date, setup_start: date) -> tuple[date, date]:
    if policy.cadence == "MONTHLY":
        start = anchor.replace(day=1)
        next_month = (start.replace(day=28) + timedelta(days=4)).replace(day=1)
        return start, next_month - timedelta(days=1)
    if policy.cadence == "WEEKLY":
        start = anchor - timedelta(days=(anchor.weekday() - policy.week_start) % 7)
        return start, start + timedelta(days=6)
    base = setup_start - timedelta(days=(setup_start.weekday() - policy.week_start) % 7)
    block = (anchor - base).days // 14
    start = base + timedelta(days=block * 14)
    return start, start + timedelta(days=13)


def aligned_period_start(anchor: date, week_start: int = 0) -> date:
    return anchor - timedelta(days=(anchor.weekday() - week_start) % 7)


def generate_period_windows(
    mode: str,
    *,
    year: int | None = None,
    month: int | None = None,
    start_date: date | None = None,
    end_date: date | None = None,
    week_start: int = 0,
) -> list[tuple[date, date]]:
    """Build one or more (start, end) windows for admin timesheet generation.

    Product rules:
    - Monthly = 4 weekly sheets from start_date (not one calendar-month sheet).
    - Custom = if [start,end] stays in one policy week → one exact start–end sheet;
      if it crosses a week boundary → one sheet per intersecting policy week, clipped
      to [start,end] (same week_start / clip rules as WEEKLY).
    """
    if mode == "MONTH":
        # Prefer explicit start_date; legacy year/month maps to the 1st of that month.
        if start_date is None:
            assert year is not None and month is not None
            start_date = date(year, month, 1)
        # Exactly four consecutive weekly windows covering start_date .. start_date+27.
        end_date = start_date + timedelta(days=27)
        step_days = 7
        length_days = 6
        cursor = aligned_period_start(start_date, week_start)
        windows: list[tuple[date, date]] = []
        while cursor <= end_date and len(windows) < 4:
            window_end = cursor + timedelta(days=length_days)
            # Same WEEKLY clip rules: never expand before start_date or past the 4-week cap.
            clipped_start = max(cursor, start_date)
            clipped_end = min(window_end, end_date)
            if clipped_start <= clipped_end:
                windows.append((clipped_start, clipped_end))
            cursor += timedelta(days=step_days)
        # Partial 5th week is never created (loop stops at 4 windows).
        return windows

    assert start_date is not None and end_date is not None
    # CUSTOM uses the same weekly clip expansion as WEEKLY: one exact sheet when the
    # range stays inside a single policy week; otherwise one clipped sheet per week.
    if mode in {"WEEKLY", "CUSTOM"}:
        step_days = 7
    else:
        step_days = 14
    length_days = step_days - 1
    cursor = aligned_period_start(start_date, week_start)
    windows = []
    while cursor <= end_date:
        window_end = cursor + timedelta(days=length_days)
        # BUG-07: clip each period to the admin-selected calendar range.
        clipped_start = max(cursor, start_date)
        clipped_end = min(window_end, end_date)
        if clipped_start <= clipped_end:
            windows.append((clipped_start, clipped_end))
        cursor += timedelta(days=step_days)
    return windows


def setup_accessible(
    setup: TimesheetSetup,
    actor: Actor,
    membership_role: str,
    db=None,
    membership=None,
) -> bool:
    return is_setup_admin(actor, membership_role, db=db, membership=membership) or actor.user.id in {
        setup.employee_user_id,
        setup.client_reviewer_user_id,
        setup.employer_reviewer_user_id,
    }


def get_sheet_context(
    db: Session,
    tenant_id: uuid.UUID,
    sheet_id: uuid.UUID,
) -> tuple[Timesheet, TimesheetSetup, TimesheetPolicy]:
    row = db.execute(
        select(Timesheet, TimesheetSetup, TimesheetPolicy)
        .join(TimesheetSetup, Timesheet.setup_id == TimesheetSetup.id)
        .join(TimesheetPolicy, TimesheetSetup.policy_id == TimesheetPolicy.id)
        .where(Timesheet.id == sheet_id, Timesheet.tenant_id == tenant_id)
    ).one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Timesheet not found")
    return row


def version_entries(
    db: Session, tenant_id: uuid.UUID, version_id: uuid.UUID
) -> list[TimesheetEntry]:
    return list(
        db.scalars(
            select(TimesheetEntry)
            .where(
                TimesheetEntry.tenant_id == tenant_id,
                TimesheetEntry.version_id == version_id,
            )
            .order_by(TimesheetEntry.work_date)
        ).all()
    )


def iter_weekday_dates(start: date, end: date):
    """Yield Mon–Fri dates in [start, end] (matches worker fill grid)."""
    cursor = start
    while cursor <= end:
        if cursor.weekday() < 5:
            yield cursor
        cursor += timedelta(days=1)


def seed_weekday_draft_entries(
    db: Session,
    *,
    tenant_id: uuid.UUID,
    version_id: uuid.UUID,
    start: date,
    end: date,
    project_code: str | None = None,
) -> int:
    """F-P0-2 / BUG-OPEN-TS: pre-create empty weekday rows so workers can open and fill hours."""
    existing = {
        entry.work_date
        for entry in version_entries(db, tenant_id, version_id)
    }
    created = 0
    for work_date in iter_weekday_dates(start, end):
        if work_date in existing:
            continue
        db.add(
            TimesheetEntry(
                tenant_id=tenant_id,
                version_id=version_id,
                work_date=work_date,
                regular_minutes=0,
                overtime_minutes=0,
                other_minutes=0,
                check_in=None,
                check_out=None,
                break_minutes=0,
                description=None,
                project_code=project_code,
                task_name=None,
            )
        )
        created += 1
    if created:
        db.flush()
    return created


def ensure_editable_day_grid(
    db: Session,
    sheet: Timesheet,
    setup: TimesheetSetup | None,
) -> bool:
    """Materialize empty weekday rows for editable drafts (repairs sheets created before seed)."""
    if sheet.current_version_id is None:
        return False
    if sheet.status not in {"PENDING_SUBMISSION", "DRAFT", "REVISION_REQUESTED"}:
        return False
    version = db.scalar(
        select(TimesheetVersion).where(
            TimesheetVersion.id == sheet.current_version_id,
            TimesheetVersion.tenant_id == sheet.tenant_id,
        )
    )
    if version is None or version.state != "DRAFT":
        return False
    if version_entries(db, sheet.tenant_id, version.id):
        return False
    _, default_project_code = fill_projects_for_sheet(db, sheet, setup)
    seeded = seed_weekday_draft_entries(
        db,
        tenant_id=sheet.tenant_id,
        version_id=version.id,
        start=sheet.period_start,
        end=sheet.period_end,
        project_code=default_project_code,
    )
    return seeded > 0


def minutes_from_clock(
    check_in: time,
    check_out: time,
    break_minutes: int,
    increment_minutes: int = 1,
) -> int:
    start = datetime.combine(date.min, check_in)
    end = datetime.combine(date.min, check_out)
    raw = max(int((end - start).total_seconds() // 60) - break_minutes, 0)
    if increment_minutes <= 1:
        return raw
    # Snap to policy increment so clock entries remain saveable.
    return int(round(raw / increment_minutes) * increment_minutes)


def enrich_timesheet_read(
    db: Session,
    sheet: Timesheet,
    worker: Worker | None = None,
    department: str | None = None,
    total_minutes: int | None = None,
    client_name: str | None = None,
    project_name: str | None = None,
) -> TimesheetRead:
    if worker is None:
        worker = db.scalar(
            select(Worker).where(Worker.id == sheet.worker_id, Worker.tenant_id == sheet.tenant_id)
        )
    if total_minutes is None and sheet.current_version_id is not None:
        version = db.scalar(
            select(TimesheetVersion).where(
                TimesheetVersion.id == sheet.current_version_id,
                TimesheetVersion.tenant_id == sheet.tenant_id,
            )
        )
        total_minutes = version.total_minutes if version else 0
    if client_name is None or project_name is None:
        setup = db.scalar(
            select(TimesheetSetup).where(
                TimesheetSetup.id == sheet.setup_id,
                TimesheetSetup.tenant_id == sheet.tenant_id,
            )
        )
        if setup is not None:
            if project_name is None:
                project = db.scalar(
                    select(Project).where(
                        Project.id == setup.project_id,
                        Project.tenant_id == sheet.tenant_id,
                    )
                )
                project_name = project.name if project else None
            if client_name is None:
                client = db.scalar(
                    select(Client).where(
                        Client.id == setup.client_id,
                        Client.tenant_id == sheet.tenant_id,
                    )
                )
                client_name = (client.display_name or client.legal_name) if client else None
            if department is None:
                department = project_name
    return TimesheetRead(
        id=sheet.id,
        setup_id=sheet.setup_id,
        worker_id=sheet.worker_id,
        period_start=sheet.period_start,
        period_end=sheet.period_end,
        status=sheet.status,
        current_version_id=sheet.current_version_id,
        etag=sheet.etag,
        updated_at=sheet.updated_at,
        employee_name=(
            f"{worker.legal_first_name} {worker.legal_last_name}".strip() if worker else None
        ),
        employee_number=worker.employee_number if worker else None,
        department=department,
        total_minutes=total_minutes,
        client_name=client_name,
        project_name=project_name,
    )


def detail(db: Session, sheet: Timesheet) -> TimesheetDetail:
    if sheet.current_version_id is None:
        raise HTTPException(status_code=409, detail="Timesheet has no current version")
    version = db.scalar(
        select(TimesheetVersion).where(
            TimesheetVersion.id == sheet.current_version_id,
            TimesheetVersion.tenant_id == sheet.tenant_id,
        )
    )
    assert version is not None
    setup = db.scalar(
        select(TimesheetSetup).where(
            TimesheetSetup.id == sheet.setup_id,
            TimesheetSetup.tenant_id == sheet.tenant_id,
        )
    )
    department = None
    if setup is not None:
        project = db.scalar(
            select(Project).where(
                Project.id == setup.project_id,
                Project.tenant_id == sheet.tenant_id,
            )
        )
        department = project.name if project else None
    fill_projects, default_project_code = fill_projects_for_sheet(db, sheet, setup)
    return TimesheetDetail(
        **enrich_timesheet_read(
            db,
            sheet,
            department=department,
            total_minutes=version.total_minutes,
        ).model_dump(),
        version=VersionRead.model_validate(version),
        entries=version_entries(db, sheet.tenant_id, version.id),
        fill_projects=fill_projects,
        default_project_code=default_project_code,
    )


def create_period_sheet(
    db: Session,
    *,
    tenant_id: uuid.UUID,
    setup: TimesheetSetup,
    start: date,
    end: date,
    actor_id: uuid.UUID,
    initial_status: str = "PENDING_SUBMISSION",
) -> tuple[Timesheet, bool]:
    existing = db.scalar(
        select(Timesheet).where(
            Timesheet.tenant_id == tenant_id,
            Timesheet.setup_id == setup.id,
            Timesheet.period_start == start,
            Timesheet.period_end == end,
        )
    )
    if existing:
        return existing, False
    # BUG-05: reject overlapping periods for the same setup (exact match already handled).
    overlap = db.scalar(
        select(Timesheet).where(
            Timesheet.tenant_id == tenant_id,
            Timesheet.setup_id == setup.id,
            Timesheet.period_start <= end,
            Timesheet.period_end >= start,
        )
    )
    if overlap is not None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                f"Period {start.isoformat()}–{end.isoformat()} overlaps existing timesheet "
                f"{overlap.period_start.isoformat()}–{overlap.period_end.isoformat()}"
            ),
        )
    sheet = Timesheet(
        tenant_id=tenant_id,
        setup_id=setup.id,
        worker_id=setup.worker_id,
        period_start=start,
        period_end=end,
        status=initial_status,
    )
    db.add(sheet)
    db.flush()
    version = TimesheetVersion(
        tenant_id=tenant_id,
        timesheet_id=sheet.id,
        version_number=1,
        state="DRAFT",
        created_by=actor_id,
    )
    db.add(version)
    db.flush()
    sheet.current_version_id = version.id
    # F-P0-2: seed empty weekday rows at create so open → fill hours works immediately.
    project = db.scalar(
        select(Project).where(Project.id == setup.project_id, Project.tenant_id == tenant_id)
    )
    seed_weekday_draft_entries(
        db,
        tenant_id=tenant_id,
        version_id=version.id,
        start=start,
        end=end,
        project_code=project.code if project else None,
    )
    return sheet, True


def reviewer_user(
    db: Session,
    tenant_id: uuid.UUID,
    email: str | None,
    roles: set[str],
) -> User | None:
    """Resolve an active staff member who may approve timesheets.

    Accepts legacy role codes in ``roles`` or any membership with
    ``timesheets.approve`` / ``timesheets.manage`` (custom roles included).
    """
    if email is None:
        return None
    row = db.execute(
        select(User, Membership)
        .join(Membership, Membership.user_id == User.id)
        .where(
            User.email == email.lower(),
            Membership.tenant_id == tenant_id,
            Membership.status == MembershipStatus.ACTIVE,
        )
    ).one_or_none()
    if row is None:
        raise HTTPException(
            status_code=422, detail=f"Active reviewer membership not found: {email}"
        )
    user, membership = row
    role = (membership.role or "").strip().upper()
    if role in roles or has_any_permission(db, membership, REVIEWER_PERMISSIONS):
        return user
    raise HTTPException(
        status_code=422, detail=f"Active reviewer membership not found: {email}"
    )


def approval_steps(policy: TimesheetPolicy) -> list[str]:
    return {
        "CLIENT_ONLY": ["CLIENT"],
        "EMPLOYER_ONLY": ["EMPLOYER"],
        "CLIENT_THEN_EMPLOYER": ["CLIENT", "EMPLOYER"],
        "EMPLOYER_THEN_CLIENT": ["EMPLOYER", "CLIENT"],
    }[policy.approval_route]


def required_reviewer(setup: TimesheetSetup, step: str) -> uuid.UUID | None:
    return setup.client_reviewer_user_id if step == "CLIENT" else setup.employer_reviewer_user_id


def resolve_employee_user_id(
    db: Session,
    setup: TimesheetSetup,
    sheet: Timesheet,
) -> uuid.UUID | None:
    if setup.employee_user_id is not None:
        return setup.employee_user_id
    worker = db.scalar(
        select(Worker).where(Worker.id == sheet.worker_id, Worker.tenant_id == sheet.tenant_id)
    )
    if worker is None or not worker.work_email:
        return None
    user = db.scalar(select(User).where(User.email == worker.work_email.lower()))
    return user.id if user else None


def decision_email_copy(
    sheet: Timesheet,
    *,
    decision: str,
    project_name: str | None,
    comment: str | None,
) -> tuple[str, str]:
    period = f"{sheet.period_start.isoformat()} to {sheet.period_end.isoformat()}"
    project = project_name or "your assignment"
    if decision == "APPROVE":
        return (
            "Timesheet accepted",
            (
                f"Your timesheet for {project} ({period}) has been validated and accepted successfully.\n\n"
                f"You can review it any time in GFT Connect under Timesheets."
            ),
        )
    if decision == "REQUEST_REVISION":
        reason = (comment or "").strip() or "Please review and resubmit."
        return (
            "Timesheet revision requested",
            (
                f"Your timesheet for {project} ({period}) needs revision before it can be accepted.\n\n"
                f"Reason: {reason}\n\n"
                f"Open Timesheets in GFT Connect to update and resubmit."
            ),
        )
    reason = (comment or "").strip() or "No additional reason was provided."
    return (
        "Timesheet rejected",
        (
            f"Your timesheet for {project} ({period}) has been rejected.\n\n"
            f"Reason: {reason}\n\n"
            f"Open Timesheets in GFT Connect if you need to submit a correction."
        ),
    )


def fill_projects_for_sheet(
    db: Session,
    sheet: Timesheet,
    setup: TimesheetSetup | None,
) -> tuple[list[FillProjectOption], str | None]:
    project_ids: set[uuid.UUID] = set()
    if setup is not None:
        project_ids.add(setup.project_id)
        sibling_ids = db.scalars(
            select(TimesheetSetup.project_id).where(
                TimesheetSetup.tenant_id == sheet.tenant_id,
                TimesheetSetup.worker_id == setup.worker_id,
                TimesheetSetup.active.is_(True),
            )
        ).all()
        project_ids.update(sibling_ids)
    if not project_ids:
        return [], None
    projects = list(
        db.scalars(
            select(Project)
            .where(
                Project.tenant_id == sheet.tenant_id,
                Project.id.in_(project_ids),
                Project.status == "ACTIVE",
            )
            .order_by(Project.name)
        ).all()
    )
    if not projects and setup is not None:
        fallback = db.scalar(
            select(Project).where(
                Project.id == setup.project_id,
                Project.tenant_id == sheet.tenant_id,
            )
        )
        if fallback is not None:
            projects = [fallback]
    options = [
        FillProjectOption(id=row.id, code=row.code, name=row.name, status=row.status)
        for row in projects
    ]
    default_code = None
    if setup is not None:
        for row in projects:
            if row.id == setup.project_id:
                default_code = row.code
                break
    if default_code is None and options:
        default_code = options[0].code
    return options, default_code


def send_notification(
    db: Session,
    settings: Settings,
    sheet: Timesheet,
    recipient_id: uuid.UUID | None,
    event_type: str,
    deduplication_key: str,
    subject: str,
    text: str,
) -> None:
    if recipient_id is None:
        return
    set_tenant_context(db, str(sheet.tenant_id))
    recipient = db.get(User, recipient_id)
    if recipient is None:
        return
    if db.scalar(
        select(TimesheetNotification.id).where(
            TimesheetNotification.deduplication_key == deduplication_key
        )
    ):
        return
    notification = TimesheetNotification(
        tenant_id=sheet.tenant_id,
        timesheet_id=sheet.id,
        recipient_user_id=recipient.id,
        event_type=event_type,
        deduplication_key=deduplication_key,
    )
    db.add(notification)
    create_inbox_notification(
        db,
        tenant_id=sheet.tenant_id,
        recipient_user_id=recipient.id,
        event_type=f"timesheet.{event_type.lower()}",
        title=subject,
        body=text,
        deduplication_key=f"inbox:{deduplication_key}",
        resource_type="timesheet",
        resource_id=str(sheet.id),
        link_path="/timesheets",
    )
    db.add(
        OutboxEvent(
            tenant_id=sheet.tenant_id,
            event_type=f"timesheet.{event_type.lower()}",
            payload={"timesheet_id": str(sheet.id), "recipient": recipient.email},
            deduplication_key=deduplication_key,
        )
    )
    db.commit()
    set_tenant_context(db, str(sheet.tenant_id))
    preview = Mailer(settings).send(Mail(recipient=recipient.email, subject=subject, text=text))
    notification.status = "SENT"
    notification.preview_path = preview
    notification.sent_at = datetime.now(UTC)
    event = db.scalar(select(OutboxEvent).where(OutboxEvent.deduplication_key == deduplication_key))
    if event:
        event.processed_at = datetime.now(UTC)
    db.commit()
    set_tenant_context(db, str(sheet.tenant_id))


@router.get("/timesheet-policies", response_model=list[PolicyRead])
def list_policies(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[TimesheetPolicy]:
    context = resolve_tenant(tenant_slug, actor, db)
    return list(
        db.scalars(
            select(TimesheetPolicy)
            .where(TimesheetPolicy.tenant_id == context.tenant.id)
            .order_by(TimesheetPolicy.name)
        ).all()
    )


@router.post("/timesheet-policies", response_model=PolicyRead, status_code=status.HTTP_201_CREATED)
def create_policy(
    tenant_slug: str,
    payload: PolicyCreate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> TimesheetPolicy:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(
        context.membership.role,
        SETUP_ROLES,
        "Policy administration required",
        db=db,
        membership=context.membership,
    )
    policy = TimesheetPolicy(
        tenant_id=context.tenant.id,
        created_by=actor.user.id,
        **payload.model_dump(),
    )
    db.add(policy)
    db.flush()
    add_audit(
        db,
        context.tenant.id,
        actor.user.id,
        "timesheet_policy.create",
        "timesheet_policy",
        policy.id,
    )
    try:
        db.commit()
        set_tenant_context(db, str(context.tenant.id))
        db.refresh(policy)
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(status_code=409, detail="Policy name already exists") from error
    return policy


def _get_policy_or_404(
    db: Session,
    tenant_id: uuid.UUID,
    policy_id: uuid.UUID,
) -> TimesheetPolicy:
    policy = db.scalar(
        select(TimesheetPolicy).where(
            TimesheetPolicy.id == policy_id,
            TimesheetPolicy.tenant_id == tenant_id,
        )
    )
    if not policy:
        raise HTTPException(status_code=404, detail="Policy not found")
    return policy


@router.put("/timesheet-policies/{policy_id}", response_model=PolicyRead)
def update_policy(
    tenant_slug: str,
    policy_id: uuid.UUID,
    payload: PolicyCreate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> TimesheetPolicy:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(
        context.membership.role,
        SETUP_ROLES,
        "Policy administration required",
        db=db,
        membership=context.membership,
    )
    policy = _get_policy_or_404(db, context.tenant.id, policy_id)
    for key, value in payload.model_dump().items():
        setattr(policy, key, value)
    add_audit(
        db,
        context.tenant.id,
        actor.user.id,
        "timesheet_policy.update",
        "timesheet_policy",
        policy.id,
    )
    try:
        db.commit()
        set_tenant_context(db, str(context.tenant.id))
        db.refresh(policy)
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(status_code=409, detail="Policy name already exists") from error
    return policy


@router.delete("/timesheet-policies/{policy_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_policy(
    tenant_slug: str,
    policy_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> Response:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(
        context.membership.role,
        SETUP_ROLES,
        "Policy administration required",
        db=db,
        membership=context.membership,
    )
    policy = _get_policy_or_404(db, context.tenant.id, policy_id)
    setup_count = db.scalar(
        select(func.count())
        .select_from(TimesheetSetup)
        .where(
            TimesheetSetup.tenant_id == context.tenant.id,
            TimesheetSetup.policy_id == policy.id,
        )
    ) or 0
    if setup_count:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"This policy is used by {setup_count} timesheet setup"
                f"{'' if setup_count == 1 else 's'}. "
                "Disconnect those setups before deleting the policy."
            ),
        )
    add_audit(
        db,
        context.tenant.id,
        actor.user.id,
        "timesheet_policy.delete",
        "timesheet_policy",
        policy.id,
    )
    db.delete(policy)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/timesheet-setups", response_model=list[SetupRead])
def list_setups(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[TimesheetSetup]:
    context = resolve_tenant(tenant_slug, actor, db)
    statement = select(TimesheetSetup).where(TimesheetSetup.tenant_id == context.tenant.id)
    if not is_setup_admin(actor, context.membership.role, db=db, membership=context.membership):
        statement = statement.where(
            (TimesheetSetup.employee_user_id == actor.user.id)
            | (TimesheetSetup.client_reviewer_user_id == actor.user.id)
            | (TimesheetSetup.employer_reviewer_user_id == actor.user.id)
        )
    return list(db.scalars(statement.order_by(TimesheetSetup.created_at.desc())).all())


@router.get("/timesheet-assignments", response_model=list[WorkerAssignmentRead])
def list_timesheet_assignments(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[WorkerProjectAssignment]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(context.membership.role, SETUP_ROLES, "Timesheet setup required", db=db, membership=context.membership)
    return list(
        db.scalars(
            select(WorkerProjectAssignment)
            .where(WorkerProjectAssignment.tenant_id == context.tenant.id)
            .order_by(WorkerProjectAssignment.start_date.desc())
        ).all()
    )


@router.post("/timesheet-setups", response_model=SetupRead, status_code=status.HTTP_201_CREATED)
def create_setup(
    tenant_slug: str,
    payload: SetupCreate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> TimesheetSetup:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(context.membership.role, SETUP_ROLES, "Timesheet setup required", db=db, membership=context.membership)
    assignment = db.scalar(
        select(WorkerProjectAssignment).where(
            WorkerProjectAssignment.id == payload.worker_project_assignment_id,
            WorkerProjectAssignment.tenant_id == context.tenant.id,
        )
    )
    policy = db.scalar(
        select(TimesheetPolicy).where(
            TimesheetPolicy.id == payload.policy_id,
            TimesheetPolicy.tenant_id == context.tenant.id,
            TimesheetPolicy.active.is_(True),
        )
    )
    if assignment is None or policy is None:
        raise HTTPException(status_code=404, detail="Assignment or policy not found")
    worker = db.scalar(
        select(Worker).where(
            Worker.id == assignment.worker_id,
            Worker.tenant_id == context.tenant.id,
        )
    )
    if worker is not None:
        from app.excel_timesheet import uses_excel_timesheet
        from app.models import Membership, User

        member = db.scalar(
            select(Membership)
            .join(User, User.id == Membership.user_id)
            .where(
                Membership.tenant_id == context.tenant.id,
                func.lower(User.email) == worker.work_email.strip().lower(),
            )
        )
        if member is not None and uses_excel_timesheet(member):
            raise HTTPException(
                status_code=409,
                detail=(
                    "Inhouse and Student employees use Excel timesheets, "
                    "not hours timesheet setup"
                ),
            )
    if payload.effective_start < assignment.start_date or (
        assignment.end_date and payload.effective_start > assignment.end_date
    ):
        raise HTTPException(status_code=422, detail="Setup dates must fit the worker assignment")
    if (
        payload.effective_end
        and assignment.end_date
        and payload.effective_end > assignment.end_date
    ):
        raise HTTPException(status_code=422, detail="Setup dates must fit the worker assignment")
    client_reviewer = reviewer_user(
        db,
        context.tenant.id,
        str(payload.client_reviewer_email) if payload.client_reviewer_email else None,
        CLIENT_REVIEW_ROLES,
    )
    employer_reviewer = reviewer_user(
        db,
        context.tenant.id,
        str(payload.employer_reviewer_email) if payload.employer_reviewer_email else None,
        EMPLOYER_REVIEW_ROLES,
    )
    steps = approval_steps(policy)
    if "CLIENT" in steps and client_reviewer is None:
        raise HTTPException(
            status_code=422,
            detail=(
                "Client reviewer is required by this policy. "
                "Client-only / dual routes need a staff member who can approve timesheets; "
                "the legacy Client reviewer role is deprecated. Prefer an EMPLOYER_ONLY policy."
            ),
        )
    if "EMPLOYER" in steps and employer_reviewer is None:
        raise HTTPException(status_code=422, detail="Employer reviewer is required by policy")
    worker = db.get(Worker, assignment.worker_id)
    assert worker is not None
    employee = db.scalar(select(User).where(User.email == worker.work_email.lower()))
    existing = db.scalar(
        select(TimesheetSetup.id).where(
            TimesheetSetup.tenant_id == context.tenant.id,
            TimesheetSetup.worker_project_assignment_id == assignment.id,
        )
    )
    if existing is not None:
        raise HTTPException(
            status_code=409,
            detail=(
                "This assignment already has a timesheet setup. "
                "Open Project setups / Invitations, or pick a different assignment."
            ),
        )
    if not assignment.client_id or not assignment.implementation_id or not assignment.vendor_id:
        raise HTTPException(
            status_code=422,
            detail=(
                "Assignment is missing client / implementation / vendor. "
                "Map parties on the project (or re-assign after parties are set), then retry."
            ),
        )
    setup = TimesheetSetup(
        tenant_id=context.tenant.id,
        worker_project_assignment_id=assignment.id,
        worker_id=assignment.worker_id,
        project_id=assignment.project_id,
        client_id=assignment.client_id,
        implementation_id=assignment.implementation_id,
        vendor_id=assignment.vendor_id,
        policy_id=policy.id,
        effective_start=payload.effective_start,
        effective_end=payload.effective_end,
        employee_user_id=employee.id if employee else None,
        client_reviewer_user_id=client_reviewer.id if client_reviewer else None,
        employer_reviewer_user_id=employer_reviewer.id if employer_reviewer else None,
        created_by=actor.user.id,
    )
    db.add(setup)
    add_audit(
        db,
        context.tenant.id,
        actor.user.id,
        "timesheet_setup.create",
        "timesheet_setup",
        setup.id,
    )
    try:
        db.commit()
        set_tenant_context(db, str(context.tenant.id))
        db.refresh(setup)
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail=(
                "Assignment already has a timesheet setup. "
                "Open Project setups / Invitations, or pick a different assignment."
            ),
        ) from error
    return setup


@router.post("/timesheet-setups/{setup_id}/invite", response_model=PortalInviteResult)
def invite_employee(
    tenant_slug: str,
    setup_id: uuid.UUID,
    payload: PortalInviteRequest,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> PortalInviteResult:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(context.membership.role, SETUP_ROLES, "Employee invitation required", db=db, membership=context.membership)
    setup = db.scalar(
        select(TimesheetSetup).where(
            TimesheetSetup.id == setup_id,
            TimesheetSetup.tenant_id == context.tenant.id,
        )
    )
    if setup is None:
        raise HTTPException(status_code=404, detail="Timesheet setup not found")
    worker = db.get(Worker, setup.worker_id)
    assert worker is not None
    user = db.scalar(select(User).where(User.email == worker.work_email.lower()))
    if user is None:
        user = User(email=worker.work_email.lower(), display_name=payload.display_name)
        db.add(user)
        db.flush()
    membership = db.scalar(
        select(Membership).where(
            Membership.tenant_id == context.tenant.id,
            Membership.user_id == user.id,
        )
    )
    if membership is None:
        membership = Membership(
            tenant_id=context.tenant.id,
            user_id=user.id,
            role="WORKER",
            status=MembershipStatus.INVITED,
        )
        db.add(membership)
    elif membership.role != "WORKER":
        raise HTTPException(status_code=409, detail="Email already has a non-worker tenant role")
    # Setting up timesheets gives no right to anyone's password, so any login in use counts here.
    by_email_only = not actor.is_platform_admin and (
        user.password_hash is not None
        or login_used_elsewhere(db, user, context.tenant.id, settings)
    )
    setup.employee_user_id = user.id
    raw_token = secrets.token_urlsafe(32)
    invitation = Invitation(
        tenant_id=context.tenant.id,
        email=user.email,
        token_hash=hashlib.sha256(raw_token.encode()).hexdigest(),
        expires_at=datetime.now(UTC) + timedelta(hours=settings.invitation_ttl_hours),
    )
    db.add(invitation)
    db.flush()
    invite_event = OutboxEvent(
        tenant_id=context.tenant.id,
        event_type="timesheet.portal.invitation",
        payload={
            "email": user.email,
            "tenant_slug": context.tenant.slug,
            "token": raw_token,
        },
        deduplication_key=f"timesheet-portal-invite:{invitation.id}",
    )
    db.add(invite_event)
    add_audit(
        db,
        context.tenant.id,
        actor.user.id,
        "timesheet_portal.invite",
        "timesheet_setup",
        setup.id,
    )
    db.commit()
    url = f"{settings.frontend_url.rstrip('/')}/invitations/{raw_token}"
    delivery = Mailer(settings).deliver(
        Mail(
            recipient=user.email,
            subject=f"Your {context.tenant.display_name} timesheet portal",
            text=f"Activate your employee portal using this one-time link:\n\n{url}\n",
        )
    )
    set_tenant_context(db, str(context.tenant.id))
    if delivery.sent:
        invite_event.processed_at = datetime.now(UTC)
        db.commit()
    return PortalInviteResult(
        status="INVITED",
        email=user.email,
        **shareable_link(delivery, url, by_email_only=by_email_only),
    )


@router.post(
    "/timesheets/periods", response_model=TimesheetDetail, status_code=status.HTTP_201_CREATED
)
def ensure_period(
    tenant_slug: str,
    payload: PeriodRequest,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> TimesheetDetail:
    context = resolve_tenant(tenant_slug, actor, db)
    row = db.execute(
        select(TimesheetSetup, TimesheetPolicy)
        .join(TimesheetPolicy, TimesheetSetup.policy_id == TimesheetPolicy.id)
        .where(
            TimesheetSetup.id == payload.setup_id,
            TimesheetSetup.tenant_id == context.tenant.id,
            TimesheetSetup.active.is_(True),
        )
    ).one_or_none()
    if row is None or not setup_accessible(row.TimesheetSetup, actor, context.membership.role, db=db, membership=context.membership):
        raise HTTPException(status_code=404, detail="Timesheet setup not found")
    setup, policy = row
    start, end = period_bounds(policy, payload.anchor_date, setup.effective_start)
    if end < setup.effective_start or (setup.effective_end and start > setup.effective_end):
        raise HTTPException(status_code=422, detail="Period is outside setup effective dates")
    sheet, created = create_period_sheet(
        db,
        tenant_id=context.tenant.id,
        setup=setup,
        start=start,
        end=end,
        actor_id=actor.user.id,
        initial_status="DRAFT",
    )
    if created:
        add_audit(
            db,
            context.tenant.id,
            actor.user.id,
            "timesheet.period.create",
            "timesheet",
            sheet.id,
        )
        db.commit()
        set_tenant_context(db, str(context.tenant.id))
        db.refresh(sheet)
    return detail(db, sheet)


def _worker_label(worker: Worker | None) -> tuple[str | None, str | None]:
    if worker is None:
        return None, None
    return worker.employee_number, f"{worker.legal_first_name} {worker.legal_last_name}".strip()


def _membership_disabled_for_email(db: Session, tenant_id: uuid.UUID, email: str) -> bool:
    normalized = (email or "").strip().lower()
    if not normalized:
        return False
    membership = db.scalar(
        select(Membership)
        .join(User, User.id == Membership.user_id)
        .where(
            Membership.tenant_id == tenant_id,
            func.lower(User.email) == normalized,
            Membership.status == MembershipStatus.DISABLED,
        )
    )
    return membership is not None


def _setup_overlaps_range(setup: TimesheetSetup, start: date, end: date) -> bool:
    if end < setup.effective_start:
        return False
    if setup.effective_end and start > setup.effective_end:
        return False
    return True


def _clip_window_to_setup(
    period_start: date,
    period_end: date,
    setup: TimesheetSetup,
) -> tuple[date, date] | None:
    clipped_start = max(period_start, setup.effective_start)
    clipped_end = (
        min(period_end, setup.effective_end) if setup.effective_end else period_end
    )
    if clipped_start > clipped_end:
        return None
    return clipped_start, clipped_end


def _build_generate_skip_reasons(
    db: Session,
    *,
    tenant_id: uuid.UUID,
    start: date,
    end: date,
    windows: list[tuple[date, date]],
    wanted_worker_ids: set[uuid.UUID] | None,
    eligible: list[TimesheetSetup],
    created_count: int,
    existing_count: int,
) -> list[GenerateSkipReason]:
    """BUG-GEN-EMPTY: explain empty/partial generate instead of a vague success."""
    eligible_workers = {setup.worker_id for setup in eligible}
    reasons: list[GenerateSkipReason] = []

    if wanted_worker_ids is None:
        # All-employees mode: only explain a fully empty generate.
        if created_count or existing_count:
            return []
        active_total = db.scalar(
            select(TimesheetSetup.id)
            .where(TimesheetSetup.tenant_id == tenant_id, TimesheetSetup.active.is_(True))
            .limit(1)
        )
        if active_total is None:
            reasons.append(
                GenerateSkipReason(
                    code="NO_ACTIVE_SETUPS",
                    message=(
                        "No active timesheet setups exist for this company. "
                        "Create a project setup (policy + reviewers) before generating."
                    ),
                )
            )
        else:
            reasons.append(
                GenerateSkipReason(
                    code="NO_SETUP_DATE_OVERLAP",
                    message=(
                        f"Active setups exist, but none overlap {start.isoformat()} – "
                        f"{end.isoformat()}. Adjust the generate range or setup effective dates."
                    ),
                )
            )
        return reasons

    # Specific employees: explain each selected worker that did not qualify.
    # When the batch already created/existed sheets for some workers, still report the rest.
    workers = {
        row.id: row
        for row in db.scalars(
            select(Worker).where(
                Worker.tenant_id == tenant_id,
                Worker.id.in_(wanted_worker_ids),
            )
        ).all()
    }
    all_setups = list(
        db.scalars(
            select(TimesheetSetup)
            .where(
                TimesheetSetup.tenant_id == tenant_id,
                TimesheetSetup.worker_id.in_(wanted_worker_ids),
            )
            .order_by(TimesheetSetup.effective_start.asc(), TimesheetSetup.id.asc())
        ).all()
    )
    setups_by_worker: dict[uuid.UUID, list[TimesheetSetup]] = defaultdict(list)
    for setup in all_setups:
        setups_by_worker[setup.worker_id].append(setup)

    assignments = list(
        db.execute(
            select(WorkerProjectAssignment, Project)
            .outerjoin(
                Project,
                (Project.id == WorkerProjectAssignment.project_id)
                & (Project.tenant_id == WorkerProjectAssignment.tenant_id),
            )
            .where(
                WorkerProjectAssignment.tenant_id == tenant_id,
                WorkerProjectAssignment.worker_id.in_(wanted_worker_ids),
            )
            .order_by(WorkerProjectAssignment.start_date.desc())
        ).all()
    )
    assignment_by_worker: dict[uuid.UUID, tuple[WorkerProjectAssignment, Project | None]] = {}
    for assignment, project in assignments:
        assignment_by_worker.setdefault(assignment.worker_id, (assignment, project))

    for worker_id in sorted(wanted_worker_ids, key=lambda value: str(value)):
        if worker_id in eligible_workers:
            # Eligible but every clipped window was empty (defensive) or create skipped.
            worker_eligible = [row for row in eligible if row.worker_id == worker_id]
            produced_any = False
            for setup in worker_eligible:
                for period_start, period_end in windows:
                    if _clip_window_to_setup(period_start, period_end, setup) is not None:
                        produced_any = True
                        break
                if produced_any:
                    break
            if produced_any:
                continue
            emp_number, emp_name = _worker_label(workers.get(worker_id))
            setup = worker_eligible[0]
            reasons.append(
                GenerateSkipReason(
                    code="WINDOW_CLIPPED_EMPTY",
                    message=(
                        f"{emp_name or 'Employee'} ({emp_number or worker_id}) has an active setup, "
                        f"but after clipping to setup effective dates "
                        f"{setup.effective_start.isoformat()}"
                        f"{' – ' + setup.effective_end.isoformat() if setup.effective_end else ' (open-ended)'} "
                        f"no days remain in the selected range."
                    ),
                    worker_id=worker_id,
                    employee_number=emp_number,
                    employee_name=emp_name,
                    setup_id=setup.id,
                    setup_effective_start=setup.effective_start,
                    setup_effective_end=setup.effective_end,
                )
            )
            continue

        emp_number, emp_name = _worker_label(workers.get(worker_id))
        label = f"{emp_name or 'Employee'} ({emp_number or str(worker_id)[:8]})"
        worker_setups = setups_by_worker.get(worker_id, [])
        assignment_row = assignment_by_worker.get(worker_id)
        assignment = assignment_row[0] if assignment_row else None
        project = assignment_row[1] if assignment_row else None
        project_name = project.name if project is not None else None

        if not worker_setups:
            if assignment is not None:
                reasons.append(
                    GenerateSkipReason(
                        code="ASSIGNMENT_WITHOUT_SETUP",
                        message=(
                            f"{label} has project assignment"
                            f"{f' “{project_name}”' if project_name else ''}"
                            f" ({assignment.start_date.isoformat()}"
                            f"{' – ' + assignment.end_date.isoformat() if assignment.end_date else ' – open'}), "
                            "but no timesheet setup. Create a project setup for this assignment "
                            "(policy + reviewers) before generating."
                        ),
                        worker_id=worker_id,
                        employee_number=emp_number,
                        employee_name=emp_name,
                        assignment_id=assignment.id,
                        assignment_start=assignment.start_date,
                        assignment_end=assignment.end_date,
                        project_name=project_name,
                    )
                )
            else:
                reasons.append(
                    GenerateSkipReason(
                        code="NO_SETUP_OR_ASSIGNMENT",
                        message=(
                            f"{label} has no timesheet setup and no project assignment. "
                            "Assign the employee to a project, then create a timesheet setup."
                        ),
                        worker_id=worker_id,
                        employee_number=emp_number,
                        employee_name=emp_name,
                    )
                )
            continue

        active_setups = [row for row in worker_setups if row.active]
        if not active_setups:
            setup = worker_setups[0]
            reasons.append(
                GenerateSkipReason(
                    code="INACTIVE_SETUP_ONLY",
                    message=(
                        f"{label} has timesheet setup {str(setup.id)[:8]}… but it is inactive. "
                        "Reactivate the setup or create a new active setup before generating."
                    ),
                    worker_id=worker_id,
                    employee_number=emp_number,
                    employee_name=emp_name,
                    setup_id=setup.id,
                    setup_effective_start=setup.effective_start,
                    setup_effective_end=setup.effective_end,
                )
            )
            continue

        # Active setups exist but none overlap the generate range.
        nearest = min(
            active_setups,
            key=lambda row: abs((row.effective_start - start).days),
        )
        reasons.append(
            GenerateSkipReason(
                code="SETUP_DATE_NO_OVERLAP",
                message=(
                    f"{label} has active setup {str(nearest.id)[:8]}… effective "
                    f"{nearest.effective_start.isoformat()}"
                    f"{' – ' + nearest.effective_end.isoformat() if nearest.effective_end else ' – open'}, "
                    f"which does not overlap {start.isoformat()} – {end.isoformat()}."
                ),
                worker_id=worker_id,
                employee_number=emp_number,
                employee_name=emp_name,
                setup_id=nearest.id,
                setup_effective_start=nearest.effective_start,
                setup_effective_end=nearest.effective_end,
                assignment_id=assignment.id if assignment else None,
                assignment_start=assignment.start_date if assignment else None,
                assignment_end=assignment.end_date if assignment else None,
                project_name=project_name,
            )
        )

    return reasons


@router.post(
    "/timesheets/generate",
    response_model=GenerateTimesheetsResult,
)
def generate_timesheets(
    tenant_slug: str,
    payload: GenerateTimesheetsRequest,
    response: Response,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> GenerateTimesheetsResult:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(context.membership.role, SETUP_ROLES, "Timesheet generation requires admin access", db=db, membership=context.membership)
    windows = generate_period_windows(
        payload.mode,
        year=payload.year,
        month=payload.month,
        start_date=payload.start_date,
        end_date=payload.end_date,
        week_start=payload.week_start,
    )
    if not windows:
        raise HTTPException(status_code=422, detail="No periods fall inside the selected date range")
    start, end = windows[0][0], windows[-1][1]

    # BUG-04: include every active setup (multi-project workers); order for determinism.
    setups = list(
        db.scalars(
            select(TimesheetSetup)
            .where(
                TimesheetSetup.tenant_id == context.tenant.id,
                TimesheetSetup.active.is_(True),
            )
            .order_by(TimesheetSetup.effective_start.asc(), TimesheetSetup.id.asc())
        ).all()
    )
    wanted: set[uuid.UUID] | None = None
    if not payload.all_employees and payload.worker_ids:
        wanted = set(payload.worker_ids)
        setups = [row for row in setups if row.worker_id in wanted]

    eligible: list[TimesheetSetup] = []
    for setup in setups:
        if not _setup_overlaps_range(setup, start, end):
            continue
        worker = db.get(Worker, setup.worker_id)
        if worker is not None and _membership_disabled_for_email(
            db, context.tenant.id, worker.work_email
        ):
            continue
        eligible.append(setup)

    created_ids: list[uuid.UUID] = []
    existing_count = 0
    for setup in eligible:
        for period_start, period_end in windows:
            # BUG-08: clip each window to the setup's effective dates.
            clipped = _clip_window_to_setup(period_start, period_end, setup)
            if clipped is None:
                continue
            clipped_start, clipped_end = clipped
            sheet, created = create_period_sheet(
                db,
                tenant_id=context.tenant.id,
                setup=setup,
                start=clipped_start,
                end=clipped_end,
                actor_id=actor.user.id,
                initial_status="PENDING_SUBMISSION",
            )
            if created:
                created_ids.append(sheet.id)
                add_audit(
                    db,
                    context.tenant.id,
                    actor.user.id,
                    "timesheet.generate",
                    "timesheet",
                    sheet.id,
                )
            else:
                existing_count += 1

    skip_reasons = _build_generate_skip_reasons(
        db,
        tenant_id=context.tenant.id,
        start=start,
        end=end,
        windows=windows,
        wanted_worker_ids=wanted,
        eligible=eligible,
        created_count=len(created_ids),
        existing_count=existing_count,
    )

    db.commit()
    # BUG-09: 201 only when new sheets were created; otherwise 200 with an empty create count.
    response.status_code = (
        status.HTTP_201_CREATED if created_ids else status.HTTP_200_OK
    )
    return GenerateTimesheetsResult(
        period_start=start,
        period_end=end,
        created_count=len(created_ids),
        existing_count=existing_count,
        eligible_employees=len({setup.worker_id for setup in eligible}),
        timesheet_ids=created_ids,
        skip_reasons=skip_reasons,
    )


@router.get("/timesheets", response_model=list[TimesheetRead])
def list_timesheets(
    tenant_slug: str,
    status_filter: str | None = None,
    worker_id: uuid.UUID | None = None,
    period_start: date | None = Query(default=None),
    period_end: date | None = Query(default=None),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[TimesheetRead]:
    context = resolve_tenant(tenant_slug, actor, db)
    statement = (
        select(Timesheet, TimesheetSetup, Worker, Project, Client)
        .join(TimesheetSetup, Timesheet.setup_id == TimesheetSetup.id)
        .join(Worker, Worker.id == Timesheet.worker_id)
        .outerjoin(
            Project,
            (Project.id == TimesheetSetup.project_id) & (Project.tenant_id == Timesheet.tenant_id),
        )
        .outerjoin(
            Client,
            (Client.id == TimesheetSetup.client_id) & (Client.tenant_id == Timesheet.tenant_id),
        )
        .where(Timesheet.tenant_id == context.tenant.id)
    )
    if not is_setup_admin(actor, context.membership.role, db=db, membership=context.membership):
        statement = statement.where(
            (TimesheetSetup.employee_user_id == actor.user.id)
            | (TimesheetSetup.client_reviewer_user_id == actor.user.id)
            | (TimesheetSetup.employer_reviewer_user_id == actor.user.id)
        )
    if status_filter:
        statement = statement.where(Timesheet.status == status_filter)
    if worker_id:
        statement = statement.where(Timesheet.worker_id == worker_id)
    if period_start:
        statement = statement.where(Timesheet.period_end >= period_start)
    if period_end:
        statement = statement.where(Timesheet.period_start <= period_end)
    rows = db.execute(statement.order_by(Timesheet.period_start.desc())).all()
    return [
        enrich_timesheet_read(
            db,
            sheet,
            worker=worker,
            department=project.name if project else None,
            client_name=(client.display_name or client.legal_name) if client else None,
            project_name=project.name if project else None,
        )
        for sheet, _setup, worker, project, client in rows
    ]


@router.get("/timesheets/{sheet_id}", response_model=TimesheetDetail)
def read_timesheet(
    tenant_slug: str,
    sheet_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> TimesheetDetail:
    context = resolve_tenant(tenant_slug, actor, db)
    sheet, setup, _ = get_sheet_context(db, context.tenant.id, sheet_id)
    if not setup_accessible(setup, actor, context.membership.role, db=db, membership=context.membership):
        raise HTTPException(status_code=404, detail="Timesheet not found")
    # Repair pre-seed sheets (e.g. Padma Dec 1–7) so open returns an editable day grid.
    if ensure_editable_day_grid(db, sheet, setup):
        db.commit()
        set_tenant_context(db, str(context.tenant.id))
    return detail(db, sheet)


@router.put("/timesheets/{sheet_id}/entries", response_model=TimesheetDetail)
def save_entries(
    tenant_slug: str,
    sheet_id: uuid.UUID,
    payload: EntriesSave,
    if_match: str | None = Header(default=None, alias="If-Match"),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> TimesheetDetail:
    context = resolve_tenant(tenant_slug, actor, db)
    sheet, setup, policy = get_sheet_context(db, context.tenant.id, sheet_id)
    if not is_setup_admin(actor, context.membership.role, db=db, membership=context.membership) and setup.employee_user_id != actor.user.id:
        raise HTTPException(status_code=403, detail="Worker timesheet access required")
    assert_etag(sheet, if_match)
    version = db.get(TimesheetVersion, sheet.current_version_id)
    if version is None or version.state != "DRAFT":
        raise HTTPException(status_code=409, detail="Current version is immutable")
    if sheet.status not in {"PENDING_SUBMISSION", "DRAFT", "REVISION_REQUESTED"}:
        raise HTTPException(status_code=409, detail="Timesheet is not editable")
    seen: set[date] = set()
    weekly_totals: dict[date, int] = defaultdict(int)
    normalized_entries: list[dict[str, object]] = []
    for entry in payload.entries:
        if entry.work_date in seen or not sheet.period_start <= entry.work_date <= sheet.period_end:
            raise HTTPException(status_code=422, detail="Entry dates must be unique and in period")
        seen.add(entry.work_date)
        data = entry.model_dump()
        if entry.check_in and entry.check_out:
            data["regular_minutes"] = minutes_from_clock(
                entry.check_in,
                entry.check_out,
                entry.break_minutes,
                policy.increment_minutes,
            )
        regular = int(data["regular_minutes"])
        overtime = int(data["overtime_minutes"])
        other = int(data["other_minutes"])
        total = regular + overtime + other
        if total == 0 or total > policy.maximum_daily_minutes:
            raise HTTPException(status_code=422, detail="Daily duration is invalid")
        if any(
            value % policy.increment_minutes
            for value in (regular, overtime, other)
        ):
            raise HTTPException(status_code=422, detail="Duration does not match policy increment")
        if policy.notes_required and not entry.description:
            raise HTTPException(status_code=422, detail="Entry notes are required")
        if policy.project_code_required and not entry.project_code:
            raise HTTPException(status_code=422, detail="Project code is required")
        week = entry.work_date - timedelta(days=(entry.work_date.weekday() - policy.week_start) % 7)
        weekly_totals[week] += total
        data["regular_minutes"] = regular
        normalized_entries.append(data)
    if any(total > policy.maximum_weekly_minutes for total in weekly_totals.values()):
        raise HTTPException(status_code=422, detail="Weekly duration exceeds policy maximum")
    db.execute(
        delete(TimesheetEntry).where(
            TimesheetEntry.tenant_id == context.tenant.id,
            TimesheetEntry.version_id == version.id,
        )
    )
    db.add_all(
        [
            TimesheetEntry(
                tenant_id=context.tenant.id,
                version_id=version.id,
                **data,
            )
            for data in normalized_entries
        ]
    )
    version.regular_minutes = sum(int(item["regular_minutes"]) for item in normalized_entries)
    version.overtime_minutes = sum(int(item["overtime_minutes"]) for item in normalized_entries)
    version.other_minutes = sum(int(item["other_minutes"]) for item in normalized_entries)
    version.total_minutes = (
        version.regular_minutes + version.overtime_minutes + version.other_minutes
    )
    if sheet.status in {"PENDING_SUBMISSION", "REVISION_REQUESTED"}:
        sheet.status = "DRAFT"
    sheet.etag += 1
    sheet.updated_at = datetime.now(UTC)
    add_audit(
        db,
        context.tenant.id,
        actor.user.id,
        "timesheet.entries.save",
        "timesheet_version",
        version.id,
    )
    db.commit()
    set_tenant_context(db, str(context.tenant.id))
    db.refresh(sheet)
    return detail(db, sheet)


@router.post("/timesheets/{sheet_id}/submit", response_model=TimesheetDetail)
def submit_timesheet(
    tenant_slug: str,
    sheet_id: uuid.UUID,
    if_match: str | None = Header(default=None, alias="If-Match"),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> TimesheetDetail:
    context = resolve_tenant(tenant_slug, actor, db)
    sheet, setup, policy = get_sheet_context(db, context.tenant.id, sheet_id)
    if not is_setup_admin(actor, context.membership.role, db=db, membership=context.membership) and setup.employee_user_id != actor.user.id:
        raise HTTPException(status_code=403, detail="Worker timesheet access required")
    assert_etag(sheet, if_match)
    version = db.get(TimesheetVersion, sheet.current_version_id)
    assert version is not None
    entries = version_entries(db, context.tenant.id, version.id)
    if version.state != "DRAFT" or not entries or version.total_minutes <= 0:
        raise HTTPException(status_code=409, detail="A populated draft is required")
    if sheet.period_end < setup.effective_start or (
        setup.effective_end and sheet.period_start > setup.effective_end
    ):
        raise HTTPException(status_code=422, detail="Assignment is not active for this period")
    now = datetime.now(UTC)
    version.policy_snapshot = {
        "policy_id": str(policy.id),
        "cadence": policy.cadence,
        "timezone": policy.timezone,
        "increment_minutes": policy.increment_minutes,
        "standard_weekly_minutes": policy.standard_weekly_minutes,
        "standard_work_days": policy.standard_work_days,
        "standard_daily_minutes": policy.standard_daily_minutes,
        "approval_route": policy.approval_route,
    }
    version.assignment_snapshot = {
        "setup_id": str(setup.id),
        "worker_id": str(setup.worker_id),
        "project_id": str(setup.project_id),
        "client_id": str(setup.client_id),
        "implementation_id": str(setup.implementation_id),
        "vendor_id": str(setup.vendor_id),
        "effective_start": setup.effective_start.isoformat(),
        "effective_end": setup.effective_end.isoformat() if setup.effective_end else None,
    }
    version.state = "SUBMITTED"
    version.submitted_by = actor.user.id
    version.submitted_at = now
    sheet.status = "SUBMITTED"
    sheet.etag += 1
    sheet.updated_at = now
    add_audit(
        db,
        context.tenant.id,
        actor.user.id,
        "timesheet.submit",
        "timesheet_version",
        version.id,
    )
    db.commit()
    set_tenant_context(db, str(context.tenant.id))
    first_step = approval_steps(policy)[0]
    send_notification(
        db,
        settings,
        sheet,
        required_reviewer(setup, first_step),
        "SUBMITTED",
        f"timesheet-submitted:{version.id}:{first_step}",
        "Timesheet awaiting review",
        f"Timesheet {sheet.id} for {sheet.period_start}–{sheet.period_end} awaits your review.",
    )
    db.refresh(sheet)
    return detail(db, sheet)


def clone_draft(
    db: Session,
    sheet: Timesheet,
    source: TimesheetVersion,
    actor_id: uuid.UUID,
) -> TimesheetVersion:
    clone = TimesheetVersion(
        tenant_id=sheet.tenant_id,
        timesheet_id=sheet.id,
        version_number=source.version_number + 1,
        state="DRAFT",
        regular_minutes=source.regular_minutes,
        overtime_minutes=source.overtime_minutes,
        other_minutes=source.other_minutes,
        total_minutes=source.total_minutes,
        created_by=actor_id,
    )
    db.add(clone)
    db.flush()
    for entry in version_entries(db, sheet.tenant_id, source.id):
        db.add(
            TimesheetEntry(
                tenant_id=sheet.tenant_id,
                version_id=clone.id,
                work_date=entry.work_date,
                regular_minutes=entry.regular_minutes,
                overtime_minutes=entry.overtime_minutes,
                other_minutes=entry.other_minutes,
                check_in=entry.check_in,
                check_out=entry.check_out,
                break_minutes=entry.break_minutes,
                description=entry.description,
                project_code=entry.project_code,
                task_name=entry.task_name,
            )
        )
    sheet.current_version_id = clone.id
    sheet.status = "DRAFT"
    sheet.etag += 1
    sheet.updated_at = datetime.now(UTC)
    return clone


@router.post(
    "/timesheets/{sheet_id}/versions/{version_id}/review",
    response_model=TimesheetDetail,
)
def review_timesheet(
    tenant_slug: str,
    sheet_id: uuid.UUID,
    version_id: uuid.UUID,
    payload: ReviewCommand,
    if_match: str | None = Header(default=None, alias="If-Match"),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> TimesheetDetail:
    context = resolve_tenant(tenant_slug, actor, db)
    sheet, setup, policy = get_sheet_context(db, context.tenant.id, sheet_id)
    assert_etag(sheet, if_match)
    version = db.scalar(
        select(TimesheetVersion).where(
            TimesheetVersion.id == version_id,
            TimesheetVersion.timesheet_id == sheet.id,
            TimesheetVersion.tenant_id == context.tenant.id,
        )
    )
    if version is None or version.id != sheet.current_version_id:
        raise HTTPException(status_code=409, detail="Review must target the exact current version")
    completed = {
        row.step
        for row in db.scalars(
            select(TimesheetReview).where(
                TimesheetReview.version_id == version.id,
                TimesheetReview.tenant_id == context.tenant.id,
                TimesheetReview.decision == "APPROVED",
            )
        ).all()
    }
    steps = approval_steps(policy)
    pending_step = next((step for step in steps if step not in completed), None)
    if pending_step is None or required_reviewer(setup, pending_step) != actor.user.id:
        raise HTTPException(status_code=403, detail="This review step is not assigned to you")
    if setup.employee_user_id == actor.user.id:
        raise HTTPException(status_code=403, detail="Self-approval is not permitted")
    if payload.decision == "APPROVE":
        decision_value = "APPROVED"
    elif payload.decision == "REQUEST_REVISION":
        decision_value = "REVISION_REQUESTED"
    else:
        decision_value = "REJECTED"
    review = TimesheetReview(
        tenant_id=context.tenant.id,
        version_id=version.id,
        reviewer_user_id=actor.user.id,
        step=pending_step,
        decision=decision_value,
        comment=payload.comment,
    )
    db.add(review)
    if payload.decision in {"REJECT", "REQUEST_REVISION"}:
        version.state = decision_value
        sheet.status = decision_value
        db.flush()
        clone = clone_draft(db, sheet, version, actor.user.id)
        if payload.decision == "REQUEST_REVISION":
            sheet.status = "REVISION_REQUESTED"
            clone.state = "DRAFT"
        event = (
            "timesheet.revision_requested"
            if payload.decision == "REQUEST_REVISION"
            else "timesheet.reject"
        )
    else:
        remaining = [step for step in steps if step not in completed | {pending_step}]
        if remaining:
            version.state = "IN_REVIEW"
            sheet.status = "IN_REVIEW"
            sheet.etag += 1
            sheet.updated_at = datetime.now(UTC)
        else:
            version.state = "APPROVED"
            sheet.status = "APPROVED"
            sheet.etag += 1
            sheet.updated_at = datetime.now(UTC)
        event = "timesheet.approve"
    add_audit(
        db,
        context.tenant.id,
        actor.user.id,
        event,
        "timesheet_version",
        version.id,
        payload.comment,
    )
    db.commit()
    set_tenant_context(db, str(context.tenant.id))
    employee_id = resolve_employee_user_id(db, setup, sheet)
    project = db.scalar(
        select(Project).where(Project.id == setup.project_id, Project.tenant_id == context.tenant.id)
    )
    project_name = project.name if project else None
    if payload.decision in {"REJECT", "REQUEST_REVISION"}:
        subject, body = decision_email_copy(
            sheet,
            decision=payload.decision,
            project_name=project_name,
            comment=payload.comment,
        )
        send_notification(
            db,
            settings,
            sheet,
            employee_id,
            decision_value,
            f"timesheet-{decision_value.lower()}:{version.id}",
            subject,
            body,
        )
    elif sheet.status == "IN_REVIEW":
        next_step = next(step for step in steps if step not in completed | {pending_step})
        send_notification(
            db,
            settings,
            sheet,
            required_reviewer(setup, next_step),
            "IN_REVIEW",
            f"timesheet-review:{version.id}:{next_step}",
            "Timesheet awaiting your approval",
            (
                f"A timesheet for {project_name or 'an assignment'} "
                f"({sheet.period_start.isoformat()} to {sheet.period_end.isoformat()}) "
                f"is ready for your review in GFT Connect."
            ),
        )
    else:
        subject, body = decision_email_copy(
            sheet,
            decision="APPROVE",
            project_name=project_name,
            comment=payload.comment,
        )
        send_notification(
            db,
            settings,
            sheet,
            employee_id,
            "APPROVED",
            f"timesheet-approved:{version.id}",
            subject,
            body,
        )
    db.refresh(sheet)
    return detail(db, sheet)


@router.post("/timesheets/{sheet_id}/admin-decision", response_model=TimesheetDetail)
def admin_timesheet_decision(
    tenant_slug: str,
    sheet_id: uuid.UUID,
    payload: AdminDecisionCommand,
    if_match: str | None = Header(default=None, alias="If-Match"),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> TimesheetDetail:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(context.membership.role, SETUP_ROLES, "Admin timesheet decision required", db=db, membership=context.membership)
    sheet, setup, _policy = get_sheet_context(db, context.tenant.id, sheet_id)
    assert_etag(sheet, if_match)
    if sheet.status not in {"SUBMITTED", "IN_REVIEW"}:
        raise HTTPException(status_code=409, detail="Only submitted timesheets can be decided")
    if setup.employee_user_id == actor.user.id:
        raise HTTPException(status_code=403, detail="Self-approval is not permitted")
    version = db.get(TimesheetVersion, sheet.current_version_id)
    if version is None:
        raise HTTPException(status_code=409, detail="Timesheet has no current version")
    if payload.decision == "APPROVE":
        decision_value = "APPROVED"
    elif payload.decision == "REQUEST_REVISION":
        decision_value = "REVISION_REQUESTED"
    else:
        decision_value = "REJECTED"
    db.add(
        TimesheetReview(
            tenant_id=context.tenant.id,
            version_id=version.id,
            reviewer_user_id=actor.user.id,
            step="ADMIN",
            decision=decision_value,
            comment=payload.comment,
        )
    )
    if payload.decision == "APPROVE":
        version.state = "APPROVED"
        sheet.status = "APPROVED"
        sheet.etag += 1
        sheet.updated_at = datetime.now(UTC)
        event = "timesheet.admin_approve"
    else:
        version.state = decision_value
        sheet.status = decision_value
        db.flush()
        clone = clone_draft(db, sheet, version, actor.user.id)
        if payload.decision == "REQUEST_REVISION":
            sheet.status = "REVISION_REQUESTED"
            clone.state = "DRAFT"
        event = (
            "timesheet.admin_revision_requested"
            if payload.decision == "REQUEST_REVISION"
            else "timesheet.admin_reject"
        )
    add_audit(
        db,
        context.tenant.id,
        actor.user.id,
        event,
        "timesheet_version",
        version.id,
        payload.comment,
    )
    db.commit()
    set_tenant_context(db, str(context.tenant.id))
    employee_id = resolve_employee_user_id(db, setup, sheet)
    project = db.scalar(
        select(Project).where(Project.id == setup.project_id, Project.tenant_id == context.tenant.id)
    )
    subject, body = decision_email_copy(
        sheet,
        decision=payload.decision,
        project_name=project.name if project else None,
        comment=payload.comment,
    )
    send_notification(
        db,
        settings,
        sheet,
        employee_id,
        decision_value,
        f"timesheet-admin-{decision_value.lower()}:{version.id}",
        subject,
        body,
    )
    db.refresh(sheet)
    return detail(db, sheet)


@router.post("/timesheets/{sheet_id}/corrections", response_model=TimesheetDetail)
def create_correction(
    tenant_slug: str,
    sheet_id: uuid.UUID,
    if_match: str | None = Header(default=None, alias="If-Match"),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> TimesheetDetail:
    context = resolve_tenant(tenant_slug, actor, db)
    sheet, setup, _ = get_sheet_context(db, context.tenant.id, sheet_id)
    if not is_setup_admin(actor, context.membership.role, db=db, membership=context.membership) and setup.employee_user_id != actor.user.id:
        raise HTTPException(status_code=403, detail="Correction access required")
    assert_etag(sheet, if_match)
    source = db.get(TimesheetVersion, sheet.current_version_id)
    if source is None or source.state not in {"APPROVED", "REJECTED", "WITHDRAWN"}:
        raise HTTPException(status_code=409, detail="Current version is not correctable")
    clone = clone_draft(db, sheet, source, actor.user.id)
    add_audit(
        db,
        context.tenant.id,
        actor.user.id,
        "timesheet.correction.create",
        "timesheet_version",
        clone.id,
        f"cloned from version {source.version_number}",
    )
    db.commit()
    set_tenant_context(db, str(context.tenant.id))
    db.refresh(sheet)
    return detail(db, sheet)


@router.post("/timesheets/{sheet_id}/withdraw", response_model=TimesheetDetail)
def withdraw_timesheet(
    tenant_slug: str,
    sheet_id: uuid.UUID,
    if_match: str | None = Header(default=None, alias="If-Match"),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> TimesheetDetail:
    context = resolve_tenant(tenant_slug, actor, db)
    sheet, setup, policy = get_sheet_context(db, context.tenant.id, sheet_id)
    if not is_setup_admin(actor, context.membership.role, db=db, membership=context.membership) and setup.employee_user_id != actor.user.id:
        raise HTTPException(status_code=403, detail="Withdrawal access required")
    assert_etag(sheet, if_match)
    source = db.get(TimesheetVersion, sheet.current_version_id)
    if (
        not policy.allow_withdrawal
        or source is None
        or source.state not in {"SUBMITTED", "IN_REVIEW"}
    ):
        raise HTTPException(status_code=409, detail="Timesheet cannot be withdrawn")
    source.state = "WITHDRAWN"
    sheet.status = "WITHDRAWN"
    db.flush()
    clone = clone_draft(db, sheet, source, actor.user.id)
    add_audit(
        db,
        context.tenant.id,
        actor.user.id,
        "timesheet.withdraw",
        "timesheet_version",
        source.id,
        f"replacement draft {clone.version_number}",
    )
    db.commit()
    set_tenant_context(db, str(context.tenant.id))
    db.refresh(sheet)
    return detail(db, sheet)


@router.get("/timesheets/{sheet_id}/versions", response_model=list[VersionRead])
def list_versions(
    tenant_slug: str,
    sheet_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[TimesheetVersion]:
    context = resolve_tenant(tenant_slug, actor, db)
    _, setup, _ = get_sheet_context(db, context.tenant.id, sheet_id)
    if not setup_accessible(setup, actor, context.membership.role, db=db, membership=context.membership):
        raise HTTPException(status_code=404, detail="Timesheet not found")
    return list(
        db.scalars(
            select(TimesheetVersion)
            .where(
                TimesheetVersion.timesheet_id == sheet_id,
                TimesheetVersion.tenant_id == context.tenant.id,
            )
            .order_by(TimesheetVersion.version_number.desc())
        ).all()
    )


@router.get("/timesheets/{sheet_id}/reviews", response_model=list[ReviewRead])
def list_reviews(
    tenant_slug: str,
    sheet_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[TimesheetReview]:
    context = resolve_tenant(tenant_slug, actor, db)
    _, setup, _ = get_sheet_context(db, context.tenant.id, sheet_id)
    if not setup_accessible(setup, actor, context.membership.role, db=db, membership=context.membership):
        raise HTTPException(status_code=404, detail="Timesheet not found")
    return list(
        db.scalars(
            select(TimesheetReview)
            .join(TimesheetVersion, TimesheetReview.version_id == TimesheetVersion.id)
            .where(
                TimesheetVersion.timesheet_id == sheet_id,
                TimesheetReview.tenant_id == context.tenant.id,
            )
            .order_by(TimesheetReview.decided_at)
        ).all()
    )


@router.post(
    "/timesheets/{sheet_id}/supporting-documents",
    status_code=status.HTTP_201_CREATED,
)
def upload_supporting_document(
    tenant_slug: str,
    sheet_id: uuid.UUID,
    file: UploadFile = File(),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, object]:
    context = resolve_tenant(tenant_slug, actor, db)
    sheet, setup, _ = get_sheet_context(db, context.tenant.id, sheet_id)
    if not is_setup_admin(actor, context.membership.role, db=db, membership=context.membership) and setup.employee_user_id != actor.user.id:
        raise HTTPException(status_code=403, detail="Supporting document upload required")
    version = db.get(TimesheetVersion, sheet.current_version_id)
    if version is None or version.state != "DRAFT":
        raise HTTPException(status_code=409, detail="Documents can only be added to a draft")
    # MTWO-80: timesheet pop-out attachments are PDF-only (MIME + extension).
    original_name = file.filename or "supporting-document.pdf"
    if not original_name.lower().endswith(".pdf"):
        raise HTTPException(
            status_code=415,
            detail="Only PDF files are accepted for timesheet attachments",
        )
    document_id = uuid.uuid4()
    stored = validate_and_store(
        file.file,
        original_name,
        context.tenant.id,
        document_id,
        settings,
        allowed_mime=PDF_ONLY_MIME,
        reject_detail="Only PDF files are accepted for timesheet attachments",
    )
    document = Document(
        id=document_id,
        tenant_id=context.tenant.id,
        document_type="TIMESHEET_SUPPORT",
        object_key=stored.object_key,
        original_filename=(file.filename or "supporting-document")[:255],
        safe_filename=stored.safe_filename,
        detected_mime=stored.detected_mime,
        byte_size=stored.byte_size,
        checksum_sha256=stored.checksum_sha256,
        uploaded_by=actor.user.id,
        metadata_json={},
        title=f"Timesheet support {sheet.period_start}–{sheet.period_end}",
        updated_at=datetime.now(UTC),
    )
    doc_version = DocumentVersion(
        tenant_id=context.tenant.id,
        document_id=document.id,
        version_number=1,
        object_key=stored.object_key,
        original_filename=document.original_filename,
        safe_filename=stored.safe_filename,
        detected_mime=stored.detected_mime,
        byte_size=stored.byte_size,
        checksum_sha256=stored.checksum_sha256,
        uploaded_by=actor.user.id,
    )
    try:
        db.add(document)
        db.flush()
        db.add(doc_version)
        db.flush()
        document.current_version_id = doc_version.id
        db.add(
            TimesheetVersionDocument(
                document_id=document.id,
                tenant_id=context.tenant.id,
                timesheet_version_id=version.id,
            )
        )
        add_audit(
            db,
            context.tenant.id,
            actor.user.id,
            "timesheet.document.upload",
            "document",
            document.id,
            stored.checksum_sha256,
        )
        db.commit()
    except Exception:
        db.rollback()
        discard_stored(stored, settings)
        raise
    return {
        "id": document.id,
        "filename": document.original_filename,
        "detected_mime": document.detected_mime,
        "byte_size": document.byte_size,
        "checksum_sha256": document.checksum_sha256,
    }


@router.post("/timesheets/{sheet_id}/supporting-documents/{document_id}/replace")
def replace_supporting_document(
    tenant_slug: str,
    sheet_id: uuid.UUID,
    document_id: uuid.UUID,
    file: UploadFile = File(),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, object]:
    context = resolve_tenant(tenant_slug, actor, db)
    sheet, setup, _ = get_sheet_context(db, context.tenant.id, sheet_id)
    if not is_setup_admin(actor, context.membership.role, db=db, membership=context.membership) and setup.employee_user_id != actor.user.id:
        raise HTTPException(status_code=403, detail="Supporting document upload required")
    version = db.get(TimesheetVersion, sheet.current_version_id)
    if version is None or version.state != "DRAFT":
        raise HTTPException(status_code=409, detail="Documents can only be replaced on a draft")
    link = db.scalar(
        select(TimesheetVersionDocument).where(
            TimesheetVersionDocument.document_id == document_id,
            TimesheetVersionDocument.timesheet_version_id == version.id,
            TimesheetVersionDocument.tenant_id == context.tenant.id,
        )
    )
    document = db.get(Document, document_id)
    if link is None or document is None or document.tenant_id != context.tenant.id:
        raise HTTPException(status_code=404, detail="Document not found")
    original_name = file.filename or "supporting-document.pdf"
    if not original_name.lower().endswith(".pdf"):
        raise HTTPException(
            status_code=415,
            detail="Only PDF files are accepted for timesheet attachments",
        )
    previous = db.scalar(
        select(DocumentVersion)
        .where(
            DocumentVersion.document_id == document.id,
            DocumentVersion.tenant_id == context.tenant.id,
        )
        .order_by(DocumentVersion.version_number.desc())
    )
    next_number = (previous.version_number if previous else 0) + 1
    version_id = uuid.uuid4()
    stored = validate_and_store(
        file.file,
        original_name,
        context.tenant.id,
        version_id,
        settings,
        allowed_mime=PDF_ONLY_MIME,
        reject_detail="Only PDF files are accepted for timesheet attachments",
    )
    doc_version = DocumentVersion(
        id=version_id,
        tenant_id=context.tenant.id,
        document_id=document.id,
        version_number=next_number,
        object_key=stored.object_key,
        original_filename=original_name[:255],
        safe_filename=stored.safe_filename,
        detected_mime=stored.detected_mime,
        byte_size=stored.byte_size,
        checksum_sha256=stored.checksum_sha256,
        uploaded_by=actor.user.id,
        replaced_version_id=previous.id if previous else None,
    )
    try:
        db.add(doc_version)
        db.flush()
        document.object_key = stored.object_key
        document.original_filename = original_name[:255]
        document.safe_filename = stored.safe_filename
        document.detected_mime = stored.detected_mime
        document.byte_size = stored.byte_size
        document.checksum_sha256 = stored.checksum_sha256
        document.current_version_id = doc_version.id
        document.updated_at = datetime.now(UTC)
        add_audit(
            db,
            context.tenant.id,
            actor.user.id,
            "timesheet.document.replace",
            "document",
            document.id,
            stored.checksum_sha256,
        )
        db.commit()
    except Exception:
        db.rollback()
        discard_stored(stored, settings)
        raise
    return {
        "id": document.id,
        "filename": document.original_filename,
        "detected_mime": document.detected_mime,
        "byte_size": document.byte_size,
        "checksum_sha256": document.checksum_sha256,
        "version_number": next_number,
    }


@router.get("/timesheets/{sheet_id}/supporting-documents")
def list_supporting_documents(
    tenant_slug: str,
    sheet_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[dict[str, object]]:
    context = resolve_tenant(tenant_slug, actor, db)
    _, setup, _ = get_sheet_context(db, context.tenant.id, sheet_id)
    if not setup_accessible(setup, actor, context.membership.role, db=db, membership=context.membership):
        raise HTTPException(status_code=404, detail="Timesheet not found")
    rows = db.execute(
        select(Document, TimesheetVersion.version_number)
        .join(TimesheetVersionDocument, Document.id == TimesheetVersionDocument.document_id)
        .join(
            TimesheetVersion, TimesheetVersionDocument.timesheet_version_id == TimesheetVersion.id
        )
        .where(
            TimesheetVersion.timesheet_id == sheet_id,
            Document.tenant_id == context.tenant.id,
        )
    ).all()
    return [
        {
            "id": document.id,
            "filename": document.original_filename,
            "detected_mime": document.detected_mime,
            "byte_size": document.byte_size,
            "checksum_sha256": document.checksum_sha256,
            "timesheet_version": number,
        }
        for document, number in rows
    ]


@router.get("/timesheets/{sheet_id}/supporting-documents/{document_id}/download")
def download_supporting_document(
    tenant_slug: str,
    sheet_id: uuid.UUID,
    document_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    context = resolve_tenant(tenant_slug, actor, db)
    _, setup, _ = get_sheet_context(db, context.tenant.id, sheet_id)
    if not setup_accessible(setup, actor, context.membership.role, db=db, membership=context.membership):
        raise HTTPException(status_code=404, detail="Timesheet not found")
    document = db.scalar(
        select(Document)
        .join(TimesheetVersionDocument, Document.id == TimesheetVersionDocument.document_id)
        .join(
            TimesheetVersion, TimesheetVersionDocument.timesheet_version_id == TimesheetVersion.id
        )
        .where(
            Document.id == document_id,
            Document.tenant_id == context.tenant.id,
            TimesheetVersion.timesheet_id == sheet_id,
        )
    )
    if document is None:
        raise HTTPException(status_code=404, detail="Document not found")
    path = resolve_document_path(document.object_key, settings)
    if not path.exists():
        raise HTTPException(status_code=404, detail="Document object not found")
    add_audit(
        db,
        context.tenant.id,
        actor.user.id,
        "timesheet.document.download",
        "document",
        document.id,
    )
    db.commit()
    return FileResponse(path, media_type=document.detected_mime, filename=document.safe_filename)


@router.get("/timesheet-dashboard", response_model=Dashboard)
def dashboard(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> Dashboard:
    context = resolve_tenant(tenant_slug, actor, db)
    setups = list_setups(tenant_slug, actor, db)
    setup_ids = [item.id for item in setups]
    sheets = (
        list(
            db.scalars(
                select(Timesheet)
                .where(
                    Timesheet.tenant_id == context.tenant.id,
                    Timesheet.setup_id.in_(setup_ids),
                )
                .order_by(Timesheet.period_start.desc())
            ).all()
        )
        if setup_ids
        else []
    )
    pending = [
        sheet
        for sheet in sheets
        if sheet.status
        in {"PENDING_SUBMISSION", "DRAFT", "REJECTED", "REVISION_REQUESTED", "WITHDRAWN"}
        and any(
            setup.employee_user_id == actor.user.id
            for setup in setups
            if setup.id == sheet.setup_id
        )
    ]
    review_queue = [
        sheet
        for sheet in sheets
        if sheet.status in {"SUBMITTED", "IN_REVIEW"}
        and (
            is_setup_admin(actor, context.membership.role, db=db, membership=context.membership)
            or any(
                actor.user.id in {setup.client_reviewer_user_id, setup.employer_reviewer_user_id}
                for setup in setups
                if setup.id == sheet.setup_id
            )
        )
    ]
    return Dashboard(
        active_setups=[SetupRead.model_validate(item) for item in setups if item.active],
        pending_timesheets=[enrich_timesheet_read(db, item) for item in pending],
        review_queue=[enrich_timesheet_read(db, item) for item in review_queue],
    )


@router.post("/timesheet-reminders/run", response_model=list[NotificationRead])
def run_reminders(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> list[TimesheetNotification]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(context.membership.role, {"COMPANY_ADMIN"}, "Reminder scheduler access required", db=db, membership=context.membership)
    today = date.today()
    rows = db.execute(
        select(Timesheet, TimesheetSetup, TimesheetPolicy)
        .join(TimesheetSetup, Timesheet.setup_id == TimesheetSetup.id)
        .join(TimesheetPolicy, TimesheetSetup.policy_id == TimesheetPolicy.id)
        .where(
            Timesheet.tenant_id == context.tenant.id,
            Timesheet.status == "DRAFT",
        )
    ).all()
    created: list[TimesheetNotification] = []
    for sheet, setup, policy in rows:
        due = sheet.period_end + timedelta(days=policy.submission_deadline_days)
        days_until = (due - today).days
        if days_until not in policy.reminder_days and days_until >= 0:
            continue
        key = f"timesheet-reminder:{sheet.id}:{today.isoformat()}"
        send_notification(
            db,
            settings,
            sheet,
            setup.employee_user_id,
            "OVERDUE" if days_until < 0 else "DUE",
            key,
            "Timesheet reminder",
            f"Timesheet {sheet.id} is {'overdue' if days_until < 0 else 'due soon'}.",
        )
        notification = db.scalar(
            select(TimesheetNotification).where(TimesheetNotification.deduplication_key == key)
        )
        if notification:
            created.append(notification)
    return created


@router.get("/timesheet-notifications", response_model=list[NotificationRead])
def list_notifications(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[TimesheetNotification]:
    context = resolve_tenant(tenant_slug, actor, db)
    return list(
        db.scalars(
            select(TimesheetNotification)
            .where(
                TimesheetNotification.tenant_id == context.tenant.id,
                TimesheetNotification.recipient_user_id == actor.user.id,
            )
            .order_by(TimesheetNotification.created_at.desc())
        ).all()
    )
