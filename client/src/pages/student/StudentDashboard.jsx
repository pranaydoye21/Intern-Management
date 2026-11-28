import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Percent, CalendarCheck, CheckSquare, AlertTriangle, Clock, KeyRound, Video, Award, CheckCircle2, XCircle, CalendarDays } from 'lucide-react';
import { api, getErrorMessage } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { useToast } from '../../context/ToastContext';
import { StatCard } from '../../components/StatCard';
import { StatusBadge, StudentReviewIndicator } from '../../components/StatusBadge';

export function StudentDashboard() {
  const { user } = useAuth();
  const { socket } = useSocket();
  const toast = useToast();
  const [attData, setAttData] = useState(null);
  const [taskData, setTaskData] = useState(null);
  const [nextSession, setNextSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [checkInCodes, setCheckInCodes] = useState({});
  const [checkingInId, setCheckingInId] = useState(null);

  const loadAll = useCallback(async () => {
    try {
      const [aRes, tRes, sRes] = await Promise.all([
        api.get('/attendance/me'),
        api.get('/tasks', { params: { page: 1, limit: 20 } }),
        api.get('/sessions', { params: { track: user?.track, limit: 10 } }).catch(() => ({ data: { items: [] } })),
      ]);
      setAttData(aRes.data);
      setTaskData(tRes.data);

      // Find next upcoming session
      const todayStr = new Date().toISOString().slice(0, 10);
      const upcoming = (sRes.data.items || []).find((s) => s.date >= todayStr);
      setNextSession(upcoming || null);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load dashboard'));
    } finally {
      setLoading(false);
    }
  }, [user?.track, toast]);

  useEffect(() => {
    loadAll();
    const timer = setInterval(loadAll, 30000);
    return () => clearInterval(timer);
  }, [loadAll]);

  useEffect(() => {
    if (!socket) return;
    const refresh = () => loadAll();
    const onNewTask = ({ task }) => {
      toast.info(`New task assigned: ${task.title}`);
      loadAll();
    };
    const onDeleted = () => {
      loadAll();
    };
    const onReviewed = ({ taskTitle, submission }) => {
      toast.success(
        `Task "${taskTitle}" ${submission.status === 'approved' ? 'approved' : 'needs rework'}`
      );
      loadAll();
    };
    socket.on('task:created', onNewTask);
    socket.on('task:updated', refresh);
    socket.on('task:deleted', onDeleted);
    socket.on('submission:reviewed', onReviewed);
    return () => {
      socket.off('task:created', onNewTask);
      socket.off('task:updated', refresh);
      socket.off('task:deleted', onDeleted);
      socket.off('submission:reviewed', onReviewed);
    };
  }, [socket, loadAll, toast]);

  const handleCheckIn = async (e, sessionId) => {
    e.preventDefault();
    const code = (checkInCodes[sessionId] || '').trim();
    if (!code) return;
    setCheckingInId(sessionId);
    try {
      const res = await api.post(`/attendance/checkin/${sessionId}`, { code });
      toast.success(res.data.message);
      setCheckInCodes((prev) => ({ ...prev, [sessionId]: '' }));
      loadAll();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Check-in failed'));
    } finally {
      setCheckingInId(null);
    }
  };

  const summary = attData?.summary;
  const activeCheckIns = attData?.activeCheckIns || [];
  const counts = taskData?.counts;
  const pendingTasks = (taskData?.items || []).filter((t) => t.viewStatus === 'pending');

  if (loading && !attData) {
    return <div className="py-12 text-center text-sm text-slate-500">Loading your portal...</div>;
  }

  return (
    <div className="space-y-6">
      {/* Intern Welcome Header */}
      <div className="panel p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-bold text-slate-900 dark:text-white">
                Welcome back, {user?.name}
              </h1>
              <span className="rounded-md bg-blue-100 dark:bg-blue-900/40 px-2.5 py-0.5 font-mono text-xs font-bold text-blue-800 dark:text-blue-300">
                {user?.internId}
              </span>
              <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                {user?.track}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Registered email: {user?.email} • Track: {user?.track}
            </p>
          </div>
          <Link
            to="/student/attendance"
            className="btn-secondary !py-1.5 text-xs self-start sm:self-center"
          >
            Full Attendance Log &rarr;
          </Link>
        </div>
      </div>

      {summary?.isLowAttendance && (
        <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
          <div>
            <p className="font-semibold">Low Attendance Warning ({summary.attendancePct}%)</p>
            <p className="text-xs text-red-700">
              Your attendance is below the required {attData.threshold}% threshold. Join upcoming
              webinar.gg sessions for at least 31 minutes to be marked Present.
            </p>
          </div>
        </div>
      )}

      {/* Active Fallback Check-in Code Banner */}
      {activeCheckIns.map((ci) => (
        <div key={ci.sessionId} className="panel border-blue-200 bg-blue-50/50 p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5">
              <KeyRound className="mt-0.5 h-5 w-5 shrink-0 text-blue-600" />
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Live Session Check-in: {ci.title}
                </p>
                <p className="text-xs text-slate-600">
                  {ci.completedAt
                    ? 'Attendance completed & marked Present.'
                    : ci.startedAt
                      ? `Start check-in recorded at ${new Date(ci.startedAt).toLocaleTimeString()}. Re-enter code after ${ci.minMinutes}+ min to complete.`
                      : `Enter the manager's session code at start, then again after ${ci.minMinutes}+ min.`}
                </p>
              </div>
            </div>

            {!ci.completedAt && (
              <form onSubmit={(e) => handleCheckIn(e, ci.sessionId)} className="flex gap-2">
                <input
                  type="text"
                  required
                  value={checkInCodes[ci.sessionId] || ''}
                  onChange={(e) =>
                    setCheckInCodes((p) => ({ ...p, [ci.sessionId]: e.target.value.toUpperCase() }))
                  }
                  placeholder="Enter code"
                  className="input-field !w-36 font-mono text-xs uppercase"
                />
                <button
                  type="submit"
                  disabled={checkingInId === ci.sessionId}
                  className="btn-primary whitespace-nowrap text-xs"
                >
                  {ci.startedAt ? 'Final Check-in' : 'Start Check-in'}
                </button>
              </form>
            )}
          </div>
        </div>
      ))}

      {/* Next Webinar & Stats */}
      {nextSession && (
        <div className="panel p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-l-4 border-l-blue-600 bg-blue-50/50 dark:bg-blue-950/20">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-blue-600 p-2.5 text-white">
              <Video className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-300">
                Next Webinar ({user?.track})
              </p>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">{nextSession.title}</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {new Date(nextSession.date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}{' '}
                {nextSession.startTime && `at ${nextSession.startTime}`} • Min: {nextSession.minMinutes}m
              </p>
            </div>
          </div>
          <Link to="/student/attendance" className="btn-secondary !py-1.5 text-xs self-start sm:self-center">
            View Attendance Rules
          </Link>
        </div>
      )}

      {/* 4 Attendance Summary Counters (Required) + Task Card */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-5">
        <StatCard
          title="Overall Attendance"
          value={summary ? summary.overallAttendanceCount || `${summary.presentCount} / ${summary.totalSessions}` : '0 / 0'}
          subtitle={summary ? `${summary.attendancePct}% attendance rate` : '0%'}
          icon={Percent}
          tone={summary?.isLowAttendance ? 'red' : 'emerald'}
          action={
            <Link to="/student/attendance" className="font-medium text-blue-600 hover:underline">
              Details
            </Link>
          }
        />
        <StatCard
          title="Total Sessions"
          value={summary ? summary.totalSessions : 0}
          subtitle="Assigned webinars"
          icon={CalendarDays}
          tone="blue"
        />
        <StatCard
          title="Total Present"
          value={summary ? summary.presentCount : 0}
          subtitle="> 30 min attended"
          icon={CheckCircle2}
          tone="emerald"
        />
        <StatCard
          title="Total Absent"
          value={summary ? summary.absentCount : 0}
          subtitle="≤ 30 min or missed"
          icon={XCircle}
          tone="red"
        />
        <StatCard
          title="Pending Tasks"
          value={counts ? counts.pending : 0}
          subtitle={`${counts?.submitted ?? 0} submitted`}
          icon={CheckSquare}
          tone="amber"
          action={
            <Link to="/student/tasks" className="font-medium text-blue-600 hover:underline">
              Open tasks
            </Link>
          }
        />
      </div>

      {/* Pending Tasks Preview */}
      <div className="panel overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-slate-900">Pending Tasks</h2>
          <Link to="/student/tasks" className="text-xs font-semibold text-blue-600 hover:underline">
            All tasks
          </Link>
        </div>
        {pendingTasks.length === 0 ? (
          <div className="px-5 py-8 text-center text-sm text-slate-500">
            No pending tasks right now!
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {pendingTasks.slice(0, 5).map((t) => (
              <div
                key={t.id}
                className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <p className="text-sm font-semibold text-slate-900">{t.title}</p>
                  <p className="mt-0.5 line-clamp-1 text-xs text-slate-500">{t.description}</p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-600">
                    <Clock className="h-3.5 w-3.5" />
                    Due {new Date(t.deadline).toLocaleString()}
                  </span>
                  <Link to="/student/tasks" className="btn-primary !px-3 !py-1.5 text-xs">
                    Upload
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Reviewed Submissions & Feedback */}
      <div className="panel overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Award className="h-4 w-4 text-emerald-600" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Latest Marks &amp; Feedback</h2>
          </div>
          <Link to="/student/tasks" className="text-xs font-semibold text-blue-600 hover:underline">
            All reviews
          </Link>
        </div>
        {(taskData?.items || []).filter((t) => t.viewStatus === 'reviewed').length === 0 ? (
          <div className="px-5 py-6 text-center text-xs text-slate-500">
            No graded submissions yet. Completed tasks will show marks and manager remarks here.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-700">
            {(taskData?.items || [])
              .filter((t) => t.viewStatus === 'reviewed')
              .slice(0, 3)
              .map((t) => (
                <div key={t.id} className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{t.title}</h3>
                    {t.mySubmission?.feedback ? (
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800 p-2 rounded border border-slate-200 dark:border-slate-700">
                        &quot;{t.mySubmission.feedback}&quot;
                      </p>
                    ) : (
                      <p className="mt-1 text-xs text-slate-400">No written remarks</p>
                    )}
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <StudentReviewIndicator sub={t.mySubmission} />
                  </div>
                </div>
              ))}
          </div>
        )}
      </div>

      {/* Recent Attendance with Intern ID, Webinar Name, Date, Attended Minutes, Status */}
      <div className="panel overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <CalendarCheck className="h-4 w-4 text-blue-600" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Recent Webinar Sessions</h2>
          </div>
          <Link to="/student/attendance" className="text-xs font-semibold text-blue-600 hover:underline">
            View all
          </Link>
        </div>
        {(attData?.items || []).length === 0 ? (
          <div className="px-5 py-8 text-center text-sm text-slate-500">
            No webinar sessions recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-400">
                <tr>
                  <th className="px-5 py-2.5">Intern ID</th>
                  <th className="px-5 py-2.5">Webinar Name</th>
                  <th className="px-5 py-2.5">Date</th>
                  <th className="px-5 py-2.5 text-right">Attended Minutes</th>
                  <th className="px-5 py-2.5 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                {attData.items.slice(0, 5).map((r) => (
                  <tr key={r.sessionId} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-3 font-mono text-xs font-bold text-slate-700 dark:text-slate-300">
                      {r.internId || user?.internId}
                    </td>
                    <td className="px-5 py-3 font-medium text-slate-900 dark:text-white">
                      {r.title}
                    </td>
                    <td className="px-5 py-3 font-mono text-xs text-slate-500">
                      {r.date}
                    </td>
                    <td className="px-5 py-3 text-right font-mono text-xs">
                      <span className={`inline-block px-2 py-0.5 rounded font-bold ${
                        r.minutes > 30 ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/30' : 'bg-slate-100 text-slate-700 dark:bg-slate-800'
                      }`}>
                        {r.minutes} min
                      </span>
                    </td>
                    <td className="px-5 py-3 text-center">
                      <StatusBadge value={r.status} />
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
