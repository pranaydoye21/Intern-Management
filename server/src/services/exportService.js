import ExcelJS from 'exceljs';
import Papa from 'papaparse';
import { getSessionAttendanceDetail, getStudentWiseAttendance } from './reportService.js';
import { trackToCode } from '../utils/normalize.js';

/** Prefix any cell value that could be a spreadsheet formula injection */
function safeCell(val) {
  const s = val === null || val === undefined ? '' : String(val);
  const trimmed = s.trimStart();
  if ((s && ['=', '+', '-', '@', '\t', '\r'].includes(s[0])) || (trimmed && ['=', '+', '-', '@'].includes(trimmed[0]))) {
    return `'${s}`;
  }
  return s;
}

/** Build a sanitized rows array (all values safe strings) */
function sanitizeRows(rows) {
  return rows.map((row) => {
    const out = {};
    for (const [k, v] of Object.entries(row)) {
      out[k] = safeCell(v);
    }
    return out;
  });
}

async function buildWorkbookBuffer(sheetName, rows, format = 'xlsx') {
  const safe = sanitizeRows(rows.length > 0 ? rows : [{ Message: 'No records' }]);

  if (format === 'csv') {
    const csv = Papa.unparse(safe, { quotes: false });
    return {
      buffer: Buffer.from('\uFEFF' + csv, 'utf8'),
      contentType: 'text/csv; charset=utf-8',
      ext: 'csv',
    };
  }

  const workbook = new ExcelJS.Workbook();
  const ws = workbook.addWorksheet(sheetName.slice(0, 31));
  if (safe.length > 0) {
    const headers = Object.keys(safe[0]);
    ws.columns = headers.map((h) => ({ header: h, key: h, width: Math.max(h.length + 4, 15) }));
    for (const row of safe) {
      ws.addRow(row);
    }
    // Bold header
    ws.getRow(1).font = { bold: true };
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return {
    buffer: Buffer.from(buffer),
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ext: 'xlsx',
  };
}

export async function exportAttendanceReport(
  dataService,
  { sessionId = null, track = 'All', startDate = '', endDate = '', format = 'xlsx' } = {}
) {
  if (sessionId) {
    const session = await dataService.getSessionById(sessionId);
    if (!session) throw Object.assign(new Error('Session not found'), { status: 404 });
    const detail = await getSessionAttendanceDetail(dataService, session, {
      status: 'all',
      track,
      page: 1,
      limit: 10000,
    });
    const rows = detail.items.map((r) => ({
      'Intern ID': r.internId,
      Name: r.name,
      Email: r.email,
      Track: r.track,
      Status: r.status,
      'Minutes Attended': r.minutes,
      Registered: r.registered ? 'Yes' : 'No',
      'Late Join': r.lateJoin ? 'Yes' : 'No',
      'Early Leave': r.earlyLeave ? 'Yes' : 'No',
      'Override Reason': r.override?.reason || '',
    }));
    return buildWorkbookBuffer(`Session_${session.id}`, rows, format);
  }

  const report = await getStudentWiseAttendance(dataService, {
    track,
    startDate,
    endDate,
    page: 1,
    limit: 10000,
  });

  const rows = report.items.map((r) => ({
    'Intern ID': r.internId,
    Name: r.name,
    Email: r.email,
    Track: r.track,
    'Eligible Sessions': r.eligibleSessions,
    Present: r.presentCount,
    Absent: r.absentCount,
    'Total Minutes': r.totalMinutes,
    'Attendance %': `${r.attendancePct}%`,
    'Low Attendance Warning': r.isLowAttendance ? 'YES' : 'No',
  }));

  return buildWorkbookBuffer('Attendance_Summary', rows, format);
}

export async function exportStudentsReport(
  dataService,
  { track = 'All', search = '', format = 'xlsx' } = {}
) {
  let items = await dataService.getAllStudentsHydrated();
  if (track && track !== 'All' && track !== 'Both') {
    const up = String(track).toUpperCase();
    items = items.filter((s) => s.track === track || s.trackCode === up);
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

  const rows = items.map((s, idx) => ({
    'Sr. No.': s.srNo || idx + 1,
    'Intern ID': s.internId,
    'Candidate Name': s.name,
    Gender: s.gender || '',
    Email: s.email,
    Mobile: s.phone,
    Technology: s.track,
    'Registration Date': s.registrationDate || '',
    'Internship Start Date': s.startDate || '',
    'Internship End Date': s.endDate || '',
    'Internship Status': s.internshipStatus || 'Active',
    'Registration Source': s.registrationSource || '',
    'Offer Letter Status': s.offerLetterStatus || '',
    'Certificate Status': s.certificateStatus || '',
  }));

  const sheetName = track && track !== 'All' ? track.replace(/[^a-zA-Z0-9]/g, '_') : 'Interns';
  return buildWorkbookBuffer(sheetName, rows, format);
}

export async function exportTasksReport(dataService, { taskId = null, track = 'All', format = 'xlsx' } = {}) {
  const students = await dataService.getAllStudentsHydrated();
  const allTasks = await dataService.getAllTasks();
  const tasks = taskId ? allTasks.filter((t) => t.id === Number(taskId)) : allTasks;
  const filterCode = trackToCode(track, { allowBoth: true });

  const rows = [];
  for (const task of tasks) {
    const subs = await dataService.getSubmissions(task.id);
    const subMap = new Map(subs.map((s) => [s.s, s]));
    const deadlineMs = new Date(task.deadline).getTime();

    const eligible = students.filter((st) => {
      if (task.targetTrackCode !== 'BOTH' && st.trackCode !== task.targetTrackCode) return false;
      if ((filterCode === 'PY' || filterCode === 'MERN') && st.trackCode !== filterCode) return false;
      return true;
    });

    for (const st of eligible) {
      const raw = subMap.get(st.key);
      const stLabel = raw
        ? raw.st === 'A'
          ? 'Approved'
          : raw.st === 'R'
            ? 'Needs Rework'
            : 'Submitted'
        : 'Not Submitted';

      rows.push({
        'Task ID': task.id,
        'Task Title': task.title,
        Deadline: task.deadline,
        'Intern ID': st.internId,
        Name: st.name,
        Track: st.track,
        Status: stLabel,
        'Submitted At': raw ? new Date(raw.t).toISOString() : '',
        Late: raw && raw.t > deadlineMs ? 'Yes' : 'No',
        'Stored File': raw ? (raw.f || '(cleaned)') : '',
        'Size (KB)': raw ? raw.z : '',
        Marks: raw && raw.m !== null ? raw.m : '',
        Feedback: raw?.fb || '',
      });
    }
  }

  return buildWorkbookBuffer('Tasks_Report', rows, format);
}
