# GFT Connect

Multi-tenant workforce operations: company enrollment, clients, workforce documents, timesheets, billing, notifications, and audit.

## Product phases (complete)

1. Company application + super-admin review/activation  
2. Operational onboarding (client → implementation → vendor)  
3. Workforce + document repository  
4. Timesheet setup / submit / review  
5. Accounts receivable, payments, aging  
6. Inbox notifications + preferences  
7. Audit log + CSV export  
8. Role workspace home + company picker  
9. Password enrollment (no demo login catalog)

## Local quick start

Prerequisites: Python 3.13, Node 24+, Neon project (or local Postgres).

```powershell
# From repo root — copy .env.example to .env and set Neon + super-admin values
cd backend
python -m pip install -e ".[dev]"
alembic upgrade head
python -m app.seed
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

```powershell
cd frontend
npm install
npm run dev -- --host 127.0.0.1 --port 5173
```

Open http://127.0.0.1:5173  

- Public apply: `/`  
- Sign in: `/login` with `WORKFORCE_SUPER_ADMIN_EMAIL` / `WORKFORCE_SUPER_ADMIN_PASSWORD`  
- Platform review: `/platform`

Optional sample tenants: `WORKFORCE_SEED_DEMO_DATA=true` then re-run `python -m app.seed` (still no demo passwords — invitees set passwords).

## Neon

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). Linked project uses `neon.ts` + `neon deploy`. Pooled `DATABASE_URL` maps to SQLAlchemy via `postgresql+psycopg://`.

## Cloudflare

Frontend deploys to **Cloudflare Pages** (`frontend/wrangler.toml`). API runs as a container/service with Neon. Full steps: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

```powershell
cd frontend
npm run build
npx wrangler pages deploy dist --project-name gft-connect
```

## Checks

```powershell
cd backend
python -m pytest
python -m ruff check .

cd ..\frontend
npm test
npm run build
```

## Security model

Browser sessions use signed Bearer tokens from `POST /api/v1/auth/login`. Platform admins are configured via `WORKFORCE_PLATFORM_ADMIN_EMAILS` / super-admin email. Tenant data is scoped server-side; RLS applies on Postgres.
