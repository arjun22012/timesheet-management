import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Header, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import AuditEvent, Client, Implementation, Vendor
from app.operations_schemas import (
    ClientCreate,
    ClientRead,
    ClientUpdate,
    ImplementationCreate,
    ImplementationRead,
    ImplementationUpdate,
    VendorCreate,
    VendorRead,
    VendorUpdate,
)
from app.security import Actor, get_actor, resolve_tenant
from app.services import claim_idempotency_key
from app.workforce_models import Project, WorkerProjectAssignment

router = APIRouter(prefix="/api/v1/t/{tenant_slug}", tags=["operational onboarding"])
from app.permissions import require_permission


CLIENT_NULLABLE = {
    "website",
    "tax_identifier",
    "address_line2",
    "primary_contact_title",
    "primary_contact_phone",
    "billing_contact_name",
    "billing_contact_email",
    "notes",
}
CLIENT_BLANKABLE = {
    "primary_contact_name",
    "primary_contact_email",
}
IMPLEMENTATION_NULLABLE = {
    "client_id",
    "source_control_url",
    "planned_start_date",
    "target_go_live_date",
    "project_manager_phone",
    "support_phone",
    "escalation_contact_phone",
    "address_line2",
    "primary_contact_title",
}
VENDOR_NULLABLE = {
    "client_id",
    "implementation_id",
    "trading_name",
    "website",
    "address_line2",
    "primary_contact_title",
    "technical_contact_phone",
    "support_phone",
    "support_portal_url",
    "escalation_contact_phone",
    "accounts_contact_title",
    "contract_start_date",
    "contract_end_date",
    "notes",
}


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


def commit_updated(db: Session, resource: Client | Implementation | Vendor) -> None:
    try:
        db.commit()
        db.refresh(resource)
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A record with this code or relationship already exists",
        ) from error


def get_tenant_client(db: Session, tenant_id: uuid.UUID, client_id: uuid.UUID) -> Client:
    client = db.scalar(
        select(Client).where(Client.id == client_id, Client.tenant_id == tenant_id)
    )
    if client is None:
        raise HTTPException(status_code=404, detail="Client not found")
    return client


def get_tenant_implementation(
    db: Session, tenant_id: uuid.UUID, implementation_id: uuid.UUID
) -> Implementation:
    implementation = db.scalar(
        select(Implementation).where(
            Implementation.id == implementation_id,
            Implementation.tenant_id == tenant_id,
        )
    )
    if implementation is None:
        raise HTTPException(status_code=404, detail="Implementation not found")
    return implementation


def get_tenant_vendor(db: Session, tenant_id: uuid.UUID, vendor_id: uuid.UUID) -> Vendor:
    vendor = db.scalar(
        select(Vendor).where(Vendor.id == vendor_id, Vendor.tenant_id == tenant_id)
    )
    if vendor is None:
        raise HTTPException(status_code=404, detail="Vendor not found")
    return vendor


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
    if client.primary_contact_name is None:
        client.primary_contact_name = ""
    if client.primary_contact_email is None:
        client.primary_contact_email = ""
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


@router.patch("/clients/{client_id}", response_model=ClientRead)
def update_client(
    tenant_slug: str,
    client_id: uuid.UUID,
    payload: ClientUpdate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> Client:
    context = resolve_tenant(tenant_slug, actor, db)
    require_manager(db, context.membership, "operations.clients")
    client = get_tenant_client(db, context.tenant.id, client_id)
    for name, value in payload.model_dump(exclude_unset=True).items():
        if value is None and name in CLIENT_BLANKABLE:
            value = ""
        elif value is None and name not in CLIENT_NULLABLE:
            continue
        setattr(client, name, value)
    client.version += 1
    client.updated_at = datetime.now(UTC)
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="client.update",
            resource_type="client",
            resource_id=str(client.id),
        )
    )
    commit_updated(db, client)
    return client


@router.delete("/clients/{client_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_client(
    tenant_slug: str,
    client_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> None:
    context = resolve_tenant(tenant_slug, actor, db)
    require_manager(db, context.membership, "operations.clients")
    client = get_tenant_client(db, context.tenant.id, client_id)
    dependent_implementations = db.scalar(
        select(func.count())
        .select_from(Implementation)
        .where(
            Implementation.client_id == client.id,
            Implementation.tenant_id == context.tenant.id,
        )
    )
    if dependent_implementations:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Remove implementations for this client before deleting it",
        )
    dependent_projects = db.scalar(
        select(func.count())
        .select_from(Project)
        .where(Project.client_id == client.id, Project.tenant_id == context.tenant.id)
    )
    if dependent_projects:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Remove projects for this client before deleting it",
        )
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="client.delete",
            resource_type="client",
            resource_id=str(client.id),
            reason=client.code,
        )
    )
    db.delete(client)
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Client is still referenced by other records",
        ) from error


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
    # Independent create: client_id may be omitted.
    if payload.client_id is not None:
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


@router.patch("/implementations/{implementation_id}", response_model=ImplementationRead)
def update_implementation(
    tenant_slug: str,
    implementation_id: uuid.UUID,
    payload: ImplementationUpdate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> Implementation:
    context = resolve_tenant(tenant_slug, actor, db)
    require_manager(db, context.membership, "operations.implementations")
    implementation = get_tenant_implementation(db, context.tenant.id, implementation_id)
    data = payload.model_dump(exclude_unset=True)
    next_client_id = (
        data["client_id"] if "client_id" in data else implementation.client_id
    )
    if next_client_id is not None:
        client = db.scalar(
            select(Client).where(
                Client.id == next_client_id,
                Client.tenant_id == context.tenant.id,
                Client.status == "ACTIVE",
            )
        )
        if client is None:
            raise HTTPException(status_code=404, detail="Active client not found")
    for name, value in data.items():
        if value is None and name not in IMPLEMENTATION_NULLABLE:
            continue
        setattr(implementation, name, value)
    implementation.version += 1
    implementation.updated_at = datetime.now(UTC)
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="implementation.update",
            resource_type="implementation",
            resource_id=str(implementation.id),
        )
    )
    commit_updated(db, implementation)
    return implementation


@router.delete(
    "/implementations/{implementation_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_implementation(
    tenant_slug: str,
    implementation_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> None:
    context = resolve_tenant(tenant_slug, actor, db)
    require_manager(db, context.membership, "operations.implementations")
    implementation = get_tenant_implementation(db, context.tenant.id, implementation_id)
    dependent_vendors = db.scalar(
        select(func.count())
        .select_from(Vendor)
        .where(
            Vendor.implementation_id == implementation.id,
            Vendor.tenant_id == context.tenant.id,
        )
    )
    if dependent_vendors:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Remove vendors for this implementation before deleting it",
        )
    dependent_projects = db.scalar(
        select(func.count())
        .select_from(Project)
        .where(
            Project.implementation_id == implementation.id,
            Project.tenant_id == context.tenant.id,
        )
    )
    if dependent_projects:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Remove projects for this implementation before deleting it",
        )
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="implementation.delete",
            resource_type="implementation",
            resource_id=str(implementation.id),
            reason=implementation.code,
        )
    )
    db.delete(implementation)
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Implementation is still referenced by other records",
        ) from error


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
    # Independent create: client_id may be omitted.
    if payload.client_id is not None:
        client = get_tenant_client(db, context.tenant.id, payload.client_id)
        if client.status != "ACTIVE":
            raise HTTPException(status_code=404, detail="Active client not found")
    # Implementation optional. Composite chain FK still requires matching client_id
    # when the vendor row carries a client; independent impls (null client) cannot
    # be chained under a client-owned vendor until project_party_links lands.
    if payload.implementation_id is not None:
        implementation = db.scalar(
            select(Implementation).where(
                Implementation.id == payload.implementation_id,
                Implementation.tenant_id == context.tenant.id,
            )
        )
        if implementation is None:
            raise HTTPException(status_code=404, detail="Implementation not found")
        if payload.client_id is not None:
            if implementation.client_id is None:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        "Selected implementation has no client; clear Client "
                        "or choose an implementation linked to that client"
                    ),
                )
            if implementation.client_id != payload.client_id:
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


@router.patch("/vendors/{vendor_id}", response_model=VendorRead)
def update_vendor(
    tenant_slug: str,
    vendor_id: uuid.UUID,
    payload: VendorUpdate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> Vendor:
    context = resolve_tenant(tenant_slug, actor, db)
    require_manager(db, context.membership, "operations.vendors")
    vendor = get_tenant_vendor(db, context.tenant.id, vendor_id)
    data = payload.model_dump(exclude_unset=True)
    next_client_id = data["client_id"] if "client_id" in data else vendor.client_id
    if next_client_id is not None:
        client = get_tenant_client(db, context.tenant.id, next_client_id)
        if client.status != "ACTIVE":
            raise HTTPException(status_code=404, detail="Active client not found")
    next_implementation_id = (
        data["implementation_id"] if "implementation_id" in data else vendor.implementation_id
    )
    if next_implementation_id is not None:
        implementation = db.scalar(
            select(Implementation).where(
                Implementation.id == next_implementation_id,
                Implementation.tenant_id == context.tenant.id,
            )
        )
        if implementation is None:
            raise HTTPException(status_code=404, detail="Implementation not found")
        if next_client_id is not None:
            if implementation.client_id is None:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        "Selected implementation has no client; clear Client "
                        "or choose an implementation linked to that client"
                    ),
                )
            if implementation.client_id != next_client_id:
                raise HTTPException(
                    status_code=404,
                    detail="Implementation was not found for the selected client",
                )
    for name, value in data.items():
        if value is None and name not in VENDOR_NULLABLE:
            continue
        setattr(vendor, name, value)
    form_fields = {
        "vendor_type",
        "accounts_contact_name",
        "accounts_contact_email",
        "accounts_contact_phone",
    }
    if form_fields & data.keys():
        if vendor.vendor_type not in {"Prime vendor", "Sub vendor"}:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Choose Prime vendor or Sub vendor before saving",
            )
        if not (
            vendor.accounts_contact_name
            and vendor.accounts_contact_email
            and vendor.accounts_contact_phone
        ):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Accounts contact name, email, and phone are required",
            )
    vendor.version += 1
    vendor.updated_at = datetime.now(UTC)
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="vendor.update",
            resource_type="vendor",
            resource_id=str(vendor.id),
        )
    )
    commit_updated(db, vendor)
    return vendor


@router.delete("/vendors/{vendor_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_vendor(
    tenant_slug: str,
    vendor_id: uuid.UUID,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> None:
    context = resolve_tenant(tenant_slug, actor, db)
    require_manager(db, context.membership, "operations.vendors")
    vendor = get_tenant_vendor(db, context.tenant.id, vendor_id)
    dependent_projects = db.scalar(
        select(func.count())
        .select_from(Project)
        .where(Project.vendor_id == vendor.id, Project.tenant_id == context.tenant.id)
    )
    if dependent_projects:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Remove projects for this vendor before deleting it",
        )
    db.add(
        AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=actor.user.id,
            action="vendor.delete",
            resource_type="vendor",
            resource_id=str(vendor.id),
            reason=vendor.code,
        )
    )
    db.delete(vendor)
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Vendor is still referenced by other records",
        ) from error
