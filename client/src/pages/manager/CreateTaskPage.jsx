import { useCallback, useEffect, useState, useMemo } from 'react';
import {
  Plus,
  Users,
  User,
  FileText,
  Trash2,
  Search,
  Eye,
} from 'lucide-react';
import { api, getErrorMessage } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { useSocket } from '../../context/SocketContext';
import { StatusBadge } from '../../components/StatusBadge';
import { Modal } from '../../components/Modal';
import { EmptyState } from '../../components/EmptyState';
import { formatDate, formatDateTime, filterItemsByDate } from '../../utils/dateUtils';

export function CreateTaskPage() {
  const toast = useToast();
  const { socket } = useSocket();

  // Category selection: mandatory Python or MERN
  const [selectedCategory, setSelectedCategory] = useState('Python'); // 'Python' | 'MERN'

  // Assignment scope: 'category' (all interns in category) | 'individual' (single intern)
  const [assignmentScope, setAssignmentScope] = useState('category');
  const [selectedStudentKey, setSelectedStudentKey] = useState('');

  // Form fields
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [createdDate, setCreatedDate] = useState(new Date().toISOString().slice(0, 10));
  const [deadline, setDeadline] = useState(
    new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 16)
  );
  const [allowedType, setAllowedType] = useState('either'); // 'pdf' | 'image' | 'either'
  const [maxFileSizeMB, setMaxFileSizeMB] = useState('5');
  const [submitting, setSubmitting] = useState(false);

  // Student directory (for individual assignment)
  const [pythonStudents, setPythonStudents] = useState([]);
  const [mernStudents, setMernStudents] = useState([]);

  // Existing tasks list & filters
  const [tasks, setTasks] = useState([]);
  const [loadingTasks, setLoadingTasks] = useState(true);
  // Unused setters kept minimal cleanly
  const [taskCategoryFilter, setTaskCategoryFilter] = useState('All'); // 'All' | 'Python' | 'MERN'
  const [taskDateFilter, setTaskDateFilter] = useState('all'); // 'all' | 'today' | 'yesterday' | 'custom'
  const [taskSort] = useState('newest'); // 'newest' | 'oldest' | 'deadline'
  const [taskSearch, setTaskSearch] = useState('');

  // Delete modal
  const [taskToDelete, setTaskToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);

  // Fetch interns for both tracks to populate the assign dropdown
  const loadStudents = useCallback(async () => {
    try {
      const [pyRes, mernRes] = await Promise.all([
        api.get('/students', { params: { track: 'Python Full Stack', limit: 2000 } }),
        api.get('/students', { params: { track: 'MERN Stack', limit: 2000 } }),
      ]);
      setPythonStudents(pyRes.data.items || []);
      setMernStudents(mernRes.data.items || []);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load students list'));
    }
  }, [toast]);

  // Fetch tasks list
  const loadTasks = useCallback(async () => {
    setLoadingTasks(true);
    try {
      const res = await api.get('/tasks', { params: { track: 'All', limit: 2000 } });
      setTasks(res.data.items || []);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load existing tasks'));
    } finally {
      setLoadingTasks(false);
    }
  }, [toast]);

  useEffect(() => {
    loadStudents();
    loadTasks();
  }, [loadStudents, loadTasks]);

  useEffect(() => {
    if (!socket) return undefined;
    const onSeen = ({ taskId, seenCount }) => {
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId
            ? { ...t, seenCount, stats: { ...(t.stats || {}), seenCount } }
            : t
        )
      );
    };
    socket.on('task:seen', onSeen);
    return () => {
      socket.off('task:seen', onSeen);
    };
  }, [socket]);

  // Active student list based on selected category
  const activeCategoryStudents = useMemo(() => {
    return selectedCategory === 'Python' ? pythonStudents : mernStudents;
  }, [selectedCategory, pythonStudents, mernStudents]);

  // Handle category switch: reset selected individual student if not in category
  const handleCategoryChange = (cat) => {
    setSelectedCategory(cat);
    setSelectedStudentKey('');
  };

  // Submit task creation
  const handleCreateTask = async (e) => {
    e.preventDefault();
    if (!title.trim()) {
      toast.error('Task title is required');
      return;
    }
    if (!description.trim()) {
      toast.error('Task description is required');
      return;
    }
    if (assignmentScope === 'individual' && !selectedStudentKey) {
      toast.error(`Please select an intern from ${selectedCategory}`);
      return;
    }

    setSubmitting(true);
    try {
      const targetTrack = selectedCategory === 'Python' ? 'Python Full Stack' : 'MERN Stack';
      const creationTimestamp = new Date(createdDate + 'T12:00:00Z').toISOString();
      const deadlineIso = new Date(deadline).toISOString();

      const payload = {
        title: title.trim(),
        description: description.trim(),
        targetTrack,
        deadline: deadlineIso,
        createdAt: creationTimestamp,
        assignedStudentKey: assignmentScope === 'individual' ? Number(selectedStudentKey) : null,
        allowedType,
        maxFileSizeMB: maxFileSizeMB ? Number(maxFileSizeMB) : null,
      };

      const createRes = await api.post('/tasks', payload);
      const deliveredCount = createRes.data?.deliveredCount;
      toast.success(
        deliveredCount !== undefined
          ? `Delivered to ${deliveredCount} student${deliveredCount === 1 ? '' : 's'}`
          : assignmentScope === 'individual'
            ? `Task assigned to selected ${selectedCategory} intern`
            : `Task assigned to all ${selectedCategory} interns`
      );

      // Reset form
      setTitle('');
      setDescription('');
      setSelectedStudentKey('');
      setAssignmentScope('category');
      loadTasks();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to create task'));
    } finally {
      setSubmitting(false);
    }
  };

  // Confirm delete task
  const handleConfirmDelete = async () => {
    if (!taskToDelete) return;
    setDeleting(true);
    try {
      await api.delete(`/tasks/${taskToDelete.id}`);
      toast.success(`Task "${taskToDelete.title}" and its submissions deleted`);
      setTaskToDelete(null);
      loadTasks();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to delete task'));
    } finally {
      setDeleting(false);
    }
  };

  // Filtered and sorted tasks
  const filteredTasks = useMemo(() => {
    let list = [...tasks];

    // Category filter
    if (taskCategoryFilter === 'Python') {
      list = list.filter((t) => t.targetTrackCode === 'PY' || t.targetTrack === 'Python Full Stack');
    } else if (taskCategoryFilter === 'MERN') {
      list = list.filter((t) => t.targetTrackCode === 'MERN' || t.targetTrack === 'MERN Stack');
    }

    // Search
    if (taskSearch.trim()) {
      const q = taskSearch.toLowerCase();
      list = list.filter((t) => t.title.toLowerCase().includes(q) || t.description.toLowerCase().includes(q));
    }

    // Date filter
    list = filterItemsByDate(list, (t) => t.createdAt, taskDateFilter);

    // Sort
    list.sort((a, b) => {
      if (taskSort === 'deadline') {
        return new Date(a.deadline).getTime() - new Date(b.deadline).getTime();
      }
      if (taskSort === 'oldest') {
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

    return list;
  }, [tasks, taskCategoryFilter, taskSearch, taskDateFilter, taskSort]);

  // Map of student keys to intern objects for quick lookups
  const studentMap = useMemo(() => {
    const map = new Map();
    [...pythonStudents, ...mernStudents].forEach((st) => map.set(st.key, st));
    return map;
  }, [pythonStudents, mernStudents]);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Create &amp; Assign Tasks
        </h1>
        <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
          Publish curriculum tasks, assign to entire cohorts or specific interns, and manage submission deadlines.
        </p>
      </div>

      {/* Main Grid: Form on Left, Tasks on Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Task Creation Form */}
        <div className="lg:col-span-5 panel p-5 space-y-5 border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
            <Plus className="h-5 w-5 text-blue-600" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">New Task Details</h2>
          </div>

          <form onSubmit={handleCreateTask} className="space-y-4">
            {/* 1. Mandatory Category Selection */}
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 uppercase tracking-wide">
                1. Select Task Category <span className="text-red-500">*</span>
              </label>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => handleCategoryChange('Python')}
                  className={`flex flex-col items-center justify-center p-3 rounded-xl border text-center transition ${
                    selectedCategory === 'Python'
                      ? 'border-blue-500 bg-blue-50/70 text-blue-900 dark:border-blue-400 dark:bg-blue-950/40 dark:text-blue-200 font-bold shadow-sm'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="text-sm font-bold">Python Full Stack</span>
                  <span className="text-[11px] text-blue-600 dark:text-blue-400 mt-0.5">
                    ({pythonStudents.length} Interns)
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => handleCategoryChange('MERN')}
                  className={`flex flex-col items-center justify-center p-3 rounded-xl border text-center transition ${
                    selectedCategory === 'MERN'
                      ? 'border-emerald-500 bg-emerald-50/70 text-emerald-900 dark:border-emerald-400 dark:bg-emerald-950/40 dark:text-emerald-200 font-bold shadow-sm'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="text-sm font-bold">MERN Stack</span>
                  <span className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-0.5">
                    ({mernStudents.length} Interns)
                  </span>
                </button>
              </div>
            </div>

            {/* 2. Assignment Scope */}
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 uppercase tracking-wide">
                2. Assignment Target <span className="text-red-500">*</span>
              </label>
              <div className="flex items-center gap-3 mb-2.5">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="radio"
                    name="assignmentScope"
                    checked={assignmentScope === 'category'}
                    onChange={() => setAssignmentScope('category')}
                    className="text-blue-600 focus:ring-blue-500"
                  />
                  <span>All {selectedCategory} Interns</span>
                </label>
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="radio"
                    name="assignmentScope"
                    checked={assignmentScope === 'individual'}
                    onChange={() => setAssignmentScope('individual')}
                    className="text-blue-600 focus:ring-blue-500"
                  />
                  <span>Individual Intern</span>
                </label>
              </div>

              {assignmentScope === 'individual' && (
                <div className="space-y-1">
                  <select
                    required
                    value={selectedStudentKey}
                    onChange={(e) => setSelectedStudentKey(e.target.value)}
                    className="input-field text-xs font-mono"
                  >
                    <option value="">-- Choose {selectedCategory} Intern ({activeCategoryStudents.length} available) --</option>
                    {activeCategoryStudents.map((st) => (
                      <option key={st.key} value={st.key}>
                        {st.internId} - {st.name} ({st.email})
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-slate-500">
                    Only showing interns registered in {selectedCategory === 'Python' ? 'Python Full Stack' : 'MERN Stack'}.
                  </p>
                </div>
              )}
            </div>

            {/* 3. Task Title */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Task Title <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Day 4 - Asynchronous Processing with Celery"
                className="input-field text-xs"
              />
            </div>

            {/* 4. Task Description */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Description &amp; Instructions <span className="text-red-500">*</span>
              </label>
              <textarea
                required
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Provide task problem statement, submission requirements, and guidelines..."
                className="input-field text-xs resize-y"
              />
            </div>

            {/* 5. Date & Deadline Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Creation Date
                </label>
                <input
                  type="date"
                  required
                  value={createdDate}
                  onChange={(e) => setCreatedDate(e.target.value)}
                  className="input-field text-xs"
                />
                <span className="text-[11px] text-slate-400 mt-0.5 block">
                  {formatDate(createdDate)}
                </span>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Submission Deadline <span className="text-red-500">*</span>
                </label>
                <input
                  type="datetime-local"
                  required
                  value={deadline}
                  onChange={(e) => setDeadline(e.target.value)}
                  className="input-field text-xs"
                />
                <span className="text-[11px] text-slate-400 mt-0.5 block">
                  {formatDateTime(deadline)}
                </span>
              </div>
            </div>

            {/* 6. Submission Attachment Settings */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-slate-200 dark:border-slate-700">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Allowed File Type
                </label>
                <select
                  value={allowedType}
                  onChange={(e) => setAllowedType(e.target.value)}
                  className="input-field text-xs !bg-white dark:!bg-slate-800"
                >
                  <option value="either">PDF or Image</option>
                  <option value="pdf">PDF Document Only</option>
                  <option value="image">Image Only (PNG/JPG)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Max File Size (MB)
                </label>
                <input
                  type="number"
                  min="1"
                  max="10"
                  value={maxFileSizeMB}
                  onChange={(e) => setMaxFileSizeMB(e.target.value)}
                  placeholder="5"
                  className="input-field text-xs !bg-white dark:!bg-slate-800"
                />
              </div>
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              disabled={submitting}
              className="w-full btn-primary !py-2 text-xs flex items-center justify-center gap-2"
            >
              <Plus className="h-4 w-4" />
              {submitting ? 'Creating Task...' : 'Create & Assign Task'}
            </button>
          </form>
        </div>

        {/* Right Column: Existing Tasks Directory */}
        <div className="lg:col-span-7 space-y-4">
          <div className="panel p-4 space-y-3 border-slate-200 dark:border-slate-800 shadow-sm">
            {/* Header + Search */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Existing Tasks</h3>
                <p className="text-xs text-slate-500">
                  {filteredTasks.length} task(s) found
                </p>
              </div>

              <div className="relative min-w-[200px] max-w-xs">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={taskSearch}
                  onChange={(e) => setTaskSearch(e.target.value)}
                  placeholder="Search task title..."
                  className="input-field !py-1 pl-8 text-xs"
                />
              </div>
            </div>

            {/* Filter Tabs: Category & Date */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-1">
                {['All', 'Python', 'MERN'].map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setTaskCategoryFilter(cat)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                      taskCategoryFilter === cat
                        ? 'bg-slate-900 text-white dark:bg-slate-700'
                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 hover:bg-slate-200'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              {/* Date Presets */}
              <div className="flex items-center gap-1 text-xs">
                {[
                  { id: 'all', label: 'All' },
                  { id: 'today', label: 'Today' },
                  { id: 'yesterday', label: 'Yesterday' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setTaskDateFilter(f.id)}
                    className={`rounded-md px-2 py-0.5 text-xs transition ${
                      taskDateFilter === f.id
                        ? 'bg-blue-600 text-white font-medium'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Tasks Table */}
          <div className="panel overflow-hidden border-slate-200 dark:border-slate-800 shadow-sm">
            {loadingTasks ? (
              <div className="p-8 text-center text-xs text-slate-500">Loading tasks...</div>
            ) : filteredTasks.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={FileText}
                  title="No tasks found"
                  description="Create your first task using the form on the left."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 font-semibold text-slate-600 dark:text-slate-400">
                    <tr>
                      <th className="px-3.5 py-2.5">Task Title</th>
                      <th className="px-3.5 py-2.5">Category</th>
                      <th className="px-3.5 py-2.5">Assignment</th>
                      <th className="px-3.5 py-2.5">Created</th>
                      <th className="px-3.5 py-2.5">Deadline</th>
                      <th className="px-3.5 py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
                    {filteredTasks.map((t) => {
                      const assignedStudent = t.assignedStudentKey ? studentMap.get(t.assignedStudentKey) : null;
                      return (
                        <tr key={t.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-700/40">
                          <td className="px-3.5 py-3">
                            <span className="font-semibold text-slate-900 dark:text-white block max-w-xs truncate">
                              {t.title}
                            </span>
                            <span className="text-[11px] text-slate-400 line-clamp-1">
                              {t.description}
                            </span>
                          </td>
                          <td className="px-3.5 py-3 whitespace-nowrap">
                            <StatusBadge value={t.targetTrack} />
                          </td>
                          <td className="px-3.5 py-3 whitespace-nowrap">
                            {t.assignedStudentKey ? (
                              <div className="flex items-center gap-1 text-slate-700 dark:text-slate-300 font-mono">
                                <User className="h-3 w-3 text-blue-500" />
                                <span>{assignedStudent ? assignedStudent.internId : `#${t.assignedStudentKey}`}</span>
                              </div>
                            ) : (
                              <div className="flex flex-col gap-0.5">
                                <div className="flex items-center gap-1 text-slate-600 dark:text-slate-300 font-medium">
                                  <Users className="h-3 w-3 text-blue-500" />
                                  <span>
                                    Delivered to {t.deliveredCount ?? t.stats?.deliveredCount ?? t.stats?.eligibleCount ?? 0} students
                                  </span>
                                </div>
                                <div className="flex items-center gap-1 text-[11px] text-slate-500">
                                  <Eye className="h-3 w-3 text-emerald-500" />
                                  <span>Seen by {t.seenCount ?? t.stats?.seenCount ?? 0}</span>
                                </div>
                              </div>
                            )}
                          </td>
                          <td className="px-3.5 py-3 whitespace-nowrap font-mono text-slate-600 dark:text-slate-400">
                            {formatDate(t.createdAt)}
                          </td>
                          <td className="px-3.5 py-3 whitespace-nowrap font-mono text-slate-600 dark:text-slate-400">
                            {formatDateTime(t.deadline)}
                          </td>
                          <td className="px-3.5 py-3 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setTaskToDelete(t)}
                              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-900/30"
                              title="Delete Task"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Delete Confirmation Modal */}
      {taskToDelete && (
        <Modal
          open={Boolean(taskToDelete)}
          onClose={() => setTaskToDelete(null)}
          title="Permanently Delete Task?"
          subtitle="This action will remove the task, all student submissions, and uploaded files."
        >
          <div className="space-y-4">
            <div className="p-3 bg-red-50 dark:bg-red-950/30 rounded-xl border border-red-200 dark:border-red-900 text-xs text-red-800 dark:text-red-300">
              <p className="font-bold mb-1">Warning: Irreversible Action</p>
              <p>
                Deleting <strong>"{taskToDelete.title}"</strong> will permanently delete all student submissions, evaluation history, and uploaded files associated with this task.
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setTaskToDelete(null)}
                className="btn-secondary text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="btn-danger text-xs"
              >
                {deleting ? 'Deleting...' : 'Confirm & Delete'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
