import uuid
from datetime import date, datetime, time

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Integer,
    String,
    Text,
    Time,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.models import utcnow


class TimesheetPolicy(Base):
    __tablename__ = "timesheet_policies"
    __table_args__ = (
        UniqueConstraint("tenant_id", "name", name="uq_timesheet_policies_tenant_name"),
        UniqueConstraint("id", "tenant_id", name="uq_timesheet_policies_id_tenant"),
        CheckConstraint("cadence IN ('WEEKLY', 'BIWEEKLY', 'MONTHLY')", name="ck_policy_cadence"),
        CheckConstraint("week_start BETWEEN 0 AND 6", name="ck_policy_week_start"),
        CheckConstraint(
            "approval_route IN ('CLIENT_ONLY', 'EMPLOYER_ONLY', "
            "'CLIENT_THEN_EMPLOYER', 'EMPLOYER_THEN_CLIENT')",
            name="ck_policy_approval_route",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    cadence: Mapped[str] = mapped_column(String(20))
    timezone: Mapped[str] = mapped_column(String(64))
    week_start: Mapped[int] = mapped_column(Integer, default=0)
    increment_minutes: Mapped[int] = mapped_column(Integer, default=15)
    standard_weekly_minutes: Mapped[int] = mapped_column(Integer, default=2400)
    standard_work_days: Mapped[int] = mapped_column(Integer, default=5)
    standard_daily_minutes: Mapped[int] = mapped_column(Integer, default=480)
    maximum_daily_minutes: Mapped[int] = mapped_column(Integer, default=960)
    maximum_weekly_minutes: Mapped[int] = mapped_column(Integer, default=4800)
    notes_required: Mapped[bool] = mapped_column(Boolean, default=False)
    project_code_required: Mapped[bool] = mapped_column(Boolean, default=False)
    submission_deadline_days: Mapped[int] = mapped_column(Integer, default=2)
    grace_period_days: Mapped[int] = mapped_column(Integer, default=1)
    reminder_days: Mapped[list[int]] = mapped_column(JSON, default=lambda: [2, 1, 0])
    late_behavior: Mapped[str] = mapped_column(String(20), default="ALLOW_WITH_WARNING")
    approval_route: Mapped[str] = mapped_column(String(40), default="CLIENT_THEN_EMPLOYER")
    allow_withdrawal: Mapped[bool] = mapped_column(Boolean, default=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class TimesheetSetup(Base):
    __tablename__ = "timesheet_setups"
    __table_args__ = (
        ForeignKeyConstraint(
            ["worker_project_assignment_id", "tenant_id"],
            ["worker_project_assignments.id", "worker_project_assignments.tenant_id"],
            name="fk_timesheet_setup_assignment_tenant",
        ),
        ForeignKeyConstraint(
            ["worker_id", "tenant_id"],
            ["workers.id", "workers.tenant_id"],
            name="fk_timesheet_setup_worker_tenant",
        ),
        ForeignKeyConstraint(
            ["project_id", "tenant_id", "client_id", "implementation_id", "vendor_id"],
            [
                "projects.id",
                "projects.tenant_id",
                "projects.client_id",
                "projects.implementation_id",
                "projects.vendor_id",
            ],
            name="fk_timesheet_setup_project_chain",
        ),
        ForeignKeyConstraint(
            ["policy_id", "tenant_id"],
            ["timesheet_policies.id", "timesheet_policies.tenant_id"],
            name="fk_timesheet_setup_policy_tenant",
        ),
        UniqueConstraint(
            "tenant_id",
            "worker_project_assignment_id",
            name="uq_timesheet_setup_assignment",
        ),
        UniqueConstraint("id", "tenant_id", name="uq_timesheet_setups_id_tenant"),
        CheckConstraint(
            "effective_end IS NULL OR effective_end >= effective_start",
            name="ck_timesheet_setup_dates",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    worker_project_assignment_id: Mapped[uuid.UUID] = mapped_column(index=True)
    worker_id: Mapped[uuid.UUID] = mapped_column(index=True)
    project_id: Mapped[uuid.UUID] = mapped_column(index=True)
    client_id: Mapped[uuid.UUID] = mapped_column(index=True)
    implementation_id: Mapped[uuid.UUID] = mapped_column(index=True)
    vendor_id: Mapped[uuid.UUID] = mapped_column(index=True)
    policy_id: Mapped[uuid.UUID] = mapped_column(index=True)
    effective_start: Mapped[date] = mapped_column(Date)
    effective_end: Mapped[date | None] = mapped_column(Date)
    employee_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"), index=True)
    client_reviewer_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id"), index=True
    )
    employer_reviewer_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id"), index=True
    )
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Timesheet(Base):
    __tablename__ = "timesheets"
    __table_args__ = (
        ForeignKeyConstraint(
            ["setup_id", "tenant_id"],
            ["timesheet_setups.id", "timesheet_setups.tenant_id"],
            name="fk_timesheets_setup_tenant",
        ),
        ForeignKeyConstraint(
            ["worker_id", "tenant_id"],
            ["workers.id", "workers.tenant_id"],
            name="fk_timesheets_worker_tenant",
        ),
        ForeignKeyConstraint(
            ["current_version_id", "tenant_id"],
            ["timesheet_versions.id", "timesheet_versions.tenant_id"],
            name="fk_timesheets_current_version_tenant",
        ),
        UniqueConstraint(
            "tenant_id",
            "setup_id",
            "period_start",
            "period_end",
            name="uq_timesheet_setup_period",
        ),
        UniqueConstraint("id", "tenant_id", name="uq_timesheets_id_tenant"),
        CheckConstraint("period_end >= period_start", name="ck_timesheet_period_dates"),
        CheckConstraint(
            "status IN ('PENDING_SUBMISSION', 'DRAFT', 'SUBMITTED', 'IN_REVIEW', 'APPROVED', "
            "'REJECTED', 'REVISION_REQUESTED', 'WITHDRAWN', 'LOCKED', 'INVOICED')",
            name="ck_timesheet_status",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    setup_id: Mapped[uuid.UUID] = mapped_column(index=True)
    worker_id: Mapped[uuid.UUID] = mapped_column(index=True)
    period_start: Mapped[date] = mapped_column(Date)
    period_end: Mapped[date] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(20), default="PENDING_SUBMISSION")
    current_version_id: Mapped[uuid.UUID | None] = mapped_column(index=True)
    etag: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class TimesheetVersion(Base):
    __tablename__ = "timesheet_versions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["timesheet_id", "tenant_id"],
            ["timesheets.id", "timesheets.tenant_id"],
            name="fk_timesheet_versions_timesheet_tenant",
        ),
        UniqueConstraint(
            "tenant_id",
            "timesheet_id",
            "version_number",
            name="uq_timesheet_version_number",
        ),
        UniqueConstraint("id", "tenant_id", name="uq_timesheet_versions_id_tenant"),
        CheckConstraint(
            "state IN ('DRAFT', 'SUBMITTED', 'IN_REVIEW', 'APPROVED', 'REJECTED', "
            "'REVISION_REQUESTED', 'WITHDRAWN')",
            name="ck_timesheet_version_state",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    timesheet_id: Mapped[uuid.UUID] = mapped_column(index=True)
    version_number: Mapped[int] = mapped_column(Integer)
    state: Mapped[str] = mapped_column(String(20), default="DRAFT")
    regular_minutes: Mapped[int] = mapped_column(Integer, default=0)
    overtime_minutes: Mapped[int] = mapped_column(Integer, default=0)
    other_minutes: Mapped[int] = mapped_column(Integer, default=0)
    total_minutes: Mapped[int] = mapped_column(Integer, default=0)
    policy_snapshot: Mapped[dict[str, object]] = mapped_column(JSON, default=dict)
    assignment_snapshot: Mapped[dict[str, object]] = mapped_column(JSON, default=dict)
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    submitted_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class TimesheetEntry(Base):
    __tablename__ = "timesheet_entries"
    __table_args__ = (
        ForeignKeyConstraint(
            ["version_id", "tenant_id"],
            ["timesheet_versions.id", "timesheet_versions.tenant_id"],
            name="fk_timesheet_entries_version_tenant",
        ),
        UniqueConstraint("tenant_id", "version_id", "work_date", name="uq_timesheet_entry_date"),
        UniqueConstraint("id", "tenant_id", name="uq_timesheet_entries_id_tenant"),
        CheckConstraint(
            "regular_minutes >= 0 AND overtime_minutes >= 0 AND other_minutes >= 0",
            name="ck_timesheet_entry_nonnegative",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    version_id: Mapped[uuid.UUID] = mapped_column(index=True)
    work_date: Mapped[date] = mapped_column(Date)
    regular_minutes: Mapped[int] = mapped_column(Integer, default=0)
    overtime_minutes: Mapped[int] = mapped_column(Integer, default=0)
    other_minutes: Mapped[int] = mapped_column(Integer, default=0)
    check_in: Mapped[time | None] = mapped_column(Time)
    check_out: Mapped[time | None] = mapped_column(Time)
    break_minutes: Mapped[int] = mapped_column(Integer, default=0)
    description: Mapped[str | None] = mapped_column(Text)
    project_code: Mapped[str | None] = mapped_column(String(100))
    task_name: Mapped[str | None] = mapped_column(String(160))


class TimesheetReview(Base):
    __tablename__ = "timesheet_reviews"
    __table_args__ = (
        ForeignKeyConstraint(
            ["version_id", "tenant_id"],
            ["timesheet_versions.id", "timesheet_versions.tenant_id"],
            name="fk_timesheet_reviews_version_tenant",
        ),
        UniqueConstraint("tenant_id", "version_id", "step", name="uq_timesheet_review_step"),
        CheckConstraint("step IN ('CLIENT', 'EMPLOYER', 'ADMIN')", name="ck_timesheet_review_step"),
        CheckConstraint(
            "decision IN ('APPROVED', 'REJECTED', 'REVISION_REQUESTED')",
            name="ck_timesheet_review_decision",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    version_id: Mapped[uuid.UUID] = mapped_column(index=True)
    reviewer_user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    step: Mapped[str] = mapped_column(String(20))
    decision: Mapped[str] = mapped_column(String(20))
    comment: Mapped[str | None] = mapped_column(Text)
    decided_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class TimesheetVersionDocument(Base):
    __tablename__ = "timesheet_version_documents"
    __table_args__ = (
        ForeignKeyConstraint(
            ["document_id", "tenant_id"],
            ["documents.id", "documents.tenant_id"],
            name="fk_timesheet_documents_document_tenant",
        ),
        ForeignKeyConstraint(
            ["timesheet_version_id", "tenant_id"],
            ["timesheet_versions.id", "timesheet_versions.tenant_id"],
            name="fk_timesheet_documents_version_tenant",
        ),
        UniqueConstraint("document_id", name="uq_timesheet_documents_document"),
    )

    document_id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    timesheet_version_id: Mapped[uuid.UUID] = mapped_column(index=True)
    is_primary: Mapped[bool] = mapped_column(Boolean, default=True)


class TimesheetNotification(Base):
    __tablename__ = "timesheet_notifications"
    __table_args__ = (
        ForeignKeyConstraint(
            ["timesheet_id", "tenant_id"],
            ["timesheets.id", "timesheets.tenant_id"],
            name="fk_timesheet_notifications_timesheet_tenant",
        ),
        UniqueConstraint("deduplication_key", name="uq_timesheet_notification_dedup"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    timesheet_id: Mapped[uuid.UUID] = mapped_column(index=True)
    recipient_user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    event_type: Mapped[str] = mapped_column(String(80))
    status: Mapped[str] = mapped_column(String(20), default="PENDING")
    preview_path: Mapped[str | None] = mapped_column(String(500))
    deduplication_key: Mapped[str] = mapped_column(String(200))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
