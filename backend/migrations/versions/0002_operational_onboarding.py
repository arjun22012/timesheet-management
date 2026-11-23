"""Add operational onboarding and append-only audit enforcement.

Revision ID: 0002
Revises: 0001
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0002"
down_revision: str | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UUID = postgresql.UUID(as_uuid=True)


def address_columns() -> list[sa.Column]:
    return [
        sa.Column("address_line1", sa.String(200), nullable=False),
        sa.Column("address_line2", sa.String(200)),
        sa.Column("city", sa.String(120), nullable=False),
        sa.Column("region", sa.String(120)),
        sa.Column("postal_code", sa.String(30), nullable=False),
        sa.Column("country", sa.String(2), nullable=False),
    ]


def primary_contact_columns() -> list[sa.Column]:
    return [
        sa.Column("primary_contact_name", sa.String(160), nullable=False),
        sa.Column("primary_contact_title", sa.String(120)),
        sa.Column("primary_contact_email", sa.String(320), nullable=False),
        sa.Column("primary_contact_phone", sa.String(20)),
    ]


def audit_columns() -> list[sa.Column]:
    return [
        sa.Column("created_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    ]


def upgrade() -> None:
    op.create_table(
        "clients",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("code", sa.String(30), nullable=False),
        sa.Column("legal_name", sa.String(200), nullable=False),
        sa.Column("display_name", sa.String(200), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("industry", sa.String(100), nullable=False),
        sa.Column("website", sa.String(500)),
        sa.Column("tax_identifier", sa.String(100)),
        *address_columns(),
        *primary_contact_columns(),
        sa.Column("billing_contact_name", sa.String(160)),
        sa.Column("billing_contact_email", sa.String(320)),
        sa.Column("notes", sa.Text()),
        sa.Column("version", sa.Integer(), nullable=False),
        *audit_columns(),
        sa.UniqueConstraint("tenant_id", "code", name="uq_clients_tenant_code"),
        sa.UniqueConstraint("id", "tenant_id", name="uq_clients_id_tenant"),
        sa.CheckConstraint("status IN ('ACTIVE', 'INACTIVE')", name="ck_clients_status"),
    )
    op.create_index("ix_clients_tenant_id", "clients", ["tenant_id"])

    op.create_table(
        "implementations",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("client_id", UUID, nullable=False),
        sa.Column("code", sa.String(30), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("technology_stack", postgresql.JSONB(), nullable=False),
        sa.Column("hosting_model", sa.String(30), nullable=False),
        sa.Column("source_control_url", sa.String(500)),
        sa.Column("data_classification", sa.String(30), nullable=False),
        sa.Column("planned_start_date", sa.Date()),
        sa.Column("target_go_live_date", sa.Date()),
        sa.Column("project_manager_name", sa.String(160), nullable=False),
        sa.Column("project_manager_email", sa.String(320), nullable=False),
        sa.Column("project_manager_phone", sa.String(20)),
        sa.Column("support_model", sa.String(40), nullable=False),
        sa.Column("support_timezone", sa.String(64), nullable=False),
        sa.Column("support_hours", sa.String(120), nullable=False),
        sa.Column("support_email", sa.String(320), nullable=False),
        sa.Column("support_phone", sa.String(20)),
        sa.Column("escalation_contact_name", sa.String(160), nullable=False),
        sa.Column("escalation_contact_email", sa.String(320), nullable=False),
        sa.Column("escalation_contact_phone", sa.String(20)),
        sa.Column("version", sa.Integer(), nullable=False),
        *audit_columns(),
        sa.ForeignKeyConstraint(
            ["client_id", "tenant_id"],
            ["clients.id", "clients.tenant_id"],
            name="fk_implementations_client_tenant",
        ),
        sa.UniqueConstraint("tenant_id", "code", name="uq_implementations_tenant_code"),
        sa.UniqueConstraint("id", "tenant_id", name="uq_implementations_id_tenant"),
        sa.UniqueConstraint(
            "id",
            "tenant_id",
            "client_id",
            name="uq_implementations_id_tenant_client",
        ),
        sa.CheckConstraint(
            "status IN ('PLANNED', 'IN_PROGRESS', 'LIVE', 'ON_HOLD', 'CLOSED')",
            name="ck_implementations_status",
        ),
        sa.CheckConstraint(
            "target_go_live_date IS NULL OR planned_start_date IS NULL "
            "OR target_go_live_date >= planned_start_date",
            name="ck_implementations_date_order",
        ),
    )
    op.create_index("ix_implementations_tenant_id", "implementations", ["tenant_id"])
    op.create_index("ix_implementations_client_id", "implementations", ["client_id"])

    op.create_table(
        "vendors",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("client_id", UUID, nullable=False),
        sa.Column("implementation_id", UUID, nullable=False),
        sa.Column("code", sa.String(30), nullable=False),
        sa.Column("legal_name", sa.String(200), nullable=False),
        sa.Column("trading_name", sa.String(200)),
        sa.Column("vendor_type", sa.String(80), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("website", sa.String(500)),
        *address_columns(),
        *primary_contact_columns(),
        sa.Column("technical_contact_name", sa.String(160), nullable=False),
        sa.Column("technical_contact_email", sa.String(320), nullable=False),
        sa.Column("technical_contact_phone", sa.String(20)),
        sa.Column("technology_products", postgresql.JSONB(), nullable=False),
        sa.Column("service_description", sa.Text(), nullable=False),
        sa.Column("integration_method", sa.String(80), nullable=False),
        sa.Column("data_access_level", sa.String(30), nullable=False),
        sa.Column("support_tier", sa.String(40), nullable=False),
        sa.Column("support_timezone", sa.String(64), nullable=False),
        sa.Column("support_hours", sa.String(120), nullable=False),
        sa.Column("support_email", sa.String(320), nullable=False),
        sa.Column("support_phone", sa.String(20)),
        sa.Column("support_portal_url", sa.String(500)),
        sa.Column("escalation_contact_name", sa.String(160), nullable=False),
        sa.Column("escalation_contact_email", sa.String(320), nullable=False),
        sa.Column("escalation_contact_phone", sa.String(20)),
        sa.Column("contract_start_date", sa.Date()),
        sa.Column("contract_end_date", sa.Date()),
        sa.Column("notes", sa.Text()),
        sa.Column("version", sa.Integer(), nullable=False),
        *audit_columns(),
        sa.ForeignKeyConstraint(
            ["client_id", "tenant_id"],
            ["clients.id", "clients.tenant_id"],
            name="fk_vendors_client_tenant",
        ),
        sa.ForeignKeyConstraint(
            ["implementation_id", "tenant_id", "client_id"],
            ["implementations.id", "implementations.tenant_id", "implementations.client_id"],
            name="fk_vendors_implementation_tenant_client",
        ),
        sa.UniqueConstraint("tenant_id", "code", name="uq_vendors_tenant_code"),
        sa.UniqueConstraint("id", "tenant_id", name="uq_vendors_id_tenant"),
        sa.CheckConstraint("status IN ('ACTIVE', 'INACTIVE')", name="ck_vendors_status"),
        sa.CheckConstraint(
            "contract_end_date IS NULL OR contract_start_date IS NULL "
            "OR contract_end_date >= contract_start_date",
            name="ck_vendors_contract_date_order",
        ),
    )
    op.create_index("ix_vendors_tenant_id", "vendors", ["tenant_id"])
    op.create_index("ix_vendors_client_id", "vendors", ["client_id"])
    op.create_index("ix_vendors_implementation_id", "vendors", ["implementation_id"])

    for table in ("clients", "implementations", "vendors"):
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(
            f"""
            CREATE POLICY {table}_tenant_isolation ON {table}
            USING (
                tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
            )
            WITH CHECK (
                tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
            )
            """
        )

    op.execute(
        """
        CREATE FUNCTION reject_audit_mutation()
        RETURNS trigger
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
        AS $$
        BEGIN
            RAISE EXCEPTION 'audit_events are append-only';
        END;
        $$
        """
    )
    op.execute(
        """
        CREATE TRIGGER audit_events_no_update_delete
        BEFORE UPDATE OR DELETE ON audit_events
        FOR EACH ROW EXECUTE FUNCTION reject_audit_mutation()
        """
    )
    op.execute(
        """
        CREATE TRIGGER audit_events_no_truncate
        BEFORE TRUNCATE ON audit_events
        FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_mutation()
        """
    )


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS audit_events_no_truncate ON audit_events")
    op.execute("DROP TRIGGER IF EXISTS audit_events_no_update_delete ON audit_events")
    op.execute("DROP FUNCTION IF EXISTS reject_audit_mutation()")
    op.drop_table("vendors")
    op.drop_table("implementations")
    op.drop_table("clients")
