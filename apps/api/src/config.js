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

function boolEnv(name, fallback = false) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(raw).toLowerCase());
}

const nodeEnv = process.env.NODE_ENV || 'development';
const appEnv = process.env.APP_ENV || 'local_demo';
const authMode = (process.env.AUTH_MODE || 'local_demo').toLowerCase();

const supabaseUrl = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || '';
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const databaseUrl = process.env.DATABASE_URL || '';

const hasLiveSupabaseRest =
  !isPlaceholder(supabaseUrl) && !isPlaceholder(supabaseServiceRoleKey);
const hasLivePostgres = !isPlaceholder(databaseUrl);

const config = {
  nodeEnv,
  appEnv,
  port: intEnv('PORT', 8000),
  logLevel: process.env.LOG_LEVEL || 'info',
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:8080',

  // Auth configuration
  authMode, // 'supabase' | 'local_demo'
  supabaseJwtSecret: process.env.SUPABASE_JWT_SECRET || '',
  localDemoJwtSecret:
    !isPlaceholder(process.env.LOCAL_DEMO_JWT_SECRET)
      ? process.env.LOCAL_DEMO_JWT_SECRET
      : 'edxso-local-demo-only-hs256-secret-do-not-use-in-prod-2026',

  // Supabase / Postgres backing store
  supabaseUrl,
  supabaseAnonKey,
  supabaseServiceRoleKey,
  databaseUrl,
  hasLiveSupabaseRest,
  hasLivePostgres,

  // Redis / BullMQ
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
  redisPassword: isPlaceholder(process.env.REDIS_PASSWORD)
    ? undefined
    : process.env.REDIS_PASSWORD,
  queueName: process.env.VIDEO_QUEUE_NAME || 'video-generation',
  dlqName: process.env.VIDEO_DLQ_NAME || 'video-generation-dlq',
  bullmqAttempts: intEnv('BULLMQ_ATTEMPTS', 3),

  // Business logic & ledger parameters
  generationCreditCost: intEnv('GENERATION_CREDIT_COST', 10),
  seedStartingCredits: intEnv('SEED_STARTING_CREDITS', 100),
  jobStaleTtlMinutes: intEnv('JOB_STALE_TTL_MINUTES', 10),
  signedUrlTtlSeconds: intEnv('SIGNED_URL_TTL_SECONDS', 120),
  generatedVideosBucket:
    process.env.GENERATED_VIDEOS_BUCKET || 'generated-videos',

  // Rate limits (application defense-in-depth behind Nginx)
  rateLimits: {
    authWindowMs: intEnv('RATE_LIMIT_AUTH_WINDOW_MS', 60_000),
    authMax: intEnv('RATE_LIMIT_AUTH_MAX', 20),
    generateWindowMs: intEnv('RATE_LIMIT_GENERATE_WINDOW_MS', 60_000),
    generateMax: intEnv('RATE_LIMIT_GENERATE_MAX', 15),
    catalogWindowMs: intEnv('RATE_LIMIT_CATALOG_WINDOW_MS', 60_000),
    catalogMax: intEnv('RATE_LIMIT_CATALOG_MAX', 30),
  },

  // Safe, env-gated alert drill (never enabled in prod)
  alertTestMode:
    nodeEnv !== 'production' && boolEnv('ALERT_TEST_MODE', false),
};

module.exports = {
  config,
  isPlaceholder,
};
