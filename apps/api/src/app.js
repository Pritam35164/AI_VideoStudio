'use strict';

const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const { config } = require('./config');
const { metricsMiddleware, register, metrics } = require('./metrics');
const { requestContextMiddleware } = require('./middleware/requestContext');
const { createAuthMiddleware, issueLocalDemoToken } = require('./middleware/auth');
const { createRateLimiter } = require('./middleware/rateLimit');
const {
  idempotencyKeySchema,
  loginSchema,
  signupSchema,
  createProductSchema,
  generateVideoSchema,
  catalogQuerySchema,
  reconcileBodySchema,
} = require('./validation/schemas');
const { StoreError } = require('./store');

function classifyClientUserAgent(uaRaw) {
  const ua = String(uaRaw || '').toLowerCase();
  if (!ua) return 'missing_ua';
  if (
    ua.includes('bot') ||
    ua.includes('scrape') ||
    ua.includes('spider') ||
    ua.includes('crawl') ||
    ua.includes('headless') ||
    ua.includes('playwright') ||
    ua.includes('puppeteer') ||
    ua.includes('python') ||
    ua.includes('curl') ||
    ua.includes('wget') ||
    ua.includes('axios') ||
    ua.includes('node-fetch')
  ) {
    return 'automated_client';
  }
  return 'browser';
}

function serializeJob(job, signedUrlInfo = null) {
  return {
    id: job.id,
    userId: job.user_id,
    productId: job.product_id || null,
    status: job.status,
    reservedCredits: job.reserved_credits,
    attempts: job.attempts,
    maxAttempts: job.max_attempts,
    adBrief: job.ad_brief || '',
    failureReason: job.failure_reason || null,
    queuedAt: job.queued_at,
    processingStartedAt: job.processing_started_at || null,
    completedAt: job.completed_at || null,
    failedAt: job.failed_at || null,
    refundedAt: job.refunded_at || null,
    createdAt: job.created_at,
    updatedAt: job.updated_at,
    signedDownloadUrl: signedUrlInfo ? signedUrlInfo.url : null,
    signedUrlExpiresInSeconds: signedUrlInfo
      ? signedUrlInfo.expiresInSeconds
      : null,
  };
}

function createApp({ store, queue }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const { requireAuth, requireRole } = createAuthMiddleware(store);

  // Security headers (defense-in-depth behind Nginx)
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          connectSrc: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
      crossOriginEmbedderPolicy: false,
    })
  );

  app.use(
    cors({
      origin: config.corsOrigin === '*' ? false : config.corsOrigin,
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'Idempotency-Key',
        'X-Request-Id',
        'X-Alert-Drill',
      ],
      exposedHeaders: [
        'X-Request-Id',
        'X-RateLimit-Limit',
        'X-RateLimit-Remaining',
        'X-RateLimit-Reset',
        'Retry-After',
      ],
    })
  );

  // 1 MB JSON payload guard (matches edge Nginx client_max_body_size 1m)
  app.use(express.json({ limit: '1mb', strict: true }));
  app.use(requestContextMiddleware);
  app.use(metricsMiddleware);

  // Rate limiters
  const authRateLimiter = createRateLimiter({
    routeLabel: '/api/auth',
    windowMs: config.rateLimits.authWindowMs,
    maxRequests: config.rateLimits.authMax,
  });

  const generateRateLimiter = createRateLimiter({
    routeLabel: '/api/generate',
    windowMs: config.rateLimits.generateWindowMs,
    maxRequests: config.rateLimits.generateMax,
    keyExtraFn: (req) => (req.user ? req.user.id : ''),
  });

  const catalogRateLimiter = createRateLimiter({
    routeLabel: '/api/demo/catalog',
    windowMs: config.rateLimits.catalogWindowMs,
    maxRequests: config.rateLimits.catalogMax,
  });

  // ---------------------------------------------------------------------------
  // Health, Readiness & Prometheus Metrics
  // ---------------------------------------------------------------------------
  app.get('/healthz', (req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'edxso-api',
      authMode: config.authMode,
      storeBackend: store.backend,
      timestamp: new Date().toISOString(),
    });
  });

  let syntheticProbeOverride = null;

  app.get('/readyz', async (req, res) => {
    const [storeOk, queueOk] = await Promise.all([
      store.checkReady(),
      queue.ping(),
    ]);

    const healthy =
      syntheticProbeOverride !== null
        ? syntheticProbeOverride
        : storeOk && queueOk;

    metrics.probeSuccess.set(healthy ? 1 : 0);

    res.status(healthy ? 200 : 503).json({
      status: healthy ? 'ready' : 'degraded',
      checks: {
        database: storeOk ? 'ok' : 'failed',
        redisQueue: queueOk ? 'ok' : 'failed',
        syntheticProbeOverride,
      },
      requestId: req.requestId,
      timestamp: new Date().toISOString(),
    });
  });

  // Env-gated alert drill endpoint (disabled unless ALERT_TEST_MODE=true and NODE_ENV!=production)
  app.post('/api/admin/alert-drill', requireAuth, requireRole('admin'), (req, res) => {
    if (!config.alertTestMode) {
      return res.status(403).json({
        error: 'alert_drill_disabled',
        message: 'ALERT_TEST_MODE is disabled in this environment.',
        requestId: req.requestId,
      });
    }
    const mode = req.body && req.body.probeHealthy;
    syntheticProbeOverride = typeof mode === 'boolean' ? mode : null;
    metrics.probeSuccess.set(syntheticProbeOverride === false ? 0 : 1);
    metrics.adminActionsTotal.inc({ action: 'alert_drill' });
    return res.status(200).json({
      status: 'ok',
      syntheticProbeOverride,
      requestId: req.requestId,
    });
  });

  app.get('/metrics', async (req, res) => {
    await queue.refreshMetrics();
    res.setHeader('Content-Type', register.contentType);
    res.end(await register.metrics());
  });

  // ---------------------------------------------------------------------------
  // Authentication Routes (/api/auth/*)
  // ---------------------------------------------------------------------------
  app.post('/api/auth/login', authRateLimiter, async (req, res, next) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'validation_error',
          details: parsed.error.issues,
          requestId: req.requestId,
        });
      }

      const { email, password } = parsed.data;

      if (config.authMode === 'local_demo') {
        const profile = await store.authenticateLocalDemoUser(email, password);
        if (!profile) {
          metrics.authFailuresTotal.inc({ reason: 'invalid_credentials' });
          return res.status(401).json({
            error: 'invalid_credentials',
            message: 'Invalid synthetic email or password.',
            requestId: req.requestId,
          });
        }

        const accessToken = await issueLocalDemoToken(profile);
        return res.status(200).json({
          accessToken,
          tokenType: 'Bearer',
          expiresIn: 28800,
          user: {
            id: profile.id,
            email: profile.email,
            displayName: profile.display_name,
            role: profile.role,
          },
          requestId: req.requestId,
        });
      }

      // Supabase Auth mode
      const sbRes = await fetch(
        `${config.supabaseUrl}/auth/v1/token?grant_type=password`,
        {
          method: 'POST',
          headers: {
            apikey: config.supabaseAnonKey || config.supabaseServiceRoleKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ email, password }),
        }
      );
      const sbBody = await sbRes.json().catch(() => ({}));
      if (!sbRes.ok || !sbBody.access_token) {
        metrics.authFailuresTotal.inc({ reason: 'invalid_credentials' });
        return res.status(401).json({
          error: 'invalid_credentials',
          message: 'Invalid email or password.',
          requestId: req.requestId,
        });
      }

      const profile = await store.getProfileById(sbBody.user.id);
      return res.status(200).json({
        accessToken: sbBody.access_token,
        tokenType: 'Bearer',
        expiresIn: sbBody.expires_in || 3600,
        user: {
          id: sbBody.user.id,
          email: sbBody.user.email,
          displayName:
            (profile && profile.display_name) ||
            sbBody.user.user_metadata?.display_name ||
            sbBody.user.email,
          role:
            (profile && profile.role) ||
            (sbBody.user.app_metadata?.role === 'admin' ? 'admin' : 'user'),
        },
        requestId: req.requestId,
      });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/auth/signup', authRateLimiter, async (req, res, next) => {
    try {
      const parsed = signupSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'validation_error',
          message: parsed.error.issues[0]?.message || 'Invalid signup payload',
          details: parsed.error.issues,
          requestId: req.requestId,
        });
      }

      const { email, password, displayName } = parsed.data;

      if (config.authMode === 'local_demo') {
        const profile = await store.signupLocalDemoUser({
          email,
          password,
          displayName,
        });
        const accessToken = await issueLocalDemoToken(profile);
        return res.status(201).json({
          accessToken,
          tokenType: 'Bearer',
          expiresIn: 28800,
          user: {
            id: profile.id,
            email: profile.email,
            displayName: profile.display_name,
            role: profile.role,
          },
          requestId: req.requestId,
        });
      }

      const sbRes = await fetch(`${config.supabaseUrl}/auth/v1/signup`, {
        method: 'POST',
        headers: {
          apikey: config.supabaseAnonKey || config.supabaseServiceRoleKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email,
          password,
          data: { display_name: displayName || email.split('@')[0] },
        }),
      });
      const sbBody = await sbRes.json().catch(() => ({}));
      if (!sbRes.ok) {
        return res.status(sbRes.status).json({
          error: 'signup_failed',
          message: sbBody.msg || sbBody.error_description || 'Signup failed',
          requestId: req.requestId,
        });
      }

      return res.status(201).json({
        accessToken: sbBody.access_token || null,
        user: {
          id: sbBody.user?.id || sbBody.id,
          email,
          displayName: displayName || email.split('@')[0],
          role: 'user',
        },
        requestId: req.requestId,
      });
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/auth/me', requireAuth, async (req, res) => {
    res.status(200).json({
      user: req.user,
      requestId: req.requestId,
    });
  });

  // ---------------------------------------------------------------------------
  // Products Routes (/api/products)
  // ---------------------------------------------------------------------------
  app.get('/api/products', requireAuth, async (req, res, next) => {
    try {
      const products = await store.listProducts(
        req.user.id,
        req.user.role === 'admin' && req.query.all === 'true'
      );
      return res.status(200).json({
        products,
        requestId: req.requestId,
      });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/products', requireAuth, async (req, res, next) => {
    try {
      const parsed = createProductSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'validation_error',
          details: parsed.error.issues,
          requestId: req.requestId,
        });
      }
      const product = await store.createProduct(req.user.id, parsed.data);
      return res.status(201).json({
        product,
        requestId: req.requestId,
      });
    } catch (err) {
      return next(err);
    }
  });

  // ---------------------------------------------------------------------------
  // Video Generation Route (POST /api/generate) — Atomic Ledger + Idempotency
  // ---------------------------------------------------------------------------
  app.post(
    '/api/generate',
    requireAuth,
    generateRateLimiter,
    async (req, res, next) => {
      try {
        // Safe env-gated alert drill for Task 3 screenshot verification
        if (
          config.alertTestMode &&
          req.headers['x-alert-drill'] === 'generate-fail'
        ) {
          metrics.generateRequestsTotal.inc({ outcome: 'error' });
          req.log.error(
            { user_id: req.user.id, alert_drill: true },
            'Simulated /api/generate 500 failure for alert drill (no credits deducted)'
          );
          return res.status(500).json({
            error: 'simulated_alert_drill_failure',
            message: 'Simulated failure in ALERT_TEST_MODE; zero credits were reserved.',
            requestId: req.requestId,
          });
        }

        const keyValidation = idempotencyKeySchema.safeParse(
          req.headers['idempotency-key']
        );
        if (!keyValidation.success) {
          return res.status(400).json({
            error: 'invalid_idempotency_key',
            message:
              keyValidation.error.issues[0]?.message ||
              'Valid Idempotency-Key header is required.',
            requestId: req.requestId,
          });
        }
        const idempotencyKey = keyValidation.data;

        const bodyValidation = generateVideoSchema.safeParse(req.body);
        if (!bodyValidation.success) {
          return res.status(400).json({
            error: 'validation_error',
            message:
              bodyValidation.error.issues[0]?.message || 'Invalid request body',
            details: bodyValidation.error.issues,
            requestId: req.requestId,
          });
        }

        const payload = bodyValidation.data;
        let productId = payload.productId || null;

        // If user submitted inline product metadata without an existing productId, create it first
        if (!productId && payload.productName) {
          const createdProduct = await store.createProduct(req.user.id, {
            name: payload.productName,
            description: payload.productDescription,
            thumbnailName: payload.thumbnailName,
            thumbnailBytes: payload.thumbnailBytes,
            thumbnailMime: payload.thumbnailMime,
            adBrief: payload.adBrief,
          });
          productId = createdProduct.id;
        }

        // Step 1: Single atomic DB/store transaction (reserve credits + insert queued job)
        let reservation;
        try {
          reservation = await store.createJobAndReserveCredits({
            userId: req.user.id,
            idempotencyKey,
            productId,
            adBrief: payload.adBrief,
            cost: config.generationCreditCost,
            requestId: req.requestId,
            maxAttempts: config.bullmqAttempts,
          });
        } catch (err) {
          if (err instanceof StoreError && err.code === 'insufficient_credits') {
            metrics.generateRequestsTotal.inc({
              outcome: 'insufficient_credits',
            });
          }
          throw err;
        }

        // Duplicate (user_id, idempotency_key) -> return existing job without re-charging
        if (reservation.already_existed) {
          metrics.generateRequestsTotal.inc({ outcome: 'idempotent_replay' });
          req.log.info(
            {
              user_id: req.user.id,
              job_id: reservation.job_id,
              idempotency_key: idempotencyKey,
            },
            'Idempotent replay for /api/generate returned existing job'
          );
          return res.status(200).json({
            jobId: reservation.job_id,
            status: reservation.status,
            reservedCredits: reservation.reserved_credits,
            availableBalance: reservation.available_balance,
            reservedBalance: reservation.reserved_balance,
            idempotentReplay: true,
            requestId: req.requestId,
          });
        }

        // Step 2: Enqueue BullMQ job; if enqueue fails, run immediate compensating refund
        try {
          await queue.enqueueVideoJob({
            jobId: reservation.job_id,
            userId: req.user.id,
            productId,
            adBrief: payload.adBrief,
            reservedCredits: reservation.reserved_credits,
            requestId: req.requestId,
          });
        } catch (enqueueErr) {
          req.log.error(
            {
              err: enqueueErr.message,
              user_id: req.user.id,
              job_id: reservation.job_id,
            },
            'BullMQ enqueue failed after credit reservation; executing compensating refund'
          );

          await store.refundJobCredits({
            jobId: reservation.job_id,
            terminalStatus: 'enqueue_failed',
            reason: 'Queue unavailable; reserved credits automatically refunded',
            requestId: req.requestId,
          });

          metrics.generateRequestsTotal.inc({ outcome: 'enqueue_failed' });
          metrics.jobsProcessedTotal.inc({ outcome: 'failed_refunded' });

          return res.status(503).json({
            error: 'queue_unavailable_refunded',
            message:
              'Video generation queue is temporarily unavailable. Your reserved credits have been refunded automatically.',
            jobId: reservation.job_id,
            status: 'enqueue_failed',
            refundedCredits: reservation.reserved_credits,
            requestId: req.requestId,
          });
        }

        metrics.generateRequestsTotal.inc({ outcome: 'queued' });
        req.log.info(
          {
            user_id: req.user.id,
            job_id: reservation.job_id,
            reserved_credits: reservation.reserved_credits,
          },
          'Video generation job queued and credits reserved'
        );

        return res.status(202).json({
          jobId: reservation.job_id,
          status: reservation.status,
          reservedCredits: reservation.reserved_credits,
          availableBalance: reservation.available_balance,
          reservedBalance: reservation.reserved_balance,
          idempotentReplay: false,
          requestId: req.requestId,
        });
      } catch (err) {
        return next(err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // Jobs Routes (/api/jobs, /api/jobs/:id, /api/jobs/:id/retry, /api/jobs/:id/artifact)
  // ---------------------------------------------------------------------------
  app.get('/api/jobs', requireAuth, async (req, res, next) => {
    try {
      const includeAllForAdmin =
        req.user.role === 'admin' && req.query.all === 'true';
      const jobs = await store.listJobs({
        userId: req.user.id,
        isAdmin: req.user.role === 'admin',
        includeAllForAdmin,
        limit: req.query.limit,
        offset: req.query.offset,
      });

      return res.status(200).json({
        jobs: jobs.map((j) => serializeJob(j)),
        requestId: req.requestId,
      });
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/jobs/:id', requireAuth, async (req, res, next) => {
    try {
      const job = await store.getJobById(req.params.id);
      if (!job) {
        return res.status(404).json({
          error: 'job_not_found',
          message: 'Video generation job not found.',
          requestId: req.requestId,
        });
      }

      if (job.user_id !== req.user.id && req.user.role !== 'admin') {
        metrics.authFailuresTotal.inc({ reason: 'idor_job_access_denied' });
        req.log.warn(
          {
            actor_user_id: req.user.id,
            target_job_id: job.id,
            owner_user_id: job.user_id,
          },
          'Blocked cross-user IDOR attempt on /api/jobs/:id'
        );
        return res.status(403).json({
          error: 'forbidden',
          message: 'You do not have permission to view this job.',
          requestId: req.requestId,
        });
      }

      let signedUrlInfo = null;
      if (job.status === 'completed' && job.output_object_path) {
        signedUrlInfo = await store.createShortLivedSignedUrl(job);
      }

      return res.status(200).json({
        job: serializeJob(job, signedUrlInfo),
        requestId: req.requestId,
      });
    } catch (err) {
      return next(err);
    }
  });

  // Short-lived signed URL verification endpoint for private artifact preview/download
  app.get('/api/jobs/:id/artifact', async (req, res, next) => {
    try {
      const sig = req.query.sig;
      const job = await store.getJobById(req.params.id);
      if (!job || job.status !== 'completed' || !job.output_object_path) {
        return res.status(404).json({
          error: 'artifact_not_found',
          message: 'Rendered artifact not found.',
          requestId: req.requestId,
        });
      }

      const valid = store.verifySignedDownloadToken(
        job.id,
        job.user_id,
        job.output_object_path,
        sig
      );
      if (!valid) {
        metrics.authFailuresTotal.inc({ reason: 'invalid_signed_url' });
        return res.status(403).json({
          error: 'invalid_or_expired_signed_url',
          message: 'Signed download link is invalid or has expired.',
          requestId: req.requestId,
        });
      }

      const stored = await store.getStoredArtifact(job.output_object_path);
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json({
        jobId: job.id,
        objectPath: job.output_object_path,
        contentType: job.output_content_type || 'video/mp4',
        artifact: stored || {
          format: 'mp4-manifest',
          durationSec: 15,
          resolution: '1920x1080',
          watermark: `edxso-verified-${job.id.slice(0, 8)}`,
          completedAt: job.completed_at,
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/jobs/:id/retry', requireAuth, async (req, res, next) => {
    try {
      const originalJob = await store.getJobById(req.params.id);
      if (!originalJob) {
        return res.status(404).json({
          error: 'job_not_found',
          message: 'Job not found.',
          requestId: req.requestId,
        });
      }

      if (originalJob.user_id !== req.user.id && req.user.role !== 'admin') {
        metrics.authFailuresTotal.inc({ reason: 'idor_job_retry_denied' });
        return res.status(403).json({
          error: 'forbidden',
          message: 'You do not have permission to retry this job.',
          requestId: req.requestId,
        });
      }

      const retryResult = await store.retryFailedJob({
        userId: originalJob.user_id,
        jobId: originalJob.id,
        requestId: req.requestId,
      });

      if (!retryResult.already_existed) {
        try {
          await queue.enqueueVideoJob({
            jobId: retryResult.job_id,
            userId: originalJob.user_id,
            productId: originalJob.product_id,
            adBrief: originalJob.ad_brief,
            reservedCredits: retryResult.reserved_credits,
            requestId: req.requestId,
          });
        } catch (enqueueErr) {
          await store.refundJobCredits({
            jobId: retryResult.job_id,
            terminalStatus: 'enqueue_failed',
            reason: 'Retry queue unavailable; reserved credits refunded',
            requestId: req.requestId,
          });
          return res.status(503).json({
            error: 'queue_unavailable_refunded',
            message:
              'Queue unavailable during retry; reserved credits were refunded.',
            jobId: retryResult.job_id,
            requestId: req.requestId,
          });
        }
      }

      return res.status(retryResult.already_existed ? 200 : 202).json({
        jobId: retryResult.job_id,
        previousJobId: originalJob.id,
        status: retryResult.status,
        reservedCredits: retryResult.reserved_credits,
        availableBalance: retryResult.available_balance,
        reservedBalance: retryResult.reserved_balance,
        idempotentReplay: Boolean(retryResult.already_existed),
        requestId: req.requestId,
      });
    } catch (err) {
      return next(err);
    }
  });

  // ---------------------------------------------------------------------------
  // Credits Balance & Append-Only Ledger Route (GET /api/credits/balance)
  // ---------------------------------------------------------------------------
  app.get('/api/credits/balance', requireAuth, async (req, res, next) => {
    try {
      const summary = await store.getCreditBalanceAndLedger(req.user.id, 40);
      return res.status(200).json({
        available: summary.available,
        reserved: summary.reserved,
        costPerGeneration: config.generationCreditCost,
        updatedAt: summary.updatedAt,
        ledger: summary.ledger,
        requestId: req.requestId,
      });
    } catch (err) {
      return next(err);
    }
  });

  // ---------------------------------------------------------------------------
  // Controlled Scraping Target Route (GET /api/demo/catalog)
  // ---------------------------------------------------------------------------
  app.get('/api/demo/catalog', catalogRateLimiter, async (req, res, next) => {
    try {
      const parsed = catalogQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'validation_error',
          details: parsed.error.issues,
          requestId: req.requestId,
        });
      }

      const clientKind = classifyClientUserAgent(req.headers['user-agent']);
      metrics.catalogScrapeRequestsTotal.inc({ client_kind: clientKind });

      const result = await store.listDemoCatalog({
        page: parsed.data.page,
        pageSize: parsed.data.pageSize,
        category: parsed.data.category || null,
        clientKind,
        requestId: req.requestId,
      });

      return res.status(200).json({
        items: result.items,
        pagination: {
          page: result.page,
          pageSize: result.pageSize,
          total: result.total,
          totalPages: Math.ceil(result.total / result.pageSize),
        },
        telemetry: {
          clientKind,
          rateLimitMaxPerMinute: config.rateLimits.catalogMax,
        },
        requestId: req.requestId,
      });
    } catch (err) {
      return next(err);
    }
  });

  // ---------------------------------------------------------------------------
  // Admin Routes (/api/admin/overview, /api/admin/reconcile)
  // ---------------------------------------------------------------------------
  app.get(
    '/api/admin/overview',
    requireAuth,
    requireRole('admin'),
    async (req, res, next) => {
      try {
        const [queueSummary, dbStats] = await Promise.all([
          queue.getQueueSummary(),
          store.getAdminOverviewStats(),
        ]);

        const nowSec = Math.floor(Date.now() / 1000);
        const heartbeatAgeSec =
          queueSummary.workerLastHeartbeatEpochSec > 0
            ? Math.max(nowSec - queueSummary.workerLastHeartbeatEpochSec, 0)
            : null;

        return res.status(200).json({
          queue: queueSummary,
          workerHeartbeatAgeSeconds: heartbeatAgeSec,
          jobsByStatus: dbStats.jobsByStatus,
          staleJobCount: dbStats.staleJobCount,
          recentAuditLogs: dbStats.recentAuditLogs,
          requestId: req.requestId,
        });
      } catch (err) {
        return next(err);
      }
    }
  );

  app.post(
    '/api/admin/reconcile',
    requireAuth,
    requireRole('admin'),
    async (req, res, next) => {
      try {
        const parsed = reconcileBodySchema.safeParse(req.body || {});
        if (!parsed.success) {
          return res.status(400).json({
            error: 'validation_error',
            details: parsed.error.issues,
            requestId: req.requestId,
          });
        }

        const ttlMinutes =
          parsed.data.ttlMinutes ?? config.jobStaleTtlMinutes;

        metrics.adminActionsTotal.inc({ action: 'reconcile' });

        const result = await store.reconcileStaleJobs({
          actorUserId: req.user.id,
          ttlMinutes,
          requestId: req.requestId,
          isJobActiveFn: (jobId) => queue.isJobActiveInQueue(jobId),
        });

        if (result.refunded_count > 0) {
          metrics.jobsProcessedTotal.inc(
            { outcome: 'abandoned_refunded' },
            result.refunded_count
          );
        }

        req.log.info(
          {
            actor_user_id: req.user.id,
            refunded_count: result.refunded_count,
            ttl_minutes: ttlMinutes,
          },
          'Admin triggered stale-job reconciliation'
        );

        return res.status(200).json({
          reconciliation: result,
          requestId: req.requestId,
        });
      } catch (err) {
        return next(err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // 404 & Centralized Sanitized Error Handler
  // ---------------------------------------------------------------------------
  app.use((req, res) => {
    res.status(404).json({
      error: 'not_found',
      message: 'Requested endpoint does not exist.',
      requestId: req.requestId,
    });
  });

  app.use((err, req, res, _next) => {
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      return res.status(400).json({
        error: 'malformed_json',
        message: 'Request body contains malformed JSON.',
        requestId: req.requestId,
      });
    }

    if (err.type === 'entity.too.large') {
      return res.status(413).json({
        error: 'payload_too_large',
        message: 'Request body exceeds the 1 MB maximum size limit.',
        requestId: req.requestId,
      });
    }

    if (err instanceof StoreError) {
      return res.status(err.httpStatus || 400).json({
        error: err.code,
        message: err.message,
        requestId: req.requestId,
      });
    }

    req.log?.error({ err: err.message }, 'Unhandled API error');
    return res.status(500).json({
      error: 'internal_server_error',
      message: 'An unexpected error occurred. Reference requestId for support.',
      requestId: req.requestId,
    });
  });

  return app;
}

module.exports = {
  createApp,
  classifyClientUserAgent,
};
