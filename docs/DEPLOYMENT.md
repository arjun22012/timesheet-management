# GFT Connect — deployment guide

## What is included

All product phases are implemented in this repository:

1. Company application + platform review/activation  
2. Operational onboarding (clients / implementations / vendors)  
3. Workforce + document vault  
4. Timesheets + review  
5. Accounts / billing / aging  
6. Notifications + audit export  
7. Role workspace home + tenant picker  
8. Password enrollment (no demo credential catalog)

Brand: **GFT Connect**.

## Architecture for Cloudflare

| Layer | Hosting |
| --- | --- |
| Web UI (Vite SPA) | **Cloudflare Pages** |
| API (FastAPI) | **Render** free web service (`render.yaml`), or any Linux host/container |
| Database | **Neon Postgres** (pooled `DATABASE_URL`) |
| Object storage | Neon Object Storage (`AWS_*` from `neon deploy`) or S3-compatible |
| Mail | SMTP provider (required when `WORKFORCE_ENVIRONMENT=production`) |

Cloudflare Pages cannot run FastAPI. Build the static UI for Pages and point `VITE_API_ROOT` at the API origin.

## 1. Neon

```bash
npm i -g neon@latest
neon login
neon init -y --org-id <org> --project-id <project> --branch production --services postgres --services auth --services object-storage --services functions --services ai-gateway --services realtime --no-agent-setup
neon deploy -y
```

Copy Neon vars into a gitignored `.env` (never commit):

```env
WORKFORCE_DATABASE_URL=postgresql+psycopg://…neon.tech/neondb?sslmode=require
WORKFORCE_SUPER_ADMIN_EMAIL=admin@yourdomain.com
WORKFORCE_SUPER_ADMIN_PASSWORD=<strong-password>
WORKFORCE_PLATFORM_ADMIN_EMAILS=admin@yourdomain.com
WORKFORCE_SESSION_SECRET=<random-32+-chars>
WORKFORCE_FRONTEND_URL=https://app.yourdomain.com
WORKFORCE_ENVIRONMENT=production
WORKFORCE_DEV_AUTH_ENABLED=false
# Use HTTPS mail: Render's free plan and Railway block SMTP.
# Option A — Brevo free (verify sender email; no custom domain; ~300/day):
WORKFORCE_MAIL_BACKEND=brevo
WORKFORCE_BREVO_API_KEY=<xkeysib-…>
WORKFORCE_SMTP_FROM=you@gmail.com
# Option B — Gmail Apps Script webhook (backend/scripts/gmail_mail_webhook.gs):
# WORKFORCE_MAIL_BACKEND=webhook
# WORKFORCE_MAIL_WEBHOOK_URL=https://script.google.com/macros/s/…/exec
# WORKFORCE_MAIL_WEBHOOK_SECRET=<secret>
# Resend sandbox cannot email arbitrary recipients without a verified domain.
WORKFORCE_DOCUMENT_STORAGE_BACKEND=s3
```

Migrate and bootstrap the super admin only:

```bash
cd backend
alembic upgrade head
python -m app.seed
```

## 2. API

```bash
cd backend
pip install .
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

### Render (free plan)

`render.yaml` in the repository root describes the service. In the Render dashboard choose
**New > Blueprint**, connect this repository, pick the branch, enter the values it asks for,
then choose **Deploy Blueprint**. Things to know:

- The build runs `alembic upgrade head`, so a failed migration stops the deploy and the
  previous version stays live.
- `WORKFORCE_DATABASE_URL` must be the Neon pooled URL, not the localhost one from a laptop `.env`.
- `WORKFORCE_SUPER_ADMIN_PASSWORD` sets the super admin's first password. After that, a password
  changed by reset email or in the app lasts through sign-ins and restarts.
- Locked out with no access to the super admin's email? Change `WORKFORCE_SUPER_ADMIN_PASSWORD`
  to a value never used there before and let the API restart. That value becomes the password and
  unused reset links stop working. A value used before does nothing.
- The service sleeps after 15 idle minutes, and the next request takes about a minute.
- SMTP ports are blocked and the disk is wiped on restart, so keep `brevo` mail and `s3` storage.
- `RENDER_API_KEY` in the gitignored `.env` is only for deploy scripts. The API does not read it.

`railway.toml` remains for Railway.

Set `WORKFORCE_FRONTEND_URL=https://gft-connect.pages.dev` and
`WORKFORCE_CORS_ORIGINS=https://gft-connect.pages.dev` so the Cloudflare UI can call the API.

Health: `GET /api/v1/health`  
Docs (non-production): `/api/docs`

## 3. Cloudflare Pages (UI)

```bash
cd frontend
npm ci
VITE_API_ROOT=https://api.yourdomain.com/api/v1 npm run build
npx wrangler pages deploy dist --project-name gft-connect
```

Configure the Pages project custom domain and ensure the API allows CORS from `WORKFORCE_FRONTEND_URL`.

## 4. First-run enrollment

1. Sign in as the super admin (`WORKFORCE_SUPER_ADMIN_EMAIL`).  
2. Open `/platform` and review company applications.  
3. Approve → Activate (sends invitation mail).  
4. Invitee opens the link, sets a password, then signs in at `/login`.  
5. Company admin opens **Staff** and invites hierarchy roles (operations, finance, approvers, workers). Each invitee sets their own password from email.

There is no demo login catalog. Forgot password is available at `/forgot-password`.

## 5. Production checklist

- [ ] Strong `WORKFORCE_SUPER_ADMIN_PASSWORD` and `WORKFORCE_SESSION_SECRET`  
- [ ] `WORKFORCE_DEV_AUTH_ENABLED=false`  
- [ ] SMTP + object storage configured  
- [ ] Neon pooled URL for app traffic; unpooled URL for migrations  
- [ ] TLS on API and Pages  
- [ ] Distinct DB roles (migration vs runtime) for Postgres hardening  
- [ ] OpenAPI docs disabled via `WORKFORCE_ENVIRONMENT=production`
