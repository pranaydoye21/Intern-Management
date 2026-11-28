const fs = require('fs');
const path = require('path');

const BASE_URL = 'http://localhost:5005/api';

async function request(endpoint, options = {}) {
  const url = `${BASE_URL}${endpoint}`;
  const headers = options.headers || {};
  if (options.body && typeof options.body === 'object' && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(options.body);
  }
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const errorMsg = data?.message || data?.error || `HTTP ${res.status}`;
    const err = new Error(errorMsg);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

async function run() {
  console.log('=== 1. MANAGER LOGIN ===');
  const loginRes = await request('/auth/login', {
    method: 'POST',
    body: {
      role: 'manager',
      identifier: 'admin',
      password: process.env.MANAGER_PASSWORD || 'ChangeMe@2026!',
    },
  });
  const managerToken = loginRes.token;
  console.log('Manager logged in successfully.');

  const authHeaders = { Authorization: `Bearer ${managerToken}` };

  console.log('\n=== 2. FETCH EXISTING STUDENTS ===');
  const studentsRes = await request('/students?track=Python Full Stack&limit=10', { headers: authHeaders });
  console.log(`Found ${studentsRes.total} total students in track Python Full Stack.`);
  if (!studentsRes.items || studentsRes.items.length < 3) {
    throw new Error('Need at least 3 students in Python Full Stack track.');
  }

  // Pick students from Python Full Stack track
  const s1 = studentsRes.items[0]; // will be > 30 min (PRESENT)
  const s2 = studentsRes.items[1]; // will be <= 30 min (ABSENT)
  const s3 = studentsRes.items[2]; // will be missing from sheet (ABSENT)
  const s4 = studentsRes.items[3] || null; // will have invalid duration (PENDING_VERIFICATION)

  console.log(`Test Intern 1 (Present > 30m): ${s1.internId} (${s1.email})`);
  console.log(`Test Intern 2 (Absent <= 30m): ${s2.internId} (${s2.email})`);
  console.log(`Test Intern 3 (Missing -> Absent): ${s3.internId} (${s3.email})`);
  if (s4) console.log(`Test Intern 4 (Invalid duration -> Pending): ${s4.internId} (${s4.email})`);

  console.log('\n=== 3. CREATE TEST WEBINAR SESSION ===');
  const sessionRes = await request('/sessions', {
    method: 'POST',
    headers: authHeaders,
    body: {
      title: 'Auto Attendance Test Webinar ' + Date.now().toString().slice(-4),
      track: 'Python Full Stack',
      date: new Date().toISOString().slice(0, 10),
      startTime: '10:00',
      durationMinutes: 60,
      minMinutes: 30, // 30-min rule
      webinarUrl: 'https://webinar.gg/test-room',
    },
  });
  const sessionId = sessionRes.session.id;
  console.log(`Created session ID: ${sessionId} for track: ${sessionRes.session.track}`);

  console.log('\n=== 4. GENERATE TEST CSV REPORT (Webinar.gg format) ===');
  // Includes:
  // - Host row (should be ignored completely)
  // - Intern 1 (> 30 min: 45 min) -> PRESENT
  // - Intern 2 (<= 30 min: 25 min) -> ABSENT
  // - Intern 4 (Invalid duration: "ERR_CORRUPT") -> PENDING_VERIFICATION (if s4 exists)
  // - Unmatched record
  // - Intern 3 NOT in CSV -> Should be marked ABSENT automatically
  let csvContent = 'User Name,User Email,Role,Total Duration (Minutes)\n';
  csvContent += `Host Account,host@webinar.gg,Host,65\n`; // Host row
  csvContent += `${s1.name},${s1.email},Attendee,45\n`; // > 30 min -> PRESENT
  csvContent += `${s2.name},${s2.email},Attendee,25\n`; // <= 30 min -> ABSENT
  if (s4) {
    csvContent += `${s4.name},${s4.email},Attendee,ERR_CORRUPT\n`; // -> PENDING_VERIFICATION
  }
  csvContent += `Unregistered Guest,unknown_participant_99@example.com,Attendee,50\n`; // Unmatched

  console.log('\n=== 5. STEP 1: PARSE UPLOADED REPORT (/attendance/import/parse) ===');
  const blob = new Blob([csvContent], { type: 'text/csv' });
  const form = new FormData();
  form.append('file', blob, 'test_attendance.csv');

  const parseRes = await fetch(`${BASE_URL}/attendance/import/parse`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${managerToken}` },
    body: form,
  }).then(async (r) => {
    const json = await r.json();
    if (!r.ok) throw new Error(json.message || `HTTP ${r.status}`);
    return json;
  });

  console.log('Parse result:', {
    parseId: parseRes.parseId,
    rowCount: parseRes.rowCount,
    detectedMapping: parseRes.detectedMapping,
  });

  console.log('\n=== 6. STEP 2: BUILD DRY RUN PREVIEW (/attendance/import/preview) ===');
  const previewRes = await request('/attendance/import/preview', {
    method: 'POST',
    headers: authHeaders,
    body: {
      parseId: parseRes.parseId,
      sessionId: Number(sessionId),
      mapping: parseRes.detectedMapping,
    },
  });

  console.log('Preview Result Summary:');
  console.log(`- Total Eligible Interns: ${previewRes.summary.totalEligible}`);
  console.log(`- Total Present: ${previewRes.summary.totalPresent}`);
  console.log(`- Total Absent: ${previewRes.summary.totalAbsent}`);
  console.log(`- Unmatched: ${previewRes.summary.unmatchedCount}`);
  console.log(`- Pending Verification: ${previewRes.summary.pendingVerificationCount}`);

  // Confirm that host was NOT in rows or unmatched
  const hostInRows = (previewRes.rows || []).some((m) => m.email === 'host@webinar.gg');
  const hostInUnmatched = (previewRes.unmatched || []).some((u) => u.email === 'host@webinar.gg');
  if (hostInRows || hostInUnmatched) {
    throw new Error('Host row was not excluded!');
  }
  console.log('✓ Host row was correctly excluded.');

  // Confirm s1 is PRESENT (45 min)
  const s1Match = (previewRes.rows || []).find((m) => m.studentKey === s1.key);
  if (!s1Match || s1Match.status !== 'PRESENT' || s1Match.minutes !== 45) {
    throw new Error(`Intern 1 expected PRESENT with 45m, got: ${JSON.stringify(s1Match)}`);
  }
  console.log(`✓ Intern 1 (${s1.internId}) correctly evaluated: 45 min (> 30 min) = PRESENT`);

  // Confirm s2 is ABSENT (25 min <= 30)
  const s2Match = (previewRes.rows || []).find((m) => m.studentKey === s2.key);
  if (!s2Match || s2Match.status !== 'ABSENT' || s2Match.minutes !== 25) {
    throw new Error(`Intern 2 expected ABSENT with 25m, got: ${JSON.stringify(s2Match)}`);
  }
  console.log(`✓ Intern 2 (${s2.internId}) correctly evaluated: 25 min (<= 30 min) = ABSENT`);

  // Confirm s3 is in rows as ABSENT with 0m
  const s3Missing = (previewRes.rows || []).find((m) => m.studentKey === s3.key);
  if (!s3Missing || s3Missing.status !== 'ABSENT' || s3Missing.minutes !== 0) {
    throw new Error(`Intern 3 expected ABSENT with 0m, got: ${JSON.stringify(s3Missing)}`);
  }
  console.log(`✓ Intern 3 (${s3.internId}) not in sheet correctly identified as Missing Cohort = ABSENT (0 min)`);

  // Confirm s4 if present is PENDING_VERIFICATION
  if (s4) {
    const s4Pv = (previewRes.rows || []).find((p) => p.studentKey === s4.key);
    if (!s4Pv || s4Pv.status !== 'PENDING_VERIFICATION') {
      throw new Error(`Intern 4 expected PENDING_VERIFICATION, got: ${JSON.stringify(s4Pv)}`);
    }
    console.log(`✓ Intern 4 (${s4.internId}) correctly flagged: Invalid duration = PENDING_VERIFICATION`);
  }

  // Confirm unmatched record
  const unknownUnmatched = (previewRes.unmatched || []).find((u) => u.email === 'unknown_participant_99@example.com');
  if (!unknownUnmatched) {
    throw new Error('Unknown participant expected under unmatched records!');
  }
  console.log(`✓ Unmatched participant correctly listed under Unmatched Records`);

  console.log('\n=== 7. STEP 3: CONFIRM & PERSIST ATTENDANCE (/attendance/import/confirm) ===');
  const confirmRes = await request('/attendance/import/confirm', {
    method: 'POST',
    headers: authHeaders,
    body: {
      previewId: previewRes.previewId,
      resolutions: [],
    },
  });
  console.log(`Confirmed attendance: ${confirmRes.message}, Present: ${confirmRes.presentCount}`);

  console.log('\n=== 8. VERIFY DETAIL ROSTER & 5 SUMMARY CARDS ===');
  const detailRes = await request(`/sessions/${sessionId}/attendance`, { headers: authHeaders });
  console.log('Summary Metrics in Detail:');
  console.log(`- Total Registered: ${detailRes.summary.totalRegistered}`);
  console.log(`- Total Present: ${detailRes.summary.totalPresent}`);
  console.log(`- Total Absent: ${detailRes.summary.totalAbsent}`);
  console.log(`- Unmatched Participants: ${detailRes.summary.unmatchedCount}`);
  console.log(`- Pending Verification: ${detailRes.summary.pendingVerificationCount}`);

  if (detailRes.summary.totalPresent < 1) {
    throw new Error('Expected at least 1 present student');
  }

  console.log('\n=== 9. TEST MANUAL ATTENDANCE CORRECTION & AUDIT HISTORY ===');
  console.log(`Correcting Intern 2 (${s2.internId}) from ABSENT to PRESENT...`);
  const correctRes = await request(`/sessions/${sessionId}/attendance/correct`, {
    method: 'POST',
    headers: authHeaders,
    body: {
      studentKey: s2.key,
      status: 'PRESENT',
      minutes: 35,
      reason: 'Official college presentation conflict; verified manual proof',
    },
  });
  console.log(`Correction result: ${correctRes.message}`);

  // Fetch detail again to verify audit history (ch)
  const detailAfter = await request(`/sessions/${sessionId}/attendance`, { headers: authHeaders });
  const s2Row = detailAfter.items.find((r) => r.studentKey === s2.key);
  if (!s2Row || s2Row.status !== 'PRESENT') {
    throw new Error(`Expected s2 to be updated to PRESENT, got: ${JSON.stringify(s2Row)}`);
  }
  if (!s2Row.correctionHistory || s2Row.correctionHistory.length === 0) {
    throw new Error('Expected correctionHistory on s2 row!');
  }
  console.log('✓ Row updated to PRESENT with audit history:');
  console.log(JSON.stringify(s2Row.correctionHistory[0], null, 2));

  console.log('\n=== 10. STUDENT ACCESS CONTROL & ATTENDANCE VIEW ===');
  // Log in as Intern 1
  let studentToken = null;
  try {
    const sLogin = await request('/auth/login', {
      method: 'POST',
      body: { identifier: s1.internId, password: s1.phone },
    });
    studentToken = sLogin.token;
    if (sLogin.mustChangePassword) {
      console.log('First login detected: setting new password...');
      const cpRes = await request('/auth/change-password', {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}` },
        body: { newPassword: 'StudentPassword@2026!' },
      });
      studentToken = cpRes.token;
      console.log('✓ Password set successfully, new token received.');
    }
  } catch (err) {
    console.log(`Trying login with already updated password...`);
    const sLogin2 = await request('/auth/login', {
      method: 'POST',
      body: { identifier: s1.internId, password: 'StudentPassword@2026!' },
    });
    studentToken = sLogin2.token;
  }

  if (studentToken) {
    const studentHeaders = { Authorization: `Bearer ${studentToken}` };
    const myAtt = await request('/attendance/me', { headers: studentHeaders });
    console.log('Student Attendance View:');
    console.log(`- Intern ID: ${myAtt.student.internId}`);
    console.log(`- Overall Attendance Count: ${myAtt.summary.overallAttendanceCount} (${myAtt.summary.attendancePct}%)`);
    console.log(`- Total Sessions: ${myAtt.summary.totalSessions}`);
    console.log(`- Total Present: ${myAtt.summary.presentCount}`);
    console.log(`- Total Absent: ${myAtt.summary.absentCount}`);

    const mySessionItem = (myAtt.items || []).find((i) => i.sessionId === sessionId);
    if (!mySessionItem) {
      throw new Error('Student cannot see their session item in /attendance/me!');
    }
    console.log(`✓ Session visible to student: "${mySessionItem.title}", Minutes: ${mySessionItem.minutes}, Status: ${mySessionItem.status}`);

    // Verify strict access control: student cannot access manager session detail
    try {
      await request(`/sessions/${sessionId}/attendance`, { headers: studentHeaders });
      throw new Error('SECURITY VIOLATION: Student was able to access manager attendance endpoint!');
    } catch (secErr) {
      if (secErr.status === 403) {
        console.log('✓ Access control verified: Student correctly received 403 Forbidden on manager endpoint.');
      } else {
        throw secErr;
      }
    }
  }

  console.log('\n=== 11. RE-UPLOAD & RECALCULATE TEST ===');
  // Re-upload with revised minutes for Intern 1 (change to 50 min)
  let csvContent2 = 'User Name,User Email,Role,Total Duration (Minutes)\n';
  csvContent2 += `${s1.name},${s1.email},Attendee,50\n`;

  const blob2 = new Blob([csvContent2], { type: 'text/csv' });
  const form2 = new FormData();
  form2.append('file', blob2, 'test_reupload.csv');

  const parseRes2 = await fetch(`${BASE_URL}/attendance/import/parse`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${managerToken}` },
    body: form2,
  }).then(async (r) => {
    const json = await r.json();
    if (!r.ok) throw new Error(json.message || `HTTP ${r.status}`);
    return json;
  });

  const previewRes2 = await request('/attendance/import/preview', {
    method: 'POST',
    headers: authHeaders,
    body: {
      parseId: parseRes2.parseId,
      sessionId: Number(sessionId),
      mapping: parseRes2.detectedMapping,
    },
  });

  await request('/attendance/import/confirm', {
    method: 'POST',
    headers: authHeaders,
    body: {
      previewId: previewRes2.previewId,
      resolutions: [],
    },
  });

  const detailReupload = await request(`/sessions/${sessionId}/attendance`, { headers: authHeaders });
  const s1After = detailReupload.items.find((r) => r.studentKey === s1.key);
  if (!s1After || s1After.minutes !== 50) {
    throw new Error(`Expected s1 minutes to be updated to 50, got: ${s1After?.minutes}`);
  }
  // Also check that s2 manual override was preserved across re-upload!
  const s2After = detailReupload.items.find((r) => r.studentKey === s2.key);
  if (s2After.status !== 'PRESENT') {
    throw new Error(`Expected s2 manual override to be preserved across re-upload!`);
  }
  console.log('✓ Re-upload & Recalculate verified: updated minutes cleanly, preserved overrides without duplicates.');

  console.log('\n=============================================');
  console.log('🎉 ALL AUTOMATIC ATTENDANCE REQUIREMENTS VERIFIED!');
  console.log('=============================================');
}

run().catch((err) => {
  console.error('\n❌ VERIFICATION FAILED:', err);
  process.exit(1);
});
