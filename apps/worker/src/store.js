'use strict';

const crypto = require('crypto');
const { Pool } = require('pg');
const { config } = require('./config');
const { logger } = require('./logger');
const { metrics } = require('./metrics');

const DEMO_STATE_REDIS_KEY = 'edxso:demo_state:v1';
const DEMO_LOCK_REDIS_KEY = 'edxso:demo_state:lock';

class WorkerStore {
  constructor(options = {}) {
    this.redis = options.redis || null;
    this.memoryState = options.memoryState || null;
    this.pgPool = null;
    this.backend = 'local_demo_memory';
    this.inProcessQueue = Promise.resolve();
  }

  async init() {
    if (config.hasLivePostgres) {
      this.pgPool = new Pool({
        connectionString: config.databaseUrl,
        max: 5,
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 5_000,
      });
      await this.pgPool.query('SELECT 1');
      this.backend = 'postgres';
      logger.info('WorkerStore connected to live PostgreSQL database');
      return;
    }

    if (this.redis) {
      this.backend = 'local_demo_redis';
      logger.info('WorkerStore connected to shared local_demo_redis store');
      return;
    }

    this.backend = 'local_demo_memory';
  }

  async _withDemoTransaction(mutatorFn) {
    const run = async () => {
      if (this.backend === 'local_demo_redis' && this.redis) {
        const lockToken = crypto.randomUUID();
        let acquired = false;
        for (let i = 0; i < 80; i += 1) {
          const ok = await this.redis.set(
            DEMO_LOCK_REDIS_KEY,
            lockToken,
            'PX',
            4000,
            'NX'
          );
          if (ok === 'OK') {
            acquired = true;
            break;
          }
          await new Promise((r) => setTimeout(r, 25));
        }
        if (!acquired) {
          throw new Error('demo_store_lock_timeout');
        }
        try {
          const raw = await this.redis.get(DEMO_STATE_REDIS_KEY);
          if (!raw) {
            throw new Error('demo_state_not_initialized');
          }
          const state = JSON.parse(raw);
          const result = await mutatorFn(state);
          await this.redis.set(DEMO_STATE_REDIS_KEY, JSON.stringify(state));
          return result;
        } finally {
          const current = await this.redis.get(DEMO_LOCK_REDIS_KEY);
          if (current === lockToken) {
            await this.redis.del(DEMO_LOCK_REDIS_KEY);
          }
        }
      }

      if (!this.memoryState) {
        throw new Error('memory_state_not_provided');
      }
      return mutatorFn(this.memoryState);
    };

    const next = this.inProcessQueue.then(run, run);
    this.inProcessQueue = next.catch(() => {});
    return next;
  }

  async markJobProcessing(jobId) {
    if (this.backend === 'postgres') {
      const { rows } = await this.pgPool.query(
        'SELECT * FROM public.mark_job_processing($1)',
        [jobId]
      );
      return rows[0];
    }

    return this._withDemoTransaction(async (state) => {
      const job = state.videoJobs[jobId];
      if (!job) throw new Error('job_not_found');
      if (job.status !== 'queued') {
        return { ...job };
      }
      const now = new Date().toISOString();
      job.status = 'processing';
      job.processing_started_at = now;
      job.attempts = (job.attempts || 0) + 1;
      job.updated_at = now;
      return { ...job };
    });
  }

  async incrementJobAttempt(jobId) {
    if (this.backend === 'postgres') {
      const { rows } = await this.pgPool.query(
        'SELECT * FROM public.increment_job_attempt($1)',
        [jobId]
      );
      return rows[0];
    }

    return this._withDemoTransaction(async (state) => {
      const job = state.videoJobs[jobId];
      if (!job) throw new Error('job_not_found');
      if (job.status === 'processing') {
        job.attempts = (job.attempts || 0) + 1;
        job.updated_at = new Date().toISOString();
      }
      return { ...job };
    });
  }

  async uploadPrivateArtifact(objectPath, artifactPayload) {
    if (config.hasLiveSupabaseRest) {
      const bodyBytes = Buffer.from(JSON.stringify(artifactPayload, null, 2), 'utf8');
      const res = await fetch(
        `${config.supabaseUrl}/storage/v1/object/${config.generatedVideosBucket}/${objectPath}`,
        {
          method: 'POST',
          headers: {
            apikey: config.supabaseServiceRoleKey,
            Authorization: `Bearer ${config.supabaseServiceRoleKey}`,
            'Content-Type': 'application/json',
            'x-upsert': 'true',
          },
          body: bodyBytes,
        }
      );
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`private_storage_upload_failed:${res.status}:${text.slice(0, 120)}`);
      }
      return;
    }

    await this._withDemoTransaction(async (state) => {
      state.storageObjects = state.storageObjects || {};
      state.storageObjects[objectPath] = artifactPayload;
    });
  }

  async finalizeJobSuccess({
    jobId,
    outputObjectPath,
    outputContentType = 'video/mp4',
    requestId,
  }) {
    if (this.backend === 'postgres') {
      const { rows } = await this.pgPool.query(
        'SELECT * FROM public.finalize_job_success($1, $2, $3, $4)',
        [jobId, outputObjectPath, outputContentType, requestId || null]
      );
      return rows[0];
    }

    return this._withDemoTransaction(async (state) => {
      const job = state.videoJobs[jobId];
      if (!job) throw new Error('job_not_found');
      if (job.status === 'completed') return { ...job };
      if (!['queued', 'processing'].includes(job.status)) {
        throw new Error('job_not_finalizable');
      }

      const existingFinalize = state.creditLedger.find(
        (l) => l.job_id === jobId && l.entry_type === 'finalize'
      );
      const now = new Date().toISOString();

      if (!existingFinalize) {
        const acct = state.creditAccounts[job.user_id];
        if (!acct || acct.reserved_balance < job.reserved_credits) {
          throw new Error('reserved_balance_underflow');
        }
        acct.reserved_balance -= job.reserved_credits;
        acct.updated_at = now;

        state.creditLedger.push({
          id: crypto.randomUUID(),
          user_id: job.user_id,
          job_id: job.id,
          entry_type: 'finalize',
          delta: 0,
          balance_after: acct.available_balance,
          reserved_after: acct.reserved_balance,
          reason: 'finalize settled generation debit',
          request_id: requestId || null,
          created_at: now,
        });
      }

      job.status = 'completed';
      job.completed_at = now;
      job.output_object_path = outputObjectPath;
      job.output_content_type = outputContentType;
      job.failure_reason = null;
      job.updated_at = now;

      return { ...job };
    });
  }

  async refundJobCredits({
    jobId,
    terminalStatus = 'failed',
    reason,
    requestId,
  }) {
    if (this.backend === 'postgres') {
      const { rows } = await this.pgPool.query(
        'SELECT * FROM public.refund_job_credits($1, $2::public.job_status, $3, $4)',
        [jobId, terminalStatus, reason, requestId || null]
      );
      return rows[0];
    }

    return this._withDemoTransaction(async (state) => {
      const job = state.videoJobs[jobId];
      if (!job) throw new Error('job_not_found');
      if (job.status === 'completed') {
        throw new Error('completed_job_cannot_be_refunded');
      }

      const existingFinalize = state.creditLedger.find(
        (l) => l.job_id === jobId && l.entry_type === 'finalize'
      );
      if (existingFinalize) {
        throw new Error('finalized_job_cannot_be_refunded');
      }

      const sanitizedReason = String(reason || 'generation failed').slice(0, 500);
      const existingRefund = state.creditLedger.find(
        (l) => l.job_id === jobId && l.entry_type === 'refund'
      );
      const now = new Date().toISOString();

      if (!existingRefund) {
        const acct = state.creditAccounts[job.user_id];
        if (acct) {
          if (acct.reserved_balance >= job.reserved_credits) {
            acct.reserved_balance -= job.reserved_credits;
            acct.available_balance += job.reserved_credits;
          } else {
            acct.available_balance += job.reserved_credits;
          }
          acct.updated_at = now;

          state.creditLedger.push({
            id: crypto.randomUUID(),
            user_id: job.user_id,
            job_id: job.id,
            entry_type: 'refund',
            delta: job.reserved_credits,
            balance_after: acct.available_balance,
            reserved_after: acct.reserved_balance,
            reason: `refund: ${sanitizedReason}`.slice(0, 240),
            request_id: requestId || null,
            created_at: now,
          });
        }
      }

      job.status = terminalStatus;
      job.failed_at = job.failed_at || now;
      job.refunded_at = now;
      job.failure_reason = sanitizedReason;
      job.updated_at = now;

      return { ...job };
    });
  }

  async reconcileStaleJobs({
    ttlMinutes = config.jobStaleTtlMinutes,
    requestId = 'worker-scheduled-sweeper',
    isJobActiveFn,
  } = {}) {
    if (this.backend === 'postgres') {
      const { rows } = await this.pgPool.query(
        'SELECT public.reconcile_stale_jobs($1, $2) AS result',
        [ttlMinutes, requestId]
      );
      const summary = rows[0].result;
      metrics.staleReservedJobsGauge.set(0);
      return summary;
    }

    return this._withDemoTransaction(async (state) => {
      const cutoffMs = Date.now() - ttlMinutes * 60 * 1000;
      let refundedCount = 0;

      for (const job of Object.values(state.videoJobs)) {
        if (!['queued', 'processing'].includes(job.status)) continue;
        if (new Date(job.updated_at).getTime() >= cutoffMs) continue;

        if (isJobActiveFn) {
          const active = await isJobActiveFn(job.id);
          if (active) continue;
        }

        const existingRefund = state.creditLedger.find(
          (l) => l.job_id === job.id && l.entry_type === 'refund'
        );
        const now = new Date().toISOString();

        if (!existingRefund) {
          const acct = state.creditAccounts[job.user_id];
          if (acct) {
            if (acct.reserved_balance >= job.reserved_credits) {
              acct.reserved_balance -= job.reserved_credits;
              acct.available_balance += job.reserved_credits;
            } else {
              acct.available_balance += job.reserved_credits;
            }
            acct.updated_at = now;

            state.creditLedger.push({
              id: crypto.randomUUID(),
              user_id: job.user_id,
              job_id: job.id,
              entry_type: 'refund',
              delta: job.reserved_credits,
              balance_after: acct.available_balance,
              reserved_after: acct.reserved_balance,
              reason: 'refund: stale job reconciled after TTL',
              request_id: requestId,
              created_at: now,
            });
          }
        }

        job.status = 'abandoned_refunded';
        job.failed_at = job.failed_at || now;
        job.refunded_at = now;
        job.failure_reason = 'stale job reconciled after TTL';
        job.updated_at = now;
        refundedCount += 1;
      }

      metrics.staleReservedJobsGauge.set(0);
      return {
        refunded_count: refundedCount,
        ttl_minutes: ttlMinutes,
        cutoff: new Date(cutoffMs).toISOString(),
      };
    });
  }

  async close() {
    if (this.pgPool) {
      await this.pgPool.end();
    }
  }
}

module.exports = { WorkerStore };
