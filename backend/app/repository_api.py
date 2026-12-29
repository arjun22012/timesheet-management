import json
import secrets
import uuid
from datetime import UTC, date, datetime

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, UploadFile, status
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db, set_tenant_context
from app.document_storage import (
    delete_object_key,
    discard_stored,
    resolve_document_path,
    validate_and_store,
)
from app.models import AuditEvent, Client, Implementation, Vendor
from app.repository_schemas import (
    CategoryCreate,
    CategoryRead,
    DisposalComplete,
    DisposalRead,
    DisposalRequest,
    DocumentVersionRead,
    ExtractionCallback,
    ExtractionJobRead,
    HoldRelease,
    LegalHoldCreate,
    LegalHoldRead,
    RepositoryDocumentRead,
    RepositoryDocumentUpdate,
    RetentionPolicyCreate,
    RetentionPolicyRead,
)
from app.security import Actor, get_actor, resolve_tenant
from app.workforce_models import (
    ClientDocument,
    DisposalJob,
    Document,
    DocumentCategory,
    DocumentExtraction,
    DocumentVersion,
    ExtractionJob,
    ImplementationDocument,
    LegalHold,
    Project,
    ProjectDocument,
    RetentionPolicy,
    VendorDocument,
)

router = APIRouter(prefix="/api/v1/t/{tenant_slug}", tags=["document repository"])
internal_router = APIRouter(prefix="/internal/v1", tags=["internal extraction"])
from app.identity_access import own_worker_document_ids, require_identity_document_access
from app.permissions import (
    IDENTITY_DOCUMENT_TYPES,
    can_read_private_details,
    require_permission,
    require_private_details,
)


def require_role(db, membership, permission: str, detail: str) -> None:
    require_permission(db, membership, permission, detail=detail)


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


DEFAULT_DOCUMENT_CATEGORIES: tuple[tuple[str, list[str], bool], ...] = (
    ("Master Service Agreements", ["MSA"], False),
    ("Purchase Orders", ["PO"], True),
    ("Contracts", ["OTHER_CONTRACT"], True),
)


def ensure_default_document_categories(
    db: Session,
    *,
    tenant_id,
    actor_id,
) -> None:
    """Seed standard categories when a tenant repository is empty."""
    existing = db.scalar(
        select(DocumentCategory.id).where(DocumentCategory.tenant_id == tenant_id).limit(1)
    )
    if existing is not None:
        return
    for name, allowed_types, expiry_required in DEFAULT_DOCUMENT_CATEGORIES:
        db.add(
            DocumentCategory(
                tenant_id=tenant_id,
                name=name,
                description=f"Default {name.lower()} repository category.",
                allowed_document_types=allowed_types,
                expiry_required=expiry_required,
                sensitivity="CONFIDENTIAL",
                created_by=actor_id,
            )
        )
    db.commit()


@router.get("/document-categories", response_model=list[CategoryRead])
def list_categories(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[DocumentCategory]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "documents.read", "Document repository read required")
    ensure_default_document_categories(
        db, tenant_id=context.tenant.id, actor_id=actor.user.id
    )
    return list(
        db.scalars(
            select(DocumentCategory)
            .where(DocumentCategory.tenant_id == context.tenant.id)
            .order_by(DocumentCategory.name)
        ).all()
    )


@router.post(
    "/document-categories",
    response_model=CategoryRead,
    status_code=status.HTTP_201_CREATED,
)
def create_category(
    tenant_slug: str,
    payload: CategoryCreate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> DocumentCategory:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "documents.governance", "Category management required")
    category = DocumentCategory(
        tenant_id=context.tenant.id,
        created_by=actor.user.id,
        **payload.model_dump(),
    )
    db.add(category)
    try:
        db.flush()
        audit(
            db,
            context.tenant.id,
            actor.user.id,
            "document_category.create",
            "document_category",
            category.id,
        )
        db.commit()
        db.refresh(category)
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(status_code=409, detail="Category already exists") from error
    return category


@router.get("/retention-policies", response_model=list[RetentionPolicyRead])
def list_retention_policies(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[RetentionPolicy]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "documents.governance", "Retention policy read required")
    return list(
        db.scalars(
            select(RetentionPolicy)
            .where(RetentionPolicy.tenant_id == context.tenant.id)
            .order_by(RetentionPolicy.name)
        ).all()
    )


@router.post(
    "/retention-policies",
    response_model=RetentionPolicyRead,
    status_code=status.HTTP_201_CREATED,
)
def create_retention_policy(
    tenant_slug: str,
    payload: RetentionPolicyCreate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> RetentionPolicy:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "documents.governance", "Retention policy management required")
    if payload.category_id and not db.scalar(
        select(DocumentCategory.id).where(
            DocumentCategory.id == payload.category_id,
            DocumentCategory.tenant_id == context.tenant.id,
        )
    ):
        raise HTTPException(status_code=404, detail="Category not found")
    policy = RetentionPolicy(
        tenant_id=context.tenant.id,
        created_by=actor.user.id,
        **payload.model_dump(),
    )
    db.add(policy)
    try:
        db.flush()
        audit(
            db,
            context.tenant.id,
            actor.user.id,
            "retention_policy.create",
            "retention_policy",
            policy.id,
        )
        db.commit()
        db.refresh(policy)
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(status_code=409, detail="Retention policy already exists") from error
    return policy


def validate_owner(
    db: Session,
    tenant_id: uuid.UUID,
    owner_type: str,
    owner_id: uuid.UUID,
) -> None:
    columns = {
        "PROJECT": (Project.id, Project.tenant_id),
        "CLIENT": (Client.id, Client.tenant_id),
        "IMPLEMENTATION": (Implementation.id, Implementation.tenant_id),
        "VENDOR": (Vendor.id, Vendor.tenant_id),
    }.get(owner_type)
    if columns is None:
        raise HTTPException(status_code=422, detail="Unsupported owner type")
    id_column, tenant_column = columns
    if not db.scalar(select(id_column).where(id_column == owner_id, tenant_column == tenant_id)):
        raise HTTPException(status_code=404, detail="Document owner not found")


def add_owner(
    db: Session,
    tenant_id: uuid.UUID,
    document_id: uuid.UUID,
    owner_type: str,
    owner_id: uuid.UUID,
) -> None:
    owner_class = {
        "PROJECT": ProjectDocument,
        "CLIENT": ClientDocument,
        "IMPLEMENTATION": ImplementationDocument,
        "VENDOR": VendorDocument,
    }[owner_type]
    id_field = {
        "PROJECT": "project_id",
        "CLIENT": "client_id",
        "IMPLEMENTATION": "implementation_id",
        "VENDOR": "vendor_id",
    }[owner_type]
    db.add(
        owner_class(
            document_id=document_id,
            tenant_id=tenant_id,
            **{id_field: owner_id},
        )
    )


@router.post(
    "/documents",
    response_model=RepositoryDocumentRead,
    status_code=status.HTTP_201_CREATED,
)
def upload_repository_document(
    tenant_slug: str,
    category_id: uuid.UUID = Form(),
    retention_policy_id: uuid.UUID | None = Form(default=None),
    document_type: str = Form(pattern=r"^(MSA|PO|OTHER_CONTRACT)$"),
    title: str = Form(min_length=2, max_length=200),
    description: str | None = Form(default=None, max_length=4000),
    expiration_date: date | None = Form(default=None),
    owner_type: str = Form(pattern=r"^(PROJECT|CLIENT|IMPLEMENTATION|VENDOR)$"),
    owner_id: uuid.UUID = Form(),
    metadata_json: str = Form(default="{}"),
    file: UploadFile = File(),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Document:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "documents.upload", "Document upload required")
    category = db.scalar(
        select(DocumentCategory).where(
            DocumentCategory.id == category_id,
            DocumentCategory.tenant_id == context.tenant.id,
            DocumentCategory.active.is_(True),
        )
    )
    if category is None or document_type not in category.allowed_document_types:
        raise HTTPException(status_code=422, detail="Category does not allow this document type")
    if category.expiry_required and expiration_date is None:
        raise HTTPException(status_code=422, detail="Expiration date is required")
    if retention_policy_id and not db.scalar(
        select(RetentionPolicy.id).where(
            RetentionPolicy.id == retention_policy_id,
            RetentionPolicy.tenant_id == context.tenant.id,
            RetentionPolicy.active.is_(True),
        )
    ):
        raise HTTPException(status_code=404, detail="Retention policy not found")
    validate_owner(db, context.tenant.id, owner_type, owner_id)
    try:
        metadata = json.loads(metadata_json)
    except json.JSONDecodeError as error:
        raise HTTPException(status_code=422, detail="Metadata must be valid JSON") from error
    if not isinstance(metadata, dict) or len(metadata) > 30:
        raise HTTPException(
            status_code=422,
            detail="Metadata must be an object with at most 30 keys",
        )

    document_id = uuid.uuid4()
    stored = validate_and_store(
        file.file,
        file.filename or "document",
        context.tenant.id,
        document_id,
        settings,
    )
    version_id = uuid.uuid4()
    document = Document(
        id=document_id,
        tenant_id=context.tenant.id,
        category_id=category.id,
        retention_policy_id=retention_policy_id,
        document_type=document_type,
        title=title,
        description=description,
        expiration_date=expiration_date,
        metadata_json=metadata,
        current_version_id=None,
        object_key=stored.object_key,
        original_filename=(file.filename or "document")[:255],
        safe_filename=stored.safe_filename,
        detected_mime=stored.detected_mime,
        byte_size=stored.byte_size,
        checksum_sha256=stored.checksum_sha256,
        uploaded_by=actor.user.id,
        updated_at=datetime.now(UTC),
    )
    version = DocumentVersion(
        id=version_id,
        tenant_id=context.tenant.id,
        document_id=document.id,
        version_number=1,
        object_key=stored.object_key,
        original_filename=document.original_filename,
        safe_filename=stored.safe_filename,
        detected_mime=stored.detected_mime,
        byte_size=stored.byte_size,
        checksum_sha256=stored.checksum_sha256,
        uploaded_by=actor.user.id,
    )
    job = ExtractionJob(
        tenant_id=context.tenant.id,
        document_id=document.id,
        provider="local-safe-fallback",
        status="MANUAL_REVIEW",
        attempts=1,
        created_by=actor.user.id,
        updated_at=datetime.now(UTC),
    )
    try:
        db.add(document)
        db.flush()
        db.add(version)
        db.flush()
        document.current_version_id = version.id
        db.add(job)
        add_owner(db, context.tenant.id, document.id, owner_type, owner_id)
        audit(
            db,
            context.tenant.id,
            actor.user.id,
            "repository_document.upload",
            "document",
            document.id,
            f"owner={owner_type}; version=1; checksum={stored.checksum_sha256}",
        )
        db.commit()
        db.refresh(document)
    except Exception:
        db.rollback()
        discard_stored(stored, settings)
        raise
    return document


@router.get("/documents", response_model=list[RepositoryDocumentRead])
def search_documents(
    tenant_slug: str,
    query: str | None = None,
    category_id: uuid.UUID | None = None,
    document_type: str | None = None,
    status_filter: str | None = None,
    expires_before: date | None = None,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[RepositoryDocumentRead]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "documents.read", "Document repository read required")
    statement = select(Document).where(Document.tenant_id == context.tenant.id)
    private_details = can_read_private_details(db, context.membership)
    own_ids = own_worker_document_ids(context.tenant.id, actor.user)
    if not private_details and (query or expires_before):
        # A match would reveal the hidden description or expiry date.
        statement = statement.where(
            or_(
                Document.document_type.not_in(IDENTITY_DOCUMENT_TYPES),
                Document.id.in_(own_ids),
            )
        )
    if query:
        pattern = f"%{query[:100]}%"
        statement = statement.where(
            or_(Document.title.ilike(pattern), Document.description.ilike(pattern))
        )
    if category_id:
        statement = statement.where(Document.category_id == category_id)
    if document_type:
        statement = statement.where(Document.document_type == document_type)
    if status_filter:
        statement = statement.where(Document.status == status_filter)
    if expires_before:
        statement = statement.where(Document.expiration_date <= expires_before)
    rows = [
        RepositoryDocumentRead.model_validate(document)
        for document in db.scalars(statement.order_by(Document.updated_at.desc())).all()
    ]
    if private_details:
        return rows
    own = set(db.scalars(own_ids).all())
    return [
        row.model_copy(
            update={
                "description": None,
                "expiration_date": None,
                "metadata_json": {},
                "restricted": True,
            }
        )
        if row.document_type in IDENTITY_DOCUMENT_TYPES and row.id not in own
        else row
        for row in rows
    ]


@router.patch("/documents/{document_id}", response_model=RepositoryDocumentRead)
def update_repository_document(
    tenant_slug: str,
    document_id: uuid.UUID,
    payload: RepositoryDocumentUpdate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> Document:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(
        db, context.membership, "documents.governance", "Document metadata edit required"
    )
    document = db.scalar(
        select(Document).where(
            Document.id == document_id,
            Document.tenant_id == context.tenant.id,
        )
    )
    if document is None:
        raise HTTPException(status_code=404, detail="Document not found")
    if document.document_type in IDENTITY_DOCUMENT_TYPES:
        # Otherwise relabelling a passport as a contract would unlock its download.
        require_private_details(db, context.membership)
    updates = payload.model_dump(exclude_unset=True)
    category_id = updates.get("category_id", document.category_id)
    document_type = updates.get("document_type", document.document_type)
    expiration_date = (
        updates["expiration_date"] if "expiration_date" in updates else document.expiration_date
    )
    if category_id:
        category = db.scalar(
            select(DocumentCategory).where(
                DocumentCategory.id == category_id,
                DocumentCategory.tenant_id == context.tenant.id,
                DocumentCategory.active.is_(True),
            )
        )
        if category is None:
            raise HTTPException(status_code=404, detail="Category not found")
        if document_type not in category.allowed_document_types:
            raise HTTPException(
                status_code=422, detail="Category does not allow this document type"
            )
        if category.expiry_required and expiration_date is None:
            raise HTTPException(status_code=422, detail="Expiration date is required")
    for name, value in updates.items():
        setattr(document, name, value)
    document.updated_at = datetime.now(UTC)
    audit(
        db,
        context.tenant.id,
        actor.user.id,
        "document.update",
        "document",
        document.id,
    )
    db.commit()
    db.refresh(document)
    return document


@router.get("/documents/{document_id}/versions", response_model=list[DocumentVersionRead])
def list_versions(
    tenant_slug: str,
    document_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[DocumentVersion]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "documents.read", "Document repository read required")
    document = db.scalar(
        select(Document).where(
            Document.id == document_id,
            Document.tenant_id == context.tenant.id,
        )
    )
    if document is not None:
        require_identity_document_access(db, context.membership, actor.user, document)
    return list(
        db.scalars(
            select(DocumentVersion)
            .where(
                DocumentVersion.document_id == document_id,
                DocumentVersion.tenant_id == context.tenant.id,
            )
            .order_by(DocumentVersion.version_number.desc())
        ).all()
    )


@router.post("/documents/{document_id}/replace", response_model=DocumentVersionRead)
def replace_document(
    tenant_slug: str,
    document_id: uuid.UUID,
    file: UploadFile = File(),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> DocumentVersion:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "documents.upload", "Document replacement required")
    document = db.scalar(
        select(Document).where(
            Document.id == document_id,
            Document.tenant_id == context.tenant.id,
        )
    )
    if document is None:
        raise HTTPException(status_code=404, detail="Document not found")
    previous = db.scalar(
        select(DocumentVersion)
        .where(
            DocumentVersion.document_id == document.id,
            DocumentVersion.tenant_id == context.tenant.id,
        )
        .order_by(DocumentVersion.version_number.desc())
    )
    next_number = (previous.version_number if previous else 0) + 1
    version_id = uuid.uuid4()
    stored = validate_and_store(
        file.file,
        file.filename or "document",
        context.tenant.id,
        version_id,
        settings,
    )
    version = DocumentVersion(
        id=version_id,
        tenant_id=context.tenant.id,
        document_id=document.id,
        version_number=next_number,
        object_key=stored.object_key,
        original_filename=(file.filename or "document")[:255],
        safe_filename=stored.safe_filename,
        detected_mime=stored.detected_mime,
        byte_size=stored.byte_size,
        checksum_sha256=stored.checksum_sha256,
        uploaded_by=actor.user.id,
        replaced_version_id=previous.id if previous else None,
    )
    db.add(version)
    try:
        db.flush()
        document.object_key = version.object_key
        document.original_filename = version.original_filename
        document.safe_filename = version.safe_filename
        document.detected_mime = version.detected_mime
        document.byte_size = version.byte_size
        document.checksum_sha256 = version.checksum_sha256
        document.status = "PENDING_REVIEW"
        document.updated_at = datetime.now(UTC)
        document.current_version_id = version.id
        audit(
            db,
            context.tenant.id,
            actor.user.id,
            "document.replace",
            "document",
            document.id,
            f"version={next_number}; checksum={stored.checksum_sha256}",
        )
        db.commit()
        db.refresh(version)
    except Exception:
        db.rollback()
        discard_stored(stored, settings)
        raise
    return version


@router.post("/legal-holds", response_model=LegalHoldRead, status_code=status.HTTP_201_CREATED)
def create_legal_hold(
    tenant_slug: str,
    payload: LegalHoldCreate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> LegalHold:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "documents.governance", "Legal hold management required")
    if not db.scalar(
        select(Document.id).where(
            Document.id == payload.document_id,
            Document.tenant_id == context.tenant.id,
        )
    ):
        raise HTTPException(status_code=404, detail="Document not found")
    hold = LegalHold(
        tenant_id=context.tenant.id,
        created_by=actor.user.id,
        **payload.model_dump(),
    )
    db.add(hold)
    db.flush()
    audit(
        db,
        context.tenant.id,
        actor.user.id,
        "legal_hold.create",
        "legal_hold",
        hold.id,
        payload.reason,
    )
    db.commit()
    db.refresh(hold)
    return hold


@router.post("/legal-holds/{hold_id}/release", response_model=LegalHoldRead)
def release_legal_hold(
    tenant_slug: str,
    hold_id: uuid.UUID,
    payload: HoldRelease,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> LegalHold:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "documents.governance", "Legal hold management required")
    hold = db.scalar(
        select(LegalHold).where(
            LegalHold.id == hold_id,
            LegalHold.tenant_id == context.tenant.id,
            LegalHold.active.is_(True),
        )
    )
    if hold is None:
        raise HTTPException(status_code=404, detail="Active legal hold not found")
    hold.active = False
    hold.released_by = actor.user.id
    hold.released_at = datetime.now(UTC)
    hold.release_reason = payload.reason
    audit(
        db,
        context.tenant.id,
        actor.user.id,
        "legal_hold.release",
        "legal_hold",
        hold.id,
        payload.reason,
    )
    db.commit()
    db.refresh(hold)
    return hold


@router.get("/disposal-jobs", response_model=list[DisposalRead])
def list_disposal_jobs(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[DisposalJob]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "documents.governance", "Disposal workflow read required")
    return list(
        db.scalars(
            select(DisposalJob)
            .where(DisposalJob.tenant_id == context.tenant.id)
            .order_by(DisposalJob.requested_at.desc())
        ).all()
    )


@router.post("/disposal-jobs", response_model=DisposalRead, status_code=status.HTTP_201_CREATED)
def request_disposal(
    tenant_slug: str,
    payload: DisposalRequest,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> DisposalJob:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "documents.governance", "Disposal workflow required")
    document = db.scalar(
        select(Document).where(
            Document.id == payload.document_id,
            Document.tenant_id == context.tenant.id,
        )
    )
    if document is None:
        raise HTTPException(status_code=404, detail="Document not found")
    policy = (
        db.get(RetentionPolicy, document.retention_policy_id)
        if document.retention_policy_id
        else None
    )
    has_hold = db.scalar(
        select(func.count(LegalHold.id)).where(
            LegalHold.document_id == document.id,
            LegalHold.tenant_id == context.tenant.id,
            LegalHold.active.is_(True),
        )
    )
    job = DisposalJob(
        tenant_id=context.tenant.id,
        document_id=document.id,
        action=policy.disposal_action if policy else "ARCHIVE",
        status="BLOCKED" if has_hold else "PENDING_APPROVAL",
        reason=payload.reason,
        requested_by=actor.user.id,
    )
    db.add(job)
    db.flush()
    audit(
        db,
        context.tenant.id,
        actor.user.id,
        "disposal.request",
        "disposal_job",
        job.id,
        "blocked by legal hold" if has_hold else payload.reason,
    )
    db.commit()
    db.refresh(job)
    return job


@router.post("/disposal-jobs/{job_id}/complete", response_model=DisposalRead)
def complete_disposal(
    tenant_slug: str,
    job_id: uuid.UUID,
    payload: DisposalComplete,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> DisposalJob:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "documents.governance", "Disposal approval required")
    job = db.scalar(
        select(DisposalJob).where(
            DisposalJob.id == job_id,
            DisposalJob.tenant_id == context.tenant.id,
        )
    )
    if job is None or job.status != "PENDING_APPROVAL":
        raise HTTPException(status_code=409, detail="Disposal job is not approvable")
    if db.scalar(
        select(func.count(LegalHold.id)).where(
            LegalHold.document_id == job.document_id,
            LegalHold.tenant_id == context.tenant.id,
            LegalHold.active.is_(True),
        )
    ):
        raise HTTPException(status_code=409, detail="Active legal hold blocks disposal")
    document = db.get(Document, job.document_id)
    assert document is not None
    if job.action == "DELETE":
        versions = db.scalars(
            select(DocumentVersion).where(
                DocumentVersion.document_id == document.id,
                DocumentVersion.tenant_id == context.tenant.id,
            )
        ).all()
        for version in versions:
            delete_object_key(version.object_key, settings)
    document.status = "ARCHIVED"
    document.updated_at = datetime.now(UTC)
    job.status = "COMPLETED"
    job.evidence = payload.evidence
    job.completed_by = actor.user.id
    job.completed_at = datetime.now(UTC)
    audit(
        db,
        context.tenant.id,
        actor.user.id,
        "disposal.complete",
        "disposal_job",
        job.id,
        payload.evidence,
    )
    db.commit()
    db.refresh(job)
    return job


@router.get("/documents/{document_id}/extractions", response_model=list[ExtractionJobRead])
def list_extraction_jobs(
    tenant_slug: str,
    document_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[ExtractionJob]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "documents.read", "Extraction status read required")
    return list(
        db.scalars(
            select(ExtractionJob)
            .where(
                ExtractionJob.document_id == document_id,
                ExtractionJob.tenant_id == context.tenant.id,
            )
            .order_by(ExtractionJob.created_at.desc())
        ).all()
    )


@router.post("/documents/{document_id}/extractions/retry", response_model=ExtractionJobRead)
def retry_extraction(
    tenant_slug: str,
    document_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> ExtractionJob:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "documents.upload", "Extraction retry required")
    if not db.scalar(
        select(Document.id).where(
            Document.id == document_id,
            Document.tenant_id == context.tenant.id,
        )
    ):
        raise HTTPException(status_code=404, detail="Document not found")
    prior_attempts = db.scalar(
        select(func.max(ExtractionJob.attempts)).where(
            ExtractionJob.document_id == document_id,
            ExtractionJob.tenant_id == context.tenant.id,
        )
    )
    job = ExtractionJob(
        tenant_id=context.tenant.id,
        document_id=document_id,
        provider="local-safe-fallback",
        status="MANUAL_REVIEW",
        attempts=(prior_attempts or 0) + 1,
        created_by=actor.user.id,
        updated_at=datetime.now(UTC),
    )
    db.add(job)
    db.flush()
    audit(
        db,
        context.tenant.id,
        actor.user.id,
        "extraction.retry",
        "extraction_job",
        job.id,
        "Local fallback requires manual review",
    )
    db.commit()
    db.refresh(job)
    return job


@router.get("/documents/{document_id}/audit-events")
def document_audit_events(
    tenant_slug: str,
    document_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[dict[str, object]]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_role(db, context.membership, "audit.read", "Audit read required")
    events = db.scalars(
        select(AuditEvent)
        .where(
            AuditEvent.tenant_id == context.tenant.id,
            AuditEvent.resource_id == str(document_id),
        )
        .order_by(AuditEvent.created_at.desc())
    ).all()
    return [
        {
            "id": str(event.id),
            "action": event.action,
            "reason": event.reason,
            "created_at": event.created_at,
        }
        for event in events
    ]


@internal_router.post("/extraction-callbacks/local", response_model=ExtractionJobRead)
def extraction_callback(
    payload: ExtractionCallback,
    x_extraction_secret: str = Header(default="", alias="X-Extraction-Secret"),
    settings: Settings = Depends(get_settings),
    db: Session = Depends(get_db),
) -> ExtractionJob:
    if not secrets.compare_digest(x_extraction_secret, settings.extraction_callback_secret):
        raise HTTPException(status_code=401, detail="Invalid extraction callback credentials")
    set_tenant_context(db, str(payload.tenant_id))
    job = db.scalar(
        select(ExtractionJob).where(
            ExtractionJob.id == payload.job_id,
            ExtractionJob.tenant_id == payload.tenant_id,
        )
    )
    if job is None:
        raise HTTPException(status_code=404, detail="Extraction job not found")
    if job.status == "SUCCEEDED":
        return job
    job.status = payload.status
    job.last_error = payload.error
    job.updated_at = datetime.now(UTC)
    if payload.status in {"SUCCEEDED", "MANUAL_REVIEW"}:
        extraction = db.scalar(
            select(DocumentExtraction).where(
                DocumentExtraction.document_id == job.document_id,
                DocumentExtraction.tenant_id == job.tenant_id,
            )
        )
        if extraction is None:
            extraction = DocumentExtraction(
                tenant_id=job.tenant_id,
                document_id=job.document_id,
                provider=job.provider,
                provider_version="callback-v1",
                proposed_expiry_date=payload.proposed_expiry_date,
                confidence=payload.confidence,
                status="MANUAL_REVIEW",
                requires_manual_review=True,
            )
            db.add(extraction)
        else:
            extraction.proposed_expiry_date = payload.proposed_expiry_date
            extraction.confidence = payload.confidence
            extraction.status = "MANUAL_REVIEW"
            extraction.requires_manual_review = True
    db.commit()
    db.refresh(job)
    return job
