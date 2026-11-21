"""Add immutable timesheet workflow and reviewer routing.

Revision ID: 0005
Revises: 0004
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0005"
down_revision: str | None = "0004"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UUID = postgresql.UUID(as_uuid=True)


def tenant_columns() -> list[sa.Column]:
    return [
        sa.Column("id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
    ]


def upgrade() -> None:
    op.create_unique_constraint(
        "uq_worker_project_assignment_id_tenant",
        "worker_project_assignments",
        ["id", "tenant_id"],
    )
    op.drop_constraint("ck_documents_type", "documents", type_="check")
    op.create_check_constraint(
        "ck_documents_type",
        "documents",
        "document_type IN ('VISA', 'PASSPORT', 'MSA', 'PO', 'OTHER_CONTRACT', 'TIMESHEET_SUPPORT')",
    )
    op.create_table(
        "timesheet_policies",
        *tenant_columns(),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("cadence", sa.String(20), nullable=False),
        sa.Column("timezone", sa.String(64), nullable=False),
        sa.Column("week_start", sa.Integer(), nullable=False),
        sa.Column("increment_minutes", sa.Integer(), nullable=False),
        sa.Column("standard_weekly_minutes", sa.Integer(), nullable=False),
        sa.Column("standard_work_days", sa.Integer(), nullable=False),
        sa.Column("standard_daily_minutes", sa.Integer(), nullable=False),
        sa.Column("maximum_daily_minutes", sa.Integer(), nullable=False),
        sa.Column("maximum_weekly_minutes", sa.Integer(), nullable=False),
        sa.Column("notes_required", sa.Boolean(), nullable=False),
        sa.Column("project_code_required", sa.Boolean(), nullable=False),
        sa.Column("submission_deadline_days", sa.Integer(), nullable=False),
        sa.Column("grace_period_days", sa.Integer(), nullable=False),
        sa.Column("reminder_days", postgresql.JSONB(), nullable=False),
        sa.Column("late_behavior", sa.String(20), nullable=False),
        sa.Column("approval_route", sa.String(40), nullable=False),
        sa.Column("allow_withdrawal", sa.Boolean(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("created_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("tenant_id", "name", name="uq_timesheet_policies_tenant_name"),
        sa.UniqueConstraint("id", "tenant_id", name="uq_timesheet_policies_id_tenant"),
        sa.CheckConstraint(
            "cadence IN ('WEEKLY', 'BIWEEKLY', 'MONTHLY')",
            name="ck_policy_cadence",
        ),
        sa.CheckConstraint("week_start BETWEEN 0 AND 6", name="ck_policy_week_start"),
        sa.CheckConstraint(
            "approval_route IN ('CLIENT_ONLY', 'EMPLOYER_ONLY', "
            "'CLIENT_THEN_EMPLOYER', 'EMPLOYER_THEN_CLIENT')",
            name="ck_policy_approval_route",
        ),
    )
    op.create_table(
        "timesheet_setups",
        *tenant_columns(),
        sa.Column("worker_project_assignment_id", UUID, nullable=False),
        sa.Column("worker_id", UUID, nullable=False),
        sa.Column("project_id", UUID, nullable=False),
        sa.Column("client_id", UUID, nullable=False),
        sa.Column("implementation_id", UUID, nullable=False),
        sa.Column("vendor_id", UUID, nullable=False),
        sa.Column("policy_id", UUID, nullable=False),
        sa.Column("effective_start", sa.Date(), nullable=False),
        sa.Column("effective_end", sa.Date()),
        sa.Column("employee_user_id", UUID, sa.ForeignKey("users.id")),
        sa.Column("client_reviewer_user_id", UUID, sa.ForeignKey("users.id")),
        sa.Column("employer_reviewer_user_id", UUID, sa.ForeignKey("users.id")),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("created_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["worker_project_assignment_id", "tenant_id"],
            ["worker_project_assignments.id", "worker_project_assignments.tenant_id"],
            name="fk_timesheet_setup_assignment_tenant",
        ),
        sa.ForeignKeyConstraint(
            ["worker_id", "tenant_id"],
            ["workers.id", "workers.tenant_id"],
            name="fk_timesheet_setup_worker_tenant",
        ),
        sa.ForeignKeyConstraint(
            ["project_id", "tenant_id", "client_id", "implementation_id", "vendor_id"],
            [
                "projects.id",
                "projects.tenant_id",
                "projects.client_id",
                "projects.implementation_id",
                "projects.vendor_id",
            ],
            name="fk_timesheet_setup_project_chain",
        ),
        sa.ForeignKeyConstraint(
            ["policy_id", "tenant_id"],
            ["timesheet_policies.id", "timesheet_policies.tenant_id"],
            name="fk_timesheet_setup_policy_tenant",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "worker_project_assignment_id",
            name="uq_timesheet_setup_assignment",
        ),
        sa.UniqueConstraint("id", "tenant_id", name="uq_timesheet_setups_id_tenant"),
        sa.CheckConstraint(
            "effective_end IS NULL OR effective_end >= effective_start",
            name="ck_timesheet_setup_dates",
        ),
    )
    op.create_index("ix_timesheet_setups_tenant_id", "timesheet_setups", ["tenant_id"])
    op.create_table(
        "timesheets",
        *tenant_columns(),
        sa.Column("setup_id", UUID, nullable=False),
        sa.Column("worker_id", UUID, nullable=False),
        sa.Column("period_start", sa.Date(), nullable=False),
        sa.Column("period_end", sa.Date(), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("current_version_id", UUID),
        sa.Column("etag", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["setup_id", "tenant_id"],
            ["timesheet_setups.id", "timesheet_setups.tenant_id"],
            name="fk_timesheets_setup_tenant",
        ),
        sa.ForeignKeyConstraint(
            ["worker_id", "tenant_id"],
            ["workers.id", "workers.tenant_id"],
            name="fk_timesheets_worker_tenant",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "setup_id",
            "period_start",
            "period_end",
            name="uq_timesheet_setup_period",
        ),
        sa.UniqueConstraint("id", "tenant_id", name="uq_timesheets_id_tenant"),
        sa.CheckConstraint("period_end >= period_start", name="ck_timesheet_period_dates"),
        sa.CheckConstraint(
            "status IN ('DRAFT', 'SUBMITTED', 'IN_REVIEW', 'APPROVED', "
            "'REJECTED', 'WITHDRAWN', 'LOCKED', 'INVOICED')",
            name="ck_timesheet_status",
        ),
    )
    op.create_index("ix_timesheets_tenant_id", "timesheets", ["tenant_id"])
    op.create_table(
        "timesheet_versions",
        *tenant_columns(),
        sa.Column("timesheet_id", UUID, nullable=False),
        sa.Column("version_number", sa.Integer(), nullable=False),
        sa.Column("state", sa.String(20), nullable=False),
        sa.Column("regular_minutes", sa.Integer(), nullable=False),
        sa.Column("overtime_minutes", sa.Integer(), nullable=False),
        sa.Column("other_minutes", sa.Integer(), nullable=False),
        sa.Column("total_minutes", sa.Integer(), nullable=False),
        sa.Column("policy_snapshot", postgresql.JSONB(), nullable=False),
        sa.Column("assignment_snapshot", postgresql.JSONB(), nullable=False),
        sa.Column("created_by", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("submitted_by", UUID, sa.ForeignKey("users.id")),
        sa.Column("submitted_at", sa.DateTime(timezone=True)),
        sa.ForeignKeyConstraint(
            ["timesheet_id", "tenant_id"],
            ["timesheets.id", "timesheets.tenant_id"],
            name="fk_timesheet_versions_timesheet_tenant",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "timesheet_id",
            "version_number",
            name="uq_timesheet_version_number",
        ),
        sa.UniqueConstraint("id", "tenant_id", name="uq_timesheet_versions_id_tenant"),
        sa.CheckConstraint(
            "state IN ('DRAFT', 'SUBMITTED', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'WITHDRAWN')",
            name="ck_timesheet_version_state",
        ),
    )
    op.create_index("ix_timesheet_versions_tenant_id", "timesheet_versions", ["tenant_id"])
    op.create_foreign_key(
        "fk_timesheets_current_version_tenant",
        "timesheets",
        "timesheet_versions",
        ["current_version_id", "tenant_id"],
        ["id", "tenant_id"],
    )
    op.create_table(
        "timesheet_entries",
        *tenant_columns(),
        sa.Column("version_id", UUID, nullable=False),
        sa.Column("work_date", sa.Date(), nullable=False),
        sa.Column("regular_minutes", sa.Integer(), nullable=False),
        sa.Column("overtime_minutes", sa.Integer(), nullable=False),
        sa.Column("other_minutes", sa.Integer(), nullable=False),
        sa.Column("description", sa.Text()),
        sa.Column("project_code", sa.String(100)),
        sa.ForeignKeyConstraint(
            ["version_id", "tenant_id"],
            ["timesheet_versions.id", "timesheet_versions.tenant_id"],
            name="fk_timesheet_entries_version_tenant",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "version_id",
            "work_date",
            name="uq_timesheet_entry_date",
        ),
        sa.CheckConstraint(
            "regular_minutes >= 0 AND overtime_minutes >= 0 AND other_minutes >= 0",
            name="ck_timesheet_entry_nonnegative",
        ),
    )
    op.create_table(
        "timesheet_reviews",
        *tenant_columns(),
        sa.Column("version_id", UUID, nullable=False),
        sa.Column("reviewer_user_id", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("step", sa.String(20), nullable=False),
        sa.Column("decision", sa.String(20), nullable=False),
        sa.Column("comment", sa.Text()),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["version_id", "tenant_id"],
            ["timesheet_versions.id", "timesheet_versions.tenant_id"],
            name="fk_timesheet_reviews_version_tenant",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "version_id",
            "step",
            name="uq_timesheet_review_step",
        ),
        sa.CheckConstraint("step IN ('CLIENT', 'EMPLOYER')", name="ck_timesheet_review_step"),
        sa.CheckConstraint(
            "decision IN ('APPROVED', 'REJECTED')",
            name="ck_timesheet_review_decision",
        ),
    )
    op.create_table(
        "timesheet_version_documents",
        sa.Column("document_id", UUID, primary_key=True),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("timesheet_version_id", UUID, nullable=False),
        sa.Column("is_primary", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(
            ["document_id", "tenant_id"],
            ["documents.id", "documents.tenant_id"],
            name="fk_timesheet_documents_document_tenant",
        ),
        sa.ForeignKeyConstraint(
            ["timesheet_version_id", "tenant_id"],
            ["timesheet_versions.id", "timesheet_versions.tenant_id"],
            name="fk_timesheet_documents_version_tenant",
        ),
        sa.UniqueConstraint("document_id", name="uq_timesheet_documents_document"),
    )
    op.create_table(
        "timesheet_notifications",
        *tenant_columns(),
        sa.Column("timesheet_id", UUID, nullable=False),
        sa.Column("recipient_user_id", UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("event_type", sa.String(80), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("preview_path", sa.String(500)),
        sa.Column("deduplication_key", sa.String(200), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("sent_at", sa.DateTime(timezone=True)),
        sa.ForeignKeyConstraint(
            ["timesheet_id", "tenant_id"],
            ["timesheets.id", "timesheets.tenant_id"],
            name="fk_timesheet_notifications_timesheet_tenant",
        ),
        sa.UniqueConstraint(
            "deduplication_key",
            name="uq_timesheet_notification_dedup",
        ),
    )
    for table in (
        "timesheet_policies",
        "timesheet_entries",
        "timesheet_reviews",
        "timesheet_version_documents",
        "timesheet_notifications",
    ):
        op.create_index(f"ix_{table}_tenant_id", table, ["tenant_id"])
    tenant_tables = (
        "timesheet_policies",
        "timesheet_setups",
        "timesheets",
        "timesheet_versions",
        "timesheet_entries",
        "timesheet_reviews",
        "timesheet_version_documents",
        "timesheet_notifications",
    )
    for table in tenant_tables:
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(
            f"""
            CREATE POLICY {table}_tenant_isolation ON {table}
            USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
            WITH CHECK (
                tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
            )
            """
        )
    op.execute(
        """
        CREATE OR REPLACE FUNCTION enforce_immutable_timesheet_version()
        RETURNS trigger
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
        AS $$
        BEGIN
            IF TG_OP = 'DELETE' AND OLD.state <> 'DRAFT' THEN
                RAISE EXCEPTION 'submitted timesheet versions are immutable';
            END IF;
            IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
            IF OLD.state <> 'DRAFT' AND (
                NEW.timesheet_id IS DISTINCT FROM OLD.timesheet_id
                OR NEW.version_number IS DISTINCT FROM OLD.version_number
                OR NEW.regular_minutes IS DISTINCT FROM OLD.regular_minutes
                OR NEW.overtime_minutes IS DISTINCT FROM OLD.overtime_minutes
                OR NEW.other_minutes IS DISTINCT FROM OLD.other_minutes
                OR NEW.total_minutes IS DISTINCT FROM OLD.total_minutes
                OR NEW.policy_snapshot IS DISTINCT FROM OLD.policy_snapshot
                OR NEW.assignment_snapshot IS DISTINCT FROM OLD.assignment_snapshot
                OR NEW.created_by IS DISTINCT FROM OLD.created_by
                OR NEW.created_at IS DISTINCT FROM OLD.created_at
                OR NEW.submitted_by IS DISTINCT FROM OLD.submitted_by
                OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
            ) THEN
                RAISE EXCEPTION 'submitted timesheet version contents are immutable';
            END IF;
            RETURN NEW;
        END;
        $$
        """
    )
    op.execute(
        """
        CREATE TRIGGER timesheet_versions_immutable
        BEFORE UPDATE OR DELETE ON timesheet_versions
        FOR EACH ROW EXECUTE FUNCTION enforce_immutable_timesheet_version()
        """
    )
    op.execute(
        """
        CREATE OR REPLACE FUNCTION enforce_draft_timesheet_entry()
        RETURNS trigger
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
        AS $$
        DECLARE
            target_version uuid;
            target_state text;
        BEGIN
            target_version := CASE
                WHEN TG_OP = 'DELETE' THEN OLD.version_id
                ELSE NEW.version_id
            END;
            SELECT state INTO target_state
            FROM public.timesheet_versions
            WHERE id = target_version;
            IF target_state IS DISTINCT FROM 'DRAFT' THEN
                RAISE EXCEPTION 'entries may change only on draft versions';
            END IF;
            IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
            RETURN NEW;
        END;
        $$
        """
    )
    op.execute(
        """
        CREATE TRIGGER timesheet_entries_draft_only
        BEFORE INSERT OR UPDATE OR DELETE ON timesheet_entries
        FOR EACH ROW EXECUTE FUNCTION enforce_draft_timesheet_entry()
        """
    )
    op.execute(
        """
        CREATE OR REPLACE FUNCTION enforce_document_primary_owner()
        RETURNS trigger
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
        AS $$
        DECLARE
            target_id uuid;
            owner_count integer;
        BEGIN
            IF TG_TABLE_NAME = 'documents' THEN
                target_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END;
            ELSE
                target_id := CASE
                    WHEN TG_OP = 'DELETE' THEN OLD.document_id
                    ELSE NEW.document_id
                END;
            END IF;
            PERFORM pg_advisory_xact_lock(hashtextextended(target_id::text, 0));
            SELECT
                (SELECT count(*) FROM public.worker_documents
                 WHERE document_id = target_id AND is_primary)
              + (SELECT count(*) FROM public.project_documents
                 WHERE document_id = target_id AND is_primary)
              + (SELECT count(*) FROM public.client_documents
                 WHERE document_id = target_id AND is_primary)
              + (SELECT count(*) FROM public.implementation_documents
                 WHERE document_id = target_id AND is_primary)
              + (SELECT count(*) FROM public.vendor_documents
                 WHERE document_id = target_id AND is_primary)
              + (SELECT count(*) FROM public.timesheet_version_documents
                 WHERE document_id = target_id AND is_primary)
            INTO owner_count;
            IF owner_count <> 1 THEN
                RAISE EXCEPTION 'document % must have exactly one primary owner', target_id;
            END IF;
            IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
            RETURN NEW;
        END;
        $$
        """
    )
    op.execute(
        """
        CREATE CONSTRAINT TRIGGER timesheet_documents_exactly_one_primary_owner
        AFTER INSERT OR UPDATE OR DELETE ON timesheet_version_documents
        DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION enforce_document_primary_owner()
        """
    )


def downgrade() -> None:
    op.execute(
        "DROP TRIGGER IF EXISTS timesheet_documents_exactly_one_primary_owner "
        "ON timesheet_version_documents"
    )
    op.execute("DROP TRIGGER IF EXISTS timesheet_entries_draft_only ON timesheet_entries")
    op.execute("DROP FUNCTION IF EXISTS enforce_draft_timesheet_entry()")
    op.execute("DROP TRIGGER IF EXISTS timesheet_versions_immutable ON timesheet_versions")
    op.execute("DROP FUNCTION IF EXISTS enforce_immutable_timesheet_version()")
    for table in (
        "timesheet_notifications",
        "timesheet_version_documents",
        "timesheet_reviews",
        "timesheet_entries",
    ):
        op.drop_table(table)
    op.drop_constraint(
        "fk_timesheets_current_version_tenant",
        "timesheets",
        type_="foreignkey",
    )
    op.drop_table("timesheet_versions")
    op.drop_table("timesheets")
    op.drop_table("timesheet_setups")
    op.drop_table("timesheet_policies")
    op.drop_constraint("ck_documents_type", "documents", type_="check")
    op.create_check_constraint(
        "ck_documents_type",
        "documents",
        "document_type IN ('VISA', 'PASSPORT', 'MSA', 'PO', 'OTHER_CONTRACT')",
    )
    op.drop_constraint(
        "uq_worker_project_assignment_id_tenant",
        "worker_project_assignments",
        type_="unique",
    )
