import { env } from '../config/env.js';

const LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };
const activeLevel =
  process.env.LOG_LEVEL && LEVELS[process.env.LOG_LEVEL] !== undefined
    ? LEVELS[process.env.LOG_LEVEL]
    : env.nodeEnv === 'test'
      ? LEVELS.error
      : LEVELS.info;

export function redactSensitiveString(str) {
  let out = String(str ?? '');
  const secrets = [
    env.webinarGgApiToken,
    env.webinarGgWebhookSecret,
    env.backupEncryptionKey,
    env.jwtSecret,
    env.managerPassword,
  ].filter((s) => s && s.length >= 4);

  for (const s of secrets) {
    out = out.split(s).join('[REDACTED]');
  }
  out = out.replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]');
  return out;
}

function redactMeta(node, keyName = '', depth = 0) {
  if (depth > 6 || node === null || node === undefined) return node;
  if (/^(password|pass|token|secret|authorization|cookie|jwt|apiKey|apiToken)$/i.test(keyName)) {
    return '[REDACTED]';
  }
  if (typeof node === 'string') return redactSensitiveString(node);
  if (Array.isArray(node)) return node.map((item) => redactMeta(item, keyName, depth + 1));
  if (typeof node === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(node)) {
      out[k] = redactMeta(v, k, depth + 1);
    }
    return out;
  }
  return node;
}

function writeLog(level, message, meta) {
  if (LEVELS[level] > activeLevel) return;
  const safeMeta = meta ? redactMeta(meta) : null;
  const entry = {
    ts: new Date().toISOString(),
    level,
    msg: redactSensitiveString(message),
    ...(safeMeta && Object.keys(safeMeta).length > 0 ? { meta: safeMeta } : {}),
  };
  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export const logger = {
  error: (msg, meta) => writeLog('error', msg, meta),
  warn: (msg, meta) => writeLog('warn', msg, meta),
  info: (msg, meta) => writeLog('info', msg, meta),
  debug: (msg, meta) => writeLog('debug', msg, meta),
};
