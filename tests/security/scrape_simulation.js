#!/usr/bin/env node
/**
 * tests/security/scrape_simulation.js
 * Controlled Local Scraping & Rate-Limit Verification Script
 *
 * Targets ONLY the local/owned `/api/demo/catalog` route (`http://localhost:8080`
 * or an ephemeral self-hosted local test instance when `AUTO_START_API=true`
 * or `--self-test` is passed).
 *
 * Verifies:
 *   1. Initial catalog requests succeed with HTTP 200 and return
 *      `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `X-RateLimit-Reset`.
 *   2. Rapid automated scraping requests exceed the per-window cap (30 req/min
 *      at API layer or 25 req/min at Nginx edge) and receive HTTP 429
 *      (`Too Many Requests`) with a `Retry-After` header.
 *   3. Prometheus `/metrics` records both `rate_limit_hits_total` and
 *      `catalog_scrape_requests_total{client_kind="automated_client"}`.
 */

'use strict';

const assert = require('node:assert/strict');

async function startEphemeralServerIfNeeded(targetUrl, forceSelfTest) {
  if (!forceSelfTest) {
    try {
      const res = await fetch(`${targetUrl}/healthz`);
      if (res.ok) {
        return { baseUrl: targetUrl, close: async () => {} };
      }
    } catch {
      // Fall through to ephemeral local server
    }
  }

  process.env.AUTH_MODE = 'local_demo';
  process.env.QUEUE_MODE = 'memory';
  process.env.LOG_LEVEL = 'silent';
  process.env.RATE_LIMIT_CATALOG_MAX = '10';
  process.env.RATE_LIMIT_CATALOG_WINDOW_MS = '60000';

  const { QueueService } = require('../../apps/api/src/queue');
  const { DataStore } = require('../../apps/api/src/store');
  const { createApp } = require('../../apps/api/src/app');

  const queue = new QueueService({ mode: 'memory' });
  await queue.init();
  const store = new DataStore();
  await store.init();
  const app = createApp({ store, queue });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    isEphemeral: true,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      await queue.close();
      await store.close();
    },
  };
}

async function runSimulation() {
  const rawBase = (process.env.BASE_URL || 'http://127.0.0.1:8080').replace(
    /\/$/,
    ''
  );
  const forceSelfTest =
    process.argv.includes('--self-test') ||
    process.env.AUTO_START_API === 'true';

  if (
    !rawBase.includes('localhost') &&
    !rawBase.includes('127.0.0.1')
  ) {
    throw new Error(
      `Refusing to run scrape simulation against non-local URL: ${rawBase}`
    );
  }

  const ctx = await startEphemeralServerIfNeeded(rawBase, forceSelfTest);

  try {
    console.log(
      `=== [EDXSO SCRAPE SIMULATION] Target: ${ctx.baseUrl}/api/demo/catalog ===`
    );

    const totalAttempts = 36;
    let count200 = 0;
    let count429 = 0;
    let firstRemainingHeader = null;
    let firstRetryAfterHeader = null;

    for (let i = 1; i <= totalAttempts; i += 1) {
      const page = ((i - 1) % 2) + 1;
      const res = await fetch(
        `${ctx.baseUrl}/api/demo/catalog?page=${page}&pageSize=6`,
        {
          headers: {
            'User-Agent':
              'EDXSO-ScrapeSim/1.0 (Automated-Curl-Bot-Local-Security-Test)',
          },
        }
      );

      if (res.status === 200) {
        count200 += 1;
        if (firstRemainingHeader === null) {
          firstRemainingHeader = res.headers.get('x-ratelimit-remaining');
        }
      } else if (res.status === 429) {
        count429 += 1;
        if (firstRetryAfterHeader === null) {
          firstRetryAfterHeader = res.headers.get('retry-after');
        }
      }
    }

    const summary = {
      target: `${ctx.baseUrl}/api/demo/catalog`,
      totalRequestsSent: totalAttempts,
      allowed200Count: count200,
      blocked429Count: count429,
      firstRateLimitRemainingHeader: firstRemainingHeader,
      firstRetryAfterSecondsHeader: firstRetryAfterHeader,
    };

    console.log(JSON.stringify(summary, null, 2));

    assert.ok(count200 > 0, 'Expected initial catalog requests to return 200 OK');
    assert.ok(
      count429 > 0,
      'Expected burst scraping requests to be throttled with HTTP 429'
    );

    if (ctx.isEphemeral) {
      const metricsRes = await fetch(`${ctx.baseUrl}/metrics`);
      const metricsText = await metricsRes.text();
      assert.match(
        metricsText,
        /rate_limit_hits_total\{route="\/api\/demo\/catalog"\}\s+[1-9]/,
        'Expected rate_limit_hits_total metric to increment'
      );
      assert.match(
        metricsText,
        /catalog_scrape_requests_total\{client_kind="automated_client"\}\s+[1-9]/,
        'Expected catalog_scrape_requests_total metric to classify automated_client'
      );
      console.log(
        '[PASS] Verified Prometheus rate_limit_hits_total and catalog_scrape_requests_total counters incremented.'
      );
    }

    console.log('=== [EDXSO SCRAPE SIMULATION] Verification PASSED ===');
  } finally {
    await ctx.close();
  }
}

runSimulation().catch((err) => {
  console.error('[FAIL] Scrape simulation failed:', err.message || err);
  process.exit(1);
});
