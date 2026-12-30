'use strict';

const client = require('prom-client');

const register = new client.Registry();
client.collectDefaultMetrics({
  register,
  prefix: 'edxso_worker_',
});

const jobsProcessedTotal = new client.Counter({
  name: 'jobs_processed_total',
  help: 'Total video generation jobs processed by the worker by outcome',
  labelNames: ['outcome'],
  registers: [register],
});

const jobProcessingDurationSeconds = new client.Histogram({
  name: 'job_processing_duration_seconds',
  help: 'Duration of video generation jobs in seconds',
  labelNames: ['outcome'],
  buckets: [0.1, 1, 5, 15, 30, 45, 60, 75, 90, 120],
  registers: [register],
});

const workerLastHeartbeatTimestampSeconds = new client.Gauge({
  name: 'worker_last_heartbeat_timestamp_seconds',
  help: 'Unix epoch timestamp (seconds) of the latest worker heartbeat',
  registers: [register],
});

const bullmqQueueWaiting = new client.Gauge({
  name: 'bullmq_queue_waiting',
  help: 'Waiting jobs in video-generation queue observed by worker',
  registers: [register],
});

const bullmqQueueActive = new client.Gauge({
  name: 'bullmq_queue_active',
  help: 'Active jobs in video-generation queue observed by worker',
  registers: [register],
});

const bullmqQueueFailed = new client.Gauge({
  name: 'bullmq_queue_failed',
  help: 'Failed jobs in video-generation queue observed by worker',
  registers: [register],
});

const bullmqDlqJobs = new client.Gauge({
  name: 'bullmq_dlq_jobs',
  help: 'Total jobs in the Dead Letter Queue observed by worker',
  registers: [register],
});

const staleReservedJobsGauge = new client.Gauge({
  name: 'stale_reserved_jobs_gauge',
  help: 'Stale reserved jobs reconciled or awaiting reconciliation',
  registers: [register],
});

module.exports = {
  register,
  metrics: {
    jobsProcessedTotal,
    jobProcessingDurationSeconds,
    workerLastHeartbeatTimestampSeconds,
    bullmqQueueWaiting,
    bullmqQueueActive,
    bullmqQueueFailed,
    bullmqDlqJobs,
    staleReservedJobsGauge,
  },
};
