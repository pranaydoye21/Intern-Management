import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { DataService } from '../storage/dataService.js';
import { createApp } from '../app.js';
import { signToken } from '../middleware/auth.js';
import { env } from '../config/env.js';

async function runBenchmark() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'intern-bench-1000-'));
  const ds = new DataService(dir);
  await ds.init();

  // Seed 1,000 students
  const students = Array.from({ length: 1000 }, (_, i) => ({
    name: `Intern User ${i + 1}`,
    internId: `PSK/INT/2026/#${i + 1}`,
    phone: `98765${String(10000 + i).slice(-5)}`,
    email: `intern.${i + 1}@example.com`,
    track: i % 2 === 0 ? 'Python Full Stack' : 'MERN Stack',
  }));
  const tSeed0 = performance.now();
  await ds.bulkInsertStudents(students);
  const seedMs = performance.now() - tSeed0;
  // Mark student #1 password as initialized so student dashboard endpoints can be benchmarked directly
  await ds.updateStudent(1, { passwordHash: '$2a$06$benchmarkplaceholderhashvalue00000000000000000000000' });

  // Seed 10 sessions with ~850 attendees each
  for (let s = 1; s <= 10; s++) {
    const sess = await ds.createSession({
      title: `Session ${s}: Bootcamp Module`,
      date: `2026-11-${String(10 + s).padStart(2, '0')}`,
      startTime: '19:00',
      durationMinutes: 60,
      minMinutes: 30,
      track: 'Both',
    });
    const pairs = [];
    for (let k = 1; k <= 1000; k++) {
      if (k % 7 !== 0) pairs.push([k, 35 + ((k + s) % 25)]);
    }
    await ds.saveAttendance(sess.id, { presentPairs: pairs });
    await ds.updateSession(sess.id, { importedAt: Date.now() });
  }

  // Seed 5 tasks with ~700 submissions each
  for (let t = 1; t <= 5; t++) {
    const task = await ds.createTask({
      title: `Assignment ${t}`,
      description: 'Submit repo',
      deadline: new Date(Date.now() + 86400000 * t).toISOString(),
      targetTrack: 'Both',
    });
    const subs = [];
    for (let k = 1; k <= 700; k++) {
      subs.push({
        s: k,
        t: Date.now() - 10000,
        f: `${k}.pdf`,
        z: 145,
        st: k % 3 === 0 ? 'A' : 'S',
        m: k % 3 === 0 ? 90 : null,
      });
    }
    await ds.store.write(`submissions/${task.id}.json`, subs);
  }

  const app = createApp({ dataService: ds, enableRateLimit: false });
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const token = signToken({ role: 'manager', email: env.managerEmail, name: 'Manager' });
  const studentToken = signToken({ role: 'student', key: 1, mustChangePassword: false });

  const measure = async (label, url, auth) => {
    const t0 = performance.now();
    const res = await fetch(`${baseUrl}${url}`, { headers: { Authorization: `Bearer ${auth}` } });
    await res.json();
    const ms = performance.now() - t0;
    return { label, status: res.status, ms: Number(ms.toFixed(2)) };
  };

  try {
    const results = [
      await measure('GET /api/students (page 1 of 1000)', '/api/students?page=1&limit=25', token),
      await measure('GET /api/students?search=500', '/api/students?search=500', token),
      await measure('GET /api/reports/dashboard (1000 students, 10 sessions, 5 tasks)', '/api/reports/dashboard', token),
      await measure('GET /api/reports/students (1000 students attendance %)', '/api/reports/students?page=1&limit=25', token),
      await measure('GET /api/sessions/1/attendance', '/api/sessions/1/attendance?page=1&limit=25', token),
      await measure('GET /api/tasks/1/submissions', '/api/tasks/1/submissions?page=1&limit=25', token),
      await measure('GET /api/tasks/review-queue', '/api/tasks/review-queue?filter=pending', token),
      await measure('GET /api/attendance/me (student)', '/api/attendance/me', studentToken),
      await measure('GET /api/tasks (student)', '/api/tasks', studentToken),
    ];

    const stuSize = (await fs.stat(path.join(dir, 'students.json'))).size;
    const attSize = (await fs.stat(path.join(dir, 'attendance/1.json'))).size;
    const subSize = (await fs.stat(path.join(dir, 'submissions/1.json'))).size;

    console.log('\n=== 1000-INTERN PERFORMANCE BENCHMARK ===');
    console.log(`Bulk insert 1000 students: ${seedMs.toFixed(2)} ms`);
    console.log(`Storage sizes -> students.json: ${(stuSize / 1024).toFixed(1)} KB | attendance/1.json: ${(attSize / 1024).toFixed(1)} KB | submissions/1.json: ${(subSize / 1024).toFixed(1)} KB`);
    console.table(results);

    const slow = results.filter((r) => r.ms >= 1000 || r.status !== 200);
    if (slow.length > 0) {
      throw new Error(`Performance/status check failed: ${JSON.stringify(slow)}`);
    }
  } finally {
    await new Promise((r) => server.close(r));
    await fs.rm(dir, { recursive: true, force: true });
  }
}

runBenchmark().catch((err) => {
  console.error(err);
  process.exit(1);
});
