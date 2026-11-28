import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CalendarDays,
  UploadCloud,
  Plus,
  Users,
  Search,
  Download,
  Sparkles,
  KeyRound,
  Trash2,
  ShieldAlert,
  RefreshCw,
  AlertCircle,
} from 'lucide-react';
import { api, downloadProtectedFile, getErrorMessage } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { useSocket } from '../../context/SocketContext';
import { StatusBadge } from '../../components/StatusBadge';
import { PaginationBar } from '../../components/PaginationBar';
import { Modal } from '../../components/Modal';
import { EmptyState } from '../../components/EmptyState';
import { formatDate } from '../../utils/dateUtils';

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
        // non-blocking lookup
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
            placeholder="Search intern name or ID..."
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
        <div className="absolute z-30 mt-1 max-h-48 w-full overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-lg">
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
                className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-blue-50 dark:hover:bg-slate-700"
              >
                <span className="font-medium text-slate-900 dark:text-white">{st.name}</span>
                <span className="font-mono text-[11px] text-slate-500">{st.internId}</span>
              </button>
            ))
          )}
          <div className="border-t border-slate-100 dark:border-slate-700 p-1.5 text-right">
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
  { key: 'firstName', label: 'First Name' },
  { key: 'lastName', label: 'Last Name' },
  { key: 'email', label: 'Email Address' },
  { key: 'phone', label: 'Phone / Mobile' },
  { key: 'duration', label: 'Duration / Time Attended' },
  { key: 'joinTime', label: 'Join Time' },
  { key: 'leaveTime', label: 'Leave Time' },
  { key: 'attended', label: 'Attended (Yes/No fallback)' },
];

export function AttendancePage() {
  const toast = useToast();
  const { socket } = useSocket();
  const [searchParams, setSearchParams] = useSearchParams();

  // Category filter: All | Python | MERN
  const [selectedCategory, setSelectedCategory] = useState(
    searchParams.get('category') || 'All'
  );
  const effectiveCategoryTrack =
    selectedCategory === 'Python'
      ? 'Python Full Stack'
      : selectedCategory === 'MERN'
      ? 'MERN Stack'
      : 'All';
  const trackCode = selectedCategory === 'Python' ? 'PY' : selectedCategory === 'MERN' ? 'MERN' : 'ALL';

  const [activeTab, setActiveTab] = useState(searchParams.get('tab') || 'sessions'); // 'sessions' | 'students'
  const [sessions, setSessions] = useState([]);
  const [selectedSessionId, setSelectedSessionId] = useState(searchParams.get('sessionId') || '');
  const [loadingSessions, setLoadingSessions] = useState(true);

  // Selected session detail
  const [detail, setDetail] = useState(null);
  const [detailStatus, setDetailStatus] = useState('all');
  const [detailSearch, setDetailSearch] = useState('');
  const [detailPage, setDetailPage] = useState(1);

  // Student-wise tab data
  const [studentReport, setStudentReport] = useState(null);
  const [studentSearch, setStudentSearch] = useState('');
  const [lowOnly, setLowOnly] = useState(searchParams.get('lowOnly') === '1');
  const [studentPage, setStudentPage] = useState(1);
  const [loadingStudents, setLoadingStudents] = useState(false);

  // Create session modal + Webinar.gg picker
  const [createOpen, setCreateOpen] = useState(false);
  const [webinarOptions, setWebinarOptions] = useState([]);
  const [webinarApiConfigured, setWebinarApiConfigured] = useState(false);
  const [loadingWebinars, setLoadingWebinars] = useState(false);
  const [syncingSessionId, setSyncingSessionId] = useState(null);
  const [newSession, setNewSession] = useState({
    title: '',
    date: new Date().toISOString().slice(0, 10),
    startTime: '19:00',
    durationMinutes: 60,
    minMinutes: 30,
    track: selectedCategory === 'MERN' ? 'MERN Stack' : selectedCategory === 'Python' ? 'Python Full Stack' : 'Both',
    webinarId: '',
  });

  // Manual correction / override modal
  const [overrideTarget, setOverrideTarget] = useState(null);
  const [overrideStatus, setOverrideStatus] = useState('PRESENT');
  const [overrideMinutes, setOverrideMinutes] = useState(35);
  const [overrideReason, setOverrideReason] = useState('');
  const [savingCorrection, setSavingCorrection] = useState(false);

  // Session Date Filter
  const [sessionDateFilter, setSessionDateFilter] = useState('');

  // Check-in code modal
  const [checkInModalSession, setCheckInModalSession] = useState(null);
  const [customCode, setCustomCode] = useState('');

  // 3-Step Import Wizard Modal
  const [importOpen, setImportOpen] = useState(searchParams.get('import') === '1');
  const [wizardStep, setWizardStep] = useState(1);
  const [wizardSessionId, setWizardSessionId] = useState('');
  const [wizardUploading, setWizardUploading] = useState(false);
  const [parsedReport, setParsedReport] = useState(null);
  const [columnMapping, setColumnMapping] = useState({});
  const [calculationMode, setCalculationMode] = useState('auto');
  const [saveMappingChecked] = useState(true);
  const [previewDryRun, setPreviewDryRun] = useState(null);
  const [resolutions, setResolutions] = useState({});
  const [confirmingImport, setConfirmingImport] = useState(false);

  // Load sessions
  const loadSessions = useCallback(async () => {
    setLoadingSessions(true);
    try {
      const res = await api.get('/sessions', {
        params: { track: effectiveCategoryTrack, page: 1, limit: 100 },
      });
      const list = res.data.items || [];
      setSessions(list);
      if (list.length > 0 && !selectedSessionId) {
        setSelectedSessionId(String(list[0].id));
      }
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load sessions'));
    } finally {
      setLoadingSessions(false);
    }
  }, [effectiveCategoryTrack, selectedSessionId, toast]);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  const loadWebinarOptions = useCallback(async () => {
    setLoadingWebinars(true);
    try {
      const res = await api.get('/sessions/webinars/list');
      setWebinarApiConfigured(Boolean(res.data?.configured));
      setWebinarOptions(res.data?.items || []);
    } catch {
      setWebinarOptions([]);
    } finally {
      setLoadingWebinars(false);
    }
  }, []);

  useEffect(() => {
    if (createOpen) {
      loadWebinarOptions();
    }
  }, [createOpen, loadWebinarOptions]);

  // Load session detail
  const loadSessionDetail = useCallback(async () => {
    if (!selectedSessionId) {
      setDetail(null);
      return;
    }
    try {
      const res = await api.get(`/sessions/${selectedSessionId}/attendance`, {
        params: {
          track: effectiveCategoryTrack,
          status: detailStatus,
          search: detailSearch,
          page: detailPage,
          limit: 25,
        },
      });
      setDetail(res.data);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load session detail'));
    }
  }, [selectedSessionId, effectiveCategoryTrack, detailStatus, detailSearch, detailPage, toast]);

  useEffect(() => {
    if (activeTab === 'sessions') {
      loadSessionDetail();
    }
  }, [activeTab, loadSessionDetail]);

  useEffect(() => {
    if (!socket) return undefined;
    const onSynced = () => {
      loadSessions();
      if (activeTab === 'sessions') loadSessionDetail();
    };
    socket.on('session:synced', onSynced);
    return () => {
      socket.off('session:synced', onSynced);
    };
  }, [socket, activeTab, loadSessions, loadSessionDetail]);

  const handleSyncWebinarNow = async (session) => {
    if (!session?.id) return;
    setSyncingSessionId(session.id);
    try {
      const res = await api.post(`/sessions/${session.id}/sync-webinar`);
      const r = res.data?.result;
      toast.success(
        `Synced "${session.title}": ${r?.presentCount ?? 0} present, ${r?.absentCount ?? 0} absent`
      );
      loadSessions();
      if (String(selectedSessionId) === String(session.id)) {
        loadSessionDetail();
      }
    } catch (err) {
      toast.error(getErrorMessage(err, 'Auto-sync failed - upload CSV instead'));
      loadSessions();
      if (String(selectedSessionId) === String(session.id)) {
        loadSessionDetail();
      }
    } finally {
      setSyncingSessionId(null);
    }
  };

  // Load Student-wise report
  const loadStudentReport = useCallback(async () => {
    setLoadingStudents(true);
    try {
      const res = await api.get('/reports/students', {
        params: {
          track: effectiveCategoryTrack,
          search: studentSearch,
          lowOnly,
          page: studentPage,
          limit: 25,
        },
      });
      setStudentReport(res.data);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load student-wise report'));
    } finally {
      setLoadingStudents(false);
    }
  }, [effectiveCategoryTrack, studentSearch, lowOnly, studentPage, toast]);

  useEffect(() => {
    if (activeTab === 'students') {
      loadStudentReport();
    }
  }, [activeTab, loadStudentReport]);

  const handleCreateSession = async (e) => {
    e.preventDefault();
    try {
      const res = await api.post('/sessions', newSession);
      toast.success(`Session "${newSession.title}" created`);
      setCreateOpen(false);
      setSelectedSessionId(String(res.data.session.id));
      loadSessions();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to create session'));
    }
  };

  const handleDeleteSession = async (s) => {
    if (!window.confirm(`Delete session "${s.title}" and its attendance data?`)) return;
    try {
      await api.delete(`/sessions/${s.id}`);
      toast.success('Session deleted');
      if (String(s.id) === String(selectedSessionId)) setSelectedSessionId('');
      loadSessions();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to delete session'));
    }
  };

  const openCorrectionModal = (r) => {
    setOverrideTarget(r);
    setOverrideStatus(r.status === 'ABSENT' ? 'PRESENT' : r.status);
    setOverrideMinutes(r.status === 'ABSENT' && r.minutes <= 30 ? 35 : r.minutes);
    setOverrideReason(r.override?.reason || '');
  };

  const handleSaveOverride = async (e) => {
    e.preventDefault();
    if (!overrideTarget) return;
    setSavingCorrection(true);
    try {
      await api.post(`/sessions/${selectedSessionId}/override`, {
        studentKey: overrideTarget.studentKey,
        status: overrideStatus,
        minutes: Number(overrideMinutes),
        reason: overrideReason,
      });
      toast.success(`Attendance correction saved for ${overrideTarget.name}`);
      setOverrideTarget(null);
      setOverrideReason('');
      loadSessionDetail();
      loadSessions();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Correction failed'));
    } finally {
      setSavingCorrection(false);
    }
  };

  const handleToggleCheckInCode = async (session, active, codeVal = null) => {
    try {
      const res = await api.post(`/sessions/${session.id}/checkin-code`, {
        active,
        ...(codeVal ? { code: codeVal } : {}),
      });
      setCheckInModalSession(res.data.session);
      setCustomCode(res.data.session.checkInCode || '');
      toast.success(active ? `Check-in code active: ${res.data.session.checkInCode}` : 'Check-in code paused');
      loadSessions();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to update check-in code'));
    }
  };

  // ─── 3-STEP IMPORT WIZARD HANDLERS ───
  const startWizard = (targetSessionId = null) => {
    setWizardSessionId(targetSessionId ? String(targetSessionId) : selectedSessionId || (sessions[0] ? String(sessions[0].id) : ''));
    setWizardStep(1);
    setParsedReport(null);
    setPreviewDryRun(null);
    setResolutions({});
    setImportOpen(true);
  };

  const handleWizardFileUpload = async (file) => {
    if (!file) return;
    if (!wizardSessionId) {
      toast.error('Please choose or create a session first');
      return;
    }
    setWizardUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await api.post('/attendance/import/parse', fd);
      setParsedReport(res.data);
      setColumnMapping(res.data.detectedMapping || {});
      setCalculationMode(res.data.reportTypeGuess || 'auto');
      setWizardStep(2);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Could not parse webinar.gg file'));
    } finally {
      setWizardUploading(false);
    }
  };

  const handleRunDryRun = async () => {
    try {
      const res = await api.post('/attendance/import/preview', {
        parseId: parsedReport.parseId,
        sessionId: Number(wizardSessionId),
        mapping: columnMapping,
        mode: calculationMode,
        saveMapping: saveMappingChecked,
      });
      setPreviewDryRun(res.data);
      setResolutions({});
      setWizardStep(3);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Dry-run preview failed'));
    }
  };

  const handleConfirmImport = async () => {
    setConfirmingImport(true);
    try {
      const resPayload = Object.entries(resolutions).map(([unmatchedKey, val]) => ({
        unmatchedKey,
        action: val.action,
        studentKey: val.student?.key,
      }));
      const res = await api.post('/attendance/import/confirm', {
        previewId: previewDryRun.previewId,
        resolutions: resPayload,
      });
      toast.success(
        `Attendance saved: ${res.data.presentCount} present, ${res.data.absentCount} absent`
      );
      setImportOpen(false);
      loadSessions();
      loadSessionDetail();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to save attendance'));
    } finally {
      setConfirmingImport(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Webinar Attendance
            </h1>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                selectedCategory === 'Python'
                  ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300'
                  : selectedCategory === 'MERN'
                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                  : 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300'
              }`}
            >
              {effectiveCategoryTrack}
            </span>
          </div>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            Webinar.gg automated host sheet import, 30-minute attendance rule, and multi-track logs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => startWizard()}
            className="btn-primary !py-1.5 text-xs"
          >
            <UploadCloud className="h-3.5 w-3.5" />
            Import Report
          </button>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="btn-secondary !py-1.5 text-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            New Session
          </button>
        </div>
      </div>

      {/* Category Tabs & Webinar.gg Policy Banner */}
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          {[
            { id: 'All', label: 'All Sessions' },
            { id: 'Python', label: 'Python Full Stack' },
            { id: 'MERN', label: 'MERN Stack' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setSelectedCategory(tab.id);
                setSearchParams((prev) => {
                  const next = new URLSearchParams(prev);
                  next.set('category', tab.id);
                  return next;
                });
              }}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                selectedCategory === tab.id
                  ? tab.id === 'Python'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : tab.id === 'MERN'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'bg-slate-900 text-white dark:bg-slate-700 shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Webinar.gg Rule Banner */}
        <div className="p-3 bg-blue-50/70 dark:bg-blue-950/30 rounded-xl border border-blue-200 dark:border-blue-900 text-xs text-blue-900 dark:text-blue-300 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-bold">Webinar.gg Sync &amp; Attendance Rules:</span>
            <span>60 min meeting • &ge;30 mins = <strong className="text-emerald-700 dark:text-emerald-300">PRESENT</strong> • &lt;30 mins = <strong className="text-red-700 dark:text-red-300">ABSENT</strong> • Auto-sync runs 15 min after end (+60 min re-sync)</span>
          </div>
          <span className="rounded bg-blue-100 dark:bg-blue-900/60 px-2 py-0.5 text-[11px] font-semibold text-blue-800 dark:text-blue-200">
            Host &amp; Moderator Excluded
          </span>
        </div>
      </div>

      {/* Tabs Switcher: Sessions vs Student-wise */}
      <div className="border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
        <div className="flex gap-4">
          <button
            type="button"
            onClick={() => {
              setActiveTab('sessions');
              setSearchParams((prev) => {
                const next = new URLSearchParams(prev);
                next.set('tab', 'sessions');
                return next;
              });
            }}
            className={`flex items-center gap-2 py-3 border-b-2 text-xs font-bold transition ${
              activeTab === 'sessions'
                ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <CalendarDays className="h-4 w-4" />
            Sessions &amp; Attendance Logs ({sessions.length})
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('students');
              setSearchParams((prev) => {
                const next = new URLSearchParams(prev);
                next.set('tab', 'students');
                return next;
              });
            }}
            className={`flex items-center gap-2 py-3 border-b-2 text-xs font-bold transition ${
              activeTab === 'students'
                ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Users className="h-4 w-4" />
            Student-Wise Attendance %
          </button>
        </div>
      </div>

      {/* ── TAB 1: SESSIONS VIEW ── */}
      {activeTab === 'sessions' && (
        <div className="space-y-6">
          {/* Top Sessions Table */}
          <div className="panel overflow-hidden">
            <div className="p-4 border-b border-slate-100 dark:border-slate-700/60 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Webinar Sessions
                </h2>
                <span className="text-xs text-slate-500">
                  Select a session to inspect attendance or re-upload host report.
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                  <CalendarDays className="h-3.5 w-3.5 text-slate-400" />
                  <span>Date:</span>
                  <input
                    type="date"
                    value={sessionDateFilter}
                    onChange={(e) => setSessionDateFilter(e.target.value)}
                    className="input-field !w-auto !py-1 text-xs"
                  />
                  {sessionDateFilter && (
                    <button
                      type="button"
                      onClick={() => setSessionDateFilter('')}
                      className="text-xs text-slate-400 hover:text-slate-700 underline"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setCreateOpen(true)}
                  className="btn-primary !py-1.5 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" />
                  New Session
                </button>
              </div>
            </div>

            {loadingSessions && sessions.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">Loading sessions...</div>
            ) : sessions.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={CalendarDays}
                  title="No webinar sessions found"
                  description="Create a session and upload your webinar.gg CSV/Excel attendance sheet."
                  action={
                    <button type="button" onClick={() => setCreateOpen(true)} className="btn-primary text-xs">
                      Create Session
                    </button>
                  }
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold border-b border-slate-200 dark:border-slate-700">
                    <tr>
                      <th className="px-4 py-2.5">Date &amp; Time</th>
                      <th className="px-4 py-2.5">Session Title</th>
                      <th className="px-4 py-2.5">Track</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Present</th>
                      <th className="px-4 py-2.5">Absent</th>
                      <th className="px-4 py-2.5">Unmatched</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
                    {(sessionDateFilter ? sessions.filter((s) => s.date === sessionDateFilter) : sessions).map((s) => {
                      const isSelected = String(s.id) === String(selectedSessionId);
                      return (
                        <tr
                          key={s.id}
                          onClick={() => setSelectedSessionId(String(s.id))}
                          className={`cursor-pointer transition ${
                            isSelected
                              ? 'bg-blue-50/70 dark:bg-blue-900/30 font-medium'
                              : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <td className="px-4 py-2.5 font-mono whitespace-nowrap">
                            {formatDate(s.date)} {s.startTime && <span className="text-slate-400 font-normal">({s.startTime})</span>}
                          </td>
                          <td className="px-4 py-2.5 font-semibold text-slate-900 dark:text-white">
                            <div>{s.title}</div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-2">
                              {s.webinarId && (
                                <span className="text-[10px] font-mono text-slate-500">
                                  Webinar: {s.webinarId}
                                </span>
                              )}
                              {s.checkInActive && (
                                <span className="text-[10px] text-blue-600 font-mono">
                                  Check-in: {s.checkInCode}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-2.5">
                            <StatusBadge value={s.track} />
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex flex-col gap-1">
                              {s.syncStatus === 'failed' ? (
                                <>
                                  <span
                                    className="inline-flex w-fit items-center gap-1 rounded bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300 px-2 py-0.5 font-semibold text-[10px]"
                                    title={s.lastSyncError || 'Auto-sync failed'}
                                  >
                                    <AlertCircle className="h-3 w-3" />
                                    Failed{s.lastSyncError ? `: ${s.lastSyncError.slice(0, 32)}...` : ''}
                                  </span>
                                  <span className="text-[10px] text-red-600 dark:text-red-400">
                                    Auto-sync failed - upload CSV instead
                                  </span>
                                </>
                              ) : s.syncStatus === 'synced' || s.importedAt ? (
                                <span className="inline-flex w-fit items-center rounded bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 px-2 py-0.5 font-semibold text-[10px]">
                                  Synced at{' '}
                                  {new Date(s.syncedAt || s.importedAt).toLocaleTimeString([], {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                    hour12: false,
                                  })}
                                </span>
                              ) : (
                                <span className="inline-flex w-fit rounded bg-slate-100 text-slate-600 dark:bg-slate-700 px-2 py-0.5 text-[10px]">
                                  Pending
                                </span>
                              )}
                              {(s.stats?.needsAttentionCount > 0 || s.stats?.unmatchedCount > 0) && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedSessionId(String(s.id));
                                    setDetailStatus('unmatched');
                                    setDetailPage(1);
                                  }}
                                  className="inline-flex w-fit items-center rounded bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200 px-2 py-0.5 text-[10px] font-bold hover:bg-amber-200"
                                >
                                  Needs attention ({s.stats?.needsAttentionCount ?? s.stats?.unmatchedCount})
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-2.5 font-mono font-bold text-emerald-600">
                            {s.stats?.presentCount ?? '—'}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-red-600">
                            {s.stats?.absentCount ?? '—'}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-amber-600">
                            {s.stats?.unmatchedCount || 0}
                          </td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                            {s.webinarId && (
                              <button
                                type="button"
                                onClick={() => handleSyncWebinarNow(s)}
                                disabled={syncingSessionId === s.id}
                                className="mr-1.5 inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300"
                                title="Sync attendance from Webinar.gg API now"
                              >
                                <RefreshCw className={`h-3 w-3 ${syncingSessionId === s.id ? 'animate-spin' : ''}`} />
                                Sync now
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => startWizard(s.id)}
                              className="mr-1.5 p-1 text-slate-500 hover:text-blue-600"
                              title="Import report for this session"
                            >
                              <UploadCloud className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setCheckInModalSession(s);
                                setCustomCode(s.checkInCode || '');
                              }}
                              className="mr-1.5 p-1 text-slate-500 hover:text-blue-600"
                              title="Live Check-in Code"
                            >
                              <KeyRound className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteSession(s)}
                              className="p-1 text-slate-400 hover:text-red-600"
                              title="Delete Session"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Selected Session Detail Attendance Roster */}
          {detail && (
            <div className="panel overflow-hidden">
              <div className="flex flex-col gap-3 border-b border-slate-200 dark:border-slate-700 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">
                      {detail.session.title}
                    </h2>
                    <StatusBadge value={detail.session.track} />
                    <span className="font-mono text-xs text-slate-500">{formatDate(detail.session.date)}</span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Attendance Rule: <strong>&ge; 30 min = Present</strong> • &lt; 30 min = Absent • Host &amp; Moderator Excluded
                  </p>
                  {detail.session.syncStatus === 'failed' && (
                    <p className="mt-1 inline-flex items-center gap-1 rounded bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-950/40 dark:text-red-300">
                      <AlertCircle className="h-3.5 w-3.5" />
                      Auto-sync failed - upload CSV instead
                      {detail.session.lastSyncError ? ` (${detail.session.lastSyncError})` : ''}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {detail.session.webinarId && (
                    <button
                      type="button"
                      onClick={() => handleSyncWebinarNow(detail.session)}
                      disabled={syncingSessionId === detail.session.id}
                      className="btn-secondary text-xs"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${syncingSessionId === detail.session.id ? 'animate-spin' : ''}`} />
                      Sync now
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => startWizard(detail.session.id)}
                    className="btn-primary text-xs"
                    title="Re-upload Google Sheet, Excel, or CSV report"
                  >
                    <UploadCloud className="h-3.5 w-3.5" />
                    {detail.session.importedAt ? 'Re-Upload & Recalculate' : 'Upload Attendance Sheet'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadProtectedFile(
                        '/reports/export/attendance',
                        { sessionId: detail.session.id, track: effectiveCategoryTrack, format: 'xlsx' },
                        `attendance-${detail.session.id}.xlsx`
                      )
                    }
                    className="btn-secondary text-xs"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export .xlsx
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadProtectedFile(
                        '/reports/export/attendance',
                        { sessionId: detail.session.id, track: effectiveCategoryTrack, format: 'csv' },
                        `attendance-${detail.session.id}.csv`
                      )
                    }
                    className="btn-secondary text-xs"
                  >
                    <Download className="h-3.5 w-3.5" />
                    .csv
                  </button>
                </div>
              </div>

              {/* 5 Summary Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 p-4 bg-slate-50/70 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-700">
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-3 shadow-2xs">
                  <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Total Registered</span>
                  <p className="mt-1 text-xl font-bold font-mono text-slate-900 dark:text-white">
                    {detail.summary.totalRegistered ?? detail.summary.eligibleCount ?? 0}
                  </p>
                  <span className="text-[10px] text-slate-400">Assigned interns</span>
                </div>
                <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/40 dark:bg-emerald-950/20 p-3 shadow-2xs">
                  <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 uppercase tracking-wider">Total Present</span>
                  <p className="mt-1 text-xl font-bold font-mono text-emerald-700 dark:text-emerald-300">
                    {detail.summary.totalPresent ?? detail.summary.presentCount ?? 0}
                  </p>
                  <span className="text-[10px] text-emerald-600 dark:text-emerald-400">&gt; 30 min attended</span>
                </div>
                <div className="rounded-xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/40 dark:bg-rose-950/20 p-3 shadow-2xs">
                  <span className="text-[11px] font-semibold text-rose-700 dark:text-rose-300 uppercase tracking-wider">Total Absent</span>
                  <p className="mt-1 text-xl font-bold font-mono text-rose-700 dark:text-rose-300">
                    {detail.summary.totalAbsent ?? detail.summary.absentCount ?? 0}
                  </p>
                  <span className="text-[10px] text-rose-600 dark:text-rose-400">&le; 30 min or missing</span>
                </div>
                <div className="rounded-xl border border-purple-200 dark:border-purple-900/50 bg-purple-50/40 dark:bg-purple-950/20 p-3 shadow-2xs">
                  <span className="text-[11px] font-semibold text-purple-700 dark:text-purple-300 uppercase tracking-wider">Unmatched Participants</span>
                  <p className="mt-1 text-xl font-bold font-mono text-purple-700 dark:text-purple-300">
                    {detail.summary.unmatchedCount ?? 0}
                  </p>
                  <span className="text-[10px] text-purple-600 dark:text-purple-400">Email not in intern DB</span>
                </div>
                <div className="rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50/40 dark:bg-amber-950/20 p-3 shadow-2xs">
                  <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 uppercase tracking-wider">Pending Verification</span>
                  <p className="mt-1 text-xl font-bold font-mono text-amber-700 dark:text-amber-300">
                    {detail.summary.pendingVerificationCount ?? 0}
                  </p>
                  <span className="text-[10px] text-amber-600 dark:text-amber-400">Missing/invalid duration</span>
                </div>
              </div>

              {/* Filters & Search */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 px-4 py-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { id: 'all', label: 'All' },
                    { id: 'present', label: `Present (${detail.summary.totalPresent ?? detail.summary.presentCount ?? 0})` },
                    { id: 'absent', label: `Absent (${detail.summary.totalAbsent ?? detail.summary.absentCount ?? 0})` },
                    { id: 'pending_verification', label: `Pending Verification (${detail.summary.pendingVerificationCount || 0})` },
                    { id: 'unmatched', label: `Unmatched (${detail.summary.unmatchedCount || 0})` },
                  ].map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setDetailStatus(t.id);
                        setDetailPage(1);
                      }}
                      className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                        detailStatus === t.id
                          ? 'bg-slate-900 text-white dark:bg-slate-700'
                          : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 ring-1 ring-slate-200 dark:ring-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={detailSearch}
                    onChange={(e) => {
                      setDetailSearch(e.target.value);
                      setDetailPage(1);
                    }}
                    placeholder="Search by Intern ID, Name, or Email..."
                    className="input-field !w-64 !py-1 pl-8 text-xs"
                  />
                </div>
              </div>

              {/* Roster Table: Intern ID | Intern Name | Registered Email | Attended Minutes | Attendance Status */}
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800 font-semibold border-b border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                    <tr>
                      <th className="px-4 py-2.5">Intern ID</th>
                      <th className="px-4 py-2.5">Intern Name</th>
                      <th className="px-4 py-2.5">Registered Email</th>
                      <th className="px-4 py-2.5 text-right">Attended Minutes</th>
                      <th className="px-4 py-2.5">Attendance Status</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
                    {detail.items.map((r, i) => (
                      <tr key={r.studentKey ?? `u-${i}`} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-2.5 font-mono font-medium text-slate-700 dark:text-slate-300">
                          {r.internId}
                        </td>
                        <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-white">
                          <div className="flex items-center gap-1.5">
                            <span>{r.name}</span>
                            {r.track && r.track !== '-' && <StatusBadge value={r.track} />}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-400">
                          {r.email || '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-bold tabular-nums text-slate-800 dark:text-slate-200">
                          {r.minutes} min
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <StatusBadge value={r.status} />
                            {r.override && (
                              <span
                                className="rounded bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300 px-1.5 py-0.5 text-[10px] font-semibold cursor-help"
                                title={`Corrected: ${r.override.reason} (by ${r.override.by || 'Manager'})`}
                              >
                                Corrected
                              </span>
                            )}
                            {r.checkInCompleted && (
                              <span className="rounded bg-emerald-50 text-emerald-700 px-1.5 py-0.5 text-[10px]">
                                Code Verified
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {r.rowType === 'student' && (
                            <button
                              type="button"
                              onClick={() => openCorrectionModal(r)}
                              className="btn-secondary !px-2.5 !py-1 text-xs font-semibold text-blue-600 hover:text-blue-700"
                            >
                              Correct
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <PaginationBar pagination={detail.pagination} onPageChange={(p) => setDetailPage(p)} />
            </div>
          )}
        </div>
      )}

      {/* ── TAB 2: STUDENT-WISE ATTENDANCE % ── */}
      {activeTab === 'students' && (
        <div className="panel overflow-hidden space-y-4 p-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 dark:border-slate-700/60 pb-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Cumulative Attendance Summary — {effectiveCategoryTrack}
              </h2>
              <p className="text-xs text-slate-500">
                Attendance % = (Present Sessions / Eligible Imported Sessions). Alert threshold &lt; 75%.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  downloadProtectedFile(
                    '/reports/export/students-attendance',
                    { track: effectiveCategoryTrack, format: 'xlsx' },
                    `student_attendance_${trackCode.toLowerCase()}.xlsx`
                  )
                }
                className="btn-secondary text-xs"
              >
                <Download className="h-3.5 w-3.5" />
                Export Excel
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative max-w-xs flex-1">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={studentSearch}
                onChange={(e) => setStudentSearch(e.target.value)}
                placeholder="Search intern..."
                className="input-field !py-1.5 pl-8 text-xs"
              />
            </div>

            <label className="flex items-center gap-2 text-xs font-semibold text-red-600 cursor-pointer">
              <input
                type="checkbox"
                checked={lowOnly}
                onChange={(e) => setLowOnly(e.target.checked)}
                className="rounded border-slate-300"
              />
              Show Only Low Attendance (&lt;75%)
            </label>
          </div>

          {loadingStudents && !studentReport ? (
            <div className="p-8 text-center text-sm text-slate-500">Loading metrics...</div>
          ) : !studentReport || studentReport.items?.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">No student attendance records matching criteria.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    <th className="px-4 py-2.5">Intern ID</th>
                    <th className="px-4 py-2.5">Student Name</th>
                    <th className="px-4 py-2.5">Track</th>
                    <th className="px-4 py-2.5 text-right">Eligible Sessions</th>
                    <th className="px-4 py-2.5 text-right">Present Count</th>
                    <th className="px-4 py-2.5 text-right">Absent Count</th>
                    <th className="px-4 py-2.5 text-right">Total Time</th>
                    <th className="px-4 py-2.5 text-right">Attendance %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
                  {studentReport.items.map((s) => (
                    <tr key={s.key} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-2.5 font-mono">{s.internId}</td>
                      <td className="px-4 py-2.5 font-semibold text-slate-900 dark:text-white">{s.name}</td>
                      <td className="px-4 py-2.5">
                        <StatusBadge value={s.track} />
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono">{s.eligibleSessions}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-emerald-600 font-bold">{s.presentCount}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-red-600">{s.absentCount}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{s.totalMinutes}m</td>
                      <td className="px-4 py-2.5 text-right">
                        <span
                          className={`font-mono font-bold px-2 py-0.5 rounded text-xs ${
                            s.isLowAttendance
                              ? 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300'
                              : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                          }`}
                        >
                          {s.attendancePct}%
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <PaginationBar pagination={studentReport.pagination} onPageChange={(p) => setStudentPage(p)} />
            </div>
          )}
        </div>
      )}

      {/* ── 3-STEP IMPORT REPORT MODAL ── */}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Webinar.gg Smart Attendance Importer"
        subtitle="Automatic column detection, interval merger, and alias memory."
        maxWidth="max-w-4xl"
      >
        <div className="space-y-4">
          {/* Step Indicator */}
          <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-700 pb-3 text-xs font-bold">
            <span className={`px-2.5 py-1 rounded-full ${wizardStep === 1 ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'}`}>
              1. Choose Session &amp; Upload
            </span>
            <span>&rarr;</span>
            <span className={`px-2.5 py-1 rounded-full ${wizardStep === 2 ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'}`}>
              2. Column Mapping
            </span>
            <span>&rarr;</span>
            <span className={`px-2.5 py-1 rounded-full ${wizardStep === 3 ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600'}`}>
              3. Dry-Run &amp; Confirm
            </span>
          </div>

          {/* STEP 1 */}
          {wizardStep === 1 && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Target Webinar Session:
                </label>
                <select
                  value={wizardSessionId}
                  onChange={(e) => setWizardSessionId(e.target.value)}
                  className="input-field text-xs font-medium"
                >
                  <option value="">-- Choose session to import attendance for --</option>
                  {sessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.date} - {s.title} ({s.track}, {s.durationMinutes}m / min {s.minMinutes}m)
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800/50 px-6 py-12 text-center transition hover:border-blue-400 hover:bg-blue-50/30">
                <UploadCloud className="h-10 w-10 text-blue-600" />
                <p className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">
                  {wizardUploading ? 'Analyzing report...' : 'Upload webinar.gg attendee export (.csv, .xlsx)'}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Handles total-duration reports, multi-row join/leave logs, and 1000+ participant rows.
                </p>
                <input
                  type="file"
                  accept=".csv,.xlsx,.xls"
                  disabled={wizardUploading}
                  onChange={(e) => handleWizardFileUpload(e.target.files?.[0])}
                  className="hidden"
                />
              </label>
            </div>
          )}

          {/* STEP 2 */}
          {wizardStep === 2 && parsedReport && (
            <div className="space-y-4">
              <div className="flex items-center justify-between bg-slate-50 dark:bg-slate-800 p-3 rounded-lg border border-slate-200 dark:border-slate-700">
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">{parsedReport.filename}</p>
                  <p className="text-[11px] text-slate-500">{parsedReport.totalRows} attendee records detected.</p>
                </div>
                {parsedReport.savedMappingApplied && (
                  <span className="flex items-center gap-1 text-[11px] font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded">
                    <Sparkles className="h-3 w-3" /> Saved mapping remembered
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {MAPPING_FIELDS.map((f) => (
                  <div key={f.key}>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      {f.label}
                    </label>
                    <select
                      value={columnMapping[f.key] || ''}
                      onChange={(e) => setColumnMapping({ ...columnMapping, [f.key]: e.target.value })}
                      className="input-field text-xs"
                    >
                      <option value="">-- Not mapped --</option>
                      {parsedReport.headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between border-t border-slate-100 dark:border-slate-700 pt-3">
                <button type="button" onClick={() => setWizardStep(1)} className="btn-secondary text-xs">
                  Back
                </button>
                <button type="button" onClick={handleRunDryRun} className="btn-primary text-xs">
                  Generate Dry-Run Preview &rarr;
                </button>
              </div>
            </div>
          )}

          {/* STEP 3 */}
          {wizardStep === 3 && previewDryRun && (
            <div className="space-y-4">
              {/* Dry-run stats */}
              <div className="grid grid-cols-4 gap-3 text-center">
                <div className="panel p-3 border-l-4 border-l-emerald-600">
                  <p className="text-[10px] text-slate-500 uppercase font-bold">Present</p>
                  <p className="text-xl font-bold text-emerald-600">{previewDryRun.summary?.presentCount ?? 0}</p>
                </div>
                <div className="panel p-3 border-l-4 border-l-red-600">
                  <p className="text-[10px] text-slate-500 uppercase font-bold">Absent</p>
                  <p className="text-xl font-bold text-red-600">{previewDryRun.summary?.absentCount ?? 0}</p>
                </div>
                <div className="panel p-3 border-l-4 border-l-amber-600">
                  <p className="text-[10px] text-slate-500 uppercase font-bold">Unmatched</p>
                  <p className="text-xl font-bold text-amber-600">{previewDryRun.summary?.unmatchedCount ?? 0}</p>
                </div>
                <div className="panel p-3 border-l-4 border-l-blue-600">
                  <p className="text-[10px] text-slate-500 uppercase font-bold">Total Eligible</p>
                  <p className="text-xl font-bold text-slate-800 dark:text-slate-200">{previewDryRun.summary?.totalEligible ?? 0}</p>
                </div>
              </div>

              {/* Unmatched Mapping Section */}
              {previewDryRun.unmatched?.length > 0 && (
                <div className="panel p-4 bg-amber-50/50 dark:bg-amber-950/20 border-amber-200 dark:border-amber-800 space-y-2">
                  <p className="text-xs font-bold text-amber-900 dark:text-amber-200">
                    Unmatched Attendees ({previewDryRun.unmatched.length}) — map to student (saved as alias) or ignore:
                  </p>
                  <div className="max-h-48 overflow-y-auto space-y-2 pr-1">
                    {previewDryRun.unmatched.map((u) => {
                      const res = resolutions[u.unmatchedKey];
                      return (
                        <div key={u.unmatchedKey} className="flex items-center justify-between bg-white dark:bg-slate-800 p-2 rounded border border-slate-200 dark:border-slate-700 text-xs gap-2">
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 dark:text-white truncate">{u.rawName}</p>
                            <p className="text-[10px] text-slate-500 font-mono truncate">{u.email || u.phone || 'No email'}</p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <StudentPicker
                              value={res?.student}
                              onSelect={(st) =>
                                setResolutions({
                                  ...resolutions,
                                  [u.unmatchedKey]: { action: 'map', student: st },
                                })
                              }
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setResolutions({
                                  ...resolutions,
                                  [u.unmatchedKey]: { action: 'ignore' },
                                })
                              }
                              className={`btn-secondary !px-2 !py-1 text-[11px] ${
                                res?.action === 'ignore' ? '!bg-slate-900 !text-white' : ''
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

              <div className="flex items-center justify-between border-t border-slate-100 dark:border-slate-700 pt-3">
                <button type="button" onClick={() => setWizardStep(2)} className="btn-secondary text-xs">
                  Back
                </button>
                <button
                  type="button"
                  disabled={confirmingImport}
                  onClick={handleConfirmImport}
                  className="btn-primary text-xs"
                >
                  {confirmingImport ? 'Saving attendance...' : 'Confirm & Save Attendance'}
                </button>
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* Attendance Correction & Audit Log Modal */}
      <Modal
        open={Boolean(overrideTarget)}
        onClose={() => setOverrideTarget(null)}
        title="Attendance Correction & Audit Log"
        subtitle={overrideTarget ? `${overrideTarget.name} (${overrideTarget.internId})` : ''}
      >
        <form onSubmit={handleSaveOverride} className="space-y-4">
          <div className="rounded-lg bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-900 dark:text-amber-200 border border-amber-200 dark:border-amber-900/50">
            <div className="flex items-center gap-1.5 font-semibold mb-1">
              <ShieldAlert className="h-4 w-4 shrink-0 text-amber-600" />
              <span>Admin Correction Audit Policy</span>
            </div>
            <p className="text-[11px] text-amber-800 dark:text-amber-300">
              Manual corrections are safely preserved across report re-imports and recorded in the session audit trail.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-2.5">
              <span className="text-slate-400 block text-[10px] uppercase font-semibold">Current Record</span>
              <div className="mt-1 flex items-center justify-between">
                <span className="font-bold text-slate-800 dark:text-slate-200 font-mono">{overrideTarget?.minutes ?? 0}m attended</span>
                <StatusBadge value={overrideTarget?.status || 'ABSENT'} />
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-2.5">
              <span className="text-slate-400 block text-[10px] uppercase font-semibold">Registered Email</span>
              <p className="mt-1 font-mono text-[11px] text-slate-700 dark:text-slate-300 truncate">
                {overrideTarget?.email || '—'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                New Status
              </label>
              <select
                value={overrideStatus}
                onChange={(e) => setOverrideStatus(e.target.value)}
                className="input-field"
              >
                <option value="PRESENT">PRESENT (&gt; 30 min)</option>
                <option value="ABSENT">ABSENT (&le; 30 min)</option>
                <option value="PENDING_VERIFICATION">PENDING VERIFICATION</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Attended Minutes
              </label>
              <input
                type="number"
                min={0}
                max={600}
                value={overrideMinutes}
                onChange={(e) => setOverrideMinutes(e.target.value)}
                className="input-field font-mono"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Correction Reason (Required)
            </label>
            <textarea
              required
              minLength={2}
              rows={2}
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              placeholder="e.g. Host confirmed technical reconnection issues / verified attendance"
              className="input-field text-xs"
            />
          </div>

          {overrideTarget?.correctionHistory && overrideTarget.correctionHistory.length > 0 && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-3">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center justify-between">
                <span>Previous Correction History</span>
                <span className="text-[10px] text-slate-400 font-mono font-normal">
                  {overrideTarget.correctionHistory.length} audit record(s)
                </span>
              </p>
              <div className="space-y-1.5 max-h-32 overflow-y-auto">
                {overrideTarget.correctionHistory.map((ch, idx) => (
                  <div key={idx} className="text-[11px] border-b border-slate-200 dark:border-slate-700/60 pb-1.5 last:border-none">
                    <div className="flex items-center justify-between font-mono text-[10px] text-slate-500">
                      <span>{new Date(ch.correctedAt).toLocaleString()} by {ch.correctedBy}</span>
                      <span className="font-semibold text-slate-700 dark:text-slate-300">
                        {ch.prevStatus} ({ch.prevMinutes}m) &rarr; {ch.newStatus} ({ch.newMinutes}m)
                      </span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-400 mt-0.5 italic">&quot;{ch.reason}&quot;</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setOverrideTarget(null)}
              className="btn-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingCorrection}
              className="btn-primary"
            >
              {savingCorrection ? 'Saving...' : 'Save Correction'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Check-in Code Modal */}
      <Modal
        open={Boolean(checkInModalSession)}
        onClose={() => setCheckInModalSession(null)}
        title="Fallback Check-in Code"
        subtitle={checkInModalSession ? `${checkInModalSession.title} (Code active for students)` : ''}
      >
        {checkInModalSession && (
          <div className="space-y-4">
            <div className="rounded-xl border border-blue-200 bg-blue-50 p-5 text-center">
              <p className="text-xs font-semibold uppercase text-blue-700">Live Check-in Code</p>
              <p className="mt-2 font-mono text-3xl font-bold tracking-widest text-slate-900">
                {checkInModalSession.checkInCode || 'NONE'}
              </p>
              <p className="mt-1 text-xs text-slate-600">
                Status: {checkInModalSession.checkInActive ? 'Active' : 'Paused'}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={customCode}
                onChange={(e) => setCustomCode(e.target.value.toUpperCase())}
                placeholder="Custom code (e.g. PSK-101)"
                className="input-field font-mono text-xs uppercase"
              />
              <button
                type="button"
                onClick={() => handleToggleCheckInCode(checkInModalSession, true, customCode)}
                className="btn-primary whitespace-nowrap text-xs"
              >
                {checkInModalSession.checkInActive ? 'Update' : 'Activate'}
              </button>
            </div>
            {checkInModalSession.checkInActive && (
              <button
                type="button"
                onClick={() => handleToggleCheckInCode(checkInModalSession, false)}
                className="btn-secondary w-full text-xs"
              >
                Pause Check-in Code
              </button>
            )}
          </div>
        )}
      </Modal>

      {/* New Session Modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create New Webinar Session">
        <form onSubmit={handleCreateSession} className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Session Title</label>
            <input
              required
              value={newSession.title}
              onChange={(e) => setNewSession({ ...newSession, title: e.target.value })}
              placeholder="e.g. Node.js Streams & Production Event Loop"
              className="input-field"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Date</label>
              <input
                type="date"
                required
                value={newSession.date}
                onChange={(e) => setNewSession({ ...newSession, date: e.target.value })}
                className="input-field"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Start Time</label>
              <input
                type="time"
                value={newSession.startTime}
                onChange={(e) => setNewSession({ ...newSession, startTime: e.target.value })}
                className="input-field"
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Track</label>
              <select
                value={newSession.track}
                onChange={(e) => setNewSession({ ...newSession, track: e.target.value })}
                className="input-field"
              >
                <option value="Python Full Stack">Python Full Stack</option>
                <option value="MERN Stack">MERN Stack</option>
                <option value="Both">Both</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Planned (min)</label>
              <input
                type="number"
                min={5}
                value={newSession.durationMinutes}
                onChange={(e) => setNewSession({ ...newSession, durationMinutes: e.target.value })}
                className="input-field"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Min Req (min)</label>
              <input
                type="number"
                min={1}
                value={newSession.minMinutes}
                onChange={(e) => setNewSession({ ...newSession, minMinutes: e.target.value })}
                className="input-field"
              />
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 p-3 space-y-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Link Webinar.gg Webinar (Optional Auto-Sync)
            </label>
            {webinarApiConfigured && webinarOptions.length > 0 && (
              <select
                value={newSession.webinarId}
                onChange={(e) => {
                  const chosen = webinarOptions.find((w) => w.id === e.target.value);
                  setNewSession((prev) => ({
                    ...prev,
                    webinarId: e.target.value,
                    title: prev.title || chosen?.title || '',
                    date: prev.date || chosen?.date || prev.date,
                  }));
                }}
                className="input-field text-xs"
              >
                <option value="">-- Select webinar from webinar.gg API --</option>
                {webinarOptions.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.title} ({w.date || 'Unscheduled'} • {w.id})
                  </option>
                ))}
              </select>
            )}
            <input
              type="text"
              value={newSession.webinarId}
              onChange={(e) => setNewSession({ ...newSession, webinarId: e.target.value })}
              placeholder={
                loadingWebinars
                  ? 'Loading webinar.gg webinars...'
                  : 'Or paste Webinar.gg Webinar ID manually'
              }
              className="input-field font-mono text-xs"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="btn-secondary">
              Cancel
            </button>
            <button type="submit" className="btn-primary">
              Create Session
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
