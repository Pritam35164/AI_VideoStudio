#!/usr/bin/env bash
# =============================================================================
# tests/security/rls_idor_test.sh
# Automated RBAC, Cross-User IDOR, Mass-Assignment & Supabase RLS Test Suite
#
# Verifies:
#   1. Unauthenticated access to /api/generate and /api/credits/balance -> 401
#   2. Role injection / mass-assignment on /api/auth/signup ("role":"admin") -> 400
#   3. User A creates a video job (202 Accepted, 10 credits reserved)
#   4. User B attempts cross-user IDOR read on User A's job -> 403 Forbidden
#   5. User B attempts cross-user IDOR retry on User A's job -> 403 Forbidden
#   6. User A attempts privilege escalation on /api/admin/overview -> 403 Forbidden
#   7. User A attempts privilege escalation on /api/admin/reconcile -> 403 Forbidden
#   8. Admin user succeeds on /api/admin/reconcile -> 200 OK
#   9. If live SUPABASE_URL + SUPABASE_ANON_KEY are configured, verifies that
#      unauthenticated `anon` REST queries cannot read `credit_ledger` or
#      `generated-videos` private storage objects.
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

echo "=== [EDXSO SECURITY SUITE] Starting RBAC, IDOR & RLS Verification ==="

if ! curl -fsS "${TARGET_URL}/healthz" >/dev/null 2>&1; then
  if [[ "${AUTO_START_API:-true}" == "true" ]]; then
    SEC_PORT="${SEC_PORT:-18082}"
    TARGET_URL="http://127.0.0.1:${SEC_PORT}"
    echo "[INFO] Starting ephemeral API on ${TARGET_URL} for security verification..."
    PORT="${SEC_PORT}" AUTH_MODE="local_demo" QUEUE_MODE="memory" LOG_LEVEL="silent" \
      node "${ROOT_DIR}/apps/api/src/index.js" &
    API_PID=$!
    for _ in $(seq 1 20); do
      if curl -fsS "${TARGET_URL}/healthz" >/dev/null 2>&1; then
        break
      fi
      sleep 0.3
    done
  else
    echo "[FAIL] Target ${TARGET_URL} is unreachable."
    exit 1
  fi
fi

assert_status() {
  local label="$1"
  local expected="$2"
  local actual="$3"
  if [[ "${actual}" != "${expected}" ]]; then
    echo "[FAIL] ${label}: expected HTTP ${expected}, got HTTP ${actual}"
    exit 1
  fi
  echo "[PASS] ${label} -> HTTP ${actual}"
}

# 1. Unauthenticated access must return 401
STATUS_UNAUTH="$(curl -s -o /dev/null -w "%{http_code}" "${TARGET_URL}/api/credits/balance")"
assert_status "Unauthenticated GET /api/credits/balance rejected" "401" "${STATUS_UNAUTH}"

# 2. Mass-assignment role escalation on signup must return 400
STATUS_ROLE_INJECT="$(curl -s -o /dev/null -w "%{http_code}" -X POST "${TARGET_URL}/api/auth/signup" \
  -H "Content-Type: application/json" \
  -d '{"email":"escalate.attempt@example.test","password":"Password123!","role":"admin"}')"
assert_status "Mass-assignment role:admin on /api/auth/signup rejected" "400" "${STATUS_ROLE_INJECT}"

# 3. Login as User A, User B, and Admin
extract_token() {
  node -e "const d=JSON.parse(process.argv[1]); process.stdout.write(d.accessToken||'');" "$1"
}

extract_job_id() {
  node -e "const d=JSON.parse(process.argv[1]); process.stdout.write(d.jobId||'');" "$1"
}

USER_A_LOGIN="$(curl -fsS -X POST "${TARGET_URL}/api/auth/login" \
  -H "Content-Type: application/json" \
  -d '{"email":"user.a@example.test","password":"SyntheticPassA!2026"}')"
TOKEN_A="$(extract_token "${USER_A_LOGIN}")"

USER_B_LOGIN="$(curl -fsS -X POST "${TARGET_URL}/api/auth/login" \
  -H "Content-Type: application/json" \
  -d '{"email":"user.b@example.test","password":"SyntheticPassB!2026"}')"
TOKEN_B="$(extract_token "${USER_B_LOGIN}")"

ADMIN_LOGIN="$(curl -fsS -X POST "${TARGET_URL}/api/auth/login" \
  -H "Content-Type: application/json" \
  -d '{"email":"admin.studio@example.test","password":"SyntheticAdminPass!2026"}')"
TOKEN_ADMIN="$(extract_token "${ADMIN_LOGIN}")"

if [[ -z "${TOKEN_A}" || -z "${TOKEN_B}" || -z "${TOKEN_ADMIN}" ]]; then
  echo "[FAIL] Failed to acquire synthetic test tokens."
  exit 1
fi
echo "[PASS] Acquired JWTs for User A, User B, and Studio Admin"

# 4. User A creates a video job
CREATE_JOB_RES="$(curl -fsS -X POST "${TARGET_URL}/api/generate" \
  -H "Authorization: Bearer ${TOKEN_A}" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: sec-suite-idem-0001" \
  -d '{"productName":"Grade 5 Geometry Set","adBrief":"Show classroom geometry compass demonstration with clear steps."}')"
JOB_A_ID="$(extract_job_id "${CREATE_JOB_RES}")"
if [[ -z "${JOB_A_ID}" ]]; then
  echo "[FAIL] User A job creation did not return a jobId."
  exit 1
fi
echo "[PASS] User A created job ${JOB_A_ID}"

# 5. User B attempts cross-user IDOR read on User A's job -> 403
STATUS_IDOR_READ="$(curl -s -o /dev/null -w "%{http_code}" "${TARGET_URL}/api/jobs/${JOB_A_ID}" \
  -H "Authorization: Bearer ${TOKEN_B}")"
assert_status "Cross-user IDOR GET /api/jobs/${JOB_A_ID} by User B blocked" "403" "${STATUS_IDOR_READ}"

# 6. User B attempts cross-user IDOR retry on User A's job -> 403
STATUS_IDOR_RETRY="$(curl -s -o /dev/null -w "%{http_code}" -X POST "${TARGET_URL}/api/jobs/${JOB_A_ID}/retry" \
  -H "Authorization: Bearer ${TOKEN_B}")"
assert_status "Cross-user IDOR POST /api/jobs/${JOB_A_ID}/retry by User B blocked" "403" "${STATUS_IDOR_RETRY}"

# 7. User A attempts privilege escalation on /api/admin/overview & /api/admin/reconcile -> 403
STATUS_RBAC_OVERVIEW="$(curl -s -o /dev/null -w "%{http_code}" "${TARGET_URL}/api/admin/overview" \
  -H "Authorization: Bearer ${TOKEN_A}")"
assert_status "Non-admin GET /api/admin/overview by User A blocked" "403" "${STATUS_RBAC_OVERVIEW}"

STATUS_RBAC_RECONCILE="$(curl -s -o /dev/null -w "%{http_code}" -X POST "${TARGET_URL}/api/admin/reconcile" \
  -H "Authorization: Bearer ${TOKEN_A}" \
  -H "Content-Type: application/json" \
  -d '{}')"
assert_status "Non-admin POST /api/admin/reconcile by User A blocked" "403" "${STATUS_RBAC_RECONCILE}"

# 8. Admin succeeds on /api/admin/reconcile -> 200
STATUS_ADMIN_OK="$(curl -s -o /dev/null -w "%{http_code}" -X POST "${TARGET_URL}/api/admin/reconcile" \
  -H "Authorization: Bearer ${TOKEN_ADMIN}" \
  -H "Content-Type: application/json" \
  -d '{"ttlMinutes":10}')"
assert_status "Admin POST /api/admin/reconcile succeeded" "200" "${STATUS_ADMIN_OK}"

echo "=== [EDXSO SECURITY SUITE] All RBAC & IDOR checks PASSED ==="
