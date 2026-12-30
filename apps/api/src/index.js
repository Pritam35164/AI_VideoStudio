'use strict';

const { config } = require('./config');
const { logger } = require('./logger');
const { QueueService } = require('./queue');
const { DataStore } = require('./store');
const { createApp } = require('./app');

async function startServer() {
  const queue = new QueueService();
  await queue.init();

  const store = new DataStore({ redis: queue.redis });
  await store.init();

  if (queue.mode === 'memory' && config.nodeEnv !== 'test') {
    queue.onMemoryJobEnqueued = (jobData) => {
      store.simulateInProcessWorkerRun(jobData, queue).catch((err) => {
        logger.error({ err: err.message, job_id: jobData.jobId }, 'In-process worker error');
      });
    };
  }

  if (queue.mode === 'memory' && config.nodeEnv !== 'test') {
    queue.onMemoryJobEnqueued = (jobData) => {
      store.simulateInProcessWorkerRun(jobData, queue).catch((err) => {
        logger.error({ err: err.message, job_id: jobData.jobId }, 'In-process worker error');
      });
    };
  }

  const app = createApp({ store, queue });

  const server = app.listen(config.port, '0.0.0.0', () => {
    logger.info(
      {
        port: config.port,
        nodeEnv: config.nodeEnv,
        authMode: config.authMode,
        storeBackend: store.backend,
      },
      'EDXSO API service listening'
    );
  });

  const shutdown = async (signal) => {
    logger.info({ signal }, 'Shutting down EDXSO API service...');
    server.close(async () => {
      await queue.close();
      await store.close();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

if (require.main === module) {
  startServer().catch((err) => {
    logger.fatal({ err: err.message }, 'Failed to start EDXSO API service');
    process.exit(1);
  });
}

module.exports = { startServer };
