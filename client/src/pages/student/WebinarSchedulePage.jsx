import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Clock, Video, CheckCircle2 } from 'lucide-react';
import { api, getErrorMessage } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { EmptyState } from '../../components/EmptyState';

export function WebinarSchedulePage() {
  const { user } = useAuth();
  const toast = useToast();
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);

  const loadSchedule = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/sessions', {
        params: { track: user?.track, limit: 30 }
      });
      setSessions(res.data.items || []);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load webinar schedule'));
    } finally {
      setLoading(false);
    }
  }, [user?.track, toast]);

  useEffect(() => {
    loadSchedule();
  }, [loadSchedule]);

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Webinar Schedule
          </h1>
          <span className="rounded bg-blue-100 dark:bg-blue-900/40 px-2 py-0.5 text-xs font-semibold text-blue-700 dark:text-blue-300">
            {user?.track}
          </span>
        </div>
        <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
          Upcoming live sessions and webinar attendance guidelines for your track.
        </p>
      </div>

      {/* Guidelines Card */}
      <div className="panel p-5 border-l-4 border-l-blue-600 bg-blue-50/40 dark:bg-blue-950/20">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <Video className="h-4 w-4 text-blue-600" />
          Webinar.gg Attendance Protocol
        </h3>
        <ul className="mt-2 space-y-1.5 text-xs text-slate-600 dark:text-slate-300 list-disc list-inside">
          <li>Always join using your registered full name: <strong className="text-slate-900 dark:text-white">{user?.name}</strong> or registered email.</li>
          <li>Remain active for at least the required minimum duration to be counted as PRESENT.</li>
          <li>If the host announces a live check-in code, submit it promptly on your Student Dashboard or Attendance page.</li>
        </ul>
      </div>

      {/* Sessions List */}
      <div className="space-y-4">
        {loading ? (
          <div className="p-10 text-center text-sm text-slate-500">Loading schedule...</div>
        ) : sessions.length === 0 ? (
          <div className="panel p-8">
            <EmptyState
              icon={CalendarDays}
              title="No upcoming webinars scheduled"
              description="Your mentor or manager hasn't posted sessions for this week yet."
            />
          </div>
        ) : (
          sessions.map((s) => {
            const isToday = s.date === new Date().toISOString().slice(0, 10);
            return (
              <div
                key={s.id}
                className={`panel p-5 transition ${
                  isToday
                    ? 'ring-2 ring-blue-600 border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-800'
                    : 'hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                        {s.title}
                      </h3>
                      {isToday && (
                        <span className="rounded bg-emerald-50 dark:bg-emerald-900/40 px-2 py-0.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                          Today
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                      <span className="flex items-center gap-1">
                        <CalendarDays className="h-3.5 w-3.5 text-slate-400" />
                        {new Date(s.date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                      </span>
                      {s.startTime && (
                        <span className="flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5 text-slate-400" />
                          {s.startTime}
                        </span>
                      )}
                      <span>•</span>
                      <span>Duration: {s.durationMinutes} mins</span>
                      <span>•</span>
                      <span>Min Required: {s.minMinutes} mins</span>
                    </div>
                  </div>

                  <div>
                    {s.checkInActive ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 dark:bg-blue-900/40 px-3 py-1 text-xs font-semibold text-blue-700 dark:text-blue-300">
                        Check-in code active
                      </span>
                    ) : s.importedAt ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 dark:bg-slate-700 px-3 py-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                        Completed
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 dark:bg-slate-700 px-3 py-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                        Scheduled
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
