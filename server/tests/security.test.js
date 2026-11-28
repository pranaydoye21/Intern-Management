import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import sharp from 'sharp';
import { DataService } from '../src/storage/dataService.js';
import { createApp } from '../src/app.js';
import { signToken } from '../src/middleware/auth.js';
import { createBackup, restoreBackup } from '../src/services/backupService.js';
import { env } from '../src/config/env.js';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

test('Security tests: IDOR, path traversal, file magic-bytes & re-encode, JWT alg none/expired, rate limit, XSS/CSP, formula injection, CSRF, encrypted backup', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'intern-security-test-'));
  const dataService = new DataService(dir);
  await dataService.init();

  const pwHash = await bcrypt.hash('StrongPass@123', 10);
  const stA = await dataService.createStudent({
    name: '=CMD("calc") Alice',
    internId: 'PSK/INT/2026/#1',
    phone: '9876500001',
    email: 'alice@example.com',
    track: 'Python Full Stack',
  });
  await dataService.updateStudent(stA.key, { passwordHash: pwHash });

  const stB = await dataService.createStudent({
    name: 'Bob Student',
    internId: 'PSK/INT/2026/#2',
    phone: '9876500002',
    email: 'bob@example.com',
    track: 'Python Full Stack',
  });
  await dataService.updateStudent(stB.key, { passwordHash: pwHash });

  const task = await dataService.createTask({
    title: 'Security Lab Task',
    description: 'Upload PNG or PDF',
    deadline: new Date(Date.now() + 86400000).toISOString(),
    targetTrack: 'Python Full Stack',
    maxFileSizeMB: 1,
  });

  const app = createApp({ dataService, enableRateLimit: true });
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const managerToken = signToken({ role: 'manager', email: env.managerEmail, name: 'Manager' });
  const tokenA = signToken({ role: 'student', key: stA.key, mustChangePassword: false });
  const tokenB = signToken({ role: 'student', key: stB.key, mustChangePassword: false });

  try {
    // 1. Security Headers (CSP without unsafe-inline scripts, X-Powered-By hidden, frame-ancestors none)
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.headers.get('x-powered-by'), null);
    const csp = healthRes.headers.get('content-security-policy') || '';
    assert.match(csp, /script-src 'self'/);
    assert.equal(csp.includes("'unsafe-inline'") && csp.split('script-src')[1].split(';')[0].includes('unsafe-inline'), false);
    assert.match(csp, /frame-ancestors 'none'/);

    // 2. Expired token & alg="none" token rejected with 401
    const expiredToken = jwt.sign({ role: 'student', key: stA.key }, env.jwtSecret, {
      algorithm: 'HS256',
      expiresIn: -10,
    });
    const expiredRes = await fetch(`${baseUrl}/api/tasks`, {
      headers: { Authorization: `Bearer ${expiredToken}` },
    });
    assert.equal(expiredRes.status, 401);

    const headerNone = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payloadNone = Buffer.from(JSON.stringify({ role: 'manager', email: env.managerEmail })).toString('base64url');
    const noneToken = `${headerNone}.${payloadNone}.`;
    const noneRes = await fetch(`${baseUrl}/api/students`, {
      headers: { Authorization: `Bearer ${noneToken}` },
    });
    assert.equal(noneRes.status, 401);

    // 3. Path traversal rejected
    const travRes = await fetch(`${baseUrl}/api/tasks/${task.id}/files/..%2F..%2Fsettings.json`, {
      headers: { Authorization: `Bearer ${managerToken}` },
    });
    assert.equal(travRes.status, 400);

    // 4. Wrong file type (script spoofed as PDF) rejected with 400
    const badForm = new FormData();
    badForm.append('files', new Blob(['#!/bin/sh\necho pwn'], { type: 'application/pdf' }), 'shell.pdf');
    const fakePdfRes = await fetch(`${baseUrl}/api/tasks/${task.id}/submit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: badForm,
    });
    assert.equal(fakePdfRes.status, 400);

    // 5. Oversized upload (> 1 MB) rejected cleanly
    const hugePdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(1.5 * 1024 * 1024, 65)]);
    const bigForm = new FormData();
    bigForm.append('files', new Blob([hugePdf], { type: 'application/pdf' }), 'huge.pdf');
    const bigRes = await fetch(`${baseUrl}/api/tasks/${task.id}/submit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: bigForm,
    });
    assert.equal(bigRes.status, 400);

    // 6. Single PNG with trailing polyglot payload -> sharp re-encodes and strips payload
    const validPng = await sharp(TINY_PNG).png().toBuffer();
    const polyglotPng = Buffer.concat([validPng, Buffer.from('<?php system($_GET["c"]); ?>')]);
    const pngForm = new FormData();
    pngForm.append('files', new Blob([polyglotPng], { type: 'image/png' }), 'photo.png');
    const upRes = await fetch(`${baseUrl}/api/tasks/${task.id}/submit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: pngForm,
    });
    assert.equal(upRes.status, 200);

    const savedBytes = await fs.readFile(path.join(dir, `uploads/${task.id}/1.png`));
    assert.equal(savedBytes.includes('system($_GET'), false);

    // 7. IDOR: Student B cannot fetch Student A's uploaded file -> 403; owner A gets 200 + nosniff
    const idorFileRes = await fetch(`${baseUrl}/api/tasks/${task.id}/files/1`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(idorFileRes.status, 403);

    const ownerFileRes = await fetch(`${baseUrl}/api/tasks/${task.id}/files/1`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(ownerFileRes.status, 200);
    assert.equal(ownerFileRes.headers.get('x-content-type-options'), 'nosniff');

    // 8. Seen tracking endpoint & deliveredCount check
    const seenRes = await fetch(`${baseUrl}/api/tasks/${task.id}/seen`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(seenRes.status, 200);
    assert.equal((await seenRes.json()).seenCount, 2); // stA seen on submit + stB on seen POST

    // 9. XSS payload in feedback returned cleanly as literal plain string JSON (never executed)
    const xssPayload = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
    const revRes = await fetch(`${baseUrl}/api/tasks/${task.id}/submissions/1/review`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'approved', marks: 90, feedback: xssPayload }),
    });
    assert.equal(revRes.status, 200);
    const stTasksRes = await fetch(`${baseUrl}/api/tasks`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    const stTasksJson = await stTasksRes.json();
    assert.equal(stTasksJson.items[0].mySubmission.feedback, xssPayload);

    // 10. CSV Formula Injection defense (`=CMD` -> `'=CMD`)
    const csvExport = await fetch(`${baseUrl}/api/reports/export/students?format=csv`, {
      headers: { Authorization: `Bearer ${managerToken}` },
    });
    assert.equal(csvExport.status, 200);
    const csvText = await csvExport.text();
    assert.equal(csvText.includes("'=CMD"), true);

    // 11. Cookie SameSite=Strict + CSRF double-submit guard
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'PSK/INT/2026/#1', password: 'StrongPass@123' }),
    });
    assert.equal(loginRes.status, 200);
    const setCookies = loginRes.headers.getSetCookie();
    const tokenCookie = setCookies.find((c) => c.startsWith('psk_token='));
    const csrfCookie = setCookies.find((c) => c.startsWith('psk_csrf='));
    assert.ok(tokenCookie && tokenCookie.includes('HttpOnly') && tokenCookie.toLowerCase().includes('samesite=strict'));
    assert.ok(csrfCookie);

    const cookieHeader = `${tokenCookie.split(';')[0]}; ${csrfCookie.split(';')[0]}`;
    const csrfToken = csrfCookie.split(';')[0].split('=')[1];

    // Cookie POST without X-CSRF-Token blocked -> 403 CSRF_INVALID
    const csrfBlock = await fetch(`${baseUrl}/api/tasks/${task.id}/seen`, {
      method: 'POST',
      headers: { Cookie: cookieHeader },
    });
    assert.equal(csrfBlock.status, 403);

    // Cookie POST with matching X-CSRF-Token allowed -> 200
    const csrfOk = await fetch(`${baseUrl}/api/tasks/${task.id}/seen`, {
      method: 'POST',
      headers: { Cookie: cookieHeader, 'X-CSRF-Token': csrfToken },
    });
    assert.equal(csrfOk.status, 200);

    // 12. Non-enumerable login errors + Rate limit lockout after 5 failures
    const bad1 = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'PSK/INT/2026/#9999', password: 'wrong' }),
    });
    const bad2 = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'PSK/INT/2026/#1', password: 'wrong' }),
    });
    assert.equal(bad1.status, 401);
    assert.equal(bad2.status, 401);
    assert.equal((await bad1.json()).error, (await bad2.json()).error);

    for (let i = 0; i < 3; i++) {
      await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: 'PSK/INT/2026/#1', password: 'wrong' }),
      });
    }
    const lockedRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'PSK/INT/2026/#1', password: 'StrongPass@123' }),
    });
    assert.equal(lockedRes.status, 429);

    // 13. Encrypted backup + restore (ciphertext hides personal data)
    const bkpKey = 'backup-encryption-test-key-64chars-0123456789abcdef0123456789';
    const bkp = await createBackup(dataService, { tag: 'sec', encryptionKey: bkpKey });
    assert.equal(bkp.encrypted, true);
    const encContent = await fs.readFile(path.join(dir, 'backups', bkp.id, 'students.json.enc'), 'utf8');
    assert.equal(encContent.includes('alice@example.com'), false);
    assert.match(encContent, /aes-256-gcm/);

    await assert.rejects(() => restoreBackup(dataService, bkp.id, { encryptionKey: '' }), /BACKUP_ENCRYPTION_KEY/);
    await dataService.deleteStudents([stB.key]);
    await restoreBackup(dataService, bkp.id, { encryptionKey: bkpKey });
    assert.ok(await dataService.getStudentByKey(stB.key));
  } finally {
    await new Promise((r) => server.close(r));
    await fs.rm(dir, { recursive: true, force: true });
  }
});
