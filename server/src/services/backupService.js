import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

const CORE_FILES = ['students.json', 'sessions.json', 'tasks.json', 'aliases.json', 'settings.json'];
const SUB_DIRS = ['attendance', 'submissions', 'seen']; // NOTE: uploads/ is intentionally NOT backed up

function deriveBackupAesKey(secret) {
  return crypto.createHash('sha256').update(String(secret)).digest();
}

function encryptBackupBuffer(plainBuffer, secret) {
  const key = deriveBackupAesKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plainBuffer), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.from(
    JSON.stringify({
      encrypted: true,
      alg: 'aes-256-gcm',
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      data: ciphertext.toString('base64'),
    }),
    'utf8'
  );
}

function decryptBackupString(rawText, secret) {
  const parsed = JSON.parse(rawText);
  if (parsed && parsed.encrypted === true && parsed.alg === 'aes-256-gcm') {
    if (!secret) {
      throw Object.assign(
        new Error('BACKUP_ENCRYPTION_KEY is required to restore an encrypted backup'),
        { status: 400, code: 'BACKUP_KEY_REQUIRED' }
      );
    }
    const key = deriveBackupAesKey(secret);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(parsed.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(parsed.data, 'base64')),
      decipher.final(),
    ]);
    return plain.toString('utf8');
  }
  return rawText;
}

async function copyIfExists(src, dest, encryptionKey = '') {
  try {
    const data = await fs.readFile(src);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    if (encryptionKey) {
      await fs.writeFile(`${dest}.enc`, encryptBackupBuffer(data, encryptionKey));
    } else {
      await fs.writeFile(dest, data);
    }
    return true;
  } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
}

async function dirStats(dirPath) {
  let fileCount = 0;
  let totalBytes = 0;
  async function walk(cur) {
    const entries = await fs.readdir(cur, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        await walk(full);
      } else {
        const st = await fs.stat(full).catch(() => null);
        if (st) {
          fileCount += 1;
          totalBytes += st.size;
        }
      }
    }
  }
  await walk(dirPath);
  return { fileCount, totalBytes };
}

/**
 * Backup JSON data ONLY (never backups uploads/). Retains last N backups.
 */
export async function createBackup(
  dataService,
  { keepCount = 7, tag = 'manual', encryptionKey = env.backupEncryptionKey } = {}
) {
  const baseDir = dataService.store.baseDir;
  const backupsDir = path.join(baseDir, 'backups');
  await fs.mkdir(backupsDir, { recursive: true });

  const now = new Date();
  const stamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const folderName = `backup-${stamp}-${tag}`;
  const destDir = path.join(backupsDir, folderName);
  await fs.mkdir(destDir, { recursive: true });

  let filesCopied = 0;
  for (const file of CORE_FILES) {
    const ok = await copyIfExists(path.join(baseDir, file), path.join(destDir, file), encryptionKey);
    if (ok) filesCopied += 1;
  }

  for (const sub of SUB_DIRS) {
    const srcSub = path.join(baseDir, sub);
    const entries = await fs.readdir(srcSub).catch(() => []);
    for (const file of entries) {
      if (!file.endsWith('.json')) continue;
      const ok = await copyIfExists(
        path.join(srcSub, file),
        path.join(destDir, sub, file),
        encryptionKey
      );
      if (ok) filesCopied += 1;
    }
  }

  const allEntries = await fs.readdir(backupsDir, { withFileTypes: true });
  const backupDirs = allEntries
    .filter((d) => d.isDirectory() && d.name.startsWith('backup-'))
    .map((d) => d.name)
    .sort()
    .reverse();

  const toDelete = backupDirs.slice(Math.max(1, keepCount));
  for (const old of toDelete) {
    await fs.rm(path.join(backupsDir, old), { recursive: true, force: true });
  }

  await dataService.updateSettings((s) => {
    s.backup.lastBackupAt = now.toISOString();
    return s;
  });

  const stats = await dirStats(destDir);
  logger.info('Created JSON backup', {
    folderName,
    filesCopied,
    pruned: toDelete.length,
    encrypted: Boolean(encryptionKey),
  });
  return {
    id: folderName,
    createdAt: now.toISOString(),
    fileCount: stats.fileCount,
    totalBytes: stats.totalBytes,
    encrypted: Boolean(encryptionKey),
  };
}

export async function listBackups(dataService) {
  const backupsDir = path.join(dataService.store.baseDir, 'backups');
  const entries = await fs.readdir(backupsDir, { withFileTypes: true }).catch(() => []);
  const dirs = entries
    .filter((d) => d.isDirectory() && d.name.startsWith('backup-'))
    .map((d) => d.name)
    .sort()
    .reverse();

  const results = [];
  for (const name of dirs) {
    const full = path.join(backupsDir, name);
    const st = await fs.stat(full);
    const stats = await dirStats(full);
    results.push({
      id: name,
      createdAt: st.mtime.toISOString(),
      fileCount: stats.fileCount,
      totalBytes: stats.totalBytes,
    });
  }
  return results;
}

export async function restoreBackup(
  dataService,
  backupId,
  { encryptionKey = env.backupEncryptionKey } = {}
) {
  if (!backupId || !/^backup-[a-zA-Z0-9_-]+$/.test(backupId)) {
    throw Object.assign(new Error('Invalid backup ID'), { status: 400 });
  }
  const baseDir = dataService.store.baseDir;
  const srcDir = path.join(baseDir, 'backups', backupId);
  const stat = await fs.stat(srcDir).catch(() => null);
  if (!stat || !stat.isDirectory()) {
    throw Object.assign(new Error('Backup not found'), { status: 404 });
  }

  for (const file of CORE_FILES) {
    const encRaw = await fs.readFile(path.join(srcDir, `${file}.enc`), 'utf8').catch(() => null);
    const plainRaw = encRaw === null ? await fs.readFile(path.join(srcDir, file), 'utf8').catch(() => null) : null;
    const raw = encRaw !== null ? decryptBackupString(encRaw, encryptionKey) : plainRaw;
    if (raw !== null) {
      await dataService.store.write(file, JSON.parse(raw), { pretty: file === 'settings.json' });
    }
  }

  for (const sub of SUB_DIRS) {
    const targetSub = path.join(baseDir, sub);
    const existing = await fs.readdir(targetSub).catch(() => []);
    for (const f of existing) {
      if (f.endsWith('.json')) {
        await dataService.store.remove(`${sub}/${f}`);
      }
    }
    const srcSub = path.join(srcDir, sub);
    const backupFiles = await fs.readdir(srcSub).catch(() => []);
    for (const f of backupFiles) {
      if (!f.endsWith('.json') && !f.endsWith('.json.enc')) continue;
      const rawText = await fs.readFile(path.join(srcSub, f), 'utf8');
      const plain = f.endsWith('.json.enc') ? decryptBackupString(rawText, encryptionKey) : rawText;
      const outName = f.replace(/\.enc$/, '');
      await dataService.store.write(`${sub}/${outName}`, JSON.parse(plain));
    }
  }

  dataService.store.clearCache();
  dataService.invalidateStudentIndex();
  logger.info('Restored JSON data from backup', { backupId });
  return { restored: backupId };
}

export async function archiveOldData(dataService, { beforeDate }) {
  if (!beforeDate) {
    throw Object.assign(new Error('beforeDate (YYYY-MM-DD) is required'), { status: 400 });
  }
  const cutoffDate = String(beforeDate).slice(0, 10);
  const cutoffMs = new Date(`${cutoffDate}T00:00:00.000Z`).getTime();
  if (Number.isNaN(cutoffMs)) {
    throw Object.assign(new Error('Invalid beforeDate'), { status: 400 });
  }

  const archivedSessions = [];
  const archivedTasks = [];

  await dataService.store.update('sessions.json', { nextId: 1, items: [] }, async (doc) => {
    const keep = [];
    for (const sess of doc.items) {
      if (sess.d && sess.d < cutoffDate) {
        const att = await dataService.getAttendance(sess.id);
        archivedSessions.push({ session: sess, attendance: att });
        await dataService.store.remove(`attendance/${sess.id}.json`);
      } else {
        keep.push(sess);
      }
    }
    doc.items = keep;
    return doc;
  });

  await dataService.store.update('tasks.json', { nextId: 1, items: [] }, async (doc) => {
    const keep = [];
    for (const task of doc.items) {
      const dlMs = new Date(task.dl).getTime();
      if (!Number.isNaN(dlMs) && dlMs < cutoffMs) {
        const subs = await dataService.getSubmissions(task.id);
        archivedTasks.push({ task, submissions: subs });
        await dataService.store.remove(`submissions/${task.id}.json`);
        await fs.rm(dataService.uploadsTaskDir(task.id), { recursive: true, force: true }).catch(() => {});
      } else {
        keep.push(task);
      }
    }
    doc.items = keep;
    return doc;
  });

  if (archivedSessions.length === 0 && archivedTasks.length === 0) {
    return { archivedSessions: 0, archivedTasks: 0, archiveFile: null };
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const relArchive = `archive/archive-${cutoffDate}-${stamp}.json`;
  await dataService.store.write(relArchive, {
    archivedAt: new Date().toISOString(),
    beforeDate: cutoffDate,
    sessions: archivedSessions,
    tasks: archivedTasks,
  });

  logger.info('Archived historical data', {
    relArchive,
    sessions: archivedSessions.length,
    tasks: archivedTasks.length,
  });

  return {
    archivedSessions: archivedSessions.length,
    archivedTasks: archivedTasks.length,
    archiveFile: relArchive,
  };
}

/**
 * Auto-cleanup expired upload files while keeping compact JSON records (marks/feedback).
 */
export async function cleanupExpiredUploads(dataService, { nowMs = Date.now(), force = false } = {}) {
  const settings = await dataService.getSettings();
  const storageCfg = settings.storage || {};
  if (!storageCfg.autoCleanupEnabled && !force) {
    return { deletedFiles: 0, freedBytes: 0, freedMB: 0 };
  }

  const taskDays = Number(storageCfg.cleanupTaskDays ?? 30);
  const reviewedDays = Number(storageCfg.cleanupReviewedDays ?? 7);
  const taskCutoffMs = taskDays > 0 ? taskDays * 86400000 : null;
  const revCutoffMs = reviewedDays > 0 ? reviewedDays * 86400000 : null;

  const tasks = await dataService.getAllTasks();
  let deletedFiles = 0;
  let freedBytes = 0;

  for (const task of tasks) {
    const deadlineMs = new Date(task.deadline).getTime();
    const taskExpired = taskCutoffMs !== null && !Number.isNaN(deadlineMs) && nowMs - deadlineMs > taskCutoffMs;

    await dataService.store.update(`submissions/${task.id}.json`, [], async (arr) => {
      for (const sub of arr) {
        if (!sub.f) continue;
        const reviewedExpired =
          revCutoffMs !== null &&
          (sub.st === 'A' || sub.st === 'R') &&
          sub.rt &&
          nowMs - sub.rt > revCutoffMs;

        if (taskExpired || reviewedExpired) {
          const full = dataService.uploadFilePath(task.id, sub.f);
          const st = await fs.stat(full).catch(() => null);
          if (st) freedBytes += st.size;
          await fs.unlink(full).catch(() => {});
          sub.f = '';
          deletedFiles += 1;
        }
      }
      return arr;
    });
  }

  const freedMB = Number((freedBytes / (1024 * 1024)).toFixed(2));
  if (deletedFiles > 0) {
    logger.info('Auto-cleaned expired upload files', { deletedFiles, freedMB });
  }
  return { deletedFiles, freedBytes, freedMB };
}

/**
 * Scan for orphan submission JSONs, attendance JSONs, or upload files without parent task/session/student.
 */
export async function runOrphanCleanup(dataService) {
  const baseDir = dataService.store.baseDir;
  const tasks = await dataService.getAllTasks();
  const taskIds = new Set(tasks.map((t) => String(t.id)));
  const sessions = await dataService.getAllSessions();
  const sessionIds = new Set(sessions.map((s) => String(s.id)));
  const studentIdx = await dataService.getStudentIndex();

  let deletedFiles = 0;
  let deletedDirs = 0;
  let freedBytes = 0;

  // 1. Orphan attendance files
  const attDir = path.join(baseDir, 'attendance');
  const attEntries = await fs.readdir(attDir).catch(() => []);
  for (const file of attEntries) {
    if (!file.endsWith('.json')) continue;
    const id = file.replace(/\.json$/, '');
    if (!sessionIds.has(id)) {
      const full = path.join(attDir, file);
      const st = await fs.stat(full).catch(() => null);
      if (st) freedBytes += st.size;
      await dataService.store.remove(`attendance/${file}`);
      deletedFiles += 1;
    }
  }

  // 2. Orphan submission & seen files
  const subDir = path.join(baseDir, 'submissions');
  const subEntries = await fs.readdir(subDir).catch(() => []);
  for (const file of subEntries) {
    if (!file.endsWith('.json')) continue;
    const id = file.replace(/\.json$/, '');
    if (!taskIds.has(id)) {
      const full = path.join(subDir, file);
      const st = await fs.stat(full).catch(() => null);
      if (st) freedBytes += st.size;
      await dataService.store.remove(`submissions/${file}`);
      deletedFiles += 1;
    }
  }
  const seenDir = path.join(baseDir, 'seen');
  const seenEntries = await fs.readdir(seenDir).catch(() => []);
  for (const file of seenEntries) {
    if (!file.endsWith('.json')) continue;
    const id = file.replace(/\.json$/, '');
    if (!taskIds.has(id)) {
      const full = path.join(seenDir, file);
      const st = await fs.stat(full).catch(() => null);
      if (st) freedBytes += st.size;
      await dataService.store.remove(`seen/${file}`);
      deletedFiles += 1;
    }
  }

  // 3. Orphan upload task folders and files
  const uploadsRoot = path.join(baseDir, 'uploads');
  const uploadDirs = await fs.readdir(uploadsRoot, { withFileTypes: true }).catch(() => []);
  for (const ent of uploadDirs) {
    const dirPath = path.join(uploadsRoot, ent.name);
    if (!ent.isDirectory()) {
      const st = await fs.stat(dirPath).catch(() => null);
      if (st) freedBytes += st.size;
      await fs.unlink(dirPath).catch(() => {});
      deletedFiles += 1;
      continue;
    }
    if (!taskIds.has(ent.name)) {
      const stats = await dirStats(dirPath);
      freedBytes += stats.totalBytes;
      deletedFiles += stats.fileCount;
      await fs.rm(dirPath, { recursive: true, force: true });
      deletedDirs += 1;
      continue;
    }

    const subs = await dataService.getSubmissions(Number(ent.name));
    const activeFiles = new Set(subs.filter((s) => s.f && studentIdx.byKey.has(s.s)).map((s) => s.f));
    const files = await fs.readdir(dirPath).catch(() => []);
    for (const f of files) {
      if (!activeFiles.has(f)) {
        const fp = path.join(dirPath, f);
        const st = await fs.stat(fp).catch(() => null);
        if (st) freedBytes += st.size;
        await fs.unlink(fp).catch(() => {});
        deletedFiles += 1;
      }
    }
  }

  const freedMB = Number((freedBytes / (1024 * 1024)).toFixed(2));
  logger.info('Orphan cleanup completed', { deletedFiles, deletedDirs, freedMB });
  return { deletedFiles, deletedDirs, freedBytes, freedMB };
}

export function startDailyMaintenanceScheduler(dataService) {
  const runMaintenance = async () => {
    try {
      const settings = await dataService.getSettings();
      const today = new Date().toISOString().slice(0, 10);
      const backups = await listBackups(dataService);
      const hasTodayDaily = backups.some(
        (b) => b.id.startsWith(`backup-${today}`) && b.id.endsWith('-daily')
      );
      if (!hasTodayDaily) {
        await createBackup(dataService, {
          keepCount: settings.backup?.keepCount || 7,
          tag: 'daily',
        });
      }
      await cleanupExpiredUploads(dataService);
    } catch (err) {
      logger.error('Daily maintenance failed', { error: err.message });
    }
  };

  const bootTimer = setTimeout(runMaintenance, 5000);
  bootTimer.unref();
  const interval = setInterval(runMaintenance, 6 * 60 * 60 * 1000);
  interval.unref();
  return () => {
    clearTimeout(bootTimer);
    clearInterval(interval);
  };
}
