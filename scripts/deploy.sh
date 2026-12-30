#!/usr/bin/env bash
# =============================================================================
# scripts/deploy.sh
# Controlled Production/Staging Deployment Script with Pre-Flight Security Gates
#
# Prevents the Friday 10:05 IST incident by enforcing:
#   1. Clean git SHA / image tag recording into `.deploy-state/` for 1-command rollback
#   2. Frontend build + `scripts/check_frontend_env.sh` (blocks localhost:8000)
#   3. Automated API & Worker unit tests (`npm test`)
#   4. Docker Compose rolling build & startup
#   5. Post-deploy smoke verification (`tests/smoke/verify_api_url.sh` + `/readyz`)
#      with automatic rollback if smoke checks fail!
# =============================================================================

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STATE_DIR="${ROOT_DIR}/.deploy-state"
mkdir -p "${STATE_DIR}"

EDGE_URL="${EDGE_URL:-http://localhost:${NGINX_HTTP_PORT:-8080}}"
CURRENT_SHA="$(git -C "${ROOT_DIR}" rev-parse --short HEAD 2>/dev/null || echo "uncommitted-$(date +%s)")"
TIMESTAMP_UTC="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"

echo "=================================================================="
echo " EDXSO AI Video Studio — Controlled Deployment"
echo " Target SHA : ${CURRENT_SHA}"
echo " Timestamp  : ${TIMESTAMP_UTC}"
echo " Edge URL   : ${EDGE_URL}"
echo "=================================================================="

# 1. Record previous known-good SHA if present
if [[ -f "${STATE_DIR}/active_release.env" ]]; then
  cp "${STATE_DIR}/active_release.env" "${STATE_DIR}/previous_release.env"
  echo "[1/5] Saved previous release state to .deploy-state/previous_release.env"
else
  echo "[1/5] No prior release state found; initializing first tracked release."
fi

# 2. Run API & Worker automated unit tests
echo "[2/5] Running API and Worker automated tests..."
(cd "${ROOT_DIR}" && npm test)

# 3. Build web bundle and run Frontend Env Security Gate
echo "[3/5] Building apps/web and running check_frontend_env.sh..."
(cd "${ROOT_DIR}/apps/web" && npm run build)
"${ROOT_DIR}/scripts/check_frontend_env.sh" "${ROOT_DIR}/apps/web/dist"

# 4. Tag current images (if running) as :rollback before rebuilding
for img in edxso-ai-studio-devsecops-web edxso-ai-studio-devsecops-api edxso-ai-studio-devsecops-worker; do
  if docker image inspect "${img}:latest" >/dev/null 2>&1; then
    docker tag "${img}:latest" "${img}:rollback" || true
  fi
done

echo "[4/5] Starting Docker Compose stack..."
(cd "${ROOT_DIR}" && docker compose up -d --build)

# 5. Post-deploy readiness & smoke check (auto-rollback on failure)
echo "[5/5] Waiting for edge /readyz and running post-deploy smoke check..."
READY=0
for attempt in $(seq 1 20); do
  if curl -fsS "${EDGE_URL}/readyz" >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 2
done

if [[ "${READY}" -ne 1 ]]; then
  echo "[CRITICAL] Edge /readyz failed after 40s. Triggering automatic rollback..."
  "${ROOT_DIR}/scripts/rollback.sh"
  exit 1
fi

if [[ -x "${ROOT_DIR}/tests/smoke/verify_api_url.sh" ]]; then
  if ! "${ROOT_DIR}/tests/smoke/verify_api_url.sh" "${EDGE_URL}"; then
    echo "[CRITICAL] Post-deploy smoke test failed! Triggering automatic rollback..."
    "${ROOT_DIR}/scripts/rollback.sh"
    exit 1
  fi
fi

cat > "${STATE_DIR}/active_release.env" <<EOF
RELEASE_SHA=${CURRENT_SHA}
DEPLOYED_AT_UTC=${TIMESTAMP_UTC}
EDGE_URL=${EDGE_URL}
EOF

echo "=================================================================="
echo " Deployment SUCCEEDED (${CURRENT_SHA} at ${TIMESTAMP_UTC})"
echo "=================================================================="
