"""Self-service and company-admin basic user profile routes."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Membership, MembershipStatus, User
from app.permissions import can_read_private_details, require_permission
from app.security import Actor, get_actor, parse_uuid, resolve_tenant
from app.user_profile import UserProfileRead, UserProfileUpdate, read_profile, save_profile

auth_profile_router = APIRouter(prefix="/api/v1/auth", tags=["user profile"])
tenant_profile_router = APIRouter(prefix="/api/v1/t/{tenant_slug}", tags=["user profile"])


def _company_free_student(db: Session, actor: Actor) -> Membership | None:
    return db.scalar(
        select(Membership).where(
            Membership.user_id == actor.user.id,
            Membership.tenant_id.is_(None),
            Membership.workforce_type == "STUDENT",
            Membership.status == MembershipStatus.ACTIVE,
        )
    )


@auth_profile_router.get("/me/profile", response_model=UserProfileRead)
def get_platform_profile(
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> UserProfileRead:
    student = None if actor.is_platform_admin else _company_free_student(db, actor)
    if not actor.is_platform_admin and student is None:
        raise HTTPException(status_code=403, detail="Platform admin profile uses the company route")
    return read_profile(
        db,
        user=actor.user,
        tenant_id=None,
        membership=student,
        can_edit=True,
    )


@auth_profile_router.patch("/me/profile", response_model=UserProfileRead)
def update_platform_profile(
    payload: UserProfileUpdate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> UserProfileRead:
    student = None if actor.is_platform_admin else _company_free_student(db, actor)
    if not actor.is_platform_admin and student is None:
        raise HTTPException(status_code=403, detail="Platform admin profile uses the company route")
    return save_profile(
        db,
        user=actor.user,
        tenant_id=None,
        membership=student,
        payload=payload,
        actor_id=actor.user.id,
    )


@tenant_profile_router.get("/me/profile", response_model=UserProfileRead)
def get_my_profile(
    tenant_slug: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> UserProfileRead:
    context = resolve_tenant(tenant_slug, actor, db)
    return read_profile(
        db,
        user=actor.user,
        tenant_id=context.tenant.id,
        membership=context.membership,
        can_edit=True,
    )


@tenant_profile_router.patch("/me/profile", response_model=UserProfileRead)
def update_my_profile(
    tenant_slug: str,
    payload: UserProfileUpdate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> UserProfileRead:
    context = resolve_tenant(tenant_slug, actor, db)
    return save_profile(
        db,
        user=actor.user,
        tenant_id=context.tenant.id,
        membership=context.membership,
        payload=payload,
        actor_id=actor.user.id,
    )


def _target_membership(
    db: Session, tenant_id: uuid.UUID, membership_id: uuid.UUID
) -> tuple[Membership, User]:
    membership = db.scalar(
        select(Membership).where(
            Membership.id == membership_id,
            Membership.tenant_id == tenant_id,
        )
    )
    if membership is None:
        raise HTTPException(status_code=404, detail="User not found")
    user = db.get(User, membership.user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    return membership, user


def _hides_address(db: Session, actor_membership: Membership, owner: Membership) -> bool:
    if actor_membership.id == owner.id:
        return False
    return not can_read_private_details(db, actor_membership)


@tenant_profile_router.get("/staff/{membership_id}/profile", response_model=UserProfileRead)
def get_staff_profile(
    tenant_slug: str,
    membership_id: str,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> UserProfileRead:
    context = resolve_tenant(tenant_slug, actor, db)
    require_permission(
        db,
        context.membership,
        "users.manage",
        detail="User management requires users.manage permission",
    )
    membership, user = _target_membership(db, context.tenant.id, parse_uuid(membership_id))
    return read_profile(
        db,
        user=user,
        tenant_id=context.tenant.id,
        membership=membership,
        can_edit=True,
        hide_address=_hides_address(db, context.membership, membership),
    )


@tenant_profile_router.patch("/staff/{membership_id}/profile", response_model=UserProfileRead)
def update_staff_profile(
    tenant_slug: str,
    membership_id: str,
    payload: UserProfileUpdate,
    actor: Actor = Depends(get_actor),
    db: Session = Depends(get_db),
) -> UserProfileRead:
    context = resolve_tenant(tenant_slug, actor, db)
    require_permission(
        db,
        context.membership,
        "users.manage",
        detail="User management requires users.manage permission",
    )
    membership, user = _target_membership(db, context.tenant.id, parse_uuid(membership_id))
    return save_profile(
        db,
        user=user,
        tenant_id=context.tenant.id,
        membership=membership,
        payload=payload,
        actor_id=actor.user.id,
        hide_address=_hides_address(db, context.membership, membership),
    )
