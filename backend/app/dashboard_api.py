import uuid
from datetime import UTC, date, datetime, timedelta

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.billing_api import FINANCE_ROLES, invoice_amounts, membership_is_finance
from app.billing_models import Invoice
from app.database import get_db
from app.models import Membership, MembershipStatus, PersonVaultDocument, Tenant, TenantStatus
from app.notifications_models import InboxNotification
from app.permissions import can_read_private_details, has_permission, membership_permissions
from app.person_vault_api import VAULT_IDENTITY_TYPES
from app.security import Actor, get_actor, resolve_tenant
from app.timesheet_models import Timesheet, TimesheetSetup
from app.workforce_models import Document

router = APIRouter(prefix="/api/v1", tags=["dashboard"])


class MembershipTenant(BaseModel):
    tenant_id: uuid.UUID
    tenant_slug: str
    tenant_name: str
    role: str
    status: str
    permissions: list[str] = []
    workforce_type: str = "CLIENT"


class AgingBucket(BaseModel):
    label: str
    count: int
    outstanding_minor: int


class DashboardSummary(BaseModel):
    tenant_slug: str
    tenant_name: str
    role: str
    unread_notifications: int
    pending_timesheets: int
    review_queue: int
    active_timesheet_setups: int
    documents_expiring_30: int
    documents_expiring_90: int
    invoice_aging: list[AgingBucket]
    quick_links: list[dict[str, str]]


def _aging_buckets(db: Session, tenant_id: uuid.UUID) -> list[AgingBucket]:
    today = date.today()
    buckets = {
        "current": AgingBucket(label="Current", count=0, outstanding_minor=0),
        "1_30": AgingBucket(label="1–30 days", count=0, outstanding_minor=0),
        "31_60": AgingBucket(label="31–60 days", count=0, outstanding_minor=0),
        "61_plus": AgingBucket(label="61+ days", count=0, outstanding_minor=0),
    }
    invoices = db.scalars(
        select(Invoice).where(
            Invoice.tenant_id == tenant_id,
            Invoice.invoice_number.is_not(None),
            Invoice.status.not_in({"VOIDED", "CANCELED"}),
        )
    ).all()
    for invoice in invoices:
        outstanding = invoice_amounts(db, invoice)[2]
        if outstanding <= 0:
            continue
        due = invoice.due_date or today
        days = (today - due).days
        if days <= 0:
            key = "current"
        elif days <= 30:
            key = "1_30"
        elif days <= 60:
            key = "31_60"
        else:
            key = "61_plus"
        buckets[key].count += 1
        buckets[key].outstanding_minor += outstanding
    return list(buckets.values())


def _documents_expiring(
    db: Session,
    tenant_id: uuid.UUID,
    membership: Membership,
    today: date,
    days: int,
) -> int:
    until = today + timedelta(days=days)
    stored = db.scalar(
        select(func.count())
        .select_from(Document)
        .where(
            Document.tenant_id == tenant_id,
            Document.expiration_date.is_not(None),
            Document.expiration_date <= until,
            Document.expiration_date >= today,
        )
    ) or 0
    vault_rows = db.scalars(
        select(PersonVaultDocument).where(
            PersonVaultDocument.tenant_id == tenant_id,
            PersonVaultDocument.document_type.in_(VAULT_IDENTITY_TYPES),
            PersonVaultDocument.expiry_date.is_not(None),
            PersonVaultDocument.expiry_date <= until,
            PersonVaultDocument.expiry_date >= today,
        )
    ).all()
    can_manage = has_permission(db, membership, "users.manage")
    can_private = can_read_private_details(db, membership)
    vault = 0
    for row in vault_rows:
        own = row.membership_id == membership.id
        if own or (can_manage and can_private):
            vault += 1
    return int(stored) + vault


def _quick_links(role: str) -> list[dict[str, str]]:
    if role == "COMPANY_ADMIN":
        return [
            {"to": "/staff", "label": "Users"},
            {"to": "/operations", "label": "Operations"},
            {"to": "/workforce", "label": "Workforce"},
            {"to": "/timesheets", "label": "Timesheets"},
            {"to": "/accounts", "label": "Accounts"},
            {"to": "/notifications", "label": "Notifications"},
            {"to": "/audit", "label": "Audit"},
        ]
    if role == "OPERATIONS_MANAGER":
        return [
            {"to": "/operations/clients", "label": "Clients"},
            {"to": "/workforce", "label": "Workforce"},
            {"to": "/timesheets", "label": "Timesheets"},
            {"to": "/accounts", "label": "Accounts"},
            {"to": "/audit", "label": "Audit"},
            {"to": "/notifications", "label": "Notifications"},
        ]
    if role == "COMPLIANCE_MANAGER":
        return [
            {"to": "/workforce", "label": "Workforce"},
            {"to": "/audit", "label": "Audit"},
            {"to": "/notifications", "label": "Notifications"},
        ]
    if role == "WORKER":
        return [
            {"to": "/timesheets", "label": "My timesheets"},
            {"to": "/notifications", "label": "Notifications"},
        ]
    if role in {"CLIENT_REVIEWER", "TIMESHEET_APPROVER"}:
        return [
            {"to": "/timesheets", "label": "Review queue"},
            {"to": "/notifications", "label": "Notifications"},
        ]
    if role == "FINANCE_MANAGER":
        return [
            {"to": "/accounts", "label": "Accounts"},
            {"to": "/notifications", "label": "Notifications"},
        ]
    return [{"to": "/notifications", "label": "Notifications"}]


@router.get("/auth/memberships", response_model=list[MembershipTenant])
def list_memberships(
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[MembershipTenant]:
    rows = db.execute(
        select(Membership, Tenant)
        .join(Tenant, Tenant.id == Membership.tenant_id)
        .where(
            Membership.user_id == actor.user.id,
            Membership.status == MembershipStatus.ACTIVE,
            Tenant.status == TenantStatus.ACTIVE,
        )
        .order_by(Tenant.display_name.asc())
    ).all()
    return [
        MembershipTenant(
            tenant_id=tenant.id,
            tenant_slug=tenant.slug,
            tenant_name=tenant.display_name,
            role=membership.role,
            status=tenant.status.value if hasattr(tenant.status, "value") else str(tenant.status),
            permissions=sorted(membership_permissions(db, membership)),
            workforce_type=(membership.workforce_type or "CLIENT").upper(),
        )
        for membership, tenant in rows
    ]


@router.get("/t/{tenant_slug}/dashboard", response_model=DashboardSummary)
def workspace_dashboard(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> DashboardSummary:
    context = resolve_tenant(tenant_slug, actor, db)
    role = context.membership.role
    unread = db.scalar(
        select(func.count())
        .select_from(InboxNotification)
        .where(
            InboxNotification.tenant_id == context.tenant.id,
            InboxNotification.recipient_user_id == actor.user.id,
            InboxNotification.status == "UNREAD",
        )
    ) or 0

    setups = db.scalars(
        select(TimesheetSetup).where(
            TimesheetSetup.tenant_id == context.tenant.id,
            TimesheetSetup.active.is_(True),
        )
    ).all()
    if role == "WORKER":
        setups = [row for row in setups if row.employee_user_id == actor.user.id]
    elif role == "CLIENT_REVIEWER":
        setups = [row for row in setups if row.client_reviewer_user_id == actor.user.id]
    elif role == "TIMESHEET_APPROVER":
        setups = [row for row in setups if row.employer_reviewer_user_id == actor.user.id]

    setup_ids = [row.id for row in setups]
    pending = 0
    review_queue = 0
    if setup_ids:
        sheets = db.scalars(
            select(Timesheet).where(
                Timesheet.tenant_id == context.tenant.id,
                Timesheet.setup_id.in_(setup_ids),
            )
        ).all()
        pending = sum(1 for sheet in sheets if sheet.status in {"DRAFT", "REJECTED"})
        review_queue = sum(1 for sheet in sheets if sheet.status == "SUBMITTED")

    today = date.today()
    expiring_30 = _documents_expiring(db, context.tenant.id, context.membership, today, 30)
    expiring_90 = _documents_expiring(db, context.tenant.id, context.membership, today, 90)

    aging: list[AgingBucket] = []
    if role in FINANCE_ROLES or membership_is_finance(db, context.membership):
        aging = _aging_buckets(db, context.tenant.id)

    return DashboardSummary(
        tenant_slug=context.tenant.slug,
        tenant_name=context.tenant.display_name,
        role=role,
        unread_notifications=int(unread),
        pending_timesheets=pending,
        review_queue=review_queue,
        active_timesheet_setups=len(setups),
        documents_expiring_30=int(expiring_30),
        documents_expiring_90=int(expiring_90),
        invoice_aging=aging,
        quick_links=_quick_links(role),
    )


@router.get("/t/{tenant_slug}/accounts/aging")
def invoice_aging_report(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    from app.billing_api import require_finance

    context = resolve_tenant(tenant_slug, actor, db)
    require_finance(db, context.membership)
    buckets = _aging_buckets(db, context.tenant.id)
    return {
        "as_of": datetime.now(UTC).date().isoformat(),
        "currency": context.tenant.currency,
        "buckets": [bucket.model_dump() for bucket in buckets],
        "total_outstanding_minor": sum(bucket.outstanding_minor for bucket in buckets),
    }
