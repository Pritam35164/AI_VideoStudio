'use strict';

const { config } = require('./config');
const { logger } = require('./logger');
const { metrics } = require('./metrics');
const { runProprietaryVideoWorkflow } = require('./pipeline/proprietaryWorkflow');

/**
 * Processes a single video-generation job with atomic credit finalization,
 * retry preservation (never double-deducting on retries), and terminal refund
 * + Dead Letter Queue (DLQ) routing when max attempts are exhausted.
 */
async function processVideoGenerationJob({
  jobData,
  attemptsMade = 0,
  maxAttempts = config.bullmqAttempts,
  store,
  dlqSink,
  sleepFn,
}) {
  const { jobId, userId, productId, adBrief, requestId } = jobData;
  const attemptNumber = attemptsMade + 1;
  const stopTimer = metrics.jobProcessingDurationSeconds.startTimer();

  const jobLog = logger.child({
    job_id: jobId,
    user_id: userId,
    request_id: requestId,
    attempt: attemptNumber,
    max_attempts: maxAttempts,
  });

  // 1. Atomic state transition to 'processing' (guarded against duplicate delivery)
  let currentJob;
  if (attemptsMade === 0) {
    currentJob = await store.markJobProcessing(jobId);
  } else {
    currentJob = await store.incrementJobAttempt(jobId);
  }

  // Duplicate delivery guard: if already completed or refunded, exit cleanly
  if (
    currentJob &&
    ['completed', 'failed', 'refunded', 'abandoned_refunded', 'enqueue_failed'].includes(
      currentJob.status
    )
  ) {
    jobLog.info(
      { current_status: currentJob.status },
      'Skipping duplicate delivery for already-terminal job'
    );
    stopTimer({ outcome: 'duplicate_skipped' });
    return { status: currentJob.status, duplicateSkipped: true };
  }

  try {
    jobLog.info('Starting server-side proprietary video workflow');

    const renderResult = await runProprietaryVideoWorkflow({
      jobId,
      userId,
      productId,
      adBrief,
      attemptNumber,
      sleepFn,
    });

    await store.uploadPrivateArtifact(
      renderResult.objectPath,
      renderResult.artifactPayload
    );

    const finalized = await store.finalizeJobSuccess({
      jobId,
      outputObjectPath: renderResult.objectPath,
      outputContentType: renderResult.contentType,
      requestId,
    });

    metrics.jobsProcessedTotal.inc({ outcome: 'completed' });
    stopTimer({ outcome: 'completed' });

    jobLog.info(
      {
        output_object_path: renderResult.objectPath,
        render_duration_ms: renderResult.renderDurationMs,
      },
      'Video generation completed and reserved credits settled'
    );

    return {
      status: finalized.status,
      outputObjectPath: renderResult.objectPath,
    };
  } catch (err) {
    const isRetryable = err.retryable !== false;
    const isExhausted = !isRetryable || attemptNumber >= maxAttempts;

    if (!isExhausted) {
      // Retryable failure: BullMQ will retry with exponential backoff.
      // CRITICAL INVARIANT: Do NOT reserve or deduct credits a second time.
      metrics.jobsProcessedTotal.inc({ outcome: 'retry_scheduled' });
      stopTimer({ outcome: 'retry_scheduled' });

      jobLog.warn(
        { err: err.message, next_attempt: attemptNumber + 1 },
        'Retryable worker error; preserving existing credit reservation for backoff retry'
      );
      throw err;
    }

    // Terminal failure: max attempts exhausted or non-retryable policy violation.
    // 1. Refund reserved credits atomically (unique (job_id, refund) blocks double refund)
    const sanitizedReason = String(
      err.message || 'Video generation failed after maximum retry attempts.'
    ).slice(0, 240);

    await store.refundJobCredits({
      jobId,
      terminalStatus: 'failed',
      reason: sanitizedReason,
      requestId,
    });

    // 2. Push diagnostic metadata to Dead Letter Queue (DLQ) for operator inspection
    if (dlqSink) {
      await dlqSink({
        jobId,
        userId,
        productId: productId || null,
        attempts: attemptNumber,
        maxAttempts,
        failureReason: sanitizedReason,
        requestId: requestId || null,
        failedAt: new Date().toISOString(),
      });
    }

    metrics.jobsProcessedTotal.inc({ outcome: 'failed_refunded' });
    stopTimer({ outcome: 'failed_refunded' });

    jobLog.error(
      { err: sanitizedReason },
      'Terminal job failure: reserved credits automatically refunded and job routed to DLQ'
    );

    throw err;
  }
}

module.exports = {
  processVideoGenerationJob,
};
