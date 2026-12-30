'use strict';

const { Queue } = require('bullmq');
const IORedis = require('ioredis');
const { config } = require('./config');
const { logger } = require('./logger');
const { metrics } = require('./metrics');

const WORKER_HEARTBEAT_KEY = 'edxso:worker:heartbeat';

function buildRedisConnectionOptions() {
  const opts = {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: true,
    connectTimeout: 4000,
  };
  if (config.redisPassword) {
    opts.password = config.redisPassword;
  }
  return opts;
}

class QueueService {
  constructor(options = {}) {
    this.mode = options.mode || process.env.QUEUE_MODE || 'bullmq';
    this.redis = null;
    this.videoQueue = null;
    this.dlqQueue = null;
    this.memoryJobs = new Map();
    this.memoryDlq = [];
    this.forceEnqueueFailure = false;
    this.onMemoryJobEnqueued = null;
  }

  async init() {
    if (this.mode === 'memory') {
      logger.info({ mode: 'memory' }, 'QueueService initialized in memory mode');
      return;
    }

    this.redis = new IORedis(config.redisUrl, buildRedisConnectionOptions());
    this.redis.on('error', (err) => {
      logger.warn({ err: err.message }, 'Redis connection warning');
    });

    try {
      await this.redis.connect();
    } catch (err) {
      if (config.nodeEnv !== 'production') {
        logger.warn(
          { err: err.message },
          'Redis unavailable locally; falling back to in-process memory queue for local demo'
        );
        try {
          this.redis.disconnect();
        } catch {
          // ignore
        }
        this.redis = null;
        this.mode = 'memory';
        return;
      }
      throw err;
    }

    this.videoQueue = new Queue(config.queueName, {
      connection: this.redis,
      defaultJobOptions: {
        attempts: config.bullmqAttempts,
        backoff: {
          type: 'exponential',
          delay: 3000,
        },
        removeOnComplete: { count: 200 },
        removeOnFail: { count: 500 },
      },
    });

    this.dlqQueue = new Queue(config.dlqName, {
      connection: this.redis,
    });

    logger.info(
      { queueName: config.queueName, dlqName: config.dlqName },
      'BullMQ producer initialized'
    );
  }

  async ping() {
    if (this.mode === 'memory') return true;
    if (!this.redis) return false;
    try {
      const pong = await this.redis.ping();
      return pong === 'PONG';
    } catch {
      return false;
    }
  }

  async enqueueVideoJob(payload) {
    if (this.forceEnqueueFailure) {
      throw new Error('simulated_redis_enqueue_failure');
    }

    const jobData = {
      jobId: payload.jobId,
      userId: payload.userId,
      productId: payload.productId || null,
      adBrief: payload.adBrief || '',
      reservedCredits: payload.reservedCredits,
      requestId: payload.requestId,
      enqueuedAt: new Date().toISOString(),
    };

    if (this.mode === 'memory') {
      this.memoryJobs.set(payload.jobId, {
        id: payload.jobId,
        data: jobData,
        state: 'waiting',
      });
      await this.refreshMetrics();
      if (typeof this.onMemoryJobEnqueued === 'function') {
        this.onMemoryJobEnqueued(jobData);
      }
      return { bullmqJobId: payload.jobId };
    }

    if (!this.videoQueue) {
      throw new Error('queue_not_initialized');
    }

    const job = await this.videoQueue.add('render-video-ad', jobData, {
      jobId: payload.jobId,
      attempts: config.bullmqAttempts,
      backoff: {
        type: 'exponential',
        delay: 3000,
      },
    });

    await this.refreshMetrics();
    return { bullmqJobId: String(job.id) };
  }

  async isJobActiveInQueue(jobId) {
    if (this.mode === 'memory') {
      const entry = this.memoryJobs.get(jobId);
      return Boolean(entry && entry.state === 'active');
    }
    if (!this.videoQueue) return false;
    try {
      const job = await this.videoQueue.getJob(jobId);
      if (!job) return false;
      const state = await job.getState();
      return state === 'active';
    } catch {
      return false;
    }
  }

  async getQueueSummary() {
    if (this.mode === 'memory') {
      let waiting = 0;
      let active = 0;
      let failed = 0;
      let completed = 0;
      for (const j of this.memoryJobs.values()) {
        if (j.state === 'waiting') waiting += 1;
        else if (j.state === 'active') active += 1;
        else if (j.state === 'failed') failed += 1;
        else if (j.state === 'completed') completed += 1;
      }
      return {
        waiting,
        active,
        failed,
        completed,
        dlq: this.memoryDlq.length,
        workerLastHeartbeatEpochSec: Math.floor(Date.now() / 1000),
      };
    }

    if (!this.videoQueue) {
      return {
        waiting: 0,
        active: 0,
        failed: 0,
        completed: 0,
        dlq: 0,
        workerLastHeartbeatEpochSec: 0,
      };
    }

    const [counts, dlqCounts, rawHb] = await Promise.all([
      this.videoQueue.getJobCounts('waiting', 'active', 'failed', 'completed', 'delayed'),
      this.dlqQueue
        ? this.dlqQueue.getJobCounts('waiting', 'active', 'failed', 'completed')
        : Promise.resolve({ waiting: 0, active: 0, failed: 0, completed: 0 }),
      this.redis ? this.redis.get(WORKER_HEARTBEAT_KEY) : Promise.resolve(null),
    ]);

    const waiting = (counts.waiting || 0) + (counts.delayed || 0);
    const active = counts.active || 0;
    const failed = counts.failed || 0;
    const completed = counts.completed || 0;
    const dlq =
      (dlqCounts.waiting || 0) +
      (dlqCounts.active || 0) +
      (dlqCounts.failed || 0) +
      (dlqCounts.completed || 0);
    const workerLastHeartbeatEpochSec = rawHb ? Number(rawHb) || 0 : 0;

    return {
      waiting,
      active,
      failed,
      completed,
      dlq,
      workerLastHeartbeatEpochSec,
    };
  }

  async refreshMetrics() {
    try {
      const summary = await this.getQueueSummary();
      metrics.bullmqQueueWaiting.set(summary.waiting);
      metrics.bullmqQueueActive.set(summary.active);
      metrics.bullmqQueueFailed.set(summary.failed);
      metrics.bullmqDlqJobs.set(summary.dlq);
      if (summary.workerLastHeartbeatEpochSec > 0) {
        metrics.workerLastHeartbeatTimestampSeconds.set(
          summary.workerLastHeartbeatEpochSec
        );
      }
      return summary;
    } catch (err) {
      logger.warn({ err: err.message }, 'Failed to refresh BullMQ metrics');
      return null;
    }
  }

  async close() {
    if (this.videoQueue) await this.videoQueue.close();
    if (this.dlqQueue) await this.dlqQueue.close();
    if (this.redis) await this.redis.quit();
  }
}

module.exports = {
  QueueService,
  WORKER_HEARTBEAT_KEY,
};
