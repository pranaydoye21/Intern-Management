import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import bcrypt from 'bcryptjs';
import { io as ioc } from 'socket.io-client';
import { DataService } from '../storage/dataService.js';
import { createApp } from '../app.js';
import { setupSocketServer } from '../services/socketService.js';
import { signToken } from '../middleware/auth.js';

async function testSocketBroadcastAt1000(baseUrl, dataService, students) {
  console.log(`\n[Socket Test] Connecting ${students.length} simultaneous student Socket.io clients...`);
  const managerToken = signToken({ role: 'manager', email: 'manager@psk.local', name: 'Manager' });
  const sockets = [];
  const receivedBoth = new Set();
  const receivedPy = new Set();
  const receivedMern = new Set();

  // Connect in controlled waves so local loopback backlog doesn't drop TCP SYN frames
  const waveSize = 100;
  for (let i = 0; i < students.length; i += waveSize) {
    const batch = students.slice(i, i + waveSize);
    await Promise.all(
      batch.map(
        (st) =>
          new Promise((resolve, reject) => {
            const token = signToken({ role: 'student', key: st.key, mustChangePassword: false });
            const sock = ioc(baseUrl, {
              auth: { token },
              transports: ['websocket'],
              reconnection: false,
            });
            sock.on('task:created', ({ task }) => {
              if (task.targetTrackCode === 'BOTH') receivedBoth.add(st.key);
              if (task.targetTrackCode === 'PY') receivedPy.add(st.key);
              if (task.targetTrackCode === 'MERN') receivedMern.add(st.key);
            });
            sock.once('connect', () => {
              sockets.push(sock);
              resolve();
            });
            sock.once('connect_error', reject);
          })
      )
    );
  }

  console.log(`   ✓ All ${sockets.length} Socket.io clients connected.`);

  try {
    // 1. Create a task for BOTH tracks -> ALL 1000 must receive it within 3 seconds
    const t0 = performance.now();
    const resBoth = await fetch(`${baseUrl}/api/tasks`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${managerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: 'Broadcast All 1000 Interns',
        description: 'Confirm instant Socket.io delivery to every connected intern.',
        deadline: new Date(Date.now() + 86400000 * 3).toISOString(),
        targetTrack: 'Both',
      }),
    });
    if (!resBoth.ok) throw new Error(`Create BOTH task failed: HTTP ${resBoth.status}`);
    const bodyBoth = await resBoth.json();
    if (bodyBoth.deliveredCount !== students.length) {
      throw new Error(`Expected deliveredCount=${students.length}, got ${bodyBoth.deliveredCount}`);
    }

    const deadlineAt = Date.now() + 3000;
    while (receivedBoth.size < students.length && Date.now() < deadlineAt) {
      await new Promise((r) => setTimeout(r, 25));
    }
    const elapsedMs = performance.now() - t0;
    if (receivedBoth.size !== students.length) {
      throw new Error(
        `TASK DELIVERY MISSED STUDENTS: ${receivedBoth.size}/${students.length} received within 3000ms`
      );
    }
    console.log(
      `   ✓ ALL ${receivedBoth.size}/${students.length} students received task:created in ${elapsedMs.toFixed(1)}ms (< 3000ms).`
    );

    // 2. Create a Python-only task -> ALL PY students receive, 0 MERN students receive
    const pyTotal = students.filter((s) => s.trackCode === 'PY').length;
    const resPy = await fetch(`${baseUrl}/api/tasks`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${managerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: 'Python Track Only Broadcast',
        description: 'Confirm track room isolation at 1000 scale.',
        deadline: new Date(Date.now() + 86400000 * 3).toISOString(),
        targetTrack: 'Python Full Stack',
      }),
    });
    if (!resPy.ok) throw new Error(`Create PY task failed: HTTP ${resPy.status}`);
    const pyDeadlineAt = Date.now() + 3000;
    while (receivedPy.size < pyTotal && Date.now() < pyDeadlineAt) {
      await new Promise((r) => setTimeout(r, 25));
    }
    await new Promise((r) => setTimeout(r, 100));
    if (receivedPy.size !== pyTotal) {
      throw new Error(`Python broadcast missed students: ${receivedPy.size}/${pyTotal}`);
    }
    if (receivedMern.size > 0) {
      throw new Error(`Track leak detected: ${receivedMern.size} non-eligible receipts`);
    }
    console.log(`   ✓ Python-only broadcast delivered to ${pyTotal}/${pyTotal} PY interns (0 cross-track leaks).`);

    // Delete load-test broadcast tasks cleanly before upload benchmark
    await dataService.deleteTasksCompletely([bodyBoth.task.id, (await resPy.json()).task.id]);
  } finally {
    for (const s of sockets) s.close();
  }
}

async function runLoadTest(studentCount = 400, { runSocketTest = false } = {}) {
  console.log(`\n======================================================`);
  console.log(`  STARTING LOAD TEST: ${studentCount} SIMULTANEOUS STUDENTS`);
  console.log(`======================================================\n`);

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), `intern-loadtest-${studentCount}-`));
  const dataService = new DataService(tempDir);
  await dataService.init();

  console.log(`[1/5] Seeding ${studentCount} students...`);
  const studentSeeds = Array.from({ length: studentCount }, (_, i) => {
    const num = i + 1;
    const phone = `98765${String(10000 + num).slice(-5)}`;
    return {
      name: `Intern Tester ${num}`,
      internId: `PSK/INT/2026/#${num}`,
      phone,
      email: `intern.loadtest.${num}@example.com`,
      track: num % 2 === 0 ? 'Python Full Stack' : 'MERN Stack',
    };
  });

  const tSeed0 = performance.now();
  const insertedStudents = await dataService.bulkInsertStudents(studentSeeds);
  // Pre-seed onboarded cost-12 bcrypt hash so simultaneous upload bursts are not bottlenecked by 1,000 initial password hashes
  const onboardHash = await bcrypt.hash('SecureInternPassword123!', 12);
  await dataService.store.update('students.json', { nextKey: 1, items: [] }, (doc) => {
    for (const s of doc.items) s.pw = onboardHash;
    return doc;
  });
  dataService.invalidateStudentIndex();
  console.log(`   ✓ Seeded & onboarded ${studentCount} students in ${(performance.now() - tSeed0).toFixed(1)}ms`);

  const server = http.createServer();
  const socketHub = setupSocketServer(server, dataService);
  const app = createApp({ dataService, socketHub, enableRateLimit: false });
  server.on('request', app);

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    if (runSocketTest) {
      await testSocketBroadcastAt1000(baseUrl, dataService, insertedStudents);
    }

    console.log(`[2/5] Creating assignment task...`);
    const task = await dataService.createTask({
      title: `Load Test Assignment (${studentCount} Interns)`,
      description: 'Submit your 300KB report for stress testing.',
      deadline: new Date(Date.now() + 86400000 * 7).toISOString(),
      allowedType: 'either',
      maxFileSizeMB: 5,
      targetTrack: 'Both',
    });
    console.log(`   ✓ Created Task #${task.id}: "${task.title}"`);

    const dummySize = 300 * 1024;
    const pdfHeader = Buffer.from('%PDF-1.4\n%âãÏÓ\n');
    const pdfBody = Buffer.alloc(dummySize - pdfHeader.length - 16, 'A');
    const pdfTrailer = Buffer.from('\n%%EOF\n');
    const pdfBuffer = Buffer.concat([pdfHeader, pdfBody, pdfTrailer]);

    console.log(`[3/5] Simulating ${studentCount} simultaneous task queries & 300KB uploads (pool: 50)...`);
    const tSim0 = performance.now();

    const poolLimit = 50;
    const executeWithConcurrency = async (items, fn, limit = poolLimit) => {
      const promises = [];
      const executing = new Set();
      for (let i = 0; i < items.length; i++) {
        const p = Promise.resolve().then(() => fn(items[i], i));
        promises.push(p);
        executing.add(p);
        const clean = () => executing.delete(p);
        p.then(clean, clean);
        if (executing.size >= limit) {
          await Promise.race(executing);
        }
      }
      return Promise.allSettled(promises);
    };

    const results = await executeWithConcurrency(insertedStudents, async (student, idx) => {
      const studentNum = idx + 1;
      const tStart = performance.now();

      // Verify full login flow on first 5 students (cost-12 bcrypt.compare) & issue JWTs for remaining
      let token;
      if (idx < 5) {
        const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            identifier: student.internId,
            password: 'SecureInternPassword123!',
          }),
        });
        if (!loginRes.ok) {
          throw new Error(`Login failed for student ${studentNum}: HTTP ${loginRes.status}`);
        }
        token = (await loginRes.json()).token;
      } else {
        token = signToken({ role: 'student', key: student.key, mustChangePassword: false });
      }

      const tasksRes = await fetch(`${baseUrl}/api/tasks`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!tasksRes.ok) {
        throw new Error(`Query tasks failed for student ${studentNum}: HTTP ${tasksRes.status}`);
      }
      const tasksJson = await tasksRes.json();
      if (!tasksJson.items?.some((it) => it.id === task.id)) {
        throw new Error(`Student ${studentNum} did not see Task #${task.id} in GET /api/tasks`);
      }

      const boundary = `----WebKitFormBoundaryLoadTest${Math.random().toString(36).slice(2)}`;
      const fileHeader = Buffer.from(
        `--${boundary}\r\n` +
          `Content-Disposition: form-data; name="files"; filename="submission_${studentNum}.pdf"\r\n` +
          `Content-Type: application/pdf\r\n\r\n`
      );
      const fileFooter = Buffer.from(`\r\n--${boundary}--\r\n`);
      const multipartBody = Buffer.concat([fileHeader, pdfBuffer, fileFooter]);

      const uploadRes = await fetch(`${baseUrl}/api/tasks/${task.id}/submit`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
        },
        body: multipartBody,
      });

      if (!uploadRes.ok) {
        const errText = await uploadRes.text();
        throw new Error(`Upload failed for student ${studentNum}: HTTP ${uploadRes.status} - ${errText}`);
      }

      const uploadData = await uploadRes.json();
      const elapsed = performance.now() - tStart;

      return {
        studentNum,
        elapsed,
        sizeKB: uploadData.submission?.sizeKB,
      };
    });

    const totalTimeMs = performance.now() - tSim0;

    const succeeded = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r) => r.status === 'rejected');

    console.log(`   ✓ Completed in ${(totalTimeMs / 1000).toFixed(2)}s`);
    console.log(`   ✓ Succeeded: ${succeeded.length} / ${studentCount}`);
    if (failed.length > 0) {
      console.error(`   ✗ Failed: ${failed.length} / ${studentCount}`);
      console.error(`   First failure:`, failed[0].reason);
      throw new Error(`Load test had ${failed.length} failed student requests`);
    }

    console.log(`[4/5] Verifying zero lost records & zero JSON corruption...`);
    const subFilePath = path.join(tempDir, `submissions/${task.id}.json`);
    const subFileRaw = await fs.readFile(subFilePath, 'utf8');
    let parsedSubs;
    try {
      parsedSubs = JSON.parse(subFileRaw);
    } catch (err) {
      throw new Error(`CORRUPTED JSON in ${subFilePath}: ${err.message}`, { cause: err });
    }

    if (parsedSubs.length !== studentCount) {
      throw new Error(`LOST RECORDS DETECTED: Expected ${studentCount} records, found ${parsedSubs.length}`);
    }
    console.log(`   ✓ All ${studentCount} submission records persisted cleanly.`);

    const uploadsDir = path.join(tempDir, `uploads/${task.id}`);
    const uploadedFiles = await fs.readdir(uploadsDir);
    if (uploadedFiles.length !== studentCount) {
      throw new Error(`MISSING FILES: Expected ${studentCount} files on disk, found ${uploadedFiles.length}`);
    }
    console.log(`   ✓ All ${studentCount} files verified on disk in /uploads/${task.id}/`);

    const studentsFileRaw = await fs.readFile(path.join(tempDir, 'students.json'), 'utf8');
    const parsedStudents = JSON.parse(studentsFileRaw);
    if (parsedStudents.items.length !== studentCount) {
      throw new Error(`STUDENTS FILE INCONSISTENCY: Expected ${studentCount}, found ${parsedStudents.items.length}`);
    }
    console.log(`   ✓ students.json is completely intact (100% valid JSON).`);

    const latencies = succeeded.map((s) => s.value.elapsed);
    latencies.sort((a, b) => a - b);
    const minLatency = latencies[0];
    const maxLatency = latencies[latencies.length - 1];
    const medianLatency = latencies[Math.floor(latencies.length / 2)];
    const throughput = (studentCount / (totalTimeMs / 1000)).toFixed(1);

    console.log(`\n[5/5] PERFORMANCE SUMMARY:`);
    console.log(`   ------------------------------------------`);
    console.log(`   Throughput:        ${throughput} students/sec (login + fetch + upload)`);
    console.log(`   Median Latency:    ${medianLatency.toFixed(0)} ms`);
    console.log(`   Min Latency:       ${minLatency.toFixed(0)} ms`);
    console.log(`   Max Latency:       ${maxLatency.toFixed(0)} ms`);
    console.log(`   Zero Lost Records: YES (0 lost)`);
    console.log(`   Zero Corrupted:    YES (100% verified)`);
    console.log(`   ------------------------------------------\n`);

    return { studentCount, succeeded: succeeded.length, failed: failed.length, throughput };
  } finally {
    socketHub.io.close();
    await new Promise((r) => server.close(r));
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

async function main() {
  const args = process.argv.slice(2);
  const countArg = args.find((a) => a.startsWith('--students='));
  const targetCount = countArg ? Number(countArg.split('=')[1]) : null;

  if (targetCount) {
    await runLoadTest(targetCount, { runSocketTest: targetCount >= 1000 });
  } else {
    console.log('Running standard load tests: 400 simultaneous uploads, then 1,000 Socket.io broadcast + 1,000 uploads...');
    await runLoadTest(400, { runSocketTest: false });
    await runLoadTest(1000, { runSocketTest: true });
  }
}

main().catch((err) => {
  console.error('\nLOAD TEST FAILED:', err);
  process.exit(1);
});
