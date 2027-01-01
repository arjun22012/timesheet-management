"""Allow a student membership to exist with no company.

Existing rows keep their company. Only the column nullability changes, so a
new student invite can store tenant_id as empty. Do not rewrite live rows.

Revision ID: 0027
Revises: 0026
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0027"
down_revision: str | None = "0026"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UUID = postgresql.UUID(as_uuid=True)


def upgrade() -> None:
    with op.batch_alter_table("memberships") as batch:
        batch.alter_column("tenant_id", existing_type=UUID, nullable=True)
    with op.batch_alter_table("invitations") as batch:
        batch.alter_column("tenant_id", existing_type=UUID, nullable=True)
    with op.batch_alter_table("person_vault_documents") as batch:
        batch.alter_column("tenant_id", existing_type=UUID, nullable=True)
    with op.batch_alter_table("excel_timesheets") as batch:
        batch.alter_column("tenant_id", existing_type=UUID, nullable=True)
    op.create_index(
        "uq_memberships_company_free_student",
        "memberships",
        ["user_id"],
        unique=True,
        sqlite_where=sa.text("tenant_id IS NULL AND workforce_type = 'STUDENT'"),
        postgresql_where=sa.text("tenant_id IS NULL AND workforce_type = 'STUDENT'"),
    )
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.execute(
            """
            CREATE OR REPLACE FUNCTION lookup_invitation_tenant(candidate_hash text)
            RETURNS uuid
            LANGUAGE sql
            SECURITY DEFINER
            SET search_path = pg_catalog, public
            STABLE
            AS $$
                SELECT tenant_id
                FROM public.invitations
                WHERE token_hash = candidate_hash
                  AND accepted_at IS NULL
                  AND expires_at > now()
                LIMIT 1
            $$
            """
        )
        op.execute(
            """
            CREATE OR REPLACE FUNCTION lookup_invitation_found(candidate_hash text)
            RETURNS boolean
            LANGUAGE sql
            SECURITY DEFINER
            SET search_path = pg_catalog, public
            STABLE
            AS $$
                SELECT EXISTS (
                    SELECT 1
                    FROM public.invitations
                    WHERE token_hash = candidate_hash
                      AND accepted_at IS NULL
                      AND expires_at > now()
                )
            $$
            """
        )
        op.execute("REVOKE ALL ON FUNCTION lookup_invitation_found(text) FROM PUBLIC")
        op.execute("GRANT EXECUTE ON FUNCTION lookup_invitation_found(text) TO CURRENT_USER")
        for table in ("memberships", "invitations", "person_vault_documents", "excel_timesheets"):
            op.execute(f"DROP POLICY IF EXISTS {table}_tenant_isolation ON {table}")
            op.execute(
                f"""
                CREATE POLICY {table}_tenant_isolation ON {table}
                USING (
                    tenant_id IS NULL
                    OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
                )
                WITH CHECK (
                    tenant_id IS NULL
                    OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
                )
                """
            )


def downgrade() -> None:
    op.drop_index("uq_memberships_company_free_student", table_name="memberships")
    with op.batch_alter_table("excel_timesheets") as batch:
        batch.alter_column("tenant_id", existing_type=UUID, nullable=False)
    with op.batch_alter_table("person_vault_documents") as batch:
        batch.alter_column("tenant_id", existing_type=UUID, nullable=False)
    with op.batch_alter_table("invitations") as batch:
        batch.alter_column("tenant_id", existing_type=UUID, nullable=False)
    with op.batch_alter_table("memberships") as batch:
        batch.alter_column("tenant_id", existing_type=UUID, nullable=False)
