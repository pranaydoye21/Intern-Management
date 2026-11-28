import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import ExcelJS from 'exceljs';
import { DataService } from '../src/storage/dataService.js';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';

async function startTestServer() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'intern-auth-test-'));
  const dataService = new DataService(dir);
  await dataService.init();
  const app = createApp({ dataService, enableRateLimit: false });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    baseUrl,
    dataService,
    close: async () => {
      await new Promise((r) => server.close(r));
      await fs.rm(dir, { recursive: true, force: true });
    },
  };
}

test('Manager login, Student CRUD via numeric key, Excel import preview/confirm, and first-login password flow', async () => {
  const ctx = await startTestServer();
  try {
    // 1. Manager Login
    const mLogin = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: env.managerEmail, password: env.managerPassword, role: 'manager' }),
    });
    assert.equal(mLogin.status, 200);
    const mData = await mLogin.json();
    assert.equal(mData.user.role, 'manager');
    const managerToken = mData.token;

    // 2. Build an XLSX buffer with valid + invalid + duplicate rows (including UTF-8 BOM & messy data)
    const sheetRows = [
      { name: 'Aarav Sharma', internId: 'PSK/INT/2026/#1', phone: '9876500001', email: 'aarav@example.com', track: 'Python Full Stack' },
      { name: 'Priya Nair', internId: 'PSK/INT/2026/#2', phone: '+91 9876500002', email: 'priya@example.com', track: 'MERN Stack' },
      { name: 'Bad Track', internId: 'PSK/INT/2026/#3', phone: '9876500003', email: 'bad@example.com', track: 'Java Spring' },
      { name: 'Bad Phone', internId: 'PSK/INT/2026/#4', phone: '12345', email: 'badp@example.com', track: 'MERN Stack' },
      { name: 'Dup ID', internId: 'PSK/INT/2026/#1', phone: '9876500005', email: 'dup@example.com', track: 'MERN Stack' },
    ];
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Students');
    const headers = Object.keys(sheetRows[0]);
    ws.columns = headers.map((h) => ({ header: h, key: h }));
    for (const r of sheetRows) {
      ws.addRow(r);
    }
    const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());

    const form = new FormData();
    form.append('file', new Blob([xlsxBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'students.xlsx');

    const prevRes = await fetch(`${ctx.baseUrl}/api/students/import/preview`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}` },
      body: form,
    });
    assert.equal(prevRes.status, 200);
    const prevData = await prevRes.json();
    assert.equal(prevData.summary.totalRows, 5);
    assert.equal(prevData.summary.validCount, 2);
    assert.equal(prevData.summary.invalidCount, 3);

    // Filter invalid page
    const invPage = await fetch(`${ctx.baseUrl}/api/students/import/preview/${prevData.previewId}?filter=invalid`, {
      headers: { Authorization: `Bearer ${managerToken}` },
    });
    const invData = await invPage.json();
    assert.equal(invData.items.length, 3);

    // Confirm import (only 2 valid rows imported, no bcrypt executed)
    const confRes = await fetch(`${ctx.baseUrl}/api/students/import/confirm`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ previewId: prevData.previewId }),
    });
    assert.equal(confRes.status, 201);
    const confData = await confRes.json();
    assert.equal(confData.importedCount, 2);

    // Verify raw students.json has pw: null
    const rawStudent = await ctx.dataService.getStudentRawByKey(1);
    assert.equal(rawStudent.pw, null);

    // 3. Edit student via numeric key (not Intern ID!)
    const editRes = await fetch(`${ctx.baseUrl}/api/students/2`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Priya Menon' }),
    });
    assert.equal(editRes.status, 200);
    const edited = await editRes.json();
    assert.equal(edited.student.name, 'Priya Menon');

    // 4. Student first login with Intern ID in body + phone number as password
    const sLogin1 = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ internId: 'PSK/INT/2026/#1', password: '9876500001' }),
    });
    assert.equal(sLogin1.status, 200);
    const sData1 = await sLogin1.json();
    assert.equal(sData1.mustChangePassword, true);

    // Forced password change: reject keeping phone number
    const badChange = await fetch(`${ctx.baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sData1.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ newPassword: '9876500001' }),
    });
    assert.equal(badChange.status, 400);

    // Valid new password -> stores bcrypt hash only now
    const okChange = await fetch(`${ctx.baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sData1.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ newPassword: 'MySecretPassword!1' }),
    });
    assert.equal(okChange.status, 200);
    const okData = await okChange.json();
    assert.equal(okData.mustChangePassword, false);

    // Raw student now has bcrypt hash
    const rawAfter = await ctx.dataService.getStudentRawByKey(1);
    assert.ok(rawAfter.pw && rawAfter.pw.startsWith('$2'));

    // Old phone password now fails
    const failOld = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ internId: 'PSK/INT/2026/#1', password: '9876500001' }),
    });
    assert.equal(failOld.status, 401);

    // New password works
    const okNewLogin = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ internId: 'PSK/INT/2026/#1', password: 'MySecretPassword!1' }),
    });
    assert.equal(okNewLogin.status, 200);
    const okNewData = await okNewLogin.json();
    assert.equal(okNewData.mustChangePassword, false);

    // Student cannot access manager routes
    const forbid = await fetch(`${ctx.baseUrl}/api/students`, {
      headers: { Authorization: `Bearer ${okNewData.token}` },
    });
    assert.equal(forbid.status, 403);
  } finally {
    await ctx.close();
  }
});
