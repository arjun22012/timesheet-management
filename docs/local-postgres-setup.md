# Local PostgreSQL setup (laptop)

Beginner steps to run GFT Connect against a **local** Postgres on this Windows machine. Production Railway / Neon is **not** changed by this guide.

## What you get

- Local database name: `workforce`
- Local role (user): `workforce`
- Connection scheme used by the app: `postgresql+psycopg://…@localhost:5432/workforce?sslmode=disable`
- Password lives only in your gitignored `.env` (never commit it; do not paste it into docs or chat)

## Prerequisites

- Windows 10/11
- Python + backend deps (`uv` / venv as you already use for this repo)
- Free TCP port **5432** (default Postgres)

## 1. Install PostgreSQL

**Preferred (official installer via winget):**

```powershell
winget install --id PostgreSQL.PostgreSQL.17 -e --accept-package-agreements --accept-source-agreements
```

During setup, note the **postgres** superuser password you choose and keep port **5432**. Ensure command-line tools are installed.

**If winget/EDB returns 403:** download the official **binaries zip** from [PostgreSQL Windows downloads](https://www.postgresql.org/download/windows/) (“zip archive of the binaries”), extract so you have:

`%LOCALAPPDATA%\gft-pgsql\pgsql\bin\psql.exe`

Then use **portable start** below (this is what was used on the GFT Connect laptop when the interactive installer CDN was blocked).

Add `bin` to your user PATH for the session:

```powershell
$env:Path = "$env:LOCALAPPDATA\gft-pgsql\pgsql\bin;$env:Path"
```

### Portable start (binaries zip / no Windows service)

```powershell
$data = "$env:LOCALAPPDATA\gft-pgsql\data"
$bin  = "$env:LOCALAPPDATA\gft-pgsql\pgsql\bin"
# Create a one-line password file yourself; do not commit it.
& "$bin\initdb.exe" -D $data -U postgres -A password --pwfile path\to\pwfile.txt
& "$bin\pg_ctl.exe" -D $data -l "$env:LOCALAPPDATA\gft-pgsql\pg.log" -o "-p 5432" start
```

Stop later with: `& "$bin\pg_ctl.exe" -D $data stop`

## 2. Create app role and database

In `psql` as the superuser (`postgres`):

```sql
CREATE ROLE workforce LOGIN PASSWORD 'choose-a-local-password';
CREATE DATABASE workforce OWNER workforce;
GRANT ALL PRIVILEGES ON DATABASE workforce TO workforce;
```

(Replace `choose-a-local-password` with a password you invent; store it only in `.env`.)

## 3. Point the app at localhost

`.env` is gitignored. Set a **single** URL (do not nest `postgresql://` inside `postgresql+psycopg://`):

```env
WORKFORCE_DATABASE_URL=postgresql+psycopg://workforce:YOUR_LOCAL_PASSWORD@localhost:5432/workforce?sslmode=disable
```

Optional: keep a commented remote Neon URL under another name for switching later. Do **not** change Railway env vars unless you intentionally want production to move.

## 4. Run migrations

From `backend` with your usual env loaded (and Postgres `bin` on `PATH` so libpq is found):

```powershell
cd backend
$env:Path = "$env:LOCALAPPDATA\gft-pgsql\pgsql\bin;$env:Path"
# Optional if binary psycopg wheels are blocked by Windows Application Control:
$env:PSYCOPG_IMPL = "python"
# ensure WORKFORCE_DATABASE_URL is visible to the process
uv run python -m alembic upgrade head
```

Alembic reads `get_settings().database_url` (same as the API).

If `uv run` / native wheels fail with **Application Control policy has blocked this file**, use a Python that can import SQLAlchemy **without** blocked `.pyd` DLLs (for example pin `sqlalchemy==2.0.43` in a separate venv) and keep `PSYCOPG_IMPL=python` with Postgres `bin` on `PATH`.

## 5. Smoke check

```powershell
$env:Path = "$env:LOCALAPPDATA\gft-pgsql\pgsql\bin;$env:Path"
psql -h localhost -U workforce -d workforce -c "SELECT current_database(), current_user;"
```

Then start the API as usual; it should talk to localhost, not Neon.

## Switch back to Neon (same laptop)

1. Stop relying on the local URL in `.env`.
2. Restore your Neon pooled URL into `WORKFORCE_DATABASE_URL` (from your own notes / password manager — not from git).
3. Restart the API. Leave Railway alone.

## Troubleshooting

| Symptom | What to try |
|--------|-------------|
| `connection refused` on 5432 | Start the service or `pg_ctl start`; check Windows Firewall |
| `password authentication failed` | Role password must match `.env`; reset with `ALTER ROLE workforce PASSWORD '…'` |
| SSL errors locally | Use `sslmode=disable` or `sslmode=prefer` on localhost |
| Wrong database in cloud | Confirm `.env` host is `localhost`, not `*.neon.tech` |

## Safety

- Local setup is for **laptop development only**.
- Do not put passwords in git, PR descriptions, or chat.
- Do not switch Railway production off Neon unless the team explicitly asks.
