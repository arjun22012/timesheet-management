"""Internal extraction callback kept after the document repository screens were removed."""

import secrets
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Header, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db, set_tenant_context
from app.repository_schemas import ExtractionCallback, ExtractionJobRead
from app.workforce_models import DocumentExtraction, ExtractionJob

internal_router = APIRouter(prefix="/internal/v1", tags=["internal extraction"])


@internal_router.post("/extraction-callbacks/local", response_model=ExtractionJobRead)
def extraction_callback(
    payload: ExtractionCallback,
    x_extraction_secret: str = Header(default="", alias="X-Extraction-Secret"),
    settings: Settings = Depends(get_settings),
    db: Session = Depends(get_db),
) -> ExtractionJob:
    if not secrets.compare_digest(x_extraction_secret, settings.extraction_callback_secret):
        raise HTTPException(status_code=401, detail="Invalid extraction callback credentials")
    set_tenant_context(db, str(payload.tenant_id))
    job = db.scalar(
        select(ExtractionJob).where(
            ExtractionJob.id == payload.job_id,
            ExtractionJob.tenant_id == payload.tenant_id,
        )
    )
    if job is None:
        raise HTTPException(status_code=404, detail="Extraction job not found")
    if job.status == "SUCCEEDED":
        return job
    job.status = payload.status
    job.last_error = payload.error
    job.updated_at = datetime.now(UTC)
    if payload.status in {"SUCCEEDED", "MANUAL_REVIEW"}:
        extraction = db.scalar(
            select(DocumentExtraction).where(
                DocumentExtraction.document_id == job.document_id,
                DocumentExtraction.tenant_id == job.tenant_id,
            )
        )
        if extraction is None:
            extraction = DocumentExtraction(
                tenant_id=job.tenant_id,
                document_id=job.document_id,
                provider=job.provider,
                provider_version="callback-v1",
                proposed_expiry_date=payload.proposed_expiry_date,
                confidence=payload.confidence,
                status="MANUAL_REVIEW",
                requires_manual_review=True,
            )
            db.add(extraction)
        else:
            extraction.proposed_expiry_date = payload.proposed_expiry_date
            extraction.confidence = payload.confidence
            extraction.status = "MANUAL_REVIEW"
            extraction.requires_manual_review = True
    db.commit()
    db.refresh(job)
    return job
