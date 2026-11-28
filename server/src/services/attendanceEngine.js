import crypto from 'node:crypto';
import Fuse from 'fuse.js';
import { DateTime } from 'luxon';
import { getWebinarAdapter } from '../adapters/webinargg.js';
import {
  extractInternIdFromText,
  normalizeEmail,
  normalizeNameKey,
  phoneLast10,
  stripBom,
} from '../utils/normalize.js';

const HEADER_KEYWORDS = {
  firstName: ['first name', 'firstname', 'fname', 'given name', 'prenom', 'nombre', 'first'],
  lastName: ['last name', 'lastname', 'lname', 'surname', 'family name', 'last'],
  fullName: [
    'full name',
    'fullname',
    'attendee name',
    'participant name',
    'display name',
    'student name',
    'user name',
    'username',
    'attendee',
    'participant',
    'name',
    'nombre completo',
    'nom complet',
    'naam',
  ],
  email: ['email address', 'user email', 'attendee email', 'email id', 'e mail', 'email', 'mail', 'correo'],
  phone: ['phone number', 'mobile number', 'whatsapp', 'phone', 'mobile', 'contact', 'telephone', 'tel', 'cell'],
  duration: [
    'time in session',
    'time attended',
    'session duration',
    'attendance time',
    'total duration',
    'total time',
    'watch time',
    'time spent',
    'duration',
    'minutes',
    'mins',
  ],
  joinTime: ['join time', 'joined at', 'joined', 'join', 'entry time', 'entered', 'start time', 'check in', 'arrived'],
  leaveTime: ['leave time', 'left at', 'leave', 'left', 'exit time', 'exit', 'end time', 'departed', 'check out'],
  attended: ['attended', 'present', 'attendance status', 'attendance', 'did attend'],
};

function cleanHeaderForMatch(h) {
  return stripBom(String(h || ''))
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[()[\]{}_\-./:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshteinSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      if (a[i - 1] === b[j - 1]) {
        dp[j] = prev;
      } else {
        dp[j] = 1 + Math.min(prev, dp[j], dp[j - 1]);
      }
      prev = temp;
    }
  }
  return 1 - dp[n] / Math.max(m, n);
}

export function isHostOrModeratorAttendee(row, rawName, rawEmail) {
  if (row && typeof row === 'object') {
    for (const [k, v] of Object.entries(row)) {
      const cleanKey = k.toLowerCase().replace(/[^a-z]/g, '');
      if (
        cleanKey.includes('role') ||
        cleanKey === 'type' ||
        cleanKey.includes('attendertype') ||
        cleanKey.includes('participanttype')
      ) {
        const val = String(v || '').trim().toLowerCase();
        if (['host', 'co-host', 'cohost', 'moderator', 'presenter', 'organizer', 'panelist', 'admin'].includes(val)) {
          return true;
        }
      }
    }
  }
  const cleanName = String(rawName || '').trim().toLowerCase();
  if (
    cleanName === 'host' ||
    cleanName === 'moderator' ||
    cleanName.startsWith('host ') ||
    cleanName.startsWith('host -') ||
    cleanName.startsWith('host-') ||
    cleanName.startsWith('moderator ') ||
    cleanName.startsWith('moderator -') ||
    cleanName.endsWith('(host)') ||
    cleanName.endsWith('(moderator)')
  ) {
    return true;
  }
  const cleanEmail = String(rawEmail || '').trim().toLowerCase();
  if (
    cleanEmail.startsWith('host@') ||
    cleanEmail.startsWith('moderator@') ||
    cleanEmail === 'manager@psk.local'
  ) {
    return true;
  }
  return false;
}

export function detectColumns(headers, savedMapping = null) {
  const mapping = {
    fullName: '',
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    duration: '',
    joinTime: '',
    leaveTime: '',
    attended: '',
  };

  let savedMatchedCount = 0;
  const headerSet = new Set(headers);
  if (savedMapping && typeof savedMapping === 'object') {
    for (const field of Object.keys(mapping)) {
      const col = savedMapping[field];
      if (col && headerSet.has(col)) {
        mapping[field] = col;
        savedMatchedCount += 1;
      }
    }
  }

  const usedHeaders = new Set(Object.values(mapping).filter(Boolean));
  const cleanedHeaders = headers.map((raw) => ({
    raw,
    clean: cleanHeaderForMatch(raw),
  }));

  const fieldOrder = [
    'firstName',
    'lastName',
    'email',
    'phone',
    'duration',
    'joinTime',
    'leaveTime',
    'attended',
    'fullName',
  ];

  for (const field of fieldOrder) {
    if (mapping[field]) continue;
    const keywords = HEADER_KEYWORDS[field];
    let bestHeader = '';
    let bestScore = 0;

    for (const { raw, clean } of cleanedHeaders) {
      if (usedHeaders.has(raw)) continue;
      if (field === 'fullName' && /\b(first|last|sur|family|given)\b/.test(clean)) continue;
      if (field === 'duration' && /\b(join|joined|leave|left|exit)\b/.test(clean)) continue;

      for (const kw of keywords) {
        if (clean === kw) {
          bestHeader = raw;
          bestScore = 100;
          break;
        }
        if (clean.includes(kw)) {
          const score = 50 + kw.length;
          if (score > bestScore) {
            bestScore = score;
            bestHeader = raw;
          }
        }
      }
      if (bestScore === 100) break;
    }

    if (bestHeader) {
      mapping[field] = bestHeader;
      usedHeaders.add(bestHeader);
    }
  }

  const hasJoinLeave = Boolean(mapping.joinTime && mapping.leaveTime);
  const hasDuration = Boolean(mapping.duration);
  const hasAttended = Boolean(mapping.attended);

  let reportTypeGuess = 'duration';
  if (hasJoinLeave) reportTypeGuess = 'join_leave';
  else if (hasDuration) reportTypeGuess = 'duration';
  else if (hasAttended) reportTypeGuess = 'yes_no';

  return {
    mapping,
    savedMappingApplied: savedMatchedCount > 0,
    reportTypeGuess,
  };
}

export function parseYesNoValue(raw) {
  if (raw === null || raw === undefined) return null;
  const s = stripBom(String(raw)).trim().toLowerCase();
  if (['yes', 'y', 'true', '1', 'present', 'attended', 'p'].includes(s)) return true;
  if (['no', 'n', 'false', '0', 'absent', 'missed', 'a'].includes(s)) return false;
  return null;
}

export function parseDurationToMinutes(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) return null;
    return raw;
  }

  const str = stripBom(String(raw)).trim();
  if (!str || /^[-–—n/a]+$/i.test(str)) return null;

  if (/^\d+$/.test(str) || /^\d+\.\d+$/.test(str)) {
    return parseFloat(str);
  }

  const colonParts = str.split(':');
  if ((colonParts.length === 2 || colonParts.length === 3) && colonParts.every((p) => /^\d{1,3}$/.test(p))) {
    if (colonParts.length === 3) {
      const h = Number(colonParts[0]);
      const m = Number(colonParts[1]);
      const s = Number(colonParts[2]);
      return h * 60 + m + s / 60;
    }
    const a = Number(colonParts[0]);
    const b = Number(colonParts[1]);
    return a + b / 60;
  }

  let totalMinutes = 0;
  let matchedAny = false;

  const hrMatch = str.match(/\b(\d+)\s*(?:hours|hour|hrs|hr|h)\b/i) || str.match(/\b(\d+\.\d+)\s*(?:hours|hour|hrs|hr|h)\b/i);
  if (hrMatch) {
    totalMinutes += parseFloat(hrMatch[1]) * 60;
    matchedAny = true;
  }

  const minMatch = str.match(/\b(\d+)\s*(?:minutes|minute|mins|min|m)\b/i) || str.match(/\b(\d+\.\d+)\s*(?:minutes|minute|mins|min|m)\b/i);
  if (minMatch) {
    totalMinutes += parseFloat(minMatch[1]);
    matchedAny = true;
  }

  const secMatch = str.match(/\b(\d+)\s*(?:seconds|second|secs|sec|s)\b/i) || str.match(/\b(\d+\.\d+)\s*(?:seconds|second|secs|sec|s)\b/i);
  if (secMatch) {
    totalMinutes += parseFloat(secMatch[1]) / 60;
    matchedAny = true;
  }

  return matchedAny ? totalMinutes : null;
}

export function parseTimestampMs(raw, timezone = 'Asia/Calcutta', sessionDate = '') {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 25000) {
    const utcMs = Math.round((raw - 25569) * 86400 * 1000);
    const dt = DateTime.fromMillis(utcMs, { zone: 'utc' });
    return DateTime.fromObject(
      {
        year: dt.year,
        month: dt.month,
        day: dt.day,
        hour: dt.hour,
        minute: dt.minute,
        second: dt.second,
      },
      { zone: timezone }
    ).toMillis();
  }

  const str = stripBom(String(raw)).trim();
  if (!str) return null;

  const isTimeOnly =
    /^\d{1,2}:\d{2}$/.test(str) ||
    /^\d{1,2}:\d{2}:\d{2}$/.test(str) ||
    /^\d{1,2}:\d{2}\s+[ap]m$/i.test(str) ||
    /^\d{1,2}:\d{2}:\d{2}\s+[ap]m$/i.test(str);
  if (sessionDate && isTimeOnly) {
    const combined = `${sessionDate} ${str}`;
    for (const fmt of ['yyyy-MM-dd HH:mm:ss', 'yyyy-MM-dd HH:mm', 'yyyy-MM-dd h:mm:ss a', 'yyyy-MM-dd h:mm a']) {
      const dt = DateTime.fromFormat(combined, fmt, { zone: timezone });
      if (dt.isValid) return dt.toMillis();
    }
  }

  if (/^\d{4}-\d{2}-\d{2}T/.test(str)) {
    const dt = DateTime.fromISO(str, { zone: timezone });
    if (dt.isValid) return dt.toMillis();
  }

  const dmyFirst = [
    'yyyy-MM-dd HH:mm:ss',
    'yyyy-MM-dd HH:mm',
    'yyyy-MM-dd h:mm:ss a',
    'yyyy-MM-dd h:mm a',
    'dd/MM/yyyy HH:mm:ss',
    'dd/MM/yyyy HH:mm',
    'dd/MM/yyyy h:mm:ss a',
    'dd/MM/yyyy h:mm a',
    'd/M/yyyy HH:mm:ss',
    'd/M/yyyy h:mm:ss a',
    'd/M/yyyy h:mm a',
    'dd-MM-yyyy HH:mm:ss',
    'dd-MM-yyyy HH:mm',
    'dd-MM-yyyy h:mm:ss a',
    'dd-MM-yyyy h:mm a',
    'MM/dd/yyyy HH:mm:ss',
    'MM/dd/yyyy HH:mm',
    'MM/dd/yyyy h:mm:ss a',
    'MM/dd/yyyy h:mm a',
    'M/d/yyyy h:mm:ss a',
    'M/d/yyyy h:mm a',
    'MMM d, yyyy h:mm:ss a',
    'MMM d, yyyy h:mm a',
    'dd MMM yyyy HH:mm:ss',
    'dd MMM yyyy h:mm a',
  ];

  const slashMatch = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/);
  let formats = dmyFirst;
  if (slashMatch) {
    const p1 = Number(slashMatch[1]);
    const p2 = Number(slashMatch[2]);
    if (p1 <= 12 && p2 > 12) {
      formats = dmyFirst.filter((f) => !f.startsWith('dd') && !f.startsWith('d/')).concat(dmyFirst);
    } else if (sessionDate) {
      const [, sMonth, sDay] = sessionDate.split('-').map(Number);
      if (p1 === sMonth && p2 === sDay && p1 !== p2) {
        formats = dmyFirst.filter((f) => f.startsWith('M')).concat(dmyFirst);
      }
    }
  }

  for (const fmt of formats) {
    const dt = DateTime.fromFormat(str, fmt, { zone: timezone });
    if (dt.isValid) return dt.toMillis();
  }

  const nativeMs = Date.parse(str);
  return Number.isNaN(nativeMs) ? null : nativeMs;
}

export function mergeIntervals(intervals) {
  const valid = intervals
    .filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e > s)
    .sort((a, b) => a[0] - b[0]);

  if (valid.length === 0) {
    return { totalMinutes: 0, earliestJoin: null, latestLeave: null };
  }

  const merged = [[valid[0][0], valid[0][1]]];
  for (let i = 1; i < valid.length; i++) {
    const [s, e] = valid[i];
    const last = merged[merged.length - 1];
    if (s <= last[1]) {
      last[1] = Math.max(last[1], e);
    } else {
      merged.push([s, e]);
    }
  }

  let totalMs = 0;
  for (const [s, e] of merged) {
    totalMs += e - s;
  }

  return {
    totalMinutes: totalMs / 60000,
    earliestJoin: merged[0][0],
    latestLeave: merged[merged.length - 1][1],
  };
}

export class AttendanceEngine {
  constructor(dataService) {
    this.dataService = dataService;
    this.parsedFiles = new Map();
    this.previews = new Map();
  }

  _pruneCaches() {
    const cutoff = Date.now() - 45 * 60 * 1000;
    for (const [id, v] of this.parsedFiles.entries()) {
      if (v.createdAt < cutoff) this.parsedFiles.delete(id);
    }
    for (const [id, v] of this.previews.entries()) {
      if (v.createdAt < cutoff) this.previews.delete(id);
    }
  }

  async _createMatcher() {
    const idx = await this.dataService.getStudentIndex();
    const aliases = await this.dataService.getAliases();
    const fuse = new Fuse(idx.list, {
      keys: ['name'],
      includeScore: true,
      threshold: 0.4,
      ignoreLocation: true,
    });

    const match = (rawName, rawEmail, rawPhone) => {
      const normEmail = normalizeEmail(rawEmail);
      const l10 = phoneLast10(rawPhone);
      const extractedId = extractInternIdFromText(rawName) || extractInternIdFromText(rawEmail);
      const normName = normalizeNameKey(rawName);

      if (normEmail && idx.byEmail.has(normEmail)) {
        return { kind: 'matched', student: idx.byEmail.get(normEmail), method: 'email', confidence: 1 };
      }
      if (l10 && idx.byPhoneLast10.has(l10)) {
        return { kind: 'matched', student: idx.byPhoneLast10.get(l10), method: 'phone', confidence: 1 };
      }
      if (extractedId && idx.byInternId.has(extractedId)) {
        return { kind: 'matched', student: idx.byInternId.get(extractedId), method: 'internId', confidence: 1 };
      }
      if (normEmail && aliases.byEmail?.[normEmail]) {
        const st = idx.byKey.get(aliases.byEmail[normEmail].k);
        if (st) return { kind: 'matched', student: st, method: 'alias_email', confidence: 1 };
      }
      if (normName && aliases.byName?.[normName]) {
        const st = idx.byKey.get(aliases.byName[normName].k);
        if (st) return { kind: 'matched', student: st, method: 'alias_name', confidence: 1 };
      }
      if (
        (normEmail && aliases.ignored?.byEmail?.[normEmail]) ||
        (normName && aliases.ignored?.byName?.[normName])
      ) {
        return { kind: 'ignored' };
      }

      // Requirement: Match uploaded attendance records using registered email as PRIMARY identifier.
      // Do not depend on display names alone. If email not matched, keep under Unmatched Records for review.
      if (normName) {
        const results = fuse.search(normName, { limit: 1 });
        if (results.length > 0) {
          const best = results[0];
          const fuseConfidence = Math.max(0, Math.min(1, 1 - (best.score ?? 1)));
          const levConfidence = levenshteinSimilarity(normName, normalizeNameKey(best.item.name));
          const confidence = Math.min(fuseConfidence, levConfidence);
          if (Math.max(fuseConfidence, levConfidence) >= 0.55) {
            return {
              kind: 'unmatched',
              suggestedStudent: {
                key: best.item.key,
                internId: best.item.internId,
                name: best.item.name,
                track: best.item.track,
              },
              suggestionConfidence: Number(confidence.toFixed(2)),
            };
          }
        }
      }

      return { kind: 'unmatched', suggestedStudent: null, suggestionConfidence: 0 };
    };

    return { idx, match };
  }

  async parseUploadedReport({ buffer, filename, adapterType = 'file', externalId = '', adapter = null }) {
    this._pruneCaches();
    const activeAdapter = adapter || getWebinarAdapter(adapterType);
    const parsed =
      adapterType === 'api'
        ? await activeAdapter.fetchSessionReport(externalId)
        : await activeAdapter.parseReport({ buffer, filename });

    const settings = await this.dataService.getSettings();
    const detection = detectColumns(parsed.headers, settings.webinarColumnMapping);

    const parseId = crypto.randomUUID();
    this.parsedFiles.set(parseId, {
      createdAt: Date.now(),
      ...parsed,
    });

    return {
      parseId,
      source: parsed.source,
      filename: parsed.filename,
      totalRows: parsed.rows.length,
      headers: parsed.headers,
      sampleRows: parsed.rows.slice(0, 5),
      detectedMapping: detection.mapping,
      savedMappingApplied: detection.savedMappingApplied,
      reportTypeGuess: detection.reportTypeGuess,
    };
  }

  /**
   * Optional second import: REGISTRANTS list to pre-link & mark registered-but-absent students.
   */
  async importRegistrants({ buffer, filename, sessionId }) {
    const session = await this.dataService.getSessionById(sessionId);
    if (!session) {
      throw Object.assign(new Error('Session not found'), { status: 404 });
    }

    const adapter = getWebinarAdapter('file');
    const parsed = await adapter.parseReport({ buffer, filename });
    const detection = detectColumns(parsed.headers);
    const map = detection.mapping;

    const { match } = await this._createMatcher();
    const matchedKeys = [];
    const unmatched = [];

    for (const row of parsed.rows) {
      const rawName = map.fullName
        ? String(row[map.fullName] || '').trim()
        : `${map.firstName ? String(row[map.firstName] || '').trim() : ''} ${map.lastName ? String(row[map.lastName] || '').trim() : ''}`.trim();
      const rawEmail = map.email ? String(row[map.email] || '').trim() : '';
      const rawPhone = map.phone ? String(row[map.phone] || '').trim() : '';
      if (!rawName && !rawEmail && !rawPhone) continue;

      const m = match(rawName, rawEmail, rawPhone);
      if (m.kind === 'matched') {
        if (session.trackCode === 'BOTH' || m.student.trackCode === session.trackCode) {
          matchedKeys.push(m.student.key);
        }
      } else if (m.kind === 'unmatched') {
        unmatched.push({
          rawName: rawName || rawEmail || rawPhone,
          email: normalizeEmail(rawEmail),
          phone: phoneLast10(rawPhone),
          suggestedStudent: m.suggestedStudent,
        });
      }
    }

    await this.dataService.saveSessionRegistrants(session.id, matchedKeys);

    // Count registered-but-absent using existing attendance
    const att = await this.dataService.getAttendance(session.id);
    const minMap = new Map(att.p);
    const uniqueMatched = [...new Set(matchedKeys)];
    let registeredAbsentCount = 0;
    for (const k of uniqueMatched) {
      const mins = minMap.get(k) || 0;
      const ov = att.ov?.[String(k)];
      const present = ov ? ov.st === 'P' : mins >= session.minMinutes;
      if (!present) registeredAbsentCount += 1;
    }

    return {
      sessionId: session.id,
      totalRows: parsed.rows.length,
      matchedCount: uniqueMatched.length,
      unmatchedCount: unmatched.length,
      registeredAbsentCount,
      unmatched,
    };
  }

  async buildDryRunPreview({
    parseId,
    sessionId,
    mapping,
    mode = 'auto', // 'auto' | 'duration' | 'join_leave' | 'yes_no'
    saveMapping = false,
  }) {
    this._pruneCaches();
    const parsed = this.parsedFiles.get(parseId);
    if (!parsed) {
      throw Object.assign(new Error('Uploaded report expired or not found. Please upload again.'), {
        status: 404,
      });
    }

    const session = await this.dataService.getSessionById(sessionId);
    if (!session) {
      throw Object.assign(new Error('Selected session not found'), { status: 404 });
    }

    if (saveMapping) {
      await this.dataService.updateSettings((s) => {
        s.webinarColumnMapping = { ...mapping };
        return s;
      });
    }

    const settings = await this.dataService.getSettings();
    const timezone = settings.attendance?.timezone || 'Asia/Calcutta';

    const hasDurationCol = Boolean(mapping.duration);
    const hasJoinLeaveCols = Boolean(mapping.joinTime && mapping.leaveTime);
    const hasAttendedCol = Boolean(mapping.attended);

    const isYesNoMode =
      mode === 'yes_no' || (mode === 'auto' && !hasDurationCol && !hasJoinLeaveCols && hasAttendedCol);

    if (!hasDurationCol && !hasJoinLeaveCols && !hasAttendedCol) {
      throw Object.assign(
        new Error('Please map Duration, Join/Leave Time columns, or an Attended (Yes/No) column.'),
        { status: 400 }
      );
    }

    const useJoinLeave =
      !isYesNoMode &&
      (mode === 'join_leave' || (mode === 'auto' && hasJoinLeaveCols));

    if (mode === 'duration' && !hasDurationCol) {
      throw Object.assign(new Error('Duration column must be mapped for Duration mode.'), { status: 400 });
    }
    if (mode === 'join_leave' && !hasJoinLeaveCols) {
      throw Object.assign(new Error('Both Join Time and Leave Time columns must be mapped.'), { status: 400 });
    }
    if (mode === 'yes_no' && !hasAttendedCol) {
      throw Object.assign(new Error('Attended (Yes/No) column must be mapped for Yes/No fallback mode.'), {
        status: 400,
      });
    }

    const { idx, match: matchRowToStudent } = await this._createMatcher();

    const studentBuckets = new Map();
    const unmatchedBuckets = new Map();
    const ignoredBuckets = new Map();

    const getNameFromRow = (row) => {
      if (mapping.fullName && row[mapping.fullName]) {
        return String(row[mapping.fullName]).trim();
      }
      const fn = mapping.firstName ? String(row[mapping.firstName] || '').trim() : '';
      const ln = mapping.lastName ? String(row[mapping.lastName] || '').trim() : '';
      return `${fn} ${ln}`.trim();
    };

    let validTimingRows = 0;

    for (let rIdx = 0; rIdx < parsed.rows.length; rIdx++) {
      const row = parsed.rows[rIdx];
      const rawName = getNameFromRow(row);
      const rawEmail = mapping.email ? String(row[mapping.email] || '').trim() : '';
      const rawPhone = mapping.phone ? String(row[mapping.phone] || '').trim() : '';

      if (!rawName && !rawEmail && !rawPhone) continue;

      // Skip host, co-host, moderator, presenter, organizer, or admin rows
      if (isHostOrModeratorAttendee(row, rawName, rawEmail)) {
        continue;
      }

      let interval = null;
      let durMinutes = null;
      let yesNoAttended = null;
      let hasInvalidDuration = false;

      if (isYesNoMode) {
        yesNoAttended = parseYesNoValue(row[mapping.attended]);
        if (yesNoAttended === null) continue;
        validTimingRows += 1;
        durMinutes = yesNoAttended ? 35 : 0;
      } else {
        if (hasJoinLeaveCols && (useJoinLeave || mode === 'auto')) {
          const jMs = parseTimestampMs(row[mapping.joinTime], timezone, session.date);
          const lMs = parseTimestampMs(row[mapping.leaveTime], timezone, session.date);
          if (jMs !== null && lMs !== null && lMs > jMs) {
            interval = [jMs, lMs];
          }
        }
        if (hasDurationCol) {
          const rawDur = row[mapping.duration];
          durMinutes = parseDurationToMinutes(rawDur);
          if (
            durMinutes === null &&
            rawDur !== null &&
            rawDur !== undefined &&
            String(rawDur).trim() !== '' &&
            !/^[-–—n/a0]+$/i.test(String(rawDur).trim())
          ) {
            hasInvalidDuration = true;
          }
        }
        if (!interval && (durMinutes === null || durMinutes <= 0) && !hasInvalidDuration) {
          if (mode === 'join_leave' && !interval) continue;
          if (!hasJoinLeaveCols && durMinutes === null) continue;
        }
        if (interval || durMinutes !== null || hasInvalidDuration) validTimingRows += 1;
      }

      const m = matchRowToStudent(rawName, rawEmail, rawPhone);

      if (m.kind === 'ignored') {
        const igKey = normalizeEmail(rawEmail) || normalizeNameKey(rawName) || rawName;
        if (!ignoredBuckets.has(igKey)) {
          ignoredBuckets.set(igKey, {
            rawName,
            email: normalizeEmail(rawEmail),
            phone: phoneLast10(rawPhone),
            intervals: [],
            durationSum: 0,
            hasInvalidDuration: false,
            yesNoAttended: false,
          });
        }
        const b = ignoredBuckets.get(igKey);
        if (interval) b.intervals.push(interval);
        if (durMinutes !== null) b.durationSum += durMinutes;
        if (hasInvalidDuration) b.hasInvalidDuration = true;
        if (yesNoAttended) b.yesNoAttended = true;
        continue;
      }

      if (m.kind === 'matched') {
        const sKey = m.student.key;
        if (!studentBuckets.has(sKey)) {
          studentBuckets.set(sKey, {
            student: m.student,
            intervals: [],
            durationSum: 0,
            hasInvalidDuration: false,
            matchMethod: m.method,
            yesNoAttended: false,
          });
        }
        const b = studentBuckets.get(sKey);
        if (interval) b.intervals.push(interval);
        if (durMinutes !== null) b.durationSum += durMinutes;
        if (hasInvalidDuration) b.hasInvalidDuration = true;
        if (yesNoAttended) b.yesNoAttended = true;
        continue;
      }

      const normEmail = normalizeEmail(rawEmail);
      const l10 = phoneLast10(rawPhone);
      const normName = normalizeNameKey(rawName);
      const clusterKey = normEmail ? `e:${normEmail}` : l10 ? `p:${l10}` : `n:${normName || rawName}`;

      if (!unmatchedBuckets.has(clusterKey)) {
        unmatchedBuckets.set(clusterKey, {
          unmatchedKey: clusterKey,
          rawName: rawName || normEmail || l10 || 'Unknown Participant',
          email: normEmail,
          phone: l10,
          normName,
          intervals: [],
          durationSum: 0,
          hasInvalidDuration,
          yesNoAttended: false,
          suggestedStudent: m.suggestedStudent,
          suggestionConfidence: m.suggestionConfidence,
        });
      }
      const ub = unmatchedBuckets.get(clusterKey);
      if (interval) ub.intervals.push(interval);
      if (durMinutes !== null) ub.durationSum += durMinutes;
      if (hasInvalidDuration) ub.hasInvalidDuration = true;
      if (yesNoAttended) ub.yesNoAttended = true;
    }

    const allowEmptyApiReport = parsed.source === 'webinar.gg-api';
    if (validTimingRows === 0 && !allowEmptyApiReport) {
      throw Object.assign(
        new Error('Could not parse any valid durations, timestamps, or Yes/No attendance values from the mapped columns.'),
        { status: 400 }
      );
    }

    let sessionStartMs = null;
    let sessionEndMs = null;
    if (session.startTime) {
      const dt = DateTime.fromFormat(`${session.date} ${session.startTime}`, 'yyyy-MM-dd HH:mm', {
        zone: timezone,
      });
      if (dt.isValid) {
        sessionStartMs = dt.toMillis();
        sessionEndMs = sessionStartMs + session.durationMinutes * 60000;
      }
    }

    const computeBucketStats = (bucket) => {
      if (isYesNoMode) {
        return {
          minutes: bucket.yesNoAttended ? 35 : 0,
          hasInvalidDuration: false,
          earliestJoin: null,
          latestLeave: null,
          lateJoin: false,
          earlyLeave: false,
        };
      }

      let rawMin = 0;
      let earliestJoin = null;
      let latestLeave = null;
      if (useJoinLeave && bucket.intervals.length > 0) {
        const merged = mergeIntervals(bucket.intervals);
        rawMin = merged.totalMinutes;
        earliestJoin = merged.earliestJoin;
        latestLeave = merged.latestLeave;
      } else if (bucket.durationSum > 0) {
        rawMin = bucket.durationSum;
      } else if (bucket.intervals.length > 0) {
        const merged = mergeIntervals(bucket.intervals);
        rawMin = merged.totalMinutes;
        earliestJoin = merged.earliestJoin;
        latestLeave = merged.latestLeave;
      }

      const minutes = Math.min(session.durationMinutes, Math.max(0, Math.round(rawMin)));
      const lateJoin =
        sessionStartMs !== null && earliestJoin !== null && earliestJoin - sessionStartMs > 10 * 60000;
      const earlyLeave =
        sessionEndMs !== null && latestLeave !== null && sessionEndMs - latestLeave > 10 * 60000;

      return {
        minutes,
        hasInvalidDuration: Boolean(bucket.hasInvalidDuration && minutes === 0),
        earliestJoin,
        latestLeave,
        lateJoin,
        earlyLeave,
      };
    };

    const existingAtt = await this.dataService.getAttendance(session.id);
    const registeredSet = new Set(existingAtt.reg || []);

    const eligibleStudents = idx.list.filter(
      (s) => session.trackCode === 'BOTH' || s.trackCode === session.trackCode
    );

    const previewRows = [];
    let presentCount = 0;
    let absentCount = 0;
    let pendingVerificationCount = 0;
    let lateJoinCount = 0;
    let earlyLeaveCount = 0;

    const minRequired = Number(session.minMinutes || 30);

    for (const student of eligibleStudents) {
      const bucket = studentBuckets.get(student.key);
      if (!bucket) {
        absentCount += 1;
        previewRows.push({
          studentKey: student.key,
          internId: student.internId,
          name: student.name,
          email: student.email,
          track: student.track,
          minutes: 0,
          status: 'ABSENT',
          matchMethod: null,
          lateJoin: false,
          earlyLeave: false,
          registered: registeredSet.has(student.key),
        });
        continue;
      }

      const stats = computeBucketStats(bucket);
      let status;
      if (stats.hasInvalidDuration) {
        status = 'PENDING_VERIFICATION';
        pendingVerificationCount += 1;
      } else if (isYesNoMode ? bucket.yesNoAttended : stats.minutes >= minRequired) {
        status = 'PRESENT';
        presentCount += 1;
      } else {
        status = 'ABSENT';
        absentCount += 1;
      }
      if (stats.lateJoin) lateJoinCount += 1;
      if (stats.earlyLeave) earlyLeaveCount += 1;

      previewRows.push({
        studentKey: student.key,
        internId: student.internId,
        name: student.name,
        email: student.email,
        track: student.track,
        minutes: stats.minutes,
        status,
        matchMethod: bucket.matchMethod,
        lateJoin: stats.lateJoin,
        earlyLeave: stats.earlyLeave,
        registered: registeredSet.has(student.key),
      });
    }

    const unmatched = [];
    for (const ub of unmatchedBuckets.values()) {
      const stats = computeBucketStats(ub);
      if (stats.minutes <= 0 && !ub.yesNoAttended) continue;
      unmatched.push({
        unmatchedKey: ub.unmatchedKey,
        rawName: ub.rawName,
        email: ub.email,
        phone: ub.phone,
        normName: ub.normName,
        minutes: stats.minutes,
        lateJoin: stats.lateJoin,
        earlyLeave: stats.earlyLeave,
        suggestedStudent: ub.suggestedStudent,
        suggestionConfidence: ub.suggestionConfidence,
      });
    }

    const ignored = [];
    for (const ig of ignoredBuckets.values()) {
      const stats = computeBucketStats(ig);
      ignored.push({
        rawName: ig.rawName,
        email: ig.email,
        minutes: stats.minutes,
      });
    }

    const warnings = [];
    if (isYesNoMode) {
      warnings.push(
        `Attended Yes/No fallback active: the ${session.minMinutes}-minute duration rule cannot be applied because no duration or join/leave timestamps were found.`
      );
    }

    const previewId = crypto.randomUUID();
    this.previews.set(previewId, {
      createdAt: Date.now(),
      sessionId: session.id,
      session,
      isYesNoMode,
      studentBuckets,
      unmatchedBuckets,
      computeBucketStats,
      previewRows,
      unmatched,
      ignored,
    });

    return {
      previewId,
      session,
      isYesNoMode,
      warnings,
      summary: {
        totalEligible: eligibleStudents.length,
        totalRegistered: eligibleStudents.length,
        presentCount,
        totalPresent: presentCount,
        absentCount,
        totalAbsent: absentCount,
        pendingVerificationCount,
        unmatchedCount: unmatched.length,
        ignoredCount: ignored.length,
        lateJoinCount,
        earlyLeaveCount,
        attendancePct: eligibleStudents.length > 0 ? Math.round((presentCount / eligibleStudents.length) * 100) : 0,
      },
      rows: previewRows,
      unmatched,
      ignored,
    };
  }

  async confirmPreview({ previewId, resolutions = [] }) {
    const entry = this.previews.get(previewId);
    if (!entry) {
      throw Object.assign(new Error('Attendance preview expired or not found. Please preview again.'), {
        status: 404,
      });
    }

    const { session, isYesNoMode, studentBuckets, unmatchedBuckets, computeBucketStats } = entry;
    const idx = await this.dataService.getStudentIndex();

    const aliasMappings = [];
    const ignoredAliases = [];
    const remainingUnmatched = [];

    const resMap = new Map(resolutions.map((r) => [r.unmatchedKey, r]));

    for (const [uKey, ub] of unmatchedBuckets.entries()) {
      const stats = computeBucketStats(ub);
      if (stats.minutes <= 0 && !ub.yesNoAttended) continue;

      const decision = resMap.get(uKey);
      if (decision?.action === 'map' && decision.studentKey) {
        const student = idx.byKey.get(Number(decision.studentKey));
        if (student) {
          if (!studentBuckets.has(student.key)) {
            studentBuckets.set(student.key, {
              student,
              intervals: [...ub.intervals],
              durationSum: ub.durationSum,
              hasInvalidDuration: ub.hasInvalidDuration,
              yesNoAttended: ub.yesNoAttended,
              matchMethod: 'manual_alias',
            });
          } else {
            const existing = studentBuckets.get(student.key);
            existing.intervals.push(...ub.intervals);
            existing.durationSum += ub.durationSum;
            if (ub.hasInvalidDuration) existing.hasInvalidDuration = true;
            if (ub.yesNoAttended) existing.yesNoAttended = true;
          }
          aliasMappings.push({
            studentKey: student.key,
            email: ub.email,
            normName: ub.normName,
            rawName: ub.rawName,
          });
          continue;
        }
      }

      if (decision?.action === 'ignore') {
        ignoredAliases.push({
          email: ub.email,
          normName: ub.normName,
          rawName: ub.rawName,
        });
        continue;
      }

      remainingUnmatched.push({
        raw: ub.rawName,
        ...(ub.email ? { e: ub.email } : {}),
        ...(ub.phone ? { p: ub.phone } : {}),
        m: stats.minutes,
        s: 'pending',
      });
    }

    if (aliasMappings.length > 0 || ignoredAliases.length > 0) {
      await this.dataService.saveAliasMappings({
        studentMappings: aliasMappings,
        ignoredEntries: ignoredAliases,
      });
    }

    const presentPairs = [];
    const pendingVerificationKeys = [];
    const lateMarkers = {};
    const yesNoMap = {};
    let presentCount = 0;
    let pendingVerificationCount = 0;

    const eligibleStudents = idx.list.filter(
      (s) => session.trackCode === 'BOTH' || s.trackCode === session.trackCode
    );
    const eligibleSet = new Set(eligibleStudents.map((s) => s.key));

    const minRequired = Number(session.minMinutes || 30);
    for (const [sKey, bucket] of studentBuckets.entries()) {
      if (!eligibleSet.has(sKey)) continue;
      const stats = computeBucketStats(bucket);
      if (stats.hasInvalidDuration) {
        pendingVerificationKeys.push(sKey);
        pendingVerificationCount += 1;
      } else if (isYesNoMode ? bucket.yesNoAttended : stats.minutes >= minRequired) {
        presentCount += 1;
        presentPairs.push([sKey, stats.minutes]);
        if (isYesNoMode) yesNoMap[String(sKey)] = 1;
      } else if (stats.minutes > 0) {
        presentPairs.push([sKey, stats.minutes]);
      }
      if (stats.lateJoin || stats.earlyLeave) {
        lateMarkers[String(sKey)] = [stats.lateJoin ? 1 : 0, stats.earlyLeave ? 1 : 0];
      }
    }

    const absentCount = Math.max(0, eligibleStudents.length - presentCount - pendingVerificationCount);

    const existingAtt = await this.dataService.getAttendance(session.id);

    await this.dataService.saveAttendance(session.id, {
      presentPairs,
      pendingVerification: pendingVerificationKeys,
      overrides: existingAtt.ov || {},
      correctionHistory: existingAtt.ch || [],
      lateMarkers,
      unmatched: remainingUnmatched,
      reportRef: {
        filename: session.reportFilename || 'webinar-attendance.xlsx',
        importedAt: Date.now(),
      },
      yesNoMap: isYesNoMode ? yesNoMap : null,
      yesNoMode: isYesNoMode,
    });

    await this.dataService.updateSession(session.id, { importedAt: Date.now() });
    this.previews.delete(previewId);

    return {
      sessionId: session.id,
      totalRegistered: eligibleStudents.length,
      presentCount,
      absentCount,
      pendingVerificationCount,
      unmatchedCount: remainingUnmatched.length,
      aliasesSaved: aliasMappings.length,
    };
  }
}
