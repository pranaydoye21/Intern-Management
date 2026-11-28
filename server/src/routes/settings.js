import express from 'express';
import { env } from '../config/env.js';
import { asyncHandler, validateBody } from '../middleware/errorHandler.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import { archiveSchema, updateSettingsSchema } from '../validators/schemas.js';
import {
  archiveOldData,
  cleanupExpiredUploads,
  createBackup,
  listBackups,
  restoreBackup,
  runOrphanCleanup,
} from '../services/backupService.js';

export function createSettingsRouter(dataService) {
  const router = express.Router();
  const { requireAuth, requireRole } = createAuthMiddleware(dataService);

  router.use(requireAuth(), requireRole('manager'));

  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      const settings = await dataService.getSettings();
      const storageMetrics = await dataService.getStorageMetrics();
      const { manager: _m, ...safeSettings } = settings;
      void _m;
      res.json({
        settings: safeSettings,
        storageMetrics,
        integrationStatus: {
          webinarGgConfigured: Boolean(env.webinarGgApiToken),
          webinarGgBaseUrl: env.webinarGgBaseUrl,
          webhookConfigured: Boolean(env.webinarGgWebhookSecret),
          backupEncryptionEnabled: Boolean(env.backupEncryptionKey),
        },
      });
    })
  );

  router.put(
    '/',
    validateBody(updateSettingsSchema),
    asyncHandler(async (req, res) => {
      const updated = await dataService.updateSettings((s) => {
        if (req.body.attendance) {
          s.attendance = { ...s.attendance, ...req.body.attendance };
        }
        if (req.body.storage) {
          s.storage = { ...s.storage, ...req.body.storage };
        }
        if (req.body.webinarColumnMapping !== undefined) {
          s.webinarColumnMapping = req.body.webinarColumnMapping;
        }
        return s;
      });
      const { manager: _m, ...safeSettings } = updated;
      void _m;
      res.json({ settings: safeSettings });
    })
  );

  router.get(
    '/aliases',
    asyncHandler(async (_req, res) => {
      const aliases = await dataService.getAliases();
      const idx = await dataService.getStudentIndex();

      const hydrateMap = (obj = {}, type) =>
        Object.entries(obj).map(([key, val]) => {
          const student = val.k ? idx.byKey.get(val.k) : null;
          return {
            type,
            key,
            raw: val.raw || key,
            studentKey: val.k || null,
            studentName: student?.name || null,
            internId: student?.internId || null,
            updatedAt: val.at || null,
          };
        });

      res.json({
        mappings: [
          ...hydrateMap(aliases.byEmail, 'email'),
          ...hydrateMap(aliases.byName, 'name'),
        ],
        ignored: [
          ...hydrateMap(aliases.ignored?.byEmail, 'ignoredEmail'),
          ...hydrateMap(aliases.ignored?.byName, 'ignoredName'),
        ],
      });
    })
  );

  router.delete(
    '/aliases',
    asyncHandler(async (req, res) => {
      const { type, key } = req.body || {};
      if (!type || !key) {
        return res.status(400).json({ error: 'type and key are required', code: 'INVALID_ALIAS' });
      }
      await dataService.removeAlias(type, key);
      res.json({ ok: true });
    })
  );

  router.get(
    '/backups',
    asyncHandler(async (_req, res) => {
      const backups = await listBackups(dataService);
      res.json({ backups });
    })
  );

  router.post(
    '/backups',
    asyncHandler(async (_req, res) => {
      const settings = await dataService.getSettings();
      const backup = await createBackup(dataService, {
        keepCount: settings.backup?.keepCount || 7,
        tag: 'manual',
      });
      res.status(201).json({ backup });
    })
  );

  router.post(
    '/backups/:id/restore',
    asyncHandler(async (req, res) => {
      const result = await restoreBackup(dataService, req.params.id);
      res.json(result);
    })
  );

  router.post(
    '/archive',
    validateBody(archiveSchema),
    asyncHandler(async (req, res) => {
      const result = await archiveOldData(dataService, { beforeDate: req.body.beforeDate });
      res.json(result);
    })
  );

  router.post(
    '/cleanup-expired',
    asyncHandler(async (_req, res) => {
      const result = await cleanupExpiredUploads(dataService, { force: true });
      res.json(result);
    })
  );

  router.post(
    '/orphan-cleanup',
    asyncHandler(async (_req, res) => {
      const result = await runOrphanCleanup(dataService);
      res.json(result);
    })
  );

  return router;
}
