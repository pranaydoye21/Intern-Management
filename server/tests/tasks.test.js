import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import bcrypt from 'bcryptjs';
import { PDFDocument } from 'pdf-lib';
import { io as ioc } from 'socket.io-client';
import { DataService } from '../src/storage/dataService.js';
import { createApp } from '../src/app.js';
import { setupSocketServer } from '../src/services/socketService.js';
import { signToken } from '../src/middleware/auth.js';

// Minimal valid 1x1 PNG buffer (67 bytes)
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

async function makeTinyPdfBuffer(sizeKb = 2) {
  const doc = await PDFDocument.create();
  doc.addPage([200, 200]);
  const bytes = await doc.save();
  const base = Buffer.from(bytes);
  if (sizeKb <= 2) return base;
  return Buffer.concat([base, Buffer.alloc(sizeKb * 1024 - base.length, 32)]);
}

async function startTaskServer() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'intern-tasks-file-test-'));
  const dataService = new DataService(dir);
  await dataService.init();

  const hash = await bcrypt.hash('pass1234', 6);
  const pyStudent = await dataService.createStudent({
    name: 'Python Intern',
    internId: 'PSK/INT/2026/#1',
    phone: '9876500001',
    email: 'py@example.com',
    track: 'Python Full Stack',
  });
  await dataService.updateStudent(pyStudent.key, { passwordHash: hash });

  const mernStudent = await dataService.createStudent({
    name: 'MERN Intern',
    internId: 'PSK/INT/2026/#2',
    phone: '9876500002',
    email: 'mern@example.com',
    track: 'MERN Stack',
  });
  await dataService.updateStudent(mernStudent.key, { passwordHash: hash });

  const server = http.createServer();
  const socketHub = setupSocketServer(server, dataService);
  const app = createApp({ dataService, socketHub, enableRateLimit: false });
  server.on('request', app);

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    dir,
    baseUrl,
    dataService,
    pyStudent,
    mernStudent,
    managerToken: signToken({ role: 'manager', email: 'manager@psk.local', name: 'Manager' }),
    pyToken: signToken({ role: 'student', key: pyStudent.key, mustChangePassword: false }),
    mernToken: signToken({ role: 'student', key: mernStudent.key, mustChangePassword: false }),
    close: async () => {
      socketHub.io.close();
      await new Promise((r) => server.close(r));
      await fs.rm(dir, { recursive: true, force: true });
    },
  };
}

test('File upload submissions (magic bytes, PDF merge, auth serving, track isolation) & complete task deletion', async () => {
  const ctx = await startTaskServer();
  const pySocket = ioc(ctx.baseUrl, { auth: { token: ctx.pyToken }, transports: ['websocket'] });
  const mernSocket = ioc(ctx.baseUrl, { auth: { token: ctx.mernToken }, transports: ['websocket'] });

  try {
    await Promise.all([
      new Promise((res) => pySocket.on('connect', res)),
      new Promise((res) => mernSocket.on('connect', res)),
    ]);

    const pyCreated = [];
    const pyDeleted = [];
    const mernCreated = [];
    pySocket.on('task:created', (d) => pyCreated.push(d.task.id));
    pySocket.on('task:deleted', (d) => pyDeleted.push(d.task.id));
    mernSocket.on('task:created', (d) => mernCreated.push(d.task.id));

    const futureDeadline = new Date(Date.now() + 3600 * 1000).toISOString();
    const createRes = await fetch(`${ctx.baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctx.managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Django Diagrams',
        description: 'Upload PDF or images',
        deadline: futureDeadline,
        targetTrack: 'Python Full Stack',
        allowedType: 'either',
        maxFileSizeMB: 2,
      }),
    });
    assert.equal(createRes.status, 201);
    const { task } = await createRes.json();

    await new Promise((r) => setTimeout(r, 120));
    assert.deepEqual(pyCreated, [task.id]);
    assert.equal(mernCreated.length, 0);

    // 1. Magic-byte rejection: spoofed executable text renamed to .pdf
    const badForm = new FormData();
    badForm.append('files', new Blob(['#!/bin/sh\nrm -rf /'], { type: 'application/pdf' }), 'fake.pdf');
    const badRes = await fetch(`${ctx.baseUrl}/api/tasks/${task.id}/submit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctx.pyToken}` },
      body: badForm,
    });
    assert.equal(badRes.status, 400);

    // 2. Reject oversized PDF (> 2 MB) with compression tip
    const bigPdf = await makeTinyPdfBuffer(2200);
    const bigForm = new FormData();
    bigForm.append('files', new Blob([bigPdf], { type: 'application/pdf' }), 'big.pdf');
    const bigRes = await fetch(`${ctx.baseUrl}/api/tasks/${task.id}/submit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctx.pyToken}` },
      body: bigForm,
    });
    assert.equal(bigRes.status, 400);
    const bigErr = await bigRes.json();
    assert.match(bigErr.error, /compress/i);

    // 3. Single PNG image upload -> stored as <studentKey>.png
    const pngForm = new FormData();
    pngForm.append('files', new Blob([TINY_PNG], { type: 'image/png' }), 'original-name.png');
    const pngRes = await fetch(`${ctx.baseUrl}/api/tasks/${task.id}/submit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctx.pyToken}` },
      body: pngForm,
    });
    assert.equal(pngRes.status, 200);
    const pngJson = await pngRes.json();
    assert.equal(pngJson.submission.fileName, '1.png');

    // 4. Re-upload 2 PNG images before deadline -> merged into ONE 1.pdf & old 1.png deleted!
    const multiForm = new FormData();
    multiForm.append('files', new Blob([TINY_PNG], { type: 'image/png' }), 'page1.png');
    multiForm.append('files', new Blob([TINY_PNG], { type: 'image/png' }), 'page2.png');
    const multiRes = await fetch(`${ctx.baseUrl}/api/tasks/${task.id}/submit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctx.pyToken}` },
      body: multiForm,
    });
    assert.equal(multiRes.status, 200);
    const multiJson = await multiRes.json();
    assert.equal(multiJson.submission.fileName, '1.pdf');

    const diskFiles = await fs.readdir(path.join(ctx.dir, `uploads/${task.id}`));
    assert.deepEqual(diskFiles, ['1.pdf']);

    // Verify compact submission JSON format { s, t, f, z, st, m }
    const rawSubs = JSON.parse(await fs.readFile(path.join(ctx.dir, `submissions/${task.id}.json`), 'utf8'));
    assert.deepEqual(Object.keys(rawSubs[0]).sort(), ['f', 'm', 's', 'st', 't', 'z']);

    // 5. Authenticated file serving: owner & manager allowed, MERN student denied (403)
    const ownerFile = await fetch(`${ctx.baseUrl}/api/tasks/${task.id}/files/1`, {
      headers: { Authorization: `Bearer ${ctx.pyToken}` },
    });
    assert.equal(ownerFile.status, 200);
    assert.equal(ownerFile.headers.get('content-type'), 'application/pdf');

    const otherFile = await fetch(`${ctx.baseUrl}/api/tasks/${task.id}/files/1`, {
      headers: { Authorization: `Bearer ${ctx.mernToken}` },
    });
    assert.equal(otherFile.status, 403);

    // 6. Track-scoped Review All: MERN queue sees 0 items, Python queue sees 1 item
    const mernQueue = await (
      await fetch(`${ctx.baseUrl}/api/tasks/review-queue?track=MERN+Stack`, {
        headers: { Authorization: `Bearer ${ctx.managerToken}` },
      })
    ).json();
    assert.equal(mernQueue.total, 0);

    const pyQueue = await (
      await fetch(`${ctx.baseUrl}/api/tasks/review-queue?track=Python+Full+Stack`, {
        headers: { Authorization: `Bearer ${ctx.managerToken}` },
      })
    ).json();
    assert.equal(pyQueue.total, 1);

    // 7. Delete task permanently removes tasks.json entry, submissions/<id>.json, uploads/<id>/, and emits task:deleted
    const delRes = await fetch(`${ctx.baseUrl}/api/tasks/${task.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${ctx.managerToken}` },
    });
    assert.equal(delRes.status, 200);
    const delJson = await delRes.json();
    assert.equal(delJson.deleted, true);
    assert.equal(delJson.submissionsRemoved, 1);

    await new Promise((r) => setTimeout(r, 120));
    assert.deepEqual(pyDeleted, [task.id]);

    const subFileExists = await fs
      .stat(path.join(ctx.dir, `submissions/${task.id}.json`))
      .catch(() => null);
    const upDirExists = await fs
      .stat(path.join(ctx.dir, `uploads/${task.id}`))
      .catch(() => null);
    assert.equal(subFileExists, null);
    assert.equal(upDirExists, null);
  } finally {
    pySocket.close();
    mernSocket.close();
    await ctx.close();
  }
});
