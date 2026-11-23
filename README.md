# Workforce Operations Platform — foundation and operational onboarding

Runnable foundation plus company-scoped client, implementation, and vendor onboarding.

## Included

- React 19 + TypeScript onboarding, role dashboards, and platform-admin review UI.
- FastAPI + SQLAlchemy API with validated company applications and auditable decisions.
- Role-aware workspace home, tenant membership picker, notification inbox, audit CSV export, and AR aging.
- PostgreSQL 17 migration with UUID identifiers, tenant-scoped row-level security (RLS), and a transaction-local tenant context.
- Idempotent approval/activation behavior, hashed one-time invitations, transactional outbox records, and append-only audit events.
- Safe development mail backend that writes `.eml` previews instead of contacting real recipients.
- Validated address, contact, technology, support, and contract data with tenant-consistent
  client → implementation → vendor relationships.
- Two synthetic demo tenants, operational records, and tenant-isolation tests.
- Packaged frontend image (nginx) for release rehearsal via Compose profile `packaged`.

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

- Platform admin: `admin@platform.local` / `demo-admin`
- Acme company admin: `owner@acme.local` / `demo-owner` (`acme-demo`, also membership on `northstar-demo`)
- Northstar company admin: `owner@northstar.local` (`northstar-demo`)
- Employee / reviewer / finance demo accounts (see Sign-in hub)

Sign in at `/login`, then open `/home` for the role dashboard.

Mail previews are stored in the `mail-outbox` Docker volume. The activation API also returns the local preview path in development. Never enable that response behavior for a production mail adapter.

Stop the stack with `docker compose down`. Add `-v` only when you intentionally want to delete the local database and mail volume.

### Packaged UI rehearsal

Builds the static nginx frontend and proxies `/api` to the API service:

```bash
docker compose --profile packaged up --build
```

Open http://localhost:8080. This validates the production frontend image; it still uses development auth/backends.

## Free hosted Postgres (Neon)

Local SQLite/`dev.db` is only a quick laptop fallback. For a free online database:

1. Create a free project at [Neon Console](https://console.neon.tech).
2. Copy the Postgres connection string.
3. Create a gitignored `.env` in the repo root **or** `backend/.env` (do not commit it):

```env
WORKFORCE_DATABASE_URL=postgresql+psycopg://USER:PASSWORD@ep-XXXX.REGION.aws.neon.tech/neondb?sslmode=require
WORKFORCE_FRONTEND_URL=http://127.0.0.1:5173
WORKFORCE_DEV_AUTH_ENABLED=true
WORKFORCE_PLATFORM_ADMIN_EMAILS=admin@platform.local
WORKFORCE_MAIL_BACKEND=file
WORKFORCE_MAIL_OUTBOX_PATH=var/mail
WORKFORCE_DOCUMENT_STORAGE_BACKEND=local
WORKFORCE_DOCUMENT_STORAGE_PATH=var/uploads
```

Use the `postgresql+psycopg://` scheme (not plain `postgresql://`) and keep `sslmode=require`.

4. From `backend`, migrate and seed, then start the API:

```powershell
alembic upgrade head
python -m app.seed
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Never paste the Neon password into chat; keep it only in `.env`.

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

## Employee and project onboarding

The `/workforce` UI and tenant APIs provide:

- Employee creation with public names/contact/technology/university fields and a dedicated private
  record for address, passport number, visa status, and verified visa expiry.
- Project creation with client → implementation → vendor integrity, dates, location, technology,
  and manager contacts.
- Employee-to-project assignment that snapshots the project client, implementation, and vendor IDs
  behind composite tenant foreign keys.
- VISA/passport and MSA/PO/other-contract upload endpoints. Local files are stored outside the web
  root under random object keys; production settings reject this local adapter.

Uploads enforce the 20 MB limit after reading the actual object, identify PDF/JPEG/PNG from magic
bytes rather than browser MIME or extension, reject unsupported/encrypted PDF and obvious executable
content, calculate SHA-256, and create the document only after validation succeeds. Typed worker and
project owner tables are tenant-consistent. PostgreSQL deferred constraint triggers, protected by a
transaction advisory lock, require exactly one primary owner at commit.

The safe local extraction adapter never guesses an expiry date. It records confidence `0`,
`MANUAL_REVIEW`, and `requires_manual_review=true`; a privileged reviewer must compare the source and
explicitly confirm an expiry. Confirmed VISA expiry updates the private worker record and emits an
audit event. A production OCR provider remains feature-flagged and requires security, residency,
DPA, and accuracy approval.

Ordinary worker list responses never include address, passport, or visa fields. The dedicated
`/workers/{id}/private` endpoint is restricted to company administrators and compliance managers,
and every successful private read is audited.

## Document repository

Open `/documents` to manage company PO, MSA, and other-contract records. The tenant APIs under
`/api/v1/t/{slug}` provide category and retention-policy configuration, metadata/search/expiration
filters, secure uploads and downloads, immutable replacements, typed project/client/implementation/
vendor links, legal holds, approval-based disposal, extraction status and retry, and document audit
history. The local extraction adapter deliberately returns `MANUAL_REVIEW`.

Provider callbacks use `POST /internal/v1/extraction-callbacks/local`, require
`X-Extraction-Secret`, and bind the authenticated callback to an explicit tenant and job. Set
`WORKFORCE_EXTRACTION_CALLBACK_SECRET` to a random secret outside local development. Extracted values
remain subject to human review even when the provider job succeeds.

Production still requires object storage with short-lived signed URLs, malware scanning/quarantine,
KMS-managed encryption, a reviewed OCR provider and webhook key rotation. The local adapter is
refused in production.

## Timesheet workflow

Open `/timesheets` for company setup and the employee/reviewer portals. The local demonstration
identity picker exposes the seeded company admin, employee, client reviewer, and employer reviewer.
Production must derive the same scopes from the authenticated membership, never from a UI selector.

Timesheet setup binds an existing employee/project assignment—therefore its client, implementation,
vendor, project, worker, and effective dates—to a weekly, biweekly, or monthly policy. Policy defaults
are 40 hours per week, 5 work days, and 8 hours per day, with configurable increments, maxima,
deadlines, reminders, notes/project-code requirements, timezone, and sequential approval route.

The API maintains a stable timesheet aggregate and numbered versions. Submission freezes totals and
policy/assignment snapshots. Reviews reference the exact version. Rejection and withdrawal preserve
the reviewed version and clone a new draft; approved corrections do the same. ETags reject stale
edits and decisions. PostgreSQL triggers reject entry mutation and version-content mutation after
submission. Supporting files reuse the validated document storage pipeline and have a typed
timesheet-version owner.

Employee invitations use the same hashed, expiring one-time invitation flow as company activation;
the file mail backend writes safe local previews. Submission, review, approval, rejection, due, and
overdue notifications are persisted with deduplication and transactional outbox events.

## Accounts and billing

Open `/accounts` as the seeded finance user `finance@acme-demo.local`. Configure tenant legal
entities, project billing terms, assignment-effective rates, and per-entity invoice numbering before
selecting fully approved timesheet versions. Draft invoices retain exact source-version, entry, and
rate traceability; Accounts review precedes atomic issue and number assignment.

Issued financial snapshots are immutable. Their deterministic PDF artifacts reuse the secure
document store, and the send action uses the transactional outbox plus the safe local mail preview.
Credit notes retain line-level history. Payments support partial and multi-invoice allocation,
stable row locking, explicit reversal records, outstanding balances, and complete payment history.
All monetary values are stored in minor units; rates are minor units per hour and tax rates are
basis points.

PostgreSQL migration `0006` adds forced tenant RLS, tenant-consistent foreign keys, append-only
financial-history triggers, issued-invoice mutation guards, and tenant legal-entity sequences.
Production rollout still requires a non-owning runtime database role, tested serialization-retry
policy, durable outbox worker/retries/dead-letter handling, scheduler, external object storage and
scanning, KMS, and a production-reviewed PDF/tax presentation layer.

## Workspace dashboard and finance aging

Authenticated tenant users land on `/home` after sign-in. The API exposes:

- `GET /api/v1/auth/memberships` — active tenant memberships for the session picker
- `GET /api/v1/t/{slug}/dashboard` — unread alerts, timesheet queue counts, document expiry windows, and AR aging for finance roles
- `GET /api/v1/t/{slug}/accounts/aging` — current / 1–30 / 31–60 / 61+ outstanding invoice buckets

## Deployment readiness checklist

Local Compose is **not** a production deployment. Before any shared or customer environment:

1. Set `WORKFORCE_ENVIRONMENT=production` and `WORKFORCE_DEV_AUTH_ENABLED=false`.
2. Replace development header auth with managed OIDC (authorization code + PKCE) and host-only session cookies.
3. Configure SMTP (or another production mail adapter) and S3-compatible document storage with scanning/KMS.
4. Provision distinct migration, audit-function-owner, and non-owning runtime database roles (no `BYPASSRLS`).
5. Set a random 32+ character `WORKFORCE_EXTRACTION_CALLBACK_SECRET`.
6. Build frontend with `frontend/Dockerfile` target `production` and serve behind TLS termination.
7. Confirm `/api/v1/health`, CORS `WORKFORCE_FRONTEND_URL`, and that OpenAPI docs are disabled in production.

Use `.env.example` as the variable inventory; never commit real secrets.

## Architecture audit allocation

Implemented in the foundation/onboarding schema:

- Forced RLS with deny-without-context policies and repository-level tenant predicates.
- Tenant-consistent composite foreign keys for operational onboarding.
- Database rejection of audit update/delete/truncate.
- Cross-tenant read and relationship tests.
- Post-upload size/MIME/checksum/object-key validation for this slice's worker/project documents.
- Typed worker/project/client/implementation/vendor document owners with exactly-one-primary-owner
  PostgreSQL enforcement.
- Dedicated worker-private response schemas, role checks, and audited private reads.
- Repository retention policies, legal holds/releases, disposal evidence, immutable versions,
  extraction status/retry/authenticated callback APIs, and mandatory manual extraction review.

Required in Phase 0 identity/deployment hardening:

- Separate non-owning runtime and migration roles, security-definer audit append ownership, scoped
  grants, host-only session cookies, CSRF, and managed OIDC. SAML remains IdP-brokered only.

Required in Phase 1 production hardening:

- Field encryption/tokenization and purpose-bound private unmask/export workflows beyond the
  dedicated schemas and role checks delivered here.
- Malware scanning/quarantine, external object storage and a production OCR adapter behind a
  feature flag. Manual fallback and mandatory human confirmation are delivered.

Implemented in Phase 2 timesheets:

- Stable aggregates with immutable numbered submitted versions, version-bound entries/reviews,
  clone-on-reject/withdraw/correction, ETags, sequential scoped review, and database mutation guards
  outside `DRAFT`.

Implemented in Phase 3 billing:

- Tenant legal entities, per-entity invoice settings/sequences, immutable issue snapshots, credit-note
  APIs, payment and allocation entities, payment-history APIs, row-locked allocation limits, and
  reversal records.
