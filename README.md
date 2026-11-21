# Workforce Operations Platform — foundation slice

Runnable Phase 0 foundation for company onboarding, platform review, tenant activation, and tenant-safe context resolution.

## Included

- React 19 + TypeScript onboarding and platform-admin review UI.
- FastAPI + SQLAlchemy API with validated company applications and auditable decisions.
- PostgreSQL 17 migration with UUID identifiers, tenant-scoped row-level security (RLS), and a transaction-local tenant context.
- Idempotent approval/activation behavior, hashed one-time invitations, transactional outbox records, and append-only audit events.
- Safe development mail backend that writes `.eml` previews instead of contacting real recipients.
- Two synthetic demo tenants and tenant-isolation tests.

Development authentication uses the `X-User-Email` header so the slice can be exercised locally. The settings validator refuses to start production with this mechanism or file-based mail enabled. A verified OIDC adapter is intentionally a required production follow-up.

## Run everything with Docker

Prerequisite: Docker Desktop with Compose.

```bash
docker compose up --build
```

Open:

- Web UI: http://localhost:5173
- API docs: http://localhost:8000/api/docs
- Health: http://localhost:8000/api/v1/health

Compose migrates the database, then seeds:

- Platform admin: `admin@platform.local`
- Acme company admin: `owner@acme.local` (`acme-demo`)
- Northstar company admin: `owner@northstar.local` (`northstar-demo`)

Mail previews are stored in the `mail-outbox` Docker volume. The activation API also returns the local preview path in development. Never enable that response behavior for a production mail adapter.

Stop the stack with `docker compose down`. Add `-v` only when you intentionally want to delete the local database and mail volume.

## Run services without Docker

Use PostgreSQL 17 and Python 3.13. From `backend`:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -e ".[dev]"
$env:WORKFORCE_DATABASE_URL = "postgresql+psycopg://workforce:workforce@localhost:5432/workforce"
alembic upgrade head
python -m app.seed
uvicorn app.main:app --reload
```

From `frontend` with a supported Node 24 installation:

```powershell
npm install
npm run dev
```

Copy `.env.example` values into your environment when defaults do not fit. Do not commit real credentials.

## Checks

```powershell
cd backend
python -m pytest
python -m ruff check .
python -m mypy app

cd ..\frontend
npm test
npm run lint
npm run build
```

For a PostgreSQL migration smoke test:

```bash
docker compose run --rm migrate
```

## Tenant security model

The browser supplies a tenant slug only as a routing hint. `/api/v1/t/{tenantSlug}/context` resolves the authenticated user, active membership, and active tenant in one server-side query. Tenant-owned queries receive the UUID from that result, never from request JSON.

The API sets `app.current_tenant_id` with transaction-local `set_config`; RLS policies on memberships, invitations, outbox events, and audit events deny access without a matching tenant UUID. `FORCE ROW LEVEL SECURITY` also applies policies to the table owner. Invitation acceptance first resolves a hashed, unexpired token through a narrow `SECURITY DEFINER` function, then enters the normal tenant context.

Production deployment should use distinct migration and runtime database roles, with the runtime role lacking `BYPASSRLS` and schema-owner privileges. It must also replace development headers with verified OIDC, use a transactional email adapter, add rate limiting, and process outbox delivery asynchronously.

## API workflow

1. `POST /api/v1/company-applications`
2. `POST /api/v1/platform/company-applications/{id}/approve` with admin header and `Idempotency-Key`
3. `POST /api/v1/platform/tenants/{id}/activate`
4. Open the one-time link from the local mail preview and call `POST /api/v1/invitations/{token}/accept`
5. Resolve `GET /api/v1/t/{slug}/context` with the invited user's development header.

Rejection is available at `POST /api/v1/platform/company-applications/{id}/reject` and requires a reason.
