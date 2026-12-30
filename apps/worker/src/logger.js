'use strict';

const pino = require('pino');
const { config } = require('./config');

const logger = pino({
  name: 'edxso-worker',
  level: config.logLevel,
  redact: {
    paths: [
      'password',
      '*.password',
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
