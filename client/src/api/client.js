import axios from 'axios';

const baseURL = import.meta.env.VITE_API_URL || '';

export const api = axios.create({
  baseURL: `${baseURL}/api`,
  timeout: 30000,
  withCredentials: true,
  xsrfCookieName: 'psk_csrf',
  xsrfHeaderName: 'X-CSRF-Token',
});

// Keep token only in memory (never localStorage); browser session continuity relies on httpOnly cookie
let memoryToken = null;

function readCookie(name) {
  const prefix = `${name}=`;
  for (const part of document.cookie.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return decodeURIComponent(trimmed.slice(prefix.length));
    }
  }
  return null;
}

export function getStoredToken() {
  return memoryToken;
}

export function setStoredToken(token) {
  memoryToken = token || null;
}

api.interceptors.request.use((config) => {
  const token = getStoredToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  const csrf = readCookie('psk_csrf');
  if (csrf && config.method && !['get', 'head', 'options'].includes(config.method.toLowerCase())) {
    config.headers['X-CSRF-Token'] = csrf;
  }
  return config;
});

api.interceptors.response.use(
  (res) => res,
  (err) => {
    const status = err.response?.status;
    const code = err.response?.data?.code;
    if (status === 401 && !err.config?.url?.includes('/auth/login')) {
      setStoredToken(null);
      window.dispatchEvent(new CustomEvent('auth:unauthorized'));
    } else if (status === 403 && code === 'PASSWORD_CHANGE_REQUIRED') {
      window.dispatchEvent(new CustomEvent('auth:password-required'));
    }
    return Promise.reject(err);
  }
);

export function getErrorMessage(err, fallback = 'Something went wrong') {
  return err?.response?.data?.error || err?.message || fallback;
}

export async function downloadProtectedFile(path, params = {}, fallbackFilename = 'export.xlsx') {
  const res = await api.get(path, {
    params,
    responseType: 'blob',
  });
  const disposition = res.headers['content-disposition'] || '';
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const filename = match ? match[1] : fallbackFilename;

  const url = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function fetchProtectedBlob(path) {
  const res = await api.get(path, { responseType: 'blob' });
  const contentType = res.headers['content-type'] || res.data?.type || 'application/octet-stream';
  const url = URL.createObjectURL(res.data);
  return { url, contentType };
}
