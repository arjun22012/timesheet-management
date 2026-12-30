import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db
from app.document_storage import discard_stored, resolve_document_path, validate_and_store
from app.models import AuditEvent, Client, Implementation, Vendor
from app.party_link_service import sync_project_primary_parties
from app.security import Actor, get_actor, resolve_tenant
from app.services import claim_idempotency_key
from app.workforce_models import (
    Document,
    DocumentExtraction,
    DocumentVersion,
    EntityMapping,
    Project,
    ProjectDocument,
    ProjectPartyLink,
    Worker,
    WorkerDocument,
    WorkerPrivateDetails,
    WorkerProjectAssignment,
)
from app.billing_models import (
    AssignmentBillingRate,
    CreditNote,
    CreditNoteLine,
    Invoice,
    InvoiceDocument,
    InvoiceHistory,
    InvoiceLine,
    InvoiceReview,
    InvoiceSource,
    PaymentAllocation,
    ProjectBillingTerms,
)
from app.timesheet_models import (
    Timesheet,
    TimesheetEntry,
    TimesheetNotification,
    TimesheetReview,
    TimesheetSetup,
    TimesheetVersion,
    TimesheetVersionDocument,
)
from pydantic import BaseModel, Field

from app.workforce_schemas import (
    ConsultantProfileRead,
    DocumentRead,
    DocumentUploadResult,
    ExtractionConfirm,
    ExtractionRead,
    ProjectCreate,
    ProjectDeleteImpact,
    ProjectRead,
    ProjectUpdate,
    StoredDocumentList,
    StoredDocumentRead,
    WorkerAssignmentCreate,
    WorkerAssignmentDeleteImpact,
    WorkerAssignmentRead,
    WorkerAssignmentUpdate,
    WorkerCreate,
    WorkerPrivateRead,
    WorkerRead,
    WorkerUpdate,
)

router = APIRouter(prefix="/api/v1/t/{tenant_slug}", tags=["workforce and projects"])
from app.identity_access import is_own_worker, require_identity_document_access
from app.permissions import (
    IDENTITY_DOCUMENT_TYPES,
    can_read_private_details,
    require_any_permission,
    require_permission,
    require_private_details,
)


def require_role(db, membership, permission: str, detail: str) -> None:
    require_permission(db, membership, permission, detail=detail)


def require_roles(db, membership, permissions, detail: str) -> None:
    require_any_permission(db, membership, permissions, detail=detail)


def commit_or_conflict(db: Session, resource: object) -> None:
    try:
        db.commit()
        db.refresh(resource)
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=409, detail="Duplicate or invalid tenant relationship"
        ) from error


@router.get("/me/consultant-profile", response_model=ConsultantProfileRead)
def get_my_consultant_profile(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> ConsultantProfileRead:
    """Return the signed-in user's workforce row + mailing address (no passport/visa)."""
    context = resolve_tenant(tenant_slug, actor, db)
    email = (actor.user.email or "").strip().lower()
    if not email:
        return ConsultantProfileRead(linked=False)

    worker = db.scalar(
        select(Worker).where(
            Worker.tenant_id == context.tenant.id,
            func.lower(Worker.work_email) == email,
        )
    )
    if worker is None:
        return ConsultantProfileRead(
            linked=False,
            work_email=actor.user.email,
        )

    private = db.scalar(
        select(WorkerPrivateDetails).where(
            WorkerPrivateDetails.worker_id == worker.id,
            WorkerPrivateDetails.tenant_id == context.tenant.id,
        )
    )
    return ConsultantProfileRead(
        linked=True,
        employee_number=worker.employee_number,
        legal_first_name=worker.legal_first_name,
        legal_last_name=worker.legal_last_name,
        preferred_name=worker.preferred_name,
        work_email=worker.work_email,
        phone=worker.phone,
        status=worker.status,
        address_line1=private.address_line1 if private else None,
        address_line2=private.address_line2 if private else None,
        city=private.city if private else None,
        region=private.region if private else None,
        postal_code=private.postal_code if private else None,
        country=private.country if private else None,
    )


class NotSetUpRead(BaseModel):
    membership_id: uuid.UUID
    display_name: str
    email: str
    workforce_type: str
    employee_number: str
    legal_first_name: str
    legal_last_name: str
    preferred_name: str | None
    phone: str | None
    address_line1: str | None = None
    address_line2: str | None = None
    city: str | None = None
    region: str | None = None
    postal_code: str | None = None
    country: str | None = None
    address_hidden: bool = False
    missing: list[str]


class SetUpRequest(BaseModel):
    employee_number: str | None = Field(default=None, min_length=2, max_length=30)


@router.get("/workers/not-set-up", response_model=list[NotSetUpRead])
def list_not_set_up(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[NotSetUpRead]:
    from app.models import Membership, MembershipStatus, User
    from app.permissions import can_read_private_details
    from app.worker_onboarding import (
        copied_details,
        is_employee_membership,
        next_employee_number,
        worker_for_email,
    )

    context = resolve_tenant(tenant_slug, actor, db)
    require_roles(
        db,
        context.membership,
        ("workforce.read", "workforce.manage"),
        "Worker read required",
    )
    hide_address = not can_read_private_details(db, context.membership)
    rows = db.execute(
        select(Membership, User)
        .join(User, User.id == Membership.user_id)
        .where(
            Membership.tenant_id == context.tenant.id,
            Membership.status == MembershipStatus.ACTIVE,
        )
        .order_by(User.display_name, User.email)
    ).all()
    result: list[NotSetUpRead] = []
    suggested = next_employee_number(db, context.tenant.id)
    next_index = int(suggested.split("-", 1)[1])
    for membership, user in rows:
        if not is_employee_membership(db, membership):
            continue
        if worker_for_email(db, context.tenant.id, user.email) is not None:
            continue
        details = copied_details(db, membership, user)
        missing = ["Employee record"]
        address_ready = (
            details["address_line1"]
            and details["city"]
            and details["postal_code"]
            and details["country"]
        )
        if not address_ready:
            missing.append("Address")
        missing.extend(["Passport", "Visa"])
        item = NotSetUpRead(
            membership_id=membership.id,
            display_name=user.display_name,
            email=user.email,
            workforce_type=(membership.workforce_type or "CLIENT").upper(),
            employee_number=f"EMP-{next_index:04d}",
            legal_first_name=str(details["legal_first_name"]),
            legal_last_name=str(details["legal_last_name"]),
            preferred_name=details["preferred_name"],
            phone=details["phone"],
            missing=missing,
        )
        if hide_address:
            item.address_hidden = True
        else:
            item.address_line1 = str(details["address_line1"] or "") or None
            item.address_line2 = details["address_line2"]
            item.city = str(details["city"] or "") or None
            item.region = details["region"]
            item.postal_code = str(details["postal_code"] or "") or None
            item.country = str(details["country"] or "") or None
        result.append(item)
        next_index += 1
    return result


@router.post("/workers/not-set-up/{membership_id}", response_model=WorkerRead)
def set_up_worker(
    tenant_slug: str,
    membership_id: uuid.UUID,
    payload: SetUpRequest,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> Worker:
    from app.models import Membership, MembershipStatus
    from app.worker_onboarding import ensure_worker_for_membership, is_employee_membership
    from app.workforce_schemas import CODE_PATTERN

    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "workforce.manage", "Worker create required")
    membership = db.scalar(
        select(Membership).where(
            Membership.id == membership_id,
            Membership.tenant_id == context.tenant.id,
        )
    )
    if membership is None or membership.status != MembershipStatus.ACTIVE:
        raise HTTPException(status_code=404, detail="Person not found")
    if not is_employee_membership(db, membership):
        raise HTTPException(
            status_code=422,
            detail="Only Client and Inhouse employees can be set up",
        )
    number = payload.employee_number.strip().upper() if payload.employee_number else None
    if number and not CODE_PATTERN.fullmatch(number):
        raise HTTPException(status_code=422, detail="invalid employee number")
    worker = ensure_worker_for_membership(
        db, membership, actor_id=actor.user.id, employee_number=number
    )
    if worker is None:
        raise HTTPException(status_code=409, detail="Employee record could not be created")
    return worker


@router.get("/workers", response_model=list[WorkerRead])
def list_workers(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[Worker]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_roles(db, context.membership, ("workforce.read", "workforce.manage"), "Worker read required")
    return list(
        db.scalars(
            select(Worker)
            .where(Worker.tenant_id == context.tenant.id)
            .order_by(Worker.legal_last_name, Worker.legal_first_name)
        ).all()
    )


@router.post("/workers", response_model=WorkerRead, status_code=status.HTTP_201_CREATED)
def create_worker(
    tenant_slug: str,
    payload: WorkerCreate,
    idempotency_key: str = Header(alias="Idempotency-Key", min_length=8),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> Worker:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "workforce.manage", "Worker create required")
    replay = claim_idempotency_key(
        db,
        actor=actor.user,
        operation="worker.create",
        key=idempotency_key,
        resource_id=payload.employee_number,
        tenant_id=context.tenant.id,
    )
    if replay:
        existing = db.scalar(
            select(Worker).where(
                Worker.tenant_id == context.tenant.id,
                Worker.employee_number == replay,
            )
        )
        if existing:
            return existing

    data = payload.model_dump()
    private_names = {
        "address_line1",
        "address_line2",
        "city",
        "region",
        "postal_code",
        "country",
        "passport_number",
        "passport_expiry_date",
        "visa_status",
        "visa_expiry_date",
    }
    private_data = {name: data.pop(name) for name in private_names}
    empty_private = (
        "address_line1",
        "city",
        "postal_code",
        "country",
        "passport_number",
        "visa_status",
    )
    for name in empty_private:
        if private_data.get(name) is None:
            private_data[name] = ""
    worker = Worker(
        id=uuid.uuid4(),
        tenant_id=context.tenant.id,
        created_by=actor.user.id,
        **data,
    )
    private = WorkerPrivateDetails(
        worker_id=worker.id,
        tenant_id=context.tenant.id,
        updated_by=actor.user.id,
        **private_data,
    )
    db.add_all([worker, private])
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="worker.create",
            resource_type="worker",
            resource_id=str(worker.id),
            reason="Sensitive fields stored in dedicated private record",
        )
    )
    commit_or_conflict(db, worker)
    return worker


PRIVATE_FIELD_NAMES = {
    "address_line1",
    "address_line2",
    "city",
    "region",
    "postal_code",
    "country",
    "passport_number",
    "passport_expiry_date",
    "visa_status",
    "visa_expiry_date",
}


@router.patch("/workers/{worker_id}", response_model=WorkerRead)
def update_worker(
    tenant_slug: str,
    worker_id: uuid.UUID,
    payload: WorkerUpdate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> Worker:
    """Update public + private worker fields for Employee 360 HR edits."""
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "workforce.manage", "Worker update required")
    worker = db.scalar(
        select(Worker).where(
            Worker.id == worker_id,
            Worker.tenant_id == context.tenant.id,
        )
    )
    if worker is None:
        raise HTTPException(status_code=404, detail="Worker not found")

    data = payload.model_dump(exclude_unset=True)
    if "status" in data:
        new_status = data["status"]
        if worker.status == "ACTIVE" and new_status != "ACTIVE":
            raise HTTPException(
                status_code=422,
                detail=(
                    "Active consultants cannot change status via update; "
                    "use delete to soft-deactivate (INACTIVE)"
                ),
            )
    private_data = {name: data.pop(name) for name in list(data) if name in PRIVATE_FIELD_NAMES}
    if private_data:
        require_private_details(db, context.membership)
    # A worker's email decides who owns the record, so linking a worker to your own
    # sign-in would open their address and identity files.
    new_email = (data.get("work_email") or "").strip().lower()
    if (
        new_email
        and new_email == actor.user.email.strip().lower()
        and new_email != worker.work_email.strip().lower()
    ):
        require_private_details(db, context.membership)
    for name, value in data.items():
        setattr(worker, name, value)
    worker.version += 1
    worker.updated_at = datetime.now(UTC)

    if private_data:
        private = db.scalar(
            select(WorkerPrivateDetails).where(
                WorkerPrivateDetails.worker_id == worker.id,
                WorkerPrivateDetails.tenant_id == context.tenant.id,
            )
        )
        if private is None:
            raise HTTPException(status_code=404, detail="Worker private details not found")
        for name, value in private_data.items():
            empty_private = {
                "address_line1",
                "city",
                "postal_code",
                "country",
                "passport_number",
                "visa_status",
            }
            if name in empty_private and value is None:
                value = ""
            setattr(private, name, value)
        private.version += 1
        private.updated_by = actor.user.id
        private.updated_at = datetime.now(UTC)

    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="worker.update",
            resource_type="worker",
            resource_id=str(worker.id),
            reason="Employee 360 profile update",
        )
    )
    commit_or_conflict(db, worker)
    return worker


@router.get("/workers/{worker_id}/private", response_model=WorkerPrivateRead)
def read_worker_private(
    tenant_slug: str,
    worker_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> WorkerPrivateDetails:
    context = resolve_tenant(tenant_slug, actor, db)
    require_private_details(db, context.membership)
    private = db.scalar(
        select(WorkerPrivateDetails).where(
            WorkerPrivateDetails.worker_id == worker_id,
            WorkerPrivateDetails.tenant_id == context.tenant.id,
        )
    )
    if private is None:
        raise HTTPException(status_code=404, detail="Worker private details not found")
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="worker.private.read",
            resource_type="worker",
            resource_id=str(worker_id),
            reason="Explicit sensitive-field access",
        )
    )
    db.commit()
    return private


@router.get("/projects", response_model=list[ProjectRead])
def list_projects(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[Project]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_roles(db, context.membership, ("workforce.read", "workforce.manage"), "Project read required")
    return list(
        db.scalars(
            select(Project).where(Project.tenant_id == context.tenant.id).order_by(Project.name)
        ).all()
    )


def _assert_optional_party(
    db: Session,
    tenant_id: uuid.UUID,
    *,
    client_id: uuid.UUID | None,
    implementation_id: uuid.UUID | None,
    vendor_id: uuid.UUID | None,
) -> None:
    if client_id is not None:
        client = db.scalar(
            select(Client).where(Client.id == client_id, Client.tenant_id == tenant_id)
        )
        if client is None:
            raise HTTPException(status_code=404, detail="Client not found")
    if implementation_id is not None:
        implementation = db.scalar(
            select(Implementation).where(
                Implementation.id == implementation_id,
                Implementation.tenant_id == tenant_id,
            )
        )
        if implementation is None:
            raise HTTPException(status_code=404, detail="Implementation not found")
    if vendor_id is not None:
        vendor = db.scalar(
            select(Vendor).where(Vendor.id == vendor_id, Vendor.tenant_id == tenant_id)
        )
        if vendor is None:
            raise HTTPException(status_code=404, detail="Vendor not found")


def _seed_party_links_from_project(
    db: Session, project: Project, actor_id: uuid.UUID
) -> None:
    """Create primary party links from denormalized project FKs, then A6 sync."""
    seeds: list[tuple[str, str, uuid.UUID, str, uuid.UUID]] = []
    if project.client_id and project.implementation_id:
        seeds.append(
            (
                "CLIENT_IMPLEMENTATION",
                "CLIENT",
                project.client_id,
                "IMPLEMENTATION",
                project.implementation_id,
            )
        )
    if project.client_id and project.vendor_id:
        seeds.append(
            (
                "CLIENT_VENDOR",
                "CLIENT",
                project.client_id,
                "VENDOR",
                project.vendor_id,
            )
        )
    if project.implementation_id and project.vendor_id:
        seeds.append(
            (
                "VENDOR_IMPLEMENTATION",
                "IMPLEMENTATION",
                project.implementation_id,
                "VENDOR",
                project.vendor_id,
            )
        )
    for pair_kind, left_type, left_id, right_type, right_id in seeds:
        existing = db.scalar(
            select(ProjectPartyLink).where(
                ProjectPartyLink.tenant_id == project.tenant_id,
                ProjectPartyLink.project_id == project.id,
                ProjectPartyLink.left_type == left_type,
                ProjectPartyLink.left_id == left_id,
                ProjectPartyLink.right_type == right_type,
                ProjectPartyLink.right_id == right_id,
            )
        )
        if existing:
            continue
        db.add(
            ProjectPartyLink(
                id=uuid.uuid4(),
                tenant_id=project.tenant_id,
                project_id=project.id,
                left_type=left_type,
                left_id=left_id,
                right_type=right_type,
                right_id=right_id,
                pair_kind=pair_kind,
                is_primary=True,
                notes="Seeded from project create",
                created_by=actor_id,
            )
        )
    db.flush()
    sync_project_primary_parties(db, project)


@router.post("/projects", response_model=ProjectRead, status_code=status.HTTP_201_CREATED)
def create_project(
    tenant_slug: str,
    payload: ProjectCreate,
    idempotency_key: str = Header(alias="Idempotency-Key", min_length=8),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> Project:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "workforce.manage", "Project create required")
    _assert_optional_party(
        db,
        context.tenant.id,
        client_id=payload.client_id,
        implementation_id=payload.implementation_id,
        vendor_id=payload.vendor_id,
    )
    replay = claim_idempotency_key(
        db,
        actor=actor.user,
        operation="project.create",
        key=idempotency_key,
        resource_id=payload.code,
        tenant_id=context.tenant.id,
    )
    if replay:
        existing = db.scalar(
            select(Project).where(
                Project.tenant_id == context.tenant.id,
                Project.code == replay,
            )
        )
        if existing:
            return existing
    project = Project(
        id=uuid.uuid4(),
        tenant_id=context.tenant.id,
        created_by=actor.user.id,
        **payload.model_dump(),
    )
    db.add(project)
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="project.create",
            resource_type="project",
            resource_id=str(project.id),
        )
    )
    db.flush()
    _seed_party_links_from_project(db, project, actor.user.id)
    commit_or_conflict(db, project)
    return project


@router.patch("/projects/{project_id}", response_model=ProjectRead)
def update_project(
    tenant_slug: str,
    project_id: uuid.UUID,
    payload: ProjectUpdate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> Project:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "workforce.manage", "Project update required")
    project = db.scalar(
        select(Project).where(
            Project.id == project_id,
            Project.tenant_id == context.tenant.id,
        )
    )
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found")
    _assert_optional_party(
        db,
        context.tenant.id,
        client_id=payload.client_id,
        implementation_id=payload.implementation_id,
        vendor_id=payload.vendor_id,
    )
    for name, value in payload.model_dump().items():
        setattr(project, name, value)
    project.version += 1
    project.updated_at = datetime.now(UTC)
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="project.update",
            resource_type="project",
            resource_id=str(project.id),
        )
    )
    _seed_party_links_from_project(db, project, actor.user.id)
    commit_or_conflict(db, project)
    return project


def _merge_dependent_counts(
    target: dict[str, dict[str, object]], items: list[dict[str, object]]
) -> None:
    for item in items:
        key = str(item["type"])
        if key in target:
            target[key]["count"] = int(target[key]["count"]) + int(item["count"])
        else:
            target[key] = {
                "type": item["type"],
                "count": int(item["count"]),
                "label": item["label"],
            }


def _project_delete_dependents(
    db: Session, *, tenant_id: uuid.UUID, project_id: uuid.UUID
) -> list[dict[str, object]]:
    """Count related rows that cascade-delete with a project."""
    merged: dict[str, dict[str, object]] = {}

    party_link_count = db.scalar(
        select(func.count())
        .select_from(ProjectPartyLink)
        .where(
            ProjectPartyLink.tenant_id == tenant_id,
            ProjectPartyLink.project_id == project_id,
        )
    )
    if party_link_count:
        _merge_dependent_counts(
            merged,
            [
                {
                    "type": "party_link",
                    "count": int(party_link_count),
                    "label": "Party link",
                }
            ],
        )

    mapping_count = db.scalar(
        select(func.count())
        .select_from(EntityMapping)
        .where(
            EntityMapping.tenant_id == tenant_id,
            EntityMapping.project_id == project_id,
        )
    )
    if mapping_count:
        _merge_dependent_counts(
            merged,
            [
                {
                    "type": "entity_mapping",
                    "count": int(mapping_count),
                    "label": "Entity mapping",
                }
            ],
        )

    assignment_ids = list(
        db.scalars(
            select(WorkerProjectAssignment.id).where(
                WorkerProjectAssignment.tenant_id == tenant_id,
                WorkerProjectAssignment.project_id == project_id,
            )
        ).all()
    )
    if assignment_ids:
        _merge_dependent_counts(
            merged,
            [
                {
                    "type": "assignment",
                    "count": len(assignment_ids),
                    "label": "Worker assignment",
                }
            ],
        )
        for assignment_id in assignment_ids:
            _merge_dependent_counts(
                merged,
                _assignment_delete_dependents(
                    db, tenant_id=tenant_id, assignment_id=assignment_id
                ),
            )

    document_count = db.scalar(
        select(func.count())
        .select_from(ProjectDocument)
        .where(
            ProjectDocument.tenant_id == tenant_id,
            ProjectDocument.project_id == project_id,
        )
    )
    if document_count:
        _merge_dependent_counts(
            merged,
            [
                {
                    "type": "project_document",
                    "count": int(document_count),
                    "label": "Project document",
                }
            ],
        )

    billing_terms_count = db.scalar(
        select(func.count())
        .select_from(ProjectBillingTerms)
        .where(
            ProjectBillingTerms.tenant_id == tenant_id,
            ProjectBillingTerms.project_id == project_id,
        )
    )
    if billing_terms_count:
        _merge_dependent_counts(
            merged,
            [
                {
                    "type": "billing_terms",
                    "count": int(billing_terms_count),
                    "label": "Billing terms",
                }
            ],
        )

    invoice_count = db.scalar(
        select(func.count())
        .select_from(Invoice)
        .where(Invoice.tenant_id == tenant_id, Invoice.project_id == project_id)
    )
    if invoice_count:
        _merge_dependent_counts(
            merged,
            [
                {
                    "type": "invoice",
                    "count": int(invoice_count),
                    "label": "Invoice",
                }
            ],
        )

    return list(merged.values())


def _cascade_delete_project_invoices(
    db: Session, *, tenant_id: uuid.UUID, project_id: uuid.UUID
) -> None:
    invoice_ids = list(
        db.scalars(
            select(Invoice.id).where(
                Invoice.tenant_id == tenant_id,
                Invoice.project_id == project_id,
            )
        ).all()
    )
    if not invoice_ids:
        return

    line_ids = list(
        db.scalars(
            select(InvoiceLine.id).where(
                InvoiceLine.tenant_id == tenant_id,
                InvoiceLine.invoice_id.in_(invoice_ids),
            )
        ).all()
    )
    credit_note_ids = list(
        db.scalars(
            select(CreditNote.id).where(
                CreditNote.tenant_id == tenant_id,
                CreditNote.invoice_id.in_(invoice_ids),
            )
        ).all()
    )
    if credit_note_ids:
        db.execute(
            delete(CreditNoteLine).where(
                CreditNoteLine.tenant_id == tenant_id,
                CreditNoteLine.credit_note_id.in_(credit_note_ids),
            )
        )
        db.execute(
            delete(CreditNote).where(
                CreditNote.tenant_id == tenant_id,
                CreditNote.id.in_(credit_note_ids),
            )
        )
    db.execute(
        delete(PaymentAllocation).where(
            PaymentAllocation.tenant_id == tenant_id,
            PaymentAllocation.invoice_id.in_(invoice_ids),
        )
    )
    if line_ids:
        db.execute(
            delete(InvoiceSource).where(
                InvoiceSource.tenant_id == tenant_id,
                InvoiceSource.invoice_line_id.in_(line_ids),
            )
        )
        db.execute(
            delete(InvoiceLine).where(
                InvoiceLine.tenant_id == tenant_id,
                InvoiceLine.id.in_(line_ids),
            )
        )
    db.execute(
        delete(InvoiceReview).where(
            InvoiceReview.tenant_id == tenant_id,
            InvoiceReview.invoice_id.in_(invoice_ids),
        )
    )
    db.execute(
        delete(InvoiceHistory).where(
            InvoiceHistory.tenant_id == tenant_id,
            InvoiceHistory.invoice_id.in_(invoice_ids),
        )
    )
    db.execute(
        delete(InvoiceDocument).where(
            InvoiceDocument.tenant_id == tenant_id,
            InvoiceDocument.invoice_id.in_(invoice_ids),
        )
    )
    db.execute(
        delete(Invoice).where(
            Invoice.tenant_id == tenant_id,
            Invoice.id.in_(invoice_ids),
        )
    )


def _cascade_delete_project(
    db: Session, *, tenant_id: uuid.UUID, project_id: uuid.UUID
) -> list[dict[str, object]]:
    """Delete project and all FK dependents (party links, assignments, timesheets, etc.)."""
    dependents = _project_delete_dependents(
        db, tenant_id=tenant_id, project_id=project_id
    )
    assignment_ids = list(
        db.scalars(
            select(WorkerProjectAssignment.id).where(
                WorkerProjectAssignment.tenant_id == tenant_id,
                WorkerProjectAssignment.project_id == project_id,
            )
        ).all()
    )
    for assignment_id in assignment_ids:
        _cascade_delete_assignment(
            db, tenant_id=tenant_id, assignment_id=assignment_id
        )

    # Safety: clear any leftover setups that still point at the project.
    leftover_setup_ids = list(
        db.scalars(
            select(TimesheetSetup.id).where(
                TimesheetSetup.tenant_id == tenant_id,
                TimesheetSetup.project_id == project_id,
            )
        ).all()
    )
    if leftover_setup_ids:
        leftover_sheet_ids = list(
            db.scalars(
                select(Timesheet.id).where(
                    Timesheet.tenant_id == tenant_id,
                    Timesheet.setup_id.in_(leftover_setup_ids),
                )
            ).all()
        )
        leftover_version_ids = (
            list(
                db.scalars(
                    select(TimesheetVersion.id).where(
                        TimesheetVersion.tenant_id == tenant_id,
                        TimesheetVersion.timesheet_id.in_(leftover_sheet_ids),
                    )
                ).all()
            )
            if leftover_sheet_ids
            else []
        )
        leftover_entry_ids = (
            list(
                db.scalars(
                    select(TimesheetEntry.id).where(
                        TimesheetEntry.tenant_id == tenant_id,
                        TimesheetEntry.version_id.in_(leftover_version_ids),
                    )
                ).all()
            )
            if leftover_version_ids
            else []
        )
        source_filters = []
        if leftover_version_ids:
            source_filters.append(
                InvoiceSource.timesheet_version_id.in_(leftover_version_ids)
            )
        if leftover_entry_ids:
            source_filters.append(
                InvoiceSource.timesheet_entry_id.in_(leftover_entry_ids)
            )
        if source_filters:
            db.execute(
                delete(InvoiceSource).where(
                    InvoiceSource.tenant_id == tenant_id,
                    or_(*source_filters),
                )
            )
        if leftover_sheet_ids:
            db.execute(
                update(Timesheet)
                .where(
                    Timesheet.tenant_id == tenant_id,
                    Timesheet.id.in_(leftover_sheet_ids),
                )
                .values(current_version_id=None)
            )
            db.execute(
                delete(TimesheetNotification).where(
                    TimesheetNotification.tenant_id == tenant_id,
                    TimesheetNotification.timesheet_id.in_(leftover_sheet_ids),
                )
            )
        if leftover_version_ids:
            db.execute(
                delete(TimesheetVersionDocument).where(
                    TimesheetVersionDocument.tenant_id == tenant_id,
                    TimesheetVersionDocument.timesheet_version_id.in_(
                        leftover_version_ids
                    ),
                )
            )
            db.execute(
                delete(TimesheetReview).where(
                    TimesheetReview.tenant_id == tenant_id,
                    TimesheetReview.version_id.in_(leftover_version_ids),
                )
            )
            db.execute(
                delete(TimesheetEntry).where(
                    TimesheetEntry.tenant_id == tenant_id,
                    TimesheetEntry.version_id.in_(leftover_version_ids),
                )
            )
            db.execute(
                delete(TimesheetVersion).where(
                    TimesheetVersion.tenant_id == tenant_id,
                    TimesheetVersion.id.in_(leftover_version_ids),
                )
            )
        if leftover_sheet_ids:
            db.execute(
                delete(Timesheet).where(
                    Timesheet.tenant_id == tenant_id,
                    Timesheet.id.in_(leftover_sheet_ids),
                )
            )
        db.execute(
            delete(TimesheetSetup).where(
                TimesheetSetup.tenant_id == tenant_id,
                TimesheetSetup.id.in_(leftover_setup_ids),
            )
        )

    _cascade_delete_project_invoices(db, tenant_id=tenant_id, project_id=project_id)

    db.execute(
        delete(ProjectBillingTerms).where(
            ProjectBillingTerms.tenant_id == tenant_id,
            ProjectBillingTerms.project_id == project_id,
        )
    )
    db.execute(
        delete(ProjectDocument).where(
            ProjectDocument.tenant_id == tenant_id,
            ProjectDocument.project_id == project_id,
        )
    )
    db.execute(
        delete(ProjectPartyLink).where(
            ProjectPartyLink.tenant_id == tenant_id,
            ProjectPartyLink.project_id == project_id,
        )
    )
    db.execute(
        delete(EntityMapping).where(
            EntityMapping.tenant_id == tenant_id,
            EntityMapping.project_id == project_id,
        )
    )
    db.execute(
        delete(Project).where(
            Project.tenant_id == tenant_id,
            Project.id == project_id,
        )
    )
    return dependents


@router.get(
    "/projects/{project_id}/delete-impact",
    response_model=ProjectDeleteImpact,
)
def get_project_delete_impact(
    tenant_slug: str,
    project_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> ProjectDeleteImpact:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "workforce.manage", "Project delete required")
    project = db.scalar(
        select(Project).where(
            Project.id == project_id,
            Project.tenant_id == context.tenant.id,
        )
    )
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found")
    dependents = _project_delete_dependents(
        db, tenant_id=context.tenant.id, project_id=project.id
    )
    if dependents:
        names = ", ".join(
            f"{item['count']} {item['label']}{'s' if int(item['count']) != 1 else ''}"
            for item in dependents
        )
        warning = (
            f"Deleting this project will also permanently delete {names}. "
            "This cannot be undone."
        )
    else:
        warning = "This project has no linked party, assignment, or billing records."
    return ProjectDeleteImpact(
        project_id=project.id,
        dependents=dependents,
        warning=warning,
    )


@router.delete("/projects/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(
    tenant_slug: str,
    project_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> None:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "workforce.manage", "Project delete required")
    project = db.scalar(
        select(Project).where(
            Project.id == project_id,
            Project.tenant_id == context.tenant.id,
        )
    )
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found")

    dependents = _cascade_delete_project(
        db, tenant_id=context.tenant.id, project_id=project.id
    )
    reason = (
        "; ".join(f"{item['type']}={item['count']}" for item in dependents)
        if dependents
        else "no_dependents"
    )
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="project.delete",
            resource_type="project",
            resource_id=str(project_id),
            reason=f"cascade_delete; {project.code}; {reason}",
        )
    )
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "Project could not be deleted because related records still reference it. "
                "Refresh and try again."
            ),
        ) from error


@router.get("/worker-project-assignments", response_model=list[WorkerAssignmentRead])
def list_worker_assignments(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[WorkerProjectAssignment]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_roles(
        db,
        context.membership,
        ("workforce.read", "workforce.manage"),
        "Worker read required",
    )
    return list(
        db.scalars(
            select(WorkerProjectAssignment)
            .where(WorkerProjectAssignment.tenant_id == context.tenant.id)
            .order_by(WorkerProjectAssignment.start_date.desc())
        ).all()
    )


@router.post(
    "/worker-project-assignments",
    response_model=WorkerAssignmentRead,
    status_code=status.HTTP_201_CREATED,
)
def assign_worker(
    tenant_slug: str,
    payload: WorkerAssignmentCreate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> WorkerProjectAssignment:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "workforce.manage", "Worker assignment required")
    worker = db.scalar(
        select(Worker).where(
            Worker.id == payload.worker_id,
            Worker.tenant_id == context.tenant.id,
        )
    )
    project = db.scalar(
        select(Project).where(
            Project.id == payload.project_id,
            Project.tenant_id == context.tenant.id,
        )
    )
    if worker is None or project is None:
        raise HTTPException(status_code=404, detail="Worker or project not found")
    if not (project.client_id and project.implementation_id and project.vendor_id):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "Project needs primary client, implementation, and vendor "
                "(map parties on the project first)"
            ),
        )
    assignment = WorkerProjectAssignment(
        tenant_id=context.tenant.id,
        worker_id=worker.id,
        project_id=project.id,
        client_id=project.client_id,
        implementation_id=project.implementation_id,
        vendor_id=project.vendor_id,
        role_title=payload.role_title,
        start_date=payload.start_date,
        end_date=payload.end_date,
        created_by=actor.user.id,
    )
    db.add(assignment)
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="worker.project.assign",
            resource_type="worker_project_assignment",
            resource_id=str(assignment.id),
        )
    )
    commit_or_conflict(db, assignment)
    return assignment


@router.patch(
    "/worker-project-assignments/{assignment_id}",
    response_model=WorkerAssignmentRead,
)
def update_worker_assignment(
    tenant_slug: str,
    assignment_id: uuid.UUID,
    payload: WorkerAssignmentUpdate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> WorkerProjectAssignment:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "workforce.manage", "Worker assignment update required")
    assignment = db.scalar(
        select(WorkerProjectAssignment).where(
            WorkerProjectAssignment.id == assignment_id,
            WorkerProjectAssignment.tenant_id == context.tenant.id,
        )
    )
    if assignment is None:
        raise HTTPException(status_code=404, detail="Assignment not found")
    worker = db.scalar(
        select(Worker).where(
            Worker.id == payload.worker_id,
            Worker.tenant_id == context.tenant.id,
        )
    )
    project = db.scalar(
        select(Project).where(
            Project.id == payload.project_id,
            Project.tenant_id == context.tenant.id,
        )
    )
    if worker is None or project is None:
        raise HTTPException(status_code=404, detail="Worker or project not found")
    if not (project.client_id and project.implementation_id and project.vendor_id):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "Project needs primary client, implementation, and vendor "
                "(map parties on the project first)"
            ),
        )
    assignment.worker_id = worker.id
    assignment.project_id = project.id
    assignment.client_id = project.client_id
    assignment.implementation_id = project.implementation_id
    assignment.vendor_id = project.vendor_id
    assignment.role_title = payload.role_title
    assignment.start_date = payload.start_date
    assignment.end_date = payload.end_date
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="worker.project.assign.update",
            resource_type="worker_project_assignment",
            resource_id=str(assignment.id),
        )
    )
    commit_or_conflict(db, assignment)
    return assignment


def _assignment_delete_dependents(
    db: Session, *, tenant_id: uuid.UUID, assignment_id: uuid.UUID
) -> list[dict[str, object]]:
    """Count related rows that cascade-delete with a worker↔project assignment."""
    dependents: list[dict[str, object]] = []
    setup_ids = list(
        db.scalars(
            select(TimesheetSetup.id).where(
                TimesheetSetup.tenant_id == tenant_id,
                TimesheetSetup.worker_project_assignment_id == assignment_id,
            )
        ).all()
    )
    if setup_ids:
        dependents.append(
            {"type": "timesheet_setup", "count": len(setup_ids), "label": "Timesheet setup"}
        )
        sheet_ids = list(
            db.scalars(
                select(Timesheet.id).where(
                    Timesheet.tenant_id == tenant_id,
                    Timesheet.setup_id.in_(setup_ids),
                )
            ).all()
        )
        if sheet_ids:
            dependents.append(
                {
                    "type": "timesheet",
                    "count": len(sheet_ids),
                    "label": "Timesheet period",
                }
            )
            version_count = db.scalar(
                select(func.count())
                .select_from(TimesheetVersion)
                .where(
                    TimesheetVersion.tenant_id == tenant_id,
                    TimesheetVersion.timesheet_id.in_(sheet_ids),
                )
            )
            if version_count:
                dependents.append(
                    {
                        "type": "timesheet_version",
                        "count": int(version_count),
                        "label": "Timesheet version",
                    }
                )
    rate_count = db.scalar(
        select(func.count())
        .select_from(AssignmentBillingRate)
        .where(
            AssignmentBillingRate.tenant_id == tenant_id,
            AssignmentBillingRate.worker_project_assignment_id == assignment_id,
        )
    )
    if rate_count:
        dependents.append(
            {"type": "billing_rate", "count": int(rate_count), "label": "Billing rate"}
        )
    return dependents


def _cascade_delete_assignment(
    db: Session, *, tenant_id: uuid.UUID, assignment_id: uuid.UUID
) -> list[dict[str, object]]:
    """Delete assignment and all FK dependents (setups, sheets, rates, invoice sources)."""
    dependents = _assignment_delete_dependents(
        db, tenant_id=tenant_id, assignment_id=assignment_id
    )
    setup_ids = list(
        db.scalars(
            select(TimesheetSetup.id).where(
                TimesheetSetup.tenant_id == tenant_id,
                TimesheetSetup.worker_project_assignment_id == assignment_id,
            )
        ).all()
    )
    sheet_ids = (
        list(
            db.scalars(
                select(Timesheet.id).where(
                    Timesheet.tenant_id == tenant_id,
                    Timesheet.setup_id.in_(setup_ids),
                )
            ).all()
        )
        if setup_ids
        else []
    )
    version_ids = (
        list(
            db.scalars(
                select(TimesheetVersion.id).where(
                    TimesheetVersion.tenant_id == tenant_id,
                    TimesheetVersion.timesheet_id.in_(sheet_ids),
                )
            ).all()
        )
        if sheet_ids
        else []
    )
    entry_ids = (
        list(
            db.scalars(
                select(TimesheetEntry.id).where(
                    TimesheetEntry.tenant_id == tenant_id,
                    TimesheetEntry.version_id.in_(version_ids),
                )
            ).all()
        )
        if version_ids
        else []
    )
    rate_ids = list(
        db.scalars(
            select(AssignmentBillingRate.id).where(
                AssignmentBillingRate.tenant_id == tenant_id,
                AssignmentBillingRate.worker_project_assignment_id == assignment_id,
            )
        ).all()
    )

    source_filters = []
    if version_ids:
        source_filters.append(InvoiceSource.timesheet_version_id.in_(version_ids))
    if entry_ids:
        source_filters.append(InvoiceSource.timesheet_entry_id.in_(entry_ids))
    if rate_ids:
        source_filters.append(InvoiceSource.billing_rate_id.in_(rate_ids))
    if source_filters:
        db.execute(
            delete(InvoiceSource).where(
                InvoiceSource.tenant_id == tenant_id,
                or_(*source_filters),
            )
        )

    if sheet_ids:
        db.execute(
            update(Timesheet)
            .where(
                Timesheet.tenant_id == tenant_id,
                Timesheet.id.in_(sheet_ids),
            )
            .values(current_version_id=None)
        )
        db.execute(
            delete(TimesheetNotification).where(
                TimesheetNotification.tenant_id == tenant_id,
                TimesheetNotification.timesheet_id.in_(sheet_ids),
            )
        )
    if version_ids:
        db.execute(
            delete(TimesheetVersionDocument).where(
                TimesheetVersionDocument.tenant_id == tenant_id,
                TimesheetVersionDocument.timesheet_version_id.in_(version_ids),
            )
        )
        db.execute(
            delete(TimesheetReview).where(
                TimesheetReview.tenant_id == tenant_id,
                TimesheetReview.version_id.in_(version_ids),
            )
        )
        db.execute(
            delete(TimesheetEntry).where(
                TimesheetEntry.tenant_id == tenant_id,
                TimesheetEntry.version_id.in_(version_ids),
            )
        )
        db.execute(
            delete(TimesheetVersion).where(
                TimesheetVersion.tenant_id == tenant_id,
                TimesheetVersion.id.in_(version_ids),
            )
        )
    if sheet_ids:
        db.execute(
            delete(Timesheet).where(
                Timesheet.tenant_id == tenant_id,
                Timesheet.id.in_(sheet_ids),
            )
        )
    if setup_ids:
        db.execute(
            delete(TimesheetSetup).where(
                TimesheetSetup.tenant_id == tenant_id,
                TimesheetSetup.id.in_(setup_ids),
            )
        )
    if rate_ids:
        db.execute(
            delete(AssignmentBillingRate).where(
                AssignmentBillingRate.tenant_id == tenant_id,
                AssignmentBillingRate.id.in_(rate_ids),
            )
        )
    db.execute(
        delete(WorkerProjectAssignment).where(
            WorkerProjectAssignment.tenant_id == tenant_id,
            WorkerProjectAssignment.id == assignment_id,
        )
    )
    return dependents


@router.get(
    "/worker-project-assignments/{assignment_id}/delete-impact",
    response_model=WorkerAssignmentDeleteImpact,
)
def get_assignment_delete_impact(
    tenant_slug: str,
    assignment_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> WorkerAssignmentDeleteImpact:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "workforce.manage", "Worker assignment delete required")
    assignment = db.scalar(
        select(WorkerProjectAssignment).where(
            WorkerProjectAssignment.id == assignment_id,
            WorkerProjectAssignment.tenant_id == context.tenant.id,
        )
    )
    if assignment is None:
        raise HTTPException(status_code=404, detail="Assignment not found")
    dependents = _assignment_delete_dependents(
        db, tenant_id=context.tenant.id, assignment_id=assignment.id
    )
    if dependents:
        names = ", ".join(
            f"{item['count']} {item['label']}{'s' if int(item['count']) != 1 else ''}"
            for item in dependents
        )
        warning = (
            f"Deleting this assignment will also permanently delete {names}. "
            "This cannot be undone."
        )
    else:
        warning = "This assignment has no linked timesheet or billing records."
    return WorkerAssignmentDeleteImpact(
        assignment_id=assignment.id,
        dependents=dependents,
        warning=warning,
    )


@router.delete(
    "/worker-project-assignments/{assignment_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_worker_assignment(
    tenant_slug: str,
    assignment_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> None:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "workforce.manage", "Worker assignment delete required")
    assignment = db.scalar(
        select(WorkerProjectAssignment).where(
            WorkerProjectAssignment.id == assignment_id,
            WorkerProjectAssignment.tenant_id == context.tenant.id,
        )
    )
    if assignment is None:
        raise HTTPException(status_code=404, detail="Assignment not found")

    dependents = _cascade_delete_assignment(
        db, tenant_id=context.tenant.id, assignment_id=assignment.id
    )
    reason = (
        "; ".join(f"{item['type']}={item['count']}" for item in dependents)
        if dependents
        else "no_dependents"
    )
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="worker.project.assign.delete",
            resource_type="worker_project_assignment",
            resource_id=str(assignment_id),
            reason=f"cascade_delete; {reason}",
        )
    )
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "Assignment could not be deleted because related records still reference it. "
                "Refresh and try again."
            ),
        ) from error


@router.delete("/workers/{worker_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_worker(
    tenant_slug: str,
    worker_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> None:
    """Soft-delete a worker by marking INACTIVE (keeps history and assignments)."""
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "workforce.manage", "Worker delete required")
    worker = db.scalar(
        select(Worker).where(
            Worker.id == worker_id,
            Worker.tenant_id == context.tenant.id,
        )
    )
    if worker is None:
        raise HTTPException(status_code=404, detail="Worker not found")
    worker.status = "INACTIVE"
    worker.version += 1
    worker.updated_at = datetime.now(UTC)
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="worker.delete",
            resource_type="worker",
            resource_id=str(worker.id),
            reason="Soft-deleted (INACTIVE)",
        )
    )
    commit_or_conflict(db, worker)


def create_document(
    *,
    db: Session,
    tenant_id: uuid.UUID,
    actor_id: uuid.UUID,
    owner_type: str | None,
    owner_id: uuid.UUID | None,
    document_type: str,
    upload: UploadFile,
    settings: Settings,
) -> tuple[Document, DocumentExtraction | None, Path]:
    document_id = uuid.uuid4()
    stored = validate_and_store(
        upload.file,
        upload.filename or "document",
        tenant_id,
        document_id,
        settings,
    )
    awaiting_owner = owner_type is None or owner_id is None
    document = Document(
        id=document_id,
        tenant_id=tenant_id,
        document_type=document_type,
        status="AWAITING_OWNER" if awaiting_owner else "PENDING_REVIEW",
        object_key=stored.object_key,
        original_filename=(upload.filename or "document")[:255],
        safe_filename=stored.safe_filename,
        detected_mime=stored.detected_mime,
        byte_size=stored.byte_size,
        checksum_sha256=stored.checksum_sha256,
        uploaded_by=actor_id,
        metadata_json={"awaiting_owner": True} if awaiting_owner else {},
        updated_at=datetime.now(UTC),
    )
    version = DocumentVersion(
        id=uuid.uuid4(),
        tenant_id=tenant_id,
        document_id=document.id,
        version_number=1,
        object_key=stored.object_key,
        original_filename=document.original_filename,
        safe_filename=stored.safe_filename,
        detected_mime=stored.detected_mime,
        byte_size=stored.byte_size,
        checksum_sha256=stored.checksum_sha256,
        uploaded_by=actor_id,
    )
    db.add(document)
    db.flush()
    db.add(version)
    db.flush()
    document.current_version_id = version.id
    if owner_type == "worker" and owner_id is not None:
        db.add(
            WorkerDocument(
                document_id=document.id,
                tenant_id=tenant_id,
                worker_id=owner_id,
            )
        )
    elif owner_type == "project" and owner_id is not None:
        db.add(
            ProjectDocument(
                document_id=document.id,
                tenant_id=tenant_id,
                project_id=owner_id,
            )
        )
    extraction = None
    if document_type in {"VISA", "PASSPORT"}:
        from app.identity_extraction import (
            extract_identity_fields,
            parse_iso_date,
            proposal_to_form_fields,
        )

        proposal, confidence, provider = extract_identity_fields(
            document_type=document_type,
            mime=stored.detected_mime,
            path=stored.path,
            settings=settings,
        )
        form_fields = proposal_to_form_fields(proposal, document_type)
        proposed = parse_iso_date(proposal.expiry_date)
        extraction = DocumentExtraction(
            tenant_id=tenant_id,
            document_id=document.id,
            provider=provider,
            provider_version="3",
            proposed_expiry_date=proposed,
            proposed_fields=form_fields or None,
            confidence=confidence,
            status="MANUAL_REVIEW",
            requires_manual_review=True,
        )
        db.add(extraction)
        if proposed is not None:
            document.expiration_date = proposed
    db.add(
        AuditEvent(
            tenant_id=tenant_id,
            actor_id=actor_id,
            action="document.upload.validated",
            resource_type="document",
            resource_id=str(document.id),
            reason=(
                f"owner={owner_type or 'none'}; type={document_type}; mime={stored.detected_mime}; "
                f"bytes={stored.byte_size}; checksum={stored.checksum_sha256}"
            ),
        )
    )
    try:
        db.commit()
        db.refresh(document)
        if extraction:
            db.refresh(extraction)
    except Exception:
        db.rollback()
        discard_stored(stored, settings)
        raise
    return document, extraction, stored.path


def _apply_confirmed_identity_fields(
    *,
    db: Session,
    tenant_id: uuid.UUID,
    actor_id: uuid.UUID,
    document: Document,
    applied_fields: dict[str, str],
    expiry_date: date | None = None,
) -> None:
    from app.identity_extraction import parse_iso_date

    owner = db.scalar(
        select(WorkerDocument).where(
            WorkerDocument.document_id == document.id,
            WorkerDocument.tenant_id == tenant_id,
        )
    )
    if owner is None:
        return
    worker = db.scalar(
        select(Worker).where(Worker.id == owner.worker_id, Worker.tenant_id == tenant_id)
    )
    private = db.scalar(
        select(WorkerPrivateDetails).where(
            WorkerPrivateDetails.worker_id == owner.worker_id,
            WorkerPrivateDetails.tenant_id == tenant_id,
        )
    )
    if worker is None or private is None:
        return

    if first := applied_fields.get("legal_first_name"):
        worker.legal_first_name = first[:100]
    if last := applied_fields.get("legal_last_name"):
        worker.legal_last_name = last[:100]
    worker.updated_at = datetime.now(UTC)

    if country := applied_fields.get("country"):
        if len(country) == 2 and country.isalpha():
            private.country = country.upper()
    if passport_number := applied_fields.get("passport_number"):
        private.passport_number = passport_number[:100]
    if visa_status := applied_fields.get("visa_status"):
        private.visa_status = visa_status[:50]

    passport_expiry = parse_iso_date(applied_fields.get("passport_expiry_date"))
    visa_expiry = parse_iso_date(applied_fields.get("visa_expiry_date"))
    if passport_expiry is not None:
        private.passport_expiry_date = passport_expiry
    if visa_expiry is not None:
        private.visa_expiry_date = visa_expiry

    # Confirm payload expiry remains the authoritative write for the uploaded doc type
    # when the caller did not also send that field in applied_fields.
    if expiry_date is not None:
        if document.document_type == "VISA" and "visa_expiry_date" not in applied_fields:
            private.visa_expiry_date = expiry_date
        elif document.document_type == "PASSPORT" and "passport_expiry_date" not in applied_fields:
            private.passport_expiry_date = expiry_date
        document.expiration_date = expiry_date

    private.updated_by = actor_id
    private.updated_at = datetime.now(UTC)


@router.post(
    "/identity-scans",
    response_model=DocumentUploadResult,
    status_code=status.HTTP_201_CREATED,
)
def scan_identity_document(
    tenant_slug: str,
    document_type: str = Form(pattern=r"^(VISA|PASSPORT)$"),
    file: UploadFile = File(),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> DocumentUploadResult:
    """Upload a passport/visa photo during onboarding before an employee exists."""
    context = resolve_tenant(tenant_slug, actor, db)
    require_roles(db, context.membership, ("workforce.documents", "documents.upload"), "Identity scan required")
    document, extraction, _ = create_document(
        db=db,
        tenant_id=context.tenant.id,
        actor_id=actor.user.id,
        owner_type=None,
        owner_id=None,
        document_type=document_type,
        upload=file,
        settings=settings,
    )
    return DocumentUploadResult(
        document=DocumentRead.model_validate(document),
        extraction=ExtractionRead.model_validate(extraction) if extraction else None,
    )


@router.post(
    "/workers/{worker_id}/documents",
    response_model=DocumentUploadResult,
    status_code=status.HTTP_201_CREATED,
)
def upload_worker_document(
    tenant_slug: str,
    worker_id: uuid.UUID,
    document_type: str = Form(pattern=r"^(VISA|PASSPORT)$"),
    file: UploadFile = File(),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> DocumentUploadResult:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "workforce.documents", "Worker document upload required")
    worker = db.scalar(
        select(Worker).where(
            Worker.id == worker_id,
            Worker.tenant_id == context.tenant.id,
        )
    )
    if worker is None:
        raise HTTPException(status_code=404, detail="Worker not found")
    document, extraction, _ = create_document(
        db=db,
        tenant_id=context.tenant.id,
        actor_id=actor.user.id,
        owner_type="worker",
        owner_id=worker.id,
        document_type=document_type,
        upload=file,
        settings=settings,
    )
    extracted = ExtractionRead.model_validate(extraction) if extraction else None
    if extracted and not can_read_private_details(db, context.membership):
        extracted = extracted.model_copy(
            update={"proposed_expiry_date": None, "proposed_fields": None}
        )
    return DocumentUploadResult(
        document=DocumentRead.model_validate(document),
        extraction=extracted,
    )


@router.post(
    "/projects/{project_id}/documents",
    response_model=DocumentUploadResult,
    status_code=status.HTTP_201_CREATED,
)
def upload_project_document(
    tenant_slug: str,
    project_id: uuid.UUID,
    document_type: str = Form(pattern=r"^(MSA|PO|OTHER_CONTRACT)$"),
    file: UploadFile = File(),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> DocumentUploadResult:
    context = resolve_tenant(tenant_slug, actor, db)
    require_roles(db, context.membership, ("workforce.documents", "workforce.manage"), "Project document upload required")
    project = db.scalar(
        select(Project).where(
            Project.id == project_id,
            Project.tenant_id == context.tenant.id,
        )
    )
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found")
    document, extraction, _ = create_document(
        db=db,
        tenant_id=context.tenant.id,
        actor_id=actor.user.id,
        owner_type="project",
        owner_id=project.id,
        document_type=document_type,
        upload=file,
        settings=settings,
    )
    return DocumentUploadResult(
        document=DocumentRead.model_validate(document),
        extraction=ExtractionRead.model_validate(extraction) if extraction else None,
    )


@router.post("/documents/{document_id}/extraction/confirm", response_model=ExtractionRead)
def confirm_expiry(
    tenant_slug: str,
    document_id: uuid.UUID,
    payload: ExtractionConfirm,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> DocumentExtraction:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "documents.verify", "document.verify permission required")
    extraction = db.scalar(
        select(DocumentExtraction).where(
            DocumentExtraction.document_id == document_id,
            DocumentExtraction.tenant_id == context.tenant.id,
        )
    )
    document = db.scalar(
        select(Document).where(
            Document.id == document_id,
            Document.tenant_id == context.tenant.id,
        )
    )
    if extraction is None or document is None:
        raise HTTPException(status_code=404, detail="Extraction not found")
    if document.document_type in IDENTITY_DOCUMENT_TYPES:
        require_private_details(db, context.membership)
    extraction.proposed_expiry_date = payload.expiry_date
    if payload.applied_fields:
        merged = dict(extraction.proposed_fields or {})
        merged.update({key: value for key, value in payload.applied_fields.items() if value})
        extraction.proposed_fields = merged
    extraction.status = "CONFIRMED"
    extraction.requires_manual_review = False
    extraction.reviewer_id = actor.user.id
    extraction.reviewed_at = datetime.now(UTC)
    document.status = "VERIFIED"
    if document.document_type in {"VISA", "PASSPORT"}:
        _apply_confirmed_identity_fields(
            db=db,
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            document=document,
            applied_fields=payload.applied_fields,
            expiry_date=payload.expiry_date,
        )
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="document.expiry.confirm",
            resource_type="document",
            resource_id=str(document.id),
            reason=payload.review_reason,
        )
    )
    db.commit()
    db.refresh(extraction)
    return extraction


@router.post(
    "/workers/{worker_id}/documents/{document_id}/attach",
    response_model=DocumentRead,
)
def attach_identity_document(
    tenant_slug: str,
    worker_id: uuid.UUID,
    document_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> Document:
    """Attach a draft identity scan (from /identity-scans) to a saved employee."""
    context = resolve_tenant(tenant_slug, actor, db)
    require_roles(db, context.membership, ("workforce.documents", "documents.upload"), "Attach identity document required")
    worker = db.scalar(
        select(Worker).where(Worker.id == worker_id, Worker.tenant_id == context.tenant.id)
    )
    document = db.scalar(
        select(Document).where(
            Document.id == document_id,
            Document.tenant_id == context.tenant.id,
            Document.document_type.in_(("VISA", "PASSPORT")),
        )
    )
    if worker is None or document is None:
        raise HTTPException(status_code=404, detail="Worker or document not found")
    existing = db.scalar(
        select(WorkerDocument).where(
            WorkerDocument.document_id == document.id,
            WorkerDocument.tenant_id == context.tenant.id,
        )
    )
    if existing and existing.worker_id != worker.id:
        raise HTTPException(status_code=409, detail="Document already linked to another employee")
    if (
        existing is None
        and document.uploaded_by != actor.user.id
        and is_own_worker(worker, actor.user)
    ):
        # Attaching someone else's scan to your own record would make it downloadable.
        require_private_details(db, context.membership)
    if existing is None:
        db.add(
            WorkerDocument(
                document_id=document.id,
                tenant_id=context.tenant.id,
                worker_id=worker.id,
            )
        )
    if document.status == "AWAITING_OWNER":
        document.status = "PENDING_REVIEW"
        meta = dict(document.metadata_json or {})
        meta.pop("awaiting_owner", None)
        document.metadata_json = meta
        document.updated_at = datetime.now(UTC)
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="document.worker.attach",
            resource_type="document",
            resource_id=str(document.id),
            reason=f"worker_id={worker.id}",
        )
    )
    db.commit()
    db.refresh(document)
    return document


def _can_open_document(db: Session, membership, user, document: Document) -> bool:
    if document.document_type not in IDENTITY_DOCUMENT_TYPES:
        return True
    try:
        require_identity_document_access(db, membership, user, document)
    except HTTPException:
        return False
    return True


def _stored_documents(
    db: Session,
    membership,
    user,
    documents: list[Document],
) -> StoredDocumentList:
    rows: list[StoredDocumentRead] = []
    hidden = 0
    for document in documents:
        can_open = _can_open_document(db, membership, user, document)
        if not can_open:
            hidden += 1
        rows.append(
            StoredDocumentRead(
                id=document.id,
                document_type=document.document_type,
                original_filename=document.original_filename,
                uploaded_at=document.uploaded_at,
                can_open=can_open,
            )
        )
    return StoredDocumentList(documents=rows, hidden_count=hidden)


@router.get("/projects/{project_id}/documents", response_model=StoredDocumentList)
def list_project_documents(
    tenant_slug: str,
    project_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> StoredDocumentList:
    context = resolve_tenant(tenant_slug, actor, db)
    require_roles(
        db,
        context.membership,
        ("workforce.documents", "documents.read"),
        "Document read required",
    )
    project = db.scalar(
        select(Project).where(Project.id == project_id, Project.tenant_id == context.tenant.id)
    )
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found")
    documents = db.scalars(
        select(Document)
        .join(ProjectDocument, ProjectDocument.document_id == Document.id)
        .where(
            ProjectDocument.project_id == project.id,
            ProjectDocument.tenant_id == context.tenant.id,
            Document.tenant_id == context.tenant.id,
        )
        .order_by(Document.uploaded_at.desc())
    ).all()
    return _stored_documents(db, context.membership, actor.user, list(documents))


@router.get("/workers/{worker_id}/documents", response_model=StoredDocumentList)
def list_worker_documents(
    tenant_slug: str,
    worker_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> StoredDocumentList:
    context = resolve_tenant(tenant_slug, actor, db)
    require_roles(
        db,
        context.membership,
        ("workforce.documents", "documents.read"),
        "Document read required",
    )
    worker = db.scalar(
        select(Worker).where(Worker.id == worker_id, Worker.tenant_id == context.tenant.id)
    )
    if worker is None:
        raise HTTPException(status_code=404, detail="Worker not found")
    documents = db.scalars(
        select(Document)
        .join(WorkerDocument, WorkerDocument.document_id == Document.id)
        .where(
            WorkerDocument.worker_id == worker.id,
            WorkerDocument.tenant_id == context.tenant.id,
            Document.tenant_id == context.tenant.id,
        )
        .order_by(Document.uploaded_at.desc())
    ).all()
    return _stored_documents(db, context.membership, actor.user, list(documents))


@router.get("/documents/{document_id}/download")
def download_document(
    tenant_slug: str,
    document_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    context = resolve_tenant(tenant_slug, actor, db)
    require_roles(db, context.membership, ("workforce.documents", "documents.read"), "Document read required")
    document = db.scalar(
        select(Document).where(
            Document.id == document_id,
            Document.tenant_id == context.tenant.id,
        )
    )
    if document is None:
        raise HTTPException(status_code=404, detail="Document not found")
    require_identity_document_access(db, context.membership, actor.user, document)
    path = resolve_document_path(document.object_key, settings)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Document content not found")
    return FileResponse(
        path,
        media_type=document.detected_mime,
        filename=document.safe_filename,
        headers={"Cache-Control": "private, no-store"},
    )
