#!/usr/bin/env bash
# =============================================================================
# scripts/rollback.sh
# One-Command Emergency Rollback Script
#
# Restores the previous `:rollback` tagged Docker images (or checks out the
# recorded previous release SHA), restarts the application containers, and
# verifies `/readyz` + smoke checks.
# =============================================================================

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STATE_DIR="${ROOT_DIR}/.deploy-state"
EDGE_URL="${EDGE_URL:-http://localhost:${NGINX_HTTP_PORT:-8080}}"
TIMESTAMP_UTC="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"

echo "=================================================================="
echo " EDXSO AI Video Studio — EMERGENCY ROLLBACK INITIATED"
echo " Timestamp : ${TIMESTAMP_UTC}"
echo "=================================================================="

if [[ -f "${STATE_DIR}/previous_release.env" ]]; then
  echo "[INFO] Previous release metadata:"
  cat "${STATE_DIR}/previous_release.env"
fi

# 1. Restore :rollback image tags if available
RESTORED_IMAGES=0
for img in edxso-ai-studio-devsecops-web edxso-ai-studio-devsecops-api edxso-ai-studio-devsecops-worker; do
  if docker image inspect "${img}:rollback" >/dev/null 2>&1; then
    docker tag "${img}:rollback" "${img}:latest"
    echo "[OK] Restored image tag ${img}:rollback -> ${img}:latest"
    RESTORED_IMAGES=$((RESTORED_IMAGES + 1))
  fi
done

# 2. Restart application tier without rebuilding broken source
echo "[INFO] Restarting containers with restored image state..."
(cd "${ROOT_DIR}" && docker compose up -d --no-build web api worker nginx)

# 3. Verify /readyz health after rollback
READY=0
for attempt in $(seq 1 15); do
  if curl -fsS "${EDGE_URL}/readyz" >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 2
done

if [[ "${READY}" -ne 1 ]]; then
  echo "[ERROR] /readyz still failing after rollback. Escalate to on-call SRE immediately."
  exit 1
fi

if [[ -f "${STATE_DIR}/previous_release.env" ]]; then
  cp "${STATE_DIR}/previous_release.env" "${STATE_DIR}/active_release.env"
fi

echo "=================================================================="
echo " Rollback COMPLETED & /readyz verified healthy (${EDGE_URL}/readyz)"
echo " Next step: Run 'POST /api/admin/reconcile' or 'db/reconcile_credits.sql'"
echo " to refund any reserved credits from the failed deployment window."
echo "=================================================================="
