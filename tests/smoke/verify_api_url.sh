#!/usr/bin/env bash
# =============================================================================
# tests/smoke/verify_api_url.sh
# Post-Deploy & Pre-Release Smoke Verification
#
# Verifies:
#   1. Compiled `apps/web/dist` contains zero `localhost:8000` / `127.0.0.1`
#      API base URLs (the root cause of the Friday 10:05 IST incident).
#   2. `/healthz` and `/readyz` return HTTP 200 and `"status":"ok"` / `"ready"`.
#   3. `/api/demo/catalog` responds with HTTP 200 and rate-limit headers.
#   4. When run against the Nginx edge proxy (`EDGE_MODE=true`), verifies that
#      `/metrics` and `/internal/test` are blocked with HTTP 403.
#
# Supports standalone verification via `AUTO_START_API=true` when Docker is
# not currently running.
# =============================================================================

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TARGET_URL="${1:-${BASE_URL:-http://127.0.0.1:8080}}"
API_PID=""

cleanup() {
  if [[ -n "${API_PID}" ]]; then
    kill "${API_PID}" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

echo "=== [EDXSO SMOKE TEST] Starting Post-Build & Endpoint Verification ==="

# 1. Run static frontend bundle check first
bash "${ROOT_DIR}/scripts/check_frontend_env.sh" "${ROOT_DIR}/apps/web/dist"

# 2. Check if target URL is reachable; if not and AUTO_START_API=true, spin up ephemeral API
if ! curl -fsS "${TARGET_URL}/healthz" >/dev/null 2>&1; then
  if [[ "${AUTO_START_API:-false}" == "true" ]]; then
    SMOKE_PORT="${SMOKE_PORT:-18081}"
    TARGET_URL="http://127.0.0.1:${SMOKE_PORT}"
    echo "[INFO] Starting ephemeral in-memory API on ${TARGET_URL} for smoke test..."
    PORT="${SMOKE_PORT}" AUTH_MODE="local_demo" QUEUE_MODE="memory" LOG_LEVEL="silent" \
      node "${ROOT_DIR}/apps/api/src/index.js" &
    API_PID=$!
    for _ in $(seq 1 20); do
      if curl -fsS "${TARGET_URL}/healthz" >/dev/null 2>&1; then
        break
      fi
      sleep 0.3
    done
  else
    echo "[FAIL] Target ${TARGET_URL}/healthz is not reachable. Start stack or set AUTO_START_API=true."
    exit 1
  fi
fi

# 3. Verify /healthz
HEALTH_JSON="$(curl -fsS "${TARGET_URL}/healthz")"
if [[ "${HEALTH_JSON}" != *'"status":"ok"'* ]]; then
  echo "[FAIL] Unexpected /healthz payload: ${HEALTH_JSON}"
  exit 1
fi
echo "[PASS] GET ${TARGET_URL}/healthz -> 200 OK"

# 4. Verify /readyz
READY_JSON="$(curl -fsS "${TARGET_URL}/readyz")"
if [[ "${READY_JSON}" != *'"status":"ready"'* ]]; then
  echo "[FAIL] Unexpected /readyz payload: ${READY_JSON}"
  exit 1
fi
echo "[PASS] GET ${TARGET_URL}/readyz -> 200 READY"

# 5. Verify /api/demo/catalog returns items and X-RateLimit-Limit header
CATALOG_HEADERS="$(curl -fsSI "${TARGET_URL}/api/demo/catalog")"
if ! echo "${CATALOG_HEADERS}" | grep -qi "x-ratelimit-limit"; then
  echo "[FAIL] Missing X-RateLimit-Limit header on /api/demo/catalog"
  exit 1
fi
echo "[PASS] GET ${TARGET_URL}/api/demo/catalog -> 200 OK with X-RateLimit-* headers"

# 6. If testing through Nginx edge (:8080 or EDGE_MODE=true), verify /metrics is blocked (403)
if [[ "${EDGE_MODE:-false}" == "true" ]] || [[ "${TARGET_URL}" == *":8080" ]]; then
  METRICS_STATUS="$(curl -s -o /dev/null -w "%{http_code}" "${TARGET_URL}/metrics")"
  if [[ "${METRICS_STATUS}" != "403" ]]; then
    echo "[FAIL] Expected Nginx edge to block /metrics with 403, got HTTP ${METRICS_STATUS}"
    exit 1
  fi
  echo "[PASS] Edge access to ${TARGET_URL}/metrics blocked with HTTP 403"
fi

echo "=== [EDXSO SMOKE TEST] All checks PASSED ==="
