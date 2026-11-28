import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Plus,
  CheckSquare,
  ListChecks,
  Trash2,
  Eye,
  CheckCheck,
  Search,
  Download,
  Sparkles,
  AlertTriangle,
} from 'lucide-react';
import { api, downloadProtectedFile, getErrorMessage } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { useTrack } from '../../context/TrackContext';
import { StatusBadge } from '../../components/StatusBadge';
import { PaginationBar } from '../../components/PaginationBar';
import { Modal } from '../../components/Modal';
import { EmptyState } from '../../components/EmptyState';
import { FilePreviewViewer } from '../../components/FilePreviewViewer';

export function TasksPage() {
  const toast = useToast();
  const [searchParams] = useSearchParams();
  const { track, trackName, trackHref } = useTrack();
  const currentTrack = track === 'all' ? 'All' : trackName;

  const [tasks, setTasks] = useState([]);
  const [selectedTaskId, setSelectedTaskId] = useState(null);
  const [checkedTaskIds, setCheckedTaskIds] = useState([]);
  const [olderDays, setOlderDays] = useState(14);
  const [loading, setLoading] = useState(true);

  // Per-task submissions view
  const [subsData, setSubsData] = useState(null);
  const [subStatus, setSubStatus] = useState('all');
  const [subSearch, setSubSearch] = useState('');
  const [subPage, setSubPage] = useState(1);

  // Create task modal
  const [createOpen, setCreateOpen] = useState(searchParams.get('new') === '1');
  const [newTask, setNewTask] = useState({
    title: '',
    description: '',
    deadline: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 16),
    targetTrack: currentTrack,
    allowedType: 'either',
    maxFileSizeMB: '',
  });
  const [saving, setSaving] = useState(false);

  // Inline File Preview Modal
  const [previewTarget, setPreviewTarget] = useState(null);

  // Irreversible Delete Confirmation Modal
  const [deletePlan, setDeletePlan] = useState(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setNewTask((t) => ({ ...t, targetTrack: currentTrack }));
  }, [currentTrack]);

  const loadTasks = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/tasks', { params: { track: currentTrack, page: 1, limit: 50 } });
      const list = res.data.items || [];
      setTasks(list);
      setCheckedTaskIds([]);
      setSelectedTaskId((prev) => (list.some((t) => t.id === prev) ? prev : list[0]?.id || null));
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load tasks'));
    } finally {
      setLoading(false);
    }
  }, [currentTrack, toast]);

  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  const loadSubmissions = useCallback(async () => {
    if (!selectedTaskId) {
      setSubsData(null);
      return;
    }
    try {
      const res = await api.get(`/tasks/${selectedTaskId}/submissions`, {
        params: {
          status: subStatus,
          track: currentTrack,
          search: subSearch,
          page: subPage,
          limit: 25,
        },
      });
      setSubsData(res.data);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load submissions'));
    }
  }, [selectedTaskId, subStatus, currentTrack, subSearch, subPage, toast]);

  useEffect(() => {
    loadSubmissions();
  }, [loadSubmissions]);

  const handleCreateTask = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.post('/tasks', {
        title: newTask.title,
        description: newTask.description,
        deadline: new Date(newTask.deadline).toISOString(),
        targetTrack: newTask.targetTrack,
        allowedType: newTask.allowedType,
        maxFileSizeMB: newTask.maxFileSizeMB ? Number(newTask.maxFileSizeMB) : null,
      });
      const deliveredCount = res.data?.deliveredCount;
      toast.success(
        deliveredCount !== undefined
          ? `Delivered to ${deliveredCount} student${deliveredCount === 1 ? '' : 's'}`
          : `Task published to ${newTask.targetTrack}`
      );
      setCreateOpen(false);
      setNewTask((prev) => ({
        ...prev,
        title: '',
        description: '',
        maxFileSizeMB: '',
      }));
      setSelectedTaskId(res.data.task.id);
      loadTasks();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to create task'));
    } finally {
      setSaving(false);
    }
  };

  const openDeletePreview = async ({ mode, taskIds = [], days = 7 }) => {
    try {
      const res = await api.post('/tasks/delete-preview', {
        mode,
        taskIds,
        days: Number(days),
        track: currentTrack,
      });
      if (res.data.count === 0) {
        toast.info('No tasks matched that delete rule in this track');
        return;
      }
      setDeletePlan({ mode, taskIds, days: Number(days), preview: res.data });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to inspect tasks for deletion'));
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletePlan) return;
    setDeleting(true);
    try {
      const res = await api.post('/tasks/bulk-delete', {
        mode: deletePlan.mode,
        taskIds: deletePlan.taskIds,
        days: deletePlan.days,
        track: currentTrack,
      });
      toast.success(
        `Deleted ${res.data.deletedCount} task(s), ${res.data.submissionsRemoved} submission(s). Freed ${res.data.freedMB} MB`
      );
      setDeletePlan(null);
      loadTasks();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Task deletion failed'));
    } finally {
      setDeleting(false);
    }
  };

  const handleOrphanCleanup = async () => {
    try {
      const res = await api.post('/settings/orphan-cleanup');
      toast.success(
        `Orphan cleanup complete: removed ${res.data.deletedDirs} dir(s) and ${res.data.deletedFiles} file(s). Freed ${res.data.freedMB} MB`
      );
    } catch (err) {
      toast.error(getErrorMessage(err, 'Orphan cleanup failed'));
    }
  };

  const handleBulkApprove = async () => {
    if (!selectedTaskId) return;
    try {
      const res = await api.post(`/tasks/${selectedTaskId}/bulk-approve`, {});
      toast.success(`Approved ${res.data.approvedCount} pending submissions`);
      loadSubmissions();
      loadTasks();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Bulk approve failed'));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Task Management
            </h1>
            <span className="rounded bg-blue-100 dark:bg-blue-900/40 px-2.5 py-0.5 text-xs font-semibold text-blue-700 dark:text-blue-300">
              {currentTrack}
            </span>
          </div>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            Publish tasks specifically for {currentTrack}, inspect submission rates, and manage disk files.
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Link to={trackHref('/manager/review')} className="btn-secondary">
            <ListChecks className="h-4 w-4" />
            Review Table
          </Link>
          <button type="button" onClick={() => setCreateOpen(true)} className="btn-primary">
            <Plus className="h-4 w-4" />
            Create Task
          </button>
        </div>
      </div>

      {/* Scoped Bulk Delete & Cleanup Controls */}
      <div className="panel flex flex-wrap items-center justify-between gap-3 p-4">
        <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
          Cleanup &amp; Bulk Operations:
        </span>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {checkedTaskIds.length > 0 && (
            <button
              type="button"
              onClick={() => openDeletePreview({ mode: 'selected', taskIds: checkedTaskIds })}
              className="btn-danger !py-1.5 text-xs"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete Selected ({checkedTaskIds.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => openDeletePreview({ mode: 'yesterday' })}
            className="btn-secondary !py-1.5 text-xs"
          >
            Delete Yesterday&apos;s
          </button>
          <div className="flex items-center gap-1">
            <input
              type="number"
              min={1}
              max={365}
              value={olderDays}
              onChange={(e) => setOlderDays(Number(e.target.value) || 1)}
              className="input-field !w-14 !py-1 text-center text-xs"
            />
            <button
              type="button"
              onClick={() => openDeletePreview({ mode: 'older_than_days', days: olderDays })}
              className="btn-secondary !py-1.5 text-xs"
            >
              Delete &gt;{olderDays}d old
            </button>
          </div>
          <button
            type="button"
            onClick={handleOrphanCleanup}
            className="btn-secondary !py-1.5 text-xs"
            title="Scan and remove stray upload files or records without a parent task"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Orphan Cleanup
          </button>
        </div>
      </div>

      {/* Tasks List */}
      {loading && tasks.length === 0 ? (
        <div className="panel p-8 text-center text-sm text-slate-500">Loading tasks...</div>
      ) : tasks.length === 0 ? (
        <EmptyState
          icon={CheckSquare}
          title={`No tasks created for ${currentTrack}`}
          description="Create a task with PDF/Image upload rules for this track cohort."
          action={
            <button type="button" onClick={() => setCreateOpen(true)} className="btn-primary text-xs">
              Create Task
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {tasks.map((t) => {
            const active = t.id === selectedTaskId;
            const checked = checkedTaskIds.includes(t.id);
            const pct =
              t.stats.eligibleCount > 0
                ? Math.round((t.stats.submittedCount / t.stats.eligibleCount) * 100)
                : 0;
            return (
              <div
                key={t.id}
                onClick={() => {
                  setSelectedTaskId(t.id);
                  setSubPage(1);
                }}
                className={`panel cursor-pointer p-4 transition ${
                  active ? 'ring-2 ring-blue-600' : 'hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setCheckedTaskIds((prev) =>
                          e.target.checked ? [...prev, t.id] : prev.filter((id) => id !== t.id)
                        )
                      }
                      className="rounded border-slate-300 dark:border-slate-600"
                    />
                    <StatusBadge value={t.targetTrack} />
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                        t.isExpired ? 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300' : 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300'
                      }`}
                    >
                      {t.isExpired ? 'Expired' : 'Active'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openDeletePreview({ mode: 'selected', taskIds: [t.id] });
                    }}
                    className="rounded p-1 text-slate-400 hover:bg-red-50 dark:hover:bg-red-900/30 hover:text-red-600"
                    title="Delete task & files"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                <h3 className="mt-2.5 text-sm font-semibold text-slate-900 dark:text-white">{t.title}</h3>
                <p className="mt-1 line-clamp-2 text-xs text-slate-500 dark:text-slate-400">{t.description}</p>

                <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="rounded bg-slate-100 dark:bg-slate-700 px-1.5 py-0.5 uppercase font-medium">
                    {t.allowedType}
                  </span>
                  <span className="font-mono">{(t.stats.totalSizeKB / 1024).toFixed(2)} MB stored</span>
                  <span className="text-slate-300 dark:text-slate-600">•</span>
                  <span className="font-medium text-blue-700 dark:text-blue-300">
                    Delivered to {t.deliveredCount ?? t.stats?.deliveredCount ?? t.stats?.eligibleCount ?? 0} students
                  </span>
                  <span className="text-slate-300 dark:text-slate-600">•</span>
                  <span className="font-medium text-emerald-700 dark:text-emerald-300">
                    Seen by {t.seenCount ?? t.stats?.seenCount ?? 0}
                  </span>
                </div>

                <div className="mt-3 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>Due {new Date(t.deadline).toLocaleDateString()}</span>
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                    {t.stats.submittedCount}/{t.stats.eligibleCount} ({pct}%)
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-700">
                  <div className="h-full bg-blue-600" style={{ width: `${pct}%` }} />
                </div>
                <div className="mt-3 flex items-center justify-between border-t border-slate-100 dark:border-slate-700/60 pt-2.5 text-xs">
                  <span className="font-medium text-amber-700 dark:text-amber-400">
                    {t.stats.pendingReviewCount} pending review
                  </span>
                  <Link
                    to={trackHref(`/manager/review?taskId=${t.id}`)}
                    onClick={(e) => e.stopPropagation()}
                    className="font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    Review In Table &rarr;
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Per-Task Submissions Detail View */}
      {subsData && (
        <div className="panel overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-slate-200 dark:border-slate-700 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                {subsData.task.title} — {currentTrack} Submissions
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Submitted: {subsData.summary.submittedCount} • Not Submitted:{' '}
                {subsData.summary.notSubmittedCount} • Late: {subsData.summary.lateCount}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  downloadProtectedFile(
                    '/reports/export/tasks',
                    { taskId: subsData.task.id, track: currentTrack, format: 'xlsx' },
                    `task-${subsData.task.id}.xlsx`
                  )
                }
                className="btn-secondary text-xs"
              >
                <Download className="h-3.5 w-3.5" />
                Export .xlsx
              </button>
              <button
                type="button"
                onClick={handleBulkApprove}
                disabled={subsData.summary.pendingReviewCount === 0}
                className="btn-secondary text-xs"
              >
                <CheckCheck className="h-3.5 w-3.5 text-emerald-600" />
                Bulk Approve ({subsData.summary.pendingReviewCount})
              </button>
              <Link
                to={trackHref(`/manager/review?taskId=${subsData.task.id}`)}
                className="btn-primary text-xs"
              >
                <ListChecks className="h-3.5 w-3.5" />
                Open Review Table
              </Link>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 px-4 py-3">
            <div className="flex flex-wrap gap-1.5">
              {[
                { id: 'all', label: 'All' },
                { id: 'submitted', label: 'Submitted' },
                { id: 'not_submitted', label: 'Not Submitted' },
                { id: 'pending_review', label: 'Pending Review' },
                { id: 'approved', label: 'Approved' },
                { id: 'rework', label: 'Rework' },
                { id: 'late', label: 'Late' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setSubStatus(tab.id);
                    setSubPage(1);
                  }}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                    subStatus === tab.id
                      ? 'bg-slate-900 dark:bg-slate-700 text-white'
                      : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 ring-1 ring-slate-200 dark:ring-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={subSearch}
                onChange={(e) => {
                  setSubSearch(e.target.value);
                  setSubPage(1);
                }}
                placeholder="Search intern..."
                className="input-field !w-52 !py-1.5 pl-8 text-xs"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-2.5">Intern ID</th>
                  <th className="px-4 py-2.5">Name</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Uploaded File</th>
                  <th className="px-4 py-2.5">Submitted At</th>
                  <th className="px-4 py-2.5 text-right">Marks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                {subsData.items.map((r) => (
                  <tr key={r.studentKey}>
                    <td className="px-4 py-2.5 font-mono text-xs">{r.internId}</td>
                    <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-white">{r.name}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-1.5">
                        <StatusBadge value={r.submissionStatus} />
                        {r.isLate && <StatusBadge value="late" label="Late" />}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-xs">
                      {r.submitted ? (
                        r.fileCleaned ? (
                          <span className="text-slate-400">Cleaned ({r.sizeKB} KB)</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewTarget({
                                taskId: subsData.task.id,
                                studentKey: r.studentKey,
                                studentName: r.name,
                                internId: r.internId,
                                fileName: r.fileName,
                                fileCleaned: r.fileCleaned,
                              })
                            }
                            className="inline-flex items-center gap-1.5 rounded-md bg-blue-50 dark:bg-blue-900/40 px-2.5 py-1 font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span className="font-mono">{r.fileName}</span>
                            <span className="text-[11px] opacity-75">({r.sizeKB} KB)</span>
                          </button>
                        )
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-500 whitespace-nowrap">
                      {r.submittedAt ? new Date(r.submittedAt).toLocaleString() : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs font-semibold">
                      {r.marks !== null && r.marks !== undefined ? r.marks : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationBar pagination={subsData.pagination} onPageChange={(p) => setSubPage(p)} />
        </div>
      )}

      {/* Create Task Modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title={`Create Task (${currentTrack})`}>
        <form id="create-task-form" onSubmit={handleCreateTask} className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Task Title</label>
            <input
              required
              value={newTask.title}
              onChange={(e) => setNewTask((t) => ({ ...t, title: e.target.value }))}
              placeholder="e.g. Redux Toolkit Cart State & API Integration"
              className="input-field"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Short Description</label>
            <textarea
              required
              rows={3}
              value={newTask.description}
              onChange={(e) => setNewTask((t) => ({ ...t, description: e.target.value }))}
              placeholder="Explain what interns should upload as PDF or compressed images..."
              className="input-field"
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Deadline</label>
              <input
                type="datetime-local"
                required
                value={newTask.deadline}
                onChange={(e) => setNewTask((t) => ({ ...t, deadline: e.target.value }))}
                className="input-field"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Target Track</label>
              <select
                value={newTask.targetTrack}
                onChange={(e) => setNewTask((t) => ({ ...t, targetTrack: e.target.value }))}
                className="input-field"
              >
                <option value={currentTrack}>{currentTrack} (Default)</option>
                <option value="Both">Both Tracks (Optional)</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Allowed Submission Type
              </label>
              <select
                value={newTask.allowedType}
                onChange={(e) => setNewTask((t) => ({ ...t, allowedType: e.target.value }))}
                className="input-field"
              >
                <option value="either">Either PDF or Images (max 3)</option>
                <option value="pdf">PDF Only</option>
                <option value="image">Images Only (max 3)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Max PDF Size (MB, optional)
              </label>
              <input
                type="number"
                step="0.5"
                min="0.5"
                max="10"
                value={newTask.maxFileSizeMB}
                onChange={(e) => setNewTask((t) => ({ ...t, maxFileSizeMB: e.target.value }))}
                placeholder="Default: 2 MB"
                className="input-field"
              />
            </div>
          </div>
        </form>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={() => setCreateOpen(false)} className="btn-secondary">
            Cancel
          </button>
          <button type="submit" form="create-task-form" disabled={saving} className="btn-primary">
            {saving ? 'Publishing...' : 'Publish Task'}
          </button>
        </div>
      </Modal>

      {/* Inline File Preview Modal */}
      <Modal
        open={Boolean(previewTarget)}
        onClose={() => setPreviewTarget(null)}
        title={previewTarget ? `${previewTarget.studentName} (${previewTarget.internId})` : ''}
        subtitle="Authenticated inline submission preview"
        maxWidth="max-w-4xl"
      >
        {previewTarget && (
          <FilePreviewViewer
            taskId={previewTarget.taskId}
            studentKey={previewTarget.studentKey}
            fileName={previewTarget.fileName}
            fileCleaned={previewTarget.fileCleaned}
          />
        )}
      </Modal>

      {/* Irreversible Delete Confirmation Modal */}
      <Modal
        open={Boolean(deletePlan)}
        onClose={() => setDeletePlan(null)}
        title="Confirm Permanent Task Deletion"
        subtitle="This action is irreversible and removes tasks, submission records, and all uploaded files."
      >
        {deletePlan && (
          <div className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/30 p-3.5 text-xs text-red-900 dark:text-red-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <div>
                <p className="font-semibold">
                  Deleting {deletePlan.preview.count} task(s) •{' '}
                  {deletePlan.preview.submissionsCount} submission(s) •{' '}
                  {deletePlan.preview.totalMB} MB will be freed
                </p>
                <p className="mt-0.5 text-red-700 dark:text-red-300">
                  Removed tasks disappear from student dashboards immediately.
                </p>
              </div>
            </div>

            <div className="max-h-48 space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 p-3 text-xs">
              {deletePlan.preview.tasks.map((t) => (
                <div key={t.id} className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-900 dark:text-white">{t.title}</span>
                  <span className="font-mono text-slate-500">
                    {t.submissionsCount} subs • {t.sizeMB} MB
                  </span>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDeletePlan(null)} className="btn-secondary">
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="btn-danger"
              >
                <Trash2 className="h-4 w-4" />
                {deleting
                  ? 'Deleting...'
                  : `Permanently Delete & Free ${deletePlan.preview.totalMB} MB`}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
