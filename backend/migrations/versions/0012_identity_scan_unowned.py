"""Allow unowned identity scans awaiting employee attach.

Revision ID: 0012_identity_scan
Revises: 0011_extraction_fields
Create Date: 2026-11-27
"""

from __future__ import annotations

from alembic import op

revision = "0012"
down_revision = "0011"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE documents DROP CONSTRAINT IF EXISTS ck_documents_status")
    op.execute(
        """
        ALTER TABLE documents
        ADD CONSTRAINT ck_documents_status
        CHECK (
            status IN (
                'PENDING_REVIEW',
                'AWAITING_OWNER',
                'VERIFIED',
                'REJECTED',
                'EXPIRED',
                'ARCHIVED'
            )
        )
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
            doc_status text;
            doc_type text;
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
              + (SELECT count(*) FROM public.invoice_documents
                 WHERE document_id = target_id AND is_primary)
            INTO owner_count;
            SELECT status, document_type INTO doc_status, doc_type
            FROM public.documents WHERE id = target_id;
            IF owner_count = 0
               AND doc_status = 'AWAITING_OWNER'
               AND doc_type IN ('PASSPORT', 'VISA') THEN
                IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
                RETURN NEW;
            END IF;
            IF owner_count <> 1 THEN
                RAISE EXCEPTION 'document % must have exactly one primary owner', target_id;
            END IF;
            IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
            RETURN NEW;
        END;
        $$
        """
    )


def downgrade() -> None:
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
              + (SELECT count(*) FROM public.invoice_documents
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
    op.execute("UPDATE documents SET status = 'PENDING_REVIEW' WHERE status = 'AWAITING_OWNER'")
    op.execute("ALTER TABLE documents DROP CONSTRAINT IF EXISTS ck_documents_status")
    op.execute(
        """
        ALTER TABLE documents
        ADD CONSTRAINT ck_documents_status
        CHECK (
            status IN (
                'PENDING_REVIEW',
                'VERIFIED',
                'REJECTED',
                'EXPIRED',
                'ARCHIVED'
            )
        )
        """
    )
