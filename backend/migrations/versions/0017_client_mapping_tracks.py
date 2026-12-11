"""Independent client mapping tracks, entity edges, worker label setting.

Revision ID: 0017
Revises: 0016
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0017"
down_revision: str | None = "0016"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UUID = postgresql.UUID(as_uuid=True)


def upgrade() -> None:
    op.add_column(
        "tenants",
        sa.Column(
            "worker_display_label",
            sa.String(20),
            nullable=False,
            server_default="employee",
        ),
    )
    op.create_check_constraint(
        "ck_tenants_worker_display_label",
        "tenants",
        "worker_display_label IN ('employee', 'consultant')",
    )

    # projects.fk_projects_vendor_tenant_chain depends on uq_vendors_assignment_chain
    op.drop_constraint(
        "fk_projects_vendor_tenant_chain",
        "projects",
        type_="foreignkey",
    )
    op.drop_constraint(
        "fk_vendors_implementation_tenant_client",
        "vendors",
        type_="foreignkey",
    )
    op.drop_constraint("uq_vendors_assignment_chain", "vendors", type_="unique")
    op.alter_column(
        "vendors",
        "implementation_id",
        existing_type=UUID,
        nullable=True,
    )
    op.create_unique_constraint(
        "uq_vendors_assignment_chain",
        "vendors",
        ["id", "tenant_id", "client_id", "implementation_id"],
    )
    op.create_foreign_key(
        "fk_vendors_implementation_tenant_client",
        "vendors",
        "implementations",
        ["implementation_id", "tenant_id", "client_id"],
        ["id", "tenant_id", "client_id"],
    )
    op.create_foreign_key(
        "fk_projects_vendor_tenant_chain",
        "projects",
        "vendors",
        ["vendor_id", "tenant_id", "client_id", "implementation_id"],
        ["id", "tenant_id", "client_id", "implementation_id"],
    )

    op.create_table(
        "client_worker_associations",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("client_id", UUID, nullable=False),
        sa.Column("worker_id", UUID, nullable=False),
        sa.Column("association_kind", sa.String(20), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date()),
        sa.Column("leave_reason", sa.String(500)),
        sa.Column("notes", sa.Text()),
        sa.Column("created_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["client_id", "tenant_id"],
            ["clients.id", "clients.tenant_id"],
            name="fk_client_worker_assoc_client_tenant",
        ),
        sa.ForeignKeyConstraint(
            ["worker_id", "tenant_id"],
            ["workers.id", "workers.tenant_id"],
            name="fk_client_worker_assoc_worker_tenant",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "client_id",
            "worker_id",
            name="uq_client_worker_association",
        ),
        sa.CheckConstraint(
            "association_kind IN ('WORK', 'LEAVE')",
            name="ck_client_worker_assoc_kind",
        ),
        sa.CheckConstraint(
            "status IN ('ACTIVE', 'LEFT', 'ON_LEAVE')",
            name="ck_client_worker_assoc_status",
        ),
        sa.CheckConstraint(
            "end_date IS NULL OR end_date >= start_date",
            name="ck_client_worker_assoc_dates",
        ),
    )
    op.create_index(
        "ix_client_worker_associations_tenant_id",
        "client_worker_associations",
        ["tenant_id"],
    )
    op.create_index(
        "ix_client_worker_associations_client_id",
        "client_worker_associations",
        ["client_id"],
    )
    op.create_index(
        "ix_client_worker_associations_worker_id",
        "client_worker_associations",
        ["worker_id"],
    )

    op.create_table(
        "entity_mappings",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("source_type", sa.String(30), nullable=False),
        sa.Column("source_id", UUID, nullable=False),
        sa.Column("target_type", sa.String(30), nullable=False),
        sa.Column("target_id", UUID, nullable=False),
        sa.Column("mapping_track", sa.String(40), nullable=False),
        sa.Column("project_id", UUID),
        sa.Column("notes", sa.Text()),
        sa.Column("created_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["project_id", "tenant_id"],
            ["projects.id", "projects.tenant_id"],
            name="fk_entity_mappings_project_tenant",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "source_type",
            "source_id",
            "target_type",
            "target_id",
            "project_id",
            name="uq_entity_mapping_edge",
        ),
        sa.CheckConstraint(
            "source_type IN ('CLIENT', 'IMPLEMENTATION', 'VENDOR', 'WORKER', 'PROJECT')",
            name="ck_entity_mappings_source_type",
        ),
        sa.CheckConstraint(
            "target_type IN ('CLIENT', 'IMPLEMENTATION', 'VENDOR', 'WORKER', 'PROJECT')",
            name="ck_entity_mappings_target_type",
        ),
        sa.CheckConstraint(
            "mapping_track IN ("
            "'CLIENT_IMPLEMENTATION', 'CLIENT_VENDOR', 'CLIENT_WORKER', 'PROJECT_LINK')",
            name="ck_entity_mappings_track",
        ),
    )
    op.create_index("ix_entity_mappings_tenant_id", "entity_mappings", ["tenant_id"])
    op.create_index("ix_entity_mappings_project_id", "entity_mappings", ["project_id"])
    op.create_index("ix_entity_mappings_source", "entity_mappings", ["source_type", "source_id"])
    op.create_index("ix_entity_mappings_target", "entity_mappings", ["target_type", "target_id"])


def downgrade() -> None:
    op.drop_table("entity_mappings")
    op.drop_table("client_worker_associations")

    op.drop_constraint(
        "fk_projects_vendor_tenant_chain",
        "projects",
        type_="foreignkey",
    )
    op.drop_constraint(
        "fk_vendors_implementation_tenant_client",
        "vendors",
        type_="foreignkey",
    )
    op.drop_constraint("uq_vendors_assignment_chain", "vendors", type_="unique")
    op.execute(
        "UPDATE vendors SET implementation_id = "
        "(SELECT id FROM implementations i "
        "WHERE i.client_id = vendors.client_id AND i.tenant_id = vendors.tenant_id "
        "LIMIT 1) "
        "WHERE implementation_id IS NULL"
    )
    op.alter_column(
        "vendors",
        "implementation_id",
        existing_type=UUID,
        nullable=False,
    )
    op.create_unique_constraint(
        "uq_vendors_assignment_chain",
        "vendors",
        ["id", "tenant_id", "client_id", "implementation_id"],
    )
    op.create_foreign_key(
        "fk_vendors_implementation_tenant_client",
        "vendors",
        "implementations",
        ["implementation_id", "tenant_id", "client_id"],
        ["id", "tenant_id", "client_id"],
    )
    op.create_foreign_key(
        "fk_projects_vendor_tenant_chain",
        "projects",
        "vendors",
        ["vendor_id", "tenant_id", "client_id", "implementation_id"],
        ["id", "tenant_id", "client_id", "implementation_id"],
    )

    op.drop_constraint("ck_tenants_worker_display_label", "tenants", type_="check")
    op.drop_column("tenants", "worker_display_label")
