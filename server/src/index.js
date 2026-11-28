import http from 'node:http';
import { env, validateStartupEnv } from './config/env.js';
import { logger } from './utils/logger.js';
import { dataService } from './storage/dataService.js';
import { setupSocketServer } from './services/socketService.js';
import { startDailyMaintenanceScheduler } from './services/backupService.js';
import { startWebinarSyncScheduler } from './services/webinarSyncService.js';
import { createApp } from './app.js';

async function bootstrap() {
  validateStartupEnv({
    requireWebinarToken: env.nodeEnv === 'production' || process.env.REQUIRE_WEBINAR_TOKEN === 'true',
  });

  if (!env.webinarGgApiToken) {
    logger.warn(
      'WEBINARGG_API_TOKEN is missing from server/.env. Webinar.gg auto-sync is disabled until configured; CSV/XLSX import remains active.'
    );
  }

  await dataService.init();

  const server = http.createServer();
  const socketHub = setupSocketServer(server, dataService);
  const app = createApp({ dataService, socketHub, enableRateLimit: true });

  server.on('request', app);

  const stopMaintenanceScheduler = startDailyMaintenanceScheduler(dataService);
  const stopWebinarSyncScheduler = startWebinarSyncScheduler(dataService, { socketHub });

  server.listen(env.port, () => {
    logger.info(`Intern Management Server listening on http://localhost:${env.port}`, {
      dataDir: env.dataDir,
      nodeEnv: env.nodeEnv,
      webinarGgConfigured: Boolean(env.webinarGgApiToken),
    });
  });

  const shutdown = (signal) => {
    logger.info(`Received ${signal}, shutting down gracefully`);
    stopMaintenanceScheduler();
    stopWebinarSyncScheduler();
    socketHub.io.close();
    server.close(() => process.exit(0));
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  logger.error('Fatal server startup error', { error: err.message, stack: err.stack });
  process.exit(1);
});
