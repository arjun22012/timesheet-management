"""Superadmin invitations and Inhouse/Student details across companies.

Tenant routes stay closed to the superadmin. These routes open only what the
superadmin needs: inviting a user into a company, and the profile and vault of
people whose type is Inhouse or Student.
"""

from __future__ import annotations

import uuid
from datetime import date

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db, set_tenant_context
from app.excel_timesheet import EXCEL_WORKFORCE_TYPES
from app.excel_timesheet_api import InhouseStudentRead, read_inhouse_student
from app.models import AuditEvent, Membership, Tenant, TenantRole, TenantStatus, User
from app.person_vault_api import (
    VaultDocumentRead,
    list_for_membership,
    owned_document,
    upload_for_membership,
    vault_file_response,
)
from app.roles import ensure_system_roles
from app.roles_api import TenantRoleRead, role_read
from app.security import Actor, parse_uuid, require_platform_admin
from app.staff_api import StaffInviteRequest, StaffInviteResult, create_staff_invitation
from app.student_invites import StudentInviteRequest, create_student_invitation
from app.user_profile import UserProfileRead, UserProfileUpdate, read_profile, save_profile

router = APIRouter(prefix="/api/v1/platform", tags=["platform people"])


def _active_tenant(db: Session, tenant_id: str) -> Tenant:
    tenant = db.get(Tenant, parse_uuid(tenant_id))
    if tenant is None:
        raise HTTPException(status_code=404, detail="Company not found")
    if tenant.status != TenantStatus.ACTIVE:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Activate this company before inviting users",
        )
    set_tenant_context(db, str(tenant.id))
    return tenant


def _person(db: Session, membership_id: str) -> tuple[Membership, User, Tenant | None]:
    row = db.execute(
        select(Membership, User, Tenant)
        .join(User, User.id == Membership.user_id)
        .outerjoin(Tenant, Tenant.id == Membership.tenant_id)
        .where(
            Membership.id == parse_uuid(membership_id),
            Membership.workforce_type.in_(tuple(EXCEL_WORKFORCE_TYPES)),
        )
    ).one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Inhouse employee or student not found")
    membership, user, tenant = row
    kind = (membership.workforce_type or "").strip().upper()
    if tenant is None and kind != "STUDENT":
        raise HTTPException(status_code=404, detail="Inhouse employee or student not found")
    if tenant is not None:
        set_tenant_context(db, str(tenant.id))
    return membership, user, tenant


@router.get("/tenants/{tenant_id}/roles", response_model=list[TenantRoleRead])
def list_company_roles(
    tenant_id: str,
    _: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
) -> list[TenantRoleRead]:
    tenant = _active_tenant(db, tenant_id)
    ensure_system_roles(db, tenant.id)
    db.commit()
    set_tenant_context(db, str(tenant.id))
    rows = db.scalars(
        select(TenantRole)
        .where(TenantRole.tenant_id == tenant.id, TenantRole.is_active.is_(True))
        .order_by(TenantRole.is_system.desc(), TenantRole.display_name.asc())
    ).all()
    return [role_read(row, 0) for row in rows]


@router.post(
    "/tenants/{tenant_id}/invitations",
    response_model=StaffInviteResult,
    status_code=status.HTTP_201_CREATED,
)
def invite_company_user(
    tenant_id: str,
    payload: StaffInviteRequest,
    actor: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> StaffInviteResult:
    if (payload.workforce_type or "").strip().upper() == "STUDENT":
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Student invites do not use a company",
        )
    tenant = _active_tenant(db, tenant_id)
    return create_staff_invitation(
        db, tenant=tenant, actor=actor, payload=payload, settings=settings
    )


@router.post(
    "/students/invitations",
    response_model=StaffInviteResult,
    status_code=status.HTTP_201_CREATED,
)
def invite_student(
    payload: StudentInviteRequest,
    actor: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> StaffInviteResult:
    return create_student_invitation(db, actor=actor, payload=payload, settings=settings)


@router.get("/inhouse-students/{membership_id}", response_model=InhouseStudentRead)
def get_inhouse_student(
    membership_id: str,
    _: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
) -> InhouseStudentRead:
    membership, user, tenant = _person(db, membership_id)
    return read_inhouse_student(db, membership, user, tenant)


@router.get("/inhouse-students/{membership_id}/profile", response_model=UserProfileRead)
def get_inhouse_student_profile(
    membership_id: str,
    _: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
) -> UserProfileRead:
    membership, user, tenant = _person(db, membership_id)
    return read_profile(
        db,
        user=user,
        tenant_id=tenant.id if tenant is not None else None,
        membership=membership,
        can_edit=True,
    )


@router.patch("/inhouse-students/{membership_id}/profile", response_model=UserProfileRead)
def update_inhouse_student_profile(
    membership_id: str,
    payload: UserProfileUpdate,
    actor: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
) -> UserProfileRead:
    membership, user, tenant = _person(db, membership_id)
    tenant_id = tenant.id if tenant is not None else None
    db.add(
        AuditEvent(
            tenant_id=tenant_id,
            actor_id=actor.user.id,
            action="platform.person.profile.update",
            resource_type="membership",
            resource_id=str(membership.id),
        )
    )
    save_profile(
        db,
        user=user,
        tenant_id=tenant_id,
        membership=membership,
        payload=payload,
        actor_id=actor.user.id,
    )
    # The commit cleared the transaction-local tenant context.
    if tenant is not None:
        set_tenant_context(db, str(tenant.id))
    return read_profile(
        db, user=user, tenant_id=tenant_id, membership=membership, can_edit=True
    )


@router.get(
    "/inhouse-students/{membership_id}/vault-documents",
    response_model=list[VaultDocumentRead],
)
def list_inhouse_student_documents(
    membership_id: str,
    _: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
) -> list[VaultDocumentRead]:
    membership, _user, tenant = _person(db, membership_id)
    return list_for_membership(db, tenant.id if tenant is not None else None, membership.id)


@router.post(
    "/inhouse-students/{membership_id}/vault-documents",
    response_model=VaultDocumentRead,
    status_code=status.HTTP_201_CREATED,
)
def upload_inhouse_student_document(
    membership_id: str,
    document_type: str = Form(),
    expiry_date: date | None = Form(default=None),
    file: UploadFile = File(),
    actor: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> VaultDocumentRead:
    membership, _user, tenant = _person(db, membership_id)
    return upload_for_membership(
        db=db,
        settings=settings,
        tenant_id=tenant.id if tenant is not None else None,
        owner=membership,
        actor=actor,
        document_type=document_type,
        expiry_date=expiry_date,
        file=file,
    )


@router.get("/inhouse-students/{membership_id}/vault-documents/{document_id}/download")
def download_inhouse_student_document(
    membership_id: str,
    document_id: uuid.UUID,
    inline: bool = Query(default=False),
    _: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    membership, _user, tenant = _person(db, membership_id)
    row = owned_document(db, tenant.id if tenant is not None else None, membership.id, document_id)
    return vault_file_response(row, settings, inline=inline)
