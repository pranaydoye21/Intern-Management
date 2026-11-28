import React, { useCallback, useEffect, useState } from 'react';
import { CalendarDays, AlertTriangle, KeyRound, CheckCircle2, XCircle, Clock, Info } from 'lucide-react';
import { api, getErrorMessage } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { StatusBadge } from '../../components/StatusBadge';
import { EmptyState } from '../../components/EmptyState';

export function StudentAttendancePage() {
  const { user } = useAuth();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [codes, setCodes] = useState({});
  const [submittingId, setSubmittingId] = useState(null);

  const loadData = useCallback(() => {
    api
      .get('/attendance/me')
      .then((res) => setData(res.data))
      .catch((err) => toast.error(getErrorMessage(err, 'Failed to load attendance')))
      .finally(() => setLoading(false));
  }, [toast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCheckIn = async (e, sessionId) => {
    e.preventDefault();
    const code = (codes[sessionId] || '').trim();
    if (!code) return;
    setSubmittingId(sessionId);
    try {
      const res = await api.post(`/attendance/checkin/${sessionId}`, { code });
      toast.success(res.data.message);
      setCodes((p) => ({ ...p, [sessionId]: '' }));
      loadData();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Check-in failed'));
    } finally {
      setSubmittingId(null);
    }
  };

  if (loading) return <div className="py-12 text-center text-sm text-slate-500">Loading attendance...</div>;

  const student = data?.student || user;
  const summary = data?.summary;
  const items = data?.items || [];
  const activeCheckIns = data?.activeCheckIns || [];

  return (
    <div className="space-y-5">
      {/* Header with Intern Info & Rule Banner */}
      <div className="panel p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold text-slate-900 dark:text-white">My Attendance</h1>
              <span className="rounded-md bg-blue-100 dark:bg-blue-900/40 px-2.5 py-0.5 font-mono text-xs font-bold text-blue-800 dark:text-blue-300">
                {student?.internId || user?.internId}
              </span>
              <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                {student?.track || user?.track}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {student?.name || user?.name} • {student?.email || user?.email}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {summary?.isLowAttendance && <AlertTriangle className="h-5 w-5 text-red-600" />}
            <div
              className={`rounded-xl px-4 py-2 font-mono text-xl font-bold ${
                summary?.isLowAttendance
                  ? 'bg-red-50 text-red-700 border border-red-200'
                  : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
              }`}
            >
              {summary?.attendancePct ?? 100}%
            </div>
          </div>
        </div>

        {/* Attendance Rule Notice */}
        <div className="mt-4 flex items-center gap-2 rounded-lg bg-blue-50/80 dark:bg-blue-950/30 p-2.5 text-xs text-blue-800 dark:text-blue-300 border border-blue-200/60">
          <Info className="h-4 w-4 shrink-0 text-blue-600" />
          <span>
            <strong>Webinar.gg Attendance Rule:</strong> More than 30 minutes (&gt; 30 min) = <strong>PRESENT</strong>. 30 minutes or less (&le; 30 min) or missing = <strong>ABSENT</strong>.
          </span>
        </div>
      </div>

      {/* 4 Required Summary Counters */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="panel p-4 flex flex-col justify-between border-l-4 border-l-blue-600">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Sessions</p>
          <div className="mt-1">
            <span className="text-2xl font-bold text-slate-900 dark:text-white">
              {summary?.totalSessions ?? 0}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">Assigned webinars</p>
        </div>

        <div className="panel p-4 flex flex-col justify-between border-l-4 border-l-emerald-600">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Present</p>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-2xl font-bold text-emerald-600">
              {summary?.presentCount ?? 0}
            </span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          </div>
          <p className="mt-1 text-[11px] text-slate-500">&gt; 30 minutes verified</p>
        </div>

        <div className="panel p-4 flex flex-col justify-between border-l-4 border-l-red-600">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Absent</p>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-2xl font-bold text-red-600">
              {summary?.absentCount ?? 0}
            </span>
            <XCircle className="h-4 w-4 text-red-600" />
          </div>
          <p className="mt-1 text-[11px] text-slate-500">&le; 30m or not joined</p>
        </div>

        <div className="panel p-4 flex flex-col justify-between border-l-4 border-l-purple-600">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Overall Attendance</p>
          <div className="mt-1">
            <span className="text-xl font-bold font-mono text-purple-700 dark:text-purple-300">
              {summary?.overallAttendanceCount ?? `${summary?.presentCount ?? 0} / ${summary?.totalSessions ?? 0}`}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            {summary?.attendancePct ?? 100}% overall rate
          </p>
        </div>
      </div>

      {/* Active Check-in sessions */}
      {activeCheckIns.map((ci) => (
        <div key={ci.sessionId} className="panel border-blue-200 bg-blue-50/50 p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5">
              <KeyRound className="mt-0.5 h-5 w-5 shrink-0 text-blue-600" />
              <div>
                <p className="text-sm font-semibold text-slate-900">Check-in Code: {ci.title}</p>
                <p className="text-xs text-slate-600">
                  {ci.completedAt
                    ? 'Attendance completed and marked Present.'
                    : ci.startedAt
                      ? `Start recorded at ${new Date(ci.startedAt).toLocaleTimeString()}. Enter again after ${ci.minMinutes}+ min.`
                      : `Enter code at start and again after ${ci.minMinutes}+ minutes.`}
                </p>
              </div>
            </div>
            {!ci.completedAt && (
              <form onSubmit={(e) => handleCheckIn(e, ci.sessionId)} className="flex gap-2">
                <input
                  type="text"
                  required
                  value={codes[ci.sessionId] || ''}
                  onChange={(e) =>
                    setCodes((p) => ({ ...p, [ci.sessionId]: e.target.value.toUpperCase() }))
                  }
                  placeholder="Session code"
                  className="input-field !w-36 font-mono text-xs uppercase"
                />
                <button
                  type="submit"
                  disabled={submittingId === ci.sessionId}
                  className="btn-primary whitespace-nowrap text-xs"
                >
                  {ci.startedAt ? 'Final Check-in' : 'Start Check-in'}
                </button>
              </form>
            )}
          </div>
        </div>
      ))}

      {/* Attendance History Table / List */}
      <div className="panel overflow-hidden">
        <div className="border-b border-slate-200 dark:border-slate-700 px-5 py-3.5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-slate-500" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Webinar Attendance Log</h2>
          </div>
          <span className="text-xs text-slate-500">
            {items.length} {items.length === 1 ? 'session' : 'sessions'}
          </span>
        </div>

        {items.length === 0 ? (
          <EmptyState
            icon={CalendarDays}
            title="No sessions recorded yet"
            description="Your webinar.gg session attendance will appear here once the manager uploads the attendance report."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-400">
                <tr>
                  <th className="px-5 py-3">Intern ID</th>
                  <th className="px-5 py-3">Webinar Name</th>
                  <th className="px-5 py-3">Date</th>
                  <th className="px-5 py-3 text-right">Attended Minutes</th>
                  <th className="px-5 py-3 text-center">Status</th>
                  <th className="px-5 py-3">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                {items.map((r) => (
                  <tr key={r.sessionId} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-3.5 font-mono text-xs font-bold text-slate-700 dark:text-slate-300">
                      {r.internId || student?.internId || user?.internId}
                    </td>
                    <td className="px-5 py-3.5">
                      <p className="font-semibold text-slate-900 dark:text-white">{r.title}</p>
                      {r.startTime && (
                        <p className="text-[11px] text-slate-500">Started: {r.startTime}</p>
                      )}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs text-slate-600 dark:text-slate-400">
                      {r.date}
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono">
                      <span className={`inline-block px-2 py-0.5 rounded text-xs font-bold ${
                        r.minutes > 30 
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/30' 
                          : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}>
                        {r.minutes} min
                      </span>
                      <p className="text-[10px] text-slate-400 mt-0.5">
                        {r.minutes > 30 ? '> 30m rule met' : '≤ 30m rule'}
                      </p>
                    </td>
                    <td className="px-5 py-3.5 text-center">
                      <StatusBadge value={r.status} />
                    </td>
                    <td className="px-5 py-3.5 text-xs text-slate-500">
                      <div className="flex flex-wrap gap-1">
                        {r.lateJoin && (
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                            Late join
                          </span>
                        )}
                        {r.earlyLeave && (
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                            Early leave
                          </span>
                        )}
                        {r.overrideReason && (
                          <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-700">
                            {r.overrideReason}
                          </span>
                        )}
                        {!r.lateJoin && !r.earlyLeave && !r.overrideReason && (
                          <span className="text-slate-400">—</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
