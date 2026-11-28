import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { JsonStore } from '../src/storage/jsonStore.js';
import { DataService } from '../src/storage/dataService.js';
import {
  archiveOldData,
  cleanupExpiredUploads,
  createBackup,
  listBackups,
  restoreBackup,
  runOrphanCleanup,
} from '../src/services/backupService.js';

async function makeTempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'intern-mgmt-test-'));
}

test('JsonStore serializes 50 concurrent updates without lost writes', async () => {
  const dir = await makeTempDir();
  try {
    const store = new JsonStore(dir);
    await store.ensureDirs();
    await store.write('counter.json', { count: 0 });

    await Promise.all(
      Array.from({ length: 50 }, () =>
        store.update('counter.json', { count: 0 }, (doc) => {
          doc.count += 1;
          return doc;
        })
      )
    );

    const final = await store.read('counter.json', { count: 0 });
    assert.equal(final.count, 50);

    const entries = await fs.readdir(dir);
    assert.equal(entries.some((e) => e.endsWith('.tmp')), false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('JsonStore rejects path traversal', async () => {
  const dir = await makeTempDir();
  try {
    const store = new JsonStore(dir);
    assert.throws(() => store.resolvePath('../../etc/passwd'), /Invalid storage path traversal/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('DataService handles 1000 students cleanly with PY/MERN codes & cascade delete', async () => {
  const dir = await makeTempDir();
  try {
    const ds = new DataService(dir);
    await ds.init();

    const rows = Array.from({ length: 1000 }, (_, i) => ({
      name: `Intern ${i + 1}`,
      internId: `PSK/INT/2026/#${i + 1}`,
      phone: `98765${String(10000 + i).slice(-5)}`,
      email: `intern${i + 1}@example.com`,
      track: i % 2 === 0 ? 'Python Full Stack' : 'MERN Stack',
    }));

    const t0 = performance.now();
    const inserted = await ds.bulkInsertStudents(rows);
    assert.equal(inserted.length, 1000);
    assert.equal(inserted[0].trackCode, 'PY');
    assert.equal(inserted[1].trackCode, 'MERN');

    const idx = await ds.getStudentIndex();
    assert.equal(idx.list.length, 1000);
    assert.equal(idx.byInternId.get('PSK/INT/2026/#500')?.name, 'Intern 500');
    assert.ok(performance.now() - t0 < 1000);

    // Cascade delete test: student #1 attendance, submission, and uploaded file
    const sess = await ds.createSession({ title: 'S1', date: '2026-11-26', track: 'Both' });
    await ds.saveAttendance(sess.id, { presentPairs: [[1, 55], [2, 45]] });

    const task = await ds.createTask({
      title: 'T1',
      description: 'Upload PDF',
      deadline: new Date(Date.now() + 86400000).toISOString(),
      targetTrack: 'Python Full Stack',
    });
    const upDir = ds.uploadsTaskDir(task.id);
    await fs.mkdir(upDir, { recursive: true });
    await fs.writeFile(path.join(upDir, '1.pdf'), Buffer.from('%PDF-1.4\n1 0 obj\n'));
    await ds.upsertFileSubmission(task.id, 1, { fileName: '1.pdf', sizeKB: 12, deadlineIso: task.deadline });

    await ds.deleteStudents([1]);

    const attAfter = await ds.getAttendance(sess.id);
    assert.equal(attAfter.p.some(([k]) => k === 1), false);
    const subsAfter = await ds.getSubmissions(task.id);
    assert.equal(subsAfter.length, 0);
    const uploadFiles = await fs.readdir(upDir);
    assert.equal(uploadFiles.includes('1.pdf'), false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Backups exclude uploads/, retention keeps 7, auto-cleanup and orphan cleanup work', async () => {
  const dir = await makeTempDir();
  try {
    const ds = new DataService(dir);
    await ds.init();
    const st = await ds.createStudent({
      name: 'Alice',
      internId: 'PSK/INT/2026/#1',
      phone: '9876543210',
      email: 'alice@example.com',
      track: 'MERN Stack',
    });

    const oldTask = await ds.createTask({
      title: 'Expired Task',
      description: 'Old upload',
      deadline: new Date(Date.now() - 45 * 86400000).toISOString(),
      targetTrack: 'MERN Stack',
    });
    const upDir = ds.uploadsTaskDir(oldTask.id);
    await fs.mkdir(upDir, { recursive: true });
    await fs.writeFile(path.join(upDir, '1.pdf'), Buffer.from('%PDF-1.4\ntest'));
    await ds.store.write(`submissions/${oldTask.id}.json`, [
      { s: st.key, t: Date.now() - 46 * 86400000, f: '1.pdf', z: 5, st: 'A', m: 95, rt: Date.now() - 40 * 86400000 },
    ]);

    for (let i = 0; i < 8; i++) {
      await new Promise((r) => setTimeout(r, 12));
      await createBackup(ds, { keepCount: 7, tag: `t${i}` });
    }
    const backups = await listBackups(ds);
    assert.equal(backups.length, 7);

    // Verify backup does NOT contain uploads folder
    const backupHasUploads = await fs
      .stat(path.join(dir, 'backups', backups[0].id, 'uploads'))
      .catch(() => null);
    assert.equal(backupHasUploads, null);

    // Auto cleanup deletes expired PDF while keeping JSON record (marks/feedback)
    const cleaned = await cleanupExpiredUploads(ds);
    assert.equal(cleaned.deletedFiles, 1);
    const subAfterClean = await ds.getStudentSubmission(oldTask.id, st.key);
    assert.equal(subAfterClean.marks, 95);
    assert.equal(subAfterClean.fileName, '');

    // Orphan cleanup deletes stray files/folders without a parent task
    await fs.mkdir(path.join(dir, 'uploads/999'), { recursive: true });
    await fs.writeFile(path.join(dir, 'uploads/999/1.pdf'), Buffer.from('orphan'));
    await ds.store.write('submissions/999.json', [{ s: 1 }]);
    const orphanRes = await runOrphanCleanup(ds);
    assert.equal(orphanRes.deletedDirs, 1);
    assert.equal(orphanRes.deletedFiles, 2);

    // Restore works
    await ds.deleteStudents([1]);
    assert.equal((await ds.getAllStudentsHydrated()).length, 0);
    await restoreBackup(ds, backups[0].id);
    assert.equal((await ds.getAllStudentsHydrated()).length, 1);

    // Archive old session
    const s1 = await ds.createSession({ title: 'Old Session', date: '2026-01-10', track: 'Both' });
    const s2 = await ds.createSession({ title: 'Recent Session', date: '2026-11-26', track: 'Both' });
    await ds.saveAttendance(s1.id, { presentPairs: [[1, 45]] });

    const arch = await archiveOldData(ds, { beforeDate: '2026-06-01' });
    assert.equal(arch.archivedSessions, 1);
    assert.equal((await ds.getAllSessions()).length, 1);
    assert.equal((await ds.getAllSessions())[0].id, s2.id);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
