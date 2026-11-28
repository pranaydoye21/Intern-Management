import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import Papa from 'papaparse';
import {
  isValidEmail,
  normalizeEmail,
  normalizeInternId,
  normalizePhone,
  normalizeStudentTrack,
  phoneLast10,
  stripBom,
} from '../utils/normalize.js';

const HEADER_ALIASES = {
  srNo: [
    'sr no',
    'sr. no.',
    'sr. no',
    'sr no.',
    'sr_no',
    's no',
    's.no',
    'sno',
    'serial no',
    'serial number',
    'sr',
  ],
  internId: [
    'intern id',
    'internid',
    'intern_id',
    'id',
    'reg no',
    'registration id',
    'student id',
  ],
  name: [
    'candidate name',
    'candidate_name',
    'name',
    'full name',
    'fullname',
    'student name',
    'intern name',
  ],
  gender: ['gender', 'sex'],
  email: ['email', 'e mail', 'e-mail', 'email address', 'email id', 'mail'],
  phone: [
    'mobile',
    'mobile number',
    'phone',
    'phone number',
    'contact',
    'whatsapp',
    'tel',
  ],
  track: [
    'technology',
    'tech',
    'track',
    'batch',
    'stream',
    'course',
    'program',
    'stack',
  ],
  registrationDate: [
    'registration date',
    'reg date',
    'registered date',
    'registered on',
    'registration_date',
    'reg_date',
  ],
  startDate: [
    'internship start date',
    'start date',
    'internship start',
    'joined date',
    'joining date',
    'internship_start_date',
    'start_date',
  ],
  endDate: [
    'internship end date',
    'end date',
    'internship end',
    'completion date',
    'internship_end_date',
    'end_date',
  ],
  internshipStatus: [
    'internship status',
    'status',
    'intern status',
    'internship_status',
  ],
  registrationSource: [
    'registration source',
    'source',
    'registered source',
    'registration_source',
  ],
  offerLetterStatus: [
    'offer letter status',
    'offer letter',
    'offer status',
    'offer_letter_status',
  ],
  certificateStatus: [
    'certificate status',
    'certificate',
    'certificate_status',
  ],
};

function formatExcelDate(val) {
  if (val === null || val === undefined || val === '') return '';
  if (typeof val === 'number') {
    // Excel date serial number to YYYY-MM-DD
    const date = new Date(Math.round((val - 25569) * 86400 * 1000));
    if (!Number.isNaN(date.getTime())) {
      return date.toISOString().slice(0, 10);
    }
  }
  const str = String(val).trim();
  const dmy = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const [, d, m, y] = dmy;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  return str;
}

function findColumnMapping(headers) {
  const mapping = {};
  for (const rawHeader of headers) {
    const norm = stripBom(String(rawHeader))
      .trim()
      .toLowerCase()
      .replace(/[._-]+/g, ' ')
      .replace(/\s+/g, ' ');
    for (const [field, keywords] of Object.entries(HEADER_ALIASES)) {
      if (!mapping[field] && (keywords.includes(norm) || keywords.some((k) => norm === k))) {
        mapping[field] = rawHeader;
      }
    }
  }
  return mapping;
}

export async function parseSpreadsheetBuffer(buffer, filename = '') {
  const ext = filename.toLowerCase().split('.').pop();
  if (!['xlsx', 'xls', 'csv'].includes(ext)) {
    throw Object.assign(new Error('Unsupported file format. Please upload .xlsx, .xls, or .csv'), {
      status: 400,
    });
  }

  if (ext === 'csv') {
    const text = stripBom(buffer.toString('utf8'));
    if (!text.trim()) {
      throw Object.assign(new Error('Uploaded CSV file is empty'), { status: 400 });
    }
    const result = Papa.parse(text, { header: true, skipEmptyLines: true, dynamicTyping: false });
    if (!result.data || result.data.length === 0) {
      throw Object.assign(new Error('File contains no data rows'), { status: 400 });
    }
    const headers = result.meta.fields || [];
    // papaparse returns objects with string values when dynamicTyping:false
    const rows = result.data.map((row) => {
      const out = {};
      for (const [k, v] of Object.entries(row)) {
        out[k] = v === null || v === undefined ? '' : String(v);
      }
      return out;
    });
    return { headers, rows };
  }

  // xlsx / xls via ExcelJS
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    throw Object.assign(new Error('Unable to parse spreadsheet file. Please verify the format.'), { status: 400 });
  }

  const ws = workbook.worksheets[0];
  if (!ws) {
    throw Object.assign(new Error('Spreadsheet has no sheets'), { status: 400 });
  }

  // Build headers from first row
  const headerRow = ws.getRow(1);
  const colHeaders = [];
  headerRow.eachCell({ includeEmpty: true }, (cell, col) => {
    const h = stripBom(String(cell.text ?? cell.value ?? '')).trim();
    colHeaders.push({ col, header: h || `Column_${col}` });
  });

  if (colHeaders.length === 0) {
    throw Object.assign(new Error('File contains no data rows'), { status: 400 });
  }

  const rows = [];
  ws.eachRow({ includeEmpty: false }, (row, rowIndex) => {
    if (rowIndex === 1) return;
    const rowObj = {};
    let hasValue = false;
    for (const { col, header } of colHeaders) {
      const cell = row.getCell(col);
      let val = '';
      const v = cell.value;
      if (v !== null && v !== undefined && v !== '') {
        if (v instanceof Date) {
          val = v.toISOString().slice(0, 10);
        } else if (typeof v === 'object' && v.richText) {
          val = v.richText.map((r) => r.text).join('');
        } else if (typeof v === 'object' && v.text) {
          val = String(v.text);
        } else if (typeof v === 'number' && Math.abs(v) >= 1e7 && Number.isInteger(v)) {
          val = String(v); // preserve phone numbers
        } else if (typeof v === 'object' && v.formula !== undefined) {
          val = String(v.result ?? '');
        } else {
          val = stripBom(String(v)).trim();
        }
        if (val !== '') hasValue = true;
      }
      rowObj[header] = val;
    }
    if (hasValue) rows.push(rowObj);
  });

  if (rows.length === 0) {
    throw Object.assign(new Error('File contains no data rows'), { status: 400 });
  }

  return { headers: colHeaders.map((h) => h.header), rows };
}

export class StudentImportService {
  constructor(dataService) {
    this.dataService = dataService;
    this.previews = new Map();
  }

  _pruneOldPreviews() {
    const cutoff = Date.now() - 30 * 60 * 1000;
    for (const [id, entry] of this.previews.entries()) {
      if (entry.createdAt < cutoff) {
        this.previews.delete(id);
      }
    }
  }

  async createPreview(buffer, filename, defaultTrack = null) {
    this._pruneOldPreviews();
    const { headers, rows } = await parseSpreadsheetBuffer(buffer, filename);
    const colMap = findColumnMapping(headers);

    const missingColumns = ['name', 'internId', 'phone', 'email'].filter((k) => !colMap[k]);
    if (!colMap.track && !defaultTrack) {
      missingColumns.push('technology / track');
    }

    if (missingColumns.length > 0) {
      throw Object.assign(
        new Error(
          `Missing required columns: ${missingColumns.join(', ')}. Expected: Candidate Name, Intern ID, Mobile, Email, Technology.`
        ),
        { status: 400 }
      );
    }

    const idx = await this.dataService.getStudentIndex();
    const seenIds = new Map(); // internId -> rowNumber
    const seenEmails = new Map();
    const seenPhones = new Map();

    const parsedRows = [];
    const validRows = [];
    let invalidCount = 0;

    for (let i = 0; i < rows.length; i++) {
      const raw = rows[i];
      const rowNum = i + 2; // 1-indexed header + 1

      const rawSrNo = colMap.srNo ? raw[colMap.srNo] : i + 1;
      const rawName = stripBom(String(raw[colMap.name] ?? '')).trim();
      const rawInternId = stripBom(String(raw[colMap.internId] ?? '')).trim();
      const rawGender = colMap.gender ? stripBom(String(raw[colMap.gender] ?? '')).trim() : '';
      const rawPhone = raw[colMap.phone];
      const rawEmail = stripBom(String(raw[colMap.email] ?? '')).trim();
      const rawTrack = colMap.track ? stripBom(String(raw[colMap.track] ?? '')).trim() : '';
      const rawRegDate = colMap.registrationDate ? formatExcelDate(raw[colMap.registrationDate]) : '';
      const rawStartDate = colMap.startDate ? formatExcelDate(raw[colMap.startDate]) : '';
      const rawEndDate = colMap.endDate ? formatExcelDate(raw[colMap.endDate]) : '';
      const rawInternshipStatus = colMap.internshipStatus ? stripBom(String(raw[colMap.internshipStatus] ?? '')).trim() : '';
      const rawRegSource = colMap.registrationSource ? stripBom(String(raw[colMap.registrationSource] ?? '')).trim() : '';
      const rawOfferStatus = colMap.offerLetterStatus ? stripBom(String(raw[colMap.offerLetterStatus] ?? '')).trim() : '';
      const rawCertStatus = colMap.certificateStatus ? stripBom(String(raw[colMap.certificateStatus] ?? '')).trim() : '';

      const errors = [];
      if (!rawName) errors.push('Missing Candidate Name');
      if (!rawInternId) errors.push('Missing Intern ID');
      if (rawPhone === '' || rawPhone === null || rawPhone === undefined) errors.push('Missing Mobile number');
      if (!rawEmail) errors.push('Missing Email');

      const normId = normalizeInternId(rawInternId);
      const normEmail = normalizeEmail(rawEmail);
      const normPhone = normalizePhone(rawPhone);
      const l10 = normPhone ? phoneLast10(normPhone) : '';
      const normTrack = normalizeStudentTrack(rawTrack, defaultTrack);

      if (!normTrack) {
        errors.push(`Invalid technology "${rawTrack || 'empty'}" (expected Python Full Stack or MERN Stack)`);
      }

      if (rawEmail && !isValidEmail(normEmail)) {
        errors.push('Invalid email format');
      }
      if (rawPhone !== '' && rawPhone !== null && rawPhone !== undefined && !normPhone) {
        errors.push('Invalid phone/mobile number (expected 10-15 digits)');
      }

      // Check existing DB duplicates
      if (normId && idx.byInternId.has(normId)) {
        errors.push(`Duplicate Intern ID in system (${normId})`);
      }
      if (normEmail && idx.byEmail.has(normEmail)) {
        errors.push(`Duplicate email in system (${normEmail})`);
      }
      if (l10 && idx.byPhoneLast10.has(l10)) {
        errors.push(`Duplicate phone in system (${normPhone})`);
      }

      // Check in-file duplicates
      if (normId) {
        if (seenIds.has(normId)) {
          errors.push(`Duplicate Intern ID in file (row ${seenIds.get(normId)})`);
        } else {
          seenIds.set(normId, rowNum);
        }
      }
      if (normEmail) {
        if (seenEmails.has(normEmail)) {
          errors.push(`Duplicate email in file (row ${seenEmails.get(normEmail)})`);
        } else {
          seenEmails.set(normEmail, rowNum);
        }
      }
      if (l10) {
        if (seenPhones.has(l10)) {
          errors.push(`Duplicate phone in file (row ${seenPhones.get(l10)})`);
        } else {
          seenPhones.set(l10, rowNum);
        }
      }

      const valid = errors.length === 0;
      const rowObj = {
        rowNum,
        srNo: rawSrNo || i + 1,
        internId: normId || rawInternId,
        name: rawName,
        candidateName: rawName,
        gender: rawGender || '—',
        email: normEmail || rawEmail,
        phone: normPhone || String(rawPhone ?? '').trim(),
        mobile: normPhone || String(rawPhone ?? '').trim(),
        track: normTrack || defaultTrack || 'Python Full Stack',
        technology: normTrack || defaultTrack || 'Python Full Stack',
        registrationDate: rawRegDate || '—',
        startDate: rawStartDate || '—',
        endDate: rawEndDate || '—',
        internshipStatus: rawInternshipStatus || 'Active',
        registrationSource: rawRegSource || '—',
        offerLetterStatus: rawOfferStatus || '—',
        certificateStatus: rawCertStatus || '—',
        valid,
        errors,
      };
      parsedRows.push(rowObj);

      if (valid) {
        validRows.push({
          name: rawName,
          internId: normId,
          phone: normPhone,
          email: normEmail,
          track: normTrack,
          gender: rawGender,
          registrationDate: rawRegDate,
          startDate: rawStartDate,
          endDate: rawEndDate,
          internshipStatus: rawInternshipStatus,
          registrationSource: rawRegSource,
          offerLetterStatus: rawOfferStatus,
          certificateStatus: rawCertStatus,
          srNo: rawSrNo,
        });
      } else {
        invalidCount += 1;
      }
    }

    const previewId = crypto.randomUUID();
    this.previews.set(previewId, {
      createdAt: Date.now(),
      filename,
      totalRows: parsedRows.length,
      validCount: validRows.length,
      invalidCount,
      rows: parsedRows,
      validRows,
    });

    return this.getPreviewPage(previewId, { page: 1, limit: 50, filter: 'all', search: '' });
  }

  getPreviewPage(previewId, { page = 1, limit = 50, filter = 'all', search = '' } = {}) {
    const entry = this.previews.get(previewId);
    if (!entry) {
      throw Object.assign(new Error('Import preview expired or not found. Please upload the file again.'), {
        status: 404,
      });
    }

    let filtered = entry.rows;
    if (filter === 'valid') filtered = filtered.filter((r) => r.valid);
    if (filter === 'invalid') filtered = filtered.filter((r) => !r.valid);

    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      filtered = filtered.filter(
        (r) =>
          r.name.toLowerCase().includes(q) ||
          r.internId.toLowerCase().includes(q) ||
          r.email.toLowerCase().includes(q) ||
          r.phone.toLowerCase().includes(q) ||
          (r.gender && r.gender.toLowerCase().includes(q)) ||
          (r.track && r.track.toLowerCase().includes(q)) ||
          (r.internshipStatus && r.internshipStatus.toLowerCase().includes(q)) ||
          r.errors.some((e) => e.toLowerCase().includes(q))
      );
    }

    const safeLimit = Math.min(5000, Math.max(10, Number(limit) || 50));
    const totalFiltered = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalFiltered / safeLimit));
    const safePage = Math.min(totalPages, Math.max(1, Number(page) || 1));
    const start = (safePage - 1) * safeLimit;
    const items = filtered.slice(start, start + safeLimit);

    return {
      previewId,
      filename: entry.filename,
      summary: {
        totalRows: entry.totalRows,
        validCount: entry.validCount,
        invalidCount: entry.invalidCount,
      },
      pagination: {
        page: safePage,
        limit: safeLimit,
        totalItems: totalFiltered,
        totalPages,
      },
      items,
    };
  }

  async confirmPreview(previewId) {
    const entry = this.previews.get(previewId);
    if (!entry) {
      throw Object.assign(new Error('Import preview expired or not found. Please upload again.'), {
        status: 404,
      });
    }

    if (entry.validRows.length === 0) {
      throw Object.assign(new Error('No valid rows to import'), { status: 400 });
    }

    const inserted = await this.dataService.bulkInsertStudents(entry.validRows);
    this.previews.delete(previewId);

    return {
      importedCount: inserted.length,
      skippedCount: entry.totalRows - inserted.length,
      totalRows: entry.totalRows,
    };
  }
}
