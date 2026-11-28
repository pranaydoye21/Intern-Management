import fs from 'node:fs/promises';
import path from 'node:path';
import { JsonStore } from './jsonStore.js';
import { env } from '../config/env.js';
import {
  codeToTrack,
  normalizeCanonicalTrackCode,
  normalizeEmail,
  normalizeInternId,
  normalizePhone,
  normalizeStudentTrack,
  phoneLast10,
  trackToCode,
} from '../utils/normalize.js';

export const DEFAULT_STUDENTS = () => ({ nextKey: 1, items: [] });
export const DEFAULT_SESSIONS = () => ({ nextId: 1, items: [] });
export const DEFAULT_TASKS = () => ({ nextId: 1, items: [] });
export const DEFAULT_ALIASES = () => ({
  byEmail: {},
  byName: {},
  ignored: { byEmail: {}, byName: {} },
});

export function defaultSettings() {
  return {
    attendance: {
      sessionMinutes: env.defaultSessionMinutes,
      minMinutes: env.defaultMinMinutes,
      lowAttendanceThreshold: env.defaultLowAttendancePct,
      timezone: env.defaultTimezone,
    },
    storage: {
      maxPdfMB: env.defaultMaxPdfMB,
      storageLimitMB: env.defaultStorageLimitMB,
      storageWarningPct: env.defaultStorageWarningPct,
      autoCleanupEnabled: true,
      cleanupTaskDays: env.defaultCleanupTaskDays,
      cleanupReviewedDays: env.defaultCleanupReviewedDays,
    },
    webinarColumnMapping: null,
    manager: null,
    backup: {
      lastBackupAt: null,
      keepCount: env.backupKeepCount,
    },
  };
}

export function hydrateStudent(raw) {
  const trackCode = normalizeCanonicalTrackCode(raw.tr) || 'PY';
  return {
    key: raw.k,
    internId: raw.id,
    name: raw.n,
    phone: raw.p,
    email: raw.e,
    track: codeToTrack(trackCode),
    trackCode,
    gender: raw.g || '',
    registrationDate: raw.rd || '',
    startDate: raw.sd || '',
    endDate: raw.ed || '',
    internshipStatus: raw.is || 'Active',
    registrationSource: raw.rs || '',
    offerLetterStatus: raw.ol || '',
    certificateStatus: raw.cs || '',
    srNo: raw.sr || null,
    joinedAt: raw.sd || raw.rd || (raw.ca ? new Date(raw.ca).toISOString().slice(0, 10) : ''),
    passwordChanged: Boolean(raw.pw),
    createdAt: raw.ca,
  };
}

export function hydrateSession(raw) {
  const trackCode = normalizeCanonicalTrackCode(raw.tr || 'BOTH') || 'BOTH';
  return {
    id: raw.id,
    title: raw.t,
    date: raw.d,
    startTime: raw.st || '',
    durationMinutes: raw.dur,
    minMinutes: raw.min,
    track: codeToTrack(trackCode),
    trackCode,
    source: raw.src || 'webinar.gg',
    webinarId: raw.wid || '',
    importedAt: raw.imp || null,
    syncStatus: raw.sst || (raw.imp ? 'synced' : 'pending'),
    syncedAt: raw.sat || raw.imp || null,
    lastSyncError: raw.serr || '',
    syncPassCount: raw.spc || 0,
    syncAttempts: raw.sa || 0,
    checkInCode: raw.code || null,
    checkInActive: Boolean(raw.caOn),
    createdAt: raw.ca || raw.imp || Date.now(),
  };
}

const ALLOWED_TYPE_MAP = { P: 'pdf', I: 'image', E: 'either' };
const ALLOWED_TYPE_TO_CODE = { pdf: 'P', image: 'I', either: 'E' };

export function hydrateTask(raw) {
  const targetTrackCode = normalizeCanonicalTrackCode(raw.tr || 'PY') || 'PY';
  return {
    id: raw.id,
    title: raw.t,
    description: raw.d,
    deadline: raw.dl,
    targetTrack: codeToTrack(targetTrackCode),
    targetTrackCode,
    category: targetTrackCode === 'PY' ? 'Python' : targetTrackCode === 'MERN' ? 'MERN' : 'All',
    assignedStudentKey: raw.sk || null,
    allowedType: ALLOWED_TYPE_MAP[raw.at] || 'either',
    maxFileSizeMB: raw.ms || null,
    createdAt: raw.ca,
    updatedAt: raw.ua || raw.ca,
  };
}

export function hydrateSubmission(raw) {
  const isReviewed = raw.st === 'A';
  return {
    studentKey: raw.s,
    submittedAt: raw.t,
    fileName: raw.f || '',
    sizeKB: raw.z ?? 0,
    status: isReviewed ? 'reviewed' : raw.st === 'R' ? 'rework' : 'pending_review',
    statusCode: raw.st,
    reviewerId: raw.rb || (isReviewed ? 'Manager' : null),
    reviewedAt: raw.rt || null,
    marks: raw.m ?? null,
    feedback: raw.fb || '',
    fileCleaned: !raw.f && Boolean(raw.z),
  };
}

async function calcDirBytes(dirPath) {
  let bytes = 0;
  let files = 0;
  async function walk(cur) {
    const entries = await fs.readdir(cur, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        await walk(full);
      } else {
        const st = await fs.stat(full).catch(() => null);
        if (st) {
          bytes += st.size;
          files += 1;
        }
      }
    }
  }
  await walk(dirPath);
  return { bytes, files };
}

export class DataService {
  constructor(dataDir = env.dataDir) {
    this.store = new JsonStore(dataDir);
    this._studentIndex = null;
  }

  async init() {
    await this.store.ensureDirs();
    await this.ensureSettings();
  }

  invalidateStudentIndex() {
    this._studentIndex = null;
  }

  uploadsTaskDir(taskId) {
    return path.join(this.store.baseDir, 'uploads', String(Number(taskId)));
  }

  uploadFilePath(taskId, fileName) {
    const safeName = path.basename(String(fileName));
    return path.join(this.uploadsTaskDir(taskId), safeName);
  }

  async ensureSettings() {
    const existing = await this.store.read('settings.json', null);
    if (!existing) {
      const init = defaultSettings();
      await this.store.write('settings.json', init, { pretty: true });
      return init;
    }
    return existing;
  }

  async getSettings() {
    const s = await this.store.read('settings.json', defaultSettings);
    const defs = defaultSettings();
    return {
      ...defs,
      ...s,
      attendance: { ...defs.attendance, ...(s?.attendance || {}) },
      storage: { ...defs.storage, ...(s?.storage || {}) },
      backup: { ...defs.backup, ...(s?.backup || {}) },
    };
  }

  async updateSettings(mutator) {
    return this.store.update(
      'settings.json',
      defaultSettings,
      async (current) => {
        const defs = defaultSettings();
        const merged = {
          ...defs,
          ...current,
          attendance: { ...defs.attendance, ...(current?.attendance || {}) },
          storage: { ...defs.storage, ...(current?.storage || {}) },
          backup: { ...defs.backup, ...(current?.backup || {}) },
        };
        return mutator(merged);
      },
      { pretty: true }
    );
  }

  async getStorageMetrics() {
    const settings = await this.getSettings();
    const base = this.store.baseDir;
    const uploadsStats = await calcDirBytes(path.join(base, 'uploads'));
    const attStats = await calcDirBytes(path.join(base, 'attendance'));
    const subStats = await calcDirBytes(path.join(base, 'submissions'));

    let coreBytes = 0;
    for (const f of ['students.json', 'sessions.json', 'tasks.json', 'aliases.json', 'settings.json']) {
      const st = await fs.stat(path.join(base, f)).catch(() => null);
      if (st) coreBytes += st.size;
    }

    const dataBytes = coreBytes + attStats.bytes + subStats.bytes;
    const uploadsBytes = uploadsStats.bytes;
    const totalBytes = dataBytes + uploadsBytes;
    const limitMB = settings.storage?.storageLimitMB || 500;
    const warningPct = settings.storage?.storageWarningPct || 80;
    const totalMB = Number((totalBytes / (1024 * 1024)).toFixed(2));
    const usedPct = limitMB > 0 ? Math.min(100, Math.round((totalMB / limitMB) * 100)) : 0;

    return {
      dataBytes,
      uploadsBytes,
      totalBytes,
      uploadFilesCount: uploadsStats.files,
      dataMB: Number((dataBytes / (1024 * 1024)).toFixed(2)),
      uploadsMB: Number((uploadsBytes / (1024 * 1024)).toFixed(2)),
      totalMB,
      limitMB,
      warningPct,
      usedPct,
      warningTriggered: usedPct >= warningPct,
    };
  }

  async _buildStudentIndex() {
    if (this._studentIndex) return this._studentIndex;
    const raw = await this.store.read('students.json', DEFAULT_STUDENTS, { readOnly: true });
    const byKey = new Map();
    const rawByKey = new Map();
    const byInternId = new Map();
    const byEmail = new Map();
    const byPhoneLast10 = new Map();
    const list = [];

    for (const item of raw.items) {
      const h = hydrateStudent(item);
      list.push(h);
      byKey.set(item.k, h);
      rawByKey.set(item.k, item);
      byInternId.set(normalizeInternId(item.id), h);
      byEmail.set(normalizeEmail(item.e), h);
      const l10 = phoneLast10(item.p);
      if (l10 && !byPhoneLast10.has(l10)) {
        byPhoneLast10.set(l10, h);
      }
    }

    this._studentIndex = {
      nextKey: raw.nextKey,
      list,
      byKey,
      rawByKey,
      byInternId,
      byEmail,
      byPhoneLast10,
    };
    return this._studentIndex;
  }

  async getStudentIndex() {
    return this._buildStudentIndex();
  }

  async getAllStudentsHydrated() {
    const idx = await this._buildStudentIndex();
    return idx.list;
  }

  async getStudentByKey(key) {
    const idx = await this._buildStudentIndex();
    return idx.byKey.get(Number(key)) || null;
  }

  async getStudentRawByKey(key) {
    const idx = await this._buildStudentIndex();
    return idx.rawByKey.get(Number(key)) || null;
  }

  async findStudentByInternId(internId) {
    const idx = await this._buildStudentIndex();
    return idx.byInternId.get(normalizeInternId(internId)) || null;
  }

  async createStudent({
    name,
    internId,
    phone,
    email,
    track,
    gender,
    registrationDate,
    startDate,
    endDate,
    internshipStatus,
    registrationSource,
    offerLetterStatus,
    certificateStatus,
    srNo,
  } = {}) {
    const normTrack = normalizeStudentTrack(track);
    if (!normTrack) throw Object.assign(new Error('Invalid track'), { status: 400 });
    const normId = normalizeInternId(internId);
    const normEmail = normalizeEmail(email);
    const normPhone = normalizePhone(phone);
    if (!normPhone) throw Object.assign(new Error('Invalid phone number'), { status: 400 });

    let created;
    await this.store.update('students.json', DEFAULT_STUDENTS, (doc) => {
      for (const s of doc.items) {
        if (normalizeInternId(s.id) === normId) {
          throw Object.assign(new Error(`Duplicate Intern ID: ${normId}`), { status: 409 });
        }
        if (normalizeEmail(s.e) === normEmail) {
          throw Object.assign(new Error(`Duplicate email: ${normEmail}`), { status: 409 });
        }
        if (phoneLast10(s.p) === phoneLast10(normPhone)) {
          throw Object.assign(new Error(`Duplicate phone number: ${normPhone}`), { status: 409 });
        }
      }
      const key = doc.nextKey++;
      const record = {
        k: key,
        id: normId,
        n: name.trim(),
        p: normPhone,
        e: normEmail,
        tr: trackToCode(normTrack),
        ...(gender ? { g: String(gender).trim() } : {}),
        ...(registrationDate ? { rd: String(registrationDate).trim() } : {}),
        ...(startDate ? { sd: String(startDate).trim() } : {}),
        ...(endDate ? { ed: String(endDate).trim() } : {}),
        ...(internshipStatus ? { is: String(internshipStatus).trim() } : {}),
        ...(registrationSource ? { rs: String(registrationSource).trim() } : {}),
        ...(offerLetterStatus ? { ol: String(offerLetterStatus).trim() } : {}),
        ...(certificateStatus ? { cs: String(certificateStatus).trim() } : {}),
        ...(srNo ? { sr: Number(srNo) || String(srNo).trim() } : {}),
        pw: null,
        ca: Date.now(),
      };
      doc.items.push(record);
      created = hydrateStudent(record);
      return doc;
    });

    this.invalidateStudentIndex();
    return created;
  }

  async bulkInsertStudents(rows) {
    const inserted = [];
    await this.store.update('students.json', DEFAULT_STUDENTS, (doc) => {
      const seenIds = new Set(doc.items.map((s) => normalizeInternId(s.id)));
      const seenEmails = new Set(doc.items.map((s) => normalizeEmail(s.e)));
      const seenPhones = new Set(doc.items.map((s) => phoneLast10(s.p)));

      for (const row of rows) {
        const normId = normalizeInternId(row.internId);
        const normEmail = normalizeEmail(row.email);
        const normPhone = normalizePhone(row.phone);
        const l10 = phoneLast10(normPhone);
        const trCode = trackToCode(row.track);

        if (!trCode || !normPhone || seenIds.has(normId) || seenEmails.has(normEmail) || seenPhones.has(l10)) {
          continue;
        }
        seenIds.add(normId);
        seenEmails.add(normEmail);
        seenPhones.add(l10);

        const key = doc.nextKey++;
        const rec = {
          k: key,
          id: normId,
          n: row.name.trim(),
          p: normPhone,
          e: normEmail,
          tr: trCode,
          ...(row.gender ? { g: String(row.gender).trim() } : {}),
          ...(row.registrationDate ? { rd: String(row.registrationDate).trim() } : {}),
          ...(row.startDate ? { sd: String(row.startDate).trim() } : {}),
          ...(row.endDate ? { ed: String(row.endDate).trim() } : {}),
          ...(row.internshipStatus ? { is: String(row.internshipStatus).trim() } : {}),
          ...(row.registrationSource ? { rs: String(row.registrationSource).trim() } : {}),
          ...(row.offerLetterStatus ? { ol: String(row.offerLetterStatus).trim() } : {}),
          ...(row.certificateStatus ? { cs: String(row.certificateStatus).trim() } : {}),
          ...(row.srNo ? { sr: Number(row.srNo) || String(row.srNo).trim() } : {}),
          pw: null,
          ca: Date.now(),
        };
        doc.items.push(rec);
        inserted.push(hydrateStudent(rec));
      }
      return doc;
    });
    this.invalidateStudentIndex();
    return inserted;
  }

  async updateStudent(key, patch) {
    const numKey = Number(key);
    let updated;
    await this.store.update('students.json', DEFAULT_STUDENTS, (doc) => {
      const idx = doc.items.findIndex((s) => s.k === numKey);
      if (idx === -1) {
        throw Object.assign(new Error('Student not found'), { status: 404 });
      }
      const target = doc.items[idx];
      const nextId = patch.internId !== undefined ? normalizeInternId(patch.internId) : target.id;
      const nextEmail = patch.email !== undefined ? normalizeEmail(patch.email) : target.e;
      const nextPhone = patch.phone !== undefined ? normalizePhone(patch.phone) : target.p;
      if (!nextPhone) {
        throw Object.assign(new Error('Invalid phone number'), { status: 400 });
      }
      let nextTrackCode = normalizeCanonicalTrackCode(target.tr) || 'PY';
      if (patch.track !== undefined) {
        const normTr = normalizeStudentTrack(patch.track);
        if (!normTr) throw Object.assign(new Error('Invalid track'), { status: 400 });
        nextTrackCode = trackToCode(normTr);
      }

      for (const other of doc.items) {
        if (other.k === numKey) continue;
        if (normalizeInternId(other.id) === nextId) {
          throw Object.assign(new Error(`Duplicate Intern ID: ${nextId}`), { status: 409 });
        }
        if (normalizeEmail(other.e) === nextEmail) {
          throw Object.assign(new Error(`Duplicate email: ${nextEmail}`), { status: 409 });
        }
        if (phoneLast10(other.p) === phoneLast10(nextPhone)) {
          throw Object.assign(new Error(`Duplicate phone number: ${nextPhone}`), { status: 409 });
        }
      }

      target.id = nextId;
      if (patch.name !== undefined) target.n = patch.name.trim();
      target.p = nextPhone;
      target.e = nextEmail;
      target.tr = nextTrackCode;
      if (patch.gender !== undefined) target.g = patch.gender;
      if (patch.registrationDate !== undefined) target.rd = patch.registrationDate;
      if (patch.startDate !== undefined) target.sd = patch.startDate;
      if (patch.endDate !== undefined) target.ed = patch.endDate;
      if (patch.internshipStatus !== undefined) target.is = patch.internshipStatus;
      if (patch.registrationSource !== undefined) target.rs = patch.registrationSource;
      if (patch.offerLetterStatus !== undefined) target.ol = patch.offerLetterStatus;
      if (patch.certificateStatus !== undefined) target.cs = patch.certificateStatus;
      if (patch.srNo !== undefined) target.sr = patch.srNo;
      if (patch.passwordHash !== undefined) target.pw = patch.passwordHash;
      if (patch.resetPassword) target.pw = null;

      updated = hydrateStudent(target);
      return doc;
    });
    this.invalidateStudentIndex();
    return updated;
  }

  /**
   * Delete students AND cascade remove:
   * 1) attendance rows (p, ov, lm, ci, reg)
   * 2) submission records
   * 3) uploaded files (/data/uploads/<taskId>/<studentKey>.*)
   * 4) aliases pointing to the deleted student keys
   */
  async deleteStudents(keys) {
    const keySet = new Set(keys.map(Number));
    let deletedCount = 0;

    await this.store.update('students.json', DEFAULT_STUDENTS, (doc) => {
      const before = doc.items.length;
      doc.items = doc.items.filter((s) => !keySet.has(s.k));
      deletedCount = before - doc.items.length;
      return doc;
    });
    this.invalidateStudentIndex();

    if (deletedCount === 0) return 0;

    // Cascade 1: Attendance files
    const sessions = await this.getAllSessions();
    for (const sess of sessions) {
      const rel = `attendance/${sess.id}.json`;
      await this.store.update(rel, { p: [] }, (att) => {
        if (Array.isArray(att.p)) att.p = att.p.filter(([k]) => !keySet.has(k));
        if (Array.isArray(att.reg)) att.reg = att.reg.filter((k) => !keySet.has(k));
        for (const k of keySet) {
          const ks = String(k);
          if (att.ov) delete att.ov[ks];
          if (att.lm) delete att.lm[ks];
          if (att.ci) delete att.ci[ks];
          if (att.yn) delete att.yn[ks];
        }
        return att;
      });
    }

    // Cascade 2 & 3: Submissions + seen tracking + uploaded files
    const tasks = await this.getAllTasks();
    for (const task of tasks) {
      const rel = `submissions/${task.id}.json`;
      await this.store.update(rel, [], (arr) => arr.filter((sub) => !keySet.has(sub.s)));
      await this.store.update(`seen/${task.id}.json`, [], (arr) => arr.filter((k) => !keySet.has(k)));

      const dir = this.uploadsTaskDir(task.id);
      const files = await fs.readdir(dir).catch(() => []);
      for (const file of files) {
        const stem = Number(file.split('.')[0]);
        if (keySet.has(stem)) {
          await fs.unlink(path.join(dir, file)).catch(() => {});
        }
      }
    }

    // Cascade 4: Aliases
    await this.store.update('aliases.json', DEFAULT_ALIASES, (doc) => {
      for (const [k, v] of Object.entries(doc.byEmail || {})) {
        if (keySet.has(v.k)) delete doc.byEmail[k];
      }
      for (const [k, v] of Object.entries(doc.byName || {})) {
        if (keySet.has(v.k)) delete doc.byName[k];
      }
      return doc;
    });

    return deletedCount;
  }

  // ---- SESSIONS ----
  async getAllSessions() {
    const doc = await this.store.read('sessions.json', DEFAULT_SESSIONS, { readOnly: true });
    return doc.items.map(hydrateSession);
  }

  async getSessionById(sessionId) {
    const id = Number(sessionId);
    const doc = await this.store.read('sessions.json', DEFAULT_SESSIONS, { readOnly: true });
    const raw = doc.items.find((s) => s.id === id);
    return raw ? hydrateSession(raw) : null;
  }

  async createSession({
    title,
    date,
    startTime = '',
    durationMinutes,
    minMinutes,
    track = 'Both',
    source = 'webinar.gg',
    webinarId = '',
    checkInCode = null,
    checkInActive = false,
  }) {
    const trCode = trackToCode(track, { allowBoth: true });
    if (!trCode) throw Object.assign(new Error('Invalid track'), { status: 400 });
    const settings = await this.getSettings();
    let created;
    await this.store.update('sessions.json', DEFAULT_SESSIONS, (doc) => {
      const id = doc.nextId++;
      const cleanWid = webinarId ? String(webinarId).trim() : '';
      const rec = {
        id,
        t: title.trim(),
        d: date,
        st: startTime || '',
        dur: Number(durationMinutes || settings.attendance.sessionMinutes),
        min: Number(minMinutes || settings.attendance.minMinutes),
        tr: trCode,
        src: source,
        ...(cleanWid ? { wid: cleanWid } : {}),
        sst: 'pending',
        imp: null,
        ...(checkInCode ? { code: String(checkInCode).trim().toUpperCase() } : {}),
        ...(checkInActive ? { caOn: true } : {}),
        ca: Date.now(),
      };
      doc.items.push(rec);
      created = hydrateSession(rec);
      return doc;
    });
    return created;
  }

  async updateSession(sessionId, patch) {
    const id = Number(sessionId);
    let updated;
    await this.store.update('sessions.json', DEFAULT_SESSIONS, (doc) => {
      const rec = doc.items.find((s) => s.id === id);
      if (!rec) throw Object.assign(new Error('Session not found'), { status: 404 });
      if (patch.title !== undefined) rec.t = patch.title.trim();
      if (patch.date !== undefined) rec.d = patch.date;
      if (patch.startTime !== undefined) rec.st = patch.startTime;
      if (patch.durationMinutes !== undefined) rec.dur = Number(patch.durationMinutes);
      if (patch.minMinutes !== undefined) rec.min = Number(patch.minMinutes);
      if (patch.track !== undefined) {
        const code = trackToCode(patch.track, { allowBoth: true });
        if (!code) throw Object.assign(new Error('Invalid track'), { status: 400 });
        rec.tr = code;
      }
      if (patch.webinarId !== undefined) {
        const wid = String(patch.webinarId || '').trim();
        if (wid) rec.wid = wid;
        else delete rec.wid;
      }
      if (patch.importedAt !== undefined) rec.imp = patch.importedAt;
      if (patch.syncStatus !== undefined) rec.sst = patch.syncStatus;
      if (patch.syncedAt !== undefined) rec.sat = patch.syncedAt;
      if (patch.lastSyncError !== undefined) {
        if (patch.lastSyncError) rec.serr = String(patch.lastSyncError).slice(0, 300);
        else delete rec.serr;
      }
      if (patch.syncPassCount !== undefined) rec.spc = Number(patch.syncPassCount);
      if (patch.syncAttempts !== undefined) rec.sa = Number(patch.syncAttempts);
      if (patch.checkInCode !== undefined) {
        if (patch.checkInCode) rec.code = String(patch.checkInCode).trim().toUpperCase();
        else delete rec.code;
      }
      if (patch.checkInActive !== undefined) {
        if (patch.checkInActive) rec.caOn = true;
        else delete rec.caOn;
      }
      updated = hydrateSession(rec);
      return doc;
    });
    return updated;
  }

  async deleteSession(sessionId) {
    const id = Number(sessionId);
    let deleted = false;
    await this.store.update('sessions.json', DEFAULT_SESSIONS, (doc) => {
      const len = doc.items.length;
      doc.items = doc.items.filter((s) => s.id !== id);
      deleted = doc.items.length < len;
      return doc;
    });
    if (deleted) {
      await this.store.remove(path.posix.join('attendance', `${id}.json`));
    }
    return deleted;
  }

  // ---- ATTENDANCE PER SESSION ----
  async getAttendance(sessionId) {
    const id = Number(sessionId);
    const data = await this.store.read(`attendance/${id}.json`, { p: [] }, { readOnly: true });
    return {
      p: Array.isArray(data.p) ? data.p : [],
      pv: Array.isArray(data.pv) ? data.pv : [],
      ov: data.ov || {},
      ch: Array.isArray(data.ch) ? data.ch : [],
      reportRef: data.reportRef || null,
      lm: data.lm || {},
      un: Array.isArray(data.un) ? data.un : [],
      reg: Array.isArray(data.reg) ? data.reg : [],
      ci: data.ci || {},
      yn: data.yn || {},
      ynMode: Boolean(data.ynMode),
    };
  }

  async saveAttendance(
    sessionId,
    {
      presentPairs = [],
      pendingVerification = [],
      overrides = {},
      correctionHistory = [],
      lateMarkers = {},
      unmatched = [],
      registrants = null,
      checkIns = null,
      yesNoMap = null,
      yesNoMode = false,
      reportRef = null,
    }
  ) {
    const id = Number(sessionId);
    const existing = await this.getAttendance(id);

    const compactPairs = presentPairs
      .filter(([k, m]) => Number(k) > 0 && Number(m) > 0)
      .map(([k, m]) => [Number(k), Math.round(Number(m))]);

    const payload = { p: compactPairs };
    if (pendingVerification && pendingVerification.length > 0) {
      payload.pv = [...new Set(pendingVerification.map(Number))];
    } else if (existing.pv && existing.pv.length > 0) {
      payload.pv = existing.pv;
    }

    if (overrides && Object.keys(overrides).length > 0) payload.ov = overrides;
    else if (existing.ov && Object.keys(existing.ov).length > 0) payload.ov = existing.ov;

    if (correctionHistory && correctionHistory.length > 0) payload.ch = correctionHistory;
    else if (existing.ch && existing.ch.length > 0) payload.ch = existing.ch;

    if (reportRef) payload.reportRef = reportRef;
    else if (existing.reportRef) payload.reportRef = existing.reportRef;

    if (lateMarkers && Object.keys(lateMarkers).length > 0) payload.lm = lateMarkers;
    if (unmatched && unmatched.length > 0) payload.un = unmatched;

    const finalReg = registrants !== null ? registrants : existing.reg;
    if (finalReg && finalReg.length > 0) payload.reg = [...new Set(finalReg.map(Number))];

    const finalCi = checkIns !== null ? checkIns : existing.ci;
    if (finalCi && Object.keys(finalCi).length > 0) payload.ci = finalCi;

    const finalYn = yesNoMap !== null ? yesNoMap : {};
    if (finalYn && Object.keys(finalYn).length > 0) payload.yn = finalYn;
    if (yesNoMode) payload.ynMode = true;

    await this.store.write(`attendance/${id}.json`, payload);
    return payload;
  }

  async recordAttendanceCorrection(sessionId, studentKey, { status, minutes = null, reason, correctedBy = 'Manager' }) {
    const id = Number(sessionId);
    const keyNum = Number(studentKey);
    const keyStr = String(keyNum);
    const student = await this.getStudentByKey(keyNum);

    return this.store.update(`attendance/${id}.json`, { p: [] }, (doc) => {
      if (!doc.ov) doc.ov = {};
      if (!doc.ch) doc.ch = [];
      if (!doc.p) doc.p = [];

      const existingPair = doc.p.find(([k]) => k === keyNum);
      const prevMinutes = existingPair ? existingPair[1] : 0;
      const prevOverride = doc.ov[keyStr];
      const prevStatus = prevOverride
        ? (prevOverride.st === 'P' ? 'PRESENT' : prevOverride.st === 'PV' ? 'PENDING_VERIFICATION' : 'ABSENT')
        : (prevMinutes >= 30 ? 'PRESENT' : 'ABSENT');

      const normStatus =
        status === 'PRESENT' || status === 'P'
          ? 'P'
          : status === 'PENDING_VERIFICATION' || status === 'PV'
            ? 'PV'
            : 'A';
      const newStatus = normStatus === 'P' ? 'PRESENT' : normStatus === 'PV' ? 'PENDING_VERIFICATION' : 'ABSENT';

      let newMinutes = prevMinutes;
      if (minutes !== null && minutes !== undefined && !Number.isNaN(Number(minutes))) {
        newMinutes = Math.max(0, Math.round(Number(minutes)));
      } else if (normStatus === 'P' && prevMinutes <= 30) {
        newMinutes = 35; // Default present minutes above 30
      } else if (normStatus === 'A') {
        newMinutes = 0;
      }

      doc.ov[keyStr] = {
        st: normStatus,
        m: newMinutes,
        r: reason.trim(),
        by: correctedBy,
        at: Date.now(),
      };

      if (existingPair) {
        existingPair[1] = newMinutes;
      } else if (newMinutes > 0) {
        doc.p.push([keyNum, newMinutes]);
      }

      // If pending verification list had this key, remove it if explicitly resolved
      if (doc.pv && Array.isArray(doc.pv)) {
        if (normStatus !== 'PV') {
          doc.pv = doc.pv.filter((k) => k !== keyNum);
        } else if (!doc.pv.includes(keyNum)) {
          doc.pv.push(keyNum);
        }
      }

      doc.ch.unshift({
        id: `ch_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        studentKey: keyNum,
        internId: student ? student.internId : `#${keyNum}`,
        studentName: student ? student.name : 'Intern',
        prevStatus,
        newStatus,
        prevMinutes,
        newMinutes,
        reason: reason.trim(),
        correctedBy,
        correctedAt: Date.now(),
      });

      return doc;
    });
  }

  async updateAttendanceOverride(sessionId, studentKey, { status, minutes = null, reason, correctedBy = 'Manager' }) {
    return this.recordAttendanceCorrection(sessionId, studentKey, { status, minutes, reason, correctedBy });
  }

  async saveSessionRegistrants(sessionId, studentKeys) {
    const id = Number(sessionId);
    const unique = [...new Set(studentKeys.map(Number).filter((k) => k > 0))];
    return this.store.update(`attendance/${id}.json`, { p: [] }, (doc) => {
      doc.reg = unique;
      return doc;
    });
  }

  // ---- ALIASES ----
  async getAliases() {
    return this.store.read('aliases.json', DEFAULT_ALIASES, { readOnly: true });
  }

  async saveAliasMappings({ studentMappings = [], ignoredEntries = [] }) {
    return this.store.update('aliases.json', DEFAULT_ALIASES, (doc) => {
      if (!doc.byEmail) doc.byEmail = {};
      if (!doc.byName) doc.byName = {};
      if (!doc.ignored) doc.ignored = { byEmail: {}, byName: {} };

      for (const m of studentMappings) {
        const key = Number(m.studentKey);
        if (m.email) {
          doc.byEmail[normalizeEmail(m.email)] = { k: key, raw: m.email, at: Date.now() };
        }
        if (m.normName) {
          doc.byName[m.normName] = { k: key, raw: m.rawName || m.normName, at: Date.now() };
        }
      }

      for (const ig of ignoredEntries) {
        if (ig.email) {
          doc.ignored.byEmail[normalizeEmail(ig.email)] = { raw: ig.email, at: Date.now() };
        }
        if (ig.normName) {
          doc.ignored.byName[ig.normName] = { raw: ig.rawName || ig.normName, at: Date.now() };
        }
      }
      return doc;
    });
  }

  async removeAlias(type, key) {
    return this.store.update('aliases.json', DEFAULT_ALIASES, (doc) => {
      if (type === 'email') delete doc.byEmail?.[key];
      if (type === 'name') delete doc.byName?.[key];
      if (type === 'ignoredEmail') delete doc.ignored?.byEmail?.[key];
      if (type === 'ignoredName') delete doc.ignored?.byName?.[key];
      return doc;
    });
  }

  // ---- TASKS & FILE SUBMISSIONS ----
  async getAllTasks() {
    const doc = await this.store.read('tasks.json', DEFAULT_TASKS, { readOnly: true });
    return doc.items.map(hydrateTask);
  }

  async getTaskById(taskId) {
    const id = Number(taskId);
    const doc = await this.store.read('tasks.json', DEFAULT_TASKS, { readOnly: true });
    const raw = doc.items.find((t) => t.id === id);
    return raw ? hydrateTask(raw) : null;
  }

  async createTask({
    title,
    description,
    deadline,
    targetTrack = 'Python Full Stack',
    assignedStudentKey = null,
    createdAt = null,
    allowedType = 'either',
    maxFileSizeMB = null,
  }) {
    const trCode = trackToCode(targetTrack, { allowBoth: true });
    if (!trCode) throw Object.assign(new Error('Invalid targetTrack'), { status: 400 });

    let created;
    await this.store.update('tasks.json', DEFAULT_TASKS, (doc) => {
      const id = doc.nextId++;
      const now = Date.now();
      const createdTime = createdAt ? new Date(createdAt).getTime() : now;
      const rec = {
        id,
        t: title.trim(),
        d: description.trim(),
        dl: new Date(deadline).toISOString(),
        tr: trCode,
        ...(assignedStudentKey ? { sk: Number(assignedStudentKey) } : {}),
        at: ALLOWED_TYPE_TO_CODE[allowedType] || 'E',
        ...(maxFileSizeMB ? { ms: Number(maxFileSizeMB) } : {}),
        ca: Number.isNaN(createdTime) ? now : createdTime,
        ua: now,
      };
      doc.items.push(rec);
      created = hydrateTask(rec);
      return doc;
    });
    return created;
  }

  async updateTask(taskId, patch) {
    const id = Number(taskId);
    let updated;
    await this.store.update('tasks.json', DEFAULT_TASKS, (doc) => {
      const rec = doc.items.find((t) => t.id === id);
      if (!rec) throw Object.assign(new Error('Task not found'), { status: 404 });
      if (patch.title !== undefined) rec.t = patch.title.trim();
      if (patch.description !== undefined) rec.d = patch.description.trim();
      if (patch.deadline !== undefined) rec.dl = new Date(patch.deadline).toISOString();
      if (patch.targetTrack !== undefined) {
        const trCode = trackToCode(patch.targetTrack, { allowBoth: true });
        if (!trCode) throw Object.assign(new Error('Invalid targetTrack'), { status: 400 });
        rec.tr = trCode;
      }
      if (patch.allowedType !== undefined) {
        rec.at = ALLOWED_TYPE_TO_CODE[patch.allowedType] || 'E';
      }
      if (patch.maxFileSizeMB !== undefined) {
        if (patch.maxFileSizeMB) rec.ms = Number(patch.maxFileSizeMB);
        else delete rec.ms;
      }
      rec.ua = Date.now();
      updated = hydrateTask(rec);
      return doc;
    });
    return updated;
  }

  /**
   * Delete tasks completely:
   * 1) remove entry from tasks.json
   * 2) remove /data/submissions/<taskId>.json
   * 3) remove /data/uploads/<taskId>/ recursively (with retries)
   * Returns { deletedTasks, submissionsRemoved, freedBytes }
   */
  async deleteTasksCompletely(taskIds) {
    const idSet = new Set(taskIds.map(Number));
    const removedTasks = [];
    let submissionsRemoved = 0;
    let freedBytes = 0;

    for (const tid of idSet) {
      const task = await this.getTaskById(tid);
      if (!task) continue;
      removedTasks.push(task);

      const subs = await this.getSubmissions(tid);
      submissionsRemoved += subs.length;

      const uploadDir = this.uploadsTaskDir(tid);
      const stats = await calcDirBytes(uploadDir);
      freedBytes += stats.bytes;

      const subStat = await fs
        .stat(this.store.resolvePath(`submissions/${tid}.json`))
        .catch(() => null);
      if (subStat) freedBytes += subStat.size;

      // Remove uploads directory with retries
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          await fs.rm(uploadDir, { recursive: true, force: true });
          break;
        } catch (err) {
          if (attempt === 3) {
            throw Object.assign(
              new Error(`Failed to remove uploads for task ${tid}: ${err.message}`),
              { status: 500 }
            );
          }
          await new Promise((r) => setTimeout(r, 30 * (attempt + 1)));
        }
      }

      await this.store.remove(`submissions/${tid}.json`);
      await this.store.remove(`seen/${tid}.json`);
    }

    if (removedTasks.length > 0) {
      const removedIds = new Set(removedTasks.map((t) => t.id));
      await this.store.update('tasks.json', DEFAULT_TASKS, (doc) => {
        doc.items = doc.items.filter((t) => !removedIds.has(t.id));
        return doc;
      });
    }

    return {
      deletedTasks: removedTasks,
      submissionsRemoved,
      freedBytes,
      freedMB: Number((freedBytes / (1024 * 1024)).toFixed(2)),
    };
  }

  async getTaskSeenKeys(taskId) {
    const id = Number(taskId);
    const arr = await this.store.read(`seen/${id}.json`, [], { readOnly: true });
    return Array.isArray(arr) ? arr : [];
  }

  async markTaskSeen(taskId, studentKey) {
    const id = Number(taskId);
    const sKey = Number(studentKey);
    const current = await this.getTaskSeenKeys(id);
    if (current.includes(sKey)) {
      return { seenCount: current.length, newlySeen: false };
    }
    let seenCount = current.length;
    await this.store.update(`seen/${id}.json`, [], (arr) => {
      const list = Array.isArray(arr) ? arr : [];
      if (!list.includes(sKey)) list.push(sKey);
      seenCount = list.length;
      return list;
    });
    return { seenCount, newlySeen: true };
  }

  async getSubmissions(taskId) {
    const id = Number(taskId);
    const arr = await this.store.read(`submissions/${id}.json`, [], { readOnly: true });
    return Array.isArray(arr) ? arr : [];
  }

  async getStudentSubmission(taskId, studentKey) {
    const subs = await this.getSubmissions(taskId);
    const raw = subs.find((s) => s.s === Number(studentKey));
    return raw ? hydrateSubmission(raw) : null;
  }

  /**
   * Compact submission record: { s, t, f, z, st, m, fb }
   */
  async upsertFileSubmission(taskId, studentKey, { fileName, sizeKB, deadlineIso }) {
    const id = Number(taskId);
    const sKey = Number(studentKey);
    const now = Date.now();
    const deadlineMs = new Date(deadlineIso).getTime();

    let result;
    await this.store.update(`submissions/${id}.json`, [], (arr) => {
      const idx = arr.findIndex((item) => item.s === sKey);
      if (idx !== -1 && now > deadlineMs) {
        throw Object.assign(
          new Error('Deadline has passed; re-upload is closed.'),
          { status: 400 }
        );
      }

      const rec = {
        s: sKey,
        t: now,
        f: fileName,
        z: Math.max(1, Math.round(sizeKB)),
        st: 'S',
        m: null,
      };

      if (idx !== -1) {
        arr[idx] = rec;
      } else {
        arr.push(rec);
      }
      result = hydrateSubmission(rec);
      return arr;
    });
    return result;
  }

  async reviewSubmission(taskId, studentKey, { status = 'reviewed', reviewerId = 'Manager', marks = null, feedback = '' } = {}) {
    const id = Number(taskId);
    const sKey = Number(studentKey);
    const stCode = status === 'rework' || status === 'R' ? 'R' : 'A';

    let result;
    await this.store.update(`submissions/${id}.json`, [], (arr) => {
      const idx = arr.findIndex((item) => item.s === sKey);
      if (idx === -1) {
        throw Object.assign(new Error('Submission not found for this student'), { status: 404 });
      }
      arr[idx].st = stCode;
      arr[idx].rb = reviewerId || 'Manager';
      arr[idx].rt = Date.now();
      if (marks !== undefined && marks !== '' && marks !== null) {
        arr[idx].m = Number(marks);
      }
      if (feedback && feedback.trim()) {
        arr[idx].fb = feedback.trim().slice(0, 300);
      } else {
        delete arr[idx].fb;
      }
      result = hydrateSubmission(arr[idx]);
      return arr;
    });
    return result;
  }

  async bulkReviewAll({ category = 'All', taskId = null, reviewerId = 'Manager' } = {}) {
    const allTasks = await this.getAllTasks();
    const targetCode =
      category === 'Python' || category === 'Python Full Stack'
        ? 'PY'
        : category === 'MERN' || category === 'MERN Stack'
          ? 'MERN'
          : null;

    const matchingTasks = allTasks.filter((t) => {
      if (taskId && t.id !== Number(taskId)) return false;
      if (targetCode && t.targetTrackCode !== targetCode && t.targetTrackCode !== 'BOTH') return false;
      return true;
    });

    let reviewedCount = 0;
    const now = Date.now();
    const affectedTasks = [];

    for (const task of matchingTasks) {
      let taskUpdated = false;
      await this.store.update(`submissions/${task.id}.json`, [], (arr) => {
        for (const item of arr) {
          if (item.st === 'S') {
            item.st = 'A';
            item.rb = reviewerId || 'Manager';
            item.rt = now;
            reviewedCount += 1;
            taskUpdated = true;
          }
        }
        return arr;
      });
      if (taskUpdated) affectedTasks.push(task);
    }

    return {
      reviewedCount,
      tasksCount: matchingTasks.length,
      affectedTasks,
    };
  }

  async bulkApproveSubmissions(taskId, { studentKeys = null, reviewerId = 'Manager', marks = null, feedback = '' } = {}) {
    const id = Number(taskId);
    const targetSet =
      Array.isArray(studentKeys) && studentKeys.length > 0
        ? new Set(studentKeys.map(Number))
        : null;

    let approvedCount = 0;
    const now = Date.now();
    await this.store.update(`submissions/${id}.json`, [], (arr) => {
      for (const item of arr) {
        const shouldApprove = targetSet ? targetSet.has(item.s) : item.st === 'S';
        if (!shouldApprove) continue;
        if (item.st !== 'A') {
          item.st = 'A';
          item.rb = reviewerId || 'Manager';
          item.rt = now;
          if (marks !== null && marks !== undefined && item.m === null) {
            item.m = Number(marks);
          }
          if (feedback && feedback.trim() && !item.fb) {
            item.fb = feedback.trim().slice(0, 300);
          }
          approvedCount += 1;
        }
      }
      return arr;
    });
    return approvedCount;
  }
}

export const dataService = new DataService();
