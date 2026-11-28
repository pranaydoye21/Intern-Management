import rateLimit from 'express-rate-limit';

export function createLoginLimiter() {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: 'Too many login attempts. Account locked for 15 minutes.',
      code: 'RATE_LIMITED',
    },
  });
}

export function createApiLimiter() {
  return rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: 'Too many API requests, please slow down.',
      code: 'RATE_LIMITED',
    },
  });
}

