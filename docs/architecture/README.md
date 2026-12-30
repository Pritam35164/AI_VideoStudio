# EDXSO AI Video Studio — System & Security Architecture Diagrams

This directory contains the editable Mermaid source files for both mandatory architecture views:
1. [`system-architecture.mmd`](./system-architecture.mmd) — End-to-end request flow, async BullMQ queue topology, isolated Docker networks (`edge_net`, `backend_net`, `obs_net`), observability plane, and CI/CD release gates.
2. [`security-trust-boundaries.mmd`](./security-trust-boundaries.mmd) — Explicit traceability mapping from **Protected Assets -> Threat Vectors -> Enforced Security Controls -> Verifiable Repository Evidence**.

---

## 1. System Architecture Diagram

```mermaid
flowchart TB
  subgraph TB1["TRUST BOUNDARY 1: Untrusted Client / Browser / AI Agent"]
    UserBrowser["Educator Browser (React SPA)\nSame-Origin VITE_API_BASE_URL=/api"]
    BotScraper["Automated Scraper / AI Browser Agent"]
  end

  subgraph EdgeLayer["EDGE SECURITY LAYER (edge_net)"]
    CF["Cloudflare Free WAF + Bot Fight Mode\n(5 Custom Rules + Rate Limit Spec)"]
    Nginx["Nginx Reverse Proxy (:8080)\n- CSP, X-Frame-Options, nosniff\n- limit_req (auth, generate, catalog)\n- 1 MB Body Cap\n- BLOCKS /metrics & /internal/* (403)"]
  end

  subgraph TB2["TRUST BOUNDARY 2: Application Tier (edge_net + backend_net + obs_net)"]
    WebSPA["apps/web (Static SPA)\nnginx-unprivileged:1.27-alpine\nZero Server Secrets / Zero Sourcemaps"]
    APISvc["apps/api (Node.js 22 + Express)\nNon-Root / read_only rootfs\n- Supabase JWT / HS256 Auth + RBAC\n- Strict Zod Schemas (.strict())\n- Idempotency-Key + X-Request-Id\n- Pino Redacted JSON Logs"]
  end

  subgraph TB3["TRUST BOUNDARY 3: Private Queue & Worker Tier (backend_net, internal: true)"]
    RedisQueue["Redis 7.4 (NO Host Port Published)\n- BullMQ: video-generation\n- BullMQ DLQ: video-generation-dlq"]
    WorkerSvc["apps/worker (BullMQ Consumer)\nNon-Root / read_only rootfs\n- 30-90s Render Pipeline\n- Proprietary K-12 Storyboard Rubric\n- Forensic Watermark (edxso-wm-*)\n- Exponential Backoff (3x) + DLQ\n- Stale-Job Reconciliation Sweeper"]
  end

  subgraph TB4["TRUST BOUNDARY 4: Data & Private Storage Tier (Supabase Free / PostgreSQL)"]
    PG[("PostgreSQL + Row Level Security (FORCE RLS)\n- profiles (role server-owned)\n- products\n- credit_accounts (SELECT ... FOR UPDATE)\n- credit_ledger (APPEND-ONLY trigger)\n- video_jobs (unique user_id + idempotency_key)\n- audit_logs & scrape_telemetry")]
    PrivStorage[("Private Bucket: generated-videos\n- Public = false\n- AS RESTRICTIVE deny for anon/authenticated\n- 120s Signed URLs minted by API after owner check")]
  end

  subgraph ObsPlane["OBSERVABILITY PLANE (obs_net, localhost-bound)"]
    Prom["Prometheus (:9090)\nScrapes api:8000/metrics & worker:9101/metrics\nEvaluates 6 Ops & Security Alert Rules"]
    Grafana["Grafana (:3000)\nAuto-Provisioned Datasource,\n8-Panel Dashboard JSON & Alert Rules"]
  end

  subgraph CICDPlane["CI/CD SUPPLY-CHAIN PLANE (GitHub Actions)"]
    GHA["devsecops-ci.yml (permissions: contents: read)\n1. check_frontend_env.sh + bundle_audit.sh\n2. Gitleaks Secret Scan (.gitleaks.toml)\n3. npm audit --audit-level=high\n4. Trivy Image Scan + CycloneDX SBOM\n5. SHA-Pinned Actions"]
  end

  UserBrowser -->|"HTTPS / Same-Origin HTTP"| CF
  BotScraper -->|"Burst Requests / Probes"| CF
  CF --> Nginx
  Nginx -->|"GET /"| WebSPA
  Nginx -->|"POST /api/generate\nGET /api/jobs/:id\nGET /api/demo/catalog"| APISvc
  APISvc -->|"1. Atomic Reserve / Refund\n(SELECT ... FOR UPDATE)"| PG
  APISvc -->|"2. Enqueue Job (jobId)\nCompensating Refund on Fail"| RedisQueue
  RedisQueue -->|"3. Consume Job"| WorkerSvc
  WorkerSvc -->|"4. Upload Watermarked Render"| PrivStorage
  WorkerSvc -->|"5. Finalize (0 delta) or\nTerminal Refund (+cost)"| PG
  APISvc -->|"6. Mint 120s Signed URL\n(After Owner Check)"| PrivStorage
  Prom -->|"Internal Scrape /metrics"| APISvc
  Prom -->|"Internal Scrape /metrics"| WorkerSvc
  Grafana -->|"PromQL"| Prom
  GHA -.->|"Validates & Gates"| WebSPA
  GHA -.->|"Validates & Gates"| APISvc
  GHA -.->|"Validates & Gates"| WorkerSvc
```

---

## 2. Security Trust-Boundary Diagram (Assets -> Threats -> Controls -> Evidence)

```mermaid
flowchart LR
  subgraph Assets["1. PROTECTED ASSETS"]
    A1["A1: User Credit Balances &\nAppend-Only Credit Ledger"]
    A2["A2: Proprietary K-12 Video Prompts,\nScene Rubric & Watermark Seed"]
    A3["A3: Private Rendered Videos\n(generated-videos Bucket)"]
    A4["A4: Tenant Data Isolation\n(Jobs, Products, Admin Reconcile)"]
    A5["A5: Production Availability &\nFrontend API Routing Integrity"]
  end

  subgraph Threats["2. THREAT VECTORS"]
    T1["T1: Double-Deduction on Retry /\nLost Credits on Failed Render /\nRace-Condition Replay"]
    T2["T2: AI Browser Agent / DevTools\nInspecting DOM, HAR, JS Bundle,\nor Prompt Injection"]
    T3["T3: Direct Bucket Enumeration /\nCross-User IDOR on /api/jobs/:id /\nPermanent URL Sharing"]
    T4["T4: Privilege Escalation (role:admin\nin body) / Catalog Bulk Scraping"]
    T5["T5: Manual Deploy Shipping\nlocalhost:8000/api (Friday Incident)\nor Poisoned CI Action Tag"]
  end

  subgraph Controls["3. ENFORCED SECURITY CONTROLS"]
    C1["C1: PostgreSQL SELECT ... FOR UPDATE +\nUnique (user_id, idempotency_key) +\nUnique (job_id, entry_type) +\nCompensating Enqueue Refund +\nScheduled Stale-Job Sweeper"]
    C2["C2: Prompts Execute Strictly in apps/worker;\nZero Sourcemaps; Bundle Secret Gate;\nForensic Watermark (edxso-wm-*)"]
    C3["C3: FORCE ROW LEVEL SECURITY +\nAS RESTRICTIVE Storage Deny +\nAPI Owner Check (403) +\n120s HMAC/Supabase Signed URLs"]
    C4["C4: DB Trigger protect_profile_role() +\nStrict Zod (.strict()) +\nNginx limit_req + Express 429"]
    C5["C5: Vite Build Plugin + check_frontend_env.sh +\nHighGenerateFailureRate (<2m Alert) +\nSHA-Pinned GitHub Actions + Trivy/Gitleaks"]
  end

  subgraph Evidence["4. VERIFIABLE REPOSITORY EVIDENCE"]
    E1["E1: db/migrations/001_schema_and_ledger.sql\napps/api/test/api.test.js\napps/worker/test/worker.test.js\ndb/reconcile_credits.sql"]
    E2["E2: apps/worker/src/pipeline/proprietaryWorkflow.js\ntests/security/bundle_audit.sh"]
    E3["E3: db/migrations/002_rls_and_storage.sql\ntests/security/rls_idor_test.sh"]
    E4["E4: infra/nginx/nginx.conf\ntests/security/scrape_simulation.js"]
    E5["E5: scripts/check_frontend_env.sh\ninfra/prometheus/alert_rules.yml\n.github/workflows/devsecops-ci.yml"]
  end

  A1 --> T1 --> C1 --> E1
  A2 --> T2 --> C2 --> E2
  A3 --> T3 --> C3 --> E3
  A4 --> T4 --> C4 --> E4
  A5 --> T5 --> C5 --> E5
```

---

## 3. Exporting Diagrams to PNG / SVG

GitHub renders the Mermaid blocks in this file natively. To export standalone SVG or PNG files for PDF attachments:

```powershell
# Using npx @mermaid-js/mermaid-cli
npx -p @mermaid-js/mermaid-cli mmdc -i docs/architecture/system-architecture.mmd -o docs/architecture/system-architecture.svg
npx -p @mermaid-js/mermaid-cli mmdc -i docs/architecture/security-trust-boundaries.mmd -o docs/architecture/security-trust-boundaries.svg
```
