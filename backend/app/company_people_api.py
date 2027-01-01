"""A company's own Inhouse employees and students, for people who manage its users.

Profile and document routes stay in ``user_profile_api`` and ``person_vault_api``,
which already apply the private details block.
"""

from __future__ import annotations

import uuid
from collections import defaultdict

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db
from app.excel_timesheet_api import (
    ExcelPersonRead,
    ExcelTimesheetRead,
    excel_file_response,
    read_sheet,
)
from app.models import ExcelTimesheet, Membership, MembershipStatus, User
from app.permissions import has_permission, require_permission
from app.security import Actor, ResolvedTenant, get_actor, parse_uuid, resolve_tenant

router = APIRouter(prefix="/api/v1/t/{tenant_slug}/inhouse-students", tags=["company people"])

# Company screens list this company's inhouse employees. Students stay with the superadmin.
COMPANY_EXCEL_TYPES = frozenset({"INHOUSE"})

# The permission that already decides who sees every employee's Client timesheets.
TIMESHEETS_PERMISSION = "timesheets.manage"


def _manager_context(tenant_slug: str, actor: Actor, db: Session) -> ResolvedTenant:
    context = resolve_tenant(tenant_slug, actor, db)
    require_permission(
        db,
        context.membership,
        "users.manage",
        detail="User management requires users.manage permission",
    )
    return context


def _read_people(
    db: Session, context: ResolvedTenant, membership_id: uuid.UUID | None = None
) -> list[ExcelPersonRead]:
    tenant = context.tenant
    query = (
        select(Membership, User)
        .join(User, User.id == Membership.user_id)
        .where(
            Membership.tenant_id == tenant.id,
            Membership.workforce_type.in_(tuple(COMPANY_EXCEL_TYPES)),
            Membership.status != MembershipStatus.DISABLED,
        )
        .order_by(User.display_name.asc())
    )
    if membership_id is not None:
        query = query.where(Membership.id == membership_id)
    people = db.execute(query).all()

    sheets: dict[uuid.UUID, list[ExcelTimesheetRead]] = defaultdict(list)
    if people and has_permission(db, context.membership, TIMESHEETS_PERMISSION):
        rows = db.scalars(
            select(ExcelTimesheet)
            .where(
                ExcelTimesheet.tenant_id == tenant.id,
                ExcelTimesheet.membership_id.in_([membership.id for membership, _ in people]),
            )
            .order_by(ExcelTimesheet.period_start.desc())
        )
        for row in rows:
            sheets[row.membership_id].append(read_sheet(row))

    return [
        ExcelPersonRead(
            membership_id=membership.id,
            tenant_slug=tenant.slug,
            tenant_name=tenant.display_name,
            email=user.email,
            display_name=user.display_name,
            workforce_type=membership.workforce_type,
            status=membership.status.value,
            timesheets=sheets[membership.id],
        )
        for membership, user in people
    ]


@router.get("", response_model=list[ExcelPersonRead])
def list_company_inhouse_students(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[ExcelPersonRead]:
    return _read_people(db, _manager_context(tenant_slug, actor, db))


@router.get("/{membership_id}", response_model=ExcelPersonRead)
def get_company_inhouse_student(
    tenant_slug: str,
    membership_id: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> ExcelPersonRead:
    context = _manager_context(tenant_slug, actor, db)
    people = _read_people(db, context, parse_uuid(membership_id))
    if not people:
        raise HTTPException(status_code=404, detail="Inhouse employee or student not found")
    return people[0]


@router.get("/{membership_id}/timesheets/{timesheet_id}/download")
def download_company_excel_timesheet(
    tenant_slug: str,
    membership_id: str,
    timesheet_id: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    context = _manager_context(tenant_slug, actor, db)
    require_permission(
        db,
        context.membership,
        TIMESHEETS_PERMISSION,
        detail="Opening timesheets requires timesheets.manage permission",
    )
    row = db.scalar(
        select(ExcelTimesheet)
        .join(Membership, Membership.id == ExcelTimesheet.membership_id)
        .where(
            ExcelTimesheet.id == parse_uuid(timesheet_id),
            ExcelTimesheet.tenant_id == context.tenant.id,
            ExcelTimesheet.membership_id == parse_uuid(membership_id),
            Membership.tenant_id == context.tenant.id,
            Membership.workforce_type.in_(tuple(COMPANY_EXCEL_TYPES)),
        )
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Timesheet not found")
    return excel_file_response(row, settings)
