# Visual Evidence Capture Guide (`docs/evidence/`)

This directory holds runtime screenshots and terminal outputs captured from **live local/free-tier execution**.

> **Integrity & Privacy Rule:**
> - Never invent or mock screenshot outputs.
> - All image files (`*.png`, `*.jpg`, `*.webp`, `*.har`) are git-ignored by default in `.gitignore` so session tokens or cookies are never accidentally committed. When you are ready to commit sanitized screenshots for submission, force-add only the reviewed files (`git add -f docs/evidence/<filename>.png`).
> - Ensure all visible accounts use synthetic `*.example.test` emails (`user.a@example.test`, `user.b@example.test`, `admin.studio@example.test`).

---

## Checklist of Screenshots to Capture Before Final Submission

| Evidence ID | Target Artifact / Screen | How to Trigger & Capture |
| :--- | :--- | :--- |
| **`EV-01-studio-workbench.png`** | Web UI `/studio` showing `EDGE ROUTE: /api`, credit meter (`Available` vs `Reserved Hold`), and `Idempotency-Key` header bar | Start stack (`docker compose up -d --build`), sign in at `http://localhost:8080/login` as `user.a@example.test`, and submit a generation job (`202 Accepted`). |
| **`EV-02-job-telemetry-signed-url.png`** | Web UI `/jobs/:id` showing 4-stage pipeline, `completed` status, 120s signed URL, and verified watermarked artifact manifest | Wait 30–90s for worker completion, click **Verify & Load Private Artifact Manifest**, and screenshot the watermarked JSON payload. |
| **`EV-03-idor-403-blocked.png`** | Web UI `/jobs/:id` or terminal output showing `HTTP 403 // FORBIDDEN` when User B requests User A's job UUID | Sign in as `user.b@example.test`, paste User A's job UUID into the **Inspect UUID** box on `/jobs/:id` (or run `bash tests/security/rls_idor_test.sh`). |
| **`EV-04-credit-ledger-statement.png`** | Web UI `/credits` showing append-only `GRANT`, `RESERVE`, `FINALIZE`, and `REFUND` entries | Open `http://localhost:8080/credits` after running both a successful job and a refunded/reconciled job. |
| **`EV-05-scrape-rate-limit-429.png`** | Terminal output of `npm run test:scrape` + Grafana panel showing `rate_limit_hits_total` and `catalog_scrape_requests_total` | Run `npm run test:scrape` (or against `:8080` with `node tests/security/scrape_simulation.js`) and screenshot the `200 OK` -> `429 Too Many Requests` transition. |
| **`EV-06-grafana-dashboard.png`** | Auto-provisioned Grafana dashboard (`EDXSO AI Video Studio — DevSecOps & Security Operations`) | Open `http://localhost:3000` (login `admin` / `edxso-local-grafana-2026` or `.env` password) and open the auto-loaded home dashboard. |
| **`EV-07-firing-alerts.png`** | Prometheus (`http://localhost:9090/alerts`) or Grafana Alerting showing `HighGenerateFailureRate` and `RepeatedAuthFailures` in **FIRING** state | Follow the safe env-gated drill below. |
| **`EV-08-ci-security-gates.png`** | Terminal / GitHub Actions run showing `check_frontend_env.sh`, `bundle_audit.sh`, `npm audit`, and `rls_idor_test.sh` passing | Run the Phase 5 verification commands in PowerShell or screenshot the GitHub Actions workflow run. |

---

## Safe Env-Gated Procedure to Trigger Real Firing Alerts (`EV-07`)

`ALERT_TEST_MODE` is disabled by default (`false`) and is hard-blocked in `NODE_ENV=production`. To trigger real firing alerts locally for `EV-07`:

1. Start the stack with `ALERT_TEST_MODE=true`:
   ```powershell
   $env:ALERT_TEST_MODE="true"
   docker compose up -d --build
   ```
2. **Trigger `RepeatedAuthFailures` (>15 auth/RBAC failures in 2m):**
   ```powershell
   1..18 | ForEach-Object {
     curl.exe -s -o NUL -w "%{http_code}`n" http://localhost:8080/api/credits/balance
   }
   ```
3. **Trigger `HighGenerateFailureRate` (<2m Friday Incident Detector):**
   Sign in as `admin.studio@example.test` to obtain an admin bearer token (or send 5 requests with header `X-Alert-Drill: generate-fail`), or toggle the synthetic readiness probe to `false`:
   ```powershell
   $login = Invoke-RestMethod -Method Post -Uri "http://localhost:8080/api/auth/login" `
     -ContentType "application/json" `
     -Body '{"email":"admin.studio@example.test","password":"SyntheticAdminPass!2026"}'
   Invoke-RestMethod -Method Post -Uri "http://localhost:8080/api/admin/alert-drill" `
     -Headers @{ Authorization = "Bearer $($login.accessToken)" } `
     -ContentType "application/json" `
     -Body '{"probeHealthy":false}'
   ```
4. Wait ~120 seconds and open `http://localhost:9090/alerts` and `http://localhost:3000/alerting/list` to capture both alerts in **FIRING** state.
5. Restore normal readiness when finished:
   ```powershell
   Invoke-RestMethod -Method Post -Uri "http://localhost:8080/api/admin/alert-drill" `
     -Headers @{ Authorization = "Bearer $($login.accessToken)" } `
     -ContentType "application/json" `
     -Body '{"probeHealthy":true}'
   Remove-Item Env:ALERT_TEST_MODE -ErrorAction SilentlyContinue
   ```
