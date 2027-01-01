"""Excel timesheet template, Inhouse/Student upload, and superadmin review."""

from __future__ import annotations

import uuid
from datetime import date, datetime

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db, set_tenant_context
from app.document_storage import (
    XLSX_MIME,
    delete_object_key,
    discard_stored,
    resolve_document_path,
    store_xlsx_file,
)
from app.excel_timesheet import (
    EXCEL_WORKFORCE_TYPES,
    format_usa,
    period_for_membership,
    scan_filled_workbook,
    stamp_template_dates,
    uses_excel_timesheet,
)
from app.models import (
    ExcelTimesheet,
    ExcelTimesheetTemplate,
    Membership,
    MembershipStatus,
    Tenant,
    User,
    utcnow,
)
from app.security import Actor, get_actor, parse_uuid, require_platform_admin, resolve_tenant
from app.user_profile import UserProfileRead, read_profile

tenant_router = APIRouter(prefix="/api/v1/t/{tenant_slug}", tags=["excel timesheets"])
platform_router = APIRouter(prefix="/api/v1/platform", tags=["platform excel timesheets"])
student_router = APIRouter(prefix="/api/v1/student", tags=["student excel timesheets"])

XLSX_NAME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


class ExcelContextRead(BaseModel):
    workforce_type: str
    uses_excel: bool
    period_start: str
    period_end: str
    period_source: str
    template_ready: bool


class ExcelTimesheetRead(BaseModel):
    id: uuid.UUID
    membership_id: uuid.UUID
    period_start: str
    period_end: str
    original_filename: str
    uploaded_at: datetime
    scanned_rows: list[dict[str, object]]


class TemplateRead(BaseModel):
    id: uuid.UUID
    original_filename: str
    uploaded_at: datetime
    byte_size: int


class ExcelPersonRead(BaseModel):
    membership_id: uuid.UUID
    tenant_slug: str | None = None
    tenant_name: str | None = None
    email: str
    display_name: str
    workforce_type: str
    status: str
    timesheets: list[ExcelTimesheetRead]


class InhouseStudentRead(ExcelPersonRead):
    profile: UserProfileRead


def _xlsx_upload(file: UploadFile) -> tuple[bytes, str]:
    filename = file.filename or "timesheet.xlsx"
    if not filename.lower().endswith(".xlsx"):
        raise HTTPException(status_code=422, detail="Upload an Excel .xlsx file")
    data = file.file.read()
    if not data:
        raise HTTPException(status_code=422, detail="Uploaded file is empty")
    return data, filename


def _current_template(db: Session) -> ExcelTimesheetTemplate | None:
    return db.scalar(
        select(ExcelTimesheetTemplate).order_by(ExcelTimesheetTemplate.uploaded_at.desc())
    )


def read_sheet(row: ExcelTimesheet) -> ExcelTimesheetRead:
    return ExcelTimesheetRead(
        id=row.id,
        membership_id=row.membership_id,
        period_start=format_usa(row.period_start),
        period_end=format_usa(row.period_end),
        original_filename=row.original_filename,
        uploaded_at=row.uploaded_at,
        scanned_rows=list(row.scanned_rows or []),
    )


def excel_file_response(row: ExcelTimesheet, settings: Settings) -> FileResponse:
    return FileResponse(
        resolve_document_path(row.object_key, settings),
        media_type=row.detected_mime or XLSX_NAME,
        filename=row.safe_filename,
    )


def _require_excel_member(membership: Membership) -> None:
    if not uses_excel_timesheet(membership):
        raise HTTPException(
            status_code=403,
            detail="Excel timesheets are for Inhouse and Student types",
        )


def _file_bytes(object_key: str, settings: Settings) -> bytes:
    path = resolve_document_path(object_key, settings)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="File content not found")
    return path.read_bytes()


@tenant_router.get("/excel-timesheets/context", response_model=ExcelContextRead)
def excel_timesheet_context(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> ExcelContextRead:
    context = resolve_tenant(tenant_slug, actor, db)
    start, end, source = period_for_membership(db, context.membership)
    return ExcelContextRead(
        workforce_type=(context.membership.workforce_type or "CLIENT").upper(),
        uses_excel=uses_excel_timesheet(context.membership),
        period_start=format_usa(start),
        period_end=format_usa(end),
        period_source=source,
        template_ready=_current_template(db) is not None,
    )


@tenant_router.get("/excel-timesheets/template")
def download_excel_template(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    context = resolve_tenant(tenant_slug, actor, db)
    _require_excel_member(context.membership)
    template = _current_template(db)
    if template is None:
        raise HTTPException(status_code=404, detail="The GFT Excel template is not uploaded yet")
    start, end, _source = period_for_membership(db, context.membership)
    stamped = stamp_template_dates(_file_bytes(template.object_key, settings), start, end)
    filename = f"timesheet-{format_usa(start).replace('/', '-')}.xlsx"
    return Response(
        content=stamped,
        media_type=XLSX_MIME,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@tenant_router.get("/excel-timesheets", response_model=list[ExcelTimesheetRead])
def list_my_excel_timesheets(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[ExcelTimesheetRead]:
    context = resolve_tenant(tenant_slug, actor, db)
    _require_excel_member(context.membership)
    rows = list(
        db.scalars(
            select(ExcelTimesheet)
            .where(
                ExcelTimesheet.tenant_id == context.tenant.id,
                ExcelTimesheet.membership_id == context.membership.id,
            )
            .order_by(ExcelTimesheet.period_start.desc())
        ).all()
    )
    return [read_sheet(row) for row in rows]


@tenant_router.post("/excel-timesheets", response_model=ExcelTimesheetRead, status_code=201)
def upload_excel_timesheet(
    tenant_slug: str,
    file: UploadFile = File(...),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ExcelTimesheetRead:
    context = resolve_tenant(tenant_slug, actor, db)
    _require_excel_member(context.membership)
    set_tenant_context(db, str(context.tenant.id))
    data, filename = _xlsx_upload(file)
    period_start, period_end, scanned = scan_filled_workbook(data)
    existing = db.scalar(
        select(ExcelTimesheet).where(
            ExcelTimesheet.tenant_id == context.tenant.id,
            ExcelTimesheet.membership_id == context.membership.id,
            ExcelTimesheet.period_start == period_start,
            ExcelTimesheet.period_end == period_end,
        )
    )
    document_id = existing.id if existing is not None else uuid.uuid4()
    object_key = (
        f"excel-timesheets/{context.tenant.id}/{context.membership.id}/{document_id}.xlsx"
    )
    stored = store_xlsx_file(data, filename, object_key, settings)
    try:
        if existing is not None:
            if existing.object_key != stored.object_key:
                delete_object_key(existing.object_key, settings)
            existing.period_start = period_start
            existing.period_end = period_end
            existing.object_key = stored.object_key
            existing.original_filename = filename
            existing.safe_filename = stored.safe_filename
            existing.detected_mime = stored.detected_mime
            existing.byte_size = stored.byte_size
            existing.checksum_sha256 = stored.checksum_sha256
            existing.scanned_rows = scanned
            existing.uploaded_by = actor.user.id
            existing.uploaded_at = utcnow()
            row = existing
        else:
            row = ExcelTimesheet(
                id=document_id,
                tenant_id=context.tenant.id,
                membership_id=context.membership.id,
                user_id=actor.user.id,
                period_start=period_start,
                period_end=period_end,
                object_key=stored.object_key,
                original_filename=filename,
                safe_filename=stored.safe_filename,
                detected_mime=stored.detected_mime,
                byte_size=stored.byte_size,
                checksum_sha256=stored.checksum_sha256,
                scanned_rows=scanned,
                uploaded_by=actor.user.id,
                uploaded_at=utcnow(),
            )
            db.add(row)
        db.commit()
        db.refresh(row)
    except Exception:
        db.rollback()
        discard_stored(stored, settings)
        raise
    return read_sheet(row)


@tenant_router.get("/excel-timesheets/{timesheet_id}/download")
def download_my_excel_timesheet(
    tenant_slug: str,
    timesheet_id: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    context = resolve_tenant(tenant_slug, actor, db)
    _require_excel_member(context.membership)
    row = db.scalar(
        select(ExcelTimesheet).where(
            ExcelTimesheet.id == parse_uuid(timesheet_id),
            ExcelTimesheet.tenant_id == context.tenant.id,
            ExcelTimesheet.membership_id == context.membership.id,
        )
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Timesheet not found")
    return excel_file_response(row, settings)


@platform_router.get("/excel-template", response_model=TemplateRead | None)
def get_excel_template(
    _: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
) -> TemplateRead | None:
    template = _current_template(db)
    if template is None:
        return None
    return TemplateRead(
        id=template.id,
        original_filename=template.original_filename,
        uploaded_at=template.uploaded_at,
        byte_size=template.byte_size,
    )


@platform_router.post("/excel-template", response_model=TemplateRead, status_code=201)
def upload_excel_template(
    file: UploadFile = File(...),
    actor: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> TemplateRead:
    data, filename = _xlsx_upload(file)
    # Confirm the file is a readable workbook before storing it.
    try:
        stamp_template_dates(data, date.today(), date.today())
    except Exception as error:  # noqa: BLE001
        raise HTTPException(status_code=422, detail="Could not read the Excel template") from error
    previous = list(db.scalars(select(ExcelTimesheetTemplate)).all())
    document_id = uuid.uuid4()
    stored = store_xlsx_file(data, filename, f"excel-templates/{document_id}.xlsx", settings)
    try:
        for old in previous:
            delete_object_key(old.object_key, settings)
            db.delete(old)
        row = ExcelTimesheetTemplate(
            id=document_id,
            object_key=stored.object_key,
            original_filename=filename,
            safe_filename=stored.safe_filename,
            detected_mime=stored.detected_mime,
            byte_size=stored.byte_size,
            checksum_sha256=stored.checksum_sha256,
            uploaded_by=actor.user.id,
            uploaded_at=utcnow(),
        )
        db.add(row)
        db.commit()
        db.refresh(row)
    except Exception:
        db.rollback()
        discard_stored(stored, settings)
        raise
    return TemplateRead(
        id=row.id,
        original_filename=row.original_filename,
        uploaded_at=row.uploaded_at,
        byte_size=row.byte_size,
    )


@platform_router.delete("/excel-template", status_code=status.HTTP_204_NO_CONTENT)
def delete_excel_template(
    _: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> None:
    rows = list(db.scalars(select(ExcelTimesheetTemplate)).all())
    for row in rows:
        delete_object_key(row.object_key, settings)
        db.delete(row)
    db.commit()


def read_inhouse_student(
    db: Session, membership: Membership, user: User, tenant: Tenant | None
) -> InhouseStudentRead:
    if tenant is not None:
        set_tenant_context(db, str(tenant.id))
    sheets = db.scalars(
        select(ExcelTimesheet)
        .where(ExcelTimesheet.membership_id == membership.id)
        .order_by(ExcelTimesheet.period_start.desc())
    ).all()
    return InhouseStudentRead(
        membership_id=membership.id,
        tenant_slug=tenant.slug if tenant is not None else None,
        tenant_name=tenant.display_name if tenant is not None else None,
        email=user.email,
        display_name=user.display_name,
        workforce_type=membership.workforce_type,
        status=membership.status.value
        if isinstance(membership.status, MembershipStatus)
        else str(membership.status),
        profile=read_profile(
            db,
            user=user,
            tenant_id=tenant.id if tenant is not None else None,
            membership=membership,
            can_edit=False,
        ),
        timesheets=[read_sheet(sheet) for sheet in sheets],
    )


@platform_router.get("/inhouse-students", response_model=list[InhouseStudentRead])
def list_inhouse_students(
    _: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
) -> list[InhouseStudentRead]:
    rows = list(
        db.execute(
            select(Membership, User, Tenant)
            .join(User, User.id == Membership.user_id)
            .outerjoin(Tenant, Tenant.id == Membership.tenant_id)
            .where(Membership.workforce_type.in_(tuple(EXCEL_WORKFORCE_TYPES)))
            .order_by(Tenant.display_name.asc(), User.display_name.asc())
        ).all()
    )
    return [
        read_inhouse_student(db, membership, user, tenant)
        for membership, user, tenant in rows
        if tenant is not None or (membership.workforce_type or "").upper() == "STUDENT"
    ]


@platform_router.get("/excel-timesheets/{timesheet_id}/download")
def download_platform_excel_timesheet(
    timesheet_id: str,
    _: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    row = db.get(ExcelTimesheet, parse_uuid(timesheet_id))
    if row is None:
        raise HTTPException(status_code=404, detail="Timesheet not found")
    return excel_file_response(row, settings)


@platform_router.delete("/excel-timesheets/{timesheet_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_platform_excel_timesheet(
    timesheet_id: str,
    _: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> None:
    row = db.get(ExcelTimesheet, parse_uuid(timesheet_id))
    if row is None:
        raise HTTPException(status_code=404, detail="Timesheet not found")
    object_key = row.object_key
    db.delete(row)
    db.commit()
    delete_object_key(object_key, settings)


def _company_free_student(db: Session, actor: Actor) -> Membership:
    membership = db.scalar(
        select(Membership).where(
            Membership.user_id == actor.user.id,
            Membership.tenant_id.is_(None),
            Membership.workforce_type == "STUDENT",
            Membership.status == MembershipStatus.ACTIVE,
        )
    )
    if membership is None:
        raise HTTPException(status_code=404, detail="Student sign-in not found")
    return membership


@student_router.get("/excel-timesheets/context", response_model=ExcelContextRead)
def student_excel_timesheet_context(
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> ExcelContextRead:
    membership = _company_free_student(db, actor)
    start, end, source = period_for_membership(db, membership)
    return ExcelContextRead(
        workforce_type="STUDENT",
        uses_excel=True,
        period_start=format_usa(start),
        period_end=format_usa(end),
        period_source=source,
        template_ready=_current_template(db) is not None,
    )


@student_router.get("/excel-timesheets/template")
def download_student_excel_template(
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    membership = _company_free_student(db, actor)
    template = _current_template(db)
    if template is None:
        raise HTTPException(status_code=404, detail="The GFT Excel template is not uploaded yet")
    start, end, _source = period_for_membership(db, membership)
    stamped = stamp_template_dates(_file_bytes(template.object_key, settings), start, end)
    filename = f"timesheet-{format_usa(start).replace('/', '-')}.xlsx"
    return Response(
        content=stamped,
        media_type=XLSX_MIME,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@student_router.get("/excel-timesheets", response_model=list[ExcelTimesheetRead])
def list_student_excel_timesheets(
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[ExcelTimesheetRead]:
    membership = _company_free_student(db, actor)
    rows = list(
        db.scalars(
            select(ExcelTimesheet)
            .where(
                ExcelTimesheet.tenant_id.is_(None),
                ExcelTimesheet.membership_id == membership.id,
            )
            .order_by(ExcelTimesheet.period_start.desc())
        ).all()
    )
    return [read_sheet(row) for row in rows]


@student_router.post("/excel-timesheets", response_model=ExcelTimesheetRead, status_code=201)
def upload_student_excel_timesheet(
    file: UploadFile = File(...),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ExcelTimesheetRead:
    membership = _company_free_student(db, actor)
    data, filename = _xlsx_upload(file)
    period_start, period_end, scanned = scan_filled_workbook(data)
    existing = db.scalar(
        select(ExcelTimesheet).where(
            ExcelTimesheet.tenant_id.is_(None),
            ExcelTimesheet.membership_id == membership.id,
            ExcelTimesheet.period_start == period_start,
            ExcelTimesheet.period_end == period_end,
        )
    )
    document_id = existing.id if existing is not None else uuid.uuid4()
    object_key = f"excel-timesheets/students/{membership.id}/{document_id}.xlsx"
    stored = store_xlsx_file(data, filename, object_key, settings)
    try:
        if existing is not None:
            if existing.object_key != stored.object_key:
                delete_object_key(existing.object_key, settings)
            existing.period_start = period_start
            existing.period_end = period_end
            existing.object_key = stored.object_key
            existing.original_filename = filename
            existing.safe_filename = stored.safe_filename
            existing.detected_mime = stored.detected_mime
            existing.byte_size = stored.byte_size
            existing.checksum_sha256 = stored.checksum_sha256
            existing.scanned_rows = scanned
            existing.uploaded_by = actor.user.id
            existing.uploaded_at = utcnow()
            row = existing
        else:
            row = ExcelTimesheet(
                id=document_id,
                tenant_id=None,
                membership_id=membership.id,
                user_id=actor.user.id,
                period_start=period_start,
                period_end=period_end,
                object_key=stored.object_key,
                original_filename=filename,
                safe_filename=stored.safe_filename,
                detected_mime=stored.detected_mime,
                byte_size=stored.byte_size,
                checksum_sha256=stored.checksum_sha256,
                scanned_rows=scanned,
                uploaded_by=actor.user.id,
                uploaded_at=utcnow(),
            )
            db.add(row)
        db.commit()
        db.refresh(row)
    except Exception:
        db.rollback()
        discard_stored(stored, settings)
        raise
    return read_sheet(row)


@student_router.get("/excel-timesheets/{timesheet_id}/download")
def download_student_excel_timesheet(
    timesheet_id: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    membership = _company_free_student(db, actor)
    row = db.scalar(
        select(ExcelTimesheet).where(
            ExcelTimesheet.id == parse_uuid(timesheet_id),
            ExcelTimesheet.tenant_id.is_(None),
            ExcelTimesheet.membership_id == membership.id,
        )
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Timesheet not found")
    return excel_file_response(row, settings)
