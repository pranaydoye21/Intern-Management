import dotenv from 'dotenv';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverRoot = path.resolve(__dirname, '../..');
const repoRoot = path.resolve(serverRoot, '..');

// Load server/.env first, fallback to root .env
dotenv.config({ path: path.join(serverRoot, '.env') });
dotenv.config({ path: path.join(repoRoot, '.env') });

const REQUEST_TIMEOUT_MS = 15_000;
const MAX_RETRIES = 3;
const ALLOWED_HOST_SUFFIX = 'webinar.gg';

function redactSecret(text, token) {
  let s = String(text || '');
  if (token) {
    s = s.split(token).join('[REDACTED_TOKEN]');
  }
  return s.replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]');
}

function maskEmail(email) {
  const s = String(email || '').trim();
  const at = s.indexOf('@');
  if (at <= 0) return '[REDACTED_EMAIL]';
  const local = s.slice(0, at);
  const domain = s.slice(at + 1);
  const vis = local.slice(0, Math.min(2, local.length));
  return `${vis}***@${domain}`;
}

function maskString(val, keyName = '') {
  const s = String(val || '');
  if (!s) return '';
  if (/email/i.test(keyName) || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) {
    return maskEmail(s);
  }
  if (/token|secret|key|auth|password|phone|mobile|tel/i.test(keyName)) {
    return `[REDACTED:${keyName}]`;
  }
  if (s.length <= 3) return '***';
  return `${s[0]}***${s[s.length - 1]} (len:${s.length})`;
}

function describeShape(node, depth = 0) {
  if (depth > 8) return 'max-depth';
  if (node === null) return 'null';
  if (Array.isArray(node)) {
    if (node.length === 0) return ['empty-array'];
    return [describeShape(node[0], depth + 1)];
  }
  if (typeof node === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(node)) {
      out[k] = describeShape(v, depth + 1);
    }
    return out;
  }
  return typeof node;
}

function redactSample(node, keyName = '', depth = 0) {
  if (depth > 8) return '[MAX_DEPTH]';
  if (node === null || node === undefined) return node;
  if (Array.isArray(node)) {
    return node.slice(0, 1).map((item) => redactSample(item, keyName, depth + 1));
  }
  if (typeof node === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(node)) {
      out[k] = redactSample(v, k, depth + 1);
    }
    return out;
  }
  if (typeof node === 'string') {
    // Keep structural tokens like ISO timestamps/roles/status hints masked safely if non-sensitive, or mask strings cleanly
    if (/^(role|status|type)$/i.test(keyName) && node.length <= 30) {
      return node;
    }
    return maskString(node, keyName);
  }
  if (typeof node === 'number') {
    if (/phone|mobile/i.test(keyName)) return '[REDACTED_NUMBER]';
    return node;
  }
  return node;
}

function validateAllowedUrl(rawUrl, allowedHostname) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid WEBINARGG_BASE_URL: ${rawUrl}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Security policy requires HTTPS for WEBINARGG_BASE_URL (got ${parsed.protocol})`);
  }
  const host = parsed.hostname.toLowerCase();
  const isWebinarGgHost = host === ALLOWED_HOST_SUFFIX || host.endsWith(`.${ALLOWED_HOST_SUFFIX}`);
  if (!isWebinarGgHost || (allowedHostname && host !== allowedHostname)) {
    throw new Error(`Blocked outbound host "${host}". Only ${ALLOWED_HOST_SUFFIX} hosts are permitted.`);
  }
  return parsed;
}

function parseRetryAfterMs(headerVal) {
  if (!headerVal) return null;
  const secs = Number(headerVal);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(30_000, secs * 1000);
  const dt = Date.parse(headerVal);
  if (!Number.isNaN(dt)) return Math.max(0, Math.min(30_000, dt - Date.now()));
  return null;
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchJsonSafe(url, token, allowedHost) {
  validateAllowedUrl(url, allowedHost);

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (res.status === 429 || (res.status >= 500 && res.status < 600)) {
        if (attempt < MAX_RETRIES) {
          const retryMs = parseRetryAfterMs(res.headers.get('retry-after')) ??
            Math.min(10_000, 500 * 2 ** (attempt - 1) + Math.floor(Math.random() * 300));
          await sleep(retryMs);
          continue;
        }
      }

      const contentType = res.headers.get('content-type') || '';
      const rawText = await res.text();
      let parsedBody = null;
      if (contentType.includes('application/json') || rawText.trim().startsWith('{') || rawText.trim().startsWith('[')) {
        try {
          parsedBody = JSON.parse(rawText);
        } catch {
          parsedBody = null;
        }
      }

      return {
        status: res.status,
        ok: res.ok,
        headers: {
          contentType,
          rateLimitRemaining: res.headers.get('x-ratelimit-remaining') || null,
        },
        body: parsedBody,
        rawSnippet: parsedBody ? null : redactSecret(rawText.slice(0, 200), token),
      };
    } catch (err) {
      if (attempt < MAX_RETRIES) {
        const backoff = 500 * 2 ** (attempt - 1) + Math.floor(Math.random() * 250);
        await sleep(backoff);
        continue;
      }
      throw new Error(redactSecret(err.message, token), { cause: err });
    }
  }
}

function findArrayCandidate(payload) {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload;
  if (typeof payload === 'object') {
    if (Array.isArray(payload.data)) return payload.data;
    if (Array.isArray(payload.webinars)) return payload.webinars;
    if (Array.isArray(payload.attendees)) return payload.attendees;
    if (Array.isArray(payload.items)) return payload.items;
    if (Array.isArray(payload.results)) return payload.results;
    if (payload.data && typeof payload.data === 'object') {
      for (const v of Object.values(payload.data)) {
        if (Array.isArray(v)) return v;
      }
    }
  }
  return [];
}

function extractWebinarId(item) {
  if (!item || typeof item !== 'object') return null;
  return item.id ?? item.webinarId ?? item.webinar_id ?? item.uuid ?? item._id ?? null;
}

async function main() {
  const token = String(process.env.WEBINARGG_API_TOKEN || '').trim();
  const baseUrlRaw = String(process.env.WEBINARGG_BASE_URL || 'https://webinar-api.webinar.gg/api/v1').trim();

  if (!token) {
    console.error(
      'ERROR: WEBINARGG_API_TOKEN is missing.\n' +
        `Please set WEBINARGG_API_TOKEN and WEBINARGG_BASE_URL in:\n` +
        `  ${path.join(serverRoot, '.env')}\n` +
        'Cannot probe live Webinar.gg API without an API token.'
    );
    process.exit(1);
  }

  const parsedBase = validateAllowedUrl(baseUrlRaw);
  const baseUrl = baseUrlRaw.replace(/\/+$/, '');
  const allowedHost = parsedBase.hostname.toLowerCase();

  const args = process.argv.slice(2);
  const argVal = (prefix) => {
    const found = args.find((a) => a.startsWith(prefix));
    return found ? found.slice(prefix.length) : null;
  };

  const listCandidates = [
    argVal('--list-path='),
    process.env.WEBINARGG_LIST_PATH,
    '/webinar',
    '/webinars',
  ].filter(Boolean);

  let webinarsEndpoint = null;
  let webinarsResponse = null;

  for (const relPath of [...new Set(listCandidates)]) {
    const cleanPath = relPath.startsWith('/') ? relPath : `/${relPath}`;
    const url = `${baseUrl}${cleanPath}`;
    console.log(`Probing list webinars endpoint: ${url}`);
    const res = await fetchJsonSafe(url, token, allowedHost);
    console.log(`  -> HTTP ${res.status}`);
    if (res.ok && res.body) {
      webinarsEndpoint = cleanPath;
      webinarsResponse = res;
      break;
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error(`Authentication/Authorization failed on ${url} (HTTP ${res.status}). Check WEBINARGG_API_TOKEN permissions.`);
    }
  }

  if (!webinarsResponse) {
    throw new Error('Could not discover a working webinars list endpoint under WEBINARGG_BASE_URL. Pass --list-path=/... if your API uses a custom path.');
  }

  const webinarList = findArrayCandidate(webinarsResponse.body);
  const firstWebinar = webinarList[0] || null;
  const sampleWebinarId = argVal('--webinar-id=') || extractWebinarId(firstWebinar);

  let attendeesEndpoint = null;
  let attendeesResponse = null;

  if (sampleWebinarId) {
    const attendeeCandidates = [
      argVal('--attendees-path='),
      process.env.WEBINARGG_ATTENDEES_PATH,
      `/webinar/${encodeURIComponent(String(sampleWebinarId))}/attendees`,
      `/webinars/${encodeURIComponent(String(sampleWebinarId))}/attendees`,
      `/webinar/${encodeURIComponent(String(sampleWebinarId))}/participants`,
      `/webinar/${encodeURIComponent(String(sampleWebinarId))}/attendance`,
    ].filter(Boolean);

    for (const relPath of [...new Set(attendeeCandidates)]) {
      const cleanPath = relPath.startsWith('/') ? relPath : `/${relPath}`;
      const url = `${baseUrl}${cleanPath}`;
      console.log(`Probing attendees endpoint: ${url}`);
      const res = await fetchJsonSafe(url, token, allowedHost);
      console.log(`  -> HTTP ${res.status}`);
      if (res.ok && res.body) {
        attendeesEndpoint = cleanPath.replace(String(sampleWebinarId), '{id}');
        attendeesResponse = res;
        break;
      }
    }
  } else {
    console.log('Warning: Webinars list returned 0 items; skipping attendees endpoint probe unless --webinar-id=<id> is provided.');
  }

  const outputShape = {
    probedAt: new Date().toISOString(),
    baseUrl,
    endpoints: {
      listWebinars: webinarsEndpoint,
      getAttendees: attendeesEndpoint,
    },
    listWebinarsShape: {
      status: webinarsResponse.status,
      topLevelKeys: typeof webinarsResponse.body === 'object' && webinarsResponse.body ? Object.keys(webinarsResponse.body) : [],
      schema: describeShape(webinarsResponse.body),
      sampleRedacted: redactSample(webinarsResponse.body),
      countReturned: webinarList.length,
    },
    attendeesShape: attendeesResponse
      ? {
          status: attendeesResponse.status,
          topLevelKeys: typeof attendeesResponse.body === 'object' && attendeesResponse.body ? Object.keys(attendeesResponse.body) : [],
          schema: describeShape(attendeesResponse.body),
          sampleRedacted: redactSample(attendeesResponse.body),
          countReturned: findArrayCandidate(attendeesResponse.body).length,
        }
      : null,
  };

  const outPath = path.join(repoRoot, 'samples', 'webinargg-api-shape.json');
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, `${JSON.stringify(outputShape, null, 2)}\n`, 'utf8');

  console.log('\nRedacted Webinar.gg API structure:');
  console.log(JSON.stringify(outputShape, null, 2));
  console.log(`\nSaved redacted API shape to ${outPath}`);
}

main().catch((err) => {
  console.error('Probe failed:', redactSecret(err.message, process.env.WEBINARGG_API_TOKEN));
  process.exit(1);
});
