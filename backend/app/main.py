import uuid

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api import router
from app.audit_api import router as audit_router
from app.billing_api import router as billing_router
from app.company_people_api import router as company_people_router
from app.config import get_settings
from app.dashboard_api import router as dashboard_router
from app.auth_api import router as auth_router
from app.notifications_api import router as notifications_router
from app.mapping_api import router as mapping_router
from app.operations_api import router as operations_router
from app.repository_api import internal_router as repository_internal_router
from app.repository_api import router as repository_router
from app.platform_activity_api import router as platform_activity_router
from app.platform_credentials_api import router as platform_credentials_router
from app.platform_people_api import router as platform_people_router
from app.roles_api import router as roles_router
from app.staff_api import router as staff_router
from app.timesheet_api import router as timesheet_router
from app.excel_timesheet_api import platform_router as excel_platform_router
from app.excel_timesheet_api import tenant_router as excel_timesheet_router
from app.person_vault_api import router as person_vault_router
from app.user_profile_api import auth_profile_router, tenant_profile_router
from app.workforce_api import router as workforce_router

settings = get_settings()

app = FastAPI(
    title=f"{settings.app_name} API",
    version="0.1.0",
    docs_url="/api/docs" if settings.environment != "production" else None,
    redoc_url=None,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_cors_origins,
    # Cloudflare Pages peek/preview hosts: https://<hash>.gft-connect.pages.dev
    allow_origin_regex=r"https://([a-z0-9-]+\.)?gft-connect\.pages\.dev",
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    # If-Match is required for optimistic concurrency on timesheet/billing mutations;
    # omitting it makes browser OPTIONS preflight return 400 and Save draft fail as CORS.
    allow_headers=[
        "Content-Type",
        "Idempotency-Key",
        "X-User-Email",
        "X-Correlation-ID",
        "Authorization",
        "If-Match",
    ],
)
app.include_router(router)
app.include_router(auth_router)
app.include_router(operations_router)
app.include_router(mapping_router)
app.include_router(workforce_router)
app.include_router(repository_router)
app.include_router(repository_internal_router)
app.include_router(timesheet_router)
app.include_router(billing_router)
app.include_router(notifications_router)
app.include_router(audit_router)
app.include_router(dashboard_router)
app.include_router(staff_router)
app.include_router(roles_router)
app.include_router(platform_credentials_router)
app.include_router(auth_profile_router)
app.include_router(tenant_profile_router)
app.include_router(person_vault_router)
app.include_router(excel_timesheet_router)
app.include_router(excel_platform_router)
app.include_router(platform_people_router)
app.include_router(company_people_router)
app.include_router(platform_activity_router)


@app.middleware("http")
async def correlation_id(request: Request, call_next):  # type: ignore[no-untyped-def]
    correlation_id = request.headers.get("X-Correlation-ID") or str(uuid.uuid4())
    response = await call_next(request)
    response.headers["X-Correlation-ID"] = correlation_id
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    return response


@app.exception_handler(Exception)
async def unhandled_error(request: Request, exception: Exception) -> JSONResponse:
    correlation_id = request.headers.get("X-Correlation-ID") or str(uuid.uuid4())
    return JSONResponse(
        status_code=500,
        content={
            "type": "about:blank",
            "title": "Internal server error",
            "status": 500,
            "detail": "An unexpected error occurred",
            "correlationId": correlation_id,
        },
    )
