import uuid
from datetime import UTC, date, datetime, timedelta
from io import BytesIO

from fastapi import APIRouter, Depends, Header, HTTPException, status
from fastapi.responses import FileResponse
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.sql import Select

from app.billing_models import (
    AssignmentBillingRate,
    CreditNote,
    CreditNoteLine,
    Invoice,
    InvoiceDocument,
    InvoiceHistory,
    InvoiceLine,
    InvoiceReview,
    InvoiceSequence,
    InvoiceSettings,
    InvoiceSource,
    LegalEntity,
    Payment,
    PaymentAllocation,
    PaymentReversal,
    ProjectBillingTerms,
)
from app.billing_pdf import build_invoice_pdf
from app.billing_schemas import (
    AllocationCreate,
    BillingRateCreate,
    BillingRateRead,
    BillingTermsCreate,
    BillingTermsRead,
    CreditNoteCreate,
    CreditNoteRead,
    InvoiceDetail,
    InvoiceDraftCreate,
    InvoiceLineRead,
    InvoiceRead,
    InvoiceReviewCommand,
    InvoiceSettingsCreate,
    InvoiceSettingsRead,
    LegalEntityCreate,
    LegalEntityRead,
    PaymentCreate,
    PaymentHistoryItem,
    PaymentRead,
    ReversalCreate,
)
from app.config import Settings, get_settings
from app.database import get_db, set_tenant_context
from app.document_storage import discard_stored, resolve_document_path, validate_and_store
from app.mail import Mail, Mailer
from app.models import AuditEvent, Client, OutboxEvent
from app.security import Actor, get_actor, resolve_tenant
from app.timesheet_models import (
    Timesheet,
    TimesheetEntry,
    TimesheetSetup,
    TimesheetVersion,
)
from app.workforce_models import Document, DocumentVersion, Project, WorkerProjectAssignment

router = APIRouter(prefix="/api/v1/t/{tenant_slug}", tags=["accounts"])
from app.permissions import has_any_permission, require_any_permission

FINANCE_ROLES = {"COMPANY_ADMIN", "FINANCE_MANAGER"}


def require_finance(db, membership) -> None:
    require_any_permission(
        db,
        membership,
        ("accounts.read", "accounts.manage"),
        detail="Accounts permission required",
    )


def membership_is_finance(db, membership) -> bool:
    return has_any_permission(db, membership, ("accounts.read", "accounts.manage"))


def audit(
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


def add_history(
    db: Session,
    invoice: Invoice,
    actor_id: uuid.UUID,
    action: str,
    to_status: str,
    comment: str | None = None,
) -> None:
    db.add(
        InvoiceHistory(
            tenant_id=invoice.tenant_id,
            invoice_id=invoice.id,
            action=action,
            from_status=invoice.status,
            to_status=to_status,
            actor_id=actor_id,
            comment=comment,
        )
    )
    invoice.status = to_status
    invoice.etag += 1
    invoice.updated_at = datetime.now(UTC)


def assert_etag(invoice: Invoice, value: str | None) -> None:
    if value is None or value.strip('"') != str(invoice.etag):
        raise HTTPException(status_code=409, detail="Invoice changed; refresh and retry")


def invoice_amounts(db: Session, invoice: Invoice) -> tuple[int, int, int]:
    credited = (
        db.scalar(
            select(func.coalesce(func.sum(CreditNote.total_minor), 0)).where(
                CreditNote.invoice_id == invoice.id,
                CreditNote.tenant_id == invoice.tenant_id,
            )
        )
        or 0
    )
    allocated = (
        db.scalar(
            select(func.coalesce(func.sum(PaymentAllocation.amount_minor), 0))
            .join(Payment, PaymentAllocation.payment_id == Payment.id)
            .where(
                PaymentAllocation.invoice_id == invoice.id,
                PaymentAllocation.tenant_id == invoice.tenant_id,
                Payment.status == "POSTED",
            )
        )
        or 0
    )
    return (
        int(allocated),
        int(credited),
        max(invoice.total_minor - int(credited) - int(allocated), 0),
    )


def refresh_payment_status(db: Session, invoice: Invoice) -> None:
    if invoice.status in {"VOIDED", "CANCELED"}:
        return
    allocated, credited, outstanding = invoice_amounts(db, invoice)
    if outstanding == 0:
        invoice.status = "CREDITED" if credited >= invoice.total_minor else "PAID"
    elif allocated > 0 or credited > 0:
        invoice.status = "PARTIALLY_PAID"
    elif invoice.invoice_number:
        invoice.status = "ISSUED"


def detail(db: Session, invoice: Invoice) -> InvoiceDetail:
    lines = list(
        db.scalars(
            select(InvoiceLine)
            .where(
                InvoiceLine.invoice_id == invoice.id,
                InvoiceLine.tenant_id == invoice.tenant_id,
            )
            .order_by(InvoiceLine.description)
        ).all()
    )
    allocated, credited, outstanding = invoice_amounts(db, invoice)
    return InvoiceDetail(
        **InvoiceRead.model_validate(invoice).model_dump(),
        lines=[InvoiceLineRead.model_validate(line) for line in lines],
        allocated_minor=allocated,
        credited_minor=credited,
        outstanding_minor=outstanding,
    )


def allocate_number(
    db: Session,
    tenant_id: uuid.UUID,
    legal_entity_id: uuid.UUID,
    kind: str,
    prefix: str,
    issue_date: date,
) -> str:
    sequence = db.scalar(
        select(InvoiceSequence)
        .where(
            InvoiceSequence.tenant_id == tenant_id,
            InvoiceSequence.legal_entity_id == legal_entity_id,
            InvoiceSequence.document_kind == kind,
            InvoiceSequence.fiscal_year == issue_date.year,
        )
        .with_for_update()
    )
    if sequence is None:
        sequence = InvoiceSequence(
            tenant_id=tenant_id,
            legal_entity_id=legal_entity_id,
            document_kind=kind,
            fiscal_year=issue_date.year,
            prefix=prefix,
            next_number=1,
        )
        db.add(sequence)
        db.flush()
    number = f"{sequence.prefix}-{issue_date.year}-{sequence.next_number:06d}"
    sequence.next_number += 1
    sequence.last_issued_at = datetime.now(UTC)
    return number


def scoped_invoice_query(
    tenant_id: uuid.UUID,
    actor: Actor,
    role: str,
    *,
    db: Session | None = None,
    membership=None,
) -> Select[Invoice]:
    statement = select(Invoice).where(Invoice.tenant_id == tenant_id)
    if role == "CLIENT_REVIEWER":
        client_ids = (
            select(TimesheetSetup.client_id)
            .where(
                TimesheetSetup.tenant_id == tenant_id,
                TimesheetSetup.client_reviewer_user_id == actor.user.id,
            )
            .scalar_subquery()
        )
        statement = statement.where(
            Invoice.client_id.in_(client_ids),
            Invoice.status.in_({"ISSUED", "PARTIALLY_PAID", "PAID", "CREDITED", "VOIDED"}),
        )
    elif role in FINANCE_ROLES:
        pass
    elif db is not None and membership is not None and membership_is_finance(db, membership):
        pass
    else:
        raise HTTPException(status_code=403, detail="Invoice access required")
    return statement


@router.get("/legal-entities", response_model=list[LegalEntityRead])
def list_legal_entities(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[LegalEntity]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_finance(db, context.membership)
    return list(
        db.scalars(
            select(LegalEntity)
            .where(LegalEntity.tenant_id == context.tenant.id)
            .order_by(LegalEntity.registered_name)
        ).all()
    )


@router.post("/legal-entities", response_model=LegalEntityRead, status_code=status.HTTP_201_CREATED)
def create_legal_entity(
    tenant_slug: str,
    payload: LegalEntityCreate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> LegalEntity:
    context = resolve_tenant(tenant_slug, actor, db)
    require_finance(db, context.membership)
    entity = LegalEntity(
        tenant_id=context.tenant.id,
        created_by=actor.user.id,
        code=payload.code.upper(),
        jurisdiction=payload.jurisdiction.upper(),
        country=payload.country.upper(),
        base_currency=payload.base_currency.upper(),
        **payload.model_dump(exclude={"code", "jurisdiction", "country", "base_currency"}),
    )
    db.add(entity)
    db.flush()
    audit(db, context.tenant.id, actor.user.id, "legal_entity.create", "legal_entity", entity.id)
    try:
        db.commit()
        set_tenant_context(db, str(context.tenant.id))
        db.refresh(entity)
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(status_code=409, detail="Legal entity code already exists") from error
    return entity


@router.get("/billing-terms", response_model=list[BillingTermsRead])
def list_billing_terms(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[ProjectBillingTerms]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_finance(db, context.membership)
    return list(
        db.scalars(
            select(ProjectBillingTerms).where(ProjectBillingTerms.tenant_id == context.tenant.id)
        ).all()
    )


@router.post("/billing-terms", response_model=BillingTermsRead, status_code=status.HTTP_201_CREATED)
def create_billing_terms(
    tenant_slug: str,
    payload: BillingTermsCreate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> ProjectBillingTerms:
    context = resolve_tenant(tenant_slug, actor, db)
    require_finance(db, context.membership)
    project = db.scalar(
        select(Project).where(
            Project.id == payload.project_id,
            Project.tenant_id == context.tenant.id,
        )
    )
    entity = db.scalar(
        select(LegalEntity).where(
            LegalEntity.id == payload.legal_entity_id,
            LegalEntity.tenant_id == context.tenant.id,
            LegalEntity.status == "ACTIVE",
        )
    )
    if project is None or entity is None:
        raise HTTPException(status_code=404, detail="Project or legal entity not found")
    if payload.currency.upper() != entity.base_currency:
        raise HTTPException(status_code=422, detail="Cross-currency billing is not supported")
    terms = ProjectBillingTerms(
        tenant_id=context.tenant.id,
        client_id=project.client_id,
        created_by=actor.user.id,
        currency=payload.currency.upper(),
        **payload.model_dump(exclude={"currency"}),
    )
    db.add(terms)
    db.flush()
    audit(db, context.tenant.id, actor.user.id, "billing_terms.create", "project", project.id)
    try:
        db.commit()
        set_tenant_context(db, str(context.tenant.id))
        db.refresh(terms)
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(status_code=409, detail="Project already has billing terms") from error
    return terms


@router.get("/billing-rates", response_model=list[BillingRateRead])
def list_billing_rates(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[AssignmentBillingRate]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_finance(db, context.membership)
    return list(
        db.scalars(
            select(AssignmentBillingRate).where(
                AssignmentBillingRate.tenant_id == context.tenant.id
            )
        ).all()
    )


@router.post("/billing-rates", response_model=BillingRateRead, status_code=status.HTTP_201_CREATED)
def create_billing_rate(
    tenant_slug: str,
    payload: BillingRateCreate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> AssignmentBillingRate:
    context = resolve_tenant(tenant_slug, actor, db)
    require_finance(db, context.membership)
    assignment = db.scalar(
        select(WorkerProjectAssignment).where(
            WorkerProjectAssignment.id == payload.worker_project_assignment_id,
            WorkerProjectAssignment.tenant_id == context.tenant.id,
        )
    )
    if assignment is None:
        raise HTTPException(status_code=404, detail="Assignment not found")
    overlap = db.scalar(
        select(AssignmentBillingRate.id).where(
            AssignmentBillingRate.tenant_id == context.tenant.id,
            AssignmentBillingRate.worker_project_assignment_id == assignment.id,
            AssignmentBillingRate.rate_type == payload.rate_type,
            AssignmentBillingRate.effective_start <= (payload.effective_end or date.max),
            (AssignmentBillingRate.effective_end.is_(None))
            | (AssignmentBillingRate.effective_end >= payload.effective_start),
        )
    )
    if overlap:
        raise HTTPException(status_code=409, detail="Rate effective dates overlap")
    rate = AssignmentBillingRate(
        tenant_id=context.tenant.id,
        created_by=actor.user.id,
        currency=payload.currency.upper(),
        **payload.model_dump(exclude={"currency"}),
    )
    db.add(rate)
    db.flush()
    audit(db, context.tenant.id, actor.user.id, "billing_rate.create", "billing_rate", rate.id)
    db.commit()
    set_tenant_context(db, str(context.tenant.id))
    db.refresh(rate)
    return rate


@router.get("/invoice-settings", response_model=list[InvoiceSettingsRead])
def list_invoice_settings(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[InvoiceSettings]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_finance(db, context.membership)
    return list(
        db.scalars(
            select(InvoiceSettings).where(InvoiceSettings.tenant_id == context.tenant.id)
        ).all()
    )


@router.post(
    "/invoice-settings",
    response_model=InvoiceSettingsRead,
    status_code=status.HTTP_201_CREATED,
)
def create_invoice_settings(
    tenant_slug: str,
    payload: InvoiceSettingsCreate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> InvoiceSettings:
    context = resolve_tenant(tenant_slug, actor, db)
    require_finance(db, context.membership)
    entity = db.scalar(
        select(LegalEntity.id).where(
            LegalEntity.id == payload.legal_entity_id,
            LegalEntity.tenant_id == context.tenant.id,
        )
    )
    if not entity:
        raise HTTPException(status_code=404, detail="Legal entity not found")
    settings = InvoiceSettings(
        tenant_id=context.tenant.id,
        created_by=actor.user.id,
        **payload.model_dump(),
    )
    db.add(settings)
    db.flush()
    audit(
        db,
        context.tenant.id,
        actor.user.id,
        "invoice_settings.create",
        "invoice_settings",
        settings.id,
    )
    try:
        db.commit()
        set_tenant_context(db, str(context.tenant.id))
        db.refresh(settings)
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(status_code=409, detail="Invoice settings already exist") from error
    return settings


@router.get("/invoice-sources/eligible")
def eligible_invoice_sources(
    tenant_slug: str,
    project_id: uuid.UUID | None = None,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[dict[str, object]]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_finance(db, context.membership)
    used_versions = select(InvoiceSource.timesheet_version_id).where(
        InvoiceSource.tenant_id == context.tenant.id
    )
    statement = (
        select(TimesheetVersion, Timesheet, TimesheetSetup)
        .join(Timesheet, TimesheetVersion.timesheet_id == Timesheet.id)
        .join(TimesheetSetup, Timesheet.setup_id == TimesheetSetup.id)
        .where(
            TimesheetVersion.tenant_id == context.tenant.id,
            TimesheetVersion.state == "APPROVED",
            TimesheetVersion.id.not_in(used_versions),
        )
    )
    if project_id:
        statement = statement.where(TimesheetSetup.project_id == project_id)
    return [
        {
            "version_id": str(version.id),
            "timesheet_id": str(sheet.id),
            "version_number": version.version_number,
            "project_id": str(setup.project_id),
            "client_id": str(setup.client_id),
            "worker_id": str(setup.worker_id),
            "period_start": sheet.period_start,
            "period_end": sheet.period_end,
            "total_minutes": version.total_minutes,
        }
        for version, sheet, setup in db.execute(statement).all()
    ]


def resolve_rate(
    db: Session,
    tenant_id: uuid.UUID,
    assignment_id: uuid.UUID,
    rate_type: str,
    work_date: date,
    currency: str,
) -> AssignmentBillingRate:
    rates = list(
        db.scalars(
            select(AssignmentBillingRate).where(
                AssignmentBillingRate.tenant_id == tenant_id,
                AssignmentBillingRate.worker_project_assignment_id == assignment_id,
                AssignmentBillingRate.rate_type == rate_type,
                AssignmentBillingRate.currency == currency,
                AssignmentBillingRate.effective_start <= work_date,
                (AssignmentBillingRate.effective_end.is_(None))
                | (AssignmentBillingRate.effective_end >= work_date),
            )
        ).all()
    )
    if len(rates) != 1:
        raise HTTPException(
            status_code=422,
            detail=f"Exactly one {rate_type.lower()} rate is required for {work_date}",
        )
    return rates[0]


@router.post("/invoices/drafts", response_model=InvoiceDetail, status_code=status.HTTP_201_CREATED)
def create_invoice_draft(
    tenant_slug: str,
    payload: InvoiceDraftCreate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> InvoiceDetail:
    context = resolve_tenant(tenant_slug, actor, db)
    require_finance(db, context.membership)
    terms = db.scalar(
        select(ProjectBillingTerms).where(
            ProjectBillingTerms.tenant_id == context.tenant.id,
            ProjectBillingTerms.project_id == payload.project_id,
            ProjectBillingTerms.legal_entity_id == payload.legal_entity_id,
        )
    )
    if terms is None:
        raise HTTPException(status_code=422, detail="Project billing terms are required")
    selected = db.execute(
        select(TimesheetVersion, Timesheet, TimesheetSetup)
        .join(Timesheet, TimesheetVersion.timesheet_id == Timesheet.id)
        .join(TimesheetSetup, Timesheet.setup_id == TimesheetSetup.id)
        .where(
            TimesheetVersion.id.in_(payload.timesheet_version_ids),
            TimesheetVersion.tenant_id == context.tenant.id,
            TimesheetVersion.state == "APPROVED",
            TimesheetSetup.project_id == payload.project_id,
            TimesheetSetup.client_id == terms.client_id,
        )
    ).all()
    if len(selected) != len(set(payload.timesheet_version_ids)):
        raise HTTPException(
            status_code=422, detail="All sources must be approved and in one project"
        )
    invoice = Invoice(
        tenant_id=context.tenant.id,
        legal_entity_id=terms.legal_entity_id,
        client_id=terms.client_id,
        project_id=terms.project_id,
        currency=terms.currency,
        recipient_email=terms.billing_recipient_email,
        purchase_order_reference=terms.purchase_order_reference,
        subtotal_minor=0,
        tax_minor=0,
        adjustment_minor=payload.adjustment_minor,
        adjustment_reason=payload.adjustment_reason,
        total_minor=0,
        created_by=actor.user.id,
    )
    db.add(invoice)
    db.flush()
    source_rows: list[tuple[InvoiceLine, TimesheetEntry, AssignmentBillingRate, str, int]] = []
    subtotal = 0
    tax_total = 0
    for version, sheet, setup in selected:
        entries = db.scalars(
            select(TimesheetEntry).where(
                TimesheetEntry.version_id == version.id,
                TimesheetEntry.tenant_id == context.tenant.id,
            )
        ).all()
        grouped: dict[tuple[str, uuid.UUID], tuple[int, AssignmentBillingRate]] = {}
        pending_sources: list[tuple[TimesheetEntry, AssignmentBillingRate, str, int]] = []
        for entry in entries:
            for rate_type, minutes in (
                ("REGULAR", entry.regular_minutes),
                ("OVERTIME", entry.overtime_minutes),
                ("OTHER", entry.other_minutes),
            ):
                if minutes <= 0:
                    continue
                rate = resolve_rate(
                    db,
                    context.tenant.id,
                    setup.worker_project_assignment_id,
                    rate_type,
                    entry.work_date,
                    terms.currency,
                )
                key = (rate_type, rate.id)
                prior = grouped.get(key, (0, rate))
                grouped[key] = (prior[0] + minutes, rate)
                pending_sources.append((entry, rate, rate_type, minutes))
        line_by_key: dict[tuple[str, uuid.UUID], InvoiceLine] = {}
        for key, (minutes, rate) in grouped.items():
            net = (minutes * rate.amount_minor + 30) // 60
            tax = (net * terms.tax_rate_basis_points + 5000) // 10000
            line = InvoiceLine(
                tenant_id=context.tenant.id,
                invoice_id=invoice.id,
                description=(
                    f"{key[0].title()} time · {sheet.period_start}–{sheet.period_end} "
                    f"· timesheet v{version.version_number}"
                ),
                rate_type=key[0],
                quantity_minutes=minutes,
                unit_rate_minor=rate.amount_minor,
                net_minor=net,
                tax_rate_basis_points=terms.tax_rate_basis_points,
                tax_minor=tax,
                gross_minor=net + tax,
            )
            db.add(line)
            db.flush()
            line_by_key[key] = line
            subtotal += net
            tax_total += tax
        for entry, rate, rate_type, minutes in pending_sources:
            source_rows.append((line_by_key[(rate_type, rate.id)], entry, rate, rate_type, minutes))
    invoice.subtotal_minor = subtotal
    invoice.tax_minor = tax_total
    invoice.total_minor = subtotal + tax_total + payload.adjustment_minor
    if invoice.total_minor <= 0:
        raise HTTPException(status_code=422, detail="Invoice total must be positive")
    for line, entry, rate, rate_type, minutes in source_rows:
        db.add(
            InvoiceSource(
                tenant_id=context.tenant.id,
                invoice_line_id=line.id,
                timesheet_version_id=entry.version_id,
                timesheet_entry_id=entry.id,
                billing_rate_id=rate.id,
                rate_type=rate_type,
                minutes=minutes,
            )
        )
    add_history(db, invoice, actor.user.id, "DRAFT_CREATED", "DRAFT")
    audit(db, context.tenant.id, actor.user.id, "invoice.draft.create", "invoice", invoice.id)
    try:
        db.commit()
        set_tenant_context(db, str(context.tenant.id))
        db.refresh(invoice)
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=409, detail="Timesheet source is already invoiced"
        ) from error
    return detail(db, invoice)


@router.get("/invoices", response_model=list[InvoiceRead])
def list_invoices(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[Invoice]:
    context = resolve_tenant(tenant_slug, actor, db)
    return list(
        db.scalars(
            scoped_invoice_query(
                context.tenant.id,
                actor,
                context.membership.role,
                db=db,
                membership=context.membership,
            ).order_by(
                Invoice.created_at.desc()
            )
        ).all()
    )


@router.get("/invoices/{invoice_id}", response_model=InvoiceDetail)
def read_invoice(
    tenant_slug: str,
    invoice_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> InvoiceDetail:
    context = resolve_tenant(tenant_slug, actor, db)
    invoice = db.scalar(
        scoped_invoice_query(context.tenant.id, actor, context.membership.role, db=db, membership=context.membership).where(
            Invoice.id == invoice_id
        )
    )
    if invoice is None:
        raise HTTPException(status_code=404, detail="Invoice not found")
    return detail(db, invoice)


@router.post("/invoices/{invoice_id}/submit-review", response_model=InvoiceDetail)
def submit_invoice_review(
    tenant_slug: str,
    invoice_id: uuid.UUID,
    if_match: str | None = Header(default=None, alias="If-Match"),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> InvoiceDetail:
    context = resolve_tenant(tenant_slug, actor, db)
    require_finance(db, context.membership)
    invoice = db.scalar(
        select(Invoice).where(
            Invoice.id == invoice_id,
            Invoice.tenant_id == context.tenant.id,
        )
    )
    if invoice is None or invoice.status != "DRAFT":
        raise HTTPException(status_code=409, detail="Invoice draft is required")
    assert_etag(invoice, if_match)
    add_history(db, invoice, actor.user.id, "SUBMIT_REVIEW", "PENDING_REVIEW")
    audit(db, context.tenant.id, actor.user.id, "invoice.review.submit", "invoice", invoice.id)
    db.commit()
    set_tenant_context(db, str(context.tenant.id))
    db.refresh(invoice)
    return detail(db, invoice)


@router.post("/invoices/{invoice_id}/review", response_model=InvoiceDetail)
def review_invoice(
    tenant_slug: str,
    invoice_id: uuid.UUID,
    payload: InvoiceReviewCommand,
    if_match: str | None = Header(default=None, alias="If-Match"),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> InvoiceDetail:
    context = resolve_tenant(tenant_slug, actor, db)
    require_finance(db, context.membership)
    invoice = db.scalar(
        select(Invoice).where(
            Invoice.id == invoice_id,
            Invoice.tenant_id == context.tenant.id,
        )
    )
    if invoice is None or invoice.status != "PENDING_REVIEW":
        raise HTTPException(status_code=409, detail="Invoice is not awaiting review")
    assert_etag(invoice, if_match)
    decision = "APPROVED" if payload.decision == "APPROVE" else "REJECTED"
    db.add(
        InvoiceReview(
            tenant_id=context.tenant.id,
            invoice_id=invoice.id,
            reviewer_id=actor.user.id,
            decision=decision,
            comment=payload.comment,
        )
    )
    target = "APPROVED_FOR_ISSUE" if decision == "APPROVED" else "DRAFT"
    add_history(db, invoice, actor.user.id, f"REVIEW_{decision}", target, payload.comment)
    audit(
        db,
        context.tenant.id,
        actor.user.id,
        f"invoice.review.{decision.lower()}",
        "invoice",
        invoice.id,
        payload.comment,
    )
    db.commit()
    set_tenant_context(db, str(context.tenant.id))
    db.refresh(invoice)
    return detail(db, invoice)


def pdf_lines(
    invoice: Invoice,
    entity: LegalEntity,
    client: Client,
    lines: list[InvoiceLine],
) -> list[str]:
    values = [
        f"INVOICE {invoice.invoice_number}",
        entity.registered_name,
        f"Bill to: {client.legal_name}",
        f"Issue: {invoice.issue_date}  Due: {invoice.due_date}",
        f"Currency: {invoice.currency}",
        "",
    ]
    values.extend(
        f"{line.description}: {line.quantity_minutes / 60:.2f}h "
        f"@ {line.unit_rate_minor / 100:.2f} = {line.gross_minor / 100:.2f}"
        for line in lines
    )
    values.extend(
        [
            f"Subtotal: {invoice.subtotal_minor / 100:.2f}",
            f"Tax: {invoice.tax_minor / 100:.2f}",
            f"Adjustment: {invoice.adjustment_minor / 100:.2f}",
            f"Total: {invoice.total_minor / 100:.2f} {invoice.currency}",
        ]
    )
    return values


@router.post("/invoices/{invoice_id}/issue", response_model=InvoiceDetail)
def issue_invoice(
    tenant_slug: str,
    invoice_id: uuid.UUID,
    if_match: str | None = Header(default=None, alias="If-Match"),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> InvoiceDetail:
    context = resolve_tenant(tenant_slug, actor, db)
    require_finance(db, context.membership)
    invoice = db.scalar(
        select(Invoice)
        .where(
            Invoice.id == invoice_id,
            Invoice.tenant_id == context.tenant.id,
        )
        .with_for_update()
    )
    if invoice is None or invoice.status != "APPROVED_FOR_ISSUE":
        raise HTTPException(status_code=409, detail="Approved invoice is required")
    assert_etag(invoice, if_match)
    entity = db.get(LegalEntity, invoice.legal_entity_id)
    client = db.get(Client, invoice.client_id)
    invoice_settings = db.scalar(
        select(InvoiceSettings).where(
            InvoiceSettings.tenant_id == context.tenant.id,
            InvoiceSettings.legal_entity_id == invoice.legal_entity_id,
        )
    )
    if entity is None or client is None or invoice_settings is None:
        raise HTTPException(status_code=422, detail="Invoice configuration is incomplete")
    today = date.today()
    invoice.invoice_number = allocate_number(
        db,
        context.tenant.id,
        entity.id,
        "INVOICE",
        invoice_settings.invoice_prefix,
        today,
    )
    terms = db.scalar(
        select(ProjectBillingTerms).where(
            ProjectBillingTerms.tenant_id == context.tenant.id,
            ProjectBillingTerms.project_id == invoice.project_id,
        )
    )
    assert terms is not None
    invoice.issue_date = today
    invoice.due_date = today + timedelta(days=terms.payment_terms_days)
    lines = list(
        db.scalars(
            select(InvoiceLine).where(
                InvoiceLine.invoice_id == invoice.id,
                InvoiceLine.tenant_id == context.tenant.id,
            )
        ).all()
    )
    invoice.snapshot = {
        "invoice_number": invoice.invoice_number,
        "legal_entity": {
            "name": entity.registered_name,
            "registration_number": entity.registration_number,
            "tax_identifier": entity.tax_identifier,
            "address": entity.address_line1,
        },
        "client": {"name": client.legal_name, "id": str(client.id)},
        "currency": invoice.currency,
        "payment_terms_days": terms.payment_terms_days,
        "bank_instructions": invoice_settings.bank_instructions,
        "lines": [
            {
                "description": line.description,
                "minutes": line.quantity_minutes,
                "rate_minor": line.unit_rate_minor,
                "net_minor": line.net_minor,
                "tax_minor": line.tax_minor,
                "gross_minor": line.gross_minor,
            }
            for line in lines
        ],
        "total_minor": invoice.total_minor,
    }
    pdf = build_invoice_pdf(pdf_lines(invoice, entity, client, lines))
    document_id = uuid.uuid4()
    stored = validate_and_store(
        BytesIO(pdf),
        f"{invoice.invoice_number}.pdf",
        context.tenant.id,
        document_id,
        settings,
    )
    document = Document(
        id=document_id,
        tenant_id=context.tenant.id,
        document_type="INVOICE_PDF",
        status="VERIFIED",
        object_key=stored.object_key,
        original_filename=f"{invoice.invoice_number}.pdf",
        safe_filename=stored.safe_filename,
        detected_mime=stored.detected_mime,
        byte_size=stored.byte_size,
        checksum_sha256=stored.checksum_sha256,
        uploaded_by=actor.user.id,
        title=f"Invoice {invoice.invoice_number}",
        metadata_json={"invoice_id": str(invoice.id)},
        updated_at=datetime.now(UTC),
    )
    version = DocumentVersion(
        tenant_id=context.tenant.id,
        document_id=document.id,
        version_number=1,
        object_key=stored.object_key,
        original_filename=document.original_filename,
        safe_filename=document.safe_filename,
        detected_mime=document.detected_mime,
        byte_size=document.byte_size,
        checksum_sha256=document.checksum_sha256,
        uploaded_by=actor.user.id,
    )
    try:
        db.add(document)
        db.flush()
        db.add(version)
        db.flush()
        document.current_version_id = version.id
        db.add(
            InvoiceDocument(
                document_id=document.id,
                tenant_id=context.tenant.id,
                invoice_id=invoice.id,
            )
        )
        invoice.issued_by = actor.user.id
        invoice.issued_at = datetime.now(UTC)
        add_history(db, invoice, actor.user.id, "ISSUE", "ISSUED")
        source_versions = db.scalars(
            select(InvoiceSource.timesheet_version_id)
            .join(InvoiceLine, InvoiceSource.invoice_line_id == InvoiceLine.id)
            .where(InvoiceLine.invoice_id == invoice.id)
            .distinct()
        ).all()
        sheets = db.scalars(
            select(Timesheet)
            .join(TimesheetVersion, TimesheetVersion.timesheet_id == Timesheet.id)
            .where(TimesheetVersion.id.in_(source_versions))
        ).all()
        for sheet in sheets:
            sheet.status = "INVOICED"
        audit(db, context.tenant.id, actor.user.id, "invoice.issue", "invoice", invoice.id)
        db.commit()
        set_tenant_context(db, str(context.tenant.id))
        db.refresh(invoice)
    except Exception:
        db.rollback()
        discard_stored(stored, settings)
        raise
    return detail(db, invoice)


@router.post("/invoices/{invoice_id}/send", response_model=InvoiceDetail)
def send_invoice(
    tenant_slug: str,
    invoice_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> InvoiceDetail:
    context = resolve_tenant(tenant_slug, actor, db)
    require_finance(db, context.membership)
    invoice = db.scalar(
        select(Invoice).where(
            Invoice.id == invoice_id,
            Invoice.tenant_id == context.tenant.id,
        )
    )
    if invoice is None or not invoice.invoice_number:
        raise HTTPException(status_code=409, detail="Issued invoice is required")
    key = f"invoice-send:{invoice.id}:{invoice.etag}"
    event = OutboxEvent(
        tenant_id=context.tenant.id,
        event_type="invoice.issued",
        payload={"invoice_id": str(invoice.id), "recipient": invoice.recipient_email},
        deduplication_key=key,
    )
    db.add(event)
    add_history(db, invoice, actor.user.id, "SEND", invoice.status)
    audit(db, context.tenant.id, actor.user.id, "invoice.send", "invoice", invoice.id)
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(status_code=409, detail="Invoice was already sent") from error
    preview = Mailer(settings).send(
        Mail(
            recipient=invoice.recipient_email,
            subject=f"Invoice {invoice.invoice_number}",
            text=(
                f"Invoice {invoice.invoice_number} for {invoice.total_minor / 100:.2f} "
                f"{invoice.currency} is available in your secure portal:\n\n"
                f"{settings.frontend_url}/accounts/invoices/{invoice.id}\n"
            ),
        )
    )
    set_tenant_context(db, str(context.tenant.id))
    event.processed_at = datetime.now(UTC)
    event.payload = {**event.payload, "local_preview": preview or ""}
    db.commit()
    set_tenant_context(db, str(context.tenant.id))
    db.refresh(invoice)
    return detail(db, invoice)


@router.get("/invoices/{invoice_id}/artifact")
def download_invoice_artifact(
    tenant_slug: str,
    invoice_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    context = resolve_tenant(tenant_slug, actor, db)
    invoice = db.scalar(
        scoped_invoice_query(context.tenant.id, actor, context.membership.role, db=db, membership=context.membership).where(
            Invoice.id == invoice_id
        )
    )
    if invoice is None:
        raise HTTPException(status_code=404, detail="Invoice not found")
    document = db.scalar(
        select(Document)
        .join(InvoiceDocument, Document.id == InvoiceDocument.document_id)
        .where(
            InvoiceDocument.invoice_id == invoice.id,
            InvoiceDocument.tenant_id == context.tenant.id,
        )
    )
    if document is None:
        raise HTTPException(status_code=404, detail="Invoice artifact not found")
    path = resolve_document_path(document.object_key, settings)
    audit(
        db,
        context.tenant.id,
        actor.user.id,
        "invoice.artifact.download",
        "document",
        document.id,
    )
    db.commit()
    return FileResponse(path, media_type="application/pdf", filename=document.safe_filename)


@router.get("/invoices/{invoice_id}/history")
def invoice_history(
    tenant_slug: str,
    invoice_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[dict[str, object]]:
    context = resolve_tenant(tenant_slug, actor, db)
    invoice = db.scalar(
        scoped_invoice_query(context.tenant.id, actor, context.membership.role, db=db, membership=context.membership).where(
            Invoice.id == invoice_id
        )
    )
    if invoice is None:
        raise HTTPException(status_code=404, detail="Invoice not found")
    rows = db.scalars(
        select(InvoiceHistory)
        .where(
            InvoiceHistory.invoice_id == invoice.id,
            InvoiceHistory.tenant_id == context.tenant.id,
        )
        .order_by(InvoiceHistory.created_at)
    ).all()
    return [
        {
            "action": row.action,
            "from_status": row.from_status,
            "to_status": row.to_status,
            "comment": row.comment,
            "created_at": row.created_at,
        }
        for row in rows
    ]


@router.post(
    "/invoices/{invoice_id}/credit-notes",
    response_model=CreditNoteRead,
    status_code=status.HTTP_201_CREATED,
)
def create_credit_note(
    tenant_slug: str,
    invoice_id: uuid.UUID,
    payload: CreditNoteCreate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> CreditNote:
    context = resolve_tenant(tenant_slug, actor, db)
    require_finance(db, context.membership)
    invoice = db.scalar(
        select(Invoice)
        .where(
            Invoice.id == invoice_id,
            Invoice.tenant_id == context.tenant.id,
        )
        .with_for_update()
    )
    if invoice is None or not invoice.invoice_number:
        raise HTTPException(status_code=409, detail="Issued invoice is required")
    if payload.invoice_line_id is not None and not db.scalar(
        select(InvoiceLine.id).where(
            InvoiceLine.id == payload.invoice_line_id,
            InvoiceLine.invoice_id == invoice.id,
            InvoiceLine.tenant_id == context.tenant.id,
        )
    ):
        raise HTTPException(status_code=422, detail="Invoice line does not belong to invoice")
    _, _, outstanding = invoice_amounts(db, invoice)
    total = payload.net_minor + payload.tax_minor
    if total > outstanding:
        raise HTTPException(status_code=422, detail="Credit exceeds outstanding balance")
    invoice_settings = db.scalar(
        select(InvoiceSettings).where(
            InvoiceSettings.tenant_id == context.tenant.id,
            InvoiceSettings.legal_entity_id == invoice.legal_entity_id,
        )
    )
    assert invoice_settings is not None
    today = date.today()
    number = allocate_number(
        db,
        context.tenant.id,
        invoice.legal_entity_id,
        "CREDIT_NOTE",
        invoice_settings.credit_prefix,
        today,
    )
    credit = CreditNote(
        tenant_id=context.tenant.id,
        invoice_id=invoice.id,
        credit_number=number,
        reason=payload.reason,
        net_minor=payload.net_minor,
        tax_minor=payload.tax_minor,
        total_minor=total,
        snapshot={
            "invoice_number": invoice.invoice_number,
            "currency": invoice.currency,
            "reason": payload.reason,
            "net_minor": payload.net_minor,
            "tax_minor": payload.tax_minor,
            "total_minor": total,
        },
        issued_by=actor.user.id,
    )
    db.add(credit)
    db.flush()
    db.add(
        CreditNoteLine(
            tenant_id=context.tenant.id,
            credit_note_id=credit.id,
            invoice_line_id=payload.invoice_line_id,
            description=payload.reason,
            net_minor=payload.net_minor,
            tax_minor=payload.tax_minor,
            total_minor=total,
        )
    )
    add_history(db, invoice, actor.user.id, "CREDIT_NOTE", invoice.status, payload.reason)
    refresh_payment_status(db, invoice)
    audit(db, context.tenant.id, actor.user.id, "credit_note.issue", "credit_note", credit.id)
    db.commit()
    set_tenant_context(db, str(context.tenant.id))
    db.refresh(credit)
    return credit


@router.get("/invoices/{invoice_id}/credit-notes", response_model=list[CreditNoteRead])
def list_credit_notes(
    tenant_slug: str,
    invoice_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[CreditNote]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_finance(db, context.membership)
    return list(
        db.scalars(
            select(CreditNote).where(
                CreditNote.invoice_id == invoice_id,
                CreditNote.tenant_id == context.tenant.id,
            )
        ).all()
    )


@router.post("/payments", response_model=PaymentRead, status_code=status.HTTP_201_CREATED)
def create_payment(
    tenant_slug: str,
    payload: PaymentCreate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> Payment:
    context = resolve_tenant(tenant_slug, actor, db)
    require_finance(db, context.membership)
    if not db.scalar(
        select(Client.id).where(
            Client.id == payload.client_id,
            Client.tenant_id == context.tenant.id,
        )
    ):
        raise HTTPException(status_code=404, detail="Client not found")
    payment = Payment(
        tenant_id=context.tenant.id,
        currency=payload.currency.upper(),
        recorded_by=actor.user.id,
        **payload.model_dump(exclude={"currency"}),
    )
    db.add(payment)
    db.flush()
    audit(db, context.tenant.id, actor.user.id, "payment.post", "payment", payment.id)
    db.commit()
    set_tenant_context(db, str(context.tenant.id))
    db.refresh(payment)
    return payment


@router.get("/payments", response_model=list[PaymentRead])
def list_payments(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[Payment]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_finance(db, context.membership)
    return list(
        db.scalars(
            select(Payment)
            .where(Payment.tenant_id == context.tenant.id)
            .order_by(Payment.received_date.desc())
        ).all()
    )


@router.post("/payments/{payment_id}/allocations", response_model=PaymentHistoryItem)
def allocate_payment(
    tenant_slug: str,
    payment_id: uuid.UUID,
    payload: AllocationCreate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> PaymentHistoryItem:
    context = resolve_tenant(tenant_slug, actor, db)
    require_finance(db, context.membership)
    payment = db.scalar(
        select(Payment)
        .where(
            Payment.id == payment_id,
            Payment.tenant_id == context.tenant.id,
        )
        .with_for_update()
    )
    if payment is None or payment.status != "POSTED":
        raise HTTPException(status_code=409, detail="Posted payment is required")
    invoice_ids = sorted({item.invoice_id for item in payload.allocations}, key=str)
    invoices = list(
        db.scalars(
            select(Invoice)
            .where(
                Invoice.id.in_(invoice_ids),
                Invoice.tenant_id == context.tenant.id,
            )
            .order_by(Invoice.id)
            .with_for_update()
        ).all()
    )
    if len(invoices) != len(invoice_ids):
        raise HTTPException(status_code=404, detail="Invoice not found")
    existing_total = (
        db.scalar(
            select(func.coalesce(func.sum(PaymentAllocation.amount_minor), 0)).where(
                PaymentAllocation.payment_id == payment.id,
                PaymentAllocation.tenant_id == context.tenant.id,
            )
        )
        or 0
    )
    requested_total = sum(item.amount_minor for item in payload.allocations)
    if int(existing_total) + requested_total > payment.amount_minor:
        raise HTTPException(status_code=422, detail="Allocations exceed payment amount")
    by_id = {invoice.id: invoice for invoice in invoices}
    for item in payload.allocations:
        invoice = by_id[item.invoice_id]
        if invoice.client_id != payment.client_id or invoice.currency != payment.currency:
            raise HTTPException(status_code=422, detail="Payment and invoice scope must match")
        _, _, outstanding = invoice_amounts(db, invoice)
        if item.amount_minor > outstanding:
            raise HTTPException(status_code=422, detail="Allocation exceeds invoice balance")
        db.add(
            PaymentAllocation(
                tenant_id=context.tenant.id,
                payment_id=payment.id,
                invoice_id=invoice.id,
                amount_minor=item.amount_minor,
                allocated_by=actor.user.id,
            )
        )
    db.flush()
    for invoice in invoices:
        refresh_payment_status(db, invoice)
    audit(
        db,
        context.tenant.id,
        actor.user.id,
        "payment.allocate",
        "payment",
        payment.id,
    )
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(status_code=409, detail="Payment allocation already exists") from error
    set_tenant_context(db, str(context.tenant.id))
    return payment_history_item(db, payment)


def payment_history_item(db: Session, payment: Payment) -> PaymentHistoryItem:
    allocations = list(
        db.scalars(
            select(PaymentAllocation).where(
                PaymentAllocation.payment_id == payment.id,
                PaymentAllocation.tenant_id == payment.tenant_id,
            )
        ).all()
    )
    reversal = db.scalar(
        select(PaymentReversal).where(
            PaymentReversal.payment_id == payment.id,
            PaymentReversal.tenant_id == payment.tenant_id,
        )
    )
    allocated = sum(item.amount_minor for item in allocations) if payment.status == "POSTED" else 0
    return PaymentHistoryItem(
        payment=PaymentRead.model_validate(payment),
        allocated_minor=allocated,
        remaining_minor=payment.amount_minor - allocated if payment.status == "POSTED" else 0,
        allocations=[
            {
                "id": str(item.id),
                "invoice_id": str(item.invoice_id),
                "amount_minor": item.amount_minor,
                "allocated_at": item.allocated_at,
            }
            for item in allocations
        ],
        reversal=(
            {
                "id": str(reversal.id),
                "reason": reversal.reason,
                "reversed_at": reversal.reversed_at,
            }
            if reversal
            else None
        ),
    )


@router.get("/payments/history", response_model=list[PaymentHistoryItem])
def payment_history(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[PaymentHistoryItem]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_finance(db, context.membership)
    payments = db.scalars(
        select(Payment)
        .where(Payment.tenant_id == context.tenant.id)
        .order_by(Payment.recorded_at.desc())
    ).all()
    return [payment_history_item(db, payment) for payment in payments]


@router.post("/payments/{payment_id}/reverse", response_model=PaymentHistoryItem)
def reverse_payment(
    tenant_slug: str,
    payment_id: uuid.UUID,
    payload: ReversalCreate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> PaymentHistoryItem:
    context = resolve_tenant(tenant_slug, actor, db)
    require_finance(db, context.membership)
    payment = db.scalar(
        select(Payment)
        .where(
            Payment.id == payment_id,
            Payment.tenant_id == context.tenant.id,
        )
        .with_for_update()
    )
    if payment is None or payment.status != "POSTED":
        raise HTTPException(status_code=409, detail="Posted payment is required")
    allocations = db.scalars(
        select(PaymentAllocation)
        .where(
            PaymentAllocation.payment_id == payment.id,
            PaymentAllocation.tenant_id == context.tenant.id,
        )
        .order_by(PaymentAllocation.invoice_id)
        .with_for_update()
    ).all()
    invoices = list(
        db.scalars(
            select(Invoice)
            .where(
                Invoice.id.in_([item.invoice_id for item in allocations]),
                Invoice.tenant_id == context.tenant.id,
            )
            .order_by(Invoice.id)
            .with_for_update()
        ).all()
    )
    payment.status = "REVERSED"
    reversal = PaymentReversal(
        tenant_id=context.tenant.id,
        payment_id=payment.id,
        reason=payload.reason,
        reversed_by=actor.user.id,
    )
    db.add(reversal)
    db.flush()
    for invoice in invoices:
        refresh_payment_status(db, invoice)
    audit(
        db,
        context.tenant.id,
        actor.user.id,
        "payment.reverse",
        "payment",
        payment.id,
        payload.reason,
    )
    db.commit()
    set_tenant_context(db, str(context.tenant.id))
    return payment_history_item(db, payment)


@router.get("/accounts/outstanding")
def outstanding_balances(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[dict[str, object]]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_finance(db, context.membership)
    invoices = db.scalars(
        select(Invoice).where(
            Invoice.tenant_id == context.tenant.id,
            Invoice.invoice_number.is_not(None),
            Invoice.status.not_in({"VOIDED", "CANCELED"}),
        )
    ).all()
    return [
        {
            "invoice_id": str(invoice.id),
            "invoice_number": invoice.invoice_number,
            "client_id": str(invoice.client_id),
            "currency": invoice.currency,
            "total_minor": invoice.total_minor,
            "allocated_minor": amounts[0],
            "credited_minor": amounts[1],
            "outstanding_minor": amounts[2],
            "due_date": invoice.due_date,
        }
        for invoice in invoices
        if (amounts := invoice_amounts(db, invoice))[2] > 0
    ]
