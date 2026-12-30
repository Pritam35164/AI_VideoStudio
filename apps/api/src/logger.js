'use strict';

const pino = require('pino');
const { config } = require('./config');

const logger = pino({
  name: 'edxso-api',
  level: config.logLevel,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'password',
      '*.password',
      'token',
      '*.token',
      'serviceRoleKey',
      'SUPABASE_SERVICE_ROLE_KEY',
      'DATABASE_URL',
      'REDIS_PASSWORD',
    ],
    censor: '[REDACTED]',
  },
  formatters: {
    level(label) {
      return { level: label };
    },
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});

module.exports = { logger };
