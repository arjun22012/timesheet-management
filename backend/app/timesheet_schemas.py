import uuid
from datetime import date, datetime, time

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

from app.schemas import clean_text


class TimesheetBase(BaseModel):
    @field_validator("*", mode="before")
    @classmethod
    def normalize_strings(cls, value: object) -> object:
        if isinstance(value, str):
            normalized = clean_text(value)
            return normalized or None
        return value


class PolicyCreate(TimesheetBase):
    name: str = Field(min_length=2, max_length=120)
    cadence: str = Field(pattern=r"^(WEEKLY|BIWEEKLY|MONTHLY)$")
    timezone: str = Field(min_length=3, max_length=64)
    week_start: int = Field(default=0, ge=0, le=6)
    increment_minutes: int = Field(default=15)
    standard_weekly_minutes: int = Field(default=2400, gt=0, le=10080)
    standard_work_days: int = Field(default=5, ge=1, le=7)
    standard_daily_minutes: int = Field(default=480, gt=0, le=1440)
    maximum_daily_minutes: int = Field(default=960, gt=0, le=1440)
    maximum_weekly_minutes: int = Field(default=4800, gt=0, le=10080)
    notes_required: bool = False
    project_code_required: bool = False
    submission_deadline_days: int = Field(default=2, ge=0, le=31)
    grace_period_days: int = Field(default=1, ge=0, le=31)
    reminder_days: list[int] = Field(default=[2, 1, 0], max_length=10)
    late_behavior: str = Field(
        default="ALLOW_WITH_WARNING", pattern=r"^(ALLOW_WITH_WARNING|BLOCK)$"
    )
    approval_route: str = Field(
        default="EMPLOYER_ONLY",
        pattern=r"^(CLIENT_ONLY|EMPLOYER_ONLY|CLIENT_THEN_EMPLOYER|EMPLOYER_THEN_CLIENT)$",
    )
    allow_withdrawal: bool = True

    @field_validator("increment_minutes")
    @classmethod
    def validate_increment(cls, value: int) -> int:
        if value not in {5, 6, 10, 15, 20, 30, 60}:
            raise ValueError("unsupported duration increment")
        return value

    @model_validator(mode="after")
    def validate_limits(self) -> "PolicyCreate":
        if self.maximum_daily_minutes < self.standard_daily_minutes:
            raise ValueError("daily maximum cannot be below the standard day")
        if self.maximum_weekly_minutes < self.standard_weekly_minutes:
            raise ValueError("weekly maximum cannot be below the standard week")
        if any(day < 0 or day > 31 for day in self.reminder_days):
            raise ValueError("reminder days must be between 0 and 31")
        return self


class PolicyRead(PolicyCreate):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    active: bool


class SetupCreate(TimesheetBase):
    worker_project_assignment_id: uuid.UUID
    policy_id: uuid.UUID
    effective_start: date
    effective_end: date | None = None
    client_reviewer_email: EmailStr | None = None
    employer_reviewer_email: EmailStr | None = None

    @model_validator(mode="after")
    def validate_dates(self) -> "SetupCreate":
        if self.effective_end and self.effective_end < self.effective_start:
            raise ValueError("effective end cannot precede effective start")
        return self


class SetupRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    worker_project_assignment_id: uuid.UUID
    worker_id: uuid.UUID
    project_id: uuid.UUID
    client_id: uuid.UUID
    implementation_id: uuid.UUID
    vendor_id: uuid.UUID
    policy_id: uuid.UUID
    effective_start: date
    effective_end: date | None
    employee_user_id: uuid.UUID | None
    client_reviewer_user_id: uuid.UUID | None
    employer_reviewer_user_id: uuid.UUID | None
    active: bool


class PortalInviteRequest(TimesheetBase):
    display_name: str = Field(min_length=2, max_length=160)


class PortalInviteResult(BaseModel):
    status: str
    email: EmailStr
    invitation_preview: str | None = None
    invite_url: str | None = None
    email_sent: bool = True
    email_error: str | None = None
    link_by_email_only: bool = False


class PeriodRequest(BaseModel):
    setup_id: uuid.UUID
    anchor_date: date


class GenerateTimesheetsRequest(BaseModel):
    mode: str = Field(pattern=r"^(WEEKLY|BIWEEKLY|MONTH|CUSTOM)$")
    year: int | None = Field(default=None, ge=2000, le=2100)
    month: int | None = Field(default=None, ge=1, le=12)
    start_date: date | None = None
    end_date: date | None = None
    week_start: int = Field(default=0, ge=0, le=6)
    worker_ids: list[uuid.UUID] | None = None
    all_employees: bool = True

    @model_validator(mode="after")
    def validate_range(self) -> "GenerateTimesheetsRequest":
        if self.mode == "MONTH":
            # Monthly = 4 weekly sheets from start_date (not a calendar-month sheet).
            # Prefer start_date; year+month remains for legacy clients (maps to the 1st).
            if self.start_date is None and (self.year is None or self.month is None):
                raise ValueError(
                    "start_date (or year and month) is required for monthly generation"
                )
        else:
            if self.start_date is None or self.end_date is None:
                raise ValueError("start_date and end_date are required for this period type")
            if self.end_date < self.start_date:
                raise ValueError("end_date cannot precede start_date")
            span_days = (self.end_date - self.start_date).days
            if self.mode == "CUSTOM" and span_days > 62:
                raise ValueError("custom range cannot exceed 62 days")
            if self.mode in {"WEEKLY", "BIWEEKLY"} and span_days > 366:
                raise ValueError("weekly and biweekly ranges cannot exceed 366 days")
        if not self.all_employees and not self.worker_ids:
            raise ValueError("select at least one employee or choose all employees")
        return self


class GenerateSkipReason(BaseModel):
    """Explain why a selected worker did not receive a timesheet (BUG-GEN-EMPTY)."""

    code: str
    message: str
    worker_id: uuid.UUID | None = None
    employee_number: str | None = None
    employee_name: str | None = None
    setup_id: uuid.UUID | None = None
    setup_effective_start: date | None = None
    setup_effective_end: date | None = None
    assignment_id: uuid.UUID | None = None
    assignment_start: date | None = None
    assignment_end: date | None = None
    project_name: str | None = None


class GenerateTimesheetsResult(BaseModel):
    period_start: date
    period_end: date
    created_count: int
    existing_count: int
    eligible_employees: int
    timesheet_ids: list[uuid.UUID]
    skip_reasons: list[GenerateSkipReason] = Field(default_factory=list)


class EntryInput(TimesheetBase):
    work_date: date
    regular_minutes: int = Field(default=0, ge=0, le=1440)
    overtime_minutes: int = Field(default=0, ge=0, le=1440)
    other_minutes: int = Field(default=0, ge=0, le=1440)
    check_in: time | None = None
    check_out: time | None = None
    break_minutes: int = Field(default=0, ge=0, le=720)
    description: str | None = Field(default=None, max_length=2000)
    project_code: str | None = Field(default=None, max_length=100)
    task_name: str | None = Field(default=None, max_length=160)

    @model_validator(mode="after")
    def validate_clock(self) -> "EntryInput":
        if (self.check_in is None) ^ (self.check_out is None):
            raise ValueError("check_in and check_out must be provided together")
        if self.check_in and self.check_out and self.check_out <= self.check_in:
            raise ValueError("check_out must be after check_in")
        return self


class EntriesSave(BaseModel):
    entries: list[EntryInput] = Field(min_length=1, max_length=62)


class EntryRead(EntryInput):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID


class VersionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    timesheet_id: uuid.UUID
    version_number: int
    state: str
    regular_minutes: int
    overtime_minutes: int
    other_minutes: int
    total_minutes: int
    policy_snapshot: dict[str, object]
    assignment_snapshot: dict[str, object]
    created_at: datetime
    submitted_at: datetime | None


class TimesheetRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    setup_id: uuid.UUID
    worker_id: uuid.UUID
    period_start: date
    period_end: date
    status: str
    current_version_id: uuid.UUID | None
    etag: int
    updated_at: datetime
    employee_name: str | None = None
    employee_number: str | None = None
    department: str | None = None
    total_minutes: int | None = None
    client_name: str | None = None
    project_name: str | None = None


class FillProjectOption(BaseModel):
    id: uuid.UUID
    code: str
    name: str
    status: str


class TimesheetDetail(TimesheetRead):
    version: VersionRead
    entries: list[EntryRead]
    fill_projects: list[FillProjectOption] = Field(default_factory=list)
    default_project_code: str | None = None


class ReviewCommand(TimesheetBase):
    decision: str = Field(pattern=r"^(APPROVE|REJECT|REQUEST_REVISION)$")
    comment: str | None = Field(default=None, max_length=2000)

    @model_validator(mode="after")
    def require_rejection_comment(self) -> "ReviewCommand":
        if self.decision in {"REJECT", "REQUEST_REVISION"} and (
            not self.comment or len(self.comment) < 3
        ):
            raise ValueError("a reason is required")
        return self


class AdminDecisionCommand(TimesheetBase):
    decision: str = Field(pattern=r"^(APPROVE|REJECT|REQUEST_REVISION)$")
    comment: str | None = Field(default=None, max_length=2000)

    @model_validator(mode="after")
    def require_comment(self) -> "AdminDecisionCommand":
        if self.decision in {"REJECT", "REQUEST_REVISION"} and (
            not self.comment or len(self.comment) < 3
        ):
            raise ValueError("a reason is required")
        return self


class ReviewRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    version_id: uuid.UUID
    reviewer_user_id: uuid.UUID
    step: str
    decision: str
    comment: str | None
    decided_at: datetime


class Dashboard(BaseModel):
    active_setups: list[SetupRead]
    pending_timesheets: list[TimesheetRead]
    review_queue: list[TimesheetRead]


class NotificationRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    timesheet_id: uuid.UUID
    event_type: str
    status: str
    preview_path: str | None
    created_at: datetime
