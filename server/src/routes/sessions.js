import express from 'express';
import crypto from 'node:crypto';
import multer from 'multer';
import { asyncHandler, validateBody } from '../middleware/errorHandler.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import {
  createSessionSchema,
  overrideAttendanceSchema,
  updateSessionSchema,
} from '../validators/schemas.js';
import { getSessionAttendanceDetail } from '../services/reportService.js';
import { AttendanceEngine } from '../services/attendanceEngine.js';
import { getWebinarAdapter } from '../adapters/webinargg.js';
import { syncSessionWithWebinar } from '../services/webinarSyncService.js';
import { normalizeNameKey, trackToCode } from '../utils/normalize.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

export function createSessionsRouter(dataService, socketHub = null) {
  const router = express.Router();
  const { requireAuth, requireRole } = createAuthMiddleware(dataService);
  const engine = new AttendanceEngine(dataService);

  router.use(requireAuth(), requireRole('manager'));

  // List available webinars from Webinar.gg API (for dropdown when creating/linking sessions)
  router.get(
    '/webinars/list',
    asyncHandler(async (_req, res) => {
      const adapter = getWebinarAdapter('api');
      if (!adapter.isConfigured()) {
        return res.json({
          configured: false,
          items: [],
          message: 'WEBINARGG_API_TOKEN is not configured in server .env',
        });
      }
      const items = await adapter.listWebinars();
      return res.json({ configured: true, items });
    })
  );

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const {
        track = 'Python Full Stack',
        startDate = '',
        endDate = '',
        search = '',
        page = '1',
        limit = '25',
      } = req.query;

      let sessions = await dataService.getAllSessions();
      const filterCode = trackToCode(track, { allowBoth: true });

      if (filterCode === 'PY' || filterCode === 'MERN') {
        sessions = sessions.filter((s) => s.trackCode === filterCode || s.trackCode === 'BOTH');
      }
      if (startDate) sessions = sessions.filter((s) => s.date >= startDate);
      if (endDate) sessions = sessions.filter((s) => s.date <= endDate);
      if (search && String(search).trim()) {
        const q = String(search).trim().toLowerCase();
        sessions = sessions.filter((s) => s.title.toLowerCase().includes(q));
      }

      sessions = [...sessions].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);

      const safeLimit = Math.min(2000, Math.max(1, Number(limit) || 25));
      const totalItems = sessions.length;
      const totalPages = Math.max(1, Math.ceil(totalItems / safeLimit));
      const safePage = Math.min(totalPages, Math.max(1, Number(page) || 1));
      const start = (safePage - 1) * safeLimit;
      const pageSlice = sessions.slice(start, start + safeLimit);

      const students = await dataService.getAllStudentsHydrated();
      const items = await Promise.all(
        pageSlice.map(async (session) => {
          const att = await dataService.getAttendance(session.id);
          const eligible = students.filter((st) => {
            if (session.trackCode !== 'BOTH' && st.trackCode !== session.trackCode) return false;
            if ((filterCode === 'PY' || filterCode === 'MERN') && st.trackCode !== filterCode) return false;
            return true;
          });
          const minMap = new Map(att.p);
          let presentCount = 0;
          for (const st of eligible) {
            const mins = minMap.get(st.key) || 0;
            const ov = att.ov?.[String(st.key)] || null;
            const yn = Boolean(att.yn?.[String(st.key)]);
            const present = ov ? ov.st === 'P' : yn || mins >= session.minMinutes;
            if (present) presentCount += 1;
          }
          const absentCount = session.importedAt ? Math.max(0, eligible.length - presentCount) : 0;
          return {
            ...session,
            stats: {
              eligibleCount: eligible.length,
              presentCount: session.importedAt ? presentCount : 0,
              absentCount,
              unmatchedCount: (att.un || []).length,
              pendingVerificationCount: (att.pv || []).length,
              needsAttentionCount: (att.un || []).length + (att.pv || []).length,
              registrantsCount: (att.reg || []).length,
            },
          };
        })
      );

      res.json({
        items,
        pagination: {
          page: safePage,
          limit: safeLimit,
          totalItems,
          totalPages,
        },
      });
    })
  );

  router.post(
    '/',
    validateBody(createSessionSchema),
    asyncHandler(async (req, res) => {
      const session = await dataService.createSession(req.body);
      res.status(201).json({ session });
    })
  );

  router.put(
    '/:id',
    validateBody(updateSessionSchema),
    asyncHandler(async (req, res) => {
      const session = await dataService.updateSession(req.params.id, req.body);
      res.json({ session });
    })
  );

  router.delete(
    '/:id',
    asyncHandler(async (req, res) => {
      const ok = await dataService.deleteSession(req.params.id);
      if (!ok) return res.status(404).json({ error: 'Session not found', code: 'NOT_FOUND' });
      res.json({ deleted: true });
    })
  );

  router.get(
    '/:id/attendance',
    asyncHandler(async (req, res) => {
      const session = await dataService.getSessionById(req.params.id);
      if (!session) {
        return res.status(404).json({ error: 'Session not found', code: 'NOT_FOUND' });
      }

      const { status = 'all', track = 'All', search = '', page = '1', limit = '25' } = req.query;
      const detail = await getSessionAttendanceDetail(dataService, session, {
        status,
        track,
        search,
        page: Number(page),
        limit: Number(limit),
      });
      res.json(detail);
    })
  );

  const handleAttendanceOverride = asyncHandler(async (req, res) => {
    const session = await dataService.getSessionById(req.params.id);
    if (!session) {
      return res.status(404).json({ error: 'Session not found', code: 'NOT_FOUND' });
    }
    const student = await dataService.getStudentByKey(req.body.studentKey);
    if (!student) {
      return res.status(404).json({ error: 'Student not found', code: 'NOT_FOUND' });
    }

    await dataService.recordAttendanceCorrection(session.id, student.key, {
      status: req.body.status,
      minutes: req.body.minutes,
      reason: req.body.reason,
      correctedBy: req.user.name || req.user.email || 'Program Manager',
    });

    res.json({ ok: true, message: 'Attendance correction recorded with audit history' });
  });

  // Manual Webinar.gg API Sync ("Sync now")
  router.post(
    '/:id/sync-webinar',
    asyncHandler(async (req, res) => {
      const { webinarId } = req.body || {};
      if (webinarId && typeof webinarId === 'string') {
        await dataService.updateSession(req.params.id, { webinarId: webinarId.trim() });
      }
      const synced = await syncSessionWithWebinar(dataService, req.params.id, { socketHub });
      res.json(synced);
    })
  );

  router.post('/:id/override', validateBody(overrideAttendanceSchema), handleAttendanceOverride);
  router.post('/:id/attendance/correct', validateBody(overrideAttendanceSchema), handleAttendanceOverride);

  // Upload optional REGISTRANTS list to pre-link & flag registered-but-absent students
  router.post(
    '/:id/registrants',
    upload.single('file'),
    asyncHandler(async (req, res) => {
      if (!req.file) {
        return res.status(400).json({ error: 'Please upload a registrants CSV or Excel file', code: 'NO_FILE' });
      }
      const result = await engine.importRegistrants({
        buffer: req.file.buffer,
        filename: req.file.originalname,
        sessionId: Number(req.params.id),
      });
      res.json(result);
    })
  );

  // Fallback Check-in Code control for sessions without webinar.gg export
  router.post(
    '/:id/checkin-code',
    asyncHandler(async (req, res) => {
      const session = await dataService.getSessionById(req.params.id);
      if (!session) {
        return res.status(404).json({ error: 'Session not found', code: 'NOT_FOUND' });
      }
      const { active = true, code } = req.body || {};
      const nextCode =
        code && String(code).trim()
          ? String(code).trim().toUpperCase()
          : session.checkInCode || `PSK-${crypto.randomInt(1000, 9999)}`;

      const updated = await dataService.updateSession(session.id, {
        checkInCode: nextCode,
        checkInActive: Boolean(active),
      });
      res.json({ session: updated });
    })
  );

  router.post(
    '/:id/resolve-unmatched',
    asyncHandler(async (req, res) => {
      const session = await dataService.getSessionById(req.params.id);
      if (!session) {
        return res.status(404).json({ error: 'Session not found', code: 'NOT_FOUND' });
      }

      const { unmatchedIndex, action, studentKey } = req.body || {};
      const att = await dataService.getAttendance(session.id);
      const idxNum = Number(unmatchedIndex);
      if (!Number.isInteger(idxNum) || idxNum < 0 || idxNum >= att.un.length) {
        return res.status(400).json({ error: 'Invalid unmatched index', code: 'INVALID_INDEX' });
      }

      const target = att.un[idxNum];
      const nextUn = att.un.filter((_, i) => i !== idxNum);
      const nextPairs = [...att.p];

      if (action === 'map') {
        const student = await dataService.getStudentByKey(studentKey);
        if (!student) {
          return res.status(404).json({ error: 'Student not found', code: 'NOT_FOUND' });
        }
        const existingIdx = nextPairs.findIndex(([k]) => k === student.key);
        const addedMins = target.m || 0;
        if (existingIdx !== -1) {
          nextPairs[existingIdx][1] = Math.min(
            session.durationMinutes,
            nextPairs[existingIdx][1] + addedMins
          );
        } else if (addedMins > 0) {
          nextPairs.push([student.key, Math.min(session.durationMinutes, addedMins)]);
        }

        await dataService.saveAliasMappings({
          studentMappings: [
            {
              studentKey: student.key,
              email: target.e || '',
              normName: normalizeNameKey(target.raw),
              rawName: target.raw,
            },
          ],
        });
      } else if (action === 'ignore') {
        await dataService.saveAliasMappings({
          ignoredEntries: [
            {
              email: target.e || '',
              normName: normalizeNameKey(target.raw),
              rawName: target.raw,
            },
          ],
        });
      } else {
        return res.status(400).json({ error: 'action must be map or ignore', code: 'INVALID_ACTION' });
      }

      await dataService.saveAttendance(session.id, {
        presentPairs: nextPairs,
        overrides: att.ov,
        lateMarkers: att.lm,
        unmatched: nextUn,
      });

      res.json({ ok: true, remainingUnmatched: nextUn.length });
    })
  );

  return router;
}
