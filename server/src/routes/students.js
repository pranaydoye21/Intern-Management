import express from 'express';
import multer from 'multer';
import ExcelJS from 'exceljs';
import { asyncHandler, validateBody } from '../middleware/errorHandler.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import {
  bulkDeleteStudentsSchema,
  createStudentSchema,
  updateStudentSchema,
} from '../validators/schemas.js';
import { StudentImportService } from '../services/studentImport.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

export function createStudentsRouter(dataService) {
  const router = express.Router();
  const { requireAuth, requireRole } = createAuthMiddleware(dataService);
  const importService = new StudentImportService(dataService);

  router.use(requireAuth(), requireRole('manager'));

  // Server-side search, track filter, pagination
  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const {
        search = '',
        track = 'All',
        page = '1',
        limit = '25',
        sortBy = 'key',
        sortDir = 'asc',
      } = req.query;

      let items = await dataService.getAllStudentsHydrated();

      if (track && track !== 'All' && track !== 'Both') {
        const up = String(track).toUpperCase();
        items = items.filter(
          (s) => s.track === track || s.trackCode === up
        );
      }

      if (search && String(search).trim()) {
        const q = String(search).trim().toLowerCase();
        items = items.filter(
          (s) =>
            s.name.toLowerCase().includes(q) ||
            s.internId.toLowerCase().includes(q) ||
            s.email.toLowerCase().includes(q) ||
            s.phone.includes(q)
        );
      }

      const dir = sortDir === 'desc' ? -1 : 1;
      const validSorts = new Set(['key', 'name', 'internId', 'track', 'createdAt']);
      const field = validSorts.has(sortBy) ? sortBy : 'key';
      const sorted = [...items].sort((a, b) => {
        if (field === 'key' || field === 'createdAt') {
          return (a[field] - b[field]) * dir;
        }
        return String(a[field]).localeCompare(String(b[field])) * dir;
      });

      const safeLimit = Math.min(5000, Math.max(1, Number(limit) || 25));
      const totalItems = sorted.length;
      const totalPages = Math.max(1, Math.ceil(totalItems / safeLimit));
      const safePage = Math.min(totalPages, Math.max(1, Number(page) || 1));
      const start = (safePage - 1) * safeLimit;

      res.json({
        items: sorted.slice(start, start + safeLimit),
        pagination: {
          page: safePage,
          limit: safeLimit,
          totalItems,
          totalPages,
        },
      });
    })
  );

  // Lightweight list for searchable dropdowns (e.g. Unmatched participant mapping)
  router.get(
    '/lookup',
    asyncHandler(async (req, res) => {
      const q = String(req.query.q || '').trim().toLowerCase();
      let items = await dataService.getAllStudentsHydrated();
      if (q) {
        items = items.filter(
          (s) =>
            s.name.toLowerCase().includes(q) ||
            s.internId.toLowerCase().includes(q) ||
            s.email.toLowerCase().includes(q)
        );
      }
      res.json({
        items: items.slice(0, 5000).map((s) => ({
          key: s.key,
          internId: s.internId,
          name: s.name,
          email: s.email,
          track: s.track,
        })),
      });
    })
  );

  router.post(
    '/',
    validateBody(createStudentSchema),
    asyncHandler(async (req, res) => {
      const student = await dataService.createStudent(req.body);
      res.status(201).json({ student });
    })
  );

  router.put(
    '/:key',
    validateBody(updateStudentSchema),
    asyncHandler(async (req, res) => {
      const key = Number(req.params.key);
      if (!Number.isInteger(key) || key <= 0) {
        return res.status(400).json({ error: 'Invalid numeric student key', code: 'INVALID_KEY' });
      }
      const student = await dataService.updateStudent(key, req.body);
      res.json({ student });
    })
  );

  router.delete(
    '/:key',
    asyncHandler(async (req, res) => {
      const key = Number(req.params.key);
      if (!Number.isInteger(key) || key <= 0) {
        return res.status(400).json({ error: 'Invalid numeric student key', code: 'INVALID_KEY' });
      }
      const deletedCount = await dataService.deleteStudents([key]);
      if (deletedCount === 0) {
        return res.status(404).json({ error: 'Student not found', code: 'NOT_FOUND' });
      }
      res.json({ deletedCount });
    })
  );

  router.post(
    '/bulk-delete',
    validateBody(bulkDeleteStudentsSchema),
    asyncHandler(async (req, res) => {
      const deletedCount = await dataService.deleteStudents(req.body.keys);
      res.json({ deletedCount });
    })
  );

  // Excel/CSV import preview (paginated) + confirm
  router.post(
    '/import/preview',
    upload.single('file'),
    asyncHandler(async (req, res) => {
      if (!req.file) {
        return res.status(400).json({ error: 'Please upload a .xlsx or .csv file', code: 'NO_FILE' });
      }
      const defaultTrack = req.body?.targetTrack || req.query?.track || null;
      const preview = await importService.createPreview(req.file.buffer, req.file.originalname, defaultTrack);
      res.json(preview);
    })
  );

  // Official Sample Template Download with the exact 14 columns
  router.get(
    '/import/sample',
    asyncHandler(async (req, res) => {
      const { track = 'Python Full Stack' } = req.query;
      const techName = String(track).toUpperCase().includes('MERN') ? 'MERN Stack' : 'Python Full Stack';
      const sampleRows = [
        {
          'Sr. No.': 1,
          'Intern ID': 'PSK/INT/2026/#101',
          'Candidate Name': 'Aarav Sharma',
          'Gender': 'Male',
          'Email': 'aarav.sharma@example.com',
          'Mobile': '9876500101',
          'Technology': techName,
          'Registration Date': '2026-01-15',
          'Internship Start Date': '2026-02-01',
          'Internship End Date': '2026-05-01',
          'Internship Status': 'Active',
          'Registration Source': 'College Drive',
          'Offer Letter Status': 'Issued',
          'Certificate Status': 'Pending',
        },
        {
          'Sr. No.': 2,
          'Intern ID': 'PSK/INT/2026/#102',
          'Candidate Name': 'Diya Patel',
          'Gender': 'Female',
          'Email': 'diya.patel@example.com',
          'Mobile': '9876500102',
          'Technology': techName,
          'Registration Date': '2026-01-16',
          'Internship Start Date': '2026-02-01',
          'Internship End Date': '2026-05-01',
          'Internship Status': 'Active',
          'Registration Source': 'Website Form',
          'Offer Letter Status': 'Issued',
          'Certificate Status': 'Pending',
        },
        {
          'Sr. No.': 3,
          'Intern ID': 'PSK/INT/2026/#103',
          'Candidate Name': 'Rohan Gupta',
          'Gender': 'Male',
          'Email': 'rohan.gupta@example.com',
          'Mobile': '9876500103',
          'Technology': techName,
          'Registration Date': '2026-01-18',
          'Internship Start Date': '2026-02-01',
          'Internship End Date': '2026-05-01',
          'Internship Status': 'Active',
          'Registration Source': 'LinkedIn',
          'Offer Letter Status': 'Issued',
          'Certificate Status': 'Pending',
        },
      ];

      const workbook = new ExcelJS.Workbook();
      const ws = workbook.addWorksheet('Interns');
      const headers = Object.keys(sampleRows[0]);
      ws.columns = headers.map((h) => ({ header: h, key: h, width: Math.max(h.length + 4, 16) }));
      for (const row of sampleRows) {
        ws.addRow(row);
      }
      ws.getRow(1).font = { bold: true };
      const buf = Buffer.from(await workbook.xlsx.writeBuffer());

      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="sample_interns_${techName.includes('MERN') ? 'mern' : 'python'}.xlsx"`
      );
      res.send(buf);
    })
  );

  router.get(
    '/import/preview/:previewId',
    asyncHandler(async (req, res) => {
      const { page = '1', limit = '50', filter = 'all', search = '' } = req.query;
      const result = importService.getPreviewPage(req.params.previewId, {
        page: Number(page),
        limit: Number(limit),
        filter,
        search,
      });
      res.json(result);
    })
  );

  router.post(
    '/import/confirm',
    asyncHandler(async (req, res) => {
      const { previewId } = req.body || {};
      if (!previewId) {
        return res.status(400).json({ error: 'previewId is required', code: 'MISSING_PREVIEW_ID' });
      }
      const result = await importService.confirmPreview(previewId);
      res.status(201).json(result);
    })
  );

  return router;
}
