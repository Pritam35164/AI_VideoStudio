#!/usr/bin/env bash
# =============================================================================
# scripts/check_frontend_env.sh
# CI/CD & Pre-Deploy Release Gate — Frontend Environment & Bundle Audit
#
# Prevents the Friday 10:05 IST incident (where a manual build shipped
# `http://localhost:8000/api` to production, causing 312 failed generations)
# and blocks any accidental leakage of server-side secrets or proprietary
# prompt templates into `apps/web/dist`.
# =============================================================================

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST_DIR="${1:-${ROOT_DIR}/apps/web/dist}"

echo "=== [EDXSO ENV GUARD] Auditing frontend configuration & bundle ==="
echo "Target dist directory: ${DIST_DIR}"

# 1. Check build-time VITE_API_BASE_URL if set
API_BASE="${VITE_API_BASE_URL:-/api}"
if [[ "${API_BASE}" =~ localhost ]] || [[ "${API_BASE}" =~ 127\.0\.0\.1 ]] || [[ "${API_BASE}" =~ ^http:// ]]; then
  echo "[FAIL] VITE_API_BASE_URL='${API_BASE}' points to loopback or insecure http://."
  echo "       Production builds must use same-origin relative path '/api'."
  exit 1
fi
echo "[PASS] VITE_API_BASE_URL='${API_BASE}' is same-origin safe."

# 2. Verify dist directory and built JS assets exist
if [[ ! -d "${DIST_DIR}" ]]; then
  echo "[FAIL] Build output directory '${DIST_DIR}' does not exist. Run 'npm --prefix apps/web run build' first."
  exit 1
fi

JS_COUNT="$(find "${DIST_DIR}" -type f -name '*.js' | wc -l | tr -d ' ')"
if [[ "${JS_COUNT}" -lt 1 ]]; then
  echo "[FAIL] No compiled .js assets found under '${DIST_DIR}'."
  exit 1
fi
echo "[PASS] Found ${JS_COUNT} compiled JS bundle file(s)."

# 3. Ensure no source maps (.map) are shipped in production bundle
MAP_COUNT="$(find "${DIST_DIR}" -type f -name '*.map' | wc -l | tr -d ' ')"
if [[ "${MAP_COUNT}" -gt 0 ]]; then
  echo "[FAIL] Found ${MAP_COUNT} sourcemap (.map) file(s) in '${DIST_DIR}'. Disable build.sourcemap in production."
  exit 1
fi
echo "[PASS] Zero sourcemap (.map) files in production output."

# 4. Scan compiled bundle for forbidden loopback URLs (Friday Incident Guard)
FORBIDDEN_URL_REGEX='http://localhost|https://localhost|localhost:8000|127\.0\.0\.1:8000'
if grep -RInE "${FORBIDDEN_URL_REGEX}" "${DIST_DIR}" >/dev/null 2>&1; then
  echo "[FAIL] Compiled bundle contains forbidden loopback URL reference:"
  grep -RInE "${FORBIDDEN_URL_REGEX}" "${DIST_DIR}" || true
  exit 1
fi
echo "[PASS] Zero localhost / 127.0.0.1 API URLs in compiled bundle."

# 5. Scan compiled bundle for server-only secrets & proprietary worker prompts
FORBIDDEN_SECRET_REGEX='SUPABASE_SERVICE_ROLE_KEY|DATABASE_URL|REDIS_PASSWORD|LOCAL_DEMO_JWT_SECRET|postgresql://|redis://|edxso-k12-storyboard-v3\.4-internal|INTERNAL_PEDAGOGICAL_SYSTEM_RUBRIC'
if grep -RInE "${FORBIDDEN_SECRET_REGEX}" "${DIST_DIR}" >/dev/null 2>&1; then
  echo "[FAIL] Compiled bundle contains server-only secret or proprietary prompt marker:"
  grep -RInE "${FORBIDDEN_SECRET_REGEX}" "${DIST_DIR}" || true
  exit 1
fi
echo "[PASS] Zero server secrets or proprietary workflow prompts in compiled bundle."

echo "=== [EDXSO ENV GUARD] All checks PASSED ==="
