import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import bcrypt from 'bcryptjs';
import { DataService } from '../src/storage/dataService.js';
import { createApp } from '../src/app.js';
import { signToken } from '../src/middleware/auth.js';
import { runSeed } from '../src/scripts/seed.js';
import {
  detectColumns,
  mergeIntervals,
  parseDurationToMinutes,
  parseTimestampMs,
} from '../src/services/attendanceEngine.js';
import { env } from '../src/config/env.js';

test('Duration parser handles all required formats', () => {
  assert.equal(parseDurationToMinutes('45'), 45);
  assert.equal(parseDurationToMinutes('45 min'), 45);
  assert.equal(parseDurationToMinutes('1 hr 5 min'), 65);
  assert.equal(parseDurationToMinutes('1h 5m'), 65);
  assert.equal(Math.round(parseDurationToMinutes('00:45:10') * 100) / 100, 45.17);
  assert.equal(parseDurationToMinutes('2700 sec'), 45);
  assert.equal(parseDurationToMinutes('28.5'), 28.5);
  assert.equal(parseDurationToMinutes(''), null);
});

test('Timestamp parser & overlapping interval merger dedupes multi-device overlaps', () => {
  const s1 = parseTimestampMs('2026-11-26 19:00:00', 'Asia/Calcutta');
  const e1 = parseTimestampMs('2026-11-26 19:30:00', 'Asia/Calcutta');
  const s2 = parseTimestampMs('26/11/2026 7:20 PM', 'Asia/Calcutta');
  const e2 = parseTimestampMs('26/11/2026 7:50 PM', 'Asia/Calcutta');

  assert.ok(s1 && e1 && s2 && e2);
  const merged = mergeIntervals([
    [s1, e1],
    [s2, e2],
  ]);
  assert.equal(Math.round(merged.totalMinutes), 50);
});

test('Auto column detector detects First/Last, Attended Yes/No, and saved mappings', () => {
  const det1 = detectColumns(['First Name', 'Last Name', 'Attendee Mail', 'Contact No', 'Duration Min']);
  assert.equal(det1.mapping.firstName, 'First Name');
  assert.equal(det1.mapping.lastName, 'Last Name');
  assert.equal(det1.mapping.email, 'Attendee Mail');
  assert.equal(det1.mapping.phone, 'Contact No');
  assert.equal(det1.mapping.duration, 'Duration Min');

  const detYn = detectColumns(['Full Name', 'Email', 'Attended']);
  assert.equal(detYn.mapping.attended, 'Attended');
  assert.equal(detYn.reportTypeGuess, 'yes_no');

  const det2 = detectColumns(['Custom Col A', 'Email'], { fullName: 'Custom Col A' });
  assert.equal(det2.mapping.fullName, 'Custom Col A');
  assert.equal(det2.savedMappingApplied, true);
});

test('End-to-end Webinar.gg samples, Registrants, Yes/No fallback, and Check-in Code fallback', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'intern-webinar-full-'));
  const dataService = new DataService(dir);
  await runSeed(dataService);

  const hash = await bcrypt.hash('pass1234', 6);
  await dataService.updateStudent(1, { passwordHash: hash });

  const app = createApp({ dataService, enableRateLimit: false });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const managerToken = signToken({ role: 'manager', email: env.managerEmail, name: 'Manager' });
  const student1Token = signToken({ role: 'student', key: 1, mustChangePassword: false });

  try {
    // Create session
    const sessRes = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Day 2: Node & Express',
        date: '2026-11-26',
        startTime: '19:00',
        durationMinutes: 60,
        minMinutes: 30,
        track: 'Both',
      }),
    });
    const { session } = await sessRes.json();

    // Import Registrants CSV -> marks registered-but-absent students
    const regCsv = 'Name,Email\nAarav Sharma,aarav.sharma@example.com\nVikram Patel,vikram.patel@example.com\n';
    const regForm = new FormData();
    regForm.append('file', new Blob([regCsv], { type: 'text/csv' }), 'registrants.csv');
    const regRes = await (
      await fetch(`${baseUrl}/api/sessions/${session.id}/registrants`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${managerToken}` },
        body: regForm,
      })
    ).json();
    assert.equal(regRes.matchedCount, 2);

    // Import Sample 3 (messy XLSX) + resolve alias
    const xlsx3 = await fs.readFile(path.join(env.samplesDir, 'sample_webinargg_messy_rejoins.xlsx'));
    const form3 = new FormData();
    form3.append('file', new Blob([xlsx3], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'messy.xlsx');
    const p3 = await (await fetch(`${baseUrl}/api/attendance/import/parse`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}` },
      body: form3,
    })).json();
    const prev3 = await (await fetch(`${baseUrl}/api/attendance/import/preview`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        parseId: p3.parseId,
        sessionId: session.id,
        mapping: p3.detectedMapping,
        mode: 'join_leave',
      }),
    })).json();
    assert.equal(prev3.rows.find((r) => r.internId === 'PSK/INT/2026/#5').registered, true); // Vikram registered

    // Yes/No fallback report
    const ynCsv = 'Name,Email,Attended\nAarav Sharma,aarav.sharma@example.com,Yes\nPriya Nair,priya.nair@example.com,No\n';
    const ynForm = new FormData();
    ynForm.append('file', new Blob([ynCsv], { type: 'text/csv' }), 'yesno.csv');
    const pYn = await (await fetch(`${baseUrl}/api/attendance/import/parse`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}` },
      body: ynForm,
    })).json();
    assert.equal(pYn.reportTypeGuess, 'yes_no');

    const prevYn = await (await fetch(`${baseUrl}/api/attendance/import/preview`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        parseId: pYn.parseId,
        sessionId: session.id,
        mapping: pYn.detectedMapping,
        mode: 'yes_no',
      }),
    })).json();
    assert.equal(prevYn.isYesNoMode, true);
    assert.ok(prevYn.warnings[0].includes('30-minute'));
    assert.equal(prevYn.summary.presentCount, 1);

    // Check-in Code fallback: generate code, start check-in, reject early 2nd check-in, accept after 30+ min
    const ciSess = await (await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Live Workshop Check-in',
        date: '2026-11-27',
        durationMinutes: 60,
        minMinutes: 30,
        track: 'Python Full Stack',
      }),
    })).json();

    const codeSet = await (await fetch(`${baseUrl}/api/sessions/${ciSess.session.id}/checkin-code`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: true, code: 'PSK-7788' }),
    })).json();
    assert.equal(codeSet.session.checkInCode, 'PSK-7788');

    // First check-in
    const ci1 = await fetch(`${baseUrl}/api/attendance/checkin/${ciSess.session.id}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${student1Token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'PSK-7788' }),
    });
    assert.equal(ci1.status, 200);
    assert.equal((await ci1.json()).phase, 'start');

    // Immediate second check-in fails (< 30 min)
    const ciEarly = await fetch(`${baseUrl}/api/attendance/checkin/${ciSess.session.id}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${student1Token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'PSK-7788' }),
    });
    assert.equal(ciEarly.status, 400);

    // Backdate start check-in by 35 minutes to simulate 35 min elapsed
    await dataService.store.update(`attendance/${ciSess.session.id}.json`, { p: [] }, (doc) => {
      doc.ci['1'][0] = Date.now() - 35 * 60000;
      return doc;
    });

    const ciDone = await fetch(`${baseUrl}/api/attendance/checkin/${ciSess.session.id}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${student1Token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'PSK-7788' }),
    });
    assert.equal(ciDone.status, 200);
    const ciDoneJson = await ciDone.json();
    assert.equal(ciDoneJson.phase, 'completed');
    assert.equal(ciDoneJson.minutes, 35);
  } finally {
    await new Promise((r) => server.close(r));
    await fs.rm(dir, { recursive: true, force: true });
  }
});
