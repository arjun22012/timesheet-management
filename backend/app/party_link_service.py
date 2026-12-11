"""Canonicalize project party links and dual-write primary trio onto projects (A6)."""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.workforce_models import Project, ProjectPartyLink

TYPE_RANK = {"CLIENT": 1, "IMPLEMENTATION": 2, "VENDOR": 3}
PAIR_KIND_TYPES: dict[str, tuple[str, str]] = {
    "CLIENT_VENDOR": ("CLIENT", "VENDOR"),
    "CLIENT_IMPLEMENTATION": ("CLIENT", "IMPLEMENTATION"),
    "VENDOR_IMPLEMENTATION": ("IMPLEMENTATION", "VENDOR"),
}


def canonicalize_endpoints(
    a_type: str, a_id: uuid.UUID, b_type: str, b_id: uuid.UUID
) -> tuple[str, uuid.UUID, str, uuid.UUID]:
    if a_type == b_type:
        raise ValueError("pair endpoints must be different entity types")
    if TYPE_RANK[a_type] < TYPE_RANK[b_type]:
        return a_type, a_id, b_type, b_id
    return b_type, b_id, a_type, a_id


def pair_kind_for_types(left_type: str, right_type: str) -> str:
    key = (left_type, right_type)
    for pair_kind, types in PAIR_KIND_TYPES.items():
        if types == key:
            return pair_kind
    raise ValueError(f"unsupported pair types {left_type}/{right_type}")


def _pick_endpoint(
    links: list[ProjectPartyLink], pair_kind: str, wanted_type: str
) -> uuid.UUID | None:
    candidates = [row for row in links if row.pair_kind == pair_kind]
    if not candidates:
        return None
    primary = [row for row in candidates if row.is_primary]
    ordered = sorted(
        primary or candidates,
        key=lambda row: (row.created_at, str(row.id)),
    )
    row = ordered[0]
    if row.left_type == wanted_type:
        return row.left_id
    if row.right_type == wanted_type:
        return row.right_id
    return None


def sync_project_primary_parties(db: Session, project: Project) -> None:
    """A6: project denormalized FKs mirror primary party links for timesheets."""
    links = list(
        db.scalars(
            select(ProjectPartyLink).where(
                ProjectPartyLink.tenant_id == project.tenant_id,
                ProjectPartyLink.project_id == project.id,
            )
        ).all()
    )
    client_id = _pick_endpoint(links, "CLIENT_VENDOR", "CLIENT") or _pick_endpoint(
        links, "CLIENT_IMPLEMENTATION", "CLIENT"
    )
    implementation_id = _pick_endpoint(
        links, "CLIENT_IMPLEMENTATION", "IMPLEMENTATION"
    ) or _pick_endpoint(links, "VENDOR_IMPLEMENTATION", "IMPLEMENTATION")
    vendor_id = _pick_endpoint(links, "CLIENT_VENDOR", "VENDOR") or _pick_endpoint(
        links, "VENDOR_IMPLEMENTATION", "VENDOR"
    )
    project.client_id = client_id
    project.implementation_id = implementation_id
    project.vendor_id = vendor_id
