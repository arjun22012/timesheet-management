"""Independent client mapping tracks + project-level / cyclic entity edges."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.mapping_schemas import (
    ClientWorkerAssociationCreate,
    ClientWorkerAssociationRead,
    ClientWorkerAssociationUpdate,
    EntityMappingCreate,
    EntityMappingRead,
    EntityMappingUpdate,
    ProjectPartyLinkCreate,
    ProjectPartyLinkRead,
    ProjectPartyLinkUpdate,
    TenantSettingsRead,
    TenantSettingsUpdate,
)
from app.models import AuditEvent, Client, Implementation, Tenant, Vendor
from app.party_link_service import (
    canonicalize_endpoints,
    pair_kind_for_types,
    sync_project_primary_parties,
)
from app.permissions import require_permission
from app.security import Actor, get_actor, resolve_tenant
from app.workforce_models import (
    ClientWorkerAssociation,
    EntityMapping,
    Project,
    ProjectPartyLink,
    Worker,
)

router = APIRouter(prefix="/api/v1/t/{tenant_slug}", tags=["client mapping tracks"])

ENTITY_TYPES = frozenset({"CLIENT", "IMPLEMENTATION", "VENDOR", "WORKER", "PROJECT"})


def _require_mapping(db: Session, membership) -> None:
    require_permission(
        db,
        membership,
        "operations.mapping",
        detail="Mapping permission required",
    )


def _require_configure(db: Session, membership) -> None:
    require_permission(
        db,
        membership,
        "company.configure",
        detail="Company configure permission required",
    )


def _get_client(db: Session, tenant_id: uuid.UUID, client_id: uuid.UUID) -> Client:
    client = db.scalar(
        select(Client).where(Client.id == client_id, Client.tenant_id == tenant_id)
    )
    if client is None:
        raise HTTPException(status_code=404, detail="Client not found")
    return client


def _get_worker(db: Session, tenant_id: uuid.UUID, worker_id: uuid.UUID) -> Worker:
    worker = db.scalar(
        select(Worker).where(Worker.id == worker_id, Worker.tenant_id == tenant_id)
    )
    if worker is None:
        raise HTTPException(status_code=404, detail="Worker not found")
    return worker


def _entity_exists(
    db: Session, tenant_id: uuid.UUID, entity_type: str, entity_id: uuid.UUID
) -> bool:
    table = {
        "CLIENT": Client,
        "IMPLEMENTATION": Implementation,
        "VENDOR": Vendor,
        "WORKER": Worker,
        "PROJECT": Project,
    }[entity_type]
    return (
        db.scalar(select(table.id).where(table.id == entity_id, table.tenant_id == tenant_id))
        is not None
    )


@router.get("/settings", response_model=TenantSettingsRead)
def get_tenant_settings(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> TenantSettingsRead:
    context = resolve_tenant(tenant_slug, actor, db)
    tenant = context.tenant
    return TenantSettingsRead(
        worker_display_label="consultant",
        timezone=tenant.timezone,
        locale=tenant.locale,
        currency=tenant.currency,
    )


@router.patch("/settings", response_model=TenantSettingsRead)
def update_tenant_settings(
    tenant_slug: str,
    payload: TenantSettingsUpdate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> TenantSettingsRead:
    context = resolve_tenant(tenant_slug, actor, db)
    _require_configure(db, context.membership)
    tenant = db.scalar(select(Tenant).where(Tenant.id == context.tenant.id))
    if tenant is None:
        raise HTTPException(status_code=404, detail="Tenant not found")
    # Person label is permanently consultant; never write worker_display_label.
    tenant.worker_display_label = "consultant"
    changed: list[str] = ["worker_display_label=consultant"]
    if payload.timezone is not None:
        tenant.timezone = payload.timezone
        changed.append(f"timezone={payload.timezone}")
    if payload.locale is not None:
        tenant.locale = payload.locale
        changed.append(f"locale={payload.locale}")
    if payload.currency is not None:
        tenant.currency = payload.currency
        changed.append(f"currency={payload.currency}")
    db.add(
        AuditEvent(
            tenant_id=tenant.id,
            actor_id=actor.user.id,
            action="tenant.settings.update",
            resource_type="tenant",
            resource_id=str(tenant.id),
            reason="; ".join(changed),
        )
    )
    db.commit()
    db.refresh(tenant)
    return TenantSettingsRead(
        worker_display_label="consultant",
        timezone=tenant.timezone,
        locale=tenant.locale,
        currency=tenant.currency,
    )


@router.get(
    "/client-worker-associations",
    response_model=list[ClientWorkerAssociationRead],
)
def list_client_worker_associations(
    tenant_slug: str,
    client_id: uuid.UUID | None = None,
    worker_id: uuid.UUID | None = None,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[ClientWorkerAssociation]:
    context = resolve_tenant(tenant_slug, actor, db)
    _require_mapping(db, context.membership)
    query = select(ClientWorkerAssociation).where(
        ClientWorkerAssociation.tenant_id == context.tenant.id
    )
    if client_id:
        query = query.where(ClientWorkerAssociation.client_id == client_id)
    if worker_id:
        query = query.where(ClientWorkerAssociation.worker_id == worker_id)
    return list(
        db.scalars(query.order_by(ClientWorkerAssociation.start_date.desc())).all()
    )


@router.post(
    "/client-worker-associations",
    response_model=ClientWorkerAssociationRead,
    status_code=status.HTTP_201_CREATED,
)
def create_client_worker_association(
    tenant_slug: str,
    payload: ClientWorkerAssociationCreate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> ClientWorkerAssociation:
    context = resolve_tenant(tenant_slug, actor, db)
    _require_mapping(db, context.membership)
    _get_client(db, context.tenant.id, payload.client_id)
    _get_worker(db, context.tenant.id, payload.worker_id)
    row = ClientWorkerAssociation(
        id=uuid.uuid4(),
        tenant_id=context.tenant.id,
        created_by=actor.user.id,
        **payload.model_dump(),
    )
    db.add(row)
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="client_worker_association.create",
            resource_type="client_worker_association",
            resource_id=str(row.id),
        )
    )
    try:
        db.commit()
        db.refresh(row)
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Client–worker association already exists",
        ) from error
    return row


@router.patch(
    "/client-worker-associations/{association_id}",
    response_model=ClientWorkerAssociationRead,
)
def update_client_worker_association(
    tenant_slug: str,
    association_id: uuid.UUID,
    payload: ClientWorkerAssociationUpdate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> ClientWorkerAssociation:
    context = resolve_tenant(tenant_slug, actor, db)
    _require_mapping(db, context.membership)
    row = db.scalar(
        select(ClientWorkerAssociation).where(
            ClientWorkerAssociation.id == association_id,
            ClientWorkerAssociation.tenant_id == context.tenant.id,
        )
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Association not found")
    _get_client(db, context.tenant.id, payload.client_id)
    _get_worker(db, context.tenant.id, payload.worker_id)
    for name, value in payload.model_dump().items():
        setattr(row, name, value)
    row.updated_at = datetime.now(UTC)
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="client_worker_association.update",
            resource_type="client_worker_association",
            resource_id=str(row.id),
        )
    )
    try:
        db.commit()
        db.refresh(row)
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Client–worker association conflict",
        ) from error
    return row


@router.delete(
    "/client-worker-associations/{association_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_client_worker_association(
    tenant_slug: str,
    association_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> None:
    context = resolve_tenant(tenant_slug, actor, db)
    _require_mapping(db, context.membership)
    row = db.scalar(
        select(ClientWorkerAssociation).where(
            ClientWorkerAssociation.id == association_id,
            ClientWorkerAssociation.tenant_id == context.tenant.id,
        )
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Association not found")
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="client_worker_association.delete",
            resource_type="client_worker_association",
            resource_id=str(row.id),
        )
    )
    db.delete(row)
    db.commit()


@router.get("/entity-mappings", response_model=list[EntityMappingRead])
def list_entity_mappings(
    tenant_slug: str,
    project_id: uuid.UUID | None = None,
    mapping_track: str | None = None,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[EntityMapping]:
    context = resolve_tenant(tenant_slug, actor, db)
    _require_mapping(db, context.membership)
    query = select(EntityMapping).where(EntityMapping.tenant_id == context.tenant.id)
    if project_id:
        query = query.where(EntityMapping.project_id == project_id)
    if mapping_track:
        query = query.where(EntityMapping.mapping_track == mapping_track)
    return list(db.scalars(query.order_by(EntityMapping.created_at.desc())).all())


@router.post(
    "/entity-mappings",
    response_model=EntityMappingRead,
    status_code=status.HTTP_201_CREATED,
)
def create_entity_mapping(
    tenant_slug: str,
    payload: EntityMappingCreate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> EntityMapping:
    """Create a directed edge. Cycles (A→B and B→A) are allowed intentionally."""
    context = resolve_tenant(tenant_slug, actor, db)
    _require_mapping(db, context.membership)
    if not _entity_exists(db, context.tenant.id, payload.source_type, payload.source_id):
        raise HTTPException(status_code=404, detail="Source entity not found")
    if not _entity_exists(db, context.tenant.id, payload.target_type, payload.target_id):
        raise HTTPException(status_code=404, detail="Target entity not found")
    if payload.project_id is not None:
        project = db.scalar(
            select(Project).where(
                Project.id == payload.project_id,
                Project.tenant_id == context.tenant.id,
            )
        )
        if project is None:
            raise HTTPException(status_code=404, detail="Project not found")
    existing = db.scalar(
        select(EntityMapping).where(
            EntityMapping.tenant_id == context.tenant.id,
            EntityMapping.source_type == payload.source_type,
            EntityMapping.source_id == payload.source_id,
            EntityMapping.target_type == payload.target_type,
            EntityMapping.target_id == payload.target_id,
            EntityMapping.project_id == payload.project_id,
        )
    )
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Mapping edge already exists",
        )
    row = EntityMapping(
        id=uuid.uuid4(),
        tenant_id=context.tenant.id,
        created_by=actor.user.id,
        **payload.model_dump(),
    )
    db.add(row)
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="entity_mapping.create",
            resource_type="entity_mapping",
            resource_id=str(row.id),
            reason=f"{payload.mapping_track}:{payload.source_type}->{payload.target_type}",
        )
    )
    try:
        db.commit()
        db.refresh(row)
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Mapping edge already exists",
        ) from error
    return row


@router.patch(
    "/entity-mappings/{mapping_id}",
    response_model=EntityMappingRead,
)
def update_entity_mapping(
    tenant_slug: str,
    mapping_id: uuid.UUID,
    payload: EntityMappingUpdate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> EntityMapping:
    context = resolve_tenant(tenant_slug, actor, db)
    _require_mapping(db, context.membership)
    row = db.scalar(
        select(EntityMapping).where(
            EntityMapping.id == mapping_id,
            EntityMapping.tenant_id == context.tenant.id,
        )
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Mapping not found")
    if not _entity_exists(db, context.tenant.id, payload.source_type, payload.source_id):
        raise HTTPException(status_code=404, detail="Source entity not found")
    if not _entity_exists(db, context.tenant.id, payload.target_type, payload.target_id):
        raise HTTPException(status_code=404, detail="Target entity not found")
    if payload.project_id is not None:
        project = db.scalar(
            select(Project).where(
                Project.id == payload.project_id,
                Project.tenant_id == context.tenant.id,
            )
        )
        if project is None:
            raise HTTPException(status_code=404, detail="Project not found")
    existing = db.scalar(
        select(EntityMapping).where(
            EntityMapping.tenant_id == context.tenant.id,
            EntityMapping.source_type == payload.source_type,
            EntityMapping.source_id == payload.source_id,
            EntityMapping.target_type == payload.target_type,
            EntityMapping.target_id == payload.target_id,
            EntityMapping.project_id == payload.project_id,
            EntityMapping.id != mapping_id,
        )
    )
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Mapping edge already exists",
        )
    for name, value in payload.model_dump().items():
        setattr(row, name, value)
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="entity_mapping.update",
            resource_type="entity_mapping",
            resource_id=str(row.id),
            reason=f"{payload.mapping_track}:{payload.source_type}->{payload.target_type}",
        )
    )
    try:
        db.commit()
        db.refresh(row)
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Mapping edge already exists",
        ) from error
    return row


@router.delete(
    "/entity-mappings/{mapping_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_entity_mapping(
    tenant_slug: str,
    mapping_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> None:
    context = resolve_tenant(tenant_slug, actor, db)
    _require_mapping(db, context.membership)
    row = db.scalar(
        select(EntityMapping).where(
            EntityMapping.id == mapping_id,
            EntityMapping.tenant_id == context.tenant.id,
        )
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Mapping not found")
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="entity_mapping.delete",
            resource_type="entity_mapping",
            resource_id=str(row.id),
        )
    )
    db.delete(row)
    db.commit()


def _get_project(db: Session, tenant_id: uuid.UUID, project_id: uuid.UUID) -> Project:
    project = db.scalar(
        select(Project).where(Project.id == project_id, Project.tenant_id == tenant_id)
    )
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


def _assert_party_entity(
    db: Session, tenant_id: uuid.UUID, entity_type: str, entity_id: uuid.UUID
) -> None:
    table = {
        "CLIENT": Client,
        "IMPLEMENTATION": Implementation,
        "VENDOR": Vendor,
    }[entity_type]
    exists = db.scalar(
        select(table.id).where(table.id == entity_id, table.tenant_id == tenant_id)
    )
    if exists is None:
        raise HTTPException(
            status_code=404,
            detail=f"{entity_type.title()} not found",
        )


@router.get("/project-party-links", response_model=list[ProjectPartyLinkRead])
def list_project_party_links(
    tenant_slug: str,
    project_id: uuid.UUID | None = None,
    pair_kind: str | None = None,
    entity_type: str | None = None,
    entity_id: uuid.UUID | None = None,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[ProjectPartyLink]:
    context = resolve_tenant(tenant_slug, actor, db)
    _require_mapping(db, context.membership)
    query = select(ProjectPartyLink).where(
        ProjectPartyLink.tenant_id == context.tenant.id
    )
    if project_id:
        query = query.where(ProjectPartyLink.project_id == project_id)
    if pair_kind:
        query = query.where(ProjectPartyLink.pair_kind == pair_kind)
    if entity_type and entity_id:
        query = query.where(
            (
                (ProjectPartyLink.left_type == entity_type)
                & (ProjectPartyLink.left_id == entity_id)
            )
            | (
                (ProjectPartyLink.right_type == entity_type)
                & (ProjectPartyLink.right_id == entity_id)
            )
        )
    return list(db.scalars(query.order_by(ProjectPartyLink.created_at.desc())).all())


@router.get(
    "/projects/{project_id}/party-links",
    response_model=list[ProjectPartyLinkRead],
)
def list_party_links_for_project(
    tenant_slug: str,
    project_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[ProjectPartyLink]:
    context = resolve_tenant(tenant_slug, actor, db)
    _require_mapping(db, context.membership)
    _get_project(db, context.tenant.id, project_id)
    return list(
        db.scalars(
            select(ProjectPartyLink)
            .where(
                ProjectPartyLink.tenant_id == context.tenant.id,
                ProjectPartyLink.project_id == project_id,
            )
            .order_by(ProjectPartyLink.pair_kind, ProjectPartyLink.created_at)
        ).all()
    )


@router.post(
    "/projects/{project_id}/party-links",
    response_model=ProjectPartyLinkRead,
    status_code=status.HTTP_201_CREATED,
)
def create_project_party_link(
    tenant_slug: str,
    project_id: uuid.UUID,
    payload: ProjectPartyLinkCreate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> ProjectPartyLink:
    context = resolve_tenant(tenant_slug, actor, db)
    _require_mapping(db, context.membership)
    project = _get_project(db, context.tenant.id, project_id)
    _assert_party_entity(db, context.tenant.id, payload.a_type, payload.a_id)
    _assert_party_entity(db, context.tenant.id, payload.b_type, payload.b_id)
    try:
        left_type, left_id, right_type, right_id = canonicalize_endpoints(
            payload.a_type, payload.a_id, payload.b_type, payload.b_id
        )
        expected_kind = pair_kind_for_types(left_type, right_type)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    if expected_kind != payload.pair_kind:
        raise HTTPException(
            status_code=422,
            detail=f"pair_kind must be {expected_kind} for these endpoints",
        )
    if payload.is_primary:
        for row in db.scalars(
            select(ProjectPartyLink).where(
                ProjectPartyLink.tenant_id == context.tenant.id,
                ProjectPartyLink.project_id == project_id,
                ProjectPartyLink.pair_kind == payload.pair_kind,
                ProjectPartyLink.is_primary.is_(True),
            )
        ).all():
            row.is_primary = False
    link = ProjectPartyLink(
        id=uuid.uuid4(),
        tenant_id=context.tenant.id,
        project_id=project_id,
        left_type=left_type,
        left_id=left_id,
        right_type=right_type,
        right_id=right_id,
        pair_kind=payload.pair_kind,
        is_primary=payload.is_primary,
        notes=payload.notes,
        created_by=actor.user.id,
    )
    db.add(link)
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="project_party_link.create",
            resource_type="project_party_link",
            resource_id=str(link.id),
            reason=f"{payload.pair_kind}:{left_type}<->{right_type}",
        )
    )
    try:
        db.flush()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Party link already exists on this project",
        ) from error
    sync_project_primary_parties(db, project)
    try:
        db.commit()
        db.refresh(link)
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Party link already exists on this project",
        ) from error
    return link


@router.patch(
    "/project-party-links/{link_id}",
    response_model=ProjectPartyLinkRead,
)
def update_project_party_link(
    tenant_slug: str,
    link_id: uuid.UUID,
    payload: ProjectPartyLinkUpdate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> ProjectPartyLink:
    context = resolve_tenant(tenant_slug, actor, db)
    _require_mapping(db, context.membership)
    row = db.scalar(
        select(ProjectPartyLink).where(
            ProjectPartyLink.id == link_id,
            ProjectPartyLink.tenant_id == context.tenant.id,
        )
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Party link not found")
    project = _get_project(db, context.tenant.id, row.project_id)
    _assert_party_entity(db, context.tenant.id, payload.a_type, payload.a_id)
    _assert_party_entity(db, context.tenant.id, payload.b_type, payload.b_id)
    try:
        left_type, left_id, right_type, right_id = canonicalize_endpoints(
            payload.a_type, payload.a_id, payload.b_type, payload.b_id
        )
        expected_kind = pair_kind_for_types(left_type, right_type)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    if expected_kind != payload.pair_kind:
        raise HTTPException(
            status_code=422,
            detail=f"pair_kind must be {expected_kind} for these endpoints",
        )
    duplicate = db.scalar(
        select(ProjectPartyLink).where(
            ProjectPartyLink.tenant_id == context.tenant.id,
            ProjectPartyLink.project_id == row.project_id,
            ProjectPartyLink.left_type == left_type,
            ProjectPartyLink.left_id == left_id,
            ProjectPartyLink.right_type == right_type,
            ProjectPartyLink.right_id == right_id,
            ProjectPartyLink.id != link_id,
        )
    )
    if duplicate:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Party link already exists on this project",
        )
    if payload.is_primary:
        for other in db.scalars(
            select(ProjectPartyLink).where(
                ProjectPartyLink.tenant_id == context.tenant.id,
                ProjectPartyLink.project_id == row.project_id,
                ProjectPartyLink.pair_kind == payload.pair_kind,
                ProjectPartyLink.is_primary.is_(True),
                ProjectPartyLink.id != link_id,
            )
        ).all():
            other.is_primary = False
    row.left_type = left_type
    row.left_id = left_id
    row.right_type = right_type
    row.right_id = right_id
    row.pair_kind = payload.pair_kind
    row.is_primary = payload.is_primary
    row.notes = payload.notes
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="project_party_link.update",
            resource_type="project_party_link",
            resource_id=str(row.id),
            reason=f"{payload.pair_kind}:{left_type}<->{right_type}",
        )
    )
    try:
        db.flush()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Party link already exists on this project",
        ) from error
    sync_project_primary_parties(db, project)
    try:
        db.commit()
        db.refresh(row)
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Party link already exists on this project",
        ) from error
    return row


@router.delete(
    "/project-party-links/{link_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_project_party_link(
    tenant_slug: str,
    link_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> None:
    context = resolve_tenant(tenant_slug, actor, db)
    _require_mapping(db, context.membership)
    row = db.scalar(
        select(ProjectPartyLink).where(
            ProjectPartyLink.id == link_id,
            ProjectPartyLink.tenant_id == context.tenant.id,
        )
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Party link not found")
    project = _get_project(db, context.tenant.id, row.project_id)
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="project_party_link.delete",
            resource_type="project_party_link",
            resource_id=str(row.id),
        )
    )
    db.delete(row)
    db.flush()
    sync_project_primary_parties(db, project)
    db.commit()
