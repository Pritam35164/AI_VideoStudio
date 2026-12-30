'use strict';

const crypto = require('crypto');
const { Pool } = require('pg');
const { config } = require('./config');
const { logger } = require('./logger');
const { metrics } = require('./metrics');

const DEMO_STATE_REDIS_KEY = 'edxso:demo_state:v1';
const DEMO_LOCK_REDIS_KEY = 'edxso:demo_state:lock';

const DEFAULT_DEMO_USERS = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    email: process.env.SEED_USER_A_EMAIL || 'user.a@example.test',
    password: process.env.SEED_USER_A_PASSWORD || 'SyntheticPassA!2026',
    display_name: 'Synthetic User A',
    role: 'user',
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    email: process.env.SEED_USER_B_EMAIL || 'user.b@example.test',
    password: process.env.SEED_USER_B_PASSWORD || 'SyntheticPassB!2026',
    display_name: 'Synthetic User B',
    role: 'user',
  },
  {
    id: '99999999-9999-4999-8999-999999999999',
    email: process.env.SEED_ADMIN_EMAIL || 'admin.studio@example.test',
    password: process.env.SEED_ADMIN_PASSWORD || 'SyntheticAdminPass!2026',
    display_name: 'Synthetic Studio Admin',
    role: 'admin',
  },
];

const DEFAULT_DEMO_CATALOG = [
  {
    id: 'c0000001-0000-4000-8000-000000000001',
    slug: 'harbor-leaf-tea',
    title: 'Harbor Leaf Tea Launch',
    category: 'beverage',
    summary: 'Calm 15-second pour shot for a fictional coastal tea brand.',
    duration_sec: 15,
    accent: 'teal',
    is_published: true,
  },
  {
    id: 'c0000002-0000-4000-8000-000000000002',
    slug: 'northline-notebook',
    title: 'Northline Notebook',
    category: 'stationery',
    summary: 'Desk-light product spin for a fictional recycled notebook.',
    duration_sec: 12,
    accent: 'slate',
    is_published: true,
  },
  {
    id: 'c0000003-0000-4000-8000-000000000003',
    slug: 'marigold-classroom-kit',
    title: 'Marigold Classroom Kit',
    category: 'education',
    summary: 'Warm classroom unboxing for a fictional K-12 supply kit.',
    duration_sec: 20,
    accent: 'amber',
    is_published: true,
  },
  {
    id: 'c0000004-0000-4000-8000-000000000004',
    slug: 'cedar-and-clay-mug',
    title: 'Cedar and Clay Mug',
    category: 'home',
    summary: 'Morning-window lifestyle loop for a fictional ceramic mug.',
    duration_sec: 10,
    accent: 'stone',
    is_published: true,
  },
  {
    id: 'c0000005-0000-4000-8000-000000000005',
    slug: 'lumen-lab-goggles',
    title: 'Lumen Lab Goggles',
    category: 'education',
    summary: 'Safety-demo clip for fictional student lab goggles.',
    duration_sec: 18,
    accent: 'indigo',
    is_published: true,
  },
  {
    id: 'c0000006-0000-4000-8000-000000000006',
    slug: 'pebble-path-shoes',
    title: 'Pebble Path Shoes',
    category: 'apparel',
    summary: 'Playground walk cycle for fictional school shoes.',
    duration_sec: 16,
    accent: 'teal',
    is_published: true,
  },
  {
    id: 'c0000007-0000-4000-8000-000000000007',
    slug: 'atlas-pencil-tin',
    title: 'Atlas Pencil Tin',
    category: 'stationery',
    summary: 'Top-down tin open for a fictional geography pencil set.',
    duration_sec: 11,
    accent: 'slate',
    is_published: true,
  },
  {
    id: 'c0000008-0000-4000-8000-000000000008',
    slug: 'riverbend-backpack',
    title: 'Riverbend Backpack',
    category: 'apparel',
    summary: 'Hallway-ready pack shot for a fictional student backpack.',
    duration_sec: 14,
    accent: 'indigo',
    is_published: true,
  },
  {
    id: 'c0000009-0000-4000-8000-000000000009',
    slug: 'willow-watercolor-set',
    title: 'Willow Watercolor Set',
    category: 'art',
    summary: 'Pigment bloom close-up for a fictional classroom watercolor set.',
    duration_sec: 13,
    accent: 'teal',
    is_published: true,
  },
  {
    id: 'c0000010-0000-4000-8000-000000000010',
    slug: 'oak-and-ink-planner',
    title: 'Oak and Ink Planner',
    category: 'stationery',
    summary: 'Page-turn planner story for a fictional academic year.',
    duration_sec: 17,
    accent: 'stone',
    is_published: true,
  },
  {
    id: 'c0000011-0000-4000-8000-000000000011',
    slug: 'brightwell-desk-lamp',
    title: 'Brightwell Desk Lamp',
    category: 'home',
    summary: 'Evening study glow for a fictional adjustable desk lamp.',
    duration_sec: 12,
    accent: 'amber',
    is_published: true,
  },
  {
    id: 'c0000012-0000-4000-8000-000000000012',
    slug: 'canvas-kite-festival',
    title: 'Canvas Kite Festival',
    category: 'education',
    summary: 'Outdoor field-day bumper for a fictional school arts week.',
    duration_sec: 19,
    accent: 'indigo',
    is_published: true,
  },
];

function hashPassword(password) {
  return crypto
    .createHash('sha256')
    .update(`edxso-synthetic:${password}`)
    .digest('hex');
}

function createInitialDemoState() {
  const now = new Date().toISOString();
  const profiles = {};
  const creditAccounts = {};
  const creditLedger = [];
  const products = {};
  const videoJobs = {};
  const auditLogs = [];
  const scrapeTelemetry = [];
  const storageObjects = {};

  for (const u of DEFAULT_DEMO_USERS) {
    const cleanPass = u.password.startsWith('REPLACE_WITH_')
      ? 'SyntheticPass!2026'
      : u.password;
    profiles[u.id] = {
      id: u.id,
      email: u.email.toLowerCase(),
      display_name: u.display_name,
      role: u.role,
      password_hash: hashPassword(cleanPass),
      created_at: now,
      updated_at: now,
    };
    creditAccounts[u.id] = {
      user_id: u.id,
      available_balance: config.seedStartingCredits,
      reserved_balance: 0,
      updated_at: now,
    };
    creditLedger.push({
      id: crypto.randomUUID(),
      user_id: u.id,
      job_id: null,
      entry_type: 'grant',
      delta: config.seedStartingCredits,
      balance_after: config.seedStartingCredits,
      reserved_after: 0,
      reason: `synthetic seed grant for ${u.email}`,
      request_id: 'seed-initial',
      created_at: now,
    });
  }

  // Pre-seed one product for User A
  const sampleProductId = '33333333-3333-4333-8333-333333333333';
  products[sampleProductId] = {
    id: sampleProductId,
    user_id: DEFAULT_DEMO_USERS[0].id,
    name: 'Lumen STEM Fraction Blocks',
    description: 'Tactile classroom kit for Grade 4 fraction visualization.',
    thumbnail_name: 'fraction-blocks.png',
    thumbnail_bytes: 184320,
    thumbnail_mime: 'image/png',
    ad_brief: 'Show teacher introducing fraction blocks in a calm classroom.',
    created_at: now,
    updated_at: now,
  };

  return {
    profiles,
    creditAccounts,
    creditLedger,
    products,
    videoJobs,
    auditLogs,
    scrapeTelemetry,
    storageObjects,
    demoCatalog: DEFAULT_DEMO_CATALOG.map((item) => ({
      ...item,
      created_at: now,
    })),
  };
}

class StoreError extends Error {
  constructor(code, message, httpStatus = 400) {
    super(message);
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

class DataStore {
  constructor(options = {}) {
    this.redis = options.redis || null;
    this.pgPool = null;
    this.backend = 'local_demo_memory';
    this.memoryState = createInitialDemoState();
    this.inProcessQueue = Promise.resolve();
  }

  async init() {
    if (config.hasLivePostgres) {
      this.pgPool = new Pool({
        connectionString: config.databaseUrl,
        max: 10,
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 5_000,
      });
      await this.pgPool.query('SELECT 1');
      this.backend = 'postgres';
      logger.info('DataStore connected to live PostgreSQL database');
      return;
    }

    if (this.redis) {
      const existing = await this.redis.get(DEMO_STATE_REDIS_KEY);
      if (!existing) {
        await this.redis.set(
          DEMO_STATE_REDIS_KEY,
          JSON.stringify(this.memoryState)
        );
      }
      this.backend = 'local_demo_redis';
      logger.info(
        'DataStore initialized in local_demo_redis mode (shared between API and Worker)'
      );
      return;
    }

    this.backend = 'local_demo_memory';
    logger.info('DataStore initialized in local_demo_memory mode');
  }

  async checkReady() {
    try {
      if (this.backend === 'postgres') {
        await this.pgPool.query('SELECT 1');
        return true;
      }
      if (this.backend === 'local_demo_redis' && this.redis) {
        const pong = await this.redis.ping();
        return pong === 'PONG';
      }
      return true;
    } catch {
      return false;
    }
  }

  // Serializes mutations across API and Worker in local_demo mode
  async _withDemoTransaction(mutatorFn) {
    const run = async () => {
      if (this.backend === 'local_demo_redis' && this.redis) {
        const lockToken = crypto.randomUUID();
        let acquired = false;
        for (let i = 0; i < 60; i += 1) {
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
          throw new StoreError('lock_timeout', 'Database transaction busy', 503);
        }
        try {
          const raw = await this.redis.get(DEMO_STATE_REDIS_KEY);
          const state = raw ? JSON.parse(raw) : createInitialDemoState();
          const result = await mutatorFn(state);
          await this.redis.set(DEMO_STATE_REDIS_KEY, JSON.stringify(state));
          this._updateLedgerMetricsFromState(state);
          return result;
        } finally {
          const current = await this.redis.get(DEMO_LOCK_REDIS_KEY);
          if (current === lockToken) {
            await this.redis.del(DEMO_LOCK_REDIS_KEY);
          }
        }
      }

      const result = await mutatorFn(this.memoryState);
      this._updateLedgerMetricsFromState(this.memoryState);
      return result;
    };

    const next = this.inProcessQueue.then(run, run);
    this.inProcessQueue = next.catch(() => {});
    return next;
  }

  async _readDemoState() {
    if (this.backend === 'local_demo_redis' && this.redis) {
      const raw = await this.redis.get(DEMO_STATE_REDIS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        this._updateLedgerMetricsFromState(parsed);
        return parsed;
      }
    }
    this._updateLedgerMetricsFromState(this.memoryState);
    return this.memoryState;
  }

  _updateLedgerMetricsFromState(state) {
    const cutoffMs =
      Date.now() - config.jobStaleTtlMinutes * 60 * 1000;
    let staleCount = 0;
    const openReservedByUser = {};

    for (const job of Object.values(state.videoJobs)) {
      const hasReserve = state.creditLedger.some(
        (l) => l.job_id === job.id && l.entry_type === 'reserve'
      );
      const hasTerminal = state.creditLedger.some(
        (l) =>
          l.job_id === job.id &&
          (l.entry_type === 'finalize' || l.entry_type === 'refund')
      );
      if (hasReserve && !hasTerminal) {
        openReservedByUser[job.user_id] =
          (openReservedByUser[job.user_id] || 0) + job.reserved_credits;
      }
      if (
        (job.status === 'queued' || job.status === 'processing') &&
        new Date(job.updated_at).getTime() < cutoffMs
      ) {
        staleCount += 1;
      }
    }

    let mismatchCount = 0;
    for (const acct of Object.values(state.creditAccounts)) {
      const expected = openReservedByUser[acct.user_id] || 0;
      if (acct.reserved_balance !== expected) {
        mismatchCount += 1;
      }
    }

    metrics.staleReservedJobsGauge.set(staleCount);
    metrics.creditLedgerMismatchTotal.set(mismatchCount);
  }

  // ---------------------------------------------------------------------------
  // Auth / Profiles
  // ---------------------------------------------------------------------------
  async getProfileById(userId) {
    if (this.backend === 'postgres') {
      const { rows } = await this.pgPool.query(
        'SELECT id, email, display_name, role, created_at, updated_at FROM public.profiles WHERE id = $1',
        [userId]
      );
      return rows[0] || null;
    }

    const state = await this._readDemoState();
    const p = state.profiles[userId];
    if (!p) return null;
    const { password_hash: _ignored, ...safe } = p;
    return safe;
  }

  async authenticateLocalDemoUser(email, password) {
    const normalized = String(email || '').trim().toLowerCase();
    const state = await this._readDemoState();
    const found = Object.values(state.profiles).find(
      (p) => p.email.toLowerCase() === normalized
    );
    if (!found) return null;
    const candidateHash = hashPassword(String(password || ''));
    if (found.password_hash !== candidateHash) return null;
    const { password_hash: _ignored, ...safe } = found;
    return safe;
  }

  async signupLocalDemoUser({ email, password, displayName }) {
    const normalized = String(email || '').trim().toLowerCase();
    if (!normalized.endsWith('.example.test') && !normalized.endsWith('@example.test')) {
      throw new StoreError(
        'synthetic_email_required',
        'Only synthetic *.example.test emails are permitted in this environment.',
        400
      );
    }

    return this._withDemoTransaction(async (state) => {
      const existing = Object.values(state.profiles).find(
        (p) => p.email.toLowerCase() === normalized
      );
      if (existing) {
        throw new StoreError('email_exists', 'Account already exists', 409);
      }

      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const profile = {
        id,
        email: normalized,
        display_name: (displayName || normalized.split('@')[0]).slice(0, 80),
        role: 'user', // Never user-editable
        password_hash: hashPassword(password),
        created_at: now,
        updated_at: now,
      };
      state.profiles[id] = profile;
      state.creditAccounts[id] = {
        user_id: id,
        available_balance: config.seedStartingCredits,
        reserved_balance: 0,
        updated_at: now,
      };
      state.creditLedger.push({
        id: crypto.randomUUID(),
        user_id: id,
        job_id: null,
        entry_type: 'grant',
        delta: config.seedStartingCredits,
        balance_after: config.seedStartingCredits,
        reserved_after: 0,
        reason: 'synthetic signup welcome credits',
        request_id: 'signup',
        created_at: now,
      });

      const { password_hash: _ignored, ...safe } = profile;
      return safe;
    });
  }

  // ---------------------------------------------------------------------------
  // Products
  // ---------------------------------------------------------------------------
  async listProducts(userId, isAdmin = false) {
    if (this.backend === 'postgres') {
      const query = isAdmin
        ? 'SELECT * FROM public.products ORDER BY created_at DESC LIMIT 100'
        : 'SELECT * FROM public.products WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100';
      const params = isAdmin ? [] : [userId];
      const { rows } = await this.pgPool.query(query, params);
      return rows;
    }

    const state = await this._readDemoState();
    return Object.values(state.products)
      .filter((p) => isAdmin || p.user_id === userId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  async createProduct(userId, input) {
    if (this.backend === 'postgres') {
      const { rows } = await this.pgPool.query(
        `INSERT INTO public.products
          (user_id, name, description, thumbnail_name, thumbnail_bytes, thumbnail_mime, ad_brief)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [
          userId,
          input.name,
          input.description || null,
          input.thumbnailName || null,
          input.thumbnailBytes ?? null,
          input.thumbnailMime || null,
          input.adBrief || null,
        ]
      );
      return rows[0];
    }

    return this._withDemoTransaction(async (state) => {
      const now = new Date().toISOString();
      const product = {
        id: crypto.randomUUID(),
        user_id: userId,
        name: input.name,
        description: input.description || null,
        thumbnail_name: input.thumbnailName || null,
        thumbnail_bytes: input.thumbnailBytes ?? null,
        thumbnail_mime: input.thumbnailMime || null,
        ad_brief: input.adBrief || null,
        created_at: now,
        updated_at: now,
      };
      state.products[product.id] = product;
      return product;
    });
  }

  // ---------------------------------------------------------------------------
  // Atomic Credit Ledger & Job State Machine
  // ---------------------------------------------------------------------------
  async createJobAndReserveCredits({
    userId,
    idempotencyKey,
    productId,
    adBrief,
    cost = config.generationCreditCost,
    requestId,
    maxAttempts = config.bullmqAttempts,
  }) {
    if (this.backend === 'postgres') {
      try {
        const { rows } = await this.pgPool.query(
          `SELECT public.create_job_and_reserve_credits($1, $2, $3, $4, $5, $6, $7) AS result`,
          [
            userId,
            idempotencyKey,
            productId || null,
            adBrief || null,
            cost,
            requestId || null,
            maxAttempts,
          ]
        );
        return rows[0].result;
      } catch (err) {
        if (err.message.includes('insufficient_credits')) {
          throw new StoreError(
            'insufficient_credits',
            'Insufficient available credits to start video generation.',
            402
          );
        }
        if (err.message.includes('product_not_owned')) {
          throw new StoreError(
            'product_not_owned',
            'You do not own the specified product.',
            403
          );
        }
        if (err.message.includes('product_not_found')) {
          throw new StoreError('product_not_found', 'Product not found.', 404);
        }
        throw err;
      }
    }

    return this._withDemoTransaction(async (state) => {
      const acct = state.creditAccounts[userId];
      if (!acct) {
        throw new StoreError('credit_account_missing', 'Credit account not found', 404);
      }

      // 1. Check duplicate (user_id, idempotency_key)
      const existing = Object.values(state.videoJobs).find(
        (j) => j.user_id === userId && j.idempotency_key === idempotencyKey
      );
      if (existing) {
        return {
          job_id: existing.id,
          status: existing.status,
          reserved_credits: existing.reserved_credits,
          already_existed: true,
          available_balance: acct.available_balance,
          reserved_balance: acct.reserved_balance,
        };
      }

      // 2. Ownership check on productId if provided
      if (productId) {
        const product = state.products[productId];
        if (!product) {
          throw new StoreError('product_not_found', 'Product not found.', 404);
        }
        if (product.user_id !== userId) {
          throw new StoreError(
            'product_not_owned',
            'You do not own the specified product.',
            403
          );
        }
      }

      // 3. Verify available_balance >= cost
      if (acct.available_balance < cost) {
        throw new StoreError(
          'insufficient_credits',
          'Insufficient available credits to start video generation.',
          402
        );
      }

      const now = new Date().toISOString();
      const jobId = crypto.randomUUID();
      const job = {
        id: jobId,
        user_id: userId,
        product_id: productId || null,
        idempotency_key: idempotencyKey,
        status: 'queued',
        reserved_credits: cost,
        attempts: 0,
        max_attempts: maxAttempts,
        request_id: requestId || null,
        ad_brief: adBrief || null,
        failure_reason: null,
        output_object_path: null,
        output_content_type: null,
        bullmq_job_id: jobId,
        queued_at: now,
        processing_started_at: null,
        completed_at: null,
        failed_at: null,
        refunded_at: null,
        created_at: now,
        updated_at: now,
      };
      state.videoJobs[jobId] = job;

      acct.available_balance -= cost;
      acct.reserved_balance += cost;
      acct.updated_at = now;

      state.creditLedger.push({
        id: crypto.randomUUID(),
        user_id: userId,
        job_id: jobId,
        entry_type: 'reserve',
        delta: -cost,
        balance_after: acct.available_balance,
        reserved_after: acct.reserved_balance,
        reason: 'reserve credits for video generation',
        request_id: requestId || null,
        created_at: now,
      });

      return {
        job_id: job.id,
        status: job.status,
        reserved_credits: job.reserved_credits,
        already_existed: false,
        available_balance: acct.available_balance,
        reserved_balance: acct.reserved_balance,
      };
    });
  }

  async refundJobCredits({ jobId, terminalStatus, reason, requestId }) {
    if (this.backend === 'postgres') {
      const { rows } = await this.pgPool.query(
        `SELECT * FROM public.refund_job_credits($1, $2::public.job_status, $3, $4)`,
        [jobId, terminalStatus, reason, requestId || null]
      );
      return rows[0];
    }

    return this._withDemoTransaction(async (state) => {
      const job = state.videoJobs[jobId];
      if (!job) {
        throw new StoreError('job_not_found', 'Job not found', 404);
      }
      if (job.status === 'completed') {
        throw new StoreError(
          'completed_job_cannot_be_refunded',
          'Completed job cannot be refunded',
          409
        );
      }

      const hasFinalize = state.creditLedger.some(
        (l) => l.job_id === jobId && l.entry_type === 'finalize'
      );
      if (hasFinalize) {
        throw new StoreError(
          'finalized_job_cannot_be_refunded',
          'Finalized job cannot be refunded',
          409
        );
      }

      const sanitizedReason = String(reason || 'generation failed').slice(0, 500);
      const existingRefund = state.creditLedger.find(
        (l) => l.job_id === jobId && l.entry_type === 'refund'
      );

      const now = new Date().toISOString();
      if (!existingRefund) {
        const acct = state.creditAccounts[job.user_id];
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

      job.status = terminalStatus;
      job.failed_at = job.failed_at || now;
      job.refunded_at = now;
      job.failure_reason = sanitizedReason;
      job.updated_at = now;

      return { ...job };
    });
  }

  async retryFailedJob({ userId, jobId, requestId }) {
    if (this.backend === 'postgres') {
      try {
        const { rows } = await this.pgPool.query(
          `SELECT public.retry_failed_job($1, $2, $3) AS result`,
          [userId, jobId, requestId || null]
        );
        return rows[0].result;
      } catch (err) {
        if (err.message.includes('job_not_found')) {
          throw new StoreError('job_not_found', 'Job not found', 404);
        }
        if (err.message.includes('job_not_owned')) {
          throw new StoreError('job_not_owned', 'Forbidden', 403);
        }
        if (err.message.includes('job_not_retryable')) {
          throw new StoreError(
            'job_not_retryable',
            'Only failed or enqueue_failed jobs can be retried',
            409
          );
        }
        if (err.message.includes('insufficient_credits')) {
          throw new StoreError('insufficient_credits', 'Insufficient credits', 402);
        }
        throw err;
      }
    }

    const state = await this._readDemoState();
    const job = state.videoJobs[jobId];
    if (!job) {
      throw new StoreError('job_not_found', 'Job not found', 404);
    }
    if (job.user_id !== userId) {
      throw new StoreError('job_not_owned', 'Forbidden: not job owner', 403);
    }
    if (job.status === 'queued' || job.status === 'processing') {
      const acct = state.creditAccounts[userId];
      return {
        job_id: job.id,
        status: job.status,
        reserved_credits: job.reserved_credits,
        already_existed: true,
        available_balance: acct.available_balance,
        reserved_balance: acct.reserved_balance,
      };
    }
    if (!['failed', 'enqueue_failed'].includes(job.status)) {
      throw new StoreError(
        'job_not_retryable',
        'Only failed or enqueue_failed jobs can be retried.',
        409
      );
    }

    const retryKey = `${job.idempotency_key}:retry:${job.id}`.slice(0, 128);
    return this.createJobAndReserveCredits({
      userId,
      idempotencyKey: retryKey,
      productId: job.product_id,
      adBrief: job.ad_brief,
      cost: job.reserved_credits,
      requestId,
      maxAttempts: job.max_attempts,
    });
  }

  async getJobById(jobId) {
    if (this.backend === 'postgres') {
      const { rows } = await this.pgPool.query(
        'SELECT * FROM public.video_jobs WHERE id = $1',
        [jobId]
      );
      return rows[0] || null;
    }

    const state = await this._readDemoState();
    const job = state.videoJobs[jobId];
    return job ? { ...job } : null;
  }

  async listJobs({ userId, isAdmin = false, includeAllForAdmin = false, limit = 25, offset = 0 }) {
    const safeLimit = Math.min(Math.max(Number(limit) || 25, 1), 100);
    const safeOffset = Math.max(Number(offset) || 0, 0);

    if (this.backend === 'postgres') {
      if (isAdmin && includeAllForAdmin) {
        const { rows } = await this.pgPool.query(
          'SELECT * FROM public.video_jobs ORDER BY created_at DESC LIMIT $1 OFFSET $2',
          [safeLimit, safeOffset]
        );
        return rows;
      }
      const { rows } = await this.pgPool.query(
        'SELECT * FROM public.video_jobs WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3',
        [userId, safeLimit, safeOffset]
      );
      return rows;
    }

    const state = await this._readDemoState();
    const filtered = Object.values(state.videoJobs)
      .filter((j) => (isAdmin && includeAllForAdmin) || j.user_id === userId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    return filtered.slice(safeOffset, safeOffset + safeLimit);
  }

  async getCreditBalanceAndLedger(userId, limit = 30) {
    if (this.backend === 'postgres') {
      const [acctRes, ledgerRes] = await Promise.all([
        this.pgPool.query(
          'SELECT available_balance, reserved_balance, updated_at FROM public.credit_accounts WHERE user_id = $1',
          [userId]
        ),
        this.pgPool.query(
          `SELECT id, job_id, entry_type, delta, balance_after, reserved_after, reason, request_id, created_at
           FROM public.credit_ledger
           WHERE user_id = $1
           ORDER BY created_at DESC
           LIMIT $2`,
          [userId, limit]
        ),
      ]);
      const acct = acctRes.rows[0] || {
        available_balance: 0,
        reserved_balance: 0,
        updated_at: new Date().toISOString(),
      };
      return {
        available: acct.available_balance,
        reserved: acct.reserved_balance,
        updatedAt: acct.updated_at,
        ledger: ledgerRes.rows,
      };
    }

    const state = await this._readDemoState();
    const acct = state.creditAccounts[userId] || {
      available_balance: 0,
      reserved_balance: 0,
      updated_at: new Date().toISOString(),
    };
    const ledger = state.creditLedger
      .filter((l) => l.user_id === userId)
      .slice()
      .reverse()
      .slice(0, limit);

    return {
      available: acct.available_balance,
      reserved: acct.reserved_balance,
      updatedAt: acct.updated_at,
      ledger,
    };
  }

  // ---------------------------------------------------------------------------
  // Private Storage & Short-Lived Signed URLs
  // ---------------------------------------------------------------------------
  createSignedDownloadToken(jobId, userId, objectPath) {
    const expiresAtEpochSec =
      Math.floor(Date.now() / 1000) + config.signedUrlTtlSeconds;
    const payload = `${jobId}:${userId}:${objectPath}:${expiresAtEpochSec}`;
    const signature = crypto
      .createHmac('sha256', config.localDemoJwtSecret)
      .update(payload)
      .digest('hex');
    return {
      token: `${expiresAtEpochSec}.${signature}`,
      expiresInSeconds: config.signedUrlTtlSeconds,
      expiresAt: new Date(expiresAtEpochSec * 1000).toISOString(),
    };
  }

  verifySignedDownloadToken(jobId, userId, objectPath, token) {
    if (!token || typeof token !== 'string' || !token.includes('.')) {
      return false;
    }
    const [expStr, providedSig] = token.split('.');
    const expSec = Number.parseInt(expStr, 10);
    if (!Number.isFinite(expSec)) return false;
    if (Math.floor(Date.now() / 1000) > expSec) return false;

    const payload = `${jobId}:${userId}:${objectPath}:${expSec}`;
    const expectedSig = crypto
      .createHmac('sha256', config.localDemoJwtSecret)
      .update(payload)
      .digest('hex');
    try {
      return crypto.timingSafeEqual(
        Buffer.from(providedSig, 'hex'),
        Buffer.from(expectedSig, 'hex')
      );
    } catch {
      return false;
    }
  }

  async createShortLivedSignedUrl(job) {
    if (!job || job.status !== 'completed' || !job.output_object_path) {
      return null;
    }

    if (config.hasLiveSupabaseRest) {
      try {
        const res = await fetch(
          `${config.supabaseUrl}/storage/v1/object/sign/${config.generatedVideosBucket}/${job.output_object_path}`,
          {
            method: 'POST',
            headers: {
              apikey: config.supabaseServiceRoleKey,
              Authorization: `Bearer ${config.supabaseServiceRoleKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ expiresIn: config.signedUrlTtlSeconds }),
          }
        );
        if (res.ok) {
          const data = await res.json();
          if (data && data.signedURL) {
            return {
              url: `${config.supabaseUrl}/storage/v1${data.signedURL}`,
              expiresInSeconds: config.signedUrlTtlSeconds,
            };
          }
        }
      } catch (err) {
        logger.warn({ err: err.message }, 'Falling back to API-signed download URL');
      }
    }

    const signed = this.createSignedDownloadToken(
      job.id,
      job.user_id,
      job.output_object_path
    );
    return {
      url: `/api/jobs/${job.id}/artifact?sig=${encodeURIComponent(signed.token)}`,
      expiresInSeconds: signed.expiresInSeconds,
      expiresAt: signed.expiresAt,
    };
  }

  async getStoredArtifact(objectPath) {
    const state = await this._readDemoState();
    return state.storageObjects[objectPath] || null;
  }

  // ---------------------------------------------------------------------------
  // Catalog & Scrape Telemetry
  // ---------------------------------------------------------------------------
  async listDemoCatalog({ page = 1, pageSize = 6, category = null, clientKind = 'browser', requestId = null }) {
    const safePage = Math.max(Number(page) || 1, 1);
    const safePageSize = Math.min(Math.max(Number(pageSize) || 6, 1), 12);
    const offset = (safePage - 1) * safePageSize;

    if (this.backend === 'postgres') {
      const params = [];
      let where = 'WHERE is_published = true';
      if (category) {
        params.push(category);
        where += ` AND category = $${params.length}`;
      }
      const countRes = await this.pgPool.query(
        `SELECT count(*)::integer AS total FROM public.demo_catalog ${where}`,
        params
      );
      params.push(safePageSize, offset);
      const itemsRes = await this.pgPool.query(
        `SELECT id, slug, title, category, summary, duration_sec, accent
         FROM public.demo_catalog
         ${where}
         ORDER BY title ASC
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params
      );
      await this.pgPool.query(
        `INSERT INTO public.scrape_telemetry (route, client_kind, item_count, request_id)
         VALUES ('/api/demo/catalog', $1, $2, $3)`,
        [clientKind, itemsRes.rows.length, requestId]
      );
      return {
        items: itemsRes.rows,
        page: safePage,
        pageSize: safePageSize,
        total: countRes.rows[0]?.total || 0,
      };
    }

    return this._withDemoTransaction(async (state) => {
      const all = state.demoCatalog
        .filter((item) => item.is_published && (!category || item.category === category))
        .sort((a, b) => a.title.localeCompare(b.title));

      const slice = all.slice(offset, offset + safePageSize).map((item) => ({
        id: item.id,
        slug: item.slug,
        title: item.title,
        category: item.category,
        summary: item.summary,
        duration_sec: item.duration_sec,
        accent: item.accent,
      }));

      state.scrapeTelemetry.push({
        id: state.scrapeTelemetry.length + 1,
        route: '/api/demo/catalog',
        client_kind: clientKind,
        item_count: slice.length,
        request_id: requestId,
        created_at: new Date().toISOString(),
      });
      if (state.scrapeTelemetry.length > 500) {
        state.scrapeTelemetry.shift();
      }

      return {
        items: slice,
        page: safePage,
        pageSize: safePageSize,
        total: all.length,
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Admin Reconciliation & Overview
  // ---------------------------------------------------------------------------
  async reconcileStaleJobs({
    actorUserId,
    ttlMinutes = config.jobStaleTtlMinutes,
    requestId,
    isJobActiveFn,
  }) {
    if (this.backend === 'postgres') {
      const { rows } = await this.pgPool.query(
        `SELECT public.reconcile_stale_jobs($1, $2) AS result`,
        [ttlMinutes, requestId || null]
      );
      const summary = rows[0].result;
      if (actorUserId) {
        await this.pgPool.query(
          `SELECT public.record_audit_event($1, 'admin_reconcile_stale_jobs', 'video_jobs', NULL, $2, $3::jsonb)`,
          [actorUserId, requestId || null, JSON.stringify(summary)]
        );
      }
      return summary;
    }

    return this._withDemoTransaction(async (state) => {
      const cutoffMs = Date.now() - ttlMinutes * 60 * 1000;
      const cutoffIso = new Date(cutoffMs).toISOString();
      let refundedCount = 0;
      const refundedJobIds = [];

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
              request_id: requestId || null,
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
        refundedJobIds.push(job.id);
      }

      if (actorUserId) {
        const actor = state.profiles[actorUserId];
        state.auditLogs.push({
          id: crypto.randomUUID(),
          actor_user_id: actorUserId,
          actor_role: actor ? actor.role : 'admin',
          action: 'admin_reconcile_stale_jobs',
          target_type: 'video_jobs',
          target_id: null,
          request_id: requestId || null,
          metadata: {
            refunded_count: refundedCount,
            ttl_minutes: ttlMinutes,
            cutoff: cutoffIso,
            refunded_job_ids: refundedJobIds,
          },
          created_at: new Date().toISOString(),
        });
      }

      return {
        refunded_count: refundedCount,
        ttl_minutes: ttlMinutes,
        cutoff: cutoffIso,
        refunded_job_ids: refundedJobIds,
      };
    });
  }

  async getAdminOverviewStats() {
    if (this.backend === 'postgres') {
      const cutoff = new Date(
        Date.now() - config.jobStaleTtlMinutes * 60 * 1000
      ).toISOString();
      const [statusRes, staleRes, auditRes] = await Promise.all([
        this.pgPool.query(
          'SELECT status, count(*)::integer AS count FROM public.video_jobs GROUP BY status'
        ),
        this.pgPool.query(
          `SELECT count(*)::integer AS count FROM public.video_jobs
           WHERE status IN ('queued', 'processing') AND updated_at < $1`,
          [cutoff]
        ),
        this.pgPool.query(
          'SELECT id, actor_user_id, actor_role, action, request_id, metadata, created_at FROM public.audit_logs ORDER BY created_at DESC LIMIT 20'
        ),
      ]);
      const byStatus = {};
      for (const r of statusRes.rows) byStatus[r.status] = r.count;
      return {
        jobsByStatus: byStatus,
        staleJobCount: staleRes.rows[0]?.count || 0,
        recentAuditLogs: auditRes.rows,
      };
    }

    const state = await this._readDemoState();
    const cutoffMs = Date.now() - config.jobStaleTtlMinutes * 60 * 1000;
    const jobsByStatus = {};
    let staleJobCount = 0;

    for (const j of Object.values(state.videoJobs)) {
      jobsByStatus[j.status] = (jobsByStatus[j.status] || 0) + 1;
      if (
        ['queued', 'processing'].includes(j.status) &&
        new Date(j.updated_at).getTime() < cutoffMs
      ) {
        staleJobCount += 1;
      }
    }

    return {
      jobsByStatus,
      staleJobCount,
      recentAuditLogs: state.auditLogs.slice(-20).reverse(),
    };
  }

  async simulateInProcessWorkerRun(jobData, queue) {
    const { jobId, userId, productId, adBrief, requestId } = jobData;
    const memEntry = queue.memoryJobs.get(jobId);

    // Stage 1: Transition queued -> processing after 1.5s
    await new Promise((r) => setTimeout(r, 1500));
    await this._withDemoTransaction(async (state) => {
      const job = state.videoJobs[jobId];
      if (!job || job.status !== 'queued') return;
      const now = new Date().toISOString();
      job.status = 'processing';
      job.processing_started_at = now;
      job.attempts = 1;
      job.updated_at = now;
      if (memEntry) memEntry.state = 'active';
    });
    await queue.refreshMetrics();

    // Stage 2: Render sleep (5s in standalone local demo so reviewer sees live transitions)
    await new Promise((r) => setTimeout(r, 5000));

    if (String(adBrief || '').includes('[SIMULATE_TERMINAL_FAILURE]')) {
      await this.refundJobCredits({
        jobId,
        terminalStatus: 'failed',
        reason: 'Render pipeline encountered an unrecoverable upstream encoder fault.',
        requestId,
      });
      if (memEntry) memEntry.state = 'failed';
      queue.memoryDlq.push({ jobId, failedAt: new Date().toISOString() });
      metrics.jobsProcessedTotal.inc({ outcome: 'failed_refunded' });
      await queue.refreshMetrics();
      return;
    }

    // Stage 3: Finalize settled credits & write watermarked private artifact
    await this._withDemoTransaction(async (state) => {
      const job = state.videoJobs[jobId];
      if (!job || !['queued', 'processing'].includes(job.status)) return;
      const now = new Date().toISOString();
      const wm = crypto
        .createHmac('sha256', config.localDemoJwtSecret)
        .update(`${jobId}:${userId}:${now}`)
        .digest('hex')
        .slice(0, 16);
      const objectPath = `${userId}/${jobId}/render-${wm.slice(0, 8)}.mp4`;

      const acct = state.creditAccounts[userId];
      if (acct && acct.reserved_balance >= job.reserved_credits) {
        acct.reserved_balance -= job.reserved_credits;
        acct.updated_at = now;
      }

      state.creditLedger.push({
        id: crypto.randomUUID(),
        user_id: userId,
        job_id: jobId,
        entry_type: 'finalize',
        delta: 0,
        balance_after: acct ? acct.available_balance : 0,
        reserved_after: acct ? acct.reserved_balance : 0,
        reason: 'finalize settled generation debit',
        request_id: requestId || null,
        created_at: now,
      });

      state.storageObjects[objectPath] = {
        schema: 'edxso.rendered_video.v1',
        jobId,
        userId,
        productId: productId || null,
        outputObjectPath: objectPath,
        contentType: 'video/mp4',
        resolution: '1920x1080',
        fps: 30,
        durationSec: 15,
        forensicWatermark: `edxso-wm-${wm}`,
        completedAt: now,
      };

      job.status = 'completed';
      job.completed_at = now;
      job.output_object_path = objectPath;
      job.output_content_type = 'video/mp4';
      job.updated_at = now;
      if (memEntry) memEntry.state = 'completed';
    });

    metrics.jobsProcessedTotal.inc({ outcome: 'completed' });
    await queue.refreshMetrics();
  }

  async close() {
    if (this.pgPool) {
      await this.pgPool.end();
    }
  }
}

module.exports = {
  DataStore,
  StoreError,
  DEMO_STATE_REDIS_KEY,
  DEMO_LOCK_REDIS_KEY,
  DEFAULT_DEMO_USERS,
};
