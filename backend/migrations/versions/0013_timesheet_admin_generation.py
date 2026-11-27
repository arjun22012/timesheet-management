"""Admin timesheet generation, clock fields, and revision status.

Revision ID: 0013_timesheet_admin
Revises: 0012_identity_scan
Create Date: 2026-11-28
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0013"
down_revision = "0012"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE timesheets DROP CONSTRAINT IF EXISTS ck_timesheet_status")
    op.execute(
        """
        ALTER TABLE timesheets
        ADD CONSTRAINT ck_timesheet_status
        CHECK (
            status IN (
                'PENDING_SUBMISSION',
                'DRAFT',
                'SUBMITTED',
                'IN_REVIEW',
                'APPROVED',
                'REJECTED',
                'REVISION_REQUESTED',
                'WITHDRAWN',
                'LOCKED',
                'INVOICED'
            )
        )
        """
    )

    op.execute("ALTER TABLE timesheet_versions DROP CONSTRAINT IF EXISTS ck_timesheet_version_state")
    op.execute(
        """
        ALTER TABLE timesheet_versions
        ADD CONSTRAINT ck_timesheet_version_state
        CHECK (
            state IN (
                'DRAFT',
                'SUBMITTED',
                'IN_REVIEW',
                'APPROVED',
                'REJECTED',
                'REVISION_REQUESTED',
                'WITHDRAWN'
            )
        )
        """
    )

    op.execute("ALTER TABLE timesheet_reviews DROP CONSTRAINT IF EXISTS ck_timesheet_review_step")
    op.execute(
        """
        ALTER TABLE timesheet_reviews
        ADD CONSTRAINT ck_timesheet_review_step
        CHECK (step IN ('CLIENT', 'EMPLOYER', 'ADMIN'))
        """
    )
    op.execute("ALTER TABLE timesheet_reviews DROP CONSTRAINT IF EXISTS ck_timesheet_review_decision")
    op.execute(
        """
        ALTER TABLE timesheet_reviews
        ADD CONSTRAINT ck_timesheet_review_decision
        CHECK (decision IN ('APPROVED', 'REJECTED', 'REVISION_REQUESTED'))
        """
    )

    op.add_column("timesheet_entries", sa.Column("check_in", sa.Time(), nullable=True))
    op.add_column("timesheet_entries", sa.Column("check_out", sa.Time(), nullable=True))
    op.add_column(
        "timesheet_entries",
        sa.Column("break_minutes", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column("timesheet_entries", sa.Column("task_name", sa.String(length=160), nullable=True))


def downgrade() -> None:
    op.drop_column("timesheet_entries", "task_name")
    op.drop_column("timesheet_entries", "break_minutes")
    op.drop_column("timesheet_entries", "check_out")
    op.drop_column("timesheet_entries", "check_in")

    op.execute("ALTER TABLE timesheet_reviews DROP CONSTRAINT IF EXISTS ck_timesheet_review_decision")
    op.execute(
        """
        ALTER TABLE timesheet_reviews
        ADD CONSTRAINT ck_timesheet_review_decision
        CHECK (decision IN ('APPROVED', 'REJECTED'))
        """
    )
    op.execute("ALTER TABLE timesheet_reviews DROP CONSTRAINT IF EXISTS ck_timesheet_review_step")
    op.execute(
        """
        ALTER TABLE timesheet_reviews
        ADD CONSTRAINT ck_timesheet_review_step
        CHECK (step IN ('CLIENT', 'EMPLOYER'))
        """
    )

    op.execute("ALTER TABLE timesheet_versions DROP CONSTRAINT IF EXISTS ck_timesheet_version_state")
    op.execute(
        """
        ALTER TABLE timesheet_versions
        ADD CONSTRAINT ck_timesheet_version_state
        CHECK (
            state IN ('DRAFT', 'SUBMITTED', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'WITHDRAWN')
        )
        """
    )

    op.execute("ALTER TABLE timesheets DROP CONSTRAINT IF EXISTS ck_timesheet_status")
    op.execute(
        """
        ALTER TABLE timesheets
        ADD CONSTRAINT ck_timesheet_status
        CHECK (
            status IN (
                'DRAFT',
                'SUBMITTED',
                'IN_REVIEW',
                'APPROVED',
                'REJECTED',
                'WITHDRAWN',
                'LOCKED',
                'INVOICED'
            )
        )
        """
    )
