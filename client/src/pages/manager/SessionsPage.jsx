import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Plus,
  UploadCloud,
  CalendarDays,
  Trash2,
  Download,
  ShieldAlert,
  Search,
  KeyRound,
  UserPlus,
} from 'lucide-react';
import { api, downloadProtectedFile, getErrorMessage } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { StatusBadge } from '../../components/StatusBadge';
import { PaginationBar } from '../../components/PaginationBar';
import { Modal } from '../../components/Modal';
import { EmptyState } from '../../components/EmptyState';
import { TrackTabs } from '../../components/TrackTabs';

export function SessionsPage() {
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [track, setTrack] = useState('Python Full Stack');
  const [sessions, setSessions] = useState([]);
  const [selectedId, setSelectedId] = useState(searchParams.get('selected') || '');
  const [loading, setLoading] = useState(true);

  const [detail, setDetail] = useState(null);
  const [detailStatus, setDetailStatus] = useState('all');
  const [detailSearch, setDetailSearch] = useState('');
  const [detailPage, setDetailPage] = useState(1);

  const [createOpen, setCreateOpen] = useState(false);
  const [newSession, setNewSession] = useState({
    title: '',
    date: new Date().toISOString().slice(0, 10),
    startTime: '19:00',
    durationMinutes: 60,
    minMinutes: 30,
    track: 'Python Full Stack',
  });

  const [overrideTarget, setOverrideTarget] = useState(null);
  const [overrideStatus, setOverrideStatus] = useState('PRESENT');
  const [overrideReason, setOverrideReason] = useState('');

  // Check-in Code Modal
  const [checkInModalSession, setCheckInModalSession] = useState(null);
  const [customCode, setCustomCode] = useState('');

  // Registrants Upload
  const [regUploading, setRegUploading] = useState(false);

  useEffect(() => {
    if (track === 'Python Full Stack' || track === 'MERN Stack') {
      setNewSession((s) => ({ ...s, track }));
    }
  }, [track]);

  const loadSessions = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/sessions', { params: { track, page: 1, limit: 50 } });
      const list = res.data.items || [];
      setSessions(list);
      setSelectedId((prev) => (list.some((s) => String(s.id) === String(prev)) ? prev : list[0] ? String(list[0].id) : ''));
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load sessions'));
    } finally {
      setLoading(false);
    }
  }, [track, toast]);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  const loadSessionDetail = useCallback(async () => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    try {
      const res = await api.get(`/sessions/${selectedId}/attendance`, {
        params: {
          status: detailStatus,
          track,
          search: detailSearch,
          page: detailPage,
          limit: 25,
        },
      });
      setDetail(res.data);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load session attendance'));
    }
  }, [selectedId, detailStatus, track, detailSearch, detailPage, toast]);

  useEffect(() => {
    loadSessionDetail();
  }, [loadSessionDetail]);

  const handleCreateSession = async (e) => {
    e.preventDefault();
    try {
      const res = await api.post('/sessions', newSession);
      setCreateOpen(false);
      setNewSession((prev) => ({ ...prev, title: '' }));
      toast.success('Session created');
      setSelectedId(String(res.data.session.id));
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
      if (String(s.id) === String(selectedId)) setSelectedId('');
      loadSessions();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Delete failed'));
    }
  };

  const handleSaveOverride = async (e) => {
    e.preventDefault();
    if (!overrideTarget) return;
    try {
      await api.post(`/sessions/${selectedId}/override`, {
        studentKey: overrideTarget.studentKey,
        status: overrideStatus,
        reason: overrideReason,
      });
      toast.success(`Updated ${overrideTarget.name} to ${overrideStatus}`);
      setOverrideTarget(null);
      setOverrideReason('');
      loadSessionDetail();
      loadSessions();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Override failed'));
    }
  };

  const handleIgnoreUnmatched = async (unmatchedIndex) => {
    try {
      await api.post(`/sessions/${selectedId}/resolve-unmatched`, {
        unmatchedIndex,
        action: 'ignore',
      });
      toast.info('Marked participant as ignored');
      loadSessionDetail();
      loadSessions();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Action failed'));
    }
  };

  const handleRegistrantsUpload = async (file) => {
    if (!file || !selectedId) return;
    setRegUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await api.post(`/sessions/${selectedId}/registrants`, fd);
      toast.success(
        `Registrants linked: ${res.data.matchedCount} matched (${res.data.registeredAbsentCount} registered-but-absent)`
      );
      loadSessionDetail();
      loadSessions();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to import registrants'));
    } finally {
      setRegUploading(false);
    }
  };

  const handleToggleCheckInCode = async (session, active, codeOverride = null) => {
    try {
      const res = await api.post(`/sessions/${session.id}/checkin-code`, {
        active,
        ...(codeOverride ? { code: codeOverride } : {}),
      });
      setCheckInModalSession(res.data.session);
      setCustomCode(res.data.session.checkInCode || '');
      toast.success(active ? `Check-in code active: ${res.data.session.checkInCode}` : 'Check-in code paused');
      loadSessions();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to update check-in code'));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Webinar Sessions</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Track-separated attendance logs, registrants pre-linking, and live check-in code fallback.
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Link
            to={selectedId ? `/manager/import-attendance?sessionId=${selectedId}` : '/manager/import-attendance'}
            className="btn-secondary"
          >
            <UploadCloud className="h-4 w-4" />
            Import Attendance
          </Link>
          <button type="button" onClick={() => setCreateOpen(true)} className="btn-primary">
            <Plus className="h-4 w-4" />
            New Session
          </button>
        </div>
      </div>

      {/* Track Tabs */}
      <div className="panel flex flex-wrap items-center justify-between gap-3 p-4">
        <TrackTabs value={track} onChange={setTrack} />
      </div>

      {/* Sessions Table */}
      <div className="panel overflow-hidden">
        {loading && sessions.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading sessions...</div>
        ) : sessions.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={CalendarDays}
              title={`No sessions in ${track}`}
              description="Create a webinar session and import your webinar.gg attendance sheet."
              action={
                <button type="button" onClick={() => setCreateOpen(true)} className="btn-primary text-xs">
                  Create Session
                </button>
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Session Title</th>
                  <th className="px-4 py-3">Track</th>
                  <th className="px-4 py-3">Rule</th>
                  <th className="px-4 py-3">Breakdown ({track})</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sessions.map((s) => {
                  const isSel = String(s.id) === String(selectedId);
                  return (
                    <tr
                      key={s.id}
                      onClick={() => {
                        setSelectedId(String(s.id));
                        setSearchParams({ selected: String(s.id) });
                        setDetailPage(1);
                      }}
                      className={`cursor-pointer transition ${
                        isSel ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                        {s.date} {s.startTime && <span className="text-slate-400">{s.startTime}</span>}
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-900">
                        <div>{s.title}</div>
                        {s.checkInActive && (
                          <span className="mt-0.5 inline-flex items-center gap-1 rounded bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-blue-700">
                            Check-in Code: {s.checkInCode}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge value={s.track} />
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600">
                        &ge;{s.minMinutes}m / {s.durationMinutes}m
                      </td>
                      <td className="px-4 py-3">
                        {s.importedAt ? (
                          <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold tabular-nums">
                            <span className="rounded bg-emerald-50 px-2 py-0.5 text-emerald-700">
                              {s.stats.presentCount} Present
                            </span>
                            <span className="rounded bg-red-50 px-2 py-0.5 text-red-700">
                              {s.stats.absentCount} Absent
                            </span>
                            {s.stats.unmatchedCount > 0 && (
                              <span className="rounded bg-amber-50 px-2 py-0.5 text-amber-800">
                                {s.stats.unmatchedCount} Unmatched
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">Not imported yet</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => {
                            setCheckInModalSession(s);
                            setCustomCode(s.checkInCode || '');
                          }}
                          className="mr-1 rounded p-1.5 text-slate-500 hover:bg-blue-50 hover:text-blue-700"
                          title="Fallback Check-in Code"
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            downloadProtectedFile(
                              '/reports/export/attendance',
                              { sessionId: s.id, track, format: 'xlsx' },
                              `session-${s.id}.xlsx`
                            )
                          }
                          className="mr-1 rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                          title="Export Excel"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSession(s)}
                          className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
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

      {/* Selected Session Detail Table */}
      {detail && (
        <div className="panel overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                {detail.session.title} — {track}
              </h2>
              <p className="text-xs text-slate-500">
                {detail.summary.presentCount} Present ({detail.summary.attendancePct}%) •{' '}
                {detail.summary.absentCount} Absent • {detail.summary.unmatchedCount} Unmatched
                {detail.registrantsCount > 0 && ` • ${detail.registrantsCount} Registered`}
                {detail.yesNoMode && ' • Yes/No Fallback Mode'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="btn-secondary cursor-pointer text-xs">
                <UserPlus className="h-3.5 w-3.5" />
                {regUploading ? 'Linking...' : 'Import Registrants'}
                <input
                  type="file"
                  accept=".csv,.xlsx,.xls"
                  disabled={regUploading}
                  onChange={(e) => handleRegistrantsUpload(e.target.files?.[0])}
                  className="hidden"
                />
              </label>
              <Link
                to={`/manager/import-attendance?sessionId=${detail.session.id}`}
                className="btn-secondary text-xs"
              >
                <UploadCloud className="h-3.5 w-3.5" />
                {detail.session.importedAt ? 'Re-import Report' : 'Import Report'}
              </Link>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-4 py-3">
            <div className="flex flex-wrap gap-1.5">
              {[
                { id: 'all', label: 'All' },
                { id: 'present', label: 'Present' },
                { id: 'absent', label: 'Absent' },
                ...(detail.registrantsCount > 0
                  ? [{ id: 'registered_absent', label: `Reg. Absent (${detail.summary.registeredAbsentCount})` }]
                  : []),
                { id: 'unmatched', label: `Unmatched (${detail.summary.unmatchedCount})` },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setDetailStatus(t.id);
                    setDetailPage(1);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                    detailStatus === t.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100'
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
                placeholder="Search intern..."
                className="input-field !w-52 !py-1.5 pl-8 text-xs"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-2.5">Intern ID</th>
                  <th className="px-4 py-2.5">Name</th>
                  <th className="px-4 py-2.5">Track</th>
                  <th className="px-4 py-2.5 text-right">Minutes</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Notes / Flags</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {detail.items.map((r, i) => (
                  <tr key={r.studentKey ?? `u-${i}`}>
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-700">{r.internId}</td>
                    <td className="px-4 py-2.5 font-medium text-slate-900">{r.name}</td>
                    <td className="px-4 py-2.5">
                      {r.track !== '-' ? <StatusBadge value={r.track} /> : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums">
                      {r.minutes} min
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge value={r.status} />
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-500">
                      <div className="flex flex-wrap gap-1">
                        {r.registered && r.status === 'ABSENT' && (
                          <span className="rounded bg-rose-50 px-1.5 py-0.5 font-medium text-rose-700">
                            Registered (Absent)
                          </span>
                        )}
                        {r.registered && r.status === 'PRESENT' && (
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-600">
                            Registered
                          </span>
                        )}
                        {r.lateJoin && (
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-700">Late join</span>
                        )}
                        {r.earlyLeave && (
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-700">Early leave</span>
                        )}
                        {r.checkInCompleted && (
                          <span className="rounded bg-blue-50 px-1.5 py-0.5 text-blue-700">Code verified</span>
                        )}
                        {r.override && (
                          <span className="rounded bg-blue-50 px-1.5 py-0.5 text-blue-700">
                            Override: {r.override.reason}
                          </span>
                        )}
                        {r.rowType === 'unmatched' && <span>{r.email || r.phone || 'Unmatched webinar user'}</span>}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {r.rowType === 'student' ? (
                        <button
                          type="button"
                          onClick={() => {
                            setOverrideTarget(r);
                            setOverrideStatus(r.status === 'PRESENT' ? 'ABSENT' : 'PRESENT');
                            setOverrideReason(r.override?.reason || '');
                          }}
                          className="text-xs font-semibold text-blue-600 hover:underline"
                        >
                          Override
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleIgnoreUnmatched(r.unmatchedIndex)}
                          className="text-xs font-medium text-slate-500 hover:text-red-600"
                        >
                          Ignore Host/Guest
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

      {/* New Session Modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create Session">
        <form id="session-create" onSubmit={handleCreateSession} className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Title</label>
            <input
              required
              value={newSession.title}
              onChange={(e) => setNewSession((s) => ({ ...s, title: e.target.value }))}
              placeholder="Day 3: React State & Routing"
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
                <option value="Python Full Stack">Python Full Stack</option>
                <option value="MERN Stack">MERN Stack</option>
                <option value="Both">Both Tracks</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Duration (min)</label>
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
          <button type="submit" form="session-create" className="btn-primary">
            Create Session
          </button>
        </div>
      </Modal>

      {/* Check-in Code Fallback Modal */}
      <Modal
        open={Boolean(checkInModalSession)}
        onClose={() => setCheckInModalSession(null)}
        title="Fallback Check-in Code"
        subtitle={
          checkInModalSession
            ? `${checkInModalSession.title} — students enter code at start and again after ${checkInModalSession.minMinutes}+ min`
            : ''
        }
      >
        {checkInModalSession && (
          <div className="space-y-4">
            {checkInModalSession.checkInCode ? (
              <div className="rounded-xl border border-blue-200 bg-blue-50 p-5 text-center">
                <p className="text-xs font-semibold uppercase tracking-wider text-blue-700">
                  Live Session Check-in Code
                </p>
                <p className="mt-2 font-mono text-4xl font-bold tracking-widest text-slate-900">
                  {checkInModalSession.checkInCode}
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  Status: {checkInModalSession.checkInActive ? 'Active' : 'Paused'}
                </p>
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                No check-in code generated yet. Generate one below when webinar.gg export is unavailable.
              </p>
            )}

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={customCode}
                onChange={(e) => setCustomCode(e.target.value.toUpperCase())}
                placeholder="Optional custom code (e.g. PSK-2026)"
                className="input-field font-mono"
              />
              <button
                type="button"
                onClick={() => handleToggleCheckInCode(checkInModalSession, true, customCode)}
                className="btn-primary whitespace-nowrap text-xs"
              >
                {checkInModalSession.checkInActive ? 'Update / Activate' : 'Generate & Activate'}
              </button>
            </div>

            {checkInModalSession.checkInActive && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => handleToggleCheckInCode(checkInModalSession, false)}
                  className="btn-secondary text-xs"
                >
                  Pause Check-in Code
                </button>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Manual Override Modal */}
      <Modal
        open={Boolean(overrideTarget)}
        onClose={() => setOverrideTarget(null)}
        title="Manual Attendance Override"
        subtitle={overrideTarget ? `${overrideTarget.name} (${overrideTarget.internId})` : ''}
      >
        <form id="override-form" onSubmit={handleSaveOverride} className="space-y-4">
          <div className="flex items-center gap-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            Manual overrides require an audit reason and supersede webinar duration rules.
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">New Status</label>
            <select
              value={overrideStatus}
              onChange={(e) => setOverrideStatus(e.target.value)}
              className="input-field"
            >
              <option value="PRESENT">PRESENT</option>
              <option value="ABSENT">ABSENT</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Reason</label>
            <textarea
              required
              minLength={3}
              rows={3}
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              placeholder="e.g. Verified internet drop with mentor confirmation"
              className="input-field"
            />
          </div>
        </form>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={() => setOverrideTarget(null)} className="btn-secondary">
            Cancel
          </button>
          <button type="submit" form="override-form" className="btn-primary">
            Save Override
          </button>
        </div>
      </Modal>
    </div>
  );
}
