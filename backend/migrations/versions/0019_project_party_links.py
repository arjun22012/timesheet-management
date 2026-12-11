"""Project party links + nullable project chain FKs + dual-write support.

Revision ID: 0019
Revises: 0018
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0019"
down_revision: str | None = "0018"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UUID = postgresql.UUID(as_uuid=True)


def upgrade() -> None:
    # Dependents of composite project uniques / chain FKs.
    op.drop_constraint(
        "fk_timesheet_setup_project_chain",
        "timesheet_setups",
        type_="foreignkey",
    )
    op.drop_constraint(
        "fk_worker_project_assignment_chain",
        "worker_project_assignments",
        type_="foreignkey",
    )
    op.drop_constraint(
        "fk_billing_terms_project_tenant_client",
        "project_billing_terms",
        type_="foreignkey",
    )
    op.drop_constraint(
        "fk_projects_vendor_tenant_chain",
        "projects",
        type_="foreignkey",
    )
    op.drop_constraint(
        "fk_projects_implementation_tenant_client",
        "projects",
        type_="foreignkey",
    )
    op.drop_constraint("uq_projects_assignment_chain", "projects", type_="unique")
    op.drop_constraint("uq_projects_id_tenant_client", "projects", type_="unique")

    op.alter_column("projects", "client_id", existing_type=UUID, nullable=True)
    op.alter_column("projects", "implementation_id", existing_type=UUID, nullable=True)
    op.alter_column("projects", "vendor_id", existing_type=UUID, nullable=True)

    # Simple identity unique for vendor FKs (may already exist on some envs).
    op.execute(
        """
        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = 'uq_vendors_id_tenant'
          ) THEN
            ALTER TABLE vendors
              ADD CONSTRAINT uq_vendors_id_tenant UNIQUE (id, tenant_id);
          END IF;
        END $$;
        """
    )
    op.execute(
        """
        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = 'uq_projects_id_tenant_client'
          ) THEN
            ALTER TABLE projects
              ADD CONSTRAINT uq_projects_id_tenant_client
              UNIQUE (id, tenant_id, client_id);
          END IF;
        END $$;
        """
    )

    op.create_foreign_key(
        "fk_projects_implementation_tenant",
        "projects",
        "implementations",
        ["implementation_id", "tenant_id"],
        ["id", "tenant_id"],
    )
    op.create_foreign_key(
        "fk_projects_vendor_tenant",
        "projects",
        "vendors",
        ["vendor_id", "tenant_id"],
        ["id", "tenant_id"],
    )
    op.create_foreign_key(
        "fk_worker_project_assignment_project_tenant",
        "worker_project_assignments",
        "projects",
        ["project_id", "tenant_id"],
        ["id", "tenant_id"],
    )
    op.create_foreign_key(
        "fk_timesheet_setup_project_tenant",
        "timesheet_setups",
        "projects",
        ["project_id", "tenant_id"],
        ["id", "tenant_id"],
    )
    op.create_foreign_key(
        "fk_billing_terms_project_tenant_client",
        "project_billing_terms",
        "projects",
        ["project_id", "tenant_id", "client_id"],
        ["id", "tenant_id", "client_id"],
    )

    op.create_table(
        "project_party_links",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("project_id", UUID, nullable=False),
        sa.Column("left_type", sa.String(30), nullable=False),
        sa.Column("left_id", UUID, nullable=False),
        sa.Column("right_type", sa.String(30), nullable=False),
        sa.Column("right_id", UUID, nullable=False),
        sa.Column("pair_kind", sa.String(40), nullable=False),
        sa.Column(
            "is_primary",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
        sa.Column("notes", sa.Text()),
        sa.Column("created_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["project_id", "tenant_id"],
            ["projects.id", "projects.tenant_id"],
            name="fk_project_party_links_project_tenant",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "project_id",
            "left_type",
            "left_id",
            "right_type",
            "right_id",
            name="uq_project_party_link_endpoints",
        ),
        sa.CheckConstraint(
            "left_type IN ('CLIENT', 'IMPLEMENTATION', 'VENDOR')",
            name="ck_project_party_links_left_type",
        ),
        sa.CheckConstraint(
            "right_type IN ('CLIENT', 'IMPLEMENTATION', 'VENDOR')",
            name="ck_project_party_links_right_type",
        ),
        sa.CheckConstraint(
            "pair_kind IN ("
            "'CLIENT_VENDOR', 'CLIENT_IMPLEMENTATION', 'VENDOR_IMPLEMENTATION')",
            name="ck_project_party_links_pair_kind",
        ),
        sa.CheckConstraint(
            "left_type <> right_type",
            name="ck_project_party_links_distinct_types",
        ),
        sa.CheckConstraint(
            "("
            "(pair_kind = 'CLIENT_VENDOR' AND left_type = 'CLIENT' "
            "AND right_type = 'VENDOR') OR "
            "(pair_kind = 'CLIENT_IMPLEMENTATION' AND left_type = 'CLIENT' "
            "AND right_type = 'IMPLEMENTATION') OR "
            "(pair_kind = 'VENDOR_IMPLEMENTATION' AND left_type = 'IMPLEMENTATION' "
            "AND right_type = 'VENDOR')"
            ")",
            name="ck_project_party_links_pair_matches_types",
        ),
    )
    op.create_index(
        "ix_project_party_links_tenant_id",
        "project_party_links",
        ["tenant_id"],
    )
    op.create_index(
        "ix_project_party_links_project_id",
        "project_party_links",
        ["project_id"],
    )
    op.create_index(
        "ix_project_party_links_left",
        "project_party_links",
        ["left_type", "left_id"],
    )
    op.create_index(
        "ix_project_party_links_right",
        "project_party_links",
        ["right_type", "right_id"],
    )

    # Backfill from existing denormalized project FKs.
    op.execute(
        """
        INSERT INTO project_party_links (
            id, tenant_id, project_id,
            left_type, left_id, right_type, right_id,
            pair_kind, is_primary, notes, created_by, created_at, updated_at
        )
        SELECT
            gen_random_uuid(),
            p.tenant_id,
            p.id,
            'CLIENT', p.client_id,
            'IMPLEMENTATION', p.implementation_id,
            'CLIENT_IMPLEMENTATION',
            true,
            'Backfilled from project chain',
            p.created_by,
            NOW(),
            NOW()
        FROM projects p
        WHERE p.client_id IS NOT NULL AND p.implementation_id IS NOT NULL
        """
    )
    op.execute(
        """
        INSERT INTO project_party_links (
            id, tenant_id, project_id,
            left_type, left_id, right_type, right_id,
            pair_kind, is_primary, notes, created_by, created_at, updated_at
        )
        SELECT
            gen_random_uuid(),
            p.tenant_id,
            p.id,
            'CLIENT', p.client_id,
            'VENDOR', p.vendor_id,
            'CLIENT_VENDOR',
            true,
            'Backfilled from project chain',
            p.created_by,
            NOW(),
            NOW()
        FROM projects p
        WHERE p.client_id IS NOT NULL AND p.vendor_id IS NOT NULL
        """
    )
    op.execute(
        """
        INSERT INTO project_party_links (
            id, tenant_id, project_id,
            left_type, left_id, right_type, right_id,
            pair_kind, is_primary, notes, created_by, created_at, updated_at
        )
        SELECT
            gen_random_uuid(),
            p.tenant_id,
            p.id,
            'IMPLEMENTATION', p.implementation_id,
            'VENDOR', p.vendor_id,
            'VENDOR_IMPLEMENTATION',
            true,
            'Backfilled from project chain',
            p.created_by,
            NOW(),
            NOW()
        FROM projects p
        WHERE p.implementation_id IS NOT NULL AND p.vendor_id IS NOT NULL
        """
    )


def downgrade() -> None:
    op.drop_table("project_party_links")

    op.drop_constraint(
        "fk_billing_terms_project_tenant_client",
        "project_billing_terms",
        type_="foreignkey",
    )
    op.drop_constraint(
        "fk_timesheet_setup_project_tenant",
        "timesheet_setups",
        type_="foreignkey",
    )
    op.drop_constraint(
        "fk_worker_project_assignment_project_tenant",
        "worker_project_assignments",
        type_="foreignkey",
    )
    op.drop_constraint(
        "fk_projects_vendor_tenant",
        "projects",
        type_="foreignkey",
    )
    op.drop_constraint(
        "fk_projects_implementation_tenant",
        "projects",
        type_="foreignkey",
    )
    op.drop_constraint("uq_projects_id_tenant_client", "projects", type_="unique")
    # Do not drop uq_vendors_id_tenant — owned by 0002.

    op.execute(
        "UPDATE projects SET client_id = "
        "(SELECT id FROM clients c WHERE c.tenant_id = projects.tenant_id "
        "ORDER BY c.created_at ASC LIMIT 1) WHERE client_id IS NULL"
    )
    op.execute(
        "UPDATE projects SET implementation_id = "
        "(SELECT id FROM implementations i WHERE i.tenant_id = projects.tenant_id "
        "ORDER BY i.created_at ASC LIMIT 1) WHERE implementation_id IS NULL"
    )
    op.execute(
        "UPDATE projects SET vendor_id = "
        "(SELECT id FROM vendors v WHERE v.tenant_id = projects.tenant_id "
        "ORDER BY v.created_at ASC LIMIT 1) WHERE vendor_id IS NULL"
    )

    op.alter_column("projects", "client_id", existing_type=UUID, nullable=False)
    op.alter_column("projects", "implementation_id", existing_type=UUID, nullable=False)
    op.alter_column("projects", "vendor_id", existing_type=UUID, nullable=False)

    op.create_unique_constraint(
        "uq_projects_id_tenant_client",
        "projects",
        ["id", "tenant_id", "client_id"],
    )
    op.create_unique_constraint(
        "uq_projects_assignment_chain",
        "projects",
        ["id", "tenant_id", "client_id", "implementation_id", "vendor_id"],
    )
    op.create_foreign_key(
        "fk_projects_implementation_tenant_client",
        "projects",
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
    op.create_foreign_key(
        "fk_worker_project_assignment_chain",
        "worker_project_assignments",
        "projects",
        ["project_id", "tenant_id", "client_id", "implementation_id", "vendor_id"],
        ["id", "tenant_id", "client_id", "implementation_id", "vendor_id"],
    )
    op.create_foreign_key(
        "fk_timesheet_setup_project_chain",
        "timesheet_setups",
        "projects",
        ["project_id", "tenant_id", "client_id", "implementation_id", "vendor_id"],
        ["id", "tenant_id", "client_id", "implementation_id", "vendor_id"],
    )
    op.create_foreign_key(
        "fk_billing_terms_project_tenant_client",
        "project_billing_terms",
        "projects",
        ["project_id", "tenant_id", "client_id"],
        ["id", "tenant_id", "client_id"],
    )
