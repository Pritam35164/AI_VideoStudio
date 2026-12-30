'use strict';

const client = require('prom-client');

const register = new client.Registry();
client.collectDefaultMetrics({
  register,
  prefix: 'edxso_api_',
});

const httpRequestsTotal = new client.Counter({
  name: 'http_requests_total',
  help: 'Total HTTP requests processed by the API service',
  labelNames: ['method', 'route', 'status'],
  registers: [register],
});

const httpRequestDurationSeconds = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request latency in seconds',
  labelNames: ['method', 'route', 'status'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [register],
});

const generateRequestsTotal = new client.Counter({
  name: 'generate_requests_total',
  help: 'Video generation requests by outcome',
  labelNames: ['outcome'],
  registers: [register],
});

const bullmqQueueWaiting = new client.Gauge({
  name: 'bullmq_queue_waiting',
  help: 'Number of waiting jobs in BullMQ video-generation queue',
  registers: [register],
});

const bullmqQueueActive = new client.Gauge({
  name: 'bullmq_queue_active',
  help: 'Number of active jobs in BullMQ video-generation queue',
  registers: [register],
});

const bullmqQueueFailed = new client.Gauge({
  name: 'bullmq_queue_failed',
  help: 'Number of failed jobs in BullMQ video-generation queue',
  registers: [register],
});

const bullmqDlqJobs = new client.Gauge({
  name: 'bullmq_dlq_jobs',
  help: 'Number of jobs sitting in the Dead Letter Queue',
  registers: [register],
});

const jobsProcessedTotal = new client.Counter({
  name: 'jobs_processed_total',
  help: 'Total video generation jobs reaching a state transition',
  labelNames: ['outcome'],
  registers: [register],
});

const staleReservedJobsGauge = new client.Gauge({
  name: 'stale_reserved_jobs_gauge',
  help: 'Count of jobs stuck in queued/processing past stale TTL with reserved credits',
  registers: [register],
});

const creditLedgerMismatchTotal = new client.Gauge({
  name: 'credit_ledger_mismatch_total',
  help: 'Count of credit accounts where reserved_balance diverges from open reserved jobs',
  registers: [register],
});

const workerLastHeartbeatTimestampSeconds = new client.Gauge({
  name: 'worker_last_heartbeat_timestamp_seconds',
  help: 'Unix epoch timestamp (seconds) of the latest worker heartbeat observed via Redis/store',
  registers: [register],
});

const authFailuresTotal = new client.Counter({
  name: 'auth_failures_total',
  help: 'Total authentication or authorization failures (401/403)',
  labelNames: ['reason'],
  registers: [register],
});

const rateLimitHitsTotal = new client.Counter({
  name: 'rate_limit_hits_total',
  help: 'Total requests rejected by application rate limiting (429)',
  labelNames: ['route'],
  registers: [register],
});

const catalogScrapeRequestsTotal = new client.Counter({
  name: 'catalog_scrape_requests_total',
  help: 'Total requests hitting /api/demo/catalog by detected client class',
  labelNames: ['client_kind'],
  registers: [register],
});

const adminActionsTotal = new client.Counter({
  name: 'admin_actions_total',
  help: 'Total privileged admin actions executed',
  labelNames: ['action'],
  registers: [register],
});

const probeSuccess = new client.Gauge({
  name: 'probe_success',
  help: 'Synthetic readiness probe status (1 = healthy, 0 = failing/incident)',
  registers: [register],
});
probeSuccess.set(1);

function normalizeRouteLabel(req) {
  if (req.route && req.route.path) {
    const base = req.baseUrl || '';
    return `${base}${req.route.path}` || '/';
  }
  const p = req.path || '/';
  if (p.startsWith('/api/jobs/')) return '/api/jobs/:id';
  return p;
}

function metricsMiddleware(req, res, next) {
  const stopTimer = httpRequestDurationSeconds.startTimer();
  res.on('finish', () => {
    const route = normalizeRouteLabel(req);
    const status = String(res.statusCode);
    httpRequestsTotal.inc({ method: req.method, route, status });
    stopTimer({ method: req.method, route, status });
  });
  next();
}

module.exports = {
  register,
  metricsMiddleware,
  metrics: {
    httpRequestsTotal,
    httpRequestDurationSeconds,
    generateRequestsTotal,
    bullmqQueueWaiting,
    bullmqQueueActive,
    bullmqQueueFailed,
    bullmqDlqJobs,
    jobsProcessedTotal,
    staleReservedJobsGauge,
    creditLedgerMismatchTotal,
    workerLastHeartbeatTimestampSeconds,
    authFailuresTotal,
    rateLimitHitsTotal,
    catalogScrapeRequestsTotal,
    adminActionsTotal,
    probeSuccess,
  },
};
