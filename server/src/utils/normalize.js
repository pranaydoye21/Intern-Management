export const TRACK_CODES = {
  'Python Full Stack': 'PY',
  'MERN Stack': 'MERN',
  Both: 'BOTH',
};

export const CODE_TO_TRACK = {
  PY: 'Python Full Stack',
  MERN: 'MERN Stack',
  BOTH: 'Both',
  // Legacy compatibility
  P: 'Python Full Stack',
  M: 'MERN Stack',
  B: 'Both',
};

export const STUDENT_TRACKS = ['Python Full Stack', 'MERN Stack'];
export const TARGET_TRACKS = ['Python Full Stack', 'MERN Stack', 'Both'];

export function trackToCode(track, { allowBoth = false } = {}) {
  if (!track || typeof track !== 'string') return null;
  const cleaned = track.trim().replace(/\s+/g, ' ').toLowerCase();
  if (cleaned === 'python full stack' || cleaned === 'py' || cleaned === 'p' || cleaned === 'python') {
    return 'PY';
  }
  if (cleaned === 'mern stack' || cleaned === 'mern' || cleaned === 'm') {
    return 'MERN';
  }
  if (allowBoth && (cleaned === 'both' || cleaned === 'b' || cleaned === 'all')) {
    return 'BOTH';
  }
  return null;
}

export function normalizeCanonicalTrackCode(code) {
  if (!code) return null;
  const up = String(code).trim().toUpperCase();
  if (up === 'PY' || up === 'P') return 'PY';
  if (up === 'MERN' || up === 'M') return 'MERN';
  if (up === 'BOTH' || up === 'B') return 'BOTH';
  return null;
}

export function normalizeStudentTrack(track, defaultTrack = null) {
  if (!track || typeof track !== 'string') {
    return defaultTrack ? normalizeStudentTrack(defaultTrack) : null;
  }
  const cleaned = track.trim().replace(/\s+/g, ' ').toLowerCase();
  if (
    cleaned === 'python full stack' ||
    cleaned === 'py' ||
    cleaned === 'python' ||
    cleaned.includes('python')
  ) {
    return 'Python Full Stack';
  }
  if (
    cleaned === 'mern stack' ||
    cleaned === 'mern' ||
    cleaned.includes('mern') ||
    cleaned.includes('react') ||
    cleaned.includes('node')
  ) {
    return 'MERN Stack';
  }
  if (defaultTrack) {
    return normalizeStudentTrack(defaultTrack);
  }
  return null;
}

export function codeToTrack(code) {
  return CODE_TO_TRACK[code] || code;
}

export function stripBom(str) {
  if (typeof str !== 'string') return '';
  return str.replace(/^\uFEFF/, '');
}

export function normalizeEmail(raw) {
  if (raw === null || raw === undefined) return '';
  return stripBom(String(raw)).trim().toLowerCase();
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

/**
 * Normalize phone number to digits (canonical 10-digit for +91/0 prefixed Indian numbers,
 * or 10-15 digits for general numbers). Returns null if invalid.
 */
export function normalizePhone(raw) {
  if (raw === null || raw === undefined) return null;
  let str = stripBom(String(raw)).trim();
  if (/^\d+\.0+$/.test(str)) {
    str = str.split('.')[0];
  }
  const digits = str.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.length === 12 && digits.startsWith('91') && /^[6-9]/.test(digits.slice(2))) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0') && /^[6-9]/.test(digits.slice(1))) {
    return digits.slice(1);
  }
  if (digits.length < 10 || digits.length > 15) {
    return null;
  }
  return digits;
}

export function phoneLast10(raw) {
  if (raw === null || raw === undefined) return '';
  let str = String(raw).trim();
  if (/^\d+\.0+$/.test(str)) str = str.split('.')[0];
  const digits = str.replace(/\D/g, '');
  if (digits.length < 10) return '';
  return digits.slice(-10);
}

export function normalizeInternId(raw) {
  if (raw === null || raw === undefined) return '';
  return stripBom(String(raw)).trim().replace(/\s+/g, '').toUpperCase();
}

export function extractInternIdFromText(text) {
  if (!text) return null;
  const str = String(text);
  const fullMatch = str.match(/PSK\s*\/\s*INT\s*\/\s*(\d{4})\s*\/\s*#?\s*(\d+)/i);
  if (fullMatch) {
    return `PSK/INT/${fullMatch[1]}/#${Number(fullMatch[2])}`;
  }
  return null;
}

export function normalizeNameKey(raw) {
  if (!raw) return '';
  return stripBom(String(raw))
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
