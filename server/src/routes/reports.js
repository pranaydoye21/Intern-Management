import express from 'express';
import { asyncHandler } from '../middleware/errorHandler.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import {
  getManagerDashboardSummary,
  getStudentWiseAttendance,
} from '../services/reportService.js';
import {
  exportAttendanceReport,
  exportTasksReport,
  exportStudentsReport,
} from '../services/exportService.js';

export function createReportsRouter(dataService) {
  const router = express.Router();
  const { requireAuth, requireRole } = createAuthMiddleware(dataService);

  router.use(requireAuth(), requireRole('manager'));

  router.get(
    '/dashboard',
    asyncHandler(async (req, res) => {
      const { track = 'All', startDate = '', endDate = '' } = req.query;
      const summary = await getManagerDashboardSummary(dataService, { track, startDate, endDate });
      res.json(summary);
    })
  );

  router.get(
    '/students',
    asyncHandler(async (req, res) => {
      const {
        track = 'All',
        search = '',
        startDate = '',
        endDate = '',
        lowOnly = 'false',
        page = '1',
        limit = '25',
      } = req.query;

      const report = await getStudentWiseAttendance(dataService, {
        track,
        search,
        startDate,
        endDate,
        lowOnly,
        page: Number(page),
        limit: Number(limit),
      });
      res.json(report);
    })
  );

  const exportStudentsAttendanceHandler = asyncHandler(async (req, res) => {
    const { sessionId = '', track = 'All', startDate = '', endDate = '', format = 'xlsx' } = req.query;
    const fmt = format === 'csv' ? 'csv' : 'xlsx';
    const file = await exportAttendanceReport(dataService, {
      sessionId: sessionId ? Number(sessionId) : null,
      track,
      startDate,
      endDate,
      format: fmt,
    });

    const filename = sessionId
      ? `attendance-session-${sessionId}.${file.ext}`
      : `attendance-summary.${file.ext}`;

    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(file.buffer);
  });

  router.get('/export/attendance', exportStudentsAttendanceHandler);
  router.get('/export/students-attendance', exportStudentsAttendanceHandler);

  router.get(
    '/export/tasks',
    asyncHandler(async (req, res) => {
      const { taskId = '', track = 'All', format = 'xlsx' } = req.query;
      const fmt = format === 'csv' ? 'csv' : 'xlsx';
      const file = await exportTasksReport(dataService, {
        taskId: taskId ? Number(taskId) : null,
        track,
        format: fmt,
      });

      const filename = taskId ? `task-${taskId}-report.${file.ext}` : `tasks-report.${file.ext}`;
      res.setHeader('Content-Type', file.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(file.buffer);
    })
  );

  router.get(
    '/export/students',
    asyncHandler(async (req, res) => {
      const { track = 'All', search = '', format = 'xlsx' } = req.query;
      const fmt = format === 'csv' ? 'csv' : 'xlsx';
      const file = await exportStudentsReport(dataService, {
        track,
        search,
        format: fmt,
      });

      const trackSlug = track && track !== 'All' ? track.toLowerCase().replace(/[^a-z0-9]/g, '-') : 'all-tracks';
      const filename = `interns-${trackSlug}.${file.ext}`;
      res.setHeader('Content-Type', file.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(file.buffer);
    })
  );

  return router;
}
