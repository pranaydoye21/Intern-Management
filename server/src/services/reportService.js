import { trackToCode } from '../utils/normalize.js';

export function evaluateSessionStatus(
  minutes,
  override,
  isPendingVerification = false,
  yesNoAttended = false,
  minMinutes = 30
) {
  if (override) {
    if (override.st === 'P') return 'PRESENT';
    if (override.st === 'PV') return 'PENDING_VERIFICATION';
    return 'ABSENT';
  }
  if (isPendingVerification) return 'PENDING_VERIFICATION';
  if (yesNoAttended) return 'PRESENT';
  // Rule (PATCH v7): Total minutes >= 30 (or session minMinutes) = PRESENT
  return minutes >= Number(minMinutes || 30) ? 'PRESENT' : 'ABSENT';
}

function isSessionPresent(minutes, minMinutes, override, yesNoAttended = false) {
  return evaluateSessionStatus(minutes, override, false, yesNoAttended, minMinutes) === 'PRESENT';
}

export async function getSessionAttendanceDetail(
  dataService,
  session,
  { status = 'all', track = 'All', search = '', page = 1, limit = 25 } = {}
) {
  const students = await dataService.getAllStudentsHydrated();
  const filterCode = trackToCode(track, { allowBoth: true });

  const eligible = students.filter((s) => {
    if (session.trackCode !== 'BOTH' && s.trackCode !== session.trackCode) return false;
    if ((filterCode === 'PY' || filterCode === 'MERN') && s.trackCode !== filterCode) return false;
    return true;
  });

  const att = await dataService.getAttendance(session.id);
  const regSet = new Set(att.reg || []);
  const pendingSet = new Set(att.pv || []);

  const minutesMap = new Map();
  for (const [k, m] of att.p) {
    minutesMap.set(k, m);
  }

  let presentCount = 0;
  let absentCount = 0;
  let pendingVerificationCount = 0;

  const studentRows = eligible.map((st) => {
    const minutes = minutesMap.get(st.key) || 0;
    const override = att.ov?.[String(st.key)] || null;
    const ynFlag = Boolean(att.yn?.[String(st.key)]);
    const isPv = pendingSet.has(st.key);
    const rowStatus = evaluateSessionStatus(minutes, override, isPv, ynFlag, session.minMinutes);

    if (rowStatus === 'PRESENT') presentCount += 1;
    else if (rowStatus === 'PENDING_VERIFICATION') pendingVerificationCount += 1;
    else absentCount += 1;

    const lm = att.lm?.[String(st.key)] || [0, 0];
    const ci = att.ci?.[String(st.key)] || null;
    const corrections = (att.ch || []).filter((c) => c.studentKey === st.key);

    return {
      rowType: 'student',
      studentKey: st.key,
      internId: st.internId,
      name: st.name,
      email: st.email,
      track: st.track,
      minutes,
      status: rowStatus,
      registered: regSet.has(st.key),
      yesNoMode: att.ynMode,
      checkInStarted: Boolean(ci?.[0]),
      checkInCompleted: Boolean(ci?.[1]),
      lateJoin: Boolean(lm[0]),
      earlyLeave: Boolean(lm[1]),
      override: override
        ? {
            status: override.st === 'P' ? 'PRESENT' : override.st === 'PV' ? 'PENDING_VERIFICATION' : 'ABSENT',
            reason: override.r,
            at: override.at,
            by: override.by || 'Manager',
          }
        : null,
      correctionHistory: corrections,
    };
  });

  const unmatchedRows = (att.un || []).map((u, idx) => ({
    rowType: 'unmatched',
    unmatchedIndex: idx,
    studentKey: null,
    internId: '-',
    name: u.raw || 'Unknown Participant',
    email: u.e || '',
    phone: u.p || '',
    track: '-',
    minutes: u.m || 0,
    status: 'UNMATCHED',
    registered: false,
    lateJoin: false,
    earlyLeave: false,
    override: null,
    correctionHistory: [],
  }));

  let combined =
    status === 'unmatched'
      ? unmatchedRows
      : status === 'all'
        ? [...studentRows, ...unmatchedRows]
        : studentRows;

  if (status === 'present') {
    combined = combined.filter((r) => r.status === 'PRESENT');
  } else if (status === 'absent') {
    combined = combined.filter((r) => r.status === 'ABSENT');
  } else if (status === 'pending_verification' || status === 'pending') {
    combined = combined.filter((r) => r.status === 'PENDING_VERIFICATION');
  } else if (status === 'registered_absent') {
    combined = combined.filter((r) => r.status === 'ABSENT' && r.registered);
  } else if (status === 'unmatched') {
    combined = unmatchedRows;
  }

  if (search && String(search).trim()) {
    const q = String(search).trim().toLowerCase();
    combined = combined.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.internId.toLowerCase().includes(q) ||
        r.email.toLowerCase().includes(q)
    );
  }

  const safeLimit = Math.min(5000, Math.max(1, Number(limit) || 25));
  const totalItems = combined.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safeLimit));
  const safePage = Math.min(totalPages, Math.max(1, Number(page) || 1));
  const start = (safePage - 1) * safeLimit;

  return {
    session,
    yesNoMode: att.ynMode,
    registrantsCount: regSet.size,
    summary: {
      totalRegistered: eligible.length,
      eligibleCount: eligible.length,
      totalPresent: presentCount,
      presentCount,
      totalAbsent: absentCount,
      absentCount,
      unmatchedCount: unmatchedRows.length,
      pendingVerificationCount,
      registeredAbsentCount: studentRows.filter((r) => r.status === 'ABSENT' && r.registered).length,
      attendancePct: eligible.length > 0 ? Math.round((presentCount / eligible.length) * 100) : 0,
    },
    items: combined.slice(start, start + safeLimit),
    auditHistory: att.ch || [],
    reportRef: att.reportRef || null,
    pagination: {
      page: safePage,
      limit: safeLimit,
      totalItems,
      totalPages,
    },
  };
}

export async function getStudentWiseAttendance(
  dataService,
  { track = 'All', search = '', startDate = '', endDate = '', lowOnly = false, page = 1, limit = 25 } = {}
) {
  const settings = await dataService.getSettings();
  const threshold = settings.attendance?.lowAttendanceThreshold ?? 75;
  let students = await dataService.getAllStudentsHydrated();
  let sessions = await dataService.getAllSessions();

  if (startDate) sessions = sessions.filter((s) => s.date >= startDate);
  if (endDate) sessions = sessions.filter((s) => s.date <= endDate);

  const activeSessions = sessions.filter((s) => s.importedAt !== null);

  const sessionAttendanceList = await Promise.all(
    activeSessions.map(async (s) => {
      const att = await dataService.getAttendance(s.id);
      const minMap = new Map(att.p);
      return { session: s, minMap, ov: att.ov || {}, yn: att.yn || {} };
    })
  );

  const filterCode = trackToCode(track, { allowBoth: true });
  if (filterCode === 'PY' || filterCode === 'MERN') {
    students = students.filter((s) => s.trackCode === filterCode);
  }

  if (search && String(search).trim()) {
    const q = String(search).trim().toLowerCase();
    students = students.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.internId.toLowerCase().includes(q) ||
        s.email.toLowerCase().includes(q)
    );
  }

  let rows = students.map((st) => {
    let eligibleSessions = 0;
    let presentCount = 0;
    let totalMinutes = 0;

    for (const { session, minMap, ov, yn } of sessionAttendanceList) {
      if (session.trackCode !== 'BOTH' && session.trackCode !== st.trackCode) continue;
      eligibleSessions += 1;
      const mins = minMap.get(st.key) || 0;
      totalMinutes += mins;
      const override = ov[String(st.key)] || null;
      const ynFlag = Boolean(yn[String(st.key)]);
      if (isSessionPresent(mins, session.minMinutes, override, ynFlag)) {
        presentCount += 1;
      }
    }

    const absentCount = Math.max(0, eligibleSessions - presentCount);
    const attendancePct = eligibleSessions > 0 ? Math.round((presentCount / eligibleSessions) * 100) : 100;
    const isLowAttendance = eligibleSessions > 0 && attendancePct < threshold;

    return {
      key: st.key,
      internId: st.internId,
      name: st.name,
      email: st.email,
      track: st.track,
      eligibleSessions,
      presentCount,
      absentCount,
      totalMinutes,
      attendancePct,
      isLowAttendance,
    };
  });

  if (lowOnly === true || lowOnly === 'true') {
    rows = rows.filter((r) => r.isLowAttendance);
    rows.sort((a, b) => a.attendancePct - b.attendancePct);
  }

  const safeLimit = Math.min(5000, Math.max(1, Number(limit) || 25));
  const totalItems = rows.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safeLimit));
  const safePage = Math.min(totalPages, Math.max(1, Number(page) || 1));
  const start = (safePage - 1) * safeLimit;

  return {
    threshold,
    totalEvaluatedSessions: activeSessions.length,
    items: rows.slice(start, start + safeLimit),
    pagination: {
      page: safePage,
      limit: safeLimit,
      totalItems,
      totalPages,
    },
  };
}

export async function getStudentOwnAttendance(dataService, student) {
  const settings = await dataService.getSettings();
  const threshold = settings.attendance?.lowAttendanceThreshold ?? 75;
  const allSessions = await dataService.getAllSessions();

  const eligibleSessions = allSessions
    .filter((s) => s.importedAt !== null && (s.trackCode === 'BOTH' || s.trackCode === student.trackCode))
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);

  let presentCount = 0;
  let totalMinutes = 0;
  let pendingCount = 0;

  const records = await Promise.all(
    eligibleSessions.map(async (session) => {
      const att = await dataService.getAttendance(session.id);
      const pair = att.p.find(([k]) => k === student.key);
      const minutes = pair ? pair[1] : 0;
      const override = att.ov?.[String(student.key)] || null;
      const ynFlag = Boolean(att.yn?.[String(student.key)]);
      const isPv = Boolean(att.pv && att.pv.includes(student.key));
      const rowStatus = evaluateSessionStatus(minutes, override, isPv, ynFlag, session.minMinutes);

      if (rowStatus === 'PRESENT') presentCount += 1;
      else if (rowStatus === 'PENDING_VERIFICATION') pendingCount += 1;
      totalMinutes += minutes;
      const lm = att.lm?.[String(student.key)] || [0, 0];

      return {
        sessionId: session.id,
        internId: student.internId,
        title: session.title,
        date: session.date,
        startTime: session.startTime,
        durationMinutes: session.durationMinutes,
        minMinutes: 30,
        minutes,
        status: rowStatus,
        yesNoMode: att.ynMode,
        lateJoin: Boolean(lm[0]),
        earlyLeave: Boolean(lm[1]),
        overrideReason: override?.r || null,
      };
    })
  );

  // Active Check-in Code sessions for student's track
  const activeCheckIns = [];
  for (const s of allSessions) {
    if (!s.checkInActive || !s.checkInCode) continue;
    if (s.trackCode !== 'BOTH' && s.trackCode !== student.trackCode) continue;
    const att = await dataService.getAttendance(s.id);
    const ci = att.ci?.[String(student.key)] || null;
    activeCheckIns.push({
      sessionId: s.id,
      title: s.title,
      date: s.date,
      minMinutes: s.minMinutes,
      startedAt: ci?.[0] || null,
      completedAt: ci?.[1] || null,
    });
  }

  const totalSessions = records.length;
  const absentCount = Math.max(0, totalSessions - presentCount - pendingCount);
  const attendancePct = totalSessions > 0 ? Math.round((presentCount / totalSessions) * 100) : 100;

  return {
    student: {
      key: student.key,
      internId: student.internId,
      name: student.name,
      email: student.email,
      track: student.track,
    },
    threshold,
    summary: {
      totalSessions,
      presentCount,
      absentCount,
      pendingCount,
      totalMinutes,
      attendancePct,
      overallAttendanceCount: `${presentCount} / ${totalSessions}`,
      isLowAttendance: totalSessions > 0 && attendancePct < threshold,
    },
    activeCheckIns,
    items: records,
  };
}

export async function getManagerDashboardSummary(
  dataService,
  { track = 'Python Full Stack', startDate = '', endDate = '' } = {}
) {
  const settings = await dataService.getSettings();
  const storage = await dataService.getStorageMetrics();
  const students = await dataService.getAllStudentsHydrated();
  const trackCode = trackToCode(track, { allowBoth: true });

  const filteredStudents =
    trackCode === 'PY' || trackCode === 'MERN'
      ? students.filter((s) => s.trackCode === trackCode)
      : students;

  let sessions = await dataService.getAllSessions();
  if (startDate) sessions = sessions.filter((s) => s.date >= startDate);
  if (endDate) sessions = sessions.filter((s) => s.date <= endDate);
  if (trackCode === 'PY' || trackCode === 'MERN') {
    sessions = sessions.filter((s) => s.trackCode === 'BOTH' || s.trackCode === trackCode);
  }
  sessions = [...sessions].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);

  const importedSessions = sessions.filter((s) => s.importedAt !== null);

  let totalPresentSlots = 0;
  let totalEligibleSlots = 0;
  const attendanceTrend = [];

  for (const s of importedSessions) {
    const eligible = filteredStudents.filter((st) => s.trackCode === 'BOTH' || s.trackCode === st.trackCode);
    const att = await dataService.getAttendance(s.id);
    const minMap = new Map(att.p);
    let present = 0;
    for (const st of eligible) {
      const mins = minMap.get(st.key) || 0;
      const ov = att.ov?.[String(st.key)] || null;
      const ynFlag = Boolean(att.yn?.[String(st.key)]);
      if (isSessionPresent(mins, s.minMinutes, ov, ynFlag)) present += 1;
    }
    const absent = Math.max(0, eligible.length - present);
    totalPresentSlots += present;
    totalEligibleSlots += eligible.length;

    attendanceTrend.push({
      sessionId: s.id,
      label: s.title.length > 22 ? `${s.title.slice(0, 20)}..` : s.title,
      date: s.date,
      present,
      absent,
      unmatched: (att.un || []).length,
      attendancePct: eligible.length > 0 ? Math.round((present / eligible.length) * 100) : 0,
    });
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const todaySessionTrend =
    attendanceTrend.find((t) => t.date === todayIso) ||
    attendanceTrend[attendanceTrend.length - 1] ||
    null;

  let tasks = await dataService.getAllTasks();
  if (trackCode === 'PY' || trackCode === 'MERN') {
    tasks = tasks.filter((t) => t.targetTrackCode === 'BOTH' || t.targetTrackCode === trackCode);
  }

  const now = Date.now();
  let activeTasks = 0;
  let unreviewedSubmissions = 0;
  let reviewedSubmissions = 0;
  const taskSubmissionRate = [];

  const idx = await dataService.getStudentIndex();
  for (const task of tasks) {
    if (new Date(task.deadline).getTime() >= now) activeTasks += 1;
    const subs = await dataService.getSubmissions(task.id);
    const eligibleCount = filteredStudents.filter(
      (st) => task.targetTrackCode === 'BOTH' || st.trackCode === task.targetTrackCode
    ).length;

    let validSubCount = 0;
    for (const sub of subs) {
      const st = idx.byKey.get(sub.s);
      if (!st) continue;
      if ((trackCode === 'PY' || trackCode === 'MERN') && st.trackCode !== trackCode) continue;
      if (task.targetTrackCode !== 'BOTH' && st.trackCode !== task.targetTrackCode) continue;
      validSubCount += 1;
      if (sub.st === 'S') unreviewedSubmissions += 1;
      else if (sub.st === 'A') reviewedSubmissions += 1;
    }

    taskSubmissionRate.push({
      taskId: task.id,
      label: task.title.length > 20 ? `${task.title.slice(0, 18)}..` : task.title,
      submitted: validSubCount,
      notSubmitted: Math.max(0, eligibleCount - validSubCount),
      ratePct: eligibleCount > 0 ? Math.round((validSubCount / eligibleCount) * 100) : 0,
    });
  }

  const overallAttendancePct =
    totalEligibleSlots > 0 ? Math.round((totalPresentSlots / totalEligibleSlots) * 100) : 0;

  return {
    cards: {
      totalInterns: students.length,
      pythonInterns: students.filter((s) => s.trackCode === 'PY').length,
      mernInterns: students.filter((s) => s.trackCode === 'MERN').length,
      totalStudents: filteredStudents.length,
      pythonCount: students.filter((s) => s.trackCode === 'PY').length,
      mernCount: students.filter((s) => s.trackCode === 'MERN').length,
      totalTasks: tasks.length,
      pendingTasks: unreviewedSubmissions,
      reviewedTasks: reviewedSubmissions,
      unreviewedSubmissions,
      activeTasks,
      overallAttendancePct,
      attendanceSummary: {
        overallAttendancePct,
        totalPresent: totalPresentSlots,
        totalEligible: totalEligibleSlots,
        totalAbsent: Math.max(0, totalEligibleSlots - totalPresentSlots),
        sessionsCount: importedSessions.length,
      },
      todayStats: todaySessionTrend
        ? {
            sessionTitle: todaySessionTrend.label,
            date: todaySessionTrend.date,
            present: todaySessionTrend.present,
            absent: todaySessionTrend.absent,
            isToday: todaySessionTrend.date === todayIso,
          }
        : { sessionTitle: 'No sessions imported', date: null, present: 0, absent: 0, isToday: false },
      lowAttendanceThreshold: settings.attendance?.lowAttendanceThreshold ?? 75,
      storage,
    },
    charts: {
      attendanceTrend: attendanceTrend.slice(-14),
      taskSubmissionRate: taskSubmissionRate.slice(-10),
    },
  };
}
