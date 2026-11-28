import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Users as UsersIcon,
  CheckSquare as CheckSquareIcon,
  Percent as PercentIcon,
  UploadCloud as UploadCloudIcon,
  AlertTriangle as AlertTriangleIcon,
  Download as DownloadIcon,
  RefreshCw as RefreshCwIcon,
  Plus as PlusIcon,
  Calendar as CalendarIcon,
  Clock as ClockIcon,
  CheckCircle2,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { api, downloadProtectedFile, getErrorMessage } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { StatCard } from '../../components/StatCard';
import { EmptyState } from '../../components/EmptyState';
import { formatDate } from '../../utils/dateUtils';

export function ManagerDashboard() {
  const toast = useToast();

  const [activeCategory, setActiveCategory] = useState('All'); // 'All' | 'Python' | 'MERN'
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [data, setData] = useState(null);
  const [_lowStudents, setLowStudents] = useState([]);
  const [todayTasks, setTodayTasks] = useState([]);
  const [loading, setLoading] = useState(true);

  const effectiveTrackParam =
    activeCategory === 'Python'
      ? 'Python Full Stack'
      : activeCategory === 'MERN'
      ? 'MERN Stack'
      : 'All';

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const params = { track: effectiveTrackParam, startDate, endDate };
      const [dashRes, lowRes, taskRes] = await Promise.all([
        api.get('/reports/dashboard', { params }),
        api.get('/reports/students', {
          params: { track: effectiveTrackParam, startDate, endDate, lowOnly: true, page: 1, limit: 6 },
        }),
        api.get('/tasks', { params: { track: effectiveTrackParam, limit: 50 } }),
      ]);
      setData(dashRes.data);
      setLowStudents(lowRes.data.items || []);

      // Filter tasks due today or active
      const todayStr = new Date().toISOString().slice(0, 10);
      const dueToday = (taskRes.data.items || []).filter(
        (t) => t.deadline && t.deadline.slice(0, 10) === todayStr
      );
      setTodayTasks(dueToday);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load dashboard metrics'));
    } finally {
      setLoading(false);
    }
  }, [effectiveTrackParam, startDate, endDate, toast]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const handleExport = async (type, format) => {
    try {
      const endpoint = type === 'attendance' ? '/reports/export/attendance' : '/reports/export/tasks';
      await downloadProtectedFile(
        endpoint,
        { track: effectiveTrackParam, startDate, endDate, format },
        `${type}-${activeCategory.toLowerCase()}-report.${format}`
      );
      toast.success(`Exported ${type} report (${format.toUpperCase()})`);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Export failed'));
    }
  };

  const cards = data?.cards;
  const charts = data?.charts;
  const storage = cards?.storage;
  const todayStats = cards?.todayStats;

  return (
    <div className="space-y-6">
      {/* SECTION 1: HEADER & STAT CARDS */}
      <div className="flex flex-col gap-4">
        {/* Header & Category Switcher */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                Intern Operations Dashboard
              </h1>
              <span className="rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 px-2.5 py-0.5 text-xs font-bold border border-slate-200 dark:border-slate-700">
                {activeCategory === 'All' ? 'Combined View' : activeCategory}
              </span>
            </div>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Overview of 1000+ interns across Python Full Stack and MERN Stack cohorts.
            </p>
          </div>

          {/* Quick Navigation Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <Link to="/manager/python" className="btn-secondary !py-1.5 text-xs">
              <UsersIcon className="h-3.5 w-3.5 text-blue-500" />
              Python Interns
            </Link>
            <Link to="/manager/mern" className="btn-secondary !py-1.5 text-xs">
              <UsersIcon className="h-3.5 w-3.5 text-emerald-500" />
              MERN Interns
            </Link>
            <Link to="/manager/create-task" className="btn-secondary !py-1.5 text-xs">
              <PlusIcon className="h-3.5 w-3.5" />
              Create Task
            </Link>
            <Link to="/manager/attendance" className="btn-primary !py-1.5 text-xs">
              <UploadCloudIcon className="h-3.5 w-3.5" />
              Attendance
            </Link>
          </div>
        </div>

        {/* Filter Bar: Category Tabs + Date Range + Export */}
        <div className="panel flex flex-wrap items-center justify-between gap-3 p-3.5 border-slate-200 dark:border-slate-800 shadow-sm">
          {/* Category Tabs */}
          <div className="flex items-center gap-1.5">
            {[
              { id: 'All', label: 'All Categories' },
              { id: 'Python', label: 'Python Full Stack' },
              { id: 'MERN', label: 'MERN Stack' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveCategory(tab.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                  activeCategory === tab.id
                    ? tab.id === 'Python'
                      ? 'bg-blue-600 text-white shadow-sm'
                      : tab.id === 'MERN'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'bg-slate-900 text-white dark:bg-slate-700 shadow-sm'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Date Filter & Export */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 text-xs">
              <span className="text-slate-500 font-semibold">Date:</span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="input-field !w-32 !py-1 text-xs"
                title="Start date"
              />
              <span className="text-slate-400">to</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="input-field !w-32 !py-1 text-xs"
                title="End date"
              />
              {(startDate || endDate) && (
                <button
                  type="button"
                  onClick={() => {
                    setStartDate('');
                    setEndDate('');
                  }}
                  className="text-xs text-blue-600 hover:underline ml-1"
                >
                  Reset
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 ml-2 border-l border-slate-200 dark:border-slate-700 pl-2">
              <button
                type="button"
                onClick={() => handleExport('attendance', 'xlsx')}
                className="btn-secondary !py-1 text-xs"
              >
                <DownloadIcon className="h-3 w-3" />
                Attendance .xlsx
              </button>
              <button
                type="button"
                onClick={loadDashboard}
                disabled={loading}
                className="btn-secondary !px-2 !py-1"
                title="Refresh Metrics"
              >
                <RefreshCwIcon className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>
        </div>

        {/* Storage alert banner if high */}
        {storage?.warningTriggered && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/30 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
            <div className="flex items-center gap-2">
              <AlertTriangleIcon className="h-4 w-4 shrink-0 text-amber-600" />
              <span>
                <strong>Storage alert ({storage.usedPct}% used):</strong> {storage.totalMB} MB of{' '}
                {storage.limitMB} MB limit. Run cleanup to reclaim disk space.
              </span>
            </div>
            <Link to="/manager/settings" className="font-bold underline">
              Storage Settings &rarr;
            </Link>
          </div>
        )}

        {/* 7 KEY METRIC STAT CARDS */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-3.5">
          {/* 1. Total Interns */}
          <StatCard
            title="Total Interns"
            value={cards ? cards.totalInterns : '—'}
            subtitle="Across all cohorts"
            icon={UsersIcon}
            tone="blue"
            action={
              <Link to="/manager/python" className="text-xs font-semibold text-blue-600 hover:underline">
                View All
              </Link>
            }
          />

          {/* 2. Python Interns */}
          <StatCard
            title="Python Interns"
            value={cards ? cards.pythonInterns : '—'}
            subtitle="Python Full Stack"
            icon={UsersIcon}
            tone="blue"
            action={
              <Link to="/manager/python" className="text-xs font-semibold text-blue-600 hover:underline">
                Python Track &rarr;
              </Link>
            }
          />

          {/* 3. MERN Interns */}
          <StatCard
            title="MERN Interns"
            value={cards ? cards.mernInterns : '—'}
            subtitle="MERN Stack"
            icon={UsersIcon}
            tone="emerald"
            action={
              <Link to="/manager/mern" className="text-xs font-semibold text-emerald-600 hover:underline">
                MERN Track &rarr;
              </Link>
            }
          />

          {/* 4. Total Tasks */}
          <StatCard
            title="Total Tasks"
            value={cards ? cards.totalTasks : '—'}
            subtitle="Published curriculum"
            icon={CheckSquareIcon}
            tone="indigo"
            action={
              <Link to="/manager/create-task" className="text-xs font-semibold text-indigo-600 hover:underline">
                Manage &rarr;
              </Link>
            }
          />

          {/* 5. Pending Tasks (RED/AMBER) */}
          <StatCard
            title="Pending Tasks"
            value={cards ? cards.pendingTasks : '—'}
            subtitle="Awaiting review"
            icon={ClockIcon}
            tone="red"
            action={
              <Link to="/manager/review" className="text-xs font-semibold text-red-600 hover:underline">
                Review Now &rarr;
              </Link>
            }
          />

          {/* 6. Reviewed Tasks (GREEN) */}
          <StatCard
            title="Reviewed Tasks"
            value={cards ? cards.reviewedTasks : '—'}
            subtitle="Evaluated submissions"
            icon={CheckCircle2}
            tone="emerald"
            action={
              <Link to="/manager/review" className="text-xs font-semibold text-emerald-600 hover:underline">
                Review Table &rarr;
              </Link>
            }
          />

          {/* 7. Attendance Summary */}
          <StatCard
            title="Attendance Summary"
            value={
              cards
                ? `${cards.attendanceSummary?.overallAttendancePct ?? cards.overallAttendancePct ?? 0}%`
                : '—'
            }
            subtitle={
              cards?.attendanceSummary
                ? `${cards.attendanceSummary.sessionsCount} sessions held`
                : 'Webinar.gg logs'
            }
            icon={PercentIcon}
            tone={cards && (cards.attendanceSummary?.overallAttendancePct ?? cards.overallAttendancePct) < 75 ? 'amber' : 'emerald'}
            action={
              <Link to="/manager/attendance" className="text-xs font-semibold text-blue-600 hover:underline">
                Attendance &rarr;
              </Link>
            }
          />
        </div>
      </div>

      {/* SECTION 2: TODAY'S FOCUS & DEADLINES PANEL */}
      <div className="panel p-5 space-y-3 border-l-4 border-l-blue-600 border-slate-200 dark:border-slate-800 shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-700/60 pb-2.5">
          <div className="flex items-center gap-2">
            <CalendarIcon className="h-4 w-4 text-blue-600" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Today&apos;s Focus &amp; Deadlines
            </h2>
          </div>
          <span className="font-mono text-xs text-slate-500">
            {formatDate(new Date())}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Today Session */}
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-4 border border-slate-100 dark:border-slate-700">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                Session Today (Webinar.gg)
              </span>
              {todayStats?.isToday && (
                <span className="rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold px-1.5 py-0.5 text-[10px]">
                  Active Today
                </span>
              )}
            </div>
            {todayStats?.sessionTitle && todayStats?.sessionTitle !== 'No sessions imported' ? (
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-white">{todayStats.sessionTitle}</p>
                <p className="text-xs text-slate-500 mt-1 font-mono">
                  Present: <strong className="text-emerald-600">{todayStats.present}</strong> • Absent: <strong className="text-red-600">{todayStats.absent}</strong>
                </p>
                <Link to="/manager/attendance" className="mt-2.5 inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline">
                  View session attendance &rarr;
                </Link>
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                No webinar session scheduled for today in {activeCategory}.
              </p>
            )}
          </div>

          {/* Today Tasks Due */}
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-4 border border-slate-100 dark:border-slate-700">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                Tasks Due Today
              </span>
              <span className="font-mono text-xs font-semibold text-slate-600 dark:text-slate-300">
                {todayTasks.length} task(s)
              </span>
            </div>
            {todayTasks.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                No assignment deadlines falling today.
              </p>
            ) : (
              <div className="space-y-1.5 mt-2">
                {todayTasks.map((t) => (
                  <div key={t.id} className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-800 dark:text-slate-200 truncate">{t.title}</span>
                    <Link to={`/manager/review?taskId=${t.id}`} className="text-blue-600 font-semibold hover:underline shrink-0 ml-2">
                      Review &rarr;
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* SECTION 3: VISUAL ANALYTICS & LOW ATTENDANCE ALERT ROSTER */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Attendance Trend Chart */}
        <div className="panel p-5 border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Attendance Trend — {activeCategory === 'All' ? 'All Sessions' : activeCategory}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Present vs Absent participants (30 min strict rule applied)
            </p>
          </div>
          {charts?.attendanceTrend?.length > 0 ? (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.attendanceTrend}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748B' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748B' }} allowDecimals={false} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="present" name="Present (>30m)" stackId="a" fill="#16A34A" />
                  <Bar dataKey="absent" name="Absent (<=30m)" stackId="a" fill="#DC2626" />
                  <Bar dataKey="unmatched" name="Unmatched" fill="#D97706" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <EmptyState
              icon={UploadCloudIcon}
              title="No attendance trend data"
              description="Upload a Webinar.gg attendance report (.xlsx/.csv) to chart session attendance."
              action={
                <Link to="/manager/attendance" className="btn-primary text-xs">
                  Import Report
                </Link>
              }
            />
          )}
        </div>

        {/* Task Submission Rate Chart */}
        <div className="panel p-5 border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Task Submission Rate — {activeCategory === 'All' ? 'Combined Tasks' : activeCategory}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">Completion rate across assigned tasks</p>
          </div>
          {charts?.taskSubmissionRate?.length > 0 ? (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.taskSubmissionRate}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748B' }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#64748B' }} unit="%" />
                  <Tooltip formatter={(val) => `${val}%`} />
                  <Bar dataKey="ratePct" name="Submission Rate %" fill="#2563EB" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <EmptyState
              icon={CheckSquareIcon}
              title="No tasks in this category yet"
              description="Create a task to monitor intern submission completion rates."
              action={
                <Link to="/manager/create-task" className="btn-primary text-xs">
                  Create Task
                </Link>
              }
            />
          )}
        </div>
      </div>
    </div>
  );
}
