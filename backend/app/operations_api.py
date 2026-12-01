import uuid

from fastapi import APIRouter, Depends, Header, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import AuditEvent, Client, Implementation, Vendor
from app.operations_schemas import (
    ClientCreate,
    ClientRead,
    ImplementationCreate,
    ImplementationRead,
    VendorCreate,
    VendorRead,
)
from app.security import Actor, get_actor, resolve_tenant
from app.services import claim_idempotency_key

router = APIRouter(prefix="/api/v1/t/{tenant_slug}", tags=["operational onboarding"])
from app.permissions import require_permission


def require_manager(db, membership, permission: str = "operations.clients") -> None:
    require_permission(
        db,
        membership,
        permission,
        detail="Operational onboarding permission required",
    )


def commit_created(db: Session, resource: Client | Implementation | Vendor) -> None:
    try:
        db.commit()
        db.refresh(resource)
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A record with this code or relationship already exists",
        ) from error


@router.get("/clients", response_model=list[ClientRead])
def list_clients(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[Client]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_manager(db, context.membership, "operations.clients")
    return list(
        db.scalars(
            select(Client)
            .where(Client.tenant_id == context.tenant.id)
            .order_by(Client.display_name)
        ).all()
    )


@router.post("/clients", response_model=ClientRead, status_code=status.HTTP_201_CREATED)
def create_client(
    tenant_slug: str,
    payload: ClientCreate,
    idempotency_key: str = Header(alias="Idempotency-Key", min_length=8),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> Client:
    context = resolve_tenant(tenant_slug, actor, db)
    require_manager(db, context.membership, "operations.clients")
    replay = claim_idempotency_key(
        db,
        actor=actor.user,
        operation="client.create",
        key=idempotency_key,
        resource_id=payload.code,
        tenant_id=context.tenant.id,
    )
    if replay:
        existing = db.scalar(
            select(Client).where(
                Client.tenant_id == context.tenant.id,
                Client.code == replay,
            )
        )
        if existing:
            return existing
    client = Client(
        **payload.model_dump(),
        id=uuid.uuid4(),
        tenant_id=context.tenant.id,
        created_by=actor.user.id,
    )
    db.add(client)
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="client.create",
            resource_type="client",
            resource_id=str(client.id),
        )
    )
    commit_created(db, client)
    return client


@router.get("/implementations", response_model=list[ImplementationRead])
def list_implementations(
    tenant_slug: str,
    client_id: uuid.UUID | None = None,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[Implementation]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_manager(db, context.membership, "operations.implementations")
    query = select(Implementation).where(Implementation.tenant_id == context.tenant.id)
    if client_id:
        query = query.where(Implementation.client_id == client_id)
    return list(db.scalars(query.order_by(Implementation.name)).all())


@router.post(
    "/implementations",
    response_model=ImplementationRead,
    status_code=status.HTTP_201_CREATED,
)
def create_implementation(
    tenant_slug: str,
    payload: ImplementationCreate,
    idempotency_key: str = Header(alias="Idempotency-Key", min_length=8),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> Implementation:
    context = resolve_tenant(tenant_slug, actor, db)
    require_manager(db, context.membership, "operations.implementations")
    client = db.scalar(
        select(Client).where(
            Client.id == payload.client_id,
            Client.tenant_id == context.tenant.id,
            Client.status == "ACTIVE",
        )
    )
    if client is None:
        raise HTTPException(status_code=404, detail="Active client not found")
    replay = claim_idempotency_key(
        db,
        actor=actor.user,
        operation="implementation.create",
        key=idempotency_key,
        resource_id=payload.code,
        tenant_id=context.tenant.id,
    )
    if replay:
        existing = db.scalar(
            select(Implementation).where(
                Implementation.tenant_id == context.tenant.id,
                Implementation.code == replay,
            )
        )
        if existing:
            return existing
    implementation = Implementation(
        **payload.model_dump(),
        id=uuid.uuid4(),
        tenant_id=context.tenant.id,
        created_by=actor.user.id,
    )
    db.add(implementation)
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="implementation.create",
            resource_type="implementation",
            resource_id=str(implementation.id),
        )
    )
    commit_created(db, implementation)
    return implementation


@router.get("/vendors", response_model=list[VendorRead])
def list_vendors(
    tenant_slug: str,
    implementation_id: uuid.UUID | None = None,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> list[Vendor]:
    context = resolve_tenant(tenant_slug, actor, db)
    require_manager(db, context.membership, "operations.vendors")
    query = select(Vendor).where(Vendor.tenant_id == context.tenant.id)
    if implementation_id:
        query = query.where(Vendor.implementation_id == implementation_id)
    return list(db.scalars(query.order_by(Vendor.legal_name)).all())


@router.post("/vendors", response_model=VendorRead, status_code=status.HTTP_201_CREATED)
def create_vendor(
    tenant_slug: str,
    payload: VendorCreate,
    idempotency_key: str = Header(alias="Idempotency-Key", min_length=8),
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> Vendor:
    context = resolve_tenant(tenant_slug, actor, db)
    require_manager(db, context.membership, "operations.vendors")
    implementation = db.scalar(
        select(Implementation).where(
            Implementation.id == payload.implementation_id,
            Implementation.client_id == payload.client_id,
            Implementation.tenant_id == context.tenant.id,
        )
    )
    if implementation is None:
        raise HTTPException(
            status_code=404,
            detail="Implementation was not found for the selected client",
        )
    replay = claim_idempotency_key(
        db,
        actor=actor.user,
        operation="vendor.create",
        key=idempotency_key,
        resource_id=payload.code,
        tenant_id=context.tenant.id,
    )
    if replay:
        existing = db.scalar(
            select(Vendor).where(
                Vendor.tenant_id == context.tenant.id,
                Vendor.code == replay,
            )
        )
        if existing:
            return existing
    vendor = Vendor(
        **payload.model_dump(),
        id=uuid.uuid4(),
        tenant_id=context.tenant.id,
        created_by=actor.user.id,
    )
    db.add(vendor)
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="vendor.create",
            resource_type="vendor",
            resource_id=str(vendor.id),
        )
    )
    commit_created(db, vendor)
    return vendor
