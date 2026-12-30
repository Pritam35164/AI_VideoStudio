'use strict';

const fs = require('fs');
const path = require('path');

function loadDotEnvIfPresent() {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(__dirname, '../../../.env'),
  ];
  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue;
    const content = fs.readFileSync(filePath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
    break;
  }
}

loadDotEnvIfPresent();

function isPlaceholder(value) {
  if (!value) return true;
  const v = String(value).trim();
  return (
    v === '' ||
    v.startsWith('REPLACE_WITH_') ||
    v.includes('YOUR_PROJECT_REF')
  );
}

function intEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

const supabaseUrl = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const databaseUrl = process.env.DATABASE_URL || '';

const config = {
  nodeEnv: process.env.NODE_ENV || 'development',
  appEnv: process.env.APP_ENV || 'local_demo',
  logLevel: process.env.LOG_LEVEL || 'info',
  metricsPort: intEnv('WORKER_METRICS_PORT', 9101),

  supabaseUrl,
  supabaseServiceRoleKey,
  databaseUrl,
  hasLiveSupabaseRest:
    !isPlaceholder(supabaseUrl) && !isPlaceholder(supabaseServiceRoleKey),
  hasLivePostgres: !isPlaceholder(databaseUrl),

  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
  redisPassword: isPlaceholder(process.env.REDIS_PASSWORD)
    ? undefined
    : process.env.REDIS_PASSWORD,
  queueName: process.env.VIDEO_QUEUE_NAME || 'video-generation',
  dlqName: process.env.VIDEO_DLQ_NAME || 'video-generation-dlq',

  concurrency: intEnv('WORKER_CONCURRENCY', 2),
  bullmqAttempts: intEnv('BULLMQ_ATTEMPTS', 3),
  sleepMinMs: intEnv('WORKER_SLEEP_MIN_MS', 30_000),
  sleepMaxMs: intEnv('WORKER_SLEEP_MAX_MS', 90_000),
  reconcileIntervalMs: intEnv('RECONCILE_INTERVAL_MS', 60_000),
  jobStaleTtlMinutes: intEnv('JOB_STALE_TTL_MINUTES', 10),
  generatedVideosBucket:
    process.env.GENERATED_VIDEOS_BUCKET || 'generated-videos',
  watermarkSecret:
    process.env.WATERMARK_SECRET || 'edxso-internal-watermark-seed-2026',
};

module.exports = { config };
