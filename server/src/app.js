import express from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from './config/env.js';
import { createAuthRouter } from './routes/auth.js';
import { createStudentsRouter } from './routes/students.js';
import { createTasksRouter } from './routes/tasks.js';
import { createSessionsRouter } from './routes/sessions.js';
import { createAttendanceRouter } from './routes/attendance.js';
import { createReportsRouter } from './routes/reports.js';
import { createSettingsRouter } from './routes/settings.js';
import { createWebhooksRouter } from './routes/webhooks.js';
import { csrfProtectionMiddleware } from './middleware/auth.js';
import { createApiLimiter, createLoginLimiter } from './middleware/rateLimit.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createApp({
  dataService,
  socketHub = null,
  enableRateLimit = false,
  extraRoutes = null,
  webinarAdapter = null,
} = {}) {
  const app = express();

  const allowedOrigins = env.clientUrl
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(
    helmet({
      referrerPolicy: { policy: 'no-referrer' },
      hsts: env.nodeEnv === 'production' ? { maxAge: 31536000, includeSubDomains: true } : false,
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
          imgSrc: ["'self'", 'data:', 'blob:'],
          frameSrc: ["'self'", 'blob:'],
          frameAncestors: ["'none'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          connectSrc: ["'self'", 'ws:', 'wss:', ...allowedOrigins],
        },
      },
    })
  );

  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin || allowedOrigins.includes(origin) || env.nodeEnv !== 'production') {
          return cb(null, true);
        }
        return cb(new Error('Not allowed by CORS'));
      },
      credentials: true,
    })
  );

  app.use(cookieParser());
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  if (enableRateLimit) {
    app.use('/api', createApiLimiter());
  }

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  // Webhooks verified via HMAC signature before cookie CSRF guard
  app.use('/api/webhooks', createWebhooksRouter(dataService, { socketHub, adapter: webinarAdapter }));

  app.use('/api', csrfProtectionMiddleware());

  const loginLimiter = enableRateLimit ? createLoginLimiter() : null;
  app.use('/api/auth', createAuthRouter(dataService, { loginLimiter }));
  app.use('/api/students', createStudentsRouter(dataService));
  app.use('/api/tasks', createTasksRouter(dataService, socketHub));
  app.use('/api/sessions', createSessionsRouter(dataService, socketHub));
  app.use('/api/attendance', createAttendanceRouter(dataService));
  app.use('/api/reports', createReportsRouter(dataService));
  app.use('/api/settings', createSettingsRouter(dataService));

  if (typeof extraRoutes === 'function') {
    extraRoutes(app, { dataService, socketHub });
  }

  app.use('/api', notFoundHandler);

  // Serve built frontend in production if client/dist exists
  const clientDistDir = path.resolve(__dirname, '../../client/dist');
  if (env.nodeEnv === 'production' && fs.existsSync(clientDistDir)) {
    app.use(express.static(clientDistDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) return next();
      res.sendFile(path.join(clientDistDir, 'index.html'));
    });
  }

  app.use(errorHandler);

  return app;
}
