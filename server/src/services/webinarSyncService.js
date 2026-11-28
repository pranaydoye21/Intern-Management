import cron from 'node-cron';
import { DateTime } from 'luxon';
import { getWebinarAdapter } from '../adapters/webinargg.js';
import { AttendanceEngine } from './attendanceEngine.js';
import { logger, redactSensitiveString } from '../utils/logger.js';

let cronLock = false;
const activeSessionLocks = new Set();

export function computeSessionPlannedEndMs(session, timezone = 'Asia/Calcutta') {
  if (!session?.date) return null;
  const startTime = session.startTime && /^\d{2}:\d{2}$/.test(session.startTime)
    ? session.startTime
    : '23:59';
  const dt = DateTime.fromFormat(`${session.date} ${startTime}`, 'yyyy-MM-dd HH:mm', { zone: timezone });
  if (!dt.isValid) return null;
  return dt.toMillis() + Number(session.durationMinutes || 60) * 60_000;
}

/**
 * Sync one linked session with Webinar.gg API through the exact AttendanceEngine pipeline.
 * Idempotent: preserves manual overrides (`ov`) and existing aliases.
 */
export async function syncSessionWithWebinar(
  dataService,
  sessionId,
  { adapter = null, socketHub = null, isAutoPass = false } = {}
) {
  const id = Number(sessionId);
  if (activeSessionLocks.has(id)) {
    throw Object.assign(new Error('Sync already in progress for this session'), {
      status: 409,
      code: 'SYNC_IN_PROGRESS',
    });
  }

  activeSessionLocks.add(id);
  try {
    const session = await dataService.getSessionById(id);
    if (!session) {
      throw Object.assign(new Error('Session not found'), { status: 404, code: 'NOT_FOUND' });
    }
    if (!session.webinarId) {
      throw Object.assign(
        new Error('Session does not have a linked webinar.gg Webinar ID'),
        { status: 400, code: 'NO_WEBINAR_ID' }
      );
    }

    const activeAdapter = adapter || getWebinarAdapter('api');
    if (typeof activeAdapter.isConfigured === 'function' && !activeAdapter.isConfigured()) {
      const msg = 'Auto-sync failed - Webinar.gg API token not configured. Upload CSV instead.';
      await dataService.updateSession(id, {
        syncStatus: 'failed',
        lastSyncError: msg,
        syncAttempts: (session.syncAttempts || 0) + 1,
      });
      throw Object.assign(new Error(msg), { status: 501, code: 'WEBINAR_API_NOT_CONFIGURED' });
    }

    try {
      const engine = new AttendanceEngine(dataService);
      const parsed = await engine.parseUploadedReport({
        adapterType: 'api',
        externalId: session.webinarId,
        adapter: activeAdapter,
      });
      const preview = await engine.buildDryRunPreview({
        parseId: parsed.parseId,
        sessionId: session.id,
        mapping: parsed.detectedMapping,
        mode: 'auto',
        saveMapping: false,
      });
      const result = await engine.confirmPreview({
        previewId: preview.previewId,
        resolutions: [],
      });

      const now = Date.now();
      const nextPassCount = isAutoPass
        ? Math.min(2, (session.syncPassCount || 0) + 1)
        : Math.max(1, session.syncPassCount || 0);

      const updatedSession = await dataService.updateSession(id, {
        importedAt: now,
        syncStatus: 'synced',
        syncedAt: now,
        lastSyncError: '',
        syncPassCount: nextPassCount,
        syncAttempts: (session.syncAttempts || 0) + 1,
      });

      socketHub?.emitToManagers('session:synced', { session: updatedSession, result });
      logger.info('Synced webinar.gg attendance for session', {
        sessionId: id,
        presentCount: result.presentCount,
        absentCount: result.absentCount,
        unmatchedCount: result.unmatchedCount,
      });

      return { session: updatedSession, result };
    } catch (err) {
      const safeErr = redactSensitiveString(err?.message || 'Webinar.gg sync failed').slice(0, 260);
      await dataService.updateSession(id, {
        syncStatus: 'failed',
        lastSyncError: safeErr,
        syncAttempts: (session.syncAttempts || 0) + 1,
      });
      logger.warn('Webinar.gg sync failed for session', { sessionId: id, error: safeErr });
      const wrapped = Object.assign(new Error(safeErr), {
        status: err?.status || 502,
        code: err?.code || 'WEBINAR_SYNC_FAILED',
      });
      throw wrapped;
    }
  } finally {
    activeSessionLocks.delete(id);
  }
}

/**
 * Check all sessions and auto-sync completed webinars:
 * - Pass 1: once plannedEnd + 15 minutes has passed and session has not yet synced
 * - Pass 2: once again >= 60 minutes after Pass 1 to capture late webinar.gg data
 */
export async function runScheduledWebinarSync(
  dataService,
  { nowMs = Date.now(), adapter = null, socketHub = null } = {}
) {
  if (cronLock) {
    return { skipped: true, reason: 'lock_active', synced: [], failed: [] };
  }

  cronLock = true;
  const synced = [];
  const failed = [];

  try {
    const activeAdapter = adapter || getWebinarAdapter('api');
    if (typeof activeAdapter.isConfigured === 'function' && !activeAdapter.isConfigured()) {
      return { skipped: true, reason: 'api_not_configured', synced, failed };
    }

    const settings = await dataService.getSettings();
    const timezone = settings.attendance?.timezone || 'Asia/Calcutta';
    const sessions = await dataService.getAllSessions();

    for (const sess of sessions) {
      if (!sess.webinarId) continue;

      const plannedEndMs = computeSessionPlannedEndMs(sess, timezone);
      if (plannedEndMs === null) continue;

      const pass1Due = nowMs >= plannedEndMs + 15 * 60_000;
      const needsPass1 = pass1Due && (sess.syncPassCount || 0) === 0 && (sess.syncAttempts || 0) < 3;
      const needsPass2 =
        sess.syncStatus === 'synced' &&
        (sess.syncPassCount || 0) === 1 &&
        Boolean(sess.syncedAt) &&
        nowMs >= sess.syncedAt + 60 * 60_000;

      if (!needsPass1 && !needsPass2) continue;

      try {
        const res = await syncSessionWithWebinar(dataService, sess.id, {
          adapter: activeAdapter,
          socketHub,
          isAutoPass: true,
        });
        synced.push({ sessionId: sess.id, presentCount: res.result.presentCount });
      } catch (err) {
        failed.push({ sessionId: sess.id, error: redactSensitiveString(err.message) });
      }
    }

    return { skipped: false, synced, failed };
  } finally {
    cronLock = false;
  }
}

export function startWebinarSyncScheduler(dataService, { socketHub = null } = {}) {
  const task = cron.schedule('*/10 * * * *', () => {
    runScheduledWebinarSync(dataService, { socketHub }).catch((err) => {
      logger.error('Webinar auto-sync cron error', { error: err.message });
    });
  });

  // Also do a delayed startup check so missed webinars catch up shortly after restart
  const bootTimer = setTimeout(() => {
    runScheduledWebinarSync(dataService, { socketHub }).catch((err) => {
      logger.warn('Startup webinar catch-up sync error', { error: err.message });
    });
  }, 10_000);
  bootTimer.unref();

  return () => {
    clearTimeout(bootTimer);
    if (typeof task?.stop === 'function') task.stop();
  };
}
