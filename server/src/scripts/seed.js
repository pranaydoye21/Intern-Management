import bcrypt from 'bcryptjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { env } from '../config/env.js';
import { dataService } from '../storage/dataService.js';
import { logger } from '../utils/logger.js';

export const SAMPLE_STUDENTS = [
  { name: 'Aarav Sharma', internId: 'PSK/INT/2026/#1', phone: '9876500001', email: 'aarav.sharma@example.com', track: 'Python Full Stack' },
  { name: 'Priya Nair', internId: 'PSK/INT/2026/#2', phone: '9876500002', email: 'priya.nair@example.com', track: 'MERN Stack' },
  { name: 'Rohan Verma', internId: 'PSK/INT/2026/#3', phone: '9876500003', email: 'rohan.verma@example.com', track: 'Python Full Stack' },
  { name: 'Ananya Iyer', internId: 'PSK/INT/2026/#4', phone: '9876500004', email: 'ananya.iyer@example.com', track: 'MERN Stack' },
  { name: 'Vikram Patel', internId: 'PSK/INT/2026/#5', phone: '9876500005', email: 'vikram.patel@example.com', track: 'Python Full Stack' },
  { name: 'Sneha Reddy', internId: 'PSK/INT/2026/#6', phone: '9876500006', email: 'sneha.reddy@example.com', track: 'MERN Stack' },
  { name: 'Karthik Raj', internId: 'PSK/INT/2026/#7', phone: '9876500007', email: 'karthik.raj@example.com', track: 'Python Full Stack' },
  { name: 'Meera Krishnan', internId: 'PSK/INT/2026/#8', phone: '9876500008', email: 'meera.krishnan@example.com', track: 'MERN Stack' },
  { name: 'Aditya Joshi', internId: 'PSK/INT/2026/#9', phone: '9876500009', email: 'aditya.joshi@example.com', track: 'Python Full Stack' },
  { name: 'Divya Kulkarni', internId: 'PSK/INT/2026/#10', phone: '9876500010', email: 'divya.kulkarni@example.com', track: 'MERN Stack' },
  { name: 'Siddharth Gupta', internId: 'PSK/INT/2026/#11', phone: '9876500011', email: 'siddharth.gupta@example.com', track: 'Python Full Stack' },
  { name: 'Neha Deshmukh', internId: 'PSK/INT/2026/#12', phone: '9876500012', email: 'neha.deshmukh@example.com', track: 'MERN Stack' },
  { name: 'Arjun Malhotra', internId: 'PSK/INT/2026/#13', phone: '9876500013', email: 'arjun.malhotra@example.com', track: 'Python Full Stack' },
  { name: 'Kavya Menon', internId: 'PSK/INT/2026/#14', phone: '9876500014', email: 'kavya.menon@example.com', track: 'MERN Stack' },
  { name: 'Rahul Chatterjee', internId: 'PSK/INT/2026/#15', phone: '9876500015', email: 'rahul.chatterjee@example.com', track: 'Python Full Stack' },
  { name: 'Pooja Bhatia', internId: 'PSK/INT/2026/#16', phone: '9876500016', email: 'pooja.bhatia@example.com', track: 'MERN Stack' },
  { name: 'Nikhil Rao', internId: 'PSK/INT/2026/#17', phone: '9876500017', email: 'nikhil.rao@example.com', track: 'Python Full Stack' },
  { name: 'Ishita Banerjee', internId: 'PSK/INT/2026/#18', phone: '9876500018', email: 'ishita.banerjee@example.com', track: 'MERN Stack' },
  { name: 'Manish Tiwari', internId: 'PSK/INT/2026/#19', phone: '9876500019', email: 'manish.tiwari@example.com', track: 'Python Full Stack' },
  { name: 'Riya Kapoor', internId: 'PSK/INT/2026/#20', phone: '9876500020', email: 'riya.kapoor@example.com', track: 'MERN Stack' },
];

async function makeSamplePdfBuffer(title, studentName, internId) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 420]);
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const body = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText('PSK Intern Submission Sample', { x: 48, y: 360, size: 18, font });
  page.drawText(`Task: ${title}`, { x: 48, y: 320, size: 12, font: body });
  page.drawText(`Intern: ${studentName} (${internId})`, { x: 48, y: 295, size: 12, font: body });
  page.drawText('Completed module architecture diagram and API documentation.', {
    x: 48,
    y: 255,
    size: 11,
    font: body,
  });
  return Buffer.from(await doc.save({ useObjectStreams: true }));
}

export async function runSeed(targetDs = dataService, { forceReset = false } = {}) {
  await targetDs.init();

  if (forceReset) {
    await targetDs.store.write('students.json', { nextKey: 1, items: [] });
    await targetDs.store.write('sessions.json', { nextId: 1, items: [] });
    await targetDs.store.write('tasks.json', { nextId: 1, items: [] });
    await targetDs.store.write('aliases.json', { byEmail: {}, byName: {}, ignored: { byEmail: {}, byName: {} } });
    await fs.rm(path.join(targetDs.store.baseDir, 'attendance'), { recursive: true, force: true }).catch(() => {});
    await fs.rm(path.join(targetDs.store.baseDir, 'submissions'), { recursive: true, force: true }).catch(() => {});
    await fs.rm(path.join(targetDs.store.baseDir, 'uploads'), { recursive: true, force: true }).catch(() => {});
    await targetDs.store.ensureDirs();
    targetDs.store.clearCache();
    targetDs.invalidateStudentIndex();
  }

  // 1. Seed manager credentials from .env
  const managerHash = await bcrypt.hash(env.managerPassword, 12);
  await targetDs.updateSettings((s) => {
    s.manager = {
      email: env.managerEmail,
      name: env.managerName,
      passwordHash: managerHash,
    };
    return s;
  });

  // 2. Seed 20 sample students (10 Python Full Stack, 10 MERN Stack) without bcrypting student passwords
  const existingStudents = await targetDs.getAllStudentsHydrated();
  let insertedStudents = [];
  if (existingStudents.length === 0) {
    insertedStudents = await targetDs.bulkInsertStudents(SAMPLE_STUDENTS);
  }

  // 3. Seed 1 sample session + attendance if empty
  const existingSessions = await targetDs.getAllSessions();
  if (existingSessions.length === 0) {
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const session = await targetDs.createSession({
      title: 'Day 1: Cohort Orientation & Git Foundations',
      date: yesterday,
      startTime: '19:00',
      durationMinutes: 60,
      minMinutes: 30,
      track: 'Both',
      source: 'webinar.gg',
    });

    const students = await targetDs.getAllStudentsHydrated();
    const presentPairs = [];
    const lateMarkers = {};
    for (let i = 0; i < students.length; i++) {
      const st = students[i];
      if (i === 17 || i === 18) continue;
      if (i === 19) {
        presentPairs.push([st.key, 18]);
      } else if (i === 4) {
        presentPairs.push([st.key, 44]);
        lateMarkers[String(st.key)] = [1, 0];
      } else {
        presentPairs.push([st.key, 52 + (i % 9)]);
      }
    }

    await targetDs.saveAttendance(session.id, {
      presentPairs,
      lateMarkers,
      unmatched: [{ raw: 'Guest Speaker Arjun', e: 'speaker@psk.local', m: 58, s: 'pending' }],
    });
    await targetDs.updateSession(session.id, { importedAt: Date.now() });
  }

  // 4. Seed separated Python & MERN sample tasks with real PDF file uploads
  const existingTasks = await targetDs.getAllTasks();
  if (existingTasks.length === 0) {
    const inThreeDays = new Date(Date.now() + 3 * 24 * 3600 * 1000).toISOString();
    const inFiveDays = new Date(Date.now() + 5 * 24 * 3600 * 1000).toISOString();

    const pyTask = await targetDs.createTask({
      title: 'Python & Django REST Architecture Sheet',
      description: 'Upload your ER diagram and API endpoint specification as a PDF or screenshot.',
      deadline: inThreeDays,
      targetTrack: 'Python Full Stack',
      allowedType: 'either',
      maxFileSizeMB: 2,
    });

    const mernTask = await targetDs.createTask({
      title: 'MERN Express & MongoDB Schema Design',
      description: 'Upload your schema diagram and middleware flow PDF (max 2 MB).',
      deadline: inFiveDays,
      targetTrack: 'MERN Stack',
      allowedType: 'either',
      maxFileSizeMB: 2,
    });

    const students = await targetDs.getAllStudentsHydrated();
    const pyStudents = students.filter((s) => s.trackCode === 'PY');
    const mernStudents = students.filter((s) => s.trackCode === 'MERN');

    const saveSampleUpload = async (task, student, reviewed = false) => {
      const pdfBuf = await makeSamplePdfBuffer(task.title, student.name, student.internId);
      const taskDir = targetDs.uploadsTaskDir(task.id);
      await fs.mkdir(taskDir, { recursive: true });
      const fileName = `${student.key}.pdf`;
      await fs.writeFile(path.join(taskDir, fileName), pdfBuf);
      await targetDs.upsertFileSubmission(task.id, student.key, {
        fileName,
        sizeKB: Math.max(1, Math.round(pdfBuf.length / 1024)),
        deadlineIso: task.deadline,
      });
      if (reviewed) {
        await targetDs.reviewSubmission(task.id, student.key, {
          status: 'approved',
          marks: 92,
          feedback: 'Clean architecture diagram and clear documentation.',
        });
      }
    };

    if (pyStudents.length >= 2) {
      await saveSampleUpload(pyTask, pyStudents[0], true);
      await saveSampleUpload(pyTask, pyStudents[1], false);
    }
    if (mernStudents.length >= 2) {
      await saveSampleUpload(mernTask, mernStudents[0], false);
      await saveSampleUpload(mernTask, mernStudents[1], true);
    }
  }

  return {
    managerEmail: env.managerEmail,
    studentsTotal: (await targetDs.getAllStudentsHydrated()).length,
    insertedStudents: insertedStudents.length,
    sessionsTotal: (await targetDs.getAllSessions()).length,
    tasksTotal: (await targetDs.getAllTasks()).length,
  };
}

const isDirectRun = process.argv[1] && process.argv[1].endsWith('seed.js');
if (isDirectRun) {
  runSeed(dataService, { forceReset: process.argv.includes('--reset') })
    .then((summary) => {
      logger.info('Seed completed', summary);
      process.exit(0);
    })
    .catch((err) => {
      logger.error('Seed failed', { error: err.message });
      process.exit(1);
    });
}
