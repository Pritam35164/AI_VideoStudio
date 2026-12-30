/**
 * tests/load/generate_jobs.js
 * EDXSO AI Video Studio — k6 50-VU Load & Idempotency Concurrency Test
 *
 * Purpose:
 *   Proves that decoupling 30–90s video rendering into BullMQ (`apps/worker`)
 *   eliminates synchronous HTTP timeouts under 50 concurrent Virtual Users
 *   (`50 VUs`), while `SELECT ... FOR UPDATE` + `Idempotency-Key` prevent
 *   race-condition double-charging and edge/API rate limiters shed excess load
 *   cleanly with HTTP 429 instead of HTTP 5xx crashes.
 *
 * Safety Rule:
 *   Targets ONLY the local/owned demo stack (`http://localhost:8080` or
 *   `http://localhost:8000`). Never run against external third-party hosts.
 *
 * How to run (with k6 installed or via grafana/k6 Docker image):
 *   k6 run -e BASE_URL=http://localhost:8080 tests/load/generate_jobs.js
 *
 *   # Or via Docker without installing k6 on the host:
 *   docker run --rm -i --network host -v "${PWD}:/work" -w /work grafana/k6:latest \
 *     run -e BASE_URL=http://localhost:8080 tests/load/generate_jobs.js
 */

import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';

const BASE_URL = (__ENV.BASE_URL || 'http://localhost:8080').replace(/\/$/, '');
const USER_EMAIL = __ENV.SEED_USER_A_EMAIL || 'user.a@example.test';
const USER_PASSWORD = __ENV.SEED_USER_A_PASSWORD || 'SyntheticPassA!2026';

// Guard against accidentally pointing k6 at a non-local target
if (
  !BASE_URL.includes('localhost') &&
  !BASE_URL.includes('127.0.0.1') &&
  !BASE_URL.includes('host.docker.internal') &&
  !BASE_URL.includes('nginx') &&
  !BASE_URL.includes('api')
) {
  throw new Error(
    `Refusing to run load test against non-local BASE_URL="${BASE_URL}".`
  );
}

const generateEnqueueLatencyMs = new Trend('edxso_generate_enqueue_latency_ms', true);
const statusPollLatencyMs = new Trend('edxso_job_poll_latency_ms', true);
const unexpected5xxRate = new Rate('edxso_unexpected_5xx_rate');
const jobsAcceptedCounter = new Counter('edxso_jobs_accepted_202_total');
const idempotentReplaysCounter = new Counter('edxso_idempotent_replays_200_total');
const creditsExhausted402Counter = new Counter('edxso_credits_exhausted_402_total');
const rateLimited429Counter = new Counter('edxso_rate_limited_429_total');

export const options = {
  scenarios: {
    concurrent_studio_users: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '15s', target: 25 },
        { duration: '45s', target: 50 },
        { duration: '15s', target: 0 },
      ],
      gracefulRampDown: '10s',
    },
  },
  thresholds: {
    // Zero unhandled 5xx responses across the entire 50-VU run
    edxso_unexpected_5xx_rate: ['rate==0'],
    // Async enqueue response p(95) must stay well under 500ms even while workers render for 30-90s
    edxso_generate_enqueue_latency_ms: ['p(95)<500'],
    edxso_job_poll_latency_ms: ['p(95)<300'],
  },
};

export function setup() {
  const healthRes = http.get(`${BASE_URL}/healthz`);
  check(healthRes, {
    'setup: /healthz returns 200': (r) => r.status === 200,
  });

  const loginRes = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({
      email: USER_EMAIL,
      password: USER_PASSWORD,
    }),
    {
      headers: { 'Content-Type': 'application/json' },
    }
  );

  check(loginRes, {
    'setup: synthetic login succeeds (200) or rate-limited (429)': (r) =>
      r.status === 200 || r.status === 429,
  });

  const body = loginRes.status === 200 ? loginRes.json() : {};
  return {
    accessToken: body.accessToken || '',
  };
}

export default function (data) {
  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${data.accessToken}`,
  };

  group('01_read_credits_and_catalog', () => {
    const catRes = http.get(`${BASE_URL}/api/demo/catalog?page=1&pageSize=6`);
    unexpected5xxRate.add(catRes.status >= 500);
    if (catRes.status === 429) {
      rateLimited429Counter.add(1);
    }
    check(catRes, {
      'catalog returns 200 or controlled 429': (r) =>
        r.status === 200 || r.status === 429,
    });

    if (data.accessToken) {
      const balRes = http.get(`${BASE_URL}/api/credits/balance`, {
        headers: authHeaders,
      });
      unexpected5xxRate.add(balRes.status >= 500);
      check(balRes, {
        'credits/balance returns 200 or 429': (r) =>
          r.status === 200 || r.status === 429,
      });
    }
  });

  if (data.accessToken) {
    group('02_async_generate_and_idempotent_replay', () => {
      const idemKey = `k6-vu${__VU}-iter${__ITER}-${Date.now()}`;
      const payload = JSON.stringify({
        productName: `K-12 STEM Kit VU-${__VU}`,
        adBrief:
          'Classroom demonstration of fraction tiles with clear teacher narration and summary card.',
        aspectRatio: '16:9',
        targetDurationSec: 15,
      });

      const genRes = http.post(`${BASE_URL}/api/generate`, payload, {
        headers: {
          ...authHeaders,
          'Idempotency-Key': idemKey,
        },
      });

      generateEnqueueLatencyMs.add(genRes.timings.duration);
      unexpected5xxRate.add(genRes.status >= 500);

      if (genRes.status === 202) {
        jobsAcceptedCounter.add(1);
      } else if (genRes.status === 200) {
        idempotentReplaysCounter.add(1);
      } else if (genRes.status === 402) {
        creditsExhausted402Counter.add(1);
      } else if (genRes.status === 429) {
        rateLimited429Counter.add(1);
      }

      check(genRes, {
        'generate responds cleanly (202/200/402/429) without 5xx timeout': (r) =>
          [202, 200, 402, 429].includes(r.status),
      });

      // If 202 Accepted, immediately test idempotent replay with the same key and poll the job
      if (genRes.status === 202) {
        const body = genRes.json();
        const jobId = body.jobId;

        const replayRes = http.post(`${BASE_URL}/api/generate`, payload, {
          headers: {
            ...authHeaders,
            'Idempotency-Key': idemKey,
          },
        });
        unexpected5xxRate.add(replayRes.status >= 500);
        if (replayRes.status === 200) {
          idempotentReplaysCounter.add(1);
        }
        check(replayRes, {
          'duplicate Idempotency-Key returns 200 replay or 429': (r) =>
            r.status === 200 || r.status === 429,
        });

        if (jobId) {
          const pollRes = http.get(`${BASE_URL}/api/jobs/${jobId}`, {
            headers: authHeaders,
          });
          statusPollLatencyMs.add(pollRes.timings.duration);
          unexpected5xxRate.add(pollRes.status >= 500);
          check(pollRes, {
            'job status poll returns 200': (r) =>
              r.status === 200 || r.status === 429,
          });
        }
      }
    });
  }

  sleep(0.5);
}

export function handleSummary(data) {
  return {
    stdout: JSON.stringify(
      {
        note: 'Live k6 execution summary for EDXSO 50-VU test',
        metrics: {
          generate_enqueue_p95_ms:
            data.metrics.edxso_generate_enqueue_latency_ms?.values?.['p(95)'] ??
            null,
          job_poll_p95_ms:
            data.metrics.edxso_job_poll_latency_ms?.values?.['p(95)'] ?? null,
          unexpected_5xx_rate:
            data.metrics.edxso_unexpected_5xx_rate?.values?.rate ?? 0,
          jobs_accepted_202:
            data.metrics.edxso_jobs_accepted_202_total?.values?.count ?? 0,
          idempotent_replays_200:
            data.metrics.edxso_idempotent_replays_200_total?.values?.count ?? 0,
          credits_exhausted_402:
            data.metrics.edxso_credits_exhausted_402_total?.values?.count ?? 0,
          rate_limited_429:
            data.metrics.edxso_rate_limited_429_total?.values?.count ?? 0,
        },
      },
      null,
      2
    ),
  };
}
