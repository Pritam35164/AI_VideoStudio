# Operational Runbook: Setup, Controlled Deployment & Emergency Rollback

This runbook covers local setup (both zero-credential `local_demo` mode and live Supabase Free Tier mode), pre-release verification gates, controlled deployment via [`scripts/deploy.sh`](../../scripts/deploy.sh), and 1-command emergency rollback via [`scripts/rollback.sh`](../../scripts/rollback.sh).

---

## 1. Prerequisites

- **Node.js:** `>= 20.x` (verified on `Node v24.14.0`)
- **Docker & Docker Compose:** Docker Desktop or Docker Engine with Compose v2 (`docker compose version`)
- **Git & Bash:** Git for Windows (`Git Bash`) or Linux/macOS POSIX shell
- *(Optional for live cloud DB verification)* A free-tier **Supabase** project (zero payment method required)

---

## 2. Mode A — Instant Local Stack Setup (Zero External Credentials Required)

Out of the box, the stack runs in `AUTH_MODE=local_demo` using Redis (`edxso:demo_state:v1`) as the shared atomic transactional store between `apps/api` and `apps/worker`. Pre-seeded synthetic users (`user.a@example.test`, `user.b@example.test`, `admin.studio@example.test`) and 12 catalog items are available immediately.

```powershell
# 1. Copy example environment file
Copy-Item .env.example .env

# 2. Install dependencies & run automated unit + security + bundle checks
npm run install:all
npm test
& "C:\Program Files\Git\bin\bash.exe" tests/security/bundle_audit.sh

# 3. Start the 7-service Docker Compose stack
docker compose up -d --build

# 4. Verify edge health, readiness, and /metrics 403 protection
& "C:\Program Files\Git\bin\bash.exe" tests/smoke/verify_api_url.sh http://localhost:8080
```

### Local Service Endpoints
| Service | URL | Access / Credentials |
| :--- | :--- | :--- |
| **EDXSO Studio Web App (via Nginx Edge)** | `http://localhost:8080` | Quick-fill buttons on `/login` for `user.a@example.test`, `user.b@example.test`, and `admin.studio@example.test` |
| **Edge Health & Readiness** | `http://localhost:8080/healthz` & `/readyz` | Public JSON health probes |
| **Edge `/metrics` (Blocked Verification)** | `http://localhost:8080/metrics` | Returns `HTTP 403 Forbidden` (proves internal-only metrics isolation) |
| **Prometheus UI & Alerts** | `http://localhost:9090/alerts` | Bound to `127.0.0.1:9090` |
| **Grafana Dashboards & Alerting** | `http://localhost:3000` | Bound to `127.0.0.1:3000` (`admin` / `edxso-local-grafana-2026`) |

---

## 3. Mode B — Connecting a Live Supabase Free-Tier Project

1. Create a new project on [Supabase Free Tier](https://supabase.com/) (no credit card required).
2. Open the **Supabase SQL Editor** and execute:
   - [`db/migrations/001_schema_and_ledger.sql`](../../db/migrations/001_schema_and_ledger.sql)
   - [`db/migrations/002_rls_and_storage.sql`](../../db/migrations/002_rls_and_storage.sql)
3. Update your local `.env` (never committed to git) with:
   - `AUTH_MODE=supabase`
   - `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (server-side only)
   - `DATABASE_URL` (PostgreSQL connection string)
   - Synthetic passwords for `SEED_USER_A_PASSWORD`, `SEED_USER_B_PASSWORD`, and `SEED_ADMIN_PASSWORD`
4. Seed the three synthetic accounts (`*.example.test`):
   ```powershell
   npm run seed:users
   ```
5. Rebuild and restart the stack:
   ```powershell
   docker compose up -d --build
   ```

---

## 4. Controlled Deployment Procedure (`scripts/deploy.sh`)

Never deploy by running manual `vite build` commands without validation (the root cause of the Friday `10:05 IST` outage). Always run:

```powershell
& "C:\Program Files\Git\bin\bash.exe" scripts/deploy.sh
```

What `scripts/deploy.sh` executes automatically:
1. Saves the currently active release metadata (`.deploy-state/active_release.env` -> `.deploy-state/previous_release.env`).
2. Runs the API and Worker unit test suites (`npm test`).
3. Compiles `apps/web` and executes [`scripts/check_frontend_env.sh`](../../scripts/check_frontend_env.sh) — **aborting immediately** if `localhost`, `127.0.0.1`, `http://`, sourcemaps, or server secrets appear in `apps/web/dist`.
4. Retags existing `web`, `api`, and `worker` Docker images as `:rollback`.
5. Runs `docker compose up -d --build`.
6. Polls `/readyz` and runs [`tests/smoke/verify_api_url.sh`](../../tests/smoke/verify_api_url.sh). If either check fails, `deploy.sh` **automatically invokes `scripts/rollback.sh`**.

---

## 5. Emergency One-Command Rollback (`scripts/rollback.sh`)

If an incident alert (`HighGenerateFailureRate`) fires after a release:

```powershell
& "C:\Program Files\Git\bin\bash.exe" scripts/rollback.sh
```

What `scripts/rollback.sh` executes:
1. Restores `:rollback` Docker image tags (`edxso-ai-studio-devsecops-{web,api,worker}:rollback` -> `:latest`).
2. Restarts `web`, `api`, `worker`, and `nginx` with `--no-build`.
3. Verifies `/readyz` returns `200 READY`.
4. Prints the post-rollback reminder to trigger credit reconciliation (`POST /api/admin/reconcile` or `db/reconcile_credits.sql`) so any jobs stranded during the bad release are refunded.
