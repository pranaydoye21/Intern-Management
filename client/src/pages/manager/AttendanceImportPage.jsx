import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  UploadCloud,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  ArrowLeft,
  Sparkles,
  Plus,
  Ban,
  Search,
} from 'lucide-react';
import { api, getErrorMessage } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { StatusBadge } from '../../components/StatusBadge';
import { Modal } from '../../components/Modal';
import { useTrackFromRoute } from '../../hooks/useTrackFromRoute';

function StudentPicker({ value, onSelect }) {
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const t = setTimeout(async () => {
      try {
        const res = await api.get('/students/lookup', { params: { q: query } });
        if (active) setOptions(res.data.items || []);
      } catch {
        // ignore lookup errors
      }
    }, 150);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [query, open]);

  return (
    <div className="relative">
      <div className="flex items-center gap-1.5">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={open ? query : value ? `${value.name} (${value.internId})` : query}
            onFocus={() => {
              setOpen(true);
              setQuery('');
            }}
            onChange={(e) => {
              setOpen(true);
              setQuery(e.target.value);
            }}
            placeholder="Search student name or Intern ID..."
            className="input-field !py-1.5 pl-8 text-xs"
          />
        </div>
        {value && (
          <button
            type="button"
            onClick={() => {
              onSelect(null);
              setQuery('');
            }}
            className="text-xs text-slate-400 hover:text-slate-700"
          >
            Clear
          </button>
        )}
      </div>

      {open && (
        <div className="absolute z-30 mt-1 max-h-48 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
          {options.length === 0 ? (
            <div className="px-3 py-2 text-xs text-slate-500">No matching interns</div>
          ) : (
            options.map((st) => (
              <button
                key={st.key}
                type="button"
                onClick={() => {
                  onSelect(st);
                  setOpen(false);
                  setQuery('');
                }}
                className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-blue-50"
              >
                <span className="font-medium text-slate-900">{st.name}</span>
                <span className="font-mono text-[11px] text-slate-500">{st.internId}</span>
              </button>
            ))
          )}
          <div className="border-t border-slate-100 p-1.5 text-right">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-[11px] font-medium text-slate-500 hover:text-slate-800"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const MAPPING_FIELDS = [
  { key: 'fullName', label: 'Full Name' },
  { key: 'firstName', label: 'First Name (if split)' },
  { key: 'lastName', label: 'Last Name (if split)' },
  { key: 'email', label: 'Email Address' },
  { key: 'phone', label: 'Phone / Mobile' },
  { key: 'duration', label: 'Duration / Time Attended' },
  { key: 'joinTime', label: 'Join Time' },
  { key: 'leaveTime', label: 'Leave Time' },
  { key: 'attended', label: 'Attended (Yes/No fallback)' },
];

export function AttendanceImportPage() {
  const toast = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { trackName } = useTrackFromRoute();

  const [step, setStep] = useState(1);
  const [sessions, setSessions] = useState([]);
  const [sessionId, setSessionId] = useState(searchParams.get('sessionId') || '');

  // Quick create session modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newSession, setNewSession] = useState({
    title: '',
    date: new Date().toISOString().slice(0, 10),
    startTime: '19:00',
    durationMinutes: 60,
    minMinutes: 30,
    track: trackName || 'Both',
  });

  useEffect(() => {
    if (trackName) {
      setNewSession((s) => ({ ...s, track: trackName }));
    }
  }, [trackName]);

  // Step 1 -> 2 parsed state
  const [uploading, setUploading] = useState(false);
  const [parsed, setParsed] = useState(null);
  const [mapping, setMapping] = useState({});
  const [mode, setMode] = useState('auto');
  const [saveMapping, setSaveMapping] = useState(true);

  // Step 2 -> 3 dry-run preview state
  const [previewLoading, setPreviewLoading] = useState(false);
  const [preview, setPreview] = useState(null);
  const [resolutions, setResolutions] = useState({}); // unmatchedKey -> { action, student }
  const [previewTab, setPreviewTab] = useState('all');
  const [previewSearch, setPreviewSearch] = useState('');
  const [previewPage, setPreviewPage] = useState(1);
  const [confirming, setConfirming] = useState(false);

  const loadSessions = useCallback(async () => {
    try {
      const res = await api.get('/sessions', {
        params: { track: trackName || undefined, page: 1, limit: 100 }
      });
      const list = res.data.items || [];
      setSessions(list);
      if (!sessionId && list.length > 0) {
        setSessionId(String(list[0].id));
      }
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load sessions'));
    }
  }, [sessionId, trackName, toast]);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  const handleQuickCreateSession = async (e) => {
    e.preventDefault();
    try {
      const res = await api.post('/sessions', newSession);
      const created = res.data.session;
      setSessions((prev) => [created, ...prev]);
      setSessionId(String(created.id));
      setCreateOpen(false);
      toast.success(`Session "${created.title}" created`);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to create session'));
    }
  };

  const handleFileSelected = async (file) => {
    if (!file) return;
    if (!sessionId) {
      toast.error('Select or create a session first');
      return;
    }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await api.post('/attendance/import/parse', fd);
      setParsed(res.data);
      setMapping(res.data.detectedMapping || {});
      setMode(res.data.reportTypeGuess || 'auto');
      setStep(2);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Could not parse webinar.gg report'));
    } finally {
      setUploading(false);
    }
  };

  const handleRunDryRun = async () => {
    setPreviewLoading(true);
    try {
      const res = await api.post('/attendance/import/preview', {
        parseId: parsed.parseId,
        sessionId: Number(sessionId),
        mapping,
        mode,
        saveMapping,
      });
      setPreview(res.data);
      setResolutions({});
      setPreviewTab('all');
      setPreviewPage(1);
      setStep(3);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to generate dry-run preview'));
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleConfirm = async () => {
    setConfirming(true);
    try {
      const resPayload = Object.entries(resolutions).map(([unmatchedKey, val]) => ({
        unmatchedKey,
        action: val.action,
        studentKey: val.student?.key,
      }));
      const res = await api.post('/attendance/import/confirm', {
        previewId: preview.previewId,
        resolutions: resPayload,
      });
      toast.success(
        `Saved attendance: ${res.data.presentCount} present, ${res.data.absentCount} absent${
          res.data.aliasesSaved > 0 ? `, ${res.data.aliasesSaved} alias(es) learned` : ''
        }`
      );
      navigate(`/manager/sessions?selected=${sessionId}`);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to confirm attendance import'));
    } finally {
      setConfirming(false);
    }
  };

  const filteredPreviewRows = useMemo(() => {
    if (!preview?.rows) return [];
    let rows = preview.rows;
    if (previewTab === 'present') rows = rows.filter((r) => r.status === 'PRESENT');
    if (previewTab === 'absent') rows = rows.filter((r) => r.status === 'ABSENT');
    if (previewTab === 'late') rows = rows.filter((r) => r.lateJoin);
    if (previewTab === 'early') rows = rows.filter((r) => r.earlyLeave);
    if (previewSearch.trim()) {
      const q = previewSearch.trim().toLowerCase();
      rows = rows.filter(
        (r) =>
          r.name.toLowerCase().includes(q) ||
          r.internId.toLowerCase().includes(q) ||
          r.email.toLowerCase().includes(q)
      );
    }
    return rows;
  }, [preview, previewTab, previewSearch]);

  const pageSize = 50;
  const totalPages = Math.max(1, Math.ceil(filteredPreviewRows.length / pageSize));
  const pagedRows = filteredPreviewRows.slice((previewPage - 1) * pageSize, previewPage * pageSize);

  const liveCounts = useMemo(() => {
    if (!preview) return { present: 0, absent: 0, unmatched: 0 };
    let extraMapped = 0;
    let ignoredCount = 0;
    const minReq = preview.session?.minMinutes || 30;
    for (const u of preview.unmatched || []) {
      const dec = resolutions[u.unmatchedKey];
      if (dec?.action === 'map' && dec.student) {
        if (u.minutes >= minReq) extraMapped += 1;
      } else if (dec?.action === 'ignore') {
        ignoredCount += 1;
      }
    }
    const resolvedTotal = Object.values(resolutions).filter(
      (r) => (r.action === 'map' && r.student) || r.action === 'ignore'
    ).length;
    return {
      present: preview.summary.presentCount + extraMapped,
      absent: Math.max(0, preview.summary.absentCount - extraMapped),
      unmatched: Math.max(0, preview.summary.unmatchedCount - resolvedTotal),
      ignored: preview.summary.ignoredCount + ignoredCount,
    };
  }, [preview, resolutions]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Webinar.gg Smart Attendance Importer
            </h1>
            {trackName && (
              <span className="rounded bg-blue-100 dark:bg-blue-900/40 px-2.5 py-0.5 text-xs font-semibold text-blue-700 dark:text-blue-300">
                {trackName}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            Auto-detects columns, merges overlapping join/leave intervals, learns aliases, and previews before saving.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs font-semibold">
          {[1, 2, 3].map((n) => (
            <span
              key={n}
              className={`rounded-full px-3 py-1 ${
                step === n
                  ? 'bg-blue-600 text-white'
                  : step > n
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-slate-200 text-slate-600'
              }`}
            >
              {n}. {n === 1 ? 'Upload' : n === 2 ? 'Column Map' : 'Dry-Run & Save'}
            </span>
          ))}
        </div>
      </div>

      {/* STEP 1: Choose Session & Upload */}
      {step === 1 && (
        <div className="panel space-y-5 p-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-[260px] flex-1">
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Target Session (re-importing replaces existing attendance for this session)
              </label>
              <select
                value={sessionId}
                onChange={(e) => setSessionId(e.target.value)}
                className="input-field"
              >
                <option value="">-- Select a session --</option>
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.date} — {s.title} ({s.track}, {s.durationMinutes}m / min {s.minMinutes}m)
                  </option>
                ))}
              </select>
            </div>
            <button type="button" onClick={() => setCreateOpen(true)} className="btn-secondary">
              <Plus className="h-4 w-4" />
              New Session
            </button>
          </div>

          <label
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              handleFileSelected(e.dataTransfer.files?.[0]);
            }}
            className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-6 py-14 text-center transition hover:border-blue-500 hover:bg-blue-50/30"
          >
            <UploadCloud className="h-11 w-11 text-blue-600" />
            <p className="mt-3 text-base font-semibold text-slate-900">
              {uploading ? 'Reading webinar.gg file...' : 'Drop webinar.gg CSV or Excel report here'}
            </p>
            <p className="mt-1 max-w-md text-xs text-slate-500">
              Supports both total-duration exports and multi-row join/leave logs, UTF-8 BOM, and 1,000+ rows.
            </p>
            <span className="btn-primary mt-4 text-xs">Choose File</span>
            <input
              type="file"
              accept=".csv,.xlsx,.xls"
              disabled={uploading}
              onChange={(e) => handleFileSelected(e.target.files?.[0])}
              className="hidden"
            />
          </label>
        </div>
      )}

      {/* STEP 2: Column Mapping */}
      {step === 2 && parsed && (
        <div className="panel space-y-5 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Verify Column Mapping — {parsed.filename}
              </h2>
              <p className="text-xs text-slate-500">
                {parsed.totalRows} attendee rows parsed. Match the columns from your export below.
              </p>
            </div>
            {parsed.savedMappingApplied && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                <Sparkles className="h-3.5 w-3.5" />
                Remembered mapping applied
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {MAPPING_FIELDS.map((field) => (
              <div key={field.key}>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  {field.label}
                </label>
                <select
                  value={mapping[field.key] || ''}
                  onChange={(e) =>
                    setMapping((m) => ({ ...m, [field.key]: e.target.value }))
                  }
                  className="input-field text-xs"
                >
                  <option value="">-- Not mapped --</option>
                  {parsed.headers.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-slate-50 p-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Attendance Duration Calculation Mode
              </label>
              <div className="flex flex-wrap gap-2">
                {[
                  { id: 'auto', label: 'Auto Detect' },
                  { id: 'join_leave', label: 'Join / Leave Timestamps' },
                  { id: 'duration', label: 'Total Duration Column' },
                  { id: 'yes_no', label: 'Attended Yes/No Fallback' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setMode(opt.id)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      mode === opt.id
                        ? 'bg-slate-900 text-white'
                        : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={saveMapping}
                onChange={(e) => setSaveMapping(e.target.checked)}
                className="rounded border-slate-300"
              />
              Remember this column mapping for future imports
            </label>
          </div>

          {/* Sample Rows Peek */}
          <div>
            <p className="mb-2 text-xs font-semibold text-slate-600">
              Sample rows from uploaded report (first 3 rows)
            </p>
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <tr>
                    {parsed.headers.map((h) => (
                      <th key={h} className="px-3 py-2 whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {parsed.sampleRows.slice(0, 3).map((row, idx) => (
                    <tr key={idx}>
                      {parsed.headers.map((h) => (
                        <td key={h} className="px-3 py-2 whitespace-nowrap text-slate-700">
                          {row[h] || '—'}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex items-center justify-between pt-2">
            <button type="button" onClick={() => setStep(1)} className="btn-secondary">
              <ArrowLeft className="h-4 w-4" />
              Back
            </button>
            <button
              type="button"
              onClick={handleRunDryRun}
              disabled={previewLoading}
              className="btn-primary"
            >
              {previewLoading ? 'Matching & Merging...' : 'Preview Attendance (Dry Run)'}
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* STEP 3: Dry-Run Summary + Unmatched Alias Resolution + Confirm */}
      {step === 3 && preview && (
        <div className="space-y-5">
          {preview.warnings?.length > 0 && (
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <div className="space-y-1">
                {preview.warnings.map((w, i) => (
                  <p key={i} className="font-medium">
                    {w}
                  </p>
                ))}
              </div>
            </div>
          )}

          {/* Instant Summary Bar */}
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="panel border-l-4 border-l-emerald-500 p-4">
              <p className="text-xs font-medium text-slate-500">Present (&ge; {preview.session.minMinutes}m)</p>
              <p className="mt-1 text-2xl font-bold text-emerald-700 tabular-nums">{liveCounts.present}</p>
            </div>
            <div className="panel border-l-4 border-l-red-500 p-4">
              <p className="text-xs font-medium text-slate-500">Absent</p>
              <p className="mt-1 text-2xl font-bold text-red-700 tabular-nums">{liveCounts.absent}</p>
            </div>
            <div className="panel border-l-4 border-l-amber-500 p-4">
              <p className="text-xs font-medium text-slate-500">Unmatched</p>
              <p className="mt-1 text-2xl font-bold text-amber-700 tabular-nums">{liveCounts.unmatched}</p>
            </div>
            <div className="panel p-4">
              <p className="text-xs font-medium text-slate-500">Late Join / Early Leave</p>
              <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
                {preview.summary.lateJoinCount} / {preview.summary.earlyLeaveCount}
              </p>
            </div>
          </div>

          {/* Unmatched Resolution Section */}
          {preview.unmatched.length > 0 && (
            <div className="panel border-amber-200 bg-amber-50/40 p-5">
              <div className="mb-3 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Unmatched Participants ({preview.unmatched.length}) — Map once, remembered forever
                </h2>
              </div>

              <div className="space-y-2.5">
                {preview.unmatched.map((u) => {
                  const dec = resolutions[u.unmatchedKey];
                  return (
                    <div
                      key={u.unmatchedKey}
                      className="flex flex-col gap-3 rounded-lg border border-amber-200 bg-white p-3.5 md:flex-row md:items-center md:justify-between"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-900">{u.rawName}</span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-700">
                            {u.minutes} min
                          </span>
                          {dec?.action === 'map' && dec.student && (
                            <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
                              <CheckCircle2 className="h-3 w-3" />
                              Mapped to {dec.student.name}
                            </span>
                          )}
                          {dec?.action === 'ignore' && (
                            <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                              <Ban className="h-3 w-3" />
                              Ignored (Host/Guest)
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500">
                          {u.email || 'No email'} {u.phone ? `• ${u.phone}` : ''}
                        </p>
                        {u.suggestedStudent && !dec && (
                          <button
                            type="button"
                            onClick={() =>
                              setResolutions((prev) => ({
                                ...prev,
                                [u.unmatchedKey]: { action: 'map', student: u.suggestedStudent },
                              }))
                            }
                            className="mt-1 inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700 hover:bg-blue-100"
                          >
                            <Sparkles className="h-3 w-3" />
                            Suggestion: {u.suggestedStudent.name} ({u.suggestedStudent.internId}) —{' '}
                            {Math.round(u.suggestionConfidence * 100)}% match. Click to apply
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 md:w-96">
                        <div className="flex-1">
                          <StudentPicker
                            value={dec?.action === 'map' ? dec.student : null}
                            onSelect={(st) =>
                              setResolutions((prev) => {
                                const next = { ...prev };
                                if (!st) delete next[u.unmatchedKey];
                                else next[u.unmatchedKey] = { action: 'map', student: st };
                                return next;
                              })
                            }
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setResolutions((prev) => ({
                              ...prev,
                              [u.unmatchedKey]:
                                prev[u.unmatchedKey]?.action === 'ignore'
                                  ? undefined
                                  : { action: 'ignore' },
                            }))
                          }
                          className={`btn-secondary !px-2.5 !py-1.5 text-xs ${
                            dec?.action === 'ignore' ? '!bg-slate-900 !text-white' : ''
                          }`}
                        >
                          Ignore
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Student Dry-Run Preview Table */}
          <div className="panel overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { id: 'all', label: 'All Eligible' },
                  { id: 'present', label: 'Present' },
                  { id: 'absent', label: 'Absent' },
                  { id: 'late', label: 'Late Join' },
                  { id: 'early', label: 'Early Leave' },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setPreviewTab(t.id);
                      setPreviewPage(1);
                    }}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                      previewTab === t.id
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={previewSearch}
                onChange={(e) => {
                  setPreviewSearch(e.target.value);
                  setPreviewPage(1);
                }}
                placeholder="Search intern..."
                className="input-field !w-52 !py-1.5 text-xs"
              />
            </div>

            <div className="max-h-96 overflow-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5">Intern ID</th>
                    <th className="px-4 py-2.5">Name</th>
                    <th className="px-4 py-2.5">Track</th>
                    <th className="px-4 py-2.5 text-right">Minutes</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Match / Flags</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedRows.map((r) => (
                    <tr key={r.studentKey}>
                      <td className="px-4 py-2 font-mono">{r.internId}</td>
                      <td className="px-4 py-2 font-medium text-slate-900">{r.name}</td>
                      <td className="px-4 py-2">
                        <StatusBadge value={r.track} />
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums">{r.minutes}</td>
                      <td className="px-4 py-2">
                        <StatusBadge value={r.status} />
                      </td>
                      <td className="px-4 py-2 text-slate-500">
                        <div className="flex flex-wrap gap-1.5">
                          {r.matchMethod && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px]">
                              {r.matchMethod}
                            </span>
                          )}
                          {r.lateJoin && (
                            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-700">
                              Late join
                            </span>
                          )}
                          {r.earlyLeave && (
                            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-700">
                              Early leave
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between border-t border-slate-200 px-4 py-2.5 text-xs text-slate-600">
                <span>
                  Page {previewPage} / {totalPages} ({filteredPreviewRows.length} rows)
                </span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={previewPage <= 1}
                    onClick={() => setPreviewPage((p) => p - 1)}
                    className="btn-secondary !px-2.5 !py-1 text-xs"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={previewPage >= totalPages}
                    onClick={() => setPreviewPage((p) => p + 1)}
                    className="btn-secondary !px-2.5 !py-1 text-xs"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button type="button" onClick={() => setStep(2)} className="btn-secondary">
              <ArrowLeft className="h-4 w-4" />
              Adjust Mapping
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={confirming}
              className="btn-primary px-6"
            >
              <CheckCircle2 className="h-4 w-4" />
              {confirming ? 'Saving Attendance...' : 'Confirm & Save Attendance'}
            </button>
          </div>
        </div>
      )}

      {/* Quick Create Session Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Webinar Session"
        subtitle="Set session duration and minimum attendance minutes."
      >
        <form id="quick-session-form" onSubmit={handleQuickCreateSession} className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Session Title</label>
            <input
              required
              value={newSession.title}
              onChange={(e) => setNewSession((s) => ({ ...s, title: e.target.value }))}
              placeholder="Day 2: Express Middleware & Auth"
              className="input-field"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Date</label>
              <input
                type="date"
                required
                value={newSession.date}
                onChange={(e) => setNewSession((s) => ({ ...s, date: e.target.value }))}
                className="input-field"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Start Time</label>
              <input
                type="time"
                value={newSession.startTime}
                onChange={(e) => setNewSession((s) => ({ ...s, startTime: e.target.value }))}
                className="input-field"
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Track</label>
              <select
                value={newSession.track}
                onChange={(e) => setNewSession((s) => ({ ...s, track: e.target.value }))}
                className="input-field"
              >
                <option value="Both">Both</option>
                <option value="Python Full Stack">Python Full Stack</option>
                <option value="MERN Stack">MERN Stack</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Session (min)</label>
              <input
                type="number"
                min={5}
                value={newSession.durationMinutes}
                onChange={(e) => setNewSession((s) => ({ ...s, durationMinutes: e.target.value }))}
                className="input-field"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Min Present (m)</label>
              <input
                type="number"
                min={1}
                value={newSession.minMinutes}
                onChange={(e) => setNewSession((s) => ({ ...s, minMinutes: e.target.value }))}
                className="input-field"
              />
            </div>
          </div>
        </form>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={() => setCreateOpen(false)} className="btn-secondary">
            Cancel
          </button>
          <button type="submit" form="quick-session-form" className="btn-primary">
            Create Session
          </button>
        </div>
      </Modal>
    </div>
  );
}
