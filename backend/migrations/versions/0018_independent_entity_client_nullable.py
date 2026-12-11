"""Make implementations.client_id and vendors.client_id nullable for independent create.

Revision ID: 0018
Revises: 0017
"""

from collections.abc import Sequence

from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0018"
down_revision: str | None = "0017"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UUID = postgresql.UUID(as_uuid=True)


def upgrade() -> None:
    # Composite project/vendor FKs depend on chain uniques that include client_id.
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
    op.drop_constraint(
        "fk_projects_implementation_tenant_client",
        "projects",
        type_="foreignkey",
    )
    op.drop_constraint("uq_vendors_assignment_chain", "vendors", type_="unique")
    op.drop_constraint(
        "uq_implementations_id_tenant_client",
        "implementations",
        type_="unique",
    )

    op.alter_column(
        "implementations",
        "client_id",
        existing_type=UUID,
        nullable=True,
    )
    op.alter_column(
        "vendors",
        "client_id",
        existing_type=UUID,
        nullable=True,
    )

    # Recreate uniques/FKs so existing chained projects still validate when all IDs set.
    op.create_unique_constraint(
        "uq_implementations_id_tenant_client",
        "implementations",
        ["id", "tenant_id", "client_id"],
    )
    op.create_unique_constraint(
        "uq_vendors_assignment_chain",
        "vendors",
        ["id", "tenant_id", "client_id", "implementation_id"],
    )
    op.create_foreign_key(
        "fk_projects_implementation_tenant_client",
        "projects",
        "implementations",
        ["implementation_id", "tenant_id", "client_id"],
        ["id", "tenant_id", "client_id"],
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


def downgrade() -> None:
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
    op.drop_constraint(
        "fk_projects_implementation_tenant_client",
        "projects",
        type_="foreignkey",
    )
    op.drop_constraint("uq_vendors_assignment_chain", "vendors", type_="unique")
    op.drop_constraint(
        "uq_implementations_id_tenant_client",
        "implementations",
        type_="unique",
    )

    # Best-effort: cannot re-require NOT NULL if independent rows exist.
    op.execute(
        "UPDATE implementations SET client_id = "
        "(SELECT id FROM clients c "
        "WHERE c.tenant_id = implementations.tenant_id "
        "ORDER BY c.created_at ASC LIMIT 1) "
        "WHERE client_id IS NULL"
    )
    op.execute(
        "UPDATE vendors SET client_id = "
        "(SELECT id FROM clients c "
        "WHERE c.tenant_id = vendors.tenant_id "
        "ORDER BY c.created_at ASC LIMIT 1) "
        "WHERE client_id IS NULL"
    )
    op.alter_column(
        "implementations",
        "client_id",
        existing_type=UUID,
        nullable=False,
    )
    op.alter_column(
        "vendors",
        "client_id",
        existing_type=UUID,
        nullable=False,
    )

    op.create_unique_constraint(
        "uq_implementations_id_tenant_client",
        "implementations",
        ["id", "tenant_id", "client_id"],
    )
    op.create_unique_constraint(
        "uq_vendors_assignment_chain",
        "vendors",
        ["id", "tenant_id", "client_id", "implementation_id"],
    )
    op.create_foreign_key(
        "fk_projects_implementation_tenant_client",
        "projects",
        "implementations",
        ["implementation_id", "tenant_id", "client_id"],
        ["id", "tenant_id", "client_id"],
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
