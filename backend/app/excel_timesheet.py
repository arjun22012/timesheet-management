"""Stamp period dates into the GFT Excel template and scan a filled sheet."""

from __future__ import annotations

from datetime import date, datetime, timedelta
from io import BytesIO
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from openpyxl import Workbook, load_workbook
from openpyxl.worksheet.worksheet import Worksheet
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Membership
from app.timesheet_api import period_bounds
from app.timesheet_models import TimesheetPolicy, TimesheetSetup

WORKFORCE_TYPES = frozenset({"CLIENT", "INHOUSE", "STUDENT"})
EXCEL_WORKFORCE_TYPES = frozenset({"INHOUSE", "STUDENT"})
USA_DATE = "%m/%d/%Y"
DEFAULT_TZ = "America/New_York"


def normalize_workforce_type(value: object) -> str:
    raw = str(value or "CLIENT").strip().upper().replace(" ", "").replace("-", "")
    if raw in {"INHOUSE", "IN_HOUSE"}:
        return "INHOUSE"
    if raw in WORKFORCE_TYPES:
        return raw
    raise HTTPException(status_code=422, detail="Type must be Inhouse, Student, or Client")


def uses_excel_timesheet(membership: Membership) -> bool:
    return (membership.workforce_type or "CLIENT").upper() in EXCEL_WORKFORCE_TYPES


def format_usa(value: date) -> str:
    return value.strftime(USA_DATE)


def _today(timezone_name: str) -> date:
    try:
        zone = ZoneInfo(timezone_name or DEFAULT_TZ)
    except Exception:  # noqa: BLE001
        zone = ZoneInfo(DEFAULT_TZ)
    return datetime.now(zone).date()


def current_week_bounds(today: date, week_start: int = 0) -> tuple[date, date]:
    start = today - timedelta(days=(today.weekday() - week_start) % 7)
    return start, start + timedelta(days=6)


def period_for_membership(
    db: Session,
    membership: Membership,
) -> tuple[date, date, str]:
    """Return the download period. Policy period applies when an active setup exists."""
    setup = db.scalar(
        select(TimesheetSetup)
        .where(
            TimesheetSetup.tenant_id == membership.tenant_id,
            TimesheetSetup.employee_user_id == membership.user_id,
            TimesheetSetup.active.is_(True),
        )
        .order_by(TimesheetSetup.effective_start.desc())
    )
    if setup is not None:
        policy = db.scalar(
            select(TimesheetPolicy).where(
                TimesheetPolicy.id == setup.policy_id,
                TimesheetPolicy.tenant_id == membership.tenant_id,
            )
        )
        if policy is not None:
            today = _today(policy.timezone)
            if setup.effective_start <= today and (
                setup.effective_end is None or today <= setup.effective_end
            ):
                start, end = period_bounds(policy, today, setup.effective_start)
                return start, end, "policy"
    today = _today(DEFAULT_TZ)
    start, end = current_week_bounds(today, 0)
    return start, end, "week"


def period_dates(start: date, end: date) -> list[date]:
    days: list[date] = []
    cursor = start
    while cursor <= end:
        days.append(cursor)
        cursor += timedelta(days=1)
    return days


def _header_map(sheet: Worksheet) -> tuple[int, dict[str, int]]:
    for row in sheet.iter_rows(min_row=1, max_row=min(sheet.max_row or 1, 20), max_col=12):
        labels: dict[str, int] = {}
        for cell in row:
            text = str(cell.value or "").strip().lower()
            if text:
                labels[text] = cell.column
        if "date" in labels:
            return row[0].row, labels
    return 0, {}


def stamp_template_dates(template_bytes: bytes, start: date, end: date) -> bytes:
    workbook = load_workbook(BytesIO(template_bytes))
    sheet = workbook.active
    header_row, labels = _header_map(sheet)
    date_col = labels.get("date", 1)
    hours_col = labels.get("hours")
    notes_col = labels.get("notes")
    if header_row == 0:
        header_row = 1
        sheet.cell(header_row, 1, "Date")
        sheet.cell(header_row, 2, "Hours")
        sheet.cell(header_row, 3, "Notes")
        date_col, hours_col, notes_col = 1, 2, 3
    # Clear prior dated rows under the header, then write this period.
    max_row = sheet.max_row or header_row
    if max_row > header_row:
        sheet.delete_rows(header_row + 1, max_row - header_row)
    for index, day in enumerate(period_dates(start, end), start=1):
        sheet.cell(header_row + index, date_col, format_usa(day))
        if hours_col:
            sheet.cell(header_row + index, hours_col, None)
        if notes_col:
            sheet.cell(header_row + index, notes_col, None)
    sheet.cell(header_row, date_col).number_format = "@"
    output = BytesIO()
    workbook.save(output)
    return output.getvalue()


def _parse_date(value: object) -> date | None:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    text = str(value).strip()
    for fmt in ("%m/%d/%Y", "%m/%d/%y", "%Y-%m-%d"):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    return None


def _parse_hours(value: object) -> float | None:
    if value is None or value == "":
        return None
    try:
        hours = float(value)
    except (TypeError, ValueError):
        raise HTTPException(status_code=422, detail="Hours must be a number") from None
    if hours < 0 or hours > 24:
        raise HTTPException(status_code=422, detail="Hours must be between 0 and 24")
    return hours


def scan_filled_workbook(data: bytes) -> tuple[date, date, list[dict[str, object]]]:
    try:
        workbook = load_workbook(BytesIO(data), data_only=True)
    except Exception as error:  # noqa: BLE001
        raise HTTPException(status_code=422, detail="Could not read the Excel timesheet") from error
    sheet = workbook.active
    header_row, labels = _header_map(sheet)
    if header_row == 0 or "date" not in labels:
        raise HTTPException(status_code=422, detail="The Excel sheet must include a Date column")
    date_col = labels["date"]
    hours_col = labels.get("hours")
    notes_col = labels.get("notes")
    rows: list[dict[str, object]] = []
    for row_index in range(header_row + 1, (sheet.max_row or header_row) + 1):
        parsed = _parse_date(sheet.cell(row_index, date_col).value)
        if parsed is None:
            continue
        hours = _parse_hours(sheet.cell(row_index, hours_col).value) if hours_col else None
        notes_value = sheet.cell(row_index, notes_col).value if notes_col else None
        notes = str(notes_value).strip() if notes_value not in (None, "") else None
        rows.append(
            {
                "date": format_usa(parsed),
                "hours": hours,
                "notes": notes,
            }
        )
    if not rows:
        raise HTTPException(status_code=422, detail="The Excel sheet has no dated timesheet rows")
    parsed_dates = [datetime.strptime(str(row["date"]), USA_DATE).date() for row in rows]
    return min(parsed_dates), max(parsed_dates), rows


def build_blank_template() -> bytes:
    """Used only in tests or as a scan fixture. Superadmin uploads the live template."""
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Timesheet"
    sheet["A1"] = "Date"
    sheet["B1"] = "Hours"
    sheet["C1"] = "Notes"
    output = BytesIO()
    workbook.save(output)
    return output.getvalue()
