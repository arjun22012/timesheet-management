import uuid

from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db
from app.models import CompanyApplication, MembershipStatus, Tenant
from app.schemas import (
    ActivationResult,
    CompanyApplicationCreate,
    CompanyApplicationRead,
    DecisionRequest,
    HealthResponse,
    TenantContext,
    TenantRead,
)
from app.security import Actor, get_actor, require_platform_admin, resolve_tenant
from app.services import (
    accept_invitation,
    activate_tenant,
    approve_application,
    create_application,
    reject_application,
)

router = APIRouter(prefix="/api/v1")

ROLE_PERMISSIONS = {
    "COMPANY_ADMIN": [
        "company.read",
        "company.configure",
        "membership.manage",
        "worker.read",
        "worker.create",
        "worker.update",
        "audit.read",
    ]
}


@router.get("/health", response_model=HealthResponse, tags=["system"])
def health() -> HealthResponse:
    return HealthResponse(status="ok")


@router.post(
    "/company-applications",
    response_model=CompanyApplicationRead,
    status_code=status.HTTP_201_CREATED,
    tags=["company lifecycle"],
)
def submit_company_application(
    payload: CompanyApplicationCreate,
    db: Session = Depends(get_db),
) -> CompanyApplication:
    return create_application(db, payload)


@router.get(
    "/platform/company-applications",
    response_model=list[CompanyApplicationRead],
    tags=["platform administration"],
)
def list_company_applications(
    _: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
) -> list[CompanyApplicationRead]:
    applications = list(
        db.scalars(select(CompanyApplication).order_by(CompanyApplication.created_at.desc())).all()
    )
    tenant_ids = [application.tenant_id for application in applications if application.tenant_id]
    tenants_by_id: dict[uuid.UUID, Tenant] = {}
    if tenant_ids:
        tenants_by_id = {
            tenant.id: tenant
            for tenant in db.scalars(select(Tenant).where(Tenant.id.in_(tenant_ids))).all()
        }
    return [
        CompanyApplicationRead.model_validate(application).model_copy(
            update={
                "tenant_status": (
                    tenants_by_id[application.tenant_id].status
                    if application.tenant_id and application.tenant_id in tenants_by_id
                    else None
                )
            }
        )
        for application in applications
    ]


def get_application(application_id: uuid.UUID, db: Session) -> CompanyApplication:
    application = db.get(CompanyApplication, application_id)
    if application is None:
        raise HTTPException(status_code=404, detail="Application not found")
    return application


@router.post(
    "/platform/company-applications/{application_id}/approve",
    response_model=TenantRead,
    tags=["platform administration"],
)
def approve(
    application_id: uuid.UUID,
    decision: DecisionRequest,
    idempotency_key: str = Header(alias="Idempotency-Key", min_length=8),
    actor: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
) -> Tenant:
    return approve_application(
        db,
        get_application(application_id, db),
        actor.user,
        decision.reason,
        idempotency_key,
    )


@router.post(
    "/platform/company-applications/{application_id}/reject",
    response_model=CompanyApplicationRead,
    tags=["platform administration"],
)
def reject(
    application_id: uuid.UUID,
    decision: DecisionRequest,
    idempotency_key: str = Header(alias="Idempotency-Key", min_length=8),
    actor: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
) -> CompanyApplication:
    return reject_application(
        db,
        get_application(application_id, db),
        actor.user,
        decision.reason,
        idempotency_key,
    )


@router.post(
    "/platform/tenants/{tenant_id}/activate",
    response_model=ActivationResult,
    tags=["platform administration"],
)
def activate(
    tenant_id: uuid.UUID,
    idempotency_key: str = Header(alias="Idempotency-Key", min_length=8),
    actor: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ActivationResult:
    tenant = db.get(Tenant, tenant_id)
    if tenant is None:
        raise HTTPException(status_code=404, detail="Tenant not found")
    application = db.scalar(
        select(CompanyApplication).where(CompanyApplication.tenant_id == tenant.id)
    )
    if application is None:
        raise HTTPException(status_code=409, detail="Tenant has no approved application")
    activated, preview = activate_tenant(
        db,
        tenant,
        application,
        actor.user,
        settings,
        idempotency_key,
    )
    return ActivationResult(tenant=TenantRead.model_validate(activated), invitation_preview=preview)


class InvitationAcceptRequest(BaseModel):
    password: str | None = Field(default=None, min_length=8, max_length=128)
    display_name: str | None = Field(default=None, max_length=160)


@router.post("/invitations/{token}/accept", tags=["company lifecycle"])
def accept(
    token: str,
    payload: InvitationAcceptRequest | None = None,
    db: Session = Depends(get_db),
) -> dict[str, str]:
    body = payload or InvitationAcceptRequest()
    membership = accept_invitation(
        db,
        token,
        password=body.password,
        display_name=body.display_name,
    )
    return {"status": membership.status.value}


@router.get(
    "/t/{tenant_slug}/context",
    response_model=TenantContext,
    tags=["tenant context"],
)
def tenant_context(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> TenantContext:
    resolved = resolve_tenant(tenant_slug, actor, db)
    if resolved.membership.status != MembershipStatus.ACTIVE:
        raise HTTPException(status_code=404, detail="Tenant context not found")
    return TenantContext(
        tenant=TenantRead.model_validate(resolved.tenant),
        membership_id=resolved.membership.id,
        role=resolved.membership.role,
        permissions=ROLE_PERMISSIONS.get(resolved.membership.role, []),
    )
