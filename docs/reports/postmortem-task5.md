# Blameless Postmortem: Friday Production Video Generation Outage & Unrefunded Credit Deductions (Task 5)

| Metadata | Details |
| :--- | :--- |
| **Incident ID** | `INC-EDXSO-FRI-1005` |
| **Date of Incident** | Friday (Assignment Incident Scenario) |
| **Incident Window (IST)** | `10:05 IST` – `14:10 IST` (**Total Duration: 4 hours 05 minutes / 245 minutes**) |
| **Time to Customer Report (MTTD)** | **2 hours 35 minutes** (`10:05 IST` deploy -> `12:40 IST` WhatsApp complaint) |
| **Time to Root-Cause Diagnosis** | **50 minutes** (`12:40 IST` report -> `13:30 IST` loopback URL discovery) |
| **Time to Recovery (MTTR)** | **40 minutes** from diagnosis (`13:30 IST` -> `14:10 IST` manual rollback) |
| **Severity** | **SEV-1** (100% failure of core paid workflow + financial credit loss) |
| **Customer & Financial Impact** | **312 video generations failed** (`3,120` credits at `10 CR/job` deducted and left unrefunded at recovery time) |
| **Status** | Service Restored; Automated Prevention Controls Implemented; Credit Reconciliation Ready (`db/reconcile_credits.sql`) |

---

## 1. Executive Summary

At **10:05 IST on Friday**, a new frontend version of the EDXSO AI Video Studio was deployed manually to production. Because the build environment lacked an automated configuration guard, the production JavaScript bundle was compiled with a development API base URL (`http://localhost:8000/api`) instead of a same-origin relative path (`/api`).

Starting at **10:20 IST**, user sign-ups continued to function, but **100% of "Generate Video" clicks failed**. Crucially, due to a flaw in the legacy credit workflow—where credits were deducted prior to or outside an atomic job-completion lifecycle without an automated refund or abandoned-job sweeper—users were still charged credits for every failed attempt.

Because the system lacked synthetic post-deploy smoke checks and failure-rate alerting on `/api/generate`, the engineering team remained unaware of the outage for **2 hours and 35 minutes**, until a customer reported the failure via WhatsApp at **12:40 IST**. At **13:30 IST**, an engineer inspecting the production bundle discovered the `http://localhost:8000/api` reference. The previous frontend build was restored manually at **14:10 IST**. Across the 4-hour-and-5-minute outage window, **312 video generation attempts failed** with their credits unrefunded.

This postmortem is **blameless**: it focuses on the systemic architectural, deployment, database-transactional, and observability gaps that allowed a single developer workstation variable to cause a 4-hour silent outage and financial trust impact.

---

## 2. User, Product & Business Impact

1. **Complete Core Feature Outage (4h 05m):** Every educator or customer clicking **Generate Video** between `10:05 IST` and `14:10 IST` experienced an immediate failure (`312` total failed runs).
2. **Direct Financial & Trust Impact (`312` Unrefunded Jobs):** Users lost paid credits on failed runs without receiving a video or an automatic refund. In a credit-metered SaaS studio, unrefunded deductions on platform errors erode customer trust faster than downtime alone.
3. **Support & Engineering Escalation Load:** Detection relied on an external customer WhatsApp message (`12:40 IST`), followed by 90 minutes of manual investigation and manual rollback under pressure.

---

## 3. Root Cause & Contributing Factors (5-Whys Analysis)

### Primary Technical Root Causes
1. **Hardcoded / Unvalidated Loopback API Base URL in Production Bundle:**
   The frontend was built manually on an environment where the API target resolved to `http://localhost:8000/api`. When served to end-user browsers, every `fetch()` call targeted the **user's own device loopback interface (`localhost:8000`)** rather than EDXSO's production API.
2. **Non-Transactional Credit Deduction Without Compensating Refund:**
   Credits were deducted before verifying that the generation job had been durably enqueued and completed, and no state machine (`reserve -> finalize | refund`) or stale-job reconciliation sweeper existed to return credits when a job failed or stalled.

### Systemic Contributing Factors
- **CF-1 — Manual Deployment Process:** Releases were built and pushed manually without an immutable CI/CD build pipeline or `scripts/deploy.sh` wrapper.
- **CF-2 — No Build-Time or Bundle-Level Environment Gate:** Nothing prevented `vite build` from succeeding when `VITE_API_BASE_URL` contained `localhost`, `127.0.0.1`, or insecure `http://`.
- **CF-3 — No Post-Deploy Automated Smoke Test:** No script verified `/healthz`, `/readyz`, and the compiled bundle immediately after deployment.
- **CF-4 — Blind Observability & Alerting Gap:** There was no alert on:
  - Sudden drop in successful `/api/generate` completions relative to active sessions / credit reservations,
  - High ratio of stuck/reserved jobs (`HighStaleReservedJobsOrLedgerDrift`), or
  - Synthetic readiness probe failure (`HighGenerateFailureRate`).

---

## 4. Detection Gap Analysis (Why It Took 2h 35m to Notice)

| Detection Layer | State During Friday Incident | Why It Missed or Delayed Detection | New Architecture Control (`Phase 1–5`) |
| :--- | :--- | :--- | :--- |
| **Pre-Deploy Build Gate** | None | Manual build accepted `http://localhost:8000/api` silently | `apps/web/vite.config.ts` (`edxso-build-env-security-guard`) + `scripts/check_frontend_env.sh` abort the build in **< 2 seconds** |
| **Post-Deploy Smoke Check** | None | Deployer did not run an automated browser/API check after pushing | `scripts/deploy.sh` runs `tests/smoke/verify_api_url.sh` and triggers `scripts/rollback.sh` automatically on failure |
| **Prometheus Alerting** | None | No metric tracked `/api/generate` failure ratio, stuck credit reservations, or synthetic probe health | `HighGenerateFailureRate` (`for: 2m`) + `HighStaleReservedJobsOrLedgerDrift` (`for: 2m`) in `infra/prometheus/alert_rules.yml` detect the failure in **< 3 minutes** |
| **Customer Feedback** | WhatsApp message at `12:40 IST` | First external signal arrived **155 minutes** after the bad deploy | Automated alerts now page on-call well under the **5-minute** target SLO |

---

## 5. Exact Incident Timeline (Friday, IST)

| Time (IST) | Time (UTC) | Phase | Event Description |
| :--- | :--- | :--- | :--- |
| **10:05 IST** | `04:35 UTC` | **Trigger** | Manual production deployment of the new frontend version completes. Compiled JS bundle contains `http://localhost:8000/api`. |
| **10:20 IST** | `04:50 UTC` | **Impact Onset** | User sign-ups continue normally, but every **Generate Video** click fails while credits continue to be deducted. |
| **10:20 – 12:39 IST** | `04:50 – 07:09 UTC` | **Silent Failure Window** | **2 hours 20 minutes** of silent failures accumulate because no synthetic probe or `/api/generate` alert exists. |
| **12:40 IST** | `07:10 UTC` | **Detection** | First customer complaint arrives via WhatsApp reporting failed video generations and lost credits (**MTTD: 2h 35m** from deploy). |
| **12:45 IST** | `07:15 UTC` | **Triage** | Engineering begins investigating backend logs and database records. |
| **13:30 IST** | `08:00 UTC` | **Diagnosis** | Developer inspects the live frontend network calls and discovers the production bundle is calling `http://localhost:8000/api` (**50m diagnosis time**). |
| **14:10 IST** | `08:40 UTC` | **Mitigation / Recovery** | Previous known-good frontend version is restored manually (**40m rollback time**). Service recovers, leaving **312 failed generations** with unrefunded credits. |
| **Post-14:10 IST** | `Post-08:40 UTC` | **Reconciliation** | Financial credit reconciliation (`db/reconcile_credits.sql`) and blameless postmortem initiated. |

---

## 6. Operational & SQL Plan to Identify Affected Users and Safely Refund the 312 Failed Jobs

All SQL statements are implemented in [`db/reconcile_credits.sql`](../../db/reconcile_credits.sql) and rely on the idempotent `public.refund_job_credits()` stored procedure defined in [`db/migrations/001_schema_and_ledger.sql`](../../db/migrations/001_schema_and_ledger.sql).

### Step 1 — Read-Only Identification & Per-User Impact Rollup (Zero Mutation)
Run **Section A** of `db/reconcile_credits.sql` to produce an auditable CSV/JSON snapshot of every job created during the Friday incident window (`10:20–14:10 IST` / `04:50–08:40 UTC`) that has a `'reserve'` ledger entry but no `'finalize'` or `'refund'` entry:

```sql
-- Dry-run summary (returns candidate_jobs, affected_users, credits_to_refund,
-- already_refunded_jobs, and completed_jobs_in_window without mutating data)
SELECT * FROM public.preview_incident_credit_reconciliation(
  timestamptz '2026-01-09 04:50:00+00', -- 10:20 IST
  timestamptz '2026-01-09 08:40:00+00'  -- 14:10 IST
);
```

### Step 2 — Idempotent Transactional Refund Execution
Once the operator verifies the candidate count (`312` failed jobs in the incident scenario), execute `public.apply_incident_credit_reconciliation()` (**Section C** of `db/reconcile_credits.sql`):

```sql
SELECT public.apply_incident_credit_reconciliation(
  'REPLACE_WITH_ADMIN_PROFILE_UUID'::uuid,
  timestamptz '2026-01-09 04:50:00+00',
  timestamptz '2026-01-09 08:40:00+00',
  'incident-friday-credit-reconcile'
);
```

### Why This Refund Procedure Cannot Double-Credit Any User
1. **Row-Level Locking (`FOR UPDATE SKIP LOCKED`):** Both `video_jobs` and `credit_accounts` are locked inside a PostgreSQL transaction per job.
2. **Database-Enforced Uniqueness (`credit_ledger_job_entry_unique`):** A partial unique index on `credit_ledger (job_id, entry_type) WHERE job_id IS NOT NULL` makes it physically impossible for PostgreSQL to insert two `'refund'` rows for the same `job_id`, even if two operators run the script concurrently.
3. **Completed-Job Protection:** Any job with `status = 'completed'` or an existing `'finalize'` ledger entry is explicitly excluded.
4. **Immutable Audit Trail:** `apply_incident_credit_reconciliation()` records an entry in `public.audit_logs` capturing `actor_user_id`, `refunded_count`, `credits_refunded`, and `request_id`.

---

## 7. Prioritized Corrective Action Register (>= 5 Concrete Actions)

| Priority | Action ID | Corrective Action | Owner Role | Target Deadline | Repository Implementation / Verification Artifact |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **P0 (Immediate)** | **CA-01** | **Enforce Build-Time & CI Loopback URL Gate:** Block any frontend build where `VITE_API_BASE_URL` is not same-origin `/api` or where compiled `dist/` assets contain `localhost`, `127.0.0.1`, or `http://`. | Staff Frontend & DevSecOps Engineer | Day 1 (Completed) | `apps/web/vite.config.ts` (`edxso-build-env-security-guard`), `scripts/check_frontend_env.sh`, `.github/workflows/devsecops-ci.yml` |
| **P0 (Immediate)** | **CA-02** | **Replace Direct Deduction with Atomic `reserve -> finalize | refund` Ledger State Machine:** Never deduct credits outside a locked DB transaction (`SELECT ... FOR UPDATE`), require `Idempotency-Key`, and execute an immediate compensating refund if BullMQ enqueue fails. | Lead Backend & Database Engineer | Day 1 (Completed) | `db/migrations/001_schema_and_ledger.sql`, `apps/api/src/store.js`, `apps/api/test/api.test.js` |
| **P0 (Immediate)** | **CA-03** | **Reconcile & Refund All 312 Failed Friday Incident Jobs + Deploy Automated Stale-Job Sweeper:** Run `db/reconcile_credits.sql` for historical jobs and run a 60-second scheduled sweeper in `apps/worker` to auto-refund any job stuck past `JOB_STALE_TTL_MINUTES=10`. | Database Administrator & SRE Lead | Day 2 (Completed) | `db/reconcile_credits.sql`, `apps/worker/src/index.js`, `POST /api/admin/reconcile` |
| **P1 (Short-Term)** | **CA-04** | **Deploy `<5 Minute` Incident Detection Alert (`HighGenerateFailureRate`):** Alert within `2 minutes` when `/api/generate` error ratio exceeds 20%, `probe_success == 0`, or `stale_reserved_jobs_gauge > 3`. | Observability / SRE Engineer | Day 3 (Completed) | `infra/prometheus/alert_rules.yml`, `infra/grafana/provisioning/alerting/alert_rules.yml` |
| **P1 (Short-Term)** | **CA-05** | **Eliminate Manual Deploys via Automated Smoke-Gated `deploy.sh` & 1-Command `rollback.sh`:** Tag `:rollback` images before every release, verify `/readyz` + `tests/smoke/verify_api_url.sh` post-deploy, and auto-rollback if checks fail. | Platform / Release Engineer | Day 4 (Completed) | `scripts/deploy.sh`, `scripts/rollback.sh`, `tests/smoke/verify_api_url.sh` |
| **P2 (Medium-Term)** | **CA-06** | **Enforce Same-Origin Reverse Proxy Routing at Edge (`Nginx`):** Serve both `/` (SPA) and `/api/*` through a single origin so cross-origin/hardcoded host configuration is eliminated by design. | Infrastructure Security Engineer | Day 5 (Completed) | `infra/nginx/nginx.conf`, `docker-compose.yml` |
