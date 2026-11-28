import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  RotateCcw,
  CheckCheck,
  X,
} from 'lucide-react';
import { api, getErrorMessage } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { StatusBadge } from '../../components/StatusBadge';
import { EmptyState } from '../../components/EmptyState';
import { TrackTabs } from '../../components/TrackTabs';
import { FilePreviewViewer } from '../../components/FilePreviewViewer';

export function ReviewAllPage() {
  const { taskId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();

  const initTrack = searchParams.get('track') || 'Python Full Stack';
  const [track, setTrack] = useState(
    ['Python Full Stack', 'MERN Stack', 'All'].includes(initTrack)
      ? initTrack
      : 'Python Full Stack'
  );
  const [filter, setFilter] = useState('pending');
  const [queue, setQueue] = useState([]);
  const [initialTotal, setInitialTotal] = useState(0);
  const [reviewedCount, setReviewedCount] = useState(0);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(true);

  const [marks, setMarks] = useState('');
  const [feedback, setFeedback] = useState('');
  const [saving, setSaving] = useState(false);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/tasks/review-queue', {
        params: {
          ...(taskId ? { taskId } : {}),
          filter,
          track,
        },
      });
      const items = res.data.items || [];
      setQueue(items);
      setInitialTotal(items.length);
      setReviewedCount(0);
      setIndex(0);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load review queue'));
    } finally {
      setLoading(false);
    }
  }, [taskId, filter, track, toast]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  const current = queue[index] || null;

  useEffect(() => {
    if (current) {
      setMarks(current.marks !== null && current.marks !== undefined ? String(current.marks) : '');
      setFeedback(current.feedback || '');
    }
  }, [current]);

  const handleReview = useCallback(
    async (status) => {
      if (!current || saving) return;
      setSaving(true);
      try {
        await api.post(`/tasks/${current.taskId}/submissions/${current.studentKey}/review`, {
          status,
          marks: marks === '' ? null : Number(marks),
          feedback,
        });
        toast.success(
          `${status === 'approved' ? 'Approved' : 'Marked Needs Rework'} — ${current.studentName}`
        );
        setReviewedCount((c) => c + 1);

        if (filter === 'pending') {
          setQueue((prev) => {
            const next = prev.filter((_, idx) => idx !== index);
            setIndex((i) => Math.min(i, Math.max(0, next.length - 1)));
            return next;
          });
        } else {
          setQueue((prev) =>
            prev.map((item, idx) =>
              idx === index
                ? {
                    ...item,
                    status,
                    marks: marks === '' ? null : Number(marks),
                    feedback,
                  }
                : item
            )
          );
          if (index < queue.length - 1) setIndex((i) => i + 1);
        }
      } catch (err) {
        toast.error(getErrorMessage(err, 'Failed to save review'));
      } finally {
        setSaving(false);
      }
    },
    [current, saving, marks, feedback, filter, index, queue.length, toast]
  );

  const handleBulkApproveAll = async () => {
    if (queue.length === 0) return;
    if (!window.confirm(`Bulk approve all ${queue.length} queued ${track} submissions?`)) return;
    try {
      const grouped = new Map();
      for (const item of queue) {
        if (!grouped.has(item.taskId)) grouped.set(item.taskId, []);
        grouped.get(item.taskId).push(item.studentKey);
      }
      let total = 0;
      for (const [tId, keys] of grouped.entries()) {
        const res = await api.post(`/tasks/${tId}/bulk-approve`, {
          studentKeys: keys,
        });
        total += res.data.approvedCount || 0;
      }
      toast.success(`Bulk approved ${total} submissions`);
      loadQueue();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Bulk approve failed'));
    }
  };

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        navigate('/manager/tasks');
        return;
      }
      const tag = document.activeElement?.tagName?.toLowerCase();
      const inInput = tag === 'input' || tag === 'textarea' || tag === 'select';

      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        handleReview('approved');
        return;
      }
      if (inInput) return;

      if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setIndex((i) => Math.min(queue.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIndex((i) => Math.max(0, i - 1));
      } else if (e.key.toLowerCase() === 'a') {
        e.preventDefault();
        handleReview('approved');
      } else if (e.key.toLowerCase() === 'r') {
        e.preventDefault();
        handleReview('rework');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [queue.length, navigate, handleReview]);

  const progressPct =
    initialTotal > 0 ? Math.min(100, Math.round((reviewedCount / initialTotal) * 100)) : 100;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-950 text-slate-100">
      {/* Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-900 px-5 py-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate('/manager/tasks')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700"
          >
            <X className="h-3.5 w-3.5" />
            Exit Review
          </button>
          <div>
            <h1 className="text-sm font-bold text-white">Review All Mode</h1>
            <p className="font-mono text-[11px] text-slate-400">
              {initialTotal > 0
                ? `${reviewedCount}/${initialTotal} reviewed • ${queue.length} remaining`
                : 'Queue empty'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <TrackTabs value={track} onChange={setTrack} dark />
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-100"
          >
            <option value="pending">Pending Review</option>
            <option value="rework">Needs Rework</option>
            <option value="all">All Submissions</option>
          </select>
          {queue.length > 0 && (
            <button
              type="button"
              onClick={handleBulkApproveAll}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              Bulk Approve ({queue.length})
            </button>
          )}
        </div>
      </header>

      {/* Progress Bar */}
      <div className="h-1.5 w-full bg-slate-800">
        <div
          className="h-full bg-emerald-500 transition-all duration-300"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {/* Main Split Stage */}
      <main className="flex-1 overflow-y-auto p-4 sm:p-6">
        {loading ? (
          <div className="flex h-full items-center justify-center text-sm text-slate-400">
            Loading track queue...
          </div>
        ) : !current ? (
          <div className="mx-auto mt-12 max-w-md rounded-2xl bg-white p-8 text-slate-900">
            <EmptyState
              icon={CheckCircle2}
              title={`All caught up for ${track}!`}
              description="There are no remaining submissions matching this filter."
              action={
                <button type="button" onClick={() => navigate('/manager/tasks')} className="btn-primary text-xs">
                  Back to Tasks
                </button>
              }
            />
          </div>
        ) : (
          <div className="mx-auto grid h-full max-w-6xl grid-cols-1 gap-6 lg:grid-cols-5">
            {/* File Preview Pane */}
            <div className="flex flex-col rounded-2xl border border-slate-800 bg-slate-900 p-4 lg:col-span-3">
              <FilePreviewViewer
                taskId={current.taskId}
                studentKey={current.studentKey}
                fileName={current.fileName}
                fileCleaned={current.fileCleaned}
                dark
              />
            </div>

            {/* Evaluation Pane */}
            <div className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900 p-6 lg:col-span-2">
              <div className="space-y-4">
                <div className="border-b border-slate-800 pb-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-blue-400">{current.taskTitle}</span>
                    <span className="font-mono text-slate-400">
                      #{index + 1} of {queue.length}
                    </span>
                  </div>
                  <h2 className="mt-1.5 text-xl font-bold text-white">{current.studentName}</h2>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <span className="font-mono text-slate-200">{current.internId}</span>
                    <StatusBadge value={current.studentTrack} />
                    <StatusBadge value={current.status} />
                    {current.isLate && <StatusBadge value="late" label="Late" />}
                  </div>
                  <p className="mt-2 text-[11px] text-slate-400">
                    Uploaded {new Date(current.submittedAt).toLocaleString()} ({current.sizeKB} KB)
                  </p>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-300">
                    Marks (0–100)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={marks}
                    onChange={(e) => setMarks(e.target.value)}
                    placeholder="e.g. 90"
                    className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-300">
                    Short Feedback (optional)
                  </label>
                  <textarea
                    rows={3}
                    maxLength={300}
                    value={feedback}
                    onChange={(e) => setFeedback(e.target.value)}
                    placeholder="Brief feedback for the intern..."
                    className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="mt-6 space-y-3 border-t border-slate-800 pt-4">
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleReview('rework')}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-amber-500 disabled:opacity-50"
                  >
                    <RotateCcw className="h-4 w-4" />
                    Rework (R)
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleReview('approved')}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Approve (A)
                  </button>
                </div>

                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    disabled={index === 0}
                    onClick={() => setIndex((i) => Math.max(0, i - 1))}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={index >= queue.length - 1}
                    onClick={() => setIndex((i) => Math.min(queue.length - 1, i + 1))}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                  >
                    Next
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Shortcut Hint Bar */}
      <footer className="border-t border-slate-800 bg-slate-900 px-5 py-2 text-center text-[11px] text-slate-400">
        Shortcuts: <kbd className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">← / →</kbd> Navigate
        <span className="mx-2">•</span>
        <kbd className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">A</kbd> Approve
        <span className="mx-2">•</span>
        <kbd className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">R</kbd> Needs Rework
        <span className="mx-2">•</span>
        <kbd className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">Ctrl+Enter</kbd> Save &amp; Approve
        <span className="mx-2">•</span>
        <kbd className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">Esc</kbd> Exit
      </footer>
    </div>
  );
}
