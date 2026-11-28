import crypto from 'node:crypto';
import express from 'express';
import { env } from '../config/env.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { sanitizeUntrustedText } from '../adapters/webinargg.js';
import { syncSessionWithWebinar } from '../services/webinarSyncService.js';
import { logger } from '../utils/logger.js';

const REPLAY_WINDOW_MS = 5 * 60 * 1000;

function timingSafeHexEqual(aHex, bHex) {
  const aClean = String(aHex || '').trim().replace(/^sha256=/i, '').toLowerCase();
  const bClean = String(bHex || '').trim().replace(/^sha256=/i, '').toLowerCase();
  if (!aClean || aClean.length !== bClean.length || !/^[0-9a-f]+$/.test(aClean)) {
    return false;
  }
  const aBuf = Buffer.from(aClean, 'hex');
  const bBuf = Buffer.from(bClean, 'hex');
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

export function verifyWebhookSignature({ rawBody, signatureHeader, timestampHeader, secret, nowMs = Date.now() }) {
  if (!secret) {
    return { ok: false, status: 501, error: 'Webhook secret not configured', code: 'WEBHOOK_NOT_CONFIGURED' };
  }
  if (!signatureHeader) {
    return { ok: false, status: 401, error: 'Missing webhook signature', code: 'INVALID_SIGNATURE' };
  }

  // Enforce replay protection when timestamp header is provided (seconds or ms or ISO)
  if (timestampHeader !== undefined && timestampHeader !== null && String(timestampHeader).trim() !== '') {
    const rawTs = String(timestampHeader).trim();
    let tsMs;
    if (/^\d+$/.test(rawTs)) {
      const n = Number(rawTs);
      tsMs = rawTs.length <= 10 ? n * 1000 : n;
    } else {
      tsMs = Date.parse(rawTs);
    }
    if (!Number.isFinite(tsMs) || Math.abs(nowMs - tsMs) > REPLAY_WINDOW_MS) {
      return { ok: false, status: 401, error: 'Webhook timestamp outside replay window', code: 'REPLAY_REJECTED' };
    }
  }

  const payloadStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
  const expected = crypto.createHmac('sha256', secret).update(payloadStr).digest('hex');
  // Also support `${timestamp}.${payload}` signed payload convention
  const tsSigned = timestampHeader
    ? crypto.createHmac('sha256', secret).update(`${timestampHeader}.${payloadStr}`).digest('hex')
    : '';

  if (!timingSafeHexEqual(signatureHeader, expected) && (!tsSigned || !timingSafeHexEqual(signatureHeader, tsSigned))) {
    return { ok: false, status: 401, error: 'Invalid webhook signature', code: 'INVALID_SIGNATURE' };
  }

  return { ok: true };
}

export function createWebhooksRouter(dataService, { socketHub = null, adapter = null } = {}) {
  const router = express.Router();

  router.post(
    '/webinargg',
    asyncHandler(async (req, res) => {
      const secret = env.webinarGgWebhookSecret;
      const sigHeader =
        req.get('x-webinargg-signature') ||
        req.get('x-webinar-signature') ||
        req.get('x-signature-256') ||
        req.get('x-hub-signature-256') ||
        req.get('x-signature');
      const tsHeader =
        req.get('x-webinargg-timestamp') ||
        req.get('x-webinar-timestamp') ||
        req.get('x-timestamp') ||
        req.body?.timestamp;

      const rawBody = req.rawBody ?? JSON.stringify(req.body || {});
      const check = verifyWebhookSignature({
        rawBody,
        signatureHeader: sigHeader,
        timestampHeader: tsHeader,
        secret,
      });
      if (!check.ok) {
        return res.status(check.status).json({ error: check.error, code: check.code });
      }

      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const webinarId = sanitizeUntrustedText(
        body.webinarId ?? body.webinar_id ?? body.data?.webinarId ?? body.data?.id ?? body.id,
        120
      );
      if (!webinarId) {
        return res.status(400).json({ error: 'Missing webinarId in webhook payload', code: 'MISSING_WEBINAR_ID' });
      }

      const sessions = await dataService.getAllSessions();
      const matchedSessions = sessions.filter((s) => s.webinarId === webinarId);
      if (matchedSessions.length === 0) {
        logger.info('Webinar.gg webhook received for unlinked webinarId', { webinarId });
        return res.json({ ok: true, matchedSessions: 0 });
      }

      const results = [];
      for (const sess of matchedSessions) {
        const resSync = await syncSessionWithWebinar(dataService, sess.id, { adapter, socketHub });
        results.push({ sessionId: sess.id, presentCount: resSync.result.presentCount });
      }

      return res.json({ ok: true, matchedSessions: matchedSessions.length, results });
    })
  );

  return router;
}
