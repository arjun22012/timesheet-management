"""Who may open passport and visa files stored in the document repository."""

from __future__ import annotations

import uuid

from sqlalchemy import Select, func, select
from sqlalchemy.orm import Session

from app.models import Membership, User
from app.permissions import IDENTITY_DOCUMENT_TYPES, require_private_details
from app.workforce_models import Document, Worker, WorkerDocument


def is_own_worker(worker: Worker, user: User) -> bool:
    return worker.work_email.strip().lower() == user.email.strip().lower()


def own_worker_document_ids(tenant_id: uuid.UUID, user: User) -> Select[tuple[uuid.UUID]]:
    return (
        select(WorkerDocument.document_id)
        .join(Worker, Worker.id == WorkerDocument.worker_id)
        .where(
            WorkerDocument.tenant_id == tenant_id,
            Worker.tenant_id == tenant_id,
            func.lower(Worker.work_email) == user.email.strip().lower(),
        )
    )


def require_identity_document_access(
    db: Session, membership: Membership, user: User, document: Document
) -> None:
    """Passport and visa files need the private details permission, except a person's own."""
    if document.document_type not in IDENTITY_DOCUMENT_TYPES:
        return
    own = db.scalar(
        own_worker_document_ids(membership.tenant_id, user).where(
            WorkerDocument.document_id == document.id
        )
    )
    if own is None:
        require_private_details(db, membership)
