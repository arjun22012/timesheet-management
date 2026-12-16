"""Build frontend with Railway API root, then deploy to CF Pages. No secrets printed."""
from __future__ import annotations

import os
import re
import subprocess
import sys
from pathlib import Path

# R6: production bundles must bake an absolute API root. Vite currently inlines
# API_ROOT as const Cn="/api/v1" when VITE_API_ROOT is missing; older guards
# looked for dn="/api/v1" or ="/api/v1") and would miss that form.
_RELATIVE_API_ROOT = re.compile(r"""=\s*['"]/api/v1['"]""")

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_API_ROOT = (
    "https://creative-wisdom-production-001d367f.up.railway.app/api/v1"
)

env: dict[str, str] = {}
for line in (ROOT / ".env").read_text(encoding="utf-8").splitlines():
    if "=" in line and not line.strip().startswith("#"):
        key, value = line.split("=", 1)
        env[key.strip()] = value.strip().strip('"').strip("'")

token = env.get("CLOUDFLARE_API_TOKEN")
if not token:
    raise SystemExit("CLOUDFLARE_API_TOKEN missing from .env")

api_root = env.get("VITE_API_ROOT") or os.environ.get("VITE_API_ROOT") or DEFAULT_API_ROOT
if "/api/v1" not in api_root:
    raise SystemExit("VITE_API_ROOT must include /api/v1")
if "pages.dev" in api_root or api_root.startswith("/"):
    raise SystemExit("VITE_API_ROOT must be the Railway API origin, not Pages or a relative path")

build_env = os.environ.copy()
build_env["VITE_API_ROOT"] = api_root
print("building frontend with VITE_API_ROOT host=", api_root.split("//", 1)[-1].split("/", 1)[0])
build = subprocess.run(
    "npm run build",
    cwd=str(ROOT / "frontend"),
    check=False,
    shell=True,
    env=build_env,
)
if build.returncode != 0:
    sys.exit(build.returncode)

# Sanity (R6): refuse upload unless the production bundle baked the Railway root.
dist_assets = ROOT / "frontend" / "dist" / "assets"
index_js = next(dist_assets.glob("index-*.js"), None)
if index_js is None:
    raise SystemExit("frontend dist index bundle missing")
bundle = index_js.read_text(encoding="utf-8", errors="ignore")
api_host = api_root.split("//", 1)[-1].split("/", 1)[0]
if api_host not in bundle:
    raise SystemExit(
        "Build bundle is missing the Railway API host — refusing deploy. "
        "Set VITE_API_ROOT to the Railway API before build."
    )
if api_root not in bundle:
    raise SystemExit(
        "Build bundle is missing the full VITE_API_ROOT URL — refusing deploy. "
        "Set VITE_API_ROOT to the Railway API before build."
    )
if _RELATIVE_API_ROOT.search(bundle):
    raise SystemExit(
        "Build still sets the API root to relative /api/v1 — refusing deploy. "
        "Set VITE_API_ROOT to the Railway API before build."
    )

os.environ["CLOUDFLARE_API_TOKEN"] = token
if env.get("CLOUDFLARE_ACCOUNT_ID"):
    os.environ["CLOUDFLARE_ACCOUNT_ID"] = env["CLOUDFLARE_ACCOUNT_ID"]

cmd = [
    "npx",
    "wrangler",
    "pages",
    "deploy",
    str(ROOT / "frontend" / "dist"),
    "--project-name",
    "gft-connect",
    "--branch",
    "main",
    "--commit-dirty=true",
]
print("deploying frontend/dist project=gft-connect branch=main")
proc = subprocess.run(
    " ".join(f'"{c}"' if " " in c else c for c in cmd),
    cwd=str(ROOT / "frontend"),
    check=False,
    shell=True,
)
sys.exit(proc.returncode)
