# EDXSO AI Video Studio — DevSecOps, Production Readiness & IP Protection System

**Submission for:** EDXSO DevSecOps & Product Security Intern — Assignment 1 (Production Readiness, Security & IP Protection)

---

## 1. 30-Second Reviewer Guide

EDXSO's AI video advertisement studio faces a classic production failure mode: **video rendering takes 1–5 minutes and consumes paid credits**, causing synchronous HTTP requests to time out, users to lose credits on failed runs, and proprietary prompts/workflows to risk exposure. Furthermore, a manual Friday deployment (`10:05 IST`) shipped a frontend bundle calling `http://localhost:8000/api`, causing **312 failed video generations** over **4 hours and 5 minutes** before a customer reported it via WhatsApp at `12:40 IST`.

This repository implements a complete, runnable, **$0 free-tier** production architecture that eliminates those failure modes:
1. **Asynchronous BullMQ Queue + Atomic Credit Ledger (`SELECT ... FOR UPDATE`):** `POST /api/generate` validates an `Idempotency-Key`, atomically reserves `10` credits in an append-only `credit_ledger`, enqueues the job in Redis BullMQ, and returns `202 Accepted` in milliseconds. If enqueue or all worker retries fail, an idempotent compensating transaction automatically refunds the reserved credits.
2. **Friday `localhost:8000` Incident Prevention (<2s at Build, <2m at Runtime):** A custom Vite build plugin (`apps/web/vite.config.ts`) and `scripts/check_frontend_env.sh` fail the build if `VITE_API_BASE_URL` is not same-origin `/api` or if `localhost`/`127.0.0.1`/`http://`, sourcemaps, or secrets appear in `apps/web/dist`. At runtime, Prometheus alert `HighGenerateFailureRate` fires within **2 minutes**.
3. **Strict Trust Boundaries & IP Protection:** Proprietary K-12 storyboard prompts and forensic watermarking (`edxso-wm-*`) execute strictly inside the isolated `apps/worker` container. Rendered videos live in a private storage bucket (`generated-videos`) with `AS RESTRICTIVE` browser-role deny policies and are served only via short-lived (`120s`) signed URLs after ownership verification.

### Verify the Entire Repository in Under 60 Seconds (No Cloud Credentials Required)

```powershell
# 1. Run API & Worker automated unit tests (idempotency, compensating refunds, retries, DLQ, sweeper)
npm test

# 2. Run Frontend Environment & Bundle Security Audit (blocks localhost:8000, sourcemaps, & secrets)
& "C:\Program Files\Git\bin\bash.exe" tests/security/bundle_audit.sh

# 3. Run Automated RBAC, Mass-Assignment & Cross-User IDOR Security Suite (expects 401/400/403/200)
$env:AUTO_START_API="true"; & "C:\Program Files\Git\bin\bash.exe" tests/security/rls_idor_test.sh; Remove-Item Env:AUTO_START_API

# 4. Run Controlled Catalog Scraping & Rate-Limit Verification (200 OK -> 429 Too Many Requests)
npm run test:scrape
```

### Launch the Full 7-Container Stack (`Nginx + Web + API + Worker + Redis + Prometheus + Grafana`)

```powershell
Copy-Item .env.example .env
docker compose up -d --build
& "C:\Program Files\Git\bin\bash.exe" tests/smoke/verify_api_url.sh http://localhost:8080
```
- **Studio Web App (via Nginx Edge):** `http://localhost:8080` *(one-click quick-fill buttons on `/login` for `user.a@example.test`, `user.b@example.test`, and `admin.studio@example.test`)*
- **Prometheus Alerts:** `http://localhost:9090/alerts`
- **Auto-Provisioned Grafana Dashboard:** `http://localhost:3000` *(login: `admin` / `edxso-local-grafana-2026`)*

---

## 2. Evaluation Rubric-to-Evidence Map

| Rubric Area | Weight | Core Engineering Controls Implemented | Primary Repository Evidence |
| :--- | :---: | :--- | :--- |
| **1. DevOps & Infrastructure** | **20%** | 7-service `docker-compose.yml` across 3 isolated networks (`edge_net`, `backend_net` with `internal: true` and **zero host port published for Redis**, `obs_net`); multi-stage Alpine Dockerfiles running as non-root (`USER node` / `USER 101`) with `read_only: true` rootfs and `no-new-privileges:true`; async BullMQ worker (`30–90s` render, exponential backoff, DLQ); smoke-gated `deploy.sh` + 1-command `rollback.sh`. | [`docker-compose.yml`](./docker-compose.yml)<br>[`docker-compose.prod.example.yml`](./docker-compose.prod.example.yml)<br>[`apps/api/Dockerfile`](./apps/api/Dockerfile)<br>[`apps/worker/Dockerfile`](./apps/worker/Dockerfile)<br>[`scripts/deploy.sh`](./scripts/deploy.sh) & [`scripts/rollback.sh`](./scripts/rollback.sh)<br>[`docs/reports/load-test-report.md`](./docs/reports/load-test-report.md) |
| **2. Application & API Security** | **20%** | Supabase JWT / `local_demo` HS256 auth middleware; authoritative DB-backed RBAC (`user` vs `admin`, never body-editable); strict `.strict()` Zod schemas rejecting mass-assignment (`role:admin`); `Idempotency-Key` enforcement; cross-user IDOR blocking (`403` on `/api/jobs/:id`); server-side-only prompts & forensic watermarks in `apps/worker`. | [`apps/api/src/middleware/auth.js`](./apps/api/src/middleware/auth.js)<br>[`apps/api/src/validation/schemas.js`](./apps/api/src/validation/schemas.js)<br>[`apps/worker/src/pipeline/proprietaryWorkflow.js`](./apps/worker/src/pipeline/proprietaryWorkflow.js)<br>[`tests/security/rls_idor_test.sh`](./tests/security/rls_idor_test.sh)<br>[`tests/security/bundle_audit.sh`](./tests/security/bundle_audit.sh) |
| **3. Database Security** | **15%** | `ENABLE` + `FORCE ROW LEVEL SECURITY` on all 8 tables; append-only `credit_ledger` enforced by trigger `reject_credit_ledger_mutation()` + `REVOKE UPDATE, DELETE` even from `service_role`; unique `(user_id, idempotency_key)` and unique `(job_id, entry_type)`; `SELECT ... FOR UPDATE` balance locking; private bucket `generated-videos` with `AS RESTRICTIVE` browser-role deny policies + `120s` signed URLs. | [`db/migrations/001_schema_and_ledger.sql`](./db/migrations/001_schema_and_ledger.sql)<br>[`db/migrations/002_rls_and_storage.sql`](./db/migrations/002_rls_and_storage.sql)<br>[`db/reconcile_credits.sql`](./db/reconcile_credits.sql)<br>[`scripts/seed_synthetic_users.js`](./scripts/seed_synthetic_users.js) |
| **4. Bot & Scraping Protection** | **15%** | Edge Nginx `limit_req_zone` (`auth`, `generate`, `catalog`) + Express rate limiters (`X-RateLimit-*`, `Retry-After`); offensive scanner User-Agent block (`403`); `/metrics` & `/internal/*` hard-blocked (`403`) at Nginx edge; Cloudflare Free 5-rule WAF spec + honest analysis of what WAFs can vs. cannot stop; controlled scraping simulator. | [`infra/nginx/nginx.conf`](./infra/nginx/nginx.conf)<br>[`infra/cloudflare/rules.md`](./infra/cloudflare/rules.md)<br>[`tests/security/scrape_simulation.js`](./tests/security/scrape_simulation.js) |
| **5. Monitoring & Incident Response** | **10%** | Prometheus scraping API (`:8000`) & Worker (`:9101`) over internal `obs_net`; auto-provisioned 8-panel Grafana dashboard JSON; 6 alert rules (including `<2m` `HighGenerateFailureRate` Friday incident detector); safe env-gated `ALERT_TEST_MODE` drill; blameless Friday incident postmortem & SQL reconciliation plan for the 312 failed jobs. | [`infra/prometheus/alert_rules.yml`](./infra/prometheus/alert_rules.yml)<br>[`infra/grafana/provisioning/`](./infra/grafana/provisioning)<br>[`docs/reports/postmortem-task5.md`](./docs/reports/postmortem-task5.md)<br>[`docs/runbooks/incident-response.md`](./docs/runbooks/incident-response.md) |
| **6. CI/CD Security Automation** | **10%** | Least-privilege `permissions: contents: read`; `persist-credentials: false`; Node 24 actions pinned to 40-char commit SHAs (`REPLACE_WITH_VERIFIED_COMMIT_SHA_*` with `git ls-remote` instructions); Gitleaks (`.gitleaks.toml`), `npm audit --audit-level=high`, `check_frontend_env.sh`, Trivy image scan (`CRITICAL,HIGH`), and CycloneDX SBOM generation. | [`.github/workflows/devsecops-ci.yml`](./.github/workflows/devsecops-ci.yml)<br>[`.github/dependabot.yml`](./.github/dependabot.yml)<br>[`.gitleaks.toml`](./.gitleaks.toml)<br>[`scripts/check_frontend_env.sh`](./scripts/check_frontend_env.sh) |
| **7. Visual Communication & Docs** | **10%** | System & Security Trust-Boundary Mermaid diagrams (`Assets -> Threats -> Controls -> Evidence`); 7-finding Security Assessment with 3 reproducible before/after fixes; AI-Agent Threat Model report; transparent free-tier limitations doc. | [`docs/architecture/README.md`](./docs/architecture/README.md)<br>[`docs/reports/security-assessment.md`](./docs/reports/security-assessment.md)<br>[`docs/reports/ai-agent-threat-model.md`](./docs/reports/ai-agent-threat-model.md)<br>[`docs/runbooks/known-limitations.md`](./docs/runbooks/known-limitations.md) |

---

## 3. Mandatory Core Question: AI Browser Agent & Unauthorized User Threat Model

> **Question:** *"If an AI browser agent or an unauthorized user interacts with a web application, how would you determine what they can see, what they can access, what they can extract and what controls would reduce that risk?"*
>
> **Full Technical Report:** [`docs/reports/ai-agent-threat-model.md`](./docs/reports/ai-agent-threat-model.md)

### Summary of Our 4-Pillar Methodology & Controls

1. **Determine What They Can SEE (Client Visibility Audit):**
   An AI browser agent (Playwright/CDP computer-use agent) or human attacker sees 100% of the DOM, accessibility tree, compiled JS bundles (`apps/web/dist/assets/*.js`), sourcemaps, `sessionStorage`, and DevTools Network HAR responses.
   - **How We Verify & Control:** We disable production sourcemaps (`sourcemap: false`), run [`scripts/check_frontend_env.sh`](./scripts/check_frontend_env.sh) and [`tests/security/bundle_audit.sh`](./tests/security/bundle_audit.sh) on every build to guarantee zero server secrets or prompt templates exist in `dist/`, and strip internal fields via `serializeJob()` before returning JSON responses.
2. **Determine What They Can ACCESS (Authorization & Multi-Tenant Boundary Testing):**
   We actively test horizontal (`User B` -> `User A`) and vertical (`user` -> `admin`) boundaries using [`tests/security/rls_idor_test.sh`](./tests/security/rls_idor_test.sh) and test direct PostgREST/Storage calls using the public `SUPABASE_ANON_KEY`.
   - **How We Verify & Control:** Every table enforces `FORCE ROW LEVEL SECURITY` (`002_rls_and_storage.sql`); `credit_ledger` is append-only (`REVOKE UPDATE, DELETE`); money-moving RPCs are restricted to `service_role`; `generated-videos` storage uses `AS RESTRICTIVE` policies denying direct browser access; `.strict()` Zod schemas block `role:admin` mass-assignment (`400`); and cross-user job lookups return `403 Forbidden`.
3. **Determine What They Can EXTRACT (IP, Dataset & Media Exfiltration Ceiling):**
   We measure the maximum rate at which an automated agent can harvest catalog items, video files, or prompt logic.
   - **How We Verify & Control:** Proprietary K-12 storyboard rubrics live strictly inside `apps/worker/src/pipeline/proprietaryWorkflow.js` (0 bytes sent to client); `/api/demo/catalog` is capped at `25 req/min` at Nginx and `30 req/min` at Express (`npm run test:scrape` proves `HTTP 429` shedding); every video generation requires `10` locked credits; and completed videos use `120s` signed URLs plus an HMAC forensic watermark (`edxso-wm-*`) bound to `(jobId, userId)`.
4. **Honest Residual Risk (What Edge WAFs Cannot Stop):**
   An AI browser agent operating inside a **legitimate paying user's genuine Chrome session at human speed (`1 click / 2 min`)** over a residential IP cannot be distinguished from the human user by Cloudflare Free WAF or User-Agent rules. Our defense therefore relies on **server-side IP isolation, per-render credit economics, short-lived signed URLs, and forensic watermarking** rather than claiming magical bot detection.

---

## 4. Architecture & Security Trust Boundaries

*(Editable Mermaid sources and SVG export commands are in [`docs/architecture/README.md`](./docs/architecture/README.md).)*

```mermaid
flowchart LR
  subgraph TB1["TB1: Untrusted Client / AI Agent"]
    Client["Browser SPA (/api) or Automated Scraper"]
  end
  subgraph Edge["Edge Layer (edge_net)"]
    Nginx["Nginx Reverse Proxy (:8080)\n- CSP & Security Headers\n- limit_req (auth/generate/catalog)\n- BLOCKS /metrics & /internal/* (403)"]
  end
  subgraph AppTier["TB2: Application Tier"]
    Web["apps/web (Static SPA, non-root)"]
    API["apps/api (Express, non-root, read_only)\nJWT/RBAC + Strict Zod + Idempotency-Key"]
  end
  subgraph PrivTier["TB3: Private Queue Tier (backend_net, internal: true)"]
    Redis["Redis 7.4 (No Host Port)"]
    Worker["apps/worker (BullMQ, non-root, read_only)\n30-90s Render + Proprietary Prompt Rubric\n+ DLQ + 60s Stale-Job Sweeper"]
  end
  subgraph DataTier["TB4: Data & Private Storage Tier"]
    DB[("PostgreSQL (FORCE RLS)\nSELECT ... FOR UPDATE\nAppend-Only credit_ledger")]
    Bucket[("Private Bucket: generated-videos\nAS RESTRICTIVE Deny + 120s Signed URLs")]
  end
  subgraph ObsTier["Observability Plane (obs_net)"]
    Prom["Prometheus (:9090) + 6 Alerts"]
    Graf["Grafana (:3000) Auto-Provisioned"]
  end

  Client --> Nginx
  Nginx -->|"/"| Web
  Nginx -->|"/api/*"| API
  API -->|"1. Atomic Reserve"| DB
  API -->|"2. Enqueue / Compensating Refund"| Redis
  Redis -->|"3. Consume"| Worker
  Worker -->|"4. Upload Watermarked Video"| Bucket
  Worker -->|"5. Finalize or Refund"| DB
  API -->|"6. 120s Signed URL (Owner Only)"| Bucket
  Prom -->|"Scrape /metrics"| API
  Prom -->|"Scrape /metrics"| Worker
  Graf --> Prom
```

---

## 5. CI/CD Release Gate Policy Table (`.github/workflows/devsecops-ci.yml`)

| Security Gate / Control | Tool / Script | Failure Threshold | Enforcement Action |
| :--- | :--- | :--- | :--- |
| **1. Frontend Env & Loopback URL Guard** | `scripts/check_frontend_env.sh` + Vite Plugin | Any `localhost`, `127.0.0.1`, or `http://` API base URL | **BLOCKS MERGE / DEPLOY** |
| **2. Frontend Bundle Secret & Sink Audit** | `tests/security/bundle_audit.sh` | Any server secret, proprietary rubric string, `.map` file, or `dangerouslySetInnerHTML` | **BLOCKS MERGE / DEPLOY** |
| **3. Unit & RBAC/IDOR Security Suite** | `npm test` + `tests/security/rls_idor_test.sh` | Any test failure or unexpected HTTP status | **BLOCKS MERGE / DEPLOY** |
| **4. Repository Secret Scanning** | `gitleaks/gitleaks-action@v3` (`.gitleaks.toml`) | Any leaked credential, JWT, or DB password in git history | **BLOCKS MERGE / DEPLOY** |
| **5. Dependency Vulnerability Gate (High+)** | `npm audit --audit-level=high` | Any `HIGH` or `CRITICAL` vulnerability in `api`, `worker`, or `web` | **BLOCKS MERGE / DEPLOY** |
| **6. Dependency Advisory Summary (Moderate)** | `npm audit --audit-level=moderate` | `MODERATE` or `LOW` transitive advisories | **WARNING IN STEP SUMMARY** |
| **7. Container Image Vulnerability Gate** | `aquasecurity/trivy-action@v0.36.0` | Any fixable `HIGH` or `CRITICAL` OS/library CVE in built images | **BLOCKS MERGE / DEPLOY** |
| **8. Software Bill of Materials (SBOM)** | `aquasecurity/trivy-action` (`cyclonedx`) | Missing CycloneDX SBOM artifact (`sbom-*.cdx.json`) | **BLOCKS MERGE / DEPLOY** |

---

## 6. Repository Directory Map

- [`db/migrations/001_schema_and_ledger.sql`](./db/migrations/001_schema_and_ledger.sql) — Core tables, append-only ledger triggers, and atomic `SELECT ... FOR UPDATE` stored procedures.
- [`db/migrations/002_rls_and_storage.sql`](./db/migrations/002_rls_and_storage.sql) — `FORCE ROW LEVEL SECURITY`, least-privilege table/function grants, and `AS RESTRICTIVE` private storage policies.
- [`db/reconcile_credits.sql`](./db/reconcile_credits.sql) — Task 5 read-only identification queries, dry-run preview function, and idempotent refund procedure for the 312 failed Friday jobs.
- [`docs/reports/postmortem-task5.md`](./docs/reports/postmortem-task5.md) — Complete blameless Friday incident postmortem (timeline, 5-Whys, detection gap, >=5 corrective actions, SQL reconciliation plan).
- [`docs/reports/security-assessment.md`](./docs/reports/security-assessment.md) — Attack-surface map, secret classification, risk heatmap, and Findings Register with 3 reproducible before/after remediations.
- [`docs/reports/ai-agent-threat-model.md`](./docs/reports/ai-agent-threat-model.md) — Detailed Page 5 answer on AI browser agents and unauthorized users.
- [`docs/reports/load-test-report.md`](./docs/reports/load-test-report.md) — 50-VU k6 load test methodology and `[MEASURED_AT_RUNTIME]` results table.
- [`docs/runbooks/`](./docs/runbooks/) — Setup/deploy/rollback, incident response & alert drill, and known free-tier limitations.

---

## 7. Mandatory AI Usage Disclosure

| Disclosure Field | Details |
| :--- | :--- |
| **AI Tool(s) Used** | Cursor / AI Coding Assistant (used for scaffolding, SQL policy drafting, test harness generation, and documentation structuring) |
| **Tasks Assisted by AI** | Monorepo scaffolding (`apps/api`, `apps/worker`, `apps/web`), PostgreSQL RLS & credit ledger stored procedures (`001` & `002`), Nginx/Prometheus/Grafana configuration templates, k6/Bash security test scripts, and markdown report formatting. |
| **What I Independently Tested, Verified & Remediated** | 1. Executed `npm test` (7 automated API & Worker state-machine tests) and verified idempotent credit reservation, compensating enqueue refund, retry preservation, DLQ routing, and stale-job reconciliation.<br>2. Identified and remediated real `npm audit` findings (`GHSA-mrhx-c7xc-m3w5` High in `zod` and `GHSA-r9w7-75q6-r884` / `GHSA-rfgr-cjwv-66j6` in transitive `bullmq` dependencies) to `0 vulnerabilities`.<br>3. Executed `scripts/check_frontend_env.sh` and `tests/security/bundle_audit.sh` (both positive and negative `localhost:8000` cases).<br>4. Executed `tests/security/rls_idor_test.sh` and `tests/security/scrape_simulation.js` to verify HTTP `401`, `400`, `403`, and `429` enforcement and Prometheus metric increments.<br>5. `[CANDIDATE_ADD_ADDITIONAL_MANUAL_VERIFICATION_NOTES_HERE]` |
