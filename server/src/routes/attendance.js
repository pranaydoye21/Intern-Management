import express from 'express';
import multer from 'multer';
import { asyncHandler, validateBody } from '../middleware/errorHandler.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import { AttendanceEngine } from '../services/attendanceEngine.js';
import { getStudentOwnAttendance } from '../services/reportService.js';
import { checkInCodeSchema } from '../validators/schemas.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

export function createAttendanceRouter(dataService) {
  const router = express.Router();
  const { requireAuth, requireRole } = createAuthMiddleware(dataService);
  const engine = new AttendanceEngine(dataService);

  // Student's own attendance + active check-in sessions
  router.get(
    '/me',
    requireAuth(),
    requireRole('student'),
    asyncHandler(async (req, res) => {
      const student = await dataService.getStudentByKey(req.user.key);
      const data = await getStudentOwnAttendance(dataService, student);
      res.json(data);
    })
  );

  // Student Check-in Code fallback (start + 30+ min completion)
  router.post(
    '/checkin/:sessionId',
    requireAuth(),
    requireRole('student'),
    validateBody(checkInCodeSchema),
    asyncHandler(async (req, res) => {
      const session = await dataService.getSessionById(req.params.sessionId);
      if (!session) {
        return res.status(404).json({ error: 'Session not found', code: 'NOT_FOUND' });
      }
      if (session.trackCode !== 'BOTH' && session.trackCode !== req.user.trackCode) {
        return res.status(403).json({ error: 'Session does not match your track', code: 'FORBIDDEN' });
      }
      if (!session.checkInActive || !session.checkInCode) {
        return res.status(400).json({ error: 'Check-in code is not active for this session', code: 'CHECKIN_INACTIVE' });
      }
      if (req.body.code.trim().toUpperCase() !== session.checkInCode.toUpperCase()) {
        return res.status(400).json({ error: 'Invalid check-in code', code: 'INVALID_CODE' });
      }

      const now = Date.now();
      const sKey = req.user.key;
      let responsePayload;

      await dataService.store.update(`attendance/${session.id}.json`, { p: [] }, (doc) => {
        if (!doc.p) doc.p = [];
        if (!doc.ci) doc.ci = {};
        const keyStr = String(sKey);
        const existing = doc.ci[keyStr];

        if (!existing) {
          doc.ci[keyStr] = [now, null];
          responsePayload = {
            phase: 'start',
            startedAt: now,
            minMinutes: session.minMinutes,
            message: `Start check-in recorded! Enter the code again after ${session.minMinutes}+ minutes to mark Present.`,
          };
          return doc;
        }

        if (existing[1]) {
          const mins = Math.min(
            session.durationMinutes,
            Math.max(session.minMinutes, Math.round((existing[1] - existing[0]) / 60000))
          );
          responsePayload = {
            phase: 'completed',
            minutes: mins,
            status: 'PRESENT',
            message: 'Check-in already completed for this session.',
          };
          return doc;
        }

        const elapsedMinutes = (now - existing[0]) / 60000;
        if (elapsedMinutes < session.minMinutes) {
          const waitMins = Math.ceil(session.minMinutes - elapsedMinutes);
          throw Object.assign(
            new Error(
              `Only ${Math.floor(elapsedMinutes)} min elapsed since start check-in. Wait ${waitMins} more minute(s) (minimum ${session.minMinutes} min required).`
            ),
            { status: 400, code: 'CHECKIN_TOO_EARLY' }
          );
        }

        const finalMins = Math.min(session.durationMinutes, Math.round(elapsedMinutes));
        doc.ci[keyStr] = [existing[0], now];
        const pIdx = doc.p.findIndex(([k]) => k === sKey);
        if (pIdx !== -1) doc.p[pIdx][1] = Math.max(doc.p[pIdx][1], finalMins);
        else doc.p.push([sKey, finalMins]);

        responsePayload = {
          phase: 'completed',
          minutes: finalMins,
          status: 'PRESENT',
          message: `Final check-in verified (${finalMins} min). Marked Present!`,
        };
        return doc;
      });

      if (responsePayload.phase === 'completed' && !session.importedAt) {
        await dataService.updateSession(session.id, { importedAt: now });
      }

      res.json(responsePayload);
    })
  );

  // Step 1: Parse uploaded webinar.gg report & auto-detect columns
  router.post(
    '/import/parse',
    requireAuth(),
    requireRole('manager'),
    upload.single('file'),
    asyncHandler(async (req, res) => {
      const { adapterType = 'file', externalId = '' } = req.body || {};
      if (adapterType === 'file' && !req.file) {
        return res.status(400).json({ error: 'Please upload a webinar.gg CSV or Excel report', code: 'NO_FILE' });
      }
      const parsed = await engine.parseUploadedReport({
        buffer: req.file?.buffer,
        filename: req.file?.originalname,
        adapterType,
        externalId,
      });
      res.json(parsed);
    })
  );

  // Step 2: Dry-run match + interval merging preview
  router.post(
    '/import/preview',
    requireAuth(),
    requireRole('manager'),
    asyncHandler(async (req, res) => {
      const { parseId, sessionId, mapping, mode = 'auto', saveMapping = false } = req.body || {};
      if (!parseId || !sessionId || !mapping) {
        return res.status(400).json({
          error: 'parseId, sessionId, and mapping are required',
          code: 'INVALID_PREVIEW_REQUEST',
        });
      }
      const preview = await engine.buildDryRunPreview({
        parseId,
        sessionId: Number(sessionId),
        mapping,
        mode,
        saveMapping: Boolean(saveMapping),
      });
      res.json(preview);
    })
  );

  // Step 3: Confirm & persist attendance + aliases (idempotent per session)
  router.post(
    '/import/confirm',
    requireAuth(),
    requireRole('manager'),
    asyncHandler(async (req, res) => {
      const { previewId, resolutions = [] } = req.body || {};
      if (!previewId) {
        return res.status(400).json({ error: 'previewId is required', code: 'MISSING_PREVIEW_ID' });
      }
      const result = await engine.confirmPreview({ previewId, resolutions });
      res.json(result);
    })
  );

  return router;
}
