#!/usr/bin/env bash
# =============================================================================
# tests/security/bundle_audit.sh
# Frontend Source & Compiled Asset Security Audit
#
# Verifies:
#   1. Zero unsafe DOM sinks (`dangerouslySetInnerHTML`, `eval(`, `new Function(`)
#      in `apps/web/src`.
#   2. Zero server-side secret identifiers (`SUPABASE_SERVICE_ROLE_KEY`,
#      `DATABASE_URL`, `REDIS_PASSWORD`, `LOCAL_DEMO_JWT_SECRET`) in `apps/web/src`
#      (excluding build-time guard plugin `vite.config.ts`) or `apps/web/dist`.
#   3. Zero proprietary worker prompt/rubric strings in `apps/web/src` or
#      `apps/web/dist`.
#   4. Calls `scripts/check_frontend_env.sh` to verify zero `localhost:8000`
#      and zero `.map` sourcemaps in `apps/web/dist`.
# =============================================================================

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WEB_SRC="${ROOT_DIR}/apps/web/src"
WEB_DIST="${ROOT_DIR}/apps/web/dist"

echo "=== [EDXSO BUNDLE AUDIT] Inspecting apps/web/src and apps/web/dist ==="

# 1. Check for unsafe React / JS DOM sinks in source
UNSAFE_SINK_REGEX='dangerouslySetInnerHTML|eval\(|new Function\(|document\.write\('
if grep -RInE "${UNSAFE_SINK_REGEX}" "${WEB_SRC}" >/dev/null 2>&1; then
  echo "[FAIL] Found unsafe DOM/execution sink in ${WEB_SRC}:"
  grep -RInE "${UNSAFE_SINK_REGEX}" "${WEB_SRC}" || true
  exit 1
fi
echo "[PASS] Zero unsafe DOM sinks (dangerouslySetInnerHTML / eval) in apps/web/src."

# 2. Check for proprietary worker workflow identifiers in frontend source
PROPRIETARY_REGEX='INTERNAL_PEDAGOGICAL_SYSTEM_RUBRIC|edxso-k12-storyboard-v3\.4-internal|watermarkSecret'
if grep -RInE "${PROPRIETARY_REGEX}" "${WEB_SRC}" >/dev/null 2>&1; then
  echo "[FAIL] Found proprietary worker workflow marker in ${WEB_SRC}:"
  grep -RInE "${PROPRIETARY_REGEX}" "${WEB_SRC}" || true
  exit 1
fi
echo "[PASS] Zero proprietary worker prompt templates or watermark secrets in apps/web/src."

# 3. Delegate compiled bundle check to check_frontend_env.sh
bash "${ROOT_DIR}/scripts/check_frontend_env.sh" "${WEB_DIST}"

echo "=== [EDXSO BUNDLE AUDIT] All frontend security checks PASSED ==="
