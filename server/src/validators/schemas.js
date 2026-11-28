import { z } from 'zod';

export const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'Identifier is required').max(150).optional(),
  internId: z.string().trim().min(1).max(150).optional(),
  email: z.string().trim().min(1).max(150).optional(),
  password: z.string().min(1, 'Password is required').max(200),
  role: z.enum(['student', 'manager']).optional(),
}).refine((v) => Boolean(v.identifier || v.internId || v.email), {
  message: 'Intern ID or email is required',
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().max(200).optional(),
  newPassword: z
    .string()
    .min(6, 'New password must be at least 6 characters')
    .max(128, 'Password too long'),
});

export const createStudentSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(120),
  internId: z.string().trim().min(3, 'Intern ID is required').max(60),
  phone: z.union([z.string(), z.number()]).transform((v) => String(v).trim()),
  email: z.string().trim().email('Invalid email format').max(150),
  track: z.enum(['Python Full Stack', 'MERN Stack']),
});

export const updateStudentSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  internId: z.string().trim().min(3).max(60).optional(),
  phone: z.union([z.string(), z.number()]).transform((v) => String(v).trim()).optional(),
  email: z.string().trim().email('Invalid email format').max(150).optional(),
  track: z.enum(['Python Full Stack', 'MERN Stack']).optional(),
  resetPassword: z.boolean().optional(),
});

export const bulkDeleteStudentsSchema = z.object({
  keys: z.array(z.number().int().positive()).min(1, 'Select at least one student'),
});

export const createSessionSchema = z.object({
  title: z.string().trim().min(2, 'Session title is required').max(160),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD'),
  startTime: z
    .string()
    .refine((v) => !v || /^\d{2}:\d{2}$/.test(v), 'Start time must be HH:MM')
    .optional()
    .default(''),
  durationMinutes: z.coerce.number().int().min(5).max(600).optional(),
  minMinutes: z.coerce.number().int().min(1).max(600).optional(),
  track: z.enum(['Python Full Stack', 'MERN Stack', 'Both']).optional().default('Python Full Stack'),
  webinarId: z.string().trim().max(120).optional().default(''),
});

export const updateSessionSchema = createSessionSchema.partial();

export const overrideAttendanceSchema = z.object({
  studentKey: z.coerce.number().int().positive(),
  status: z.enum(['PRESENT', 'ABSENT', 'PENDING_VERIFICATION']),
  minutes: z.coerce.number().min(0).max(600).optional(),
  reason: z.string().trim().min(2, 'Override reason is required (min 2 chars)').max(500),
});

export const createTaskSchema = z.object({
  title: z.string().trim().min(2, 'Task title is required').max(160),
  description: z.string().trim().min(2, 'Description is required').max(3000),
  deadline: z.string().refine((v) => !Number.isNaN(new Date(v).getTime()), 'Invalid deadline'),
  targetTrack: z.enum(['Python Full Stack', 'MERN Stack', 'Python', 'MERN', 'Both']).default('Python Full Stack'),
  assignedStudentKey: z.union([z.coerce.number().int().positive(), z.null(), z.literal('')]).optional(),
  createdAt: z.string().optional(),
  allowedType: z.enum(['pdf', 'image', 'either']).optional().default('either'),
  maxFileSizeMB: z.union([z.coerce.number().min(0.5).max(10), z.null(), z.literal('')]).optional(),
});

export const updateTaskSchema = createTaskSchema.partial();

export const bulkDeleteTasksSchema = z.object({
  mode: z.enum(['selected', 'yesterday', 'older_than_days']),
  taskIds: z.array(z.number().int().positive()).optional(),
  days: z.coerce.number().int().min(1).max(3650).optional(),
  track: z.enum(['Python Full Stack', 'MERN Stack', 'Python', 'MERN', 'All']).optional().default('All'),
});

export const reviewSubmissionSchema = z.object({
  status: z.enum(['reviewed', 'approved', 'rework', 'pending_review', 'pending']).optional().default('reviewed'),
  reviewerId: z.string().optional(),
  marks: z.union([z.number().min(0).max(100), z.null(), z.literal('')]).optional(),
  feedback: z.string().trim().max(300).optional().default(''),
});

export const reviewAllSchema = z.object({
  category: z.enum(['Python', 'MERN', 'All', 'Python Full Stack', 'MERN Stack']).optional().default('All'),
  taskId: z.union([z.coerce.number().int().positive(), z.null()]).optional(),
});

export const bulkApproveSchema = z.object({
  studentKeys: z.array(z.number().int().positive()).optional(),
  marks: z.union([z.number().min(0).max(100), z.null()]).optional(),
  feedback: z.string().trim().max(300).optional().default(''),
});

export const checkInCodeSchema = z.object({
  code: z.string().trim().min(3, 'Check-in code is required').max(24),
});

export const updateSettingsSchema = z.object({
  attendance: z
    .object({
      sessionMinutes: z.coerce.number().int().min(5).max(600).optional(),
      minMinutes: z.coerce.number().int().min(1).max(600).optional(),
      lowAttendanceThreshold: z.coerce.number().min(1).max(100).optional(),
      timezone: z.string().trim().min(2).max(80).optional(),
    })
    .optional(),
  storage: z
    .object({
      maxPdfMB: z.coerce.number().min(0.5).max(10).optional(),
      storageLimitMB: z.coerce.number().min(10).max(50000).optional(),
      storageWarningPct: z.coerce.number().min(10).max(99).optional(),
      autoCleanupEnabled: z.boolean().optional(),
      cleanupTaskDays: z.coerce.number().int().min(0).max(3650).optional(),
      cleanupReviewedDays: z.coerce.number().int().min(0).max(3650).optional(),
    })
    .optional(),
  webinarColumnMapping: z.record(z.string().max(120)).nullable().optional(),
});

export const archiveSchema = z.object({
  beforeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'beforeDate must be YYYY-MM-DD'),
});
