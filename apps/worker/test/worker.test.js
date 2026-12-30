'use strict';

process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
process.env.WORKER_SLEEP_MIN_MS = '5';
process.env.WORKER_SLEEP_MAX_MS = '10';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { WorkerStore } = require('../src/store');
const { processVideoGenerationJob } = require('../src/processor');

function buildSharedMemoryState() {
  const userId = '11111111-1111-4111-8111-111111111111';
  const now = new Date().toISOString();
  return {
    userId,
    state: {
      profiles: {
        [userId]: {
          id: userId,
          email: 'user.a@example.test',
          display_name: 'Synthetic User A',
          role: 'user',
        },
      },
      creditAccounts: {
        [userId]: {
          user_id: userId,
          available_balance: 90,
          reserved_balance: 10,
          updated_at: now,
        },
      },
      creditLedger: [
        {
          id: crypto.randomUUID(),
          user_id: userId,
          job_id: null,
          entry_type: 'grant',
          delta: 100,
          balance_after: 100,
          reserved_after: 0,
          reason: 'seed grant',
          created_at: now,
        },
      ],
      videoJobs: {},
      storageObjects: {},
    },
  };
}

function seedQueuedJob(state, userId, adBrief, updatedAtIso = new Date().toISOString()) {
  const jobId = crypto.randomUUID();
  state.videoJobs[jobId] = {
    id: jobId,
    user_id: userId,
    product_id: null,
    idempotency_key: `idem-${jobId}`,
    status: 'queued',
    reserved_credits: 10,
    attempts: 0,
    max_attempts: 3,
    request_id: 'req-test',
    ad_brief: adBrief,
    failure_reason: null,
    output_object_path: null,
    output_content_type: null,
    queued_at: updatedAtIso,
    updated_at: updatedAtIso,
  };
  state.creditLedger.push({
    id: crypto.randomUUID(),
    user_id: userId,
    job_id: jobId,
    entry_type: 'reserve',
    delta: -10,
    balance_after: state.creditAccounts[userId].available_balance,
    reserved_after: state.creditAccounts[userId].reserved_balance,
    reason: 'reserve credits for video generation',
    created_at: updatedAtIso,
  });
  return jobId;
}

test('successful worker run settles reserved credits without double deduction and writes private artifact', async () => {
  const { userId, state } = buildSharedMemoryState();
  const jobId = seedQueuedJob(
    state,
    userId,
    'Show classroom fraction kit with warm lighting.'
  );

  const store = new WorkerStore({ memoryState: state });
  await store.init();

  const result = await processVideoGenerationJob({
    jobData: {
      jobId,
      userId,
      productId: null,
      adBrief: state.videoJobs[jobId].ad_brief,
      requestId: 'req-1',
    },
    attemptsMade: 0,
    maxAttempts: 3,
    store,
    sleepFn: async () => {},
  });

  assert.equal(result.status, 'completed');
  assert.ok(result.outputObjectPath.endsWith('.mp4'));
  assert.equal(state.creditAccounts[userId].available_balance, 90);
  assert.equal(state.creditAccounts[userId].reserved_balance, 0);

  const finalizeEntries = state.creditLedger.filter(
    (l) => l.job_id === jobId && l.entry_type === 'finalize'
  );
  assert.equal(finalizeEntries.length, 1);
  assert.equal(finalizeEntries[0].delta, 0);
  assert.ok(state.storageObjects[result.outputObjectPath]);
});

test('transient failure retries without second deduction and succeeds on retry', async () => {
  const { userId, state } = buildSharedMemoryState();
  const jobId = seedQueuedJob(
    state,
    userId,
    'Classroom science goggles [SIMULATE_TRANSIENT_ONCE]'
  );

  const store = new WorkerStore({ memoryState: state });
  await store.init();

  // Attempt 1 fails transiently
  await assert.rejects(() =>
    processVideoGenerationJob({
      jobData: {
        jobId,
        userId,
        productId: null,
        adBrief: state.videoJobs[jobId].ad_brief,
        requestId: 'req-transient',
      },
      attemptsMade: 0,
      maxAttempts: 3,
      store,
      sleepFn: async () => {},
    })
  );

  // Credits remain reserved (no second deduction, no premature refund)
  assert.equal(state.creditAccounts[userId].available_balance, 90);
  assert.equal(state.creditAccounts[userId].reserved_balance, 10);
  assert.equal(state.videoJobs[jobId].status, 'processing');

  // Attempt 2 succeeds
  const attempt2 = await processVideoGenerationJob({
    jobData: {
      jobId,
      userId,
      productId: null,
      adBrief: state.videoJobs[jobId].ad_brief,
      requestId: 'req-transient',
    },
    attemptsMade: 1,
    maxAttempts: 3,
    store,
    sleepFn: async () => {},
  });

  assert.equal(attempt2.status, 'completed');
  assert.equal(state.creditAccounts[userId].available_balance, 90);
  assert.equal(state.creditAccounts[userId].reserved_balance, 0);
});

test('terminal failure routes to DLQ and refunds reserved credits exactly once', async () => {
  const { userId, state } = buildSharedMemoryState();
  const jobId = seedQueuedJob(
    state,
    userId,
    'Classroom video [SIMULATE_TERMINAL_FAILURE]'
  );

  const store = new WorkerStore({ memoryState: state });
  await store.init();
  const dlqRecords = [];

  await assert.rejects(() =>
    processVideoGenerationJob({
      jobData: {
        jobId,
        userId,
        productId: null,
        adBrief: state.videoJobs[jobId].ad_brief,
        requestId: 'req-terminal',
      },
      attemptsMade: 2, // 3rd and final attempt
      maxAttempts: 3,
      store,
      dlqSink: async (record) => dlqRecords.push(record),
      sleepFn: async () => {},
    })
  );

  assert.equal(state.videoJobs[jobId].status, 'failed');
  assert.equal(state.creditAccounts[userId].available_balance, 100);
  assert.equal(state.creditAccounts[userId].reserved_balance, 0);
  assert.equal(dlqRecords.length, 1);
  assert.equal(dlqRecords[0].jobId, jobId);

  // Calling refundJobCredits a second time is idempotent and does not double-refund
  await store.refundJobCredits({
    jobId,
    terminalStatus: 'failed',
    reason: 'duplicate refund attempt',
  });
  assert.equal(state.creditAccounts[userId].available_balance, 100);
  const refundRows = state.creditLedger.filter(
    (l) => l.job_id === jobId && l.entry_type === 'refund'
  );
  assert.equal(refundRows.length, 1);
});

test('scheduled reconciliation sweeper refunds abandoned queued/processing jobs past TTL', async () => {
  const { userId, state } = buildSharedMemoryState();
  const staleIso = new Date(Date.now() - 25 * 60 * 1000).toISOString();
  const staleJobId = seedQueuedJob(
    state,
    userId,
    'Stale classroom ad brief',
    staleIso
  );

  const store = new WorkerStore({ memoryState: state });
  await store.init();

  const summary = await store.reconcileStaleJobs({
    ttlMinutes: 10,
    isJobActiveFn: async () => false,
  });

  assert.equal(summary.refunded_count, 1);
  assert.equal(state.videoJobs[staleJobId].status, 'abandoned_refunded');
  assert.equal(state.creditAccounts[userId].available_balance, 100);
  assert.equal(state.creditAccounts[userId].reserved_balance, 0);
});
