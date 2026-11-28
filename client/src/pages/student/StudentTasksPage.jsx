import React, { useCallback, useEffect, useState } from 'react';
import imageCompression from 'browser-image-compression';
import { Clock, CheckSquare, Upload, Camera, Eye, Edit3 } from 'lucide-react';
import { api, getErrorMessage } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { useToast } from '../../context/ToastContext';
import { StatusBadge, StudentReviewIndicator } from '../../components/StatusBadge';
import { EmptyState } from '../../components/EmptyState';
import { Modal } from '../../components/Modal';
import { FilePreviewViewer } from '../../components/FilePreviewViewer';

function formatCountdown(deadlineIso, nowMs) {
  const diff = new Date(deadlineIso).getTime() - nowMs;
  if (diff <= 0) return 'Deadline passed';
  const totalSec = Math.floor(diff / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h left`;
  if (hours > 0) return `${hours}h ${mins}m left`;
  return `${mins}m ${totalSec % 60}s left`;
}

export function StudentTasksPage() {
  const { user, settings } = useAuth();
  const { socket } = useSocket();
  const toast = useToast();

  const [tab, setTab] = useState('all');
  const [tasks, setTasks] = useState([]);
  const [counts, setCounts] = useState({ total: 0, pending: 0, submitted: 0, reviewed: 0 });
  const [loading, setLoading] = useState(true);
  const [nowMs, setNowMs] = useState(Date.now());

  const [editingIds, setEditingIds] = useState({});
  const [uploadState, setUploadState] = useState(null); // { taskId, phase, progress, label }
  const [previewTask, setPreviewTask] = useState(null);

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const loadTasks = useCallback(async () => {
    try {
      const res = await api.get('/tasks', { params: { status: tab, page: 1, limit: 50 } });
      setTasks(res.data.items || []);
      if (res.data.counts) setCounts(res.data.counts);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load tasks'));
    } finally {
      setLoading(false);
    }
  }, [tab, toast]);

  useEffect(() => {
    loadTasks();
    const timer = setInterval(loadTasks, 30000);
    const onReconnect = () => loadTasks();
    window.addEventListener('socket:reconnected', onReconnect);
    return () => {
      clearInterval(timer);
      window.removeEventListener('socket:reconnected', onReconnect);
    };
  }, [loadTasks]);

  const markTaskAsOpened = useCallback(async (task) => {
    if (!task || task.seenByMe) return;
    try {
      await api.post(`/tasks/${task.id}/seen`);
      setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, seenByMe: true } : t)));
    } catch {
      // non-blocking seen tracking
    }
  }, []);

  useEffect(() => {
    if (!socket) return;
    const refresh = () => loadTasks();
    socket.on('task:created', refresh);
    socket.on('task:updated', refresh);
    socket.on('task:deleted', refresh);
    socket.on('submission:reviewed', refresh);
    return () => {
      socket.off('task:created', refresh);
      socket.off('task:updated', refresh);
      socket.off('task:deleted', refresh);
      socket.off('submission:reviewed', refresh);
    };
  }, [socket, loadTasks]);

  const handleFilesSelected = async (task, fileList) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    const maxPdfMB = Number(task.maxFileSizeMB || settings?.storage?.maxPdfMB || 2);
    const hasPdf = files.some(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    );
    const hasImg = files.some((f) => f.type.startsWith('image/'));

    if (hasPdf && files.length > 1) {
      toast.error('Upload either 1 PDF file OR up to 3 images (not mixed).');
      return;
    }
    if (task.allowedType === 'pdf' && hasImg) {
      toast.error('This task accepts PDF files only.');
      return;
    }
    if (task.allowedType === 'image' && hasPdf) {
      toast.error('This task accepts image files (JPG/PNG/WEBP) only.');
      return;
    }
    if (!hasPdf && !hasImg) {
      toast.error('Only PDF, JPG, PNG, or WEBP files are allowed.');
      return;
    }
    if (files.length > 3) {
      toast.error('Maximum 3 images allowed per submission.');
      return;
    }

    if (hasPdf) {
      const pdfFile = files[0];
      const sizeMB = pdfFile.size / (1024 * 1024);
      if (sizeMB > maxPdfMB) {
        toast.error(
          `PDF is ${sizeMB.toFixed(2)} MB (limit ${maxPdfMB} MB). Compress it with Smallpdf/iLovePDF and retry.`
        );
        return;
      }
    }

    try {
      const processedFiles = [];

      if (hasImg) {
        for (let i = 0; i < files.length; i++) {
          const img = files[i];
          setUploadState({
            taskId: task.id,
            phase: 'compressing',
            progress: 10,
            label: `Compressing photo ${i + 1} of ${files.length}...`,
          });

          const compressed = await imageCompression(img, {
            maxWidthOrHeight: 1280,
            maxSizeMB: 0.28,
            initialQuality: 0.7,
            useWebWorker: true,
            fileType: 'image/jpeg',
            onProgress: (p) =>
              setUploadState({
                taskId: task.id,
                phase: 'compressing',
                progress: p,
                label: `Compressing photo ${i + 1} of ${files.length} (${p}%)...`,
              }),
          });
          processedFiles.push(
            new File([compressed], `photo_${i + 1}.jpg`, { type: 'image/jpeg' })
          );
        }
      } else {
        processedFiles.push(files[0]);
      }

      const fd = new FormData();
      for (const f of processedFiles) {
        fd.append('files', f);
      }

      setUploadState({
        taskId: task.id,
        phase: 'uploading',
        progress: 0,
        label:
          processedFiles.length > 1
            ? `Merging ${processedFiles.length} images into 1 PDF & uploading...`
            : 'Uploading file...',
      });

      await api.post(`/tasks/${task.id}/submit`, fd, {
        onUploadProgress: (evt) => {
          if (!evt.total) return;
          const pct = Math.round((evt.loaded * 100) / evt.total);
          setUploadState((prev) => (prev ? { ...prev, progress: pct } : prev));
        },
      });

      toast.success('Submitted successfully');
      setEditingIds((prev) => ({ ...prev, [task.id]: false }));
      loadTasks();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Upload failed'));
    } finally {
      setUploadState(null);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">My Tasks</h1>
        <p className="text-xs text-slate-500">
          Upload a PDF or up to 3 photos (automatically compressed on your device). Re-uploads replace your previous file until the deadline.
        </p>
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'all', label: `All (${counts.total})` },
          { id: 'pending', label: `Pending (${counts.pending})` },
          { id: 'submitted', label: `Submitted (${counts.submitted})` },
          { id: 'reviewed', label: `Reviewed (${counts.reviewed})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
              tab === t.id
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="py-12 text-center text-sm text-slate-500">Loading tasks...</div>
      ) : tasks.length === 0 ? (
        <EmptyState
          icon={CheckSquare}
          title="No tasks in this category"
          description="Tasks assigned to your track appear here automatically."
        />
      ) : (
        <div className="space-y-4">
          {tasks.map((task) => {
            const sub = task.mySubmission;
            const isPast = new Date(task.deadline).getTime() < nowMs;
            const isEditing = Boolean(editingIds[task.id]);
            const isBusy = uploadState?.taskId === task.id;
            const maxPdfMB = task.maxFileSizeMB || settings?.storage?.maxPdfMB || 2;
            const acceptAttr =
              task.allowedType === 'pdf'
                ? 'application/pdf,.pdf'
                : task.allowedType === 'image'
                  ? 'image/jpeg,image/png,image/webp'
                  : 'application/pdf,.pdf,image/jpeg,image/png,image/webp';

            return (
              <div
                key={task.id}
                onClick={() => markTaskAsOpened(task)}
                className="panel space-y-3 p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <StatusBadge value={task.targetTrack} />
                      <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-600 dark:text-slate-300">
                        {task.allowedType === 'either'
                          ? `PDF (≤${maxPdfMB}MB) or ≤3 Photos`
                          : task.allowedType === 'pdf'
                            ? `PDF only (≤${maxPdfMB}MB)`
                            : 'Images only (≤3)'}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700">•</span>
                      <StudentReviewIndicator sub={sub} />
                    </div>
                    <h2 className="mt-2 text-base font-semibold text-slate-900">{task.title}</h2>
                  </div>

                  <div className="text-right">
                    <span
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-mono text-xs font-semibold ${
                        isPast ? 'bg-red-50 text-red-700' : 'bg-blue-50 text-blue-700'
                      }`}
                    >
                      <Clock className="h-3.5 w-3.5" />
                      {formatCountdown(task.deadline, nowMs)}
                    </span>
                    <p className="mt-1 text-[11px] text-slate-400">
                      Due {new Date(task.deadline).toLocaleString()}
                    </p>
                  </div>
                </div>

                <p className="whitespace-pre-wrap text-sm text-slate-600">{task.description}</p>

                {isBusy && (
                  <div className="rounded-xl border border-blue-200 bg-blue-50 p-3">
                    <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-blue-800">
                      <span>{uploadState.label}</span>
                      <span className="font-mono">{uploadState.progress}%</span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-blue-200">
                      <div
                        className="h-full bg-blue-600 transition-all duration-150"
                        style={{ width: `${uploadState.progress}%` }}
                      />
                    </div>
                  </div>
                )}

                {sub && !isEditing ? (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <StudentReviewIndicator sub={sub} />
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          • Submitted {new Date(sub.submittedAt).toLocaleString()}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        {!sub.fileCleaned && sub.fileName && (
                          <button
                            type="button"
                            onClick={() => setPreviewTask({ task, sub })}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-blue-700"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            View File
                          </button>
                        )}
                        {!isPast && (
                          <button
                            type="button"
                            onClick={() => setEditingIds((e) => ({ ...e, [task.id]: true }))}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            Replace File
                          </button>
                        )}
                      </div>
                    </div>

                    {(sub.status === 'reviewed' || sub.status === 'approved' || sub.status === 'rework') && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-4 border-t border-slate-200 pt-2.5 text-xs">
                        {sub.marks !== null && sub.marks !== undefined && (
                          <span className="font-semibold text-slate-800">
                            Marks: <span className="font-mono text-blue-700">{sub.marks}/100</span>
                          </span>
                        )}
                        {sub.feedback && (
                          <span className="text-slate-600">
                            <strong>Feedback:</strong> {sub.feedback}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    <label className="btn-primary cursor-pointer text-xs">
                      <Upload className="h-3.5 w-3.5" />
                      {task.allowedType === 'pdf'
                        ? 'Choose PDF'
                        : task.allowedType === 'image'
                          ? 'Choose Photos (max 3)'
                          : 'Upload PDF or Photos (max 3)'}
                      <input
                        type="file"
                        accept={acceptAttr}
                        multiple={task.allowedType !== 'pdf'}
                        disabled={isBusy}
                        onChange={(e) => {
                          handleFilesSelected(task, e.target.files);
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>

                    {task.allowedType !== 'pdf' && (
                      <label className="btn-secondary cursor-pointer text-xs">
                        <Camera className="h-3.5 w-3.5" />
                        Take Photo
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          disabled={isBusy}
                          onChange={(e) => {
                            handleFilesSelected(task, e.target.files);
                            e.target.value = '';
                          }}
                          className="hidden"
                        />
                      </label>
                    )}

                    {isEditing && (
                      <button
                        type="button"
                        onClick={() => setEditingIds((ed) => ({ ...ed, [task.id]: false }))}
                        className="btn-secondary text-xs"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Authenticated Student Self-File Preview Modal */}
      <Modal
        open={Boolean(previewTask)}
        onClose={() => setPreviewTask(null)}
        title={previewTask ? previewTask.task.title : ''}
        subtitle="Your uploaded submission file"
        maxWidth="max-w-3xl"
      >
        {previewTask && user && (
          <FilePreviewViewer
            taskId={previewTask.task.id}
            studentKey={user.key}
            fileName={previewTask.sub.fileName}
            fileCleaned={previewTask.sub.fileCleaned}
          />
        )}
      </Modal>
    </div>
  );
}
