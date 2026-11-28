import { useCallback, useEffect, useState, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CheckCheck,
  Search,
  Eye,
  Trash2,
  AlertTriangle,
  Check,
  FileText
} from 'lucide-react';
import { api, getErrorMessage } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { StatusBadge } from '../../components/StatusBadge';
import { Modal } from '../../components/Modal';
import { EmptyState } from '../../components/EmptyState';
import { FilePreviewViewer } from '../../components/FilePreviewViewer';
import { formatDate, formatDateTime, filterItemsByDate } from '../../utils/dateUtils';

export function TaskReviewPage() {
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  // Category Tabs: All | Python | MERN
  const [categoryTab, setCategoryTab] = useState(
    searchParams.get('category') || 'All'
  );

  const [tasks, setTasks] = useState([]);
  const [selectedTaskId, setSelectedTaskId] = useState(searchParams.get('taskId') || '');
  const [tasksLoading, setTasksLoading] = useState(true);

  // Review table filters
  const [filter, setFilter] = useState('all'); // all | pending_review | reviewed
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [loading, setLoading] = useState(false);

  // Date filters
  const [dateFilter, setDateFilter] = useState('all'); // all | today | yesterday | custom
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');

  // Sort
  const [sortField, setSortField] = useState('submittedAt');
  const [sortOrder, setSortOrder] = useState('desc'); // 'desc' = newest first

  // Data
  const [subsData, setSubsData] = useState(null);
  const [selectedStudentKeys, setSelectedStudentKeys] = useState([]);

  // File Preview Modal
  const [previewTarget, setPreviewTarget] = useState(null);

  // "REVIEW ALL" Modal
  const [reviewAllOpen, setReviewAllOpen] = useState(false);
  const [reviewingAll, setReviewingAll] = useState(false);

  // "DELETE YESTERDAY'S ALL TASKS" Modal
  const [deleteYesterdayOpen, setDeleteYesterdayOpen] = useState(false);
  const [yesterdayPreview, setYesterdayPreview] = useState(null);
  const [loadingYesterdayPreview, setLoadingYesterdayPreview] = useState(false);
  const [deletingYesterday, setDeletingYesterday] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
    }, 250);
    return () => clearTimeout(t);
  }, [search]);

  // Load tasks according to category tab
  const loadTasks = useCallback(async () => {
    setTasksLoading(true);
    try {
      const trackParam =
        categoryTab === 'Python'
          ? 'Python Full Stack'
          : categoryTab === 'MERN'
          ? 'MERN Stack'
          : 'All';

      const res = await api.get('/tasks', {
        params: { track: trackParam, limit: 100 }
      });
      const list = res.data.items || [];
      setTasks(list);

      if (list.length > 0) {
        if (!selectedTaskId || !list.some((t) => String(t.id) === String(selectedTaskId))) {
          setSelectedTaskId(String(list[0].id));
        }
      } else {
        setSelectedTaskId('');
      }
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load tasks'));
    } finally {
      setTasksLoading(false);
    }
  }, [categoryTab, selectedTaskId, toast]);

  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  // Load submissions for chosen task
  const loadSubmissions = useCallback(async () => {
    if (!selectedTaskId) {
      setSubsData(null);
      return;
    }
    setLoading(true);
    try {
      const trackParam =
        categoryTab === 'Python'
          ? 'Python Full Stack'
          : categoryTab === 'MERN'
          ? 'MERN Stack'
          : 'All';

      const res = await api.get(`/tasks/${selectedTaskId}/submissions`, {
        params: {
          track: trackParam,
          status: 'all', // fetch all to apply client-side date & visual state filtering
          search: debouncedSearch,
          page: 1,
          limit: 1000
        }
      });
      setSubsData(res.data);
      setSelectedStudentKeys([]);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load submissions'));
    } finally {
      setLoading(false);
    }
  }, [selectedTaskId, categoryTab, debouncedSearch, toast]);

  useEffect(() => {
    loadSubmissions();
  }, [loadSubmissions]);

  // Handle single review action (Mark Reviewed)
  const handleMarkReviewed = async (studentKey) => {
    if (!selectedTaskId) return;
    try {
      await api.post(`/tasks/${selectedTaskId}/submissions/${studentKey}/review`, {
        status: 'approved'
      });
      toast.success('Marked as REVIEWED');

      // Optimistically update
      setSubsData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          items: prev.items.map((row) => {
            if (row.studentKey === studentKey) {
              return {
                ...row,
                submissionStatus: 'reviewed',
                reviewed: true,
                reviewerId: 'Manager',
                reviewedAt: Date.now()
              };
            }
            return row;
          })
        };
      });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to review submission'));
    }
  };

  // Bulk review selected rows
  const handleBulkApproveSelected = async () => {
    if (selectedStudentKeys.length === 0) return;
    try {
      const res = await api.post(`/tasks/${selectedTaskId}/bulk-approve`, {
        studentKeys: selectedStudentKeys
      });
      toast.success(`Marked ${res.data.approvedCount} submissions as REVIEWED`);
      loadSubmissions();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Bulk review failed'));
    }
  };

  // Execute "REVIEW ALL" across category or selected task
  const handleConfirmReviewAll = async () => {
    setReviewingAll(true);
    try {
      const res = await api.post('/tasks/review-all', {
        category: categoryTab,
        taskId: selectedTaskId ? Number(selectedTaskId) : null
      });
      toast.success(res.data.message || `Reviewed ${res.data.reviewedCount} pending submissions`);
      setReviewAllOpen(false);
      loadSubmissions();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Review All failed'));
    } finally {
      setReviewingAll(false);
    }
  };

  // Open "DELETE YESTERDAY'S ALL TASKS" modal with preview
  const handleOpenDeleteYesterday = async () => {
    setDeleteYesterdayOpen(true);
    setLoadingYesterdayPreview(true);
    try {
      const res = await api.post('/tasks/delete-preview', {
        mode: 'yesterday',
        track: categoryTab
      });
      setYesterdayPreview(res.data);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to preview yesterday tasks'));
    } finally {
      setLoadingYesterdayPreview(false);
    }
  };

  // Execute "DELETE YESTERDAY'S ALL TASKS"
  const handleConfirmDeleteYesterday = async () => {
    setDeletingYesterday(true);
    try {
      const res = await api.post('/tasks/bulk-delete', {
        mode: 'yesterday',
        track: categoryTab
      });
      toast.success(
        `Deleted ${res.data.deletedCount} task(s) created yesterday and ${res.data.submissionsRemoved} submission(s)`
      );
      setDeleteYesterdayOpen(false);
      loadTasks();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Delete yesterday tasks failed'));
    } finally {
      setDeletingYesterday(false);
    }
  };

  // Filtered and sorted submissions
  const processedItems = useMemo(() => {
    if (!subsData?.items) return [];
    let list = [...subsData.items];

    // Filter by visual state
    if (filter === 'pending_review') {
      list = list.filter((r) => r.submitted && (r.submissionStatus === 'pending_review' || r.submissionStatus === 'submitted'));
    } else if (filter === 'reviewed') {
      list = list.filter((r) => r.submitted && (r.submissionStatus === 'reviewed' || r.submissionStatus === 'approved'));
    }

    // Filter by date
    list = filterItemsByDate(list, (r) => r.submittedAt, dateFilter, customStartDate, customEndDate);

    // Sort
    list.sort((a, b) => {
      if (sortField === 'submittedAt') {
        const timeA = a.submittedAt ? new Date(a.submittedAt).getTime() : 0;
        const timeB = b.submittedAt ? new Date(b.submittedAt).getTime() : 0;
        return sortOrder === 'asc' ? timeA - timeB : timeB - timeA;
      }
      if (sortField === 'internId') {
        return sortOrder === 'asc'
          ? (a.internId || '').localeCompare(b.internId || '', undefined, { numeric: true })
          : (b.internId || '').localeCompare(a.internId || '', undefined, { numeric: true });
      }
      if (sortField === 'name') {
        return sortOrder === 'asc'
          ? (a.name || '').localeCompare(b.name || '')
          : (b.name || '').localeCompare(a.name || '');
      }
      return 0;
    });

    return list;
  }, [subsData, filter, dateFilter, customStartDate, customEndDate, sortField, sortOrder]);

  const toggleSelectAll = (checked) => {
    if (!processedItems) return;
    if (checked) {
      setSelectedStudentKeys(processedItems.filter((r) => r.submitted).map((r) => r.studentKey));
    } else {
      setSelectedStudentKeys([]);
    }
  };

  const toggleSelect = (key) => {
    setSelectedStudentKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  // Counts for summary
  const summaryCounts = useMemo(() => {
    if (!subsData?.items) return { total: 0, pending: 0, reviewed: 0 };
    const submittedOnly = subsData.items.filter((r) => r.submitted);
    const pending = submittedOnly.filter(
      (r) => r.submissionStatus === 'pending_review' || r.submissionStatus === 'submitted'
    ).length;
    const reviewed = submittedOnly.filter(
      (r) => r.submissionStatus === 'reviewed' || r.submissionStatus === 'approved'
    ).length;

    return {
      total: submittedOnly.length,
      pending,
      reviewed
    };
  }, [subsData]);

  const currentTask = useMemo(() => {
    return tasks.find((t) => String(t.id) === String(selectedTaskId));
  }, [tasks, selectedTaskId]);

  return (
    <div className="space-y-5">
      {/* SECTION 1: TOP HEADER & CATEGORY TABS & MANAGER CONTROLS */}
      <div className="flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Task Review
            </h1>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Verify student submissions with strict binary states: Pending Review (Red) or Reviewed (Green).
            </p>
          </div>

          {/* Manager Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setReviewAllOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-emerald-700 transition"
            >
              <CheckCheck className="h-4 w-4" />
              REVIEW ALL
            </button>

            <button
              type="button"
              onClick={handleOpenDeleteYesterday}
              className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-red-700 transition"
            >
              <Trash2 className="h-4 w-4" />
              DELETE YESTERDAY'S ALL TASKS
            </button>
          </div>
        </div>

        {/* Category Selector Tabs */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
          <div className="flex items-center gap-2">
            {[
              { id: 'All', label: 'All Tasks' },
              { id: 'Python', label: 'Python Full Stack' },
              { id: 'MERN', label: 'MERN Stack' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setCategoryTab(tab.id);
                  setSearchParams({ category: tab.id });
                }}
                className={`rounded-lg px-4 py-2 text-xs font-bold transition flex items-center gap-2 ${
                  categoryTab === tab.id
                    ? tab.id === 'Python'
                      ? 'bg-blue-600 text-white shadow-sm'
                      : tab.id === 'MERN'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'bg-slate-900 text-white dark:bg-slate-700 shadow-sm'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                }`}
              >
                <span>{tab.label}</span>
              </button>
            ))}
          </div>

          {/* Quick Metrics Bar */}
          <div className="hidden sm:flex items-center gap-3 text-xs">
            <span className="text-slate-500">
              Total Submissions: <strong className="text-slate-900 dark:text-white">{summaryCounts.total}</strong>
            </span>
            <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300 border border-red-200 dark:border-red-900 font-bold">
              <span className="h-1.5 w-1.5 rounded-full bg-red-500"></span>
              {summaryCounts.pending} Pending Review
            </span>
            <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900 font-bold">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500"></span>
              {summaryCounts.reviewed} Reviewed
            </span>
          </div>
        </div>
      </div>

      {/* SECTION 2: TASK SELECTOR & FILTER TOOLBAR */}
      <div className="panel space-y-3.5 p-4 border-slate-200 dark:border-slate-800 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Task Selector */}
          <div className="flex items-center gap-2.5 flex-1 max-w-xl">
            <label className="text-xs font-bold text-slate-700 dark:text-slate-300 shrink-0">
              Select Task:
            </label>
            <select
              value={selectedTaskId}
              onChange={(e) => {
                setSelectedTaskId(e.target.value);
                setSearchParams({ category: categoryTab, taskId: e.target.value });
              }}
              className="input-field text-xs font-medium w-full"
              disabled={tasksLoading || tasks.length === 0}
            >
              {tasks.length === 0 ? (
                <option value="">No tasks available for {categoryTab}</option>
              ) : (
                tasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title} [{t.targetTrackCode || 'ALL'}] (Created: {formatDate(t.createdAt)})
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Quick Search */}
          <div className="relative min-w-[240px]">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Intern ID or name..."
              className="input-field !py-1.5 pl-8 text-xs w-full"
            />
          </div>
        </div>

        {/* Filter Toolbar: Visual State Chips + Date Filter + Sort */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800 pt-3">
          {/* Visual State Chips: All | Pending Review (Red) | Reviewed (Green) */}
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-500">Status:</span>
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                filter === 'all'
                  ? 'bg-slate-900 text-white dark:bg-slate-700'
                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 hover:bg-slate-200'
              }`}
            >
              All ({summaryCounts.total})
            </button>

            <button
              type="button"
              onClick={() => setFilter('pending_review')}
              className={`rounded-lg px-2.5 py-1 text-xs font-bold transition flex items-center gap-1.5 ${
                filter === 'pending_review'
                  ? 'bg-red-600 text-white shadow-xs'
                  : 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300 border border-red-200 dark:border-red-900 hover:bg-red-100'
              }`}
            >
              <span className="h-2 w-2 rounded-full bg-red-500"></span>
              PENDING REVIEW ({summaryCounts.pending})
            </button>

            <button
              type="button"
              onClick={() => setFilter('reviewed')}
              className={`rounded-lg px-2.5 py-1 text-xs font-bold transition flex items-center gap-1.5 ${
                filter === 'reviewed'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900 hover:bg-emerald-100'
              }`}
            >
              <span className="h-2 w-2 rounded-full bg-emerald-500"></span>
              REVIEWED ({summaryCounts.reviewed})
            </button>
          </div>

          {/* Date & Sort */}
          <div className="flex flex-wrap items-center gap-3">
            {/* Date Preset */}
            <div className="flex items-center gap-1 text-xs">
              <span className="text-slate-500 font-semibold mr-1">Date:</span>
              {[
                { id: 'all', label: 'All' },
                { id: 'today', label: 'Today' },
                { id: 'yesterday', label: 'Yesterday' },
                { id: 'custom', label: 'Custom' },
              ].map((df) => (
                <button
                  key={df.id}
                  type="button"
                  onClick={() => setDateFilter(df.id)}
                  className={`rounded-md px-2 py-0.5 text-xs transition ${
                    dateFilter === df.id
                      ? 'bg-blue-600 text-white font-medium'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {df.label}
                </button>
              ))}

              {dateFilter === 'custom' && (
                <div className="flex items-center gap-1 ml-1">
                  <input
                    type="date"
                    value={customStartDate}
                    onChange={(e) => setCustomStartDate(e.target.value)}
                    className="input-field !py-0.5 !px-1.5 text-xs"
                  />
                  <span className="text-slate-400">to</span>
                  <input
                    type="date"
                    value={customEndDate}
                    onChange={(e) => setCustomEndDate(e.target.value)}
                    className="input-field !py-0.5 !px-1.5 text-xs"
                  />
                </div>
              )}
            </div>

            {/* Sort */}
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-slate-500">Sort:</span>
              <select
                value={`${sortField}_${sortOrder}`}
                onChange={(e) => {
                  const [f, o] = e.target.value.split('_');
                  setSortField(f);
                  setSortOrder(o);
                }}
                className="input-field !py-1 text-xs !w-auto"
              >
                <option value="submittedAt_desc">Newest First</option>
                <option value="submittedAt_asc">Oldest First</option>
                <option value="internId_asc">Intern ID (A-Z)</option>
                <option value="name_asc">Student Name (A-Z)</option>
              </select>
            </div>
          </div>
        </div>

        {/* Selected Items Bulk Action Bar */}
        {selectedStudentKeys.length > 0 && (
          <div className="flex items-center justify-between gap-2 p-2.5 bg-blue-50 dark:bg-blue-950/40 rounded-lg border border-blue-200 dark:border-blue-900">
            <span className="text-xs font-semibold text-blue-900 dark:text-blue-300">
              {selectedStudentKeys.length} submission(s) selected
            </span>
            <button
              type="button"
              onClick={handleBulkApproveSelected}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-emerald-700"
            >
              <Check className="h-3.5 w-3.5" />
              Mark Selected as REVIEWED
            </button>
          </div>
        )}
      </div>

      {/* SECTION 3: SUBMISSIONS TABLE WITH STRICT TWO VISUAL STATES */}
      <div className="panel overflow-hidden border-slate-200 dark:border-slate-800 shadow-sm">
        {loading && !subsData ? (
          <div className="p-10 text-center text-sm text-slate-500">Loading submissions...</div>
        ) : !subsData || processedItems.length === 0 ? (
          <div className="p-8">
            <EmptyState
              icon={FileText}
              title="No student submissions matching this filter"
              description="Adjust the status filter chips or search keyword above."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-xs font-semibold text-slate-600 dark:text-slate-400">
                <tr>
                  <th className="w-10 px-4 py-3">
                    <input
                      type="checkbox"
                      checked={
                        processedItems.filter((r) => r.submitted).length > 0 &&
                        selectedStudentKeys.length === processedItems.filter((r) => r.submitted).length
                      }
                      onChange={(e) => toggleSelectAll(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-600"
                    />
                  </th>
                  <th className="px-4 py-3">Intern ID</th>
                  <th className="px-4 py-3">Student Name</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Submission Time</th>
                  <th className="px-4 py-3">Submitted File</th>
                  <th className="px-4 py-3">Evaluation Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60 text-xs">
                {processedItems.map((row) => {
                  const isSubmitted = row.submitted;
                  const isSelected = selectedStudentKeys.includes(row.studentKey);
                  const isReviewed = row.submissionStatus === 'reviewed' || row.submissionStatus === 'approved';

                  return (
                    <tr
                      key={row.studentKey}
                      className={`transition ${
                        !isSubmitted
                          ? 'bg-slate-50/40 dark:bg-slate-800/20 opacity-60'
                          : isSelected
                          ? 'bg-blue-50/50 dark:bg-blue-900/20'
                          : 'hover:bg-slate-50/80 dark:hover:bg-slate-700/40'
                      }`}
                    >
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          disabled={!isSubmitted}
                          checked={isSelected}
                          onChange={() => toggleSelect(row.studentKey)}
                          className="rounded border-slate-300 dark:border-slate-600"
                        />
                      </td>
                      <td className="px-4 py-3 font-mono font-bold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {row.internId}
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-900 dark:text-white whitespace-nowrap">
                        {row.name}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <StatusBadge value={row.track || (categoryTab === 'MERN' ? 'MERN Stack' : 'Python Full Stack')} />
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {isSubmitted ? (
                          <div className="flex items-center gap-1.5">
                            <span>{formatDateTime(row.submittedAt)}</span>
                            {row.isLate && (
                              <span className="rounded bg-amber-100 dark:bg-amber-900/40 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                                Late
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400 italic">Not submitted</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {isSubmitted ? (
                          row.fileCleaned ? (
                            <span className="text-slate-400 text-xs font-mono">Cleaned ({row.sizeKB} KB)</span>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewTarget({
                                  taskId: selectedTaskId,
                                  studentKey: row.studentKey,
                                  studentName: row.name,
                                  internId: row.internId,
                                  fileName: row.fileName,
                                  fileCleaned: row.fileCleaned,
                                })
                              }
                              className="inline-flex items-center gap-1.5 rounded-md bg-blue-50 dark:bg-blue-900/40 px-2 py-1 font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              <span className="max-w-[140px] truncate font-mono text-[11px]">
                                {row.fileName}
                              </span>
                              <span className="text-[10px] opacity-70">({row.sizeKB}KB)</span>
                            </button>
                          )
                        ) : (
                          <span className="text-slate-400 italic">—</span>
                        )}
                      </td>

                      {/* STRICT TWO VISUAL STATES: RED (PENDING REVIEW) OR GREEN (REVIEWED) */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        {isSubmitted ? (
                          isReviewed ? (
                            <div className="inline-flex flex-col">
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800">
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                                REVIEWED
                              </span>
                              <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono">
                                By {row.reviewerId || 'Manager'} • {formatDateTime(row.reviewedAt || row.submittedAt)}
                              </span>
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300 border border-red-300 dark:border-red-800">
                              <span className="h-2 w-2 rounded-full bg-red-600 animate-pulse"></span>
                              PENDING REVIEW
                            </span>
                          )
                        ) : (
                          <span className="text-slate-400 italic">Pending Submission</span>
                        )}
                      </td>

                      {/* ACTIONS */}
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {isSubmitted && !isReviewed ? (
                          <button
                            type="button"
                            onClick={() => handleMarkReviewed(row.studentKey)}
                            className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 shadow-xs transition"
                          >
                            <Check className="h-3.5 w-3.5" />
                            Mark Reviewed
                          </button>
                        ) : isSubmitted && isReviewed ? (
                          <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                            Verified ✓
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* File Preview Modal */}
      {previewTarget && (
        <Modal
          open={Boolean(previewTarget)}
          onClose={() => setPreviewTarget(null)}
          title={`Submission Preview: ${previewTarget.studentName} (${previewTarget.internId})`}
          subtitle={`File: ${previewTarget.fileName}`}
          maxWidth="max-w-4xl"
        >
          <FilePreviewViewer
            taskId={previewTarget.taskId}
            studentKey={previewTarget.studentKey}
            fileName={previewTarget.fileName}
            fileCleaned={previewTarget.fileCleaned}
          />
        </Modal>
      )}

      {/* REVIEW ALL CONFIRMATION MODAL */}
      <Modal
        open={reviewAllOpen}
        onClose={() => setReviewAllOpen(false)}
        title={`Review All Pending Submissions (${categoryTab})`}
        subtitle="Bulk approve pending submissions in one click."
      >
        <div className="space-y-4">
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            This will mark all currently pending submissions for{' '}
            <strong>
              {selectedTaskId && currentTask
                ? `"${currentTask.title}" (${categoryTab})`
                : `${categoryTab} cohort`}
            </strong>{' '}
            as <strong>REVIEWED</strong> with your manager ID and current timestamp.
          </p>

          <div className="p-3 bg-emerald-50 dark:bg-emerald-950/30 rounded-xl border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-300">
            <p className="font-bold mb-0.5">Automated Binary Verification</p>
            <p>All pending submissions will transition from RED (Pending Review) to GREEN (Reviewed).</p>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setReviewAllOpen(false)}
              className="btn-secondary text-xs"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={reviewingAll}
              onClick={handleConfirmReviewAll}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 shadow-xs"
            >
              <CheckCheck className="h-4 w-4" />
              {reviewingAll ? 'Reviewing Submissions...' : 'Confirm & Review All'}
            </button>
          </div>
        </div>
      </Modal>

      {/* DELETE YESTERDAY'S ALL TASKS MODAL */}
      <Modal
        open={deleteYesterdayOpen}
        onClose={() => setDeleteYesterdayOpen(false)}
        title="Delete Yesterday's Tasks"
        subtitle={`Scope: ${categoryTab} tasks created yesterday`}
      >
        <div className="space-y-4">
          {loadingYesterdayPreview ? (
            <div className="py-6 text-center text-xs text-slate-500">
              Calculating yesterday's tasks and storage footprint...
            </div>
          ) : yesterdayPreview ? (
            <div className="space-y-3">
              <div className="p-3 bg-red-50 dark:bg-red-950/30 rounded-xl border border-red-200 dark:border-red-900 text-xs text-red-800 dark:text-red-300">
                <p className="font-bold flex items-center gap-1.5 mb-1">
                  <AlertTriangle className="h-4 w-4 text-red-600" />
                  Irreversible Task &amp; Submissions Deletion
                </p>
                <p>
                  Found <strong>{yesterdayPreview.targetCount ?? yesterdayPreview.count ?? 0}</strong> task(s) created yesterday with{' '}
                  <strong>{yesterdayPreview.submissionsCount}</strong> submission(s) occupying{' '}
                  <strong>{yesterdayPreview.totalMB} MB</strong>.
                </p>
              </div>

              {(yesterdayPreview.taskSummaries || yesterdayPreview.tasks)?.length > 0 && (
                <div className="max-h-40 overflow-auto rounded-lg border border-slate-200 dark:border-slate-700 p-2 text-xs space-y-1">
                  {(yesterdayPreview.taskSummaries || yesterdayPreview.tasks).map((t) => (
                    <div key={t.id} className="flex justify-between items-center py-1 px-1.5 rounded bg-slate-50 dark:bg-slate-800">
                      <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">{t.title}</span>
                      <span className="text-slate-500 text-[11px] shrink-0 ml-2">
                        {t.submissionsCount} submissions
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {(yesterdayPreview.targetCount ?? yesterdayPreview.count) === 0 && (
                <p className="text-xs text-slate-500 italic text-center py-2">
                  No tasks were created yesterday under {categoryTab}.
                </p>
              )}
            </div>
          ) : null}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setDeleteYesterdayOpen(false)}
              className="btn-secondary text-xs"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deletingYesterday || !yesterdayPreview || yesterdayPreview.targetCount === 0}
              onClick={handleConfirmDeleteYesterday}
              className="btn-danger text-xs flex items-center gap-1.5"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {deletingYesterday ? 'Deleting Tasks...' : 'Permanently Delete Yesterday Tasks'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
