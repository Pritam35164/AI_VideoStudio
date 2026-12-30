'use strict';

const http = require('http');
const { Worker, Queue } = require('bullmq');
const IORedis = require('ioredis');
const { config } = require('./config');
const { logger } = require('./logger');
const { register, metrics } = require('./metrics');
const { WorkerStore } = require('./store');
const { processVideoGenerationJob } = require('./processor');

const WORKER_HEARTBEAT_KEY = 'edxso:worker:heartbeat';

function buildRedisOptions() {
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

async function startWorker() {
  const redis = new IORedis(config.redisUrl, buildRedisOptions());
  redis.on('error', (err) => {
    logger.warn({ err: err.message }, 'Worker Redis connection warning');
  });
  await redis.connect();

  const store = new WorkerStore({ redis });
  await store.init();

  const videoQueue = new Queue(config.queueName, { connection: redis });
  const dlqQueue = new Queue(config.dlqName, { connection: redis });

  const worker = new Worker(
    config.queueName,
    async (bullJob) => {
      const maxAttempts = bullJob.opts?.attempts || config.bullmqAttempts;
      return processVideoGenerationJob({
        jobData: bullJob.data,
        attemptsMade: bullJob.attemptsMade,
        maxAttempts,
        store,
        dlqSink: async (dlqRecord) => {
          await dlqQueue.add('dlq-failed-video-job', dlqRecord, {
            jobId: `dlq:${dlqRecord.jobId}`,
            removeOnComplete: { count: 500 },
          });
        },
      });
    },
    {
      connection: redis,
      concurrency: config.concurrency,
    }
  );

  worker.on('completed', (job) => {
    logger.info({ job_id: job.id }, 'BullMQ worker marked job completed');
  });

  worker.on('failed', (job, err) => {
    logger.warn(
      {
        job_id: job?.id,
        attempts_made: job?.attemptsMade,
        err: err.message,
      },
      'BullMQ worker job attempt failed'
    );
  });

  // Heartbeat + Queue Metrics Collector Loop (every 10s)
  async function updateHeartbeatAndQueueMetrics() {
    try {
      const nowEpochSec = Math.floor(Date.now() / 1000);
      metrics.workerLastHeartbeatTimestampSeconds.set(nowEpochSec);
      await redis.set(WORKER_HEARTBEAT_KEY, String(nowEpochSec), 'EX', 120);

      const [counts, dlqCounts] = await Promise.all([
        videoQueue.getJobCounts('waiting', 'active', 'failed', 'delayed'),
        dlqQueue.getJobCounts('waiting', 'active', 'failed', 'completed'),
      ]);

      metrics.bullmqQueueWaiting.set(
        (counts.waiting || 0) + (counts.delayed || 0)
      );
      metrics.bullmqQueueActive.set(counts.active || 0);
      metrics.bullmqQueueFailed.set(counts.failed || 0);
      metrics.bullmqDlqJobs.set(
        (dlqCounts.waiting || 0) +
          (dlqCounts.active || 0) +
          (dlqCounts.failed || 0) +
          (dlqCounts.completed || 0)
      );
    } catch (err) {
      logger.warn({ err: err.message }, 'Heartbeat/metrics refresh warning');
    }
  }

  await updateHeartbeatAndQueueMetrics();
  const heartbeatInterval = setInterval(updateHeartbeatAndQueueMetrics, 10_000);

  // Scheduled Stale-Job Reconciliation Sweeper
  async function runScheduledSweeper() {
    try {
      const summary = await store.reconcileStaleJobs({
        ttlMinutes: config.jobStaleTtlMinutes,
        requestId: 'worker-scheduled-sweeper',
        isJobActiveFn: async (jobId) => {
          const j = await videoQueue.getJob(jobId);
          if (!j) return false;
          const state = await j.getState();
          return state === 'active';
        },
      });
      if (summary.refunded_count > 0) {
        metrics.jobsProcessedTotal.inc(
          { outcome: 'abandoned_refunded' },
          summary.refunded_count
        );
        logger.info(
          { refunded_count: summary.refunded_count },
          'Scheduled reconciliation sweeper refunded abandoned jobs'
        );
      }
    } catch (err) {
      logger.error({ err: err.message }, 'Scheduled reconciliation sweeper failed');
    }
  }

  const reconcileInterval = setInterval(
    runScheduledSweeper,
    config.reconcileIntervalMs
  );

  // Internal HTTP server for /healthz and Prometheus /metrics
  const server = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'ok',
          service: 'edxso-worker',
          storeBackend: store.backend,
          concurrency: config.concurrency,
          timestamp: new Date().toISOString(),
        })
      );
      return;
    }

    if (req.method === 'GET' && req.url === '/metrics') {
      await updateHeartbeatAndQueueMetrics();
      res.writeHead(200, { 'Content-Type': register.contentType });
      res.end(await register.metrics());
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'not_found' }));
  });

  server.listen(config.metricsPort, '0.0.0.0', () => {
    logger.info(
      {
        metricsPort: config.metricsPort,
        queueName: config.queueName,
        dlqName: config.dlqName,
        concurrency: config.concurrency,
        sleepMinMs: config.sleepMinMs,
        sleepMaxMs: config.sleepMaxMs,
        storeBackend: store.backend,
      },
      'EDXSO BullMQ worker & internal metrics server listening'
    );
  });

  const shutdown = async (signal) => {
    logger.info({ signal }, 'Shutting down EDXSO worker...');
    clearInterval(heartbeatInterval);
    clearInterval(reconcileInterval);
    server.close();
    await worker.close();
    await videoQueue.close();
    await dlqQueue.close();
    await store.close();
    await redis.quit();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

if (require.main === module) {
  startWorker().catch((err) => {
    logger.fatal({ err: err.message }, 'Failed to start EDXSO worker');
    process.exit(1);
  });
}

module.exports = { startWorker };
