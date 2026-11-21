# Workforce Operations Platform — foundation and operational onboarding

Runnable foundation plus company-scoped client, implementation, and vendor onboarding.

## Included

- React 19 + TypeScript onboarding and platform-admin review UI.
- FastAPI + SQLAlchemy API with validated company applications and auditable decisions.
- PostgreSQL 17 migration with UUID identifiers, tenant-scoped row-level security (RLS), and a transaction-local tenant context.
- Idempotent approval/activation behavior, hashed one-time invitations, transactional outbox records, and append-only audit events.
- Safe development mail backend that writes `.eml` previews instead of contacting real recipients.
- Validated address, contact, technology, support, and contract data with tenant-consistent
  client → implementation → vendor relationships.
- Two synthetic demo tenants, operational records, and tenant-isolation tests.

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

The API sets `app.current_tenant_id` with transaction-local `set_config`; RLS policies on
memberships, invitations, outbox events, audit events, clients, implementations, and vendors deny
access without a matching tenant UUID. Every tenant-owned table uses `FORCE ROW LEVEL SECURITY`.
Composite foreign keys prevent a vendor or implementation from referencing records in another
tenant. Invitation acceptance first resolves a hashed, unexpired token through a narrow
`SECURITY DEFINER` function, then enters the normal tenant context.

The second migration adds database triggers that reject audit-event update, delete, and truncate.
Production deployment must additionally use distinct migration, audit-function-owner, and runtime
database roles. The runtime role must not own tables or have `BYPASSRLS`; it receives scoped audit
read and append-function execution only. This role provisioning remains a deployment hardening
gate because the local Compose database currently uses one development owner.

Production authentication must replace development headers with a managed OIDC authorization-code
and PKCE integration using secure, HTTP-only, same-site, host-only cookies. Never set a parent-domain
cookie across tenant subdomains. Enterprise SAML is supported only through an identity provider
that explicitly brokers SAML to OIDC; the application does not implement SAML itself.

## API workflow

1. `POST /api/v1/company-applications`
2. `POST /api/v1/platform/company-applications/{id}/approve` with admin header and `Idempotency-Key`
3. `POST /api/v1/platform/tenants/{id}/activate`
4. Open the one-time link from the local mail preview and call `POST /api/v1/invitations/{token}/accept`
5. Resolve `GET /api/v1/t/{slug}/context` with the invited user's development header.

Rejection is available at `POST /api/v1/platform/company-applications/{id}/reject` and requires a reason.

## Operational onboarding workflow

Use the `acme-demo` company administrator development identity:

1. `GET/POST /api/v1/t/acme-demo/clients`
2. `GET/POST /api/v1/t/acme-demo/implementations`
3. `GET/POST /api/v1/t/acme-demo/vendors`

The UI exposes the same order under `/operations`. Implementation creation requires a client.
Vendor creation requires a client and an implementation belonging to that same client.

## Architecture audit allocation

Implemented in the foundation/onboarding schema:

- Forced RLS with deny-without-context policies and repository-level tenant predicates.
- Tenant-consistent composite foreign keys for operational onboarding.
- Database rejection of audit update/delete/truncate.
- Cross-tenant read and relationship tests.

Required in Phase 0 identity/deployment hardening:

- Separate non-owning runtime and migration roles, security-definer audit append ownership, scoped
  grants, host-only session cookies, CSRF, and managed OIDC. SAML remains IdP-brokered only.

Required in Phase 1 workforce/documents:

- Dedicated encrypted worker-private tables and field-level unmask/export permissions with audit.
- Typed document-owner link tables with exactly-one-primary-owner enforcement.
- Post-upload actual byte-size, content-sniffed MIME, checksum, object-key, and upload-owner checks
  before a document version exists.
- Retention policies, legal holds, disposal evidence, extraction/retry/callback APIs, malware scan,
  and OCR behind a feature flag with manual fallback and mandatory human confirmation.

Required in Phase 2 timesheets:

- Stable timesheet aggregates with immutable numbered submitted versions, version-bound entries and
  reviews, clone-on-reject/withdraw, ETags, and database mutation guards outside `DRAFT`.

Required in Phase 3 billing:

- Tenant legal entities, per-entity invoice settings/sequences, immutable issue snapshots, credit-note
  APIs, payment and allocation entities, payment-history APIs, row-locked allocation limits, and
  reversal records.

These are module acceptance requirements, not placeholder endpoints. They must be implemented with
their owning state machines, migrations, authorization, and concurrency tests.
