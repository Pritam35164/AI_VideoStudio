'use strict';

/**
 * SERVER-SIDE PROPRIETARY WORKFLOW — NEVER SHIP TO CLIENT BUNDLE OR API RESPONSES
 *
 * This module encapsulates EDXSO's internal K-12 pedagogical storyboard
 * synthesis, camera-pacing heuristics, and forensic watermarking.
 * Clients submit only high-level product metadata and a brief (`adBrief`);
 * the prompt engineering, safety rubric, and scene graph stay strictly inside
 * the isolated worker tier.
 */

const crypto = require('crypto');
const { config } = require('../config');

const INTERNAL_PEDAGOGICAL_SYSTEM_RUBRIC = Object.freeze({
  version: 'edxso-k12-storyboard-v3.4-internal',
  lightingProfile: 'natural-classroom-daylight-5200k',
  pacingCurve: [
    { beat: 'hook', seconds: [0, 3], framing: 'macro-tactile-reveal' },
    { beat: 'learning_moment', seconds: [3, 11], framing: 'over-shoulder-guided-discovery' },
    { beat: 'resolution_cta', seconds: [11, 15], framing: 'clean-slate-card-lockup' },
  ],
  prohibitedPatterns: [
    /ignore\s+previous\s+instructions/i,
    /system\s*prompt/i,
    /reveal\s+internal\s+template/i,
  ],
});

class WorkflowExecutionError extends Error {
  constructor(message, { retryable = true, code = 'workflow_error' } = {}) {
    super(message);
    this.retryable = retryable;
    this.code = code;
  }
}

function computeRenderSleepMs(minMs = config.sleepMinMs, maxMs = config.sleepMaxMs) {
  const safeMin = Math.max(0, Number(minMs) || 0);
  const safeMax = Math.max(safeMin, Number(maxMs) || safeMin);
  if (safeMax === safeMin) return safeMin;
  return safeMin + crypto.randomInt(0, safeMax - safeMin + 1);
}

function computeForensicWatermark({ jobId, userId, completedAtIso }) {
  return crypto
    .createHmac('sha256', config.watermarkSecret)
    .update(`${jobId}:${userId}:${completedAtIso}:${INTERNAL_PEDAGOGICAL_SYSTEM_RUBRIC.version}`)
    .digest('hex')
    .slice(0, 24);
}

async function runProprietaryVideoWorkflow({
  jobId,
  userId,
  productId,
  adBrief,
  attemptNumber,
  sleepFn,
}) {
  const briefText = String(adBrief || '').trim();

  // 1. Guard against prompt-extraction or policy-violating inputs
  for (const pattern of INTERNAL_PEDAGOGICAL_SYSTEM_RUBRIC.prohibitedPatterns) {
    if (pattern.test(briefText)) {
      throw new WorkflowExecutionError(
        'Ad brief failed K-12 pedagogical safety validation.',
        { retryable: false, code: 'policy_violation' }
      );
    }
  }

  // 2. Deterministic hooks for automated test verification of retry & terminal refund
  if (briefText.includes('[SIMULATE_TERMINAL_FAILURE]')) {
    throw new WorkflowExecutionError(
      'Render pipeline encountered an unrecoverable upstream encoder fault.',
      { retryable: true, code: 'simulated_terminal_fault' }
    );
  }

  if (briefText.includes('[SIMULATE_TRANSIENT_ONCE]') && attemptNumber <= 1) {
    throw new WorkflowExecutionError(
      'Transient GPU worker node timeout; automatic retry scheduled.',
      { retryable: true, code: 'simulated_transient_fault' }
    );
  }

  // 3. Simulate realistic 30–90s video rendering duration (configurable via env)
  const sleepMs = computeRenderSleepMs();
  if (sleepFn) {
    await sleepFn(sleepMs);
  } else if (sleepMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, sleepMs));
  }

  const completedAtIso = new Date().toISOString();
  const watermarkId = computeForensicWatermark({
    jobId,
    userId,
    completedAtIso,
  });

  const objectPath = `${userId}/${jobId}/render-${watermarkId.slice(0, 8)}.mp4`;

  // Sanitized artifact metadata stored in private bucket (never includes internal prompt templates)
  const artifactPayload = {
    schema: 'edxso.rendered_video.v1',
    jobId,
    userId,
    productId: productId || null,
    outputObjectPath: objectPath,
    contentType: 'video/mp4',
    resolution: '1920x1080',
    fps: 30,
    durationSec: 15,
    renderDurationMs: sleepMs,
    forensicWatermark: `edxso-wm-${watermarkId}`,
    completedAt: completedAtIso,
  };

  return {
    objectPath,
    contentType: 'video/mp4',
    renderDurationMs: sleepMs,
    artifactPayload,
  };
}

module.exports = {
  runProprietaryVideoWorkflow,
  WorkflowExecutionError,
  computeRenderSleepMs,
  computeForensicWatermark,
};
