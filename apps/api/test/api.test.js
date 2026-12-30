'use strict';

process.env.AUTH_MODE = 'local_demo';
process.env.QUEUE_MODE = 'memory';
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';

const test = require('node:test');
const assert = require('node:assert/strict');
const { QueueService } = require('../src/queue');
const { DataStore } = require('../src/store');
const { createApp } = require('../src/app');

async function startTestContext() {
  const queue = new QueueService({ mode: 'memory' });
  await queue.init();

  const store = new DataStore();
  await store.init();

  const app = createApp({ store, queue });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  async function request(pathname, options = {}) {
    const res = await fetch(`${baseUrl}${pathname}`, options);
    const contentType = res.headers.get('content-type') || '';
    const body = contentType.includes('application/json')
      ? await res.json()
      : await res.text();
    return { status: res.status, headers: res.headers, body };
  }

  async function loginAs(email, password = 'SyntheticPass!2026') {
    const res = await request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(res.status, 200, `Login failed for ${email}`);
    return res.body.accessToken;
  }

  return {
    queue,
    store,
    server,
    baseUrl,
    request,
    loginAs,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      await queue.close();
      await store.close();
    },
  };
}

test('healthz, readyz, and Prometheus /metrics endpoints work', async () => {
  const ctx = await startTestContext();
  try {
    const health = await ctx.request('/healthz');
    assert.equal(health.status, 200);
    assert.equal(health.body.status, 'ok');

    const ready = await ctx.request('/readyz');
    assert.equal(ready.status, 200);
    assert.equal(ready.body.status, 'ready');

    const metricsRes = await ctx.request('/metrics');
    assert.equal(metricsRes.status, 200);
    assert.match(metricsRes.body, /http_requests_total/);
    assert.match(metricsRes.body, /probe_success 1/);
  } finally {
    await ctx.close();
  }
});

test('auth, strict Zod input validation, and RBAC enforcement', async () => {
  const ctx = await startTestContext();
  try {
    // Unauthenticated request -> 401
    const unauth = await ctx.request('/api/credits/balance');
    assert.equal(unauth.status, 401);

    // Non-synthetic email rejected on signup
    const badSignup = await ctx.request('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'realperson@gmail.com',
        password: 'Password123!',
      }),
    });
    assert.equal(badSignup.status, 400);

    // Privilege-escalation attempt via extra role field rejected by strict schema
    const roleEscalationSignup = await ctx.request('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'attacker@example.test',
        password: 'Password123!',
        role: 'admin',
      }),
    });
    assert.equal(roleEscalationSignup.status, 400);

    // Normal user blocked from /api/admin/reconcile with 403
    const userAToken = await ctx.loginAs(
      'user.a@example.test',
      'SyntheticPassA!2026'
    );
    const forbiddenAdmin = await ctx.request('/api/admin/reconcile', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${userAToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    assert.equal(forbiddenAdmin.status, 403);

    // Admin user succeeds on /api/admin/reconcile
    const adminToken = await ctx.loginAs(
      'admin.studio@example.test',
      'SyntheticAdminPass!2026'
    );
    const okAdmin = await ctx.request('/api/admin/reconcile', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ttlMinutes: 10 }),
    });
    assert.equal(okAdmin.status, 200);
    assert.equal(typeof okAdmin.body.reconciliation.refunded_count, 'number');
  } finally {
    await ctx.close();
  }
});

test('idempotent credit reservation, compensating enqueue refund, and IDOR defense', async () => {
  const ctx = await startTestContext();
  try {
    const userAToken = await ctx.loginAs(
      'user.a@example.test',
      'SyntheticPassA!2026'
    );
    const userBToken = await ctx.loginAs(
      'user.b@example.test',
      'SyntheticPassB!2026'
    );

    // 1. First generation request reserves 10 credits (100 -> 90 available, 10 reserved)
    const idemKey = 'idem-test-key-0001';
    const gen1 = await ctx.request('/api/generate', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${userAToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': idemKey,
      },
      body: JSON.stringify({
        productName: 'Classroom Fraction Kit',
        adBrief: 'Clean 15-second classroom demonstration of fraction blocks.',
      }),
    });
    assert.equal(gen1.status, 202);
    assert.equal(gen1.body.idempotentReplay, false);
    assert.equal(gen1.body.availableBalance, 90);
    assert.equal(gen1.body.reservedBalance, 10);
    const jobId = gen1.body.jobId;

    // 2. Duplicate Idempotency-Key returns existing job without reserving again
    const genReplay = await ctx.request('/api/generate', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${userAToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': idemKey,
      },
      body: JSON.stringify({
        productName: 'Classroom Fraction Kit',
        adBrief: 'Clean 15-second classroom demonstration of fraction blocks.',
      }),
    });
    assert.equal(genReplay.status, 200);
    assert.equal(genReplay.body.idempotentReplay, true);
    assert.equal(genReplay.body.jobId, jobId);
    assert.equal(genReplay.body.availableBalance, 90);
    assert.equal(genReplay.body.reservedBalance, 10);

    // 3. Cross-user IDOR attempt by User B on User A's job -> 403 Forbidden
    const idorRead = await ctx.request(`/api/jobs/${jobId}`, {
      headers: { Authorization: `Bearer ${userBToken}` },
    });
    assert.equal(idorRead.status, 403);

    // 4. Simulated Redis enqueue failure triggers immediate compensating refund
    ctx.queue.forceEnqueueFailure = true;
    const genEnqueueFail = await ctx.request('/api/generate', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${userAToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem-test-key-enqueue-fail',
      },
      body: JSON.stringify({
        productName: 'Science Lab Goggles',
        adBrief: 'Show durable student lab goggles in chemistry class.',
      }),
    });
    assert.equal(genEnqueueFail.status, 503);
    assert.equal(genEnqueueFail.body.status, 'enqueue_failed');

    // Verify User A's balance was restored to 90 available / 10 reserved
    const credits = await ctx.request('/api/credits/balance', {
      headers: { Authorization: `Bearer ${userAToken}` },
    });
    assert.equal(credits.status, 200);
    assert.equal(credits.body.available, 90);
    assert.equal(credits.body.reserved, 10);
    assert.ok(
      credits.body.ledger.some((entry) => entry.entry_type === 'refund'),
      'Expected compensating refund ledger entry'
    );
  } finally {
    await ctx.close();
  }
});
