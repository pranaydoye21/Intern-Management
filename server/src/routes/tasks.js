import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import { asyncHandler, validateBody } from '../middleware/errorHandler.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import {
  bulkApproveSchema,
  bulkDeleteTasksSchema,
  createTaskSchema,
  reviewAllSchema,
  reviewSubmissionSchema,
  updateTaskSchema,
} from '../validators/schemas.js';
import { hydrateSubmission } from '../storage/dataService.js';
import { processAndSaveSubmissionUpload, resolveSubmissionFile } from '../services/uploadService.js';
import { trackToCode } from '../utils/normalize.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024, files: 3 },
});

function matchesTrackTab(taskTargetTrackCode, trackTab) {
  if (!trackTab || trackTab === 'All' || trackTab === 'ALL') return true;
  const code = trackToCode(trackTab, { allowBoth: true });
  if (!code || code === 'BOTH') return true;
  return taskTargetTrackCode === code || taskTargetTrackCode === 'BOTH';
}

function matchesStrictTab(taskTargetTrackCode, trackTab) {
  if (!trackTab || trackTab === 'All' || trackTab === 'ALL') return true;
  const code = trackToCode(trackTab, { allowBoth: true });
  if (!code || code === 'BOTH') return true;
  // In Python tab: show Python tasks (+ Both); in MERN tab: show MERN tasks (+ Both)
  return taskTargetTrackCode === code || taskTargetTrackCode === 'BOTH';
}

export function createTasksRouter(dataService, socketHub = null) {
  const router = express.Router();
  const { requireAuth, requireRole } = createAuthMiddleware(dataService);

  router.use(requireAuth());

  // List tasks (strict track separation)
  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const { search = '', track = 'Python Full Stack', status = 'all', page = '1', limit = '25' } = req.query;
      const allTasks = await dataService.getAllTasks();

      if (req.user.role === 'student') {
        const studentKey = req.user.key;
        const trackCode = req.user.trackCode;
        const now = Date.now();

        const sorted = [...allTasks].sort((a, b) => new Date(a.deadline) - new Date(b.deadline));
        const matching = sorted.filter((t) => {
          if (t.assignedStudentKey && t.assignedStudentKey !== studentKey) return false;
          return t.targetTrackCode === trackCode || t.targetTrackCode === 'BOTH';
        });

        const enriched = await Promise.all(
          matching.map(async (task) => {
            const [subs, seenKeys] = await Promise.all([
              dataService.getSubmissions(task.id),
              dataService.getTaskSeenKeys(task.id),
            ]);
            const rawSub = subs.find((s) => s.s === studentKey);
            const sub = rawSub ? hydrateSubmission(rawSub) : null;
            const deadlineMs = new Date(task.deadline).getTime();
            const isPastDeadline = now > deadlineMs;
            const isLate = sub ? sub.submittedAt > deadlineMs : isPastDeadline;

            let viewStatus = 'pending';
            if (sub) {
              if (sub.status === 'approved' || sub.status === 'reviewed') viewStatus = 'approved';
              else if (sub.status === 'rework') viewStatus = 'rework';
              else viewStatus = 'submitted';
            }

            return {
              ...task,
              seenByMe: seenKeys.includes(studentKey),
              mySubmission: sub
                ? {
                    ...sub,
                    isLate: sub.submittedAt > deadlineMs,
                    canResubmit: !isPastDeadline,
                  }
                : null,
              viewStatus,
              isPastDeadline,
              isLate,
            };
          })
        );

        let filtered = enriched;
        if (status && status !== 'all') {
          if (status === 'reviewed') {
            filtered = filtered.filter((t) => t.viewStatus === 'approved' || t.viewStatus === 'rework');
          } else {
            filtered = filtered.filter((t) => t.viewStatus === status);
          }
        }
        if (search && String(search).trim()) {
          const q = String(search).trim().toLowerCase();
          filtered = filtered.filter(
            (t) => t.title.toLowerCase().includes(q) || t.description.toLowerCase().includes(q)
          );
        }

        const safeLimit = Math.min(2000, Math.max(1, Number(limit) || 25));
        const totalItems = filtered.length;
        const totalPages = Math.max(1, Math.ceil(totalItems / safeLimit));
        const safePage = Math.min(totalPages, Math.max(1, Number(page) || 1));
        const start = (safePage - 1) * safeLimit;

        return res.json({
          items: filtered.slice(start, start + safeLimit),
          counts: {
            total: enriched.length,
            pending: enriched.filter((t) => t.viewStatus === 'pending').length,
            submitted: enriched.filter((t) => t.viewStatus === 'submitted').length,
            reviewed: enriched.filter((t) => t.viewStatus === 'approved' || t.viewStatus === 'rework').length,
            approved: enriched.filter((t) => t.viewStatus === 'approved').length,
            rework: enriched.filter((t) => t.viewStatus === 'rework').length,
          },
          pagination: {
            page: safePage,
            limit: safeLimit,
            totalItems,
            totalPages,
          },
        });
      }

      // Manager list separated by active track tab
      const students = await dataService.getAllStudentsHydrated();
      const pyCount = students.filter((s) => s.trackCode === 'PY').length;
      const mernCount = students.filter((s) => s.trackCode === 'MERN').length;
      const now = Date.now();

      let filtered = allTasks.filter((t) => matchesTrackTab(t.targetTrackCode, track));
      if (search && String(search).trim()) {
        const q = String(search).trim().toLowerCase();
        filtered = filtered.filter(
          (t) => t.title.toLowerCase().includes(q) || t.description.toLowerCase().includes(q)
        );
      }

      filtered = [...filtered].sort((a, b) => b.createdAt - a.createdAt);

      const safeLimit = Math.min(2000, Math.max(1, Number(limit) || 25));
      const totalItems = filtered.length;
      const totalPages = Math.max(1, Math.ceil(totalItems / safeLimit));
      const safePage = Math.min(totalPages, Math.max(1, Number(page) || 1));
      const start = (safePage - 1) * safeLimit;
      const pageSlice = filtered.slice(start, start + safeLimit);

      const idx = await dataService.getStudentIndex();
      const activeTrackCode = trackToCode(track, { allowBoth: true });

      const items = await Promise.all(
        pageSlice.map(async (task) => {
          const [subs, seenKeys] = await Promise.all([
            dataService.getSubmissions(task.id),
            dataService.getTaskSeenKeys(task.id),
          ]);
          const fullTargetCount = task.assignedStudentKey
            ? idx.byKey.has(task.assignedStudentKey)
              ? 1
              : 0
            : task.targetTrackCode === 'BOTH'
              ? students.length
              : task.targetTrackCode === 'PY'
                ? pyCount
                : mernCount;
          const eligibleCount = task.assignedStudentKey
            ? fullTargetCount
            : activeTrackCode === 'PY'
              ? pyCount
              : activeTrackCode === 'MERN'
                ? mernCount
                : fullTargetCount;

          let submittedCount = 0;
          let pendingReviewCount = 0;
          let approvedCount = 0;
          let reworkCount = 0;
          let lateCount = 0;
          let totalSizeKB = 0;
          const deadlineMs = new Date(task.deadline).getTime();

          for (const sub of subs) {
            const st = idx.byKey.get(sub.s);
            if (!st) continue;
            if (task.assignedStudentKey && st.key !== task.assignedStudentKey) continue;
            if (task.targetTrackCode !== 'BOTH' && st.trackCode !== task.targetTrackCode) continue;
            if ((activeTrackCode === 'PY' || activeTrackCode === 'MERN') && st.trackCode !== activeTrackCode) {
              continue;
            }
            submittedCount += 1;
            if (sub.f && sub.z) totalSizeKB += sub.z;
            if (sub.st === 'S') pendingReviewCount += 1;
            if (sub.st === 'A') approvedCount += 1;
            if (sub.st === 'R') reworkCount += 1;
            if (sub.t > deadlineMs) lateCount += 1;
          }

          let seenCount = 0;
          for (const sk of seenKeys) {
            const st = idx.byKey.get(sk);
            if (!st) continue;
            if (task.assignedStudentKey && st.key !== task.assignedStudentKey) continue;
            if (task.targetTrackCode !== 'BOTH' && st.trackCode !== task.targetTrackCode) continue;
            if ((activeTrackCode === 'PY' || activeTrackCode === 'MERN') && st.trackCode !== activeTrackCode) {
              continue;
            }
            seenCount += 1;
          }

          return {
            ...task,
            isExpired: now > deadlineMs,
            deliveredCount: fullTargetCount,
            seenCount,
            stats: {
              eligibleCount,
              deliveredCount: fullTargetCount,
              seenCount,
              submittedCount,
              notSubmittedCount: Math.max(0, eligibleCount - submittedCount),
              pendingReviewCount,
              approvedCount,
              reworkCount,
              lateCount,
              totalSizeKB,
            },
          };
        })
      );

      res.json({
        items,
        pagination: {
          page: safePage,
          limit: safeLimit,
          totalItems,
          totalPages,
        },
      });
    })
  );

  // REVIEW ALL queue (strictly respects active track tab)
  router.get(
    '/review-queue',
    requireRole('manager'),
    asyncHandler(async (req, res) => {
      const { taskId, filter = 'pending', track = 'Python Full Stack' } = req.query;
      const allTasks = await dataService.getAllTasks();
      const idx = await dataService.getStudentIndex();
      const trackFilterCode = trackToCode(track, { allowBoth: true });

      const tasksToInspect = taskId
        ? allTasks.filter((t) => t.id === Number(taskId))
        : [...allTasks]
            .filter((t) => matchesStrictTab(t.targetTrackCode, track))
            .sort((a, b) => new Date(a.deadline) - new Date(b.deadline));

      const queue = [];
      for (const task of tasksToInspect) {
        const subs = await dataService.getSubmissions(task.id);
        const deadlineMs = new Date(task.deadline).getTime();
        for (const rawSub of subs) {
          const student = idx.byKey.get(rawSub.s);
          if (!student) continue;
          if (task.targetTrackCode !== 'BOTH' && student.trackCode !== task.targetTrackCode) continue;
          // Strict track enforcement: Python reviewers never see MERN files unless 'All' is selected
          if ((trackFilterCode === 'PY' || trackFilterCode === 'MERN') && student.trackCode !== trackFilterCode) {
            continue;
          }

          const sub = hydrateSubmission(rawSub);
          if (filter === 'pending' && sub.status !== 'submitted' && sub.status !== 'pending_review' && sub.statusCode !== 'S') continue;
          if (filter === 'rework' && sub.status !== 'rework') continue;

          queue.push({
            taskId: task.id,
            taskTitle: task.title,
            taskDeadline: task.deadline,
            taskTargetTrack: task.targetTrack,
            studentKey: student.key,
            internId: student.internId,
            studentName: student.name,
            studentEmail: student.email,
            studentTrack: student.track,
            fileName: sub.fileName,
            sizeKB: sub.sizeKB,
            fileCleaned: sub.fileCleaned,
            submittedAt: sub.submittedAt,
            status: sub.status,
            marks: sub.marks,
            feedback: sub.feedback,
            isLate: sub.submittedAt > deadlineMs,
          });
        }
      }

      res.json({
        total: queue.length,
        items: queue,
      });
    })
  );

  // Review All pending tasks in category or specific task
  router.post(
    '/review-all',
    requireRole('manager'),
    validateBody(reviewAllSchema),
    asyncHandler(async (req, res) => {
      const { category = 'All', taskId = null } = req.body;
      const result = await dataService.bulkReviewAll({
        category,
        taskId,
        reviewerId: req.user.name || req.user.email || 'Manager',
      });

      for (const t of result.affectedTasks) {
        socketHub?.emitTaskEvent('task:updated', t);
      }

      res.json({
        message: `Successfully reviewed ${result.reviewedCount} pending submissions`,
        reviewedCount: result.reviewedCount,
        tasksCount: result.tasksCount,
      });
    })
  );

  // Preview size + submissions to be freed before single or bulk task delete
  router.post(
    '/delete-preview',
    requireRole('manager'),
    validateBody(bulkDeleteTasksSchema),
    asyncHandler(async (req, res) => {
      const { mode, taskIds = [], days = 7, track = 'All' } = req.body;
      const allTasks = await dataService.getAllTasks();
      const targetCode =
        track === 'Python' || track === 'Python Full Stack'
          ? 'PY'
          : track === 'MERN' || track === 'MERN Stack'
            ? 'MERN'
            : null;

      const settings = await dataService.getSettings();
      const tz = settings.attendance?.timezone || 'Asia/Calcutta';
      const yesterdayDateStr = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date(Date.now() - 86400000));

      const now = Date.now();
      const cutoffMs = now - Number(days || 7) * 86400000;

      const targets = allTasks.filter((t) => {
        if (targetCode && t.targetTrackCode !== targetCode) return false;
        if (mode === 'selected') return taskIds.includes(t.id);
        if (mode === 'yesterday') {
          // Use task creation date in application timezone
          const taskCreatedDay = new Intl.DateTimeFormat('en-CA', {
            timeZone: tz,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
          }).format(new Date(t.createdAt));
          return taskCreatedDay === yesterdayDateStr;
        }
        if (mode === 'older_than_days') {
          return new Date(t.deadline).getTime() < cutoffMs;
        }
        return false;
      });

      let submissionsCount = 0;
      let totalBytes = 0;
      const taskSummaries = [];

      for (const t of targets) {
        const subs = await dataService.getSubmissions(t.id);
        submissionsCount += subs.length;
        const dir = dataService.uploadsTaskDir(t.id);
        const files = await fs.readdir(dir).catch(() => []);
        let taskBytes = 0;
        for (const f of files) {
          const st = await fs.stat(path.join(dir, f)).catch(() => null);
          if (st) taskBytes += st.size;
        }
        const subFileStat = await fs
          .stat(dataService.store.resolvePath(`submissions/${t.id}.json`))
          .catch(() => null);
        if (subFileStat) taskBytes += subFileStat.size;
        totalBytes += taskBytes;
        taskSummaries.push({
          id: t.id,
          title: t.title,
          targetTrack: t.targetTrack,
          submissionsCount: subs.length,
          sizeMB: Number((taskBytes / (1024 * 1024)).toFixed(2)),
        });
      }

      res.json({
        count: targets.length,
        targetCount: targets.length,
        tasks: taskSummaries,
        taskSummaries,
        submissionsCount,
        totalBytes,
        totalMB: Number((totalBytes / (1024 * 1024)).toFixed(2)),
      });
    })
  );

  // Bulk delete tasks (yesterday / older than N days / selected) respecting active track
  router.post(
    '/bulk-delete',
    requireRole('manager'),
    validateBody(bulkDeleteTasksSchema),
    asyncHandler(async (req, res) => {
      const { mode, taskIds = [], days = 7, track = 'All' } = req.body;
      const allTasks = await dataService.getAllTasks();
      const targetCode =
        track === 'Python' || track === 'Python Full Stack'
          ? 'PY'
          : track === 'MERN' || track === 'MERN Stack'
            ? 'MERN'
            : null;

      const settings = await dataService.getSettings();
      const tz = settings.attendance?.timezone || 'Asia/Calcutta';
      const yesterdayDateStr = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date(Date.now() - 86400000));

      const now = Date.now();
      const cutoffMs = now - Number(days || 7) * 86400000;

      const targetIds = allTasks
        .filter((t) => {
          if (targetCode && t.targetTrackCode !== targetCode) return false;
          if (mode === 'selected') return taskIds.includes(t.id);
          if (mode === 'yesterday') {
            const taskCreatedDay = new Intl.DateTimeFormat('en-CA', {
              timeZone: tz,
              year: 'numeric',
              month: '2-digit',
              day: '2-digit',
            }).format(new Date(t.createdAt));
            return taskCreatedDay === yesterdayDateStr;
          }
          if (mode === 'older_than_days') return new Date(t.deadline).getTime() < cutoffMs;
          return false;
        })
        .map((t) => t.id);

      if (targetIds.length === 0) {
        return res.json({ deletedCount: 0, submissionsRemoved: 0, freedBytes: 0, freedMB: 0 });
      }

      const result = await dataService.deleteTasksCompletely(targetIds);
      for (const t of result.deletedTasks) {
        socketHub?.emitTaskEvent('task:deleted', t);
      }

      res.json({
        deletedCount: result.deletedTasks.length,
        submissionsRemoved: result.submissionsRemoved,
        freedBytes: result.freedBytes,
        freedMB: result.freedMB,
      });
    })
  );

  // Create task (Manager)
  router.post(
    '/',
    requireRole('manager'),
    validateBody(createTaskSchema),
    asyncHandler(async (req, res) => {
      const task = await dataService.createTask({
        ...req.body,
        maxFileSizeMB: req.body.maxFileSizeMB === '' ? null : req.body.maxFileSizeMB,
      });

      const { allowedType, maxFileSizeMB } = task;
      void allowedType;
      void maxFileSizeMB;
      const students = await dataService.getAllStudentsHydrated();
      const totalEligible = task.assignedStudentKey
        ? students.some((s) => s.key === task.assignedStudentKey)
          ? 1
          : 0
        : task.targetTrackCode === 'BOTH'
          ? students.length
          : students.filter((s) => s.trackCode === task.targetTrackCode).length;

      socketHub?.emitTaskEvent('task:created', task);
      res.status(201).json({ task, deliveredCount: totalEligible });
    })
  );

  // Update task (Manager)
  router.put(
    '/:taskId',
    requireRole('manager'),
    validateBody(updateTaskSchema),
    asyncHandler(async (req, res) => {
      const task = await dataService.updateTask(req.params.taskId, req.body);
      socketHub?.emitTaskEvent('task:updated', task);
      res.json({ task });
    })
  );

  // Delete single task completely (tasks.json + submissions/<id>.json + uploads/<id>/ + real-time push)
  router.delete(
    '/:taskId',
    requireRole('manager'),
    asyncHandler(async (req, res) => {
      const task = await dataService.getTaskById(req.params.taskId);
      if (!task) {
        return res.status(404).json({ error: 'Task not found', code: 'NOT_FOUND' });
      }
      const result = await dataService.deleteTasksCompletely([task.id]);
      socketHub?.emitTaskEvent('task:deleted', task);
      res.json({
        deleted: true,
        submissionsRemoved: result.submissionsRemoved,
        freedBytes: result.freedBytes,
        freedMB: result.freedMB,
      });
    })
  );

  // Per-task submissions list (strictly filterable by track tab)
  router.get(
    '/:taskId/submissions',
    requireRole('manager'),
    asyncHandler(async (req, res) => {
      const task = await dataService.getTaskById(req.params.taskId);
      if (!task) {
        return res.status(404).json({ error: 'Task not found', code: 'NOT_FOUND' });
      }

      const {
        status = 'all',
        track = 'All',
        search = '',
        page = '1',
        limit = '25',
      } = req.query;

      const students = await dataService.getAllStudentsHydrated();
      const filterCode = trackToCode(track, { allowBoth: true });
      const eligible = students.filter((s) => {
        if (task.targetTrackCode !== 'BOTH' && s.trackCode !== task.targetTrackCode) return false;
        if ((filterCode === 'PY' || filterCode === 'MERN') && s.trackCode !== filterCode) return false;
        return true;
      });

      const rawSubs = await dataService.getSubmissions(task.id);
      const subMap = new Map(rawSubs.map((s) => [s.s, hydrateSubmission(s)]));
      const deadlineMs = new Date(task.deadline).getTime();

      const summary = {
        eligibleCount: eligible.length,
        submittedCount: 0,
        notSubmittedCount: 0,
        pendingReviewCount: 0,
        approvedCount: 0,
        reworkCount: 0,
        lateCount: 0,
      };

      const rows = eligible.map((st) => {
        const sub = subMap.get(st.key) || null;
        const isLate = sub ? sub.submittedAt > deadlineMs : false;
        if (sub) {
          summary.submittedCount += 1;
          if (sub.status === 'submitted') summary.pendingReviewCount += 1;
          if (sub.status === 'approved') summary.approvedCount += 1;
          if (sub.status === 'rework') summary.reworkCount += 1;
          if (isLate) summary.lateCount += 1;
        } else {
          summary.notSubmittedCount += 1;
        }

        return {
          studentKey: st.key,
          internId: st.internId,
          name: st.name,
          email: st.email,
          track: st.track,
          submitted: Boolean(sub),
          submissionStatus: sub ? sub.status : 'not_submitted',
          submittedAt: sub ? sub.submittedAt : null,
          fileName: sub ? sub.fileName : '',
          sizeKB: sub ? sub.sizeKB : 0,
          fileCleaned: sub ? sub.fileCleaned : false,
          marks: sub ? sub.marks : null,
          feedback: sub ? sub.feedback : '',
          isLate,
        };
      });

      let filtered = rows;
      if (status && status !== 'all') {
        if (status === 'submitted') filtered = filtered.filter((r) => r.submitted);
        else if (status === 'not_submitted') filtered = filtered.filter((r) => !r.submitted);
        else if (status === 'pending_review') filtered = filtered.filter((r) => r.submissionStatus === 'submitted');
        else if (status === 'approved') filtered = filtered.filter((r) => r.submissionStatus === 'approved');
        else if (status === 'rework') filtered = filtered.filter((r) => r.submissionStatus === 'rework');
        else if (status === 'late') filtered = filtered.filter((r) => r.isLate);
      }
      if (search && String(search).trim()) {
        const q = String(search).trim().toLowerCase();
        filtered = filtered.filter(
          (r) =>
            r.name.toLowerCase().includes(q) ||
            r.internId.toLowerCase().includes(q) ||
            r.email.toLowerCase().includes(q)
        );
      }

      const safeLimit = Math.min(2000, Math.max(1, Number(limit) || 25));
      const totalItems = filtered.length;
      const totalPages = Math.max(1, Math.ceil(totalItems / safeLimit));
      const safePage = Math.min(totalPages, Math.max(1, Number(page) || 1));
      const start = (safePage - 1) * safeLimit;

      res.json({
        task,
        summary,
        items: filtered.slice(start, start + safeLimit),
        pagination: {
          page: safePage,
          limit: safeLimit,
          totalItems,
          totalPages,
        },
      });
    })
  );

  // Student marks a task as opened/seen ("Seen by M" tracking)
  router.post(
    '/:taskId/seen',
    requireRole('student'),
    asyncHandler(async (req, res) => {
      const taskId = Number(req.params.taskId);
      if (!Number.isInteger(taskId) || taskId <= 0) {
        return res.status(400).json({ error: 'Invalid taskId', code: 'INVALID_ID' });
      }
      const task = await dataService.getTaskById(taskId);
      if (!task) {
        return res.status(404).json({ error: 'Task not found', code: 'NOT_FOUND' });
      }
      if (task.assignedStudentKey && task.assignedStudentKey !== req.user.key) {
        return res.status(403).json({ error: 'Task is not assigned to you', code: 'FORBIDDEN' });
      }
      if (task.targetTrackCode !== 'BOTH' && task.targetTrackCode !== req.user.trackCode) {
        return res.status(403).json({ error: 'Task is not assigned to your track', code: 'FORBIDDEN' });
      }
      const { seenCount, newlySeen } = await dataService.markTaskSeen(task.id, req.user.key);
      if (newlySeen) {
        socketHub?.emitToManagers('task:seen', { taskId: task.id, seenCount });
      }
      res.json({ ok: true, seenCount });
    })
  );

  // Student submission = FILE UPLOAD ONLY (PDF or up to 3 compressed images merged to PDF)
  router.post(
    '/:taskId/submit',
    requireRole('student'),
    upload.array('files', 3),
    asyncHandler(async (req, res) => {
      const task = await dataService.getTaskById(req.params.taskId);
      if (!task) {
        return res.status(404).json({ error: 'Task not found', code: 'NOT_FOUND' });
      }
      if (task.assignedStudentKey && task.assignedStudentKey !== req.user.key) {
        return res.status(403).json({ error: 'Task is not assigned to you', code: 'FORBIDDEN' });
      }
      if (task.targetTrackCode !== 'BOTH' && task.targetTrackCode !== req.user.trackCode) {
        return res.status(403).json({ error: 'Task is not assigned to your track', code: 'FORBIDDEN' });
      }

      await dataService.markTaskSeen(task.id, req.user.key);

      // Enforce deadline check for re-uploads BEFORE writing file to disk
      const existingSub = await dataService.getStudentSubmission(task.id, req.user.key);
      if (existingSub && Date.now() > new Date(task.deadline).getTime()) {
        return res.status(400).json({
          error: 'Deadline has passed; re-upload is closed.',
          code: 'DEADLINE_PASSED',
        });
      }

      const { fileName, sizeKB } = await processAndSaveSubmissionUpload(dataService, {
        task,
        studentKey: req.user.key,
        files: req.files,
      });

      const submission = await dataService.upsertFileSubmission(task.id, req.user.key, {
        fileName,
        sizeKB,
        deadlineIso: task.deadline,
      });

      socketHub?.emitToManagers('submission:created', {
        taskId: task.id,
        studentKey: req.user.key,
        submission,
      });

      res.json({ submission });
    })
  );

  // Authenticated file serving ONLY (manager can view any; student can view ONLY their own)
  router.get(
    '/:taskId/files/:studentKey',
    asyncHandler(async (req, res) => {
      const taskId = Number(req.params.taskId);
      const studentKey = Number(req.params.studentKey);
      if (!Number.isInteger(taskId) || taskId <= 0 || !Number.isInteger(studentKey) || studentKey <= 0) {
        return res.status(400).json({ error: 'Invalid numeric task or student identifier', code: 'INVALID_ID' });
      }

      if (req.user.role === 'student' && req.user.key !== studentKey) {
        return res.status(403).json({ error: 'You can only access your own uploaded file', code: 'FORBIDDEN' });
      }

      const { absPath, contentType, fileName } = await resolveSubmissionFile(
        dataService,
        taskId,
        studentKey
      );
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Disposition', `inline; filename="${fileName}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.sendFile(absPath);
    })
  );

  // Manager reviews one student submission
  router.post(
    '/:taskId/submissions/:studentKey/review',
    requireRole('manager'),
    validateBody(reviewSubmissionSchema),
    asyncHandler(async (req, res) => {
      const task = await dataService.getTaskById(req.params.taskId);
      if (!task) {
        return res.status(404).json({ error: 'Task not found', code: 'NOT_FOUND' });
      }

      const studentKey = Number(req.params.studentKey);
      const submission = await dataService.reviewSubmission(task.id, studentKey, req.body);

      socketHub?.emitToStudent(studentKey, 'submission:reviewed', {
        taskId: task.id,
        taskTitle: task.title,
        submission,
      });

      res.json({ submission });
    })
  );

  // Manager bulk approves submissions on a task
  router.post(
    '/:taskId/bulk-approve',
    requireRole('manager'),
    validateBody(bulkApproveSchema),
    asyncHandler(async (req, res) => {
      const task = await dataService.getTaskById(req.params.taskId);
      if (!task) {
        return res.status(404).json({ error: 'Task not found', code: 'NOT_FOUND' });
      }

      const approvedCount = await dataService.bulkApproveSubmissions(task.id, req.body);
      socketHub?.emitTaskEvent('task:updated', task);

      res.json({ approvedCount });
    })
  );

  return router;
}
