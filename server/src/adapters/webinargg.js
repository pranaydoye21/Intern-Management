import ExcelJS from 'exceljs';
import Papa from 'papaparse';
import { z } from 'zod';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { stripBom } from '../utils/normalize.js';

/**
 * Declarative config for Webinar.gg REST API.
 * Update endpoints/fieldMapping from /samples/webinargg-api-shape.json once live probe is run.
 */
export const WEBINARGG_API_CONFIG = {
  baseUrl: env.webinarGgBaseUrl || 'https://webinar-api.webinar.gg/api/v1',
  authHeaderName: 'Authorization',
  authScheme: 'Bearer',
  allowedHostSuffix: 'webinar.gg',
  timeoutMs: 15_000,
  maxRetries: 3,
  endpoints: {
    listWebinars: '/webinar',
    getAttendees: '/webinar/{id}/attendees',
  },
  pagination: {
    pageParam: 'page',
    limitParam: 'limit',
    cursorParam: 'cursor',
    pageSize: 100,
    maxPages: 100,
  },
  fieldMapping: {
    webinarId: ['id', 'webinarId', 'webinar_id', '_id'],
    webinarTitle: ['title', 'name', 'topic', 'subject'],
    webinarDate: ['start_time', 'startTime', 'date', 'scheduled_at', 'created_at'],
    webinarDuration: ['duration', 'duration_minutes', 'durationMinutes'],
    attendeeName: ['name', 'full_name', 'fullName', 'display_name'],
    attendeeEmail: ['email', 'email_address', 'emailAddress'],
    attendeeRole: ['role', 'type', 'participant_type', 'attendee_type'],
    attendeeStatus: ['status', 'attendance_status', 'state'],
    attendeeMinutes: ['minutes', 'duration', 'time_in_session', 'total_minutes', 'watched_minutes'],
    attendeeJoin: ['join_time', 'joined_at', 'joinTime', 'joined'],
    attendeeLeave: ['leave_time', 'left_at', 'leaveTime', 'left'],
    attendeeIntervals: ['intervals', 'sessions', 'join_leave', 'logs'],
    intervalJoin: ['join', 'join_time', 'joined_at', 'joinTime', 'start'],
    intervalLeave: ['leave', 'leave_time', 'left_at', 'leaveTime', 'end'],
  },
};

const apiEnvelopeSchema = z.union([
  z.array(z.record(z.string(), z.unknown())),
  z.object({
    success: z.boolean().optional(),
    error: z.string().optional(),
    message: z.string().optional(),
  }).passthrough(),
]);

const webinarItemSchema = z.object({}).passthrough();
const attendeeItemSchema = z.object({}).passthrough();

/** Strip ASCII control chars, trim whitespace, clamp max length. */
export function sanitizeUntrustedText(val, maxLen = 200) {
  if (val === null || val === undefined) return '';
  let clean = stripBom(String(val));
  // Remove control chars (0x00-0x1F, 0x7F)
  let out = '';
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    if ((code >= 0 && code <= 31) || code === 127) {
      out += ' ';
    } else {
      out += clean[i];
    }
  }
  return out.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function redactTokenFromText(text, token) {
  let out = String(text || '');
  if (token && token.length >= 4) {
    out = out.split(token).join('[REDACTED]');
  }
  return out.replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]');
}

function validateOutboundUrl(rawUrl, allowedHostname, allowedSuffix = 'webinar.gg') {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw Object.assign(new Error('Invalid Webinar.gg URL configuration'), {
      status: 500,
      code: 'WEBINAR_INVALID_URL',
    });
  }
  if (parsed.protocol !== 'https:') {
    throw Object.assign(new Error('Webinar.gg API requires HTTPS transport'), {
      status: 500,
      code: 'WEBINAR_INSECURE_URL',
    });
  }
  const host = parsed.hostname.toLowerCase();
  const matchesSuffix = host === allowedSuffix || host.endsWith(`.${allowedSuffix}`);
  if (!matchesSuffix || (allowedHostname && host !== allowedHostname)) {
    throw Object.assign(new Error(`Blocked outbound host "${host}". Only webinar.gg hosts are permitted.`), {
      status: 500,
      code: 'WEBINAR_HOST_BLOCKED',
    });
  }
  return parsed;
}

function parseRetryAfterMs(headerVal) {
  if (!headerVal) return null;
  const secs = Number(headerVal);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(15_000, secs * 1000);
  const dt = Date.parse(headerVal);
  if (!Number.isNaN(dt)) return Math.max(0, Math.min(15_000, dt - Date.now()));
  return null;
}

function pickFirst(obj, candidates) {
  if (!obj || typeof obj !== 'object') return undefined;
  for (const key of candidates) {
    if (obj[key] !== undefined && obj[key] !== null && obj[key] !== '') {
      return obj[key];
    }
  }
  return undefined;
}

function extractItemsArray(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    for (const key of ['data', 'webinars', 'attendees', 'items', 'results']) {
      if (Array.isArray(payload[key])) return payload[key];
    }
    if (payload.data && typeof payload.data === 'object') {
      for (const val of Object.values(payload.data)) {
        if (Array.isArray(val)) return val;
      }
    }
  }
  return null;
}

function extractNextPagination(payload, currentPage, itemsCount, pageSize) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }

  const cursor =
    payload.next_cursor ??
    payload.nextCursor ??
    payload.pagination?.nextCursor ??
    payload.pagination?.next_cursor ??
    payload.meta?.next_cursor ??
    payload.data?.nextCursor ??
    payload.data?.next_cursor;
  if (cursor && typeof cursor === 'string') {
    return { type: 'cursor', value: cursor };
  }

  const nextUrl = payload.next ?? payload.links?.next ?? payload.pagination?.next;
  if (nextUrl && typeof nextUrl === 'string') {
    return { type: 'url', value: nextUrl };
  }

  const totalPages = Number(payload.pagination?.totalPages ?? payload.meta?.last_page ?? payload.total_pages);
  if (Number.isFinite(totalPages) && currentPage < totalPages) {
    return { type: 'page', value: currentPage + 1 };
  }

  const hasMore = payload.has_more ?? payload.hasMore ?? payload.pagination?.hasMore;
  if (hasMore === true && itemsCount > 0) {
    return { type: 'page', value: currentPage + 1 };
  }

  if (itemsCount >= pageSize) {
    return { type: 'page', value: currentPage + 1 };
  }

  return null;
}

/**
 * Extract rows from an ExcelJS worksheet, preserving date strings and long phone numbers.
 */
function extractWorksheetRows(worksheet) {
  const headerRow = worksheet.getRow(1);
  if (!headerRow || headerRow.cellCount === 0) return { headers: [], rows: [] };

  const seenHeaderCounts = new Map();
  const headerCols = [];

  headerRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
    let header = stripBom(String(cell.text ?? cell.value ?? '')).trim();
    if (!header) header = `Column_${colNumber}`;
    const count = seenHeaderCounts.get(header) || 0;
    seenHeaderCounts.set(header, count + 1);
    const uniqueHeader = count > 0 ? `${header} (${count + 1})` : header;
    headerCols.push({ colNumber, header: uniqueHeader });
  });

  const rows = [];
  worksheet.eachRow({ includeEmpty: false }, (row, rowIndex) => {
    if (rowIndex === 1) return; // skip header
    const rowObj = {};
    let hasAnyValue = false;

    for (const { colNumber, header } of headerCols) {
      const cell = row.getCell(colNumber);
      let val = '';
      const v = cell.value;
      if (v !== null && v !== undefined && v !== '') {
        if (v instanceof Date) {
          const pad = (n) => String(n).padStart(2, '0');
          val = `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())} ${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}:${pad(v.getUTCSeconds())}`;
        } else if (typeof v === 'object' && v.richText) {
          val = v.richText.map((r) => r.text).join('');
        } else if (typeof v === 'object' && v.text) {
          val = String(v.text);
        } else if (typeof v === 'number' && Math.abs(v) >= 1e7 && Number.isInteger(v)) {
          val = String(v); // preserve long phone numbers
        } else if (typeof v === 'object' && v.formula !== undefined) {
          val = String(v.result ?? '');
        } else {
          val = stripBom(String(v)).trim();
        }
        if (val !== '') hasAnyValue = true;
      }
      rowObj[header] = val;
    }

    if (hasAnyValue) rows.push(rowObj);
  });

  return { headers: headerCols.map((h) => h.header), rows };
}

/**
 * File-based Webinar.gg report adapter (supports CSV with/without UTF-8 BOM, XLSX, XLS).
 */
export class FileWebinarAdapter {
  constructor() {
    this.source = 'webinar.gg-file';
  }

  async parseReport({ buffer, filename }) {
    if (!buffer || buffer.length === 0) {
      throw Object.assign(new Error('Uploaded file is empty'), { status: 400 });
    }
    const ext = String(filename || '').toLowerCase().split('.').pop();
    if (!['csv', 'xlsx', 'xls'].includes(ext)) {
      throw Object.assign(
        new Error('Invalid file type. Please upload a .csv, .xlsx, or .xls report from webinar.gg'),
        { status: 400 }
      );
    }

    let headers, rows;
    try {
      if (ext === 'csv') {
        const text = stripBom(buffer.toString('utf8'));
        if (!text.trim()) {
          throw Object.assign(new Error('Uploaded CSV file is empty'), { status: 400 });
        }
        const result = Papa.parse(text, {
          header: true,
          skipEmptyLines: true,
          dynamicTyping: false,
          transformHeader: (h) => stripBom(h).trim(),
        });
        if (!result.data || result.data.length === 0) {
          throw Object.assign(new Error('CSV file contains no data rows'), { status: 400 });
        }
        headers = result.meta.fields || [];
        rows = result.data;
      } else {
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(buffer);
        const ws = workbook.worksheets[0];
        if (!ws) throw Object.assign(new Error('Workbook contains no sheets'), { status: 400 });
        const extracted = extractWorksheetRows(ws);
        headers = extracted.headers;
        rows = extracted.rows;
      }
    } catch (err) {
      if (err.status) throw err;
      throw Object.assign(new Error('Unable to parse spreadsheet file. Please verify the export format.'), {
        status: 400,
      });
    }
    if (headers.length === 0 || rows.length === 0) {
      throw Object.assign(new Error('File contains no attendee rows'), { status: 400 });
    }

    return {
      source: this.source,
      filename,
      headers,
      rows,
    };
  }
}

/**
 * Config-driven Webinar.gg REST API adapter.
 * Features: HTTPS + webinar.gg allow-list, 15s timeout, 3-retry backoff + Retry-After,
 * automatic cursor/page pagination, Zod validation, untrusted string sanitization, token redaction.
 */
export class ApiWebinarAdapter {
  constructor(config = {}) {
    this.source = 'webinar.gg-api';
    this.config = {
      ...WEBINARGG_API_CONFIG,
      ...config,
      endpoints: {
        ...WEBINARGG_API_CONFIG.endpoints,
        ...(config.endpoints || {}),
      },
      pagination: {
        ...WEBINARGG_API_CONFIG.pagination,
        ...(config.pagination || {}),
      },
      fieldMapping: {
        ...WEBINARGG_API_CONFIG.fieldMapping,
        ...(config.fieldMapping || {}),
      },
    };
    this.apiToken = (config.apiToken ?? config.apiKey ?? env.webinarGgApiToken ?? '').trim();
    this.baseUrl = (config.baseUrl ?? config.apiBase ?? this.config.baseUrl ?? '').trim().replace(/\/+$/, '');
    this.fetchImpl = config.fetchImpl || globalThis.fetch;
    this.retryBaseMs = config.retryBaseMs ?? 400;
  }

  isConfigured() {
    return Boolean(this.apiToken && this.baseUrl);
  }

  _requireConfigured() {
    if (!this.isConfigured()) {
      throw Object.assign(
        new Error('Webinar.gg API is not configured. Set WEBINARGG_API_TOKEN in server .env or upload a CSV/XLSX report.'),
        { status: 501, code: 'WEBINAR_API_NOT_CONFIGURED' }
      );
    }
    const parsedBase = validateOutboundUrl(this.baseUrl, null, this.config.allowedHostSuffix);
    return parsedBase.hostname.toLowerCase();
  }

  async _requestJson(fullUrl, allowedHost) {
    validateOutboundUrl(fullUrl, allowedHost, this.config.allowedHostSuffix);

    let lastError = null;
    for (let attempt = 1; attempt <= this.config.maxRetries; attempt++) {
      try {
        const res = await this.fetchImpl(fullUrl, {
          method: 'GET',
          headers: {
            [this.config.authHeaderName]: `${this.config.authScheme} ${this.apiToken}`,
            Accept: 'application/json',
          },
          redirect: 'error',
          signal: AbortSignal.timeout(this.config.timeoutMs),
        });

        if (res.status === 401 || res.status === 403) {
          throw Object.assign(
            new Error('API authentication failed. Check WEBINARGG_API_TOKEN permissions.'),
            { status: 502, code: 'WEBINAR_API_AUTH_FAILED' }
          );
        }

        if (res.status === 429 || (res.status >= 500 && res.status < 600)) {
          if (attempt < this.config.maxRetries) {
            const retryHeader = res.headers?.get ? res.headers.get('retry-after') : null;
            const retryMs =
              parseRetryAfterMs(retryHeader) ??
              Math.min(10_000, this.retryBaseMs * 2 ** (attempt - 1) + Math.floor(Math.random() * 150));
            await new Promise((r) => setTimeout(r, retryMs));
            continue;
          }
          throw Object.assign(new Error(`Webinar.gg API returned HTTP ${res.status}`), {
            status: 502,
            code: 'WEBINAR_API_UPSTREAM_ERROR',
          });
        }

        if (!res.ok) {
          throw Object.assign(new Error(`Webinar.gg API returned HTTP ${res.status}`), {
            status: 502,
            code: 'WEBINAR_API_HTTP_ERROR',
          });
        }

        let rawJson;
        try {
          rawJson = await res.json();
        } catch {
          throw Object.assign(new Error('Invalid JSON response from Webinar.gg API'), {
            status: 502,
            code: 'WEBINAR_API_MALFORMED_RESPONSE',
          });
        }

        const checked = apiEnvelopeSchema.safeParse(rawJson);
        if (!checked.success) {
          logger.error('Malformed Webinar.gg API payload', { issues: checked.error.issues });
          throw Object.assign(new Error('Unexpected response shape from Webinar.gg API'), {
            status: 502,
            code: 'WEBINAR_API_MALFORMED_RESPONSE',
          });
        }

        if (!Array.isArray(rawJson) && rawJson.success === false) {
          const safeMsg = sanitizeUntrustedText(rawJson.error || rawJson.message || 'API error', 180);
          throw Object.assign(new Error(safeMsg || 'Webinar.gg API error'), {
            status: 502,
            code: 'WEBINAR_API_FAILED',
          });
        }

        return rawJson;
      } catch (err) {
        lastError = err;
        // Never retry auth or validation failures
        if (err.code === 'WEBINAR_API_AUTH_FAILED' || err.code === 'WEBINAR_API_MALFORMED_RESPONSE') {
          throw err;
        }
        if (attempt < this.config.maxRetries) {
          const retryMs = Math.min(10_000, this.retryBaseMs * 2 ** (attempt - 1) + Math.floor(Math.random() * 150));
          await new Promise((r) => setTimeout(r, retryMs));
          continue;
        }
      }
    }

    const safeMessage = redactTokenFromText(lastError?.message || 'Webinar.gg API request failed', this.apiToken);
    throw Object.assign(new Error(safeMessage), {
      status: lastError?.status || 502,
      code: lastError?.code || 'WEBINAR_API_ERROR',
    });
  }

  async _fetchAllPages(endpointPath) {
    const allowedHost = this._requireConfigured();
    const { pageParam, limitParam, cursorParam, pageSize, maxPages } = this.config.pagination;
    const allItems = [];
    const seenCursors = new Set();

    let page = 1;
    let cursor = null;
    let explicitNextUrl = null;

    for (let iter = 0; iter < maxPages; iter++) {
      let targetUrl;
      if (explicitNextUrl) {
        targetUrl = explicitNextUrl.startsWith('http') ? explicitNextUrl : `${this.baseUrl}${explicitNextUrl}`;
      } else {
        const url = new URL(`${this.baseUrl}${endpointPath}`);
        url.searchParams.set(limitParam, String(pageSize));
        if (cursor) {
          url.searchParams.set(cursorParam, cursor);
        } else {
          url.searchParams.set(pageParam, String(page));
        }
        targetUrl = url.toString();
      }

      if (seenCursors.has(targetUrl)) break;
      seenCursors.add(targetUrl);

      const payload = await this._requestJson(targetUrl, allowedHost);
      const items = extractItemsArray(payload);
      if (items === null) {
        logger.error('Webinar.gg API missing array payload', { endpoint: endpointPath });
        throw Object.assign(new Error('Unexpected response format from Webinar.gg API'), {
          status: 502,
          code: 'WEBINAR_API_MALFORMED_RESPONSE',
        });
      }

      if (items.length === 0) break;
      allItems.push(...items);

      const next = extractNextPagination(payload, page, items.length, pageSize);
      if (!next) break;
      if (next.type === 'cursor') {
        cursor = next.value;
        explicitNextUrl = null;
      } else if (next.type === 'url') {
        explicitNextUrl = next.value;
      } else {
        page = next.value;
        cursor = null;
        explicitNextUrl = null;
      }
    }

    return allItems;
  }

  async listWebinars() {
    const rawItems = await this._fetchAllPages(this.config.endpoints.listWebinars);
    const fm = this.config.fieldMapping;
    const list = [];

    for (const raw of rawItems) {
      const checked = webinarItemSchema.safeParse(raw);
      if (!checked.success) continue;

      const id = sanitizeUntrustedText(pickFirst(raw, fm.webinarId), 120);
      if (!id) continue;

      const title = sanitizeUntrustedText(pickFirst(raw, fm.webinarTitle) || `Webinar ${id}`, 160);
      const dateRaw = sanitizeUntrustedText(pickFirst(raw, fm.webinarDate), 60);
      const durationRaw = Number(pickFirst(raw, fm.webinarDuration));
      const status = sanitizeUntrustedText(pickFirst(raw, ['status', 'state']) || 'scheduled', 40);

      let date = '';
      let startTime = '';
      if (dateRaw) {
        const dt = new Date(dateRaw);
        if (!Number.isNaN(dt.getTime())) {
          date = dt.toISOString().slice(0, 10);
          startTime = dt.toISOString().slice(11, 16);
        } else if (/^\d{4}-\d{2}-\d{2}/.test(dateRaw)) {
          date = dateRaw.slice(0, 10);
        }
      }

      list.push({
        id,
        title,
        date,
        startTime,
        durationMinutes: Number.isFinite(durationRaw) && durationRaw > 0 ? Math.round(durationRaw) : 60,
        status,
      });
    }

    return list;
  }

  /**
   * Fetch all attendees for a webinar (handling pagination automatically) and normalize to:
   * [{ name, email, role, status, minutes, intervals }]
   */
  async getAttendees(webinarId) {
    const cleanId = sanitizeUntrustedText(webinarId, 120);
    if (!cleanId) {
      throw Object.assign(new Error('Webinar ID is required'), { status: 400 });
    }

    const endpoint = this.config.endpoints.getAttendees.replace('{id}', encodeURIComponent(cleanId));
    const rawItems = await this._fetchAllPages(endpoint);
    const fm = this.config.fieldMapping;

    const normalized = [];
    for (const raw of rawItems) {
      const checked = attendeeItemSchema.safeParse(raw);
      if (!checked.success) continue;

      const firstName = sanitizeUntrustedText(raw.first_name ?? raw.firstName, 80);
      const lastName = sanitizeUntrustedText(raw.last_name ?? raw.lastName, 80);
      const explicitName = sanitizeUntrustedText(pickFirst(raw, fm.attendeeName), 160);
      const name = explicitName || `${firstName} ${lastName}`.trim() || 'Participant';

      const email = sanitizeUntrustedText(pickFirst(raw, fm.attendeeEmail), 160).toLowerCase();
      const role = sanitizeUntrustedText(pickFirst(raw, fm.attendeeRole) || 'attendee', 40);
      const status = sanitizeUntrustedText(pickFirst(raw, fm.attendeeStatus) || 'unknown', 40);

      const rawMin = pickFirst(raw, fm.attendeeMinutes);
      let minutes = 0;
      if (typeof rawMin === 'number' && Number.isFinite(rawMin)) {
        minutes = Math.max(0, Math.round(rawMin));
      } else if (typeof rawMin === 'string' && rawMin.trim()) {
        const s = rawMin.trim();
        const parts = s.split(':');
        if ((parts.length === 2 || parts.length === 3) && parts.every((p) => /^\d{1,3}$/.test(p))) {
          minutes =
            parts.length === 3
              ? Math.round(Number(parts[0]) * 60 + Number(parts[1]) + Number(parts[2]) / 60)
              : Math.round(Number(parts[0]) + Number(parts[1]) / 60);
        } else {
          const num = parseFloat(s);
          if (Number.isFinite(num)) minutes = Math.max(0, Math.round(num));
        }
      }

      const rawIntervals = pickFirst(raw, fm.attendeeIntervals);
      const intervals = [];
      if (Array.isArray(rawIntervals)) {
        for (const iv of rawIntervals) {
          if (Array.isArray(iv) && iv.length >= 2) {
            const j = sanitizeUntrustedText(iv[0], 60);
            const l = sanitizeUntrustedText(iv[1], 60);
            if (j && l) intervals.push([j, l]);
          } else if (iv && typeof iv === 'object') {
            const j = sanitizeUntrustedText(pickFirst(iv, fm.intervalJoin), 60);
            const l = sanitizeUntrustedText(pickFirst(iv, fm.intervalLeave), 60);
            if (j && l) intervals.push([j, l]);
          }
        }
      } else {
        const j = sanitizeUntrustedText(pickFirst(raw, fm.attendeeJoin), 60);
        const l = sanitizeUntrustedText(pickFirst(raw, fm.attendeeLeave), 60);
        if (j && l) intervals.push([j, l]);
      }

      normalized.push({
        name,
        email,
        role,
        status,
        minutes,
        intervals,
      });
    }

    return normalized;
  }

  async fetchSessionReport(externalWebinarId) {
    const attendees = await this.getAttendees(externalWebinarId);
    const rows = [];
    for (const a of attendees) {
      if (a.intervals.length > 0) {
        a.intervals.forEach(([joinT, leaveT], idx) => {
          rows.push({
            Name: a.name,
            Email: a.email,
            Role: a.role,
            Status: a.status,
            'Minutes Attended': idx === 0 && a.intervals.length === 1 ? a.minutes : '',
            'Join Time': joinT,
            'Leave Time': leaveT,
          });
        });
      } else {
        rows.push({
          Name: a.name,
          Email: a.email,
          Role: a.role,
          Status: a.status,
          'Minutes Attended': a.minutes,
          'Join Time': '',
          'Leave Time': '',
        });
      }
    }
    const headers =
      rows.length > 0
        ? Object.keys(rows[0])
        : ['Name', 'Email', 'Role', 'Status', 'Minutes Attended', 'Join Time', 'Leave Time'];
    return {
      source: this.source,
      filename: `webinargg-${sanitizeUntrustedText(externalWebinarId, 60)}.json`,
      headers,
      rows,
      attendees,
    };
  }
}

export function getWebinarAdapter(kind = 'file', config = {}) {
  if (kind === 'api') return new ApiWebinarAdapter(config);
  return new FileWebinarAdapter();
}
