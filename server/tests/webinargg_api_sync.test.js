import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { DataService } from '../src/storage/dataService.js';
import { createApp } from '../src/app.js';
import { runSeed } from '../src/scripts/seed.js';
import { ApiWebinarAdapter, sanitizeUntrustedText } from '../src/adapters/webinargg.js';
import {
  computeSessionPlannedEndMs,
  runScheduledWebinarSync,
  syncSessionWithWebinar,
} from '../src/services/webinarSyncService.js';
import { env, validateStartupEnv } from '../src/config/env.js';

function makeJsonResponse(status, body, headers = {}) {
  const headerMap = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: {
      get: (name) => headerMap.get(String(name).toLowerCase()) || null,
    },
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

test('ApiWebinarAdapter handles pagination, 429 retry, rejoins, unknown status, host rows, sanitization, and never leaks token', async () => {
  const secretToken = 'super-secret-webinargg-token-999';
  const seenUrls = [];
  let retryAttempt = 0;

  const mockFetch = async (url, opts) => {
    seenUrls.push(url);
    assert.equal(opts.headers.Authorization, `Bearer ${secretToken}`);
    assert.equal(opts.redirect, 'error');

    if (url.includes('/webinar?')) {
      if (retryAttempt === 0) {
        retryAttempt += 1;
        return makeJsonResponse(429, { error: 'Rate limit' }, { 'retry-after': '0' });
      }
      const u = new URL(url);
      if (u.searchParams.get('cursor') === 'cur_2') {
        return makeJsonResponse(200, {
          data: [{ id: 'w-202', title: 'Webinar Two\x00\x07', start_time: '2026-11-26T14:00:00Z', duration: 60 }],
          next_cursor: null,
        });
      }
      return makeJsonResponse(200, {
        data: [{ id: 'w-101', title: 'Webinar One', start_time: '2026-11-26T13:30:00Z', duration: 60 }],
        next_cursor: 'cur_2',
      });
    }

    if (url.includes('/webinar/w-101/attendees')) {
      const u = new URL(url);
      const page = Number(u.searchParams.get('page') || 1);
      if (page === 1) {
        return makeJsonResponse(200, {
          attendees: [
            { name: 'Program Host', email: 'host@psk.local', role: 'host', status: 'joined', minutes: 60 },
            {
              name: 'Aarav (PSK/INT/2026/#1)\x07\n',
              email: 'aarav.personal@gmail.com',
              role: 'attendee',
              status: 'CUSTOM_UNKNOWN_STATUS',
              intervals: [
                { join_time: '2026-11-26 19:00:00', leave_time: '2026-11-26 19:22:00' },
                { join_time: '2026-11-26 19:15:00', leave_time: '2026-11-26 19:40:00' },
              ],
            },
          ],
          pagination: { totalPages: 2 },
        });
      }
      return makeJsonResponse(200, {
        attendees: [
          { name: 'Priya Nair', email: 'priya.nair@example.com', role: 'attendee', status: 'weird_state', minutes: 25 },
        ],
        pagination: { totalPages: 2 },
      });
    }

    return makeJsonResponse(404, { error: 'Not found' });
  };

  const adapter = new ApiWebinarAdapter({
    apiToken: secretToken,
    baseUrl: 'https://webinar-api.webinar.gg/api/v1',
    fetchImpl: mockFetch,
    retryBaseMs: 5,
  });

  const webinars = await adapter.listWebinars();
  assert.equal(webinars.length, 2);
  assert.equal(webinars[1].title, 'Webinar Two');
  assert.equal(retryAttempt, 1);

  const attendees = await adapter.getAttendees('w-101');
  assert.equal(attendees.length, 3);
  assert.equal(attendees[1].name, 'Aarav (PSK/INT/2026/#1)');
  assert.equal(attendees[1].status, 'CUSTOM_UNKNOWN_STATUS');
  assert.equal(attendees[1].intervals.length, 2);
  assert.equal(seenUrls.some((u) => u.includes('page=2')), true);

  // Security: outbound non-webinar.gg or insecure http URLs blocked
  const badHost = new ApiWebinarAdapter({ apiToken: 'tok', baseUrl: 'https://evil.example.com/api' });
  await assert.rejects(() => badHost.listWebinars(), /Blocked outbound host/i);

  const badProto = new ApiWebinarAdapter({ apiToken: 'tok', baseUrl: 'http://webinar-api.webinar.gg/api' });
  await assert.rejects(() => badProto.listWebinars(), /HTTPS/i);

  // Malformed response rejected cleanly
  const malformedAdapter = new ApiWebinarAdapter({
    apiToken: secretToken,
    fetchImpl: async () => makeJsonResponse(200, { wrongKey: 123 }),
    retryBaseMs: 1,
  });
  await assert.rejects(() => malformedAdapter.listWebinars(), /Unexpected response format/i);

  // Expired / invalid token produces clear error without exposing token
  const authFailAdapter = new ApiWebinarAdapter({
    apiToken: secretToken,
    fetchImpl: async () => makeJsonResponse(401, { error: `Bad key ${secretToken}` }),
    retryBaseMs: 1,
  });
  await assert.rejects(
    () => authFailAdapter.listWebinars(),
    (err) => {
      assert.match(err.message, /authentication failed/i);
      assert.equal(err.message.includes(secretToken), false);
      return true;
    }
  );

  // Untrusted control-char sanitization
  assert.equal(sanitizeUntrustedText('  Hi\x00\x1fUser\nName  ', 20), 'Hi User Name');
});

test('Webinar.gg auto-sync cron, empty attendees, rejoins, override preservation, and webhook HMAC verification', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'intern-webinar-sync-'));
  const dataService = new DataService(dir);
  await runSeed(dataService);

  const secretToken = 'secret-sync-token-abc123';
  const prevSecret = env.webinarGgWebhookSecret;
  env.webinarGgWebhookSecret = 'test-webhook-hmac-secret-123456';

  try {
    // Session linked to webinarId 'web-rejoin' planned to end in the past
    const sess = await dataService.createSession({
      title: 'Async Python Architecture',
      date: '2026-11-20',
      startTime: '18:00',
      durationMinutes: 60,
      minMinutes: 30,
      track: 'Python Full Stack',
      webinarId: 'web-rejoin',
    });

    // Empty session linked to 'web-empty'
    const emptySess = await dataService.createSession({
      title: 'Zero Attendee Webinar',
      date: '2026-11-20',
      startTime: '15:00',
      durationMinutes: 60,
      minMinutes: 30,
      track: 'Python Full Stack',
      webinarId: 'web-empty',
    });

    // Apply a manual override on student #3 (Rohan) before sync to ensure sync preserves it
    await dataService.recordAttendanceCorrection(sess.id, 3, {
      status: 'PRESENT',
      minutes: 45,
      reason: 'Attended from lab computer',
      correctedBy: 'Manager',
    });

    const mockAdapter = new ApiWebinarAdapter({
      apiToken: secretToken,
      retryBaseMs: 1,
      fetchImpl: async (url) => {
        if (url.includes('web-empty/attendees')) {
          return makeJsonResponse(200, { attendees: [] });
        }
        return makeJsonResponse(200, {
          attendees: [
            { name: 'Host Moderator', email: 'host@psk.local', role: 'host', minutes: 60 },
            // Rejoin intervals overlapping: 18:00-18:20 and 18:10-18:35 => 35 merged min >= 30 -> PRESENT!
            {
              name: 'Aarav (PSK/INT/2026/#1)',
              email: 'other@gmail.com',
              role: 'attendee',
              status: 'custom_unknown',
              intervals: [
                ['2026-11-20 18:00:00', '2026-11-20 18:20:00'],
                ['2026-11-20 18:10:00', '2026-11-20 18:35:00'],
              ],
            },
            // Exact 30 minutes => PRESENT under PATCH v7 >= 30 rule
            { name: 'Vikram Patel', email: 'vikram.patel@example.com', role: 'attendee', minutes: 30 },
          ],
        });
      },
    });

    const plannedEnd = computeSessionPlannedEndMs(sess, 'Asia/Calcutta');
    // Pass 1 triggers at plannedEnd + 15 min
    const cron1 = await runScheduledWebinarSync(dataService, {
      nowMs: plannedEnd + 20 * 60_000,
      adapter: mockAdapter,
    });
    assert.equal(cron1.synced.length, 2);

    const updatedSess = await dataService.getSessionById(sess.id);
    assert.equal(updatedSess.syncStatus, 'synced');
    assert.equal(updatedSess.syncPassCount, 1);

    const att = await dataService.getAttendance(sess.id);
    const minMap = new Map(att.p);
    assert.equal(minMap.get(1), 35); // Aarav rejoins merged cleanly to 35m
    assert.equal(minMap.get(5), 30); // Vikram 30m included as present
    assert.equal(att.ov['3']?.st, 'P'); // Manual override preserved!

    const updatedEmpty = await dataService.getSessionById(emptySess.id);
    assert.equal(updatedEmpty.syncStatus, 'synced');

    // Too early for Pass 2 (< 60 min after Pass 1) -> 0 synced
    const cronEarly = await runScheduledWebinarSync(dataService, {
      nowMs: updatedSess.syncedAt + 30 * 60_000,
      adapter: mockAdapter,
    });
    assert.equal(cronEarly.synced.length, 0);

    // At +60 min -> Pass 2 runs ONCE
    const cron2 = await runScheduledWebinarSync(dataService, {
      nowMs: updatedSess.syncedAt + 65 * 60_000,
      adapter: mockAdapter,
    });
    assert.equal(cron2.synced.length, 2);
    const afterPass2 = await dataService.getSessionById(sess.id);
    assert.equal(afterPass2.syncPassCount, 2);

    // Subsequent runs do not re-sync Pass 2 forever
    const cron3 = await runScheduledWebinarSync(dataService, {
      nowMs: afterPass2.syncedAt + 120 * 60_000,
      adapter: mockAdapter,
    });
    assert.equal(cron3.synced.length, 0);

    // Webhook HMAC verification + replay protection
    const app = createApp({ dataService, enableRateLimit: false, webinarAdapter: mockAdapter });
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
      const payloadStr = JSON.stringify({ webinarId: 'web-rejoin' });
      const badHook = await fetch(`${baseUrl}/api/webhooks/webinargg`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-webinargg-signature': 'deadbeef' },
        body: payloadStr,
      });
      assert.equal(badHook.status, 401);

      const goodSig = crypto.createHmac('sha256', env.webinarGgWebhookSecret).update(payloadStr).digest('hex');
      const goodTs = String(Math.floor(Date.now() / 1000));
      const goodHook = await fetch(`${baseUrl}/api/webhooks/webinargg`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-webinargg-signature': `sha256=${goodSig}`,
          'x-webinargg-timestamp': goodTs,
        },
        body: payloadStr,
      });
      assert.equal(goodHook.status, 200);
      assert.equal((await goodHook.json()).matchedSessions, 1);

      // Replay window rejects old timestamp
      const staleTs = String(Math.floor((Date.now() - 10 * 60_000) / 1000));
      const replayHook = await fetch(`${baseUrl}/api/webhooks/webinargg`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-webinargg-signature': goodSig,
          'x-webinargg-timestamp': staleTs,
        },
        body: payloadStr,
      });
      assert.equal(replayHook.status, 401);
    } finally {
      await new Promise((r) => server.close(r));
    }

    // Failed API sync sets failed status cleanly without leaking token
    const failingAdapter = new ApiWebinarAdapter({
      apiToken: secretToken,
      retryBaseMs: 1,
      fetchImpl: async () => makeJsonResponse(401, { error: `Expired token ${secretToken}` }),
    });
    await assert.rejects(() => syncSessionWithWebinar(dataService, sess.id, { adapter: failingAdapter }));
    const failedSess = await dataService.getSessionById(sess.id);
    assert.equal(failedSess.syncStatus, 'failed');
    assert.equal(failedSess.lastSyncError.includes(secretToken), false);

    // Startup guard throws clearly when required token missing
    if (!env.webinarGgApiToken) {
      assert.throws(() => validateStartupEnv({ requireWebinarToken: true }), /WEBINARGG_API_TOKEN is missing/);
    }
  } finally {
    env.webinarGgWebhookSecret = prevSecret;
    await fs.rm(dir, { recursive: true, force: true });
  }
});
