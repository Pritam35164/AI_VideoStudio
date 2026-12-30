'use strict';

const { metrics } = require('../metrics');

function extractClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function createRateLimiter({ routeLabel, windowMs, maxRequests, keyExtraFn }) {
  const buckets = new Map();

  // Periodic cleanup without keeping the event loop alive
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [k, entry] of buckets.entries()) {
      if (now >= entry.resetAt) {
        buckets.delete(k);
      }
    }
  }, Math.max(windowMs, 15_000));
  if (cleanupTimer.unref) cleanupTimer.unref();

  return function rateLimitMiddleware(req, res, next) {
    const now = Date.now();
    const ip = extractClientIp(req);
    const extra = keyExtraFn ? keyExtraFn(req) : '';
    const key = `${ip}:${extra}`;

    let entry = buckets.get(key);
    if (!entry || now >= entry.resetAt) {
      entry = {
        count: 0,
        resetAt: now + windowMs,
      };
      buckets.set(key, entry);
    }

    entry.count += 1;
    const remaining = Math.max(maxRequests - entry.count, 0);
    const resetSeconds = Math.max(Math.ceil((entry.resetAt - now) / 1000), 1);

    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(resetSeconds));

    if (entry.count > maxRequests) {
      res.setHeader('Retry-After', String(resetSeconds));
      metrics.rateLimitHitsTotal.inc({ route: routeLabel });
      req.log?.warn(
        { route: routeLabel, client_ip: ip, count: entry.count, max: maxRequests },
        'Rate limit exceeded'
      );
      return res.status(429).json({
        error: 'rate_limit_exceeded',
        message: `Too many requests to ${routeLabel}. Retry after ${resetSeconds}s.`,
        retryAfterSeconds: resetSeconds,
        requestId: req.requestId,
      });
    }

    return next();
  };
}

module.exports = {
  createRateLimiter,
  extractClientIp,
};
