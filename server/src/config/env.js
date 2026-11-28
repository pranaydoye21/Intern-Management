import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverRoot = path.resolve(__dirname, '../..');
const repoRoot = path.resolve(serverRoot, '..');

// Load server/.env first, then fallback to root .env
const serverEnvPath = path.join(serverRoot, '.env');
const rootEnvPath = path.join(repoRoot, '.env');
if (fs.existsSync(serverEnvPath)) {
  dotenv.config({ path: serverEnvPath });
} else if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}

const rawDataDir = process.env.DATA_DIR || '../data';
const resolvedDataDir = path.isAbsolute(rawDataDir)
  ? rawDataDir
  : path.resolve(serverRoot, rawDataDir);

export const env = {
  port: Number(process.env.PORT || 5000),
  nodeEnv: process.env.NODE_ENV || 'development',
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',
  jwtSecret:
    process.env.JWT_SECRET ||
    'dev-only-insecure-secret-change-in-production-min-32-chars',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '8h',
  managerName: process.env.MANAGER_NAME || 'Program Manager',
  managerEmail: (process.env.MANAGER_EMAIL || 'manager@psk.local').toLowerCase().trim(),
  managerPassword: process.env.MANAGER_PASSWORD || 'ChangeMe@2026!',
  webinarGgApiToken: (process.env.WEBINARGG_API_TOKEN || '').trim(),
  webinarGgBaseUrl: (process.env.WEBINARGG_BASE_URL || 'https://webinar-api.webinar.gg/api/v1').trim(),
  webinarGgWebhookSecret: (process.env.WEBINARGG_WEBHOOK_SECRET || '').trim(),
  backupEncryptionKey: (process.env.BACKUP_ENCRYPTION_KEY || '').trim(),
  dataDir: resolvedDataDir,
  samplesDir: path.resolve(repoRoot, 'samples'),
  defaultTimezone: process.env.DEFAULT_TIMEZONE || 'Asia/Calcutta',
  defaultSessionMinutes: Number(process.env.DEFAULT_SESSION_MINUTES || 60),
  defaultMinMinutes: Number(process.env.DEFAULT_MIN_MINUTES || 30),
  defaultLowAttendancePct: Number(process.env.DEFAULT_LOW_ATTENDANCE_PCT || 75),
  backupKeepCount: Number(process.env.BACKUP_KEEP_COUNT || 7),
  defaultMaxPdfMB: Number(process.env.DEFAULT_MAX_PDF_MB || 2),
  defaultStorageLimitMB: Number(process.env.DEFAULT_STORAGE_LIMIT_MB || 500),
  defaultStorageWarningPct: Number(process.env.DEFAULT_STORAGE_WARNING_PCT || 80),
  defaultCleanupTaskDays: Number(process.env.DEFAULT_CLEANUP_TASK_DAYS || 30),
  defaultCleanupReviewedDays: Number(process.env.DEFAULT_CLEANUP_REVIEWED_DAYS || 7),
  isDefaultJwtSecret: !process.env.JWT_SECRET,
};

export function validateStartupEnv({ requireWebinarToken = false } = {}) {
  if (env.isDefaultJwtSecret && env.nodeEnv === 'production') {
    throw new Error('JWT_SECRET must be set in production');
  }
  if ((requireWebinarToken || env.nodeEnv === 'production') && !env.webinarGgApiToken) {
    throw new Error(
      'WEBINARGG_API_TOKEN is missing from server .env. Set WEBINARGG_API_TOKEN and WEBINARGG_BASE_URL before starting the server.'
    );
  }
}
