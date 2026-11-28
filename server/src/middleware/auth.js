import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

export const AUTH_COOKIE_NAME = 'psk_token';
export const CSRF_COOKIE_NAME = 'psk_csrf';

export function signToken(payload, expiresIn = env.jwtExpiresIn) {
  return jwt.sign(payload, env.jwtSecret, { algorithm: 'HS256', expiresIn });
}

export function verifyToken(token) {
  return jwt.verify(token, env.jwtSecret, { algorithms: ['HS256'] });
}

export function extractTokenFromRequest(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    const bearer = header.slice(7).trim();
    if (bearer) return bearer;
  }
  const cookieToken = req.cookies?.[AUTH_COOKIE_NAME];
  if (cookieToken && typeof cookieToken === 'string') {
    return cookieToken.trim();
  }
  return null;
}

export function setAuthCookie(res, token) {
  const csrfToken = crypto.randomBytes(24).toString('hex');
  res.cookie(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: env.nodeEnv === 'production',
    maxAge: 8 * 60 * 60 * 1000,
    path: '/',
  });
  res.cookie(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    sameSite: 'strict',
    secure: env.nodeEnv === 'production',
    maxAge: 8 * 60 * 60 * 1000,
    path: '/',
  });
}

export function clearAuthCookie(res) {
  res.clearCookie(AUTH_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'strict',
    secure: env.nodeEnv === 'production',
    path: '/',
  });
  res.clearCookie(CSRF_COOKIE_NAME, {
    httpOnly: false,
    sameSite: 'strict',
    secure: env.nodeEnv === 'production',
    path: '/',
  });
}

export function csrfProtectionMiddleware() {
  const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
  return (req, res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();
    if (req.path === '/auth/login' || req.path === '/auth/logout' || req.path.startsWith('/webhooks')) {
      return next();
    }
    // If client explicitly sent Authorization Bearer header (non-cookie), CSRF cannot occur
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) return next();

    // If authenticating via cookie, require double-submit X-CSRF-Token header
    if (req.cookies?.[AUTH_COOKIE_NAME]) {
      const cookieCsrf = String(req.cookies?.[CSRF_COOKIE_NAME] || '');
      const headerCsrf = String(req.get('x-csrf-token') || '');
      const a = Buffer.from(cookieCsrf, 'utf8');
      const b = Buffer.from(headerCsrf, 'utf8');
      if (!cookieCsrf || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return res.status(403).json({
          error: 'Invalid or missing CSRF token',
          code: 'CSRF_INVALID',
        });
      }
    }
    next();
  };
}

export function createAuthMiddleware(dataService) {
  function requireAuth({ allowPasswordPending = false } = {}) {
    return async (req, res, next) => {
      try {
        const token = extractTokenFromRequest(req);
        if (!token) {
          return res.status(401).json({ error: 'Authentication required', code: 'UNAUTHORIZED' });
        }

        let decoded;
        try {
          decoded = verifyToken(token);
        } catch {
          return res.status(401).json({ error: 'Invalid or expired token', code: 'INVALID_TOKEN' });
        }

        if (decoded.role === 'manager') {
          req.user = {
            role: 'manager',
            email: decoded.email,
            name: decoded.name || env.managerName,
          };
          return next();
        }

        if (decoded.role === 'student') {
          const student = await dataService.getStudentByKey(decoded.key);
          if (!student) {
            return res.status(401).json({ error: 'Account no longer exists', code: 'UNAUTHORIZED' });
          }

          const mustChange = !student.passwordChanged;
          if (mustChange && !allowPasswordPending) {
            return res.status(403).json({
              error: 'Password change required before accessing portal',
              code: 'PASSWORD_CHANGE_REQUIRED',
            });
          }

          req.user = {
            role: 'student',
            key: student.key,
            internId: student.internId,
            name: student.name,
            track: student.track,
            trackCode: student.trackCode,
            mustChangePassword: mustChange,
          };
          return next();
        }

        return res.status(401).json({ error: 'Invalid token role', code: 'UNAUTHORIZED' });
      } catch (err) {
        return next(err);
      }
    };
  }

  function requireRole(...roles) {
    return (req, res, next) => {
      if (!req.user || !roles.includes(req.user.role)) {
        return res.status(403).json({ error: 'Forbidden: insufficient permissions', code: 'FORBIDDEN' });
      }
      next();
    };
  }

  return { requireAuth, requireRole };
}
