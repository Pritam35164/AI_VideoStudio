# Cloudflare Free-Tier Edge Security Specification & Local Nginx Parity

This document defines the production **Cloudflare Free-Tier WAF, Rate-Limiting, and Bot Protection** rules for the EDXSO AI Video Studio, how our local `infra/nginx/nginx.conf` emulates these controls in a zero-cost Docker environment without requiring a paid domain purchase, and the transparent architectural boundaries of what edge WAF controls **can** and **cannot** stop.

---

## 1. TLS & Transport Hardening (Cloudflare SSL/TLS)

| Setting | Production Value | Purpose |
| :--- | :--- | :--- |
| **SSL/TLS Encryption Mode** | `Full (strict)` | Enforces valid origin certificate (Cloudflare Origin CA) between Cloudflare Edge and Nginx origin |
| **Always Use HTTPS** | `Enabled` | Redirects all `http://` requests to `https://` at the edge (`301`) |
| **Minimum TLS Version** | `TLS 1.2` (prefer `TLS 1.3`) | Drops legacy cipher suites |
| **HSTS** | `max-age=31536000; includeSubDomains; preload` | Prevents SSL-stripping attacks after first visit |

---

## 2. Cloudflare WAF Custom Rules (Free Tier Allows 5 Custom Rules)

### Rule 1 — Hard-Block Internal & Observability Paths at Edge
- **Action:** `Block` (HTTP `403`)
- **Expression:**
  ```text
  (http.request.uri.path eq "/metrics") or
  (starts_with(http.request.uri.path, "/internal/")) or
  (starts_with(http.request.uri.path, "/.env")) or
  (starts_with(http.request.uri.path, "/.git"))
  ```
- **Local Nginx Parity:** Enforced in `infra/nginx/nginx.conf` via `location = /metrics { return 403 ... }` and `location ^~ /internal/ { return 403 ... }`.

### Rule 2 — Block Known Vulnerability Scanners & Empty User-Agents on API Routes
- **Action:** `Block` (HTTP `403`)
- **Expression:**
  ```text
  (starts_with(http.request.uri.path, "/api/")) and (
    (http.user_agent eq "") or
    (lower(http.user_agent) contains "sqlmap") or
    (lower(http.user_agent) contains "nikto") or
    (lower(http.user_agent) contains "nuclei") or
    (lower(http.user_agent) contains "masscan") or
    (lower(http.user_agent) contains "zgrab")
  )
  ```
- **Local Nginx Parity:** Enforced via `map $http_user_agent $block_offensive_scanner` in `infra/nginx/nginx.conf` plus `classifyClientUserAgent()` telemetry in `apps/api/src/app.js`.

### Rule 3 — Managed Challenge for High-Risk Automated Clients on `/api/generate` and `/api/auth/*`
- **Action:** `Managed Challenge`
- **Expression:**
  ```text
  (
    (http.request.uri.path eq "/api/generate") or
    (starts_with(http.request.uri.path, "/api/auth/"))
  ) and (
    (not cf.client.bot) and
    (
      (lower(http.user_agent) contains "headless") or
      (lower(http.user_agent) contains "python-requests") or
      (lower(http.user_agent) contains "curl/") or
      (lower(http.user_agent) contains "playwright") or
      (lower(http.user_agent) contains "puppeteer")
    )
  )
  ```

### Rule 4 — Method & Content-Type Enforcement on Mutating API Endpoints
- **Action:** `Block` (HTTP `403`)
- **Expression:**
  ```text
  (http.request.method eq "POST") and
  (starts_with(http.request.uri.path, "/api/")) and
  (not starts_with(lower(http.request.headers["content-type"][0]), "application/json"))
  ```

### Rule 5 — Payload Size Guard (Reject Requests > 1 MB at Edge)
- **Action:** `Block` (HTTP `413` / `403`)
- **Expression:**
  ```text
  (starts_with(http.request.uri.path, "/api/")) and
  (http.request.body.size gt 1048576)
  ```
- **Local Nginx Parity:** Enforced via `client_max_body_size 1m;` in `infra/nginx/nginx.conf` and `express.json({ limit: '1mb' })` in `apps/api/src/app.js`.

---

## 3. Rate-Limiting Rule (Cloudflare Free Tier + Local Dual Enforcement)

Cloudflare Free Tier provides **1 unmetered Rate Limiting rule** (10-second period window on Free plan). We allocate the single Cloudflare edge rule to the highest-risk unauthenticated/public surface (`/api/demo/catalog` and `/api/auth/*`), and enforce granular per-route rate limits at both the **Nginx reverse proxy (`limit_req_zone`)** and the **Express application layer (`apps/api/src/middleware/rateLimit.js`)**:

| Surface | Cloudflare Free Rule | Nginx `limit_req_zone` | Express Middleware | Response on Breach |
| :--- | :--- | :--- | :--- | :--- |
| `POST /api/auth/*` | Covered in burst rule | `15 req/min` (`burst=8`) | `20 req/min` per IP | `429 Too Many Requests` + `Retry-After` |
| `POST /api/generate` | Protected by Auth + Credits | `12 req/min` (`burst=5`) | `15 req/min` per IP+User | `429 Too Many Requests` + `Retry-After` |
| `GET /api/demo/catalog` | `> 20 req / 10s` -> Block 60s | `25 req/min` (`burst=6`) | `30 req/min` per IP | `429 Too Many Requests` + `Retry-After` |

---

## 4. Honest Assessment: What Edge WAF & Bot Controls Can vs. Cannot Stop

| Threat Scenario | Stopped by Cloudflare Free + Nginx Edge? | Why / Architectural Reality | Mitigating Inner-Layer Control in EDXSO |
| :--- | :--- | :--- | :--- |
| **Volumetric single-IP scraping (`>25 req/min`)** | **YES** | Caught by `limit_req_zone` (`catalog_limit`) and Express rate limiter (`429`) | Prometheus `AbnormalScrapingOrRateLimitBurst` alert fires |
| **Commodity bots (`curl`, `python-requests`, `sqlmap`)** | **YES** | Blocked/challenged by User-Agent + TLS fingerprint (`JA3/JA4`) | Logged in `scrape_telemetry` and `catalog_scrape_requests_total` |
| **External scraping of `/metrics` or `/internal/*`** | **YES** | Blocked with `403` at Nginx edge; Redis/Worker on `internal: true` network | Network isolation (`obs_net` & `backend_net`) |
| **Authenticated AI browser agent running in a real user's Chrome session at human speed (`1 click / 15s`)** | **NO (Cannot be stopped by WAF alone)** | Shares genuine browser TLS fingerprint, residential IP, and valid user session | **1.** Proprietary prompts stay strictly in `apps/worker` (never in DOM/JS).<br>**2.** Every generation costs `10` reserved credits.<br>**3.** Output videos use short-lived (`120s`) signed URLs and forensic watermarks (`edxso-wm-*`). |
| **Distributed low-and-slow residential proxy scraping of public `/api/demo/catalog`** | **PARTIAL** | Cloudflare Free lacks Enterprise behavioral ML anomaly scoring across ASN pools | Public catalog contains only 12 benign marketing previews; all customer products and generated videos require JWT + RLS ownership checks. |
