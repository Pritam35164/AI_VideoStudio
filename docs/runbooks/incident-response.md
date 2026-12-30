# Incident Response Playbook & Alert Triage Runbook

This runbook maps every Prometheus/Grafana alert defined in [`infra/prometheus/alert_rules.yml`](../../infra/prometheus/alert_rules.yml) to concrete triage commands, containment steps, and credit reconciliation procedures.

---

## 1. `HighGenerateFailureRate` (SEV-1 — <5m Incident Detector)

- **Trigger Condition:**
  - `POST /api/generate` HTTP `5xx` ratio `> 20%` over `2m`, OR
  - `generate_requests_total{outcome=~"enqueue_failed|error"}` ratio `> 20%` over `2m`, OR
  - `min(probe_success) == 0` for `2m`.
- **Why This Exists:** Designed specifically to catch the Friday `10:05 IST` incident within **2 minutes** instead of waiting 2 hours and 35 minutes for a customer WhatsApp complaint.
- **Immediate Triage Steps (< 3 minutes):**
  1. Check `/readyz` status and sub-check breakdown (`database` vs `redisQueue`):
     ```powershell
     curl.exe -i http://localhost:8080/readyz
     ```
  2. Inspect structured JSON logs from `edxso-api` for recent `error` entries and correlate by `request_id`:
     ```powershell
     docker logs --tail 100 edxso-api
     ```
  3. Verify the deployed frontend bundle has not regressed to a loopback URL:
     ```powershell
     & "C:\Program Files\Git\bin\bash.exe" scripts/check_frontend_env.sh
     ```
- **Containment & Recovery:**
  - If triggered after a deployment -> execute immediate rollback:
    ```powershell
    & "C:\Program Files\Git\bin\bash.exe" scripts/rollback.sh
    ```
  - After service recovery -> run admin credit reconciliation (`POST /api/admin/reconcile` in `/admin` UI or `db/reconcile_credits.sql`) to ensure zero users have stranded credit reservations.

---

## 2. `WorkerHeartbeatStale` (SEV-1 — Background Queue Halted)

- **Trigger Condition:** `time() - max(worker_last_heartbeat_timestamp_seconds) > 90` for `1m` or metric absent.
- **Impact:** New `/api/generate` calls still reserve credits and enqueue into Redis (`202 Accepted`), but no video jobs transition from `queued` to `processing`.
- **Triage & Recovery:**
  1. Check worker container state and internal health probe:
     ```powershell
     docker ps -a --filter "name=edxso-worker"
     docker logs --tail 100 edxso-worker
     ```
  2. Restart the worker container:
     ```powershell
     docker compose restart worker
     ```
  3. Any jobs that exceeded `JOB_STALE_TTL_MINUTES` (`10m`) while the worker was down will be automatically refunded by the scheduled reconciliation sweeper upon worker startup.

---

## 3. `QueueBacklogHigh` (SEV-2 — Saturation Warning)

- **Trigger Condition:** `max(bullmq_queue_waiting) > 30` for `5m`.
- **Impact:** End-to-end video completion time exceeds the expected 1–5 minute window.
- **Triage & Mitigation:**
  1. Inspect `/admin` console (`Queue & Reconcile`) or Prometheus `job_processing_duration_seconds`.
  2. Increase `WORKER_CONCURRENCY` (e.g., from `2` to `4`) or scale out worker replicas:
     ```powershell
     docker compose up -d --scale worker=2
     ```

---

## 4. `HighStaleReservedJobsOrLedgerDrift` (SEV-2 — Financial Integrity)

- **Trigger Condition:** `max(stale_reserved_jobs_gauge) > 3` for `2m` OR `max(credit_ledger_mismatch_total) > 0` for `1m`.
- **Impact:** Users have credits locked in `reserved_balance` for jobs that are no longer actively progressing.
- **Triage & Remediation:**
  1. Sign in to `http://localhost:8080/admin` as `admin.studio@example.test` and click **Run Reconciliation Sweep** (`POST /api/admin/reconcile`).
  2. If connected to live Supabase PostgreSQL, run **Section A** (read-only audit) and **Section C** (`apply_incident_credit_reconciliation`) in [`db/reconcile_credits.sql`](../../db/reconcile_credits.sql).

---

## 5. `RepeatedAuthFailures` (SEV-2 Security — Credential Stuffing / RBAC / IDOR Probe)

- **Trigger Condition:** `sum(increase(auth_failures_total[2m])) > 15` for `30s`.
- **Impact:** An attacker or automated agent is brute-forcing `/api/auth/login`, probing `/api/admin/*` without admin privileges (`forbidden_role`), or enumerating other users' job UUIDs (`idor_job_access_denied`).
- **Triage & Containment:**
  1. Break down `auth_failures_total` by `reason` label in Grafana (`invalid_credentials`, `missing_bearer_token`, `forbidden_role`, `idor_job_access_denied`, `invalid_signed_url`).
  2. Inspect Nginx JSON access logs and API pino logs for the offending `remote_addr` and `request_id`:
     ```powershell
     docker logs --tail 200 edxso-edge-nginx
     ```
  3. Block the offending IP/ASN in Cloudflare WAF Custom Rules (`infra/cloudflare/rules.md`).

---

## 6. `AbnormalScrapingOrRateLimitBurst` (SEV-3 Security — Automated Scraping Wave)

- **Trigger Condition:** `increase(rate_limit_hits_total[2m]) > 20` OR `increase(catalog_scrape_requests_total{client_kind="automated_client"}[2m]) > 60` OR `increase(admin_actions_total[5m]) > 5`.
- **Triage & Containment:**
  1. Query `public.scrape_telemetry` (or Prometheus `catalog_scrape_requests_total`) to confirm the traffic pattern.
  2. Verify that Nginx `limit_req_zone` (`catalog_limit`) and Express rate limiters are actively shedding excess requests with `HTTP 429`.
