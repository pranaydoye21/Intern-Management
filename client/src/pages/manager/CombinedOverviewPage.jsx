import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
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
import {
  Users as UsersIcon,
  CheckSquare as CheckSquareIcon,
  Percent as PercentIcon,
  RefreshCw as RefreshCwIcon,
  Download as DownloadIcon,
  HardDrive as HardDriveIcon,
} from 'lucide-react';
import { api, downloadProtectedFile, getErrorMessage } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { StatCard } from '../../components/StatCard';

export function CombinedOverviewPage() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/reports/dashboard', { params: { track: 'All' } });
      setData(res.data);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load combined cohort metrics'));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const cards = data?.cards;
  const charts = data?.charts;
  const storage = cards?.storage;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Combined Cohort Overview
            </h1>
            <span className="rounded bg-slate-200 dark:bg-slate-700 px-2 py-0.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
              Read-Only Report
            </span>
          </div>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            Unified cross-track intelligence across both Python Full Stack and MERN Stack cohorts.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              downloadProtectedFile(
                '/reports/export/attendance',
                { track: 'All', format: 'xlsx' },
                'combined-attendance.xlsx'
              )
            }
            className="btn-secondary text-xs"
          >
            <DownloadIcon className="h-3.5 w-3.5" />
            Export Combined Attendance
          </button>
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="btn-secondary !px-2.5 !py-1.5"
            title="Refresh metrics"
          >
            <RefreshCwIcon className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Cross-Track Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          title="Total Interns Enrolled"
          value={cards ? cards.totalStudents : '—'}
          subtitle={`Python: ${cards?.pythonCount ?? 0} • MERN: ${cards?.mernCount ?? 0}`}
          icon={UsersIcon}
          tone="blue"
        />
        <StatCard
          title="Overall Attendance"
          value={cards ? `${cards.overallAttendancePct}%` : '—'}
          subtitle={`Alert threshold < ${cards?.lowAttendanceThreshold ?? 75}%`}
          icon={PercentIcon}
          tone={cards && cards.overallAttendancePct < (cards.lowAttendanceThreshold || 75) ? 'red' : 'emerald'}
        />
        <StatCard
          title="Active Track Tasks"
          value={cards ? cards.pendingTasks : '—'}
          subtitle={`${cards?.unreviewedSubmissions ?? 0} unreviewed submissions`}
          icon={CheckSquareIcon}
          tone="amber"
        />
        <StatCard
          title="Storage Consumed"
          value={storage ? `${storage.totalMB} MB` : '—'}
          subtitle={`${storage?.usedPct ?? 0}% of ${storage?.limitMB ?? 1024} MB limit`}
          icon={HardDriveIcon}
          tone={storage?.warningTriggered ? 'red' : 'slate'}
          action={
            <Link to="/manager/storage" className="font-semibold text-blue-600 hover:underline">
              Storage Details
            </Link>
          }
        />
      </div>

      {/* Side-by-Side Track Quick Links */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="panel border-t-4 border-t-blue-600 p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Python Full Stack</h2>
            <span className="rounded bg-blue-100 dark:bg-blue-900/40 px-2 py-0.5 font-mono text-xs font-bold text-blue-700 dark:text-blue-300">
              {cards?.pythonCount ?? 0} interns
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            Direct console for Python Full Stack tasks, rosters, and attendance reports.
          </p>
          <div className="grid grid-cols-2 gap-2 text-xs font-medium">
            <Link to="/manager/py/students" className="rounded-lg bg-slate-100 dark:bg-slate-700 px-3 py-2 text-slate-700 dark:text-slate-200 hover:bg-slate-200">
              Students Roster &rarr;
            </Link>
            <Link to="/manager/py/tasks" className="rounded-lg bg-slate-100 dark:bg-slate-700 px-3 py-2 text-slate-700 dark:text-slate-200 hover:bg-slate-200">
              Tasks &amp; Files &rarr;
            </Link>
            <Link to="/manager/py/review" className="rounded-lg bg-slate-100 dark:bg-slate-700 px-3 py-2 text-slate-700 dark:text-slate-200 hover:bg-slate-200">
              Review Table &rarr;
            </Link>
            <Link to="/manager/py/attendance" className="rounded-lg bg-slate-100 dark:bg-slate-700 px-3 py-2 text-slate-700 dark:text-slate-200 hover:bg-slate-200">
              Import Attendance &rarr;
            </Link>
          </div>
        </div>

        <div className="panel border-t-4 border-t-emerald-600 p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">MERN Stack</h2>
            <span className="rounded bg-emerald-100 dark:bg-emerald-900/40 px-2 py-0.5 font-mono text-xs font-bold text-emerald-700 dark:text-emerald-300">
              {cards?.mernCount ?? 0} interns
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            Direct console for MERN Stack tasks, rosters, and attendance reports.
          </p>
          <div className="grid grid-cols-2 gap-2 text-xs font-medium">
            <Link to="/manager/mern/students" className="rounded-lg bg-slate-100 dark:bg-slate-700 px-3 py-2 text-slate-700 dark:text-slate-200 hover:bg-slate-200">
              Students Roster &rarr;
            </Link>
            <Link to="/manager/mern/tasks" className="rounded-lg bg-slate-100 dark:bg-slate-700 px-3 py-2 text-slate-700 dark:text-slate-200 hover:bg-slate-200">
              Tasks &amp; Files &rarr;
            </Link>
            <Link to="/manager/mern/review" className="rounded-lg bg-slate-100 dark:bg-slate-700 px-3 py-2 text-slate-700 dark:text-slate-200 hover:bg-slate-200">
              Review Table &rarr;
            </Link>
            <Link to="/manager/mern/attendance" className="rounded-lg bg-slate-100 dark:bg-slate-700 px-3 py-2 text-slate-700 dark:text-slate-200 hover:bg-slate-200">
              Import Attendance &rarr;
            </Link>
          </div>
        </div>
      </div>

      {/* Combined Charts */}
      <div className="panel p-5">
        <div className="mb-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Cross-Track Attendance Trends
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">Total webinar engagement across all sessions</p>
        </div>
        {charts?.attendanceTrend?.length > 0 ? (
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts.attendanceTrend}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} allowDecimals={false} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="present" name="Present" stackId="a" fill="#16A34A" />
                <Bar dataKey="absent" name="Absent" stackId="a" fill="#DC2626" />
                <Bar dataKey="unmatched" name="Unmatched" fill="#D97706" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="p-8 text-center text-xs text-slate-500">
            No attendance sessions imported yet.
          </div>
        )}
      </div>
    </div>
  );
}
