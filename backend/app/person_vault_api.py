"""Person-scoped profile document vault routes."""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db
from app.document_storage import delete_object_key, discard_stored, resolve_document_path, store_vault_file
from app.models import AuditEvent, Membership, PersonVaultDocument, User
from app.permissions import can_read_private_details, has_permission, require_private_details
from app.security import Actor, get_actor, parse_uuid, resolve_tenant

router = APIRouter(prefix="/api/v1/t/{tenant_slug}", tags=["person document vault"])

VAULT_DOCUMENT_TYPES: tuple[str, ...] = (
    "Offer letter",
    "Passport",
    "Employment agreement",
    "Visa copy",
    "MSA",
    "PO",
    "I9",
    "NDA",
    "NCA",
    "W9",
    "E-Verify",
    "W4",
    "Photo ID (Driving license / State ID)",
    "Resume",
    "Bank copy (bank details)",
    "Work authorization",
)

VAULT_EXPIRY_TYPES: frozenset[str] = frozenset(
    {
        "Passport",
        "Visa copy",
        "MSA",
        "PO",
        "Photo ID (Driving license / State ID)",
        "Work authorization",
    }
)

VAULT_IDENTITY_TYPES: frozenset[str] = frozenset(
    {
        "Passport",
        "Visa copy",
        "Photo ID (Driving license / State ID)",
        "I9",
        "Work authorization",
    }
)


class VaultDocumentRead(BaseModel):
    id: uuid.UUID
    membership_id: uuid.UUID
    document_type: str
    original_filename: str
    detected_mime: str
    byte_size: int
    expiry_date: date | None = None
    uploaded_at: datetime
    uploaded_by: uuid.UUID
    uploaded_by_name: str
    # True when private fields were removed because the reader's role can't see them.
    restricted: bool = False


def _tenant_clause(column, tenant_id: uuid.UUID | None):
    return column.is_(None) if tenant_id is None else column == tenant_id


def _audit(
    db: Session,
    tenant_id: uuid.UUID | None,
    actor_id: uuid.UUID,
    action: str,
    resource_id: uuid.UUID,
    reason: str | None = None,
) -> None:
    db.add(
        AuditEvent(
            tenant_id=tenant_id,
            actor_id=actor_id,
            action=action,
            resource_type="person_vault_document",
            resource_id=str(resource_id),
            reason=reason,
        )
    )


def _target_membership(db: Session, tenant_id: uuid.UUID, membership_id: uuid.UUID) -> Membership:
    membership = db.scalar(
        select(Membership).where(
            Membership.id == membership_id,
            Membership.tenant_id == tenant_id,
        )
    )
    if membership is None:
        raise HTTPException(status_code=404, detail="User not found")
    return membership


def _can_manage_vault(db: Session, membership: Membership) -> bool:
    return has_permission(db, membership, "users.manage")


def _require_vault_read(db: Session, actor_membership: Membership, owner: Membership) -> None:
    if actor_membership.id == owner.id:
        return
    if _can_manage_vault(db, actor_membership):
        return
    raise HTTPException(status_code=403, detail="You can only open your own document vault")


def _hides_identity_files(
    db: Session, actor_membership: Membership, owner: Membership
) -> bool:
    if actor_membership.id == owner.id:
        return False
    return not can_read_private_details(db, actor_membership)


def _hide_identity_fields(rows: list[VaultDocumentRead]) -> list[VaultDocumentRead]:
    return [
        row.model_copy(
            update={
                "original_filename": row.document_type,
                "expiry_date": None,
                "restricted": True,
            }
        )
        if row.document_type in VAULT_IDENTITY_TYPES
        else row
        for row in rows
    ]


def _require_vault_write(db: Session, actor_membership: Membership) -> None:
    if not _can_manage_vault(db, actor_membership):
        raise HTTPException(
            status_code=403,
            detail="Company admin permission is required to add vault documents",
        )


def _read_row(db: Session, row: PersonVaultDocument) -> VaultDocumentRead:
    uploader = db.get(User, row.uploaded_by)
    return VaultDocumentRead(
        id=row.id,
        membership_id=row.membership_id,
        document_type=row.document_type,
        original_filename=row.original_filename,
        detected_mime=row.detected_mime,
        byte_size=row.byte_size,
        expiry_date=row.expiry_date,
        uploaded_at=row.uploaded_at,
        uploaded_by=row.uploaded_by,
        uploaded_by_name=(uploader.display_name if uploader else "Company admin"),
    )


def list_for_membership(
    db: Session, tenant_id: uuid.UUID | None, membership_id: uuid.UUID
) -> list[VaultDocumentRead]:
    rows = list(
        db.scalars(
            select(PersonVaultDocument)
            .where(
                _tenant_clause(PersonVaultDocument.tenant_id, tenant_id),
                PersonVaultDocument.membership_id == membership_id,
            )
            .order_by(PersonVaultDocument.uploaded_at.desc())
        ).all()
    )
    return [_read_row(db, row) for row in rows]


def owned_document(
    db: Session,
    tenant_id: uuid.UUID | None,
    membership_id: uuid.UUID,
    document_id: uuid.UUID,
) -> PersonVaultDocument:
    row = db.scalar(
        select(PersonVaultDocument).where(
            PersonVaultDocument.id == document_id,
            _tenant_clause(PersonVaultDocument.tenant_id, tenant_id),
            PersonVaultDocument.membership_id == membership_id,
        )
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Document not found")
    return row


def vault_file_response(
    row: PersonVaultDocument,
    settings: Settings,
    *,
    inline: bool,
) -> FileResponse:
    path = resolve_document_path(row.object_key, settings)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Document content not found")
    disposition = "inline" if inline else "attachment"
    return FileResponse(
        path,
        media_type=row.detected_mime,
        filename=row.safe_filename,
        content_disposition_type=disposition,
        headers={"Cache-Control": "private, no-store"},
    )


def upload_for_membership(
    *,
    db: Session,
    settings: Settings,
    tenant_id: uuid.UUID | None,
    owner: Membership,
    actor: Actor,
    document_type: str,
    expiry_date: date | None,
    file: UploadFile,
) -> VaultDocumentRead:
    if document_type not in VAULT_DOCUMENT_TYPES:
        raise HTTPException(status_code=422, detail="Select a valid document type")
    if document_type in VAULT_EXPIRY_TYPES and expiry_date is None:
        raise HTTPException(status_code=422, detail="Expiry date is required for this document type")
    if document_type not in VAULT_EXPIRY_TYPES:
        expiry_date = None

    document_id = uuid.uuid4()
    stored = store_vault_file(
        file.file,
        file.filename or "document",
        tenant_id,
        owner.id,
        document_id,
        settings,
    )
    row = PersonVaultDocument(
        id=document_id,
        tenant_id=tenant_id,
        membership_id=owner.id,
        document_type=document_type,
        object_key=stored.object_key,
        original_filename=(file.filename or "document")[:255],
        safe_filename=stored.safe_filename,
        detected_mime=stored.detected_mime,
        byte_size=stored.byte_size,
        checksum_sha256=stored.checksum_sha256,
        expiry_date=expiry_date,
        uploaded_by=actor.user.id,
        uploaded_at=datetime.now(UTC),
    )
    db.add(row)
    try:
        db.flush()
        _audit(
            db,
            tenant_id,
            actor.user.id,
            "person_vault.upload",
            row.id,
            f"membership={owner.id}; type={document_type}",
        )
        db.commit()
        db.refresh(row)
    except Exception:
        db.rollback()
        discard_stored(stored, settings)
        raise
    return _read_row(db, row)


@router.get("/me/vault-documents", response_model=list[VaultDocumentRead])
def list_my_vault_documents(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[VaultDocumentRead]:
    context = resolve_tenant(tenant_slug, actor, db)
    return list_for_membership(db, context.tenant.id, context.membership.id)


@router.post(
    "/me/vault-documents",
    response_model=VaultDocumentRead,
    status_code=status.HTTP_201_CREATED,
)
def upload_my_vault_document(
    tenant_slug: str,
    document_type: str = Form(),
    expiry_date: date | None = Form(default=None),
    file: UploadFile = File(),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> VaultDocumentRead:
    context = resolve_tenant(tenant_slug, actor, db)
    _require_vault_write(db, context.membership)
    return upload_for_membership(
        db=db,
        settings=settings,
        tenant_id=context.tenant.id,
        owner=context.membership,
        actor=actor,
        document_type=document_type,
        expiry_date=expiry_date,
        file=file,
    )


@router.get("/me/vault-documents/{document_id}/download")
def download_my_vault_document(
    tenant_slug: str,
    document_id: uuid.UUID,
    inline: bool = Query(default=False),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    context = resolve_tenant(tenant_slug, actor, db)
    row = owned_document(db, context.tenant.id, context.membership.id, document_id)
    return vault_file_response(row, settings, inline=inline)


@router.get("/staff/{membership_id}/vault-documents", response_model=list[VaultDocumentRead])
def list_staff_vault_documents(
    tenant_slug: str,
    membership_id: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[VaultDocumentRead]:
    context = resolve_tenant(tenant_slug, actor, db)
    owner = _target_membership(db, context.tenant.id, parse_uuid(membership_id))
    _require_vault_read(db, context.membership, owner)
    rows = list_for_membership(db, context.tenant.id, owner.id)
    if _hides_identity_files(db, context.membership, owner):
        return _hide_identity_fields(rows)
    return rows


@router.post(
    "/staff/{membership_id}/vault-documents",
    response_model=VaultDocumentRead,
    status_code=status.HTTP_201_CREATED,
)
def upload_staff_vault_document(
    tenant_slug: str,
    membership_id: str,
    document_type: str = Form(),
    expiry_date: date | None = Form(default=None),
    file: UploadFile = File(),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> VaultDocumentRead:
    context = resolve_tenant(tenant_slug, actor, db)
    _require_vault_write(db, context.membership)
    owner = _target_membership(db, context.tenant.id, parse_uuid(membership_id))
    return upload_for_membership(
        db=db,
        settings=settings,
        tenant_id=context.tenant.id,
        owner=owner,
        actor=actor,
        document_type=document_type,
        expiry_date=expiry_date,
        file=file,
    )


@router.get("/staff/{membership_id}/vault-documents/{document_id}/download")
def download_staff_vault_document(
    tenant_slug: str,
    membership_id: str,
    document_id: uuid.UUID,
    inline: bool = Query(default=False),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    context = resolve_tenant(tenant_slug, actor, db)
    owner = _target_membership(db, context.tenant.id, parse_uuid(membership_id))
    _require_vault_read(db, context.membership, owner)
    row = owned_document(db, context.tenant.id, owner.id, document_id)
    if row.document_type in VAULT_IDENTITY_TYPES and _hides_identity_files(
        db, context.membership, owner
    ):
        require_private_details(db, context.membership)
    return vault_file_response(row, settings, inline=inline)


@router.delete("/staff/{membership_id}/vault-documents/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_staff_vault_document(
    tenant_slug: str,
    membership_id: str,
    document_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> None:
    context = resolve_tenant(tenant_slug, actor, db)
    _require_vault_write(db, context.membership)
    owner = _target_membership(db, context.tenant.id, parse_uuid(membership_id))
    row = owned_document(db, context.tenant.id, owner.id, document_id)
    object_key = row.object_key
    db.delete(row)
    _audit(db, context.tenant.id, actor.user.id, "person_vault.delete", document_id)
    db.commit()
    delete_object_key(object_key, settings)
