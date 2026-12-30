# Known Free-Tier Limitations & Architectural Tradeoffs

In accordance with Operating Rule #5 (**Honesty over perfection**), this document transparently records the constraints of running on **strictly $0 free tiers** and a **single-host Docker Compose topology**, alongside what a funded production environment would add.

---

## 1. Supabase Free-Tier Quotas & Operational Realities

| Dimension | Supabase Free-Tier Limit | Impact on EDXSO Studio | Mitigating Design in This Repository | Production Upgrade Path (Pro / Enterprise) |
| :--- | :--- | :--- | :--- | :--- |
| **Database Size** | **500 MB** max PostgreSQL storage | Unbounded `audit_logs`, `scrape_telemetry`, or `credit_ledger` growth would eventually hit read-only mode | Strict `VARCHAR`/length constraints on all text columns; bounded payload sizes; no raw binary blobs stored in Postgres | Supabase Pro (8 GB+ auto-scaling disk) + partitioned archive tables for `audit_logs` and `scrape_telemetry` |
| **Object Storage Size & Upload Cap** | **1 GB** total storage; **50 MB** max single file size | Full-length raw 4K video intermediates exceed 50 MB | `002_rls_and_storage.sql` explicitly sets `file_size_limit = 52428800` (50 MiB) on `generated-videos`; outputs are compressed 15–30s 1080p cuts / manifests | Dedicated S3 / Cloudflare R2 private bucket with multipart uploads and lifecycle expiration policies |
| **Project Inactivity Pause** | Project **pauses automatically after 7 days** of zero API/DB activity | First request after a week of inactivity fails until project is unpaused in dashboard | Documented in setup runbook; local `AUTH_MODE=local_demo` (Redis-backed) works offline even if a free Supabase project is paused | Paid tier eliminates inactivity pausing + scheduled synthetic uptime monitor |
| **Automated Backups & PITR** | **No built-in automated daily backups or Point-in-Time Recovery (PITR)** on Free Plan | Accidental destructive SQL by a superuser cannot be rolled back via Supabase UI | Append-only trigger `reject_credit_ledger_mutation()` blocks `UPDATE`/`DELETE` on `credit_ledger` even for privileged callers; schema is reproducible via `db/migrations/*.sql` | Enable daily automated backups + WAL-based Point-in-Time Recovery (PITR) + scheduled `pg_dump` to encrypted cold storage |
| **Auth Rate Limits & MAU** | **50,000 MAU**; built-in email provider capped at ~2–4 emails/hour | Default SMTP cannot support real user email verification bursts | Seed script (`scripts/seed_synthetic_users.js`) creates pre-confirmed synthetic `*.example.test` accounts (`email_confirm: true`) | Custom transactional SMTP (SES/Postmark) + enterprise IdP/SSO |

---

## 2. Cloudflare Free Plan & Local Edge Emulation Tradeoffs

1. **No Paid Custom Domain Required for Reviewer Verification:**
   Attaching a live Cloudflare proxy requires purchasing and delegating a public DNS domain. To keep this submission **100% free and runnable on any reviewer laptop**, `infra/nginx/nginx.conf` emulates the edge security controls locally (`limit_req_zone`, security headers, 1 MB body cap, `/metrics` `403` block, and scanner UA filtering), while [`infra/cloudflare/rules.md`](../../infra/cloudflare/rules.md) provides the exact Cloudflare WAF wirefilter expressions for domain-attached deployment.
2. **Cloudflare Free WAF Quotas (5 Custom Rules / 1 Rate-Limiting Rule):**
   Cloudflare Free restricts custom WAF rules to `5` and rate-limiting rules to `1` (with a fixed `10s` evaluation window). We therefore enforce granular per-route rate limits (`/api/auth/*`, `/api/generate`, `/api/demo/catalog`) in **both** Nginx (`limit_req_zone`) and Express (`apps/api/src/middleware/rateLimit.js`) so rate limiting never depends on a single free-tier cloud quota.
3. **Human-Paced Residential AI Browser Agents:**
   Neither Cloudflare Free Bot Fight Mode nor Nginx `limit_req` can distinguish an AI browser agent operating inside a real user's authenticated desktop Chrome browser at human speed (`1 click / 2 min`) from the user themselves. As detailed in [`docs/reports/ai-agent-threat-model.md`](../reports/ai-agent-threat-model.md), our true defense against in-session agents is **architectural**: keeping prompts strictly in `apps/worker`, charging `10` atomic credits per render, enforcing `120s` signed URLs, and embedding forensic watermarks (`edxso-wm-*`).

---

## 3. Single-Host Docker Compose vs. Multi-AZ Production Orchestration

- **Current Topology:** All 7 containers (`nginx`, `web`, `api`, `worker`, `redis`, `prometheus`, `grafana`) run on a single Docker host separated by 3 bridge networks (`edge_net`, internal `backend_net`, and `obs_net`).
- **Single Points of Failure (SPOFs) in Local Compose:**
  - Single Redis instance (no Redis Sentinel / Cluster failover).
  - Single host kernel and disk.
  - Local environment variables loaded from `.env` rather than an external KMS/HSM.
- **Production Target Architecture:** Multi-AZ Kubernetes (EKS/GKE) or ECS Fargate with managed Redis (Upstash/ElastiCache Multi-AZ), AWS Secrets Manager / Doppler secret injection, and Prometheus Alertmanager routed to PagerDuty/Slack.
