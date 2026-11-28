import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Download, Search, AlertTriangle } from 'lucide-react';
import { api, downloadProtectedFile, getErrorMessage } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { StatusBadge } from '../../components/StatusBadge';
import { PaginationBar } from '../../components/PaginationBar';
import { TrackTabs } from '../../components/TrackTabs';

export function ReportsPage() {
  const toast = useToast();
  const [searchParams] = useSearchParams();

  const [track, setTrack] = useState('Python Full Stack');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [lowOnly, setLowOnly] = useState(searchParams.get('lowOnly') === 'true');
  const [page, setPage] = useState(1);

  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [search]);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/reports/students', {
        params: {
          track,
          startDate,
          endDate,
          search: debouncedSearch,
          lowOnly,
          page,
          limit: 25,
        },
      });
      setReport(res.data);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load student attendance report'));
    } finally {
      setLoading(false);
    }
  }, [track, startDate, endDate, debouncedSearch, lowOnly, page, toast]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const exportFile = async (kind, format) => {
    try {
      const url = kind === 'attendance' ? '/reports/export/attendance' : '/reports/export/tasks';
      await downloadProtectedFile(
        url,
        { track, startDate, endDate, format },
        `${kind}-report.${format}`
      );
      toast.success(`Downloaded ${kind} (${format.toUpperCase()})`);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Export failed'));
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Student Attendance & Exports
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Student-wise attendance percentage across {report?.totalEvaluatedSessions ?? 0} imported session(s).
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => exportFile('attendance', 'xlsx')} className="btn-secondary text-xs">
            <Download className="h-3.5 w-3.5" />
            Attendance .xlsx
          </button>
          <button type="button" onClick={() => exportFile('attendance', 'csv')} className="btn-secondary text-xs">
            <Download className="h-3.5 w-3.5" />
            Attendance .csv
          </button>
          <button type="button" onClick={() => exportFile('tasks', 'xlsx')} className="btn-secondary text-xs">
            <Download className="h-3.5 w-3.5" />
            Tasks .xlsx
          </button>
        </div>
      </div>

      {/* Track Tabs + Filters */}
      <div className="panel flex flex-wrap items-end justify-between gap-3 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <TrackTabs
            value={track}
            onChange={(t) => {
              setTrack(t);
              setPage(1);
            }}
          />
          <div className="relative min-w-[200px]">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Name, Intern ID, or email..."
              className="input-field !py-1.5 pl-9"
            />
          </div>
          <input
            type="date"
            value={startDate}
            onChange={(e) => {
              setStartDate(e.target.value);
              setPage(1);
            }}
            className="input-field !w-36 !py-1.5 text-xs"
            title="From Date"
          />
          <input
            type="date"
            value={endDate}
            onChange={(e) => {
              setEndDate(e.target.value);
              setPage(1);
            }}
            className="input-field !w-36 !py-1.5 text-xs"
            title="To Date"
          />
        </div>
        <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700">
          <input
            type="checkbox"
            checked={lowOnly}
            onChange={(e) => {
              setLowOnly(e.target.checked);
              setPage(1);
            }}
            className="rounded border-slate-300"
          />
          Low Attendance (&lt; {report?.threshold ?? 75}%)
        </label>
      </div>

      <div className="panel overflow-hidden">
        {loading && !report ? (
          <div className="p-8 text-center text-sm text-slate-500">Calculating report...</div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-3">Intern ID</th>
                    <th className="px-4 py-3">Name</th>
                    <th className="px-4 py-3">Track</th>
                    <th className="px-4 py-3 text-right">Present</th>
                    <th className="px-4 py-3 text-right">Absent</th>
                    <th className="px-4 py-3 text-right">Total Mins</th>
                    <th className="px-4 py-3 text-right">Attendance %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(report?.items || []).map((r) => (
                    <tr key={r.key} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-mono text-xs">{r.internId}</td>
                      <td className="px-4 py-2.5 font-medium text-slate-900">{r.name}</td>
                      <td className="px-4 py-2.5">
                        <StatusBadge value={r.track} />
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-xs text-emerald-700">
                        {r.presentCount}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-xs text-red-700">
                        {r.absentCount}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-xs text-slate-600">
                        {r.totalMinutes}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <span
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-xs font-semibold ${
                            r.isLowAttendance
                              ? 'bg-red-50 text-red-700'
                              : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {r.isLowAttendance && <AlertTriangle className="h-3 w-3" />}
                          {r.attendancePct}%
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PaginationBar pagination={report?.pagination} onPageChange={(p) => setPage(p)} />
          </>
        )}
      </div>
    </div>
  );
}
