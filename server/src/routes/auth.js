import express from 'express';
import bcrypt from 'bcryptjs';
import { env } from '../config/env.js';
import { asyncHandler, validateBody } from '../middleware/errorHandler.js';
import { clearAuthCookie, createAuthMiddleware, setAuthCookie, signToken } from '../middleware/auth.js';
import { loginSchema, changePasswordSchema } from '../validators/schemas.js';
import { normalizeEmail, normalizeInternId, normalizePhone, phoneLast10, extractInternIdFromText } from '../utils/normalize.js';

export function createAuthRouter(dataService, { loginLimiter } = {}) {
  const router = express.Router();
  const { requireAuth } = createAuthMiddleware(dataService);

  const limiterMiddleware = loginLimiter || ((_req, _res, next) => next());

  router.post(
    '/login',
    limiterMiddleware,
    validateBody(loginSchema),
    asyncHandler(async (req, res) => {
      const rawIdentifier = (req.body.identifier || req.body.internId || req.body.email || '').trim();
      const { password, role } = req.body;
      const cleanPassword = (password || '').trim();
      const settings = await dataService.getSettings();

      const managerEmail = settings.manager?.email || env.managerEmail;
      const normInput = rawIdentifier.toLowerCase();
      const looksLikeManagerEmail =
        normalizeEmail(rawIdentifier) === normalizeEmail(managerEmail) ||
        ['manager', 'admin', 'manager@psk.local', 'admin@psk.local'].includes(normInput) ||
        (role === 'manager' && (normInput.includes('manager') || normInput.includes('admin') || normInput.includes('@') || normInput === ''));

      // Manager authentication
      if (role === 'manager' || (!role && looksLikeManagerEmail)) {
        if (!looksLikeManagerEmail && role !== 'manager') {
          return res.status(401).json({ error: 'Invalid credentials', code: 'INVALID_CREDENTIALS' });
        }

        let validManager = false;
        if (settings.manager?.passwordHash) {
          try {
            validManager = await bcrypt.compare(cleanPassword, settings.manager.passwordHash);
          } catch {
            validManager = false;
          }
        } else if (env.managerPassword) {
          validManager = cleanPassword === env.managerPassword;
        }

        if (!validManager) {
          return res.status(401).json({ error: 'Invalid credentials', code: 'INVALID_CREDENTIALS' });
        }

        const user = {
          role: 'manager',
          email: managerEmail,
          name: settings.manager?.name || env.managerName,
        };
        const token = signToken(user);
        setAuthCookie(res, token);
        return res.json({
          token,
          mustChangePassword: false,
          user,
        });
      }

      // Student authentication via Intern ID (never put Intern ID in URL paths)
      const normId = normalizeInternId(rawIdentifier);
      let student = await dataService.findStudentByInternId(normId);

      // Flexible matching for student login
      if (!student) {
        const extracted = extractInternIdFromText(rawIdentifier);
        if (extracted) {
          student = await dataService.findStudentByInternId(extracted);
        }
      }

      if (!student) {
        const slashMatch = rawIdentifier.match(/PSK\/INT\/(\d{4})\/(\d+)/i);
        if (slashMatch) {
          student = await dataService.findStudentByInternId(`PSK/INT/${slashMatch[1]}/#${Number(slashMatch[2])}`);
        }
      }

      if (!student) {
        const numMatch = rawIdentifier.match(/^#?(\d+)$/);
        if (numMatch) {
          const keyNum = parseInt(numMatch[1], 10);
          student = await dataService.getStudentByKey(keyNum);
          if (!student) {
            student = await dataService.findStudentByInternId(`PSK/INT/2026/#${keyNum}`);
          }
        }
      }

      if (!student && rawIdentifier.includes('@')) {
        const idx = await dataService.getStudentIndex();
        student = idx.byEmail.get(normalizeEmail(rawIdentifier)) || null;
      }

      if (!student) {
        const l10 = phoneLast10(rawIdentifier);
        if (l10) {
          const idx = await dataService.getStudentIndex();
          student = idx.byPhoneLast10.get(l10) || null;
        }
      }

      if (!student) {
        return res.status(401).json({ error: 'Invalid Intern ID or password', code: 'INVALID_CREDENTIALS' });
      }

      const rawStudent = await dataService.getStudentRawByKey(student.key);
      if (!rawStudent) {
        return res.status(401).json({ error: 'Invalid Intern ID or password', code: 'INVALID_CREDENTIALS' });
      }

      const normInputPhone = normalizePhone(cleanPassword);
      const matchesPhone =
        cleanPassword === rawStudent.p ||
        (normInputPhone && normInputPhone === rawStudent.p) ||
        (cleanPassword.length >= 10 && phoneLast10(cleanPassword) === phoneLast10(rawStudent.p));

      // First login: compare directly against phone number (do NOT bcrypt 1000 passwords at import)
      if (!rawStudent.pw) {
        if (!matchesPhone) {
          return res.status(401).json({ error: 'Invalid Intern ID or password', code: 'INVALID_CREDENTIALS' });
        }

        const tempToken = signToken(
          { role: 'student', key: student.key, mustChangePassword: true },
          '2h'
        );
        setAuthCookie(res, tempToken);

        return res.json({
          token: tempToken,
          mustChangePassword: true,
          user: {
            role: 'student',
            ...student,
          },
        });
      }

      // Subsequent logins: verify bcrypt hash
      let valid;
      try {
        valid = await bcrypt.compare(cleanPassword, rawStudent.pw);
      } catch {
        valid = false;
      }

      if (!valid) {
        return res.status(401).json({ error: 'Invalid Intern ID or password', code: 'INVALID_CREDENTIALS' });
      }

      const token = signToken({ role: 'student', key: student.key, mustChangePassword: false });
      setAuthCookie(res, token);
      return res.json({
        token,
        mustChangePassword: false,
        user: {
          role: 'student',
          ...student,
        },
      });
    })
  );

  router.post(
    '/change-password',
    requireAuth({ allowPasswordPending: true }),
    validateBody(changePasswordSchema),
    asyncHandler(async (req, res) => {
      const { currentPassword, newPassword } = req.body;

      if (req.user.role === 'manager') {
        if (!currentPassword) {
          return res.status(400).json({ error: 'Current password is required', code: 'CURRENT_PASSWORD_REQUIRED' });
        }
        const settings = await dataService.getSettings();
        const valid = settings.manager?.passwordHash
          ? await bcrypt.compare(currentPassword, settings.manager.passwordHash)
          : currentPassword === env.managerPassword;

        if (!valid) {
          return res.status(401).json({ error: 'Current password is incorrect', code: 'INVALID_CREDENTIALS' });
        }

        const hash = await bcrypt.hash(newPassword, 12);
        await dataService.updateSettings((s) => {
          s.manager = {
            email: s.manager?.email || env.managerEmail,
            name: s.manager?.name || env.managerName,
            passwordHash: hash,
          };
          return s;
        });

        return res.json({ message: 'Password updated successfully' });
      }

      // Student password change
      const rawStudent = await dataService.getStudentRawByKey(req.user.key);
      if (!rawStudent) {
        return res.status(404).json({ error: 'Student not found', code: 'NOT_FOUND' });
      }

      if (!rawStudent.pw) {
        // First-login mandatory password set: disallow keeping phone number as password
        const normNewPhone = normalizePhone(newPassword);
        if (newPassword.trim() === rawStudent.p || (normNewPhone && normNewPhone === rawStudent.p)) {
          return res.status(400).json({
            error: 'New password cannot be your phone number',
            code: 'WEAK_PASSWORD',
          });
        }
      } else {
        if (!currentPassword) {
          return res.status(400).json({ error: 'Current password is required', code: 'CURRENT_PASSWORD_REQUIRED' });
        }
        const matches = await bcrypt.compare(currentPassword, rawStudent.pw);
        if (!matches) {
          return res.status(401).json({ error: 'Current password is incorrect', code: 'INVALID_CREDENTIALS' });
        }
      }

      const hash = await bcrypt.hash(newPassword, 12);
      const updatedStudent = await dataService.updateStudent(req.user.key, { passwordHash: hash });
      const token = signToken({ role: 'student', key: updatedStudent.key, mustChangePassword: false });
      setAuthCookie(res, token);

      return res.json({
        message: 'Password updated successfully',
        token,
        mustChangePassword: false,
        user: {
          role: 'student',
          ...updatedStudent,
        },
      });
    })
  );

  router.post('/logout', (_req, res) => {
    clearAuthCookie(res);
    res.json({ ok: true });
  });

  router.get(
    '/me',
    requireAuth({ allowPasswordPending: true }),
    asyncHandler(async (req, res) => {
      const settings = await dataService.getSettings();
      if (req.user.role === 'manager') {
        return res.json({
          user: req.user,
          mustChangePassword: false,
          settings: settings.attendance,
        });
      }

      const student = await dataService.getStudentByKey(req.user.key);
      return res.json({
        user: { role: 'student', ...student },
        mustChangePassword: !student.passwordChanged,
        settings: settings.attendance,
      });
    })
  );

  return router;
}
