'use strict';

const crypto = require('crypto');
const { logger } = require('../logger');

function sanitizeRequestId(raw) {
  if (!raw || typeof raw !== 'string') return crypto.randomUUID();
  const trimmed = raw.trim();
  if (/^[a-zA-Z0-9._:-]{8,128}$/.test(trimmed)) {
    return trimmed;
  }
  return crypto.randomUUID();
}

function requestContextMiddleware(req, res, next) {
  const requestId = sanitizeRequestId(req.headers['x-request-id']);
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  req.log = logger.child({
    request_id: requestId,
    method: req.method,
    path: req.originalUrl || req.url,
  });

  next();
}

module.exports = {
  requestContextMiddleware,
};
