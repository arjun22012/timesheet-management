import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db
from app.models import CompanyApplication, MembershipStatus, Tenant
from app.schemas import (
    ActivationResult,
    CompanyApplicationClearResult,
    CompanyApplicationCreate,
    CompanyApplicationDetail,
    CompanyApplicationRead,
    DecisionRequest,
    HealthResponse,
    TenantContext,
    TenantRead,
)
from app.passwords import require_password_policy
from app.permissions import membership_permissions
from app.security import Actor, get_actor, require_platform_admin, resolve_tenant
from app.services import (
    accept_invitation,
    activate_tenant,
    approve_application,
    clear_application,
    create_application,
    reject_application,
)

router = APIRouter(prefix="/api/v1")



@router.get("/health", response_model=HealthResponse, tags=["system"])
def health() -> HealthResponse:
    return HealthResponse(status="ok")


class MailTestRequest(BaseModel):
    recipient: str | None = Field(default=None, max_length=320)


@router.post("/platform/mail-test", tags=["platform administration"])
def mail_test(
    payload: MailTestRequest | None = None,
    actor: Actor = Depends(require_platform_admin),
    settings: Settings = Depends(get_settings),
) -> dict[str, object]:
    """Send a probe email (SMTP/Resend diagnostics). Defaults to the signed-in admin."""
    from app.mail import Mail, Mailer

    recipient = (
        (payload.recipient if payload and payload.recipient else None)
        or settings.smtp_username
        or actor.user.email
    )
    delivery = Mailer(settings).deliver(
        Mail(
            recipient=recipient.strip(),
            subject=f"{settings.app_name} mail probe",
            text=(
                f"Mail probe from {settings.app_name}.\n"
                f"Backend={settings.mail_backend}\n"
                f"If you received this, outbound invitations can send.\n"
            ),
        )
    )
    return {
        "email_sent": delivery.sent,
        "email_error": delivery.error,
        "mail_backend": settings.mail_backend,
        "recipient": recipient,
        "frontend_url": settings.frontend_url,
    }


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
    response_model=list[CompanyApplicationDetail],
    tags=["platform administration"],
)
def list_company_applications(
    _: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
) -> list[CompanyApplicationDetail]:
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
        CompanyApplicationDetail.model_validate(application).model_copy(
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


@router.delete(
    "/platform/company-applications/{application_id}",
    response_model=CompanyApplicationClearResult,
    tags=["platform administration"],
)
def clear_company_application(
    application_id: uuid.UUID,
    actor: Actor = Depends(require_platform_admin),
    db: Session = Depends(get_db),
) -> CompanyApplicationClearResult:
    """Dismiss an application from the platform queue (rejected, approved unused, active, etc.)."""
    cleared_id, legal_name, app_status, cleared_invites = clear_application(
        db,
        get_application(application_id, db),
        actor.user,
    )
    return CompanyApplicationClearResult(
        id=cleared_id,
        legal_name=legal_name,
        status=app_status,
        cleared_invites=cleared_invites,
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
    activated, delivery, invite_url = activate_tenant(
        db,
        tenant,
        application,
        actor.user,
        settings,
        idempotency_key,
    )
    return ActivationResult(
        tenant=TenantRead.model_validate(activated),
        invitation_preview=delivery.preview_path,
        invite_url=invite_url,
        email_sent=delivery.sent,
        email_error=delivery.error,
    )


class InvitationAcceptRequest(BaseModel):
    password: str = Field(min_length=8, max_length=128)
    display_name: str | None = Field(default=None, max_length=160)

    @field_validator("password")
    @classmethod
    def check_password(cls, value: str) -> str:
        return require_password_policy(value)


@router.post("/invitations/{token}/accept", tags=["company lifecycle"])
def accept(
    token: str,
    payload: InvitationAcceptRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    membership = accept_invitation(
        db,
        token,
        password=payload.password,
        display_name=payload.display_name,
        valid_for=timedelta(hours=settings.invitation_ttl_hours),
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
        permissions=sorted(membership_permissions(db, resolved.membership)),
    )
