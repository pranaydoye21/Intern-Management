import React, { useCallback, useEffect, useState, useMemo } from 'react';
import { useSearchParams, useLocation } from 'react-router-dom';
import {
  Plus,
  Upload,
  Search,
  Trash2,
  Pencil,
  CheckCircle2,
  XCircle,
  Users,
  FileSpreadsheet,
  Download,
  ArrowUpDown,
  MoveRight,
  KeyRound,
  Eye,
} from 'lucide-react';
import { api, downloadProtectedFile, getErrorMessage } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { StatusBadge } from '../../components/StatusBadge';
import { PaginationBar } from '../../components/PaginationBar';
import { Modal } from '../../components/Modal';
import { EmptyState } from '../../components/EmptyState';
import { formatDate, filterItemsByDate } from '../../utils/dateUtils';

const EMPTY_FORM = {
  name: '',
  internId: '',
  phone: '',
  email: '',
  track: 'Python Full Stack',
  joinedAt: new Date().toISOString().slice(0, 10),
  resetPassword: false,
};

export function StudentsPage({ category: categoryProp }) {
  const toast = useToast();
  const [searchParams] = useSearchParams();
  const location = useLocation();

  const isPythonRoute = categoryProp === 'Python' || location.pathname.includes('/python');
  const isMernRoute = categoryProp === 'MERN' || location.pathname.includes('/mern');
  const activeCategory = isPythonRoute ? 'Python' : isMernRoute ? 'MERN' : 'All';
  const effectiveTrackName = activeCategory === 'Python' ? 'Python Full Stack' : activeCategory === 'MERN' ? 'MERN Stack' : 'All';
  const trackName = activeCategory === 'Python' ? 'Python Full Stack' : activeCategory === 'MERN' ? 'MERN Stack' : 'All Tracks';
  const trackCode = activeCategory === 'Python' ? 'PY' : activeCategory === 'MERN' ? 'MERN' : 'ALL';
  const track = activeCategory === 'Python' ? 'py' : activeCategory === 'MERN' ? 'mern' : 'all';

  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 50, totalItems: 0, totalPages: 1 });
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [selectedKeys, setSelectedKeys] = useState([]);

  // Sorting
  const [sortField, setSortField] = useState('joinedAt');
  const [sortOrder, setSortOrder] = useState('desc'); // 'desc' = Newest first, 'asc' = Oldest first

  // Filters
  const [filterAuth, setFilterAuth] = useState('all'); // all | active | pending_login
  const [dateFilter, setDateFilter] = useState('all'); // all | today | yesterday | custom
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');

  // Student details modal
  const [detailStudent, setDetailStudent] = useState(null);

  // Add/Edit Modal
  const [formOpen, setFormOpen] = useState(false);
  const [editingKey, setEditingKey] = useState(null);
  const [formState, setFormState] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  // Bulk Move Track Modal
  const [moveTrackOpen, setMoveTrackOpen] = useState(false);
  const [targetMoveTrack, setTargetMoveTrack] = useState('Python Full Stack');
  const [moving, setMoving] = useState(false);

  // 3-Step Import Wizard Modal
  const [importOpen, setImportOpen] = useState(searchParams.get('import') === '1');
  const [importStep, setImportStep] = useState(1);
  const [importTrackChoice, setImportTrackChoice] = useState(
    activeCategory === 'MERN' ? 'MERN Stack' : 'Python Full Stack'
  );
  const [importUploading, setImportUploading] = useState(false);
  const [importConfirming, setImportConfirming] = useState(false);
  const [previewData, setPreviewData] = useState(null);
  const [previewFilter, setPreviewFilter] = useState('all'); // all | valid | invalid
  const [previewSearch, setPreviewSearch] = useState('');
  const [importSuccessCount, setImportSuccessCount] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [search]);

  // Load students
  const fetchStudents = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/students', {
        params: {
          search: debouncedSearch,
          track: effectiveTrackName,
          page,
          limit: 50,
        },
      });
      setItems(res.data.items || []);
      setPagination(res.data.pagination || { page: 1, limit: 50, totalItems: res.data.items?.length || 0, totalPages: 1 });
      setSelectedKeys([]);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load student directory'));
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, effectiveTrackName, page, toast]);

  useEffect(() => {
    fetchStudents();
  }, [fetchStudents]);

  // Client-side / in-memory sorting and filtering of current items
  const sortedItems = useMemo(() => {
    if (!items) return [];
    let list = [...items];

    // Filter auth
    if (filterAuth === 'active') {
      list = list.filter((s) => s.passwordChanged);
    } else if (filterAuth === 'pending_login') {
      list = list.filter((s) => !s.passwordChanged);
    }

    // Filter date preset / custom
    list = filterItemsByDate(list, (s) => s.joinedAt || s.createdAt, dateFilter, customStartDate, customEndDate);

    list.sort((a, b) => {
      if (sortField === 'joinedAt') {
        const va = new Date(a.joinedAt || a.createdAt || 0).getTime();
        const vb = new Date(b.joinedAt || b.createdAt || 0).getTime();
        return sortOrder === 'asc' ? va - vb : vb - va;
      }

      let va = a[sortField];
      let vb = b[sortField];
      if (va == null) va = '';
      if (vb == null) vb = '';

      if (typeof va === 'string') {
        const cmp = va.localeCompare(String(vb), undefined, { numeric: true });
        return sortOrder === 'asc' ? cmp : -cmp;
      }
      return sortOrder === 'asc' ? (va > vb ? 1 : -1) : (va < vb ? 1 : -1);
    });

    return list;
  }, [items, filterAuth, dateFilter, customStartDate, customEndDate, sortField, sortOrder]);

  const handleSort = (field) => {
    if (sortField === field) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortOrder(field === 'joinedAt' ? 'desc' : 'asc');
    }
  };

  const openAdd = () => {
    setEditingKey(null);
    setFormState({
      ...EMPTY_FORM,
      track: activeCategory === 'MERN' ? 'MERN Stack' : 'Python Full Stack',
      joinedAt: new Date().toISOString().slice(0, 10),
    });
    setFormOpen(true);
  };

  const openEdit = (st) => {
    setEditingKey(st.key);
    setFormState({
      name: st.name,
      internId: st.internId,
      phone: st.phone,
      email: st.email,
      track: st.track,
      joinedAt: st.joinedAt || (st.createdAt ? new Date(st.createdAt).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10)),
      resetPassword: false,
    });
    setFormOpen(true);
  };

  const handleSaveStudent = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editingKey) {
        await api.put(`/students/${editingKey}`, formState);
        toast.success('Intern record updated');
      } else {
        await api.post('/students', formState);
        toast.success('Intern added successfully');
      }
      setFormOpen(false);
      fetchStudents();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to save intern'));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteOne = async (st) => {
    if (
      !window.confirm(
        `Permanently delete ${st.name} (${st.internId})? This will also remove their attendance entries, submission records, and uploaded files.`
      )
    )
      return;
    try {
      await api.delete(`/students/${st.key}`);
      toast.success('Student, files, and records removed');
      if (detailStudent && detailStudent.key === st.key) {
        setDetailStudent(null);
      }
      fetchStudents();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to delete student'));
    }
  };

  const handleResetPassword = async (st) => {
    if (!window.confirm(`Reset password to phone number (${st.phone}) for ${st.name}?`)) return;
    try {
      await api.put(`/students/${st.key}`, { resetPassword: true });
      toast.success(`Password reset to ${st.phone} for ${st.name}`);
      fetchStudents();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to reset password'));
    }
  };

  const handleBulkDelete = async () => {
    if (selectedKeys.length === 0) return;
    if (
      !window.confirm(
        `Permanently delete ${selectedKeys.length} selected interns? Their attendance entries, submission records, and uploaded files will be removed.`
      )
    )
      return;
    try {
      const res = await api.post('/students/bulk-delete', { keys: selectedKeys });
      toast.success(`Deleted ${res.data.deletedCount} interns and associated files`);
      fetchStudents();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Bulk delete failed'));
    }
  };

  const handleBulkMoveTrack = async () => {
    if (selectedKeys.length === 0) return;
    setMoving(true);
    try {
      let count = 0;
      for (const k of selectedKeys) {
        await api.put(`/students/${k}`, { track: targetMoveTrack });
        count++;
      }
      toast.success(`Moved ${count} interns to ${targetMoveTrack}`);
      setMoveTrackOpen(false);
      fetchStudents();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Bulk move failed'));
    } finally {
      setMoving(false);
    }
  };

  const toggleSelectAll = (checked) => {
    setSelectedKeys(checked ? sortedItems.map((s) => s.key) : []);
  };

  const toggleSelect = (key) => {
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  // Sample 14-column spreadsheet template download
  const handleDownloadSample = async () => {
    try {
      await downloadProtectedFile(
        '/students/import/sample',
        { track: effectiveTrackName },
        `sample_students_${activeCategory.toLowerCase()}_14_fields.xlsx`
      );
      toast.success('Downloaded official 14-field Excel template (.xlsx)');
    } catch {
      // Client-side fallback CSV with all 14 columns
      const tech = activeCategory === 'MERN' ? 'MERN Stack' : 'Python Full Stack';
      const csvContent =
        'Sr. No.,Intern ID,Candidate Name,Gender,Email,Mobile,Technology,Registration Date,Internship Start Date,Internship End Date,Internship Status,Registration Source,Offer Letter Status,Certificate Status\n' +
        `1,PSK/INT/2026/#101,Aarav Sharma,Male,aarav.sharma@example.com,9876500101,${tech},2026-01-15,2026-02-01,2026-05-01,Active,College Drive,Issued,Pending\n` +
        `2,PSK/INT/2026/#102,Diya Patel,Female,diya.patel@example.com,9876500102,${tech},2026-01-16,2026-02-01,2026-05-01,Active,Direct Applied,Issued,Pending\n`;
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `sample_students_${activeCategory.toLowerCase()}_14_fields.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      toast.success('Downloaded 14-field sample CSV template');
    }
  };

  // Download error rows from preview with all 14 fields
  const handleDownloadErrorRows = () => {
    if (!previewData?.items) return;
    const errors = previewData.items.filter((r) => !r.valid);
    if (errors.length === 0) {
      toast.info('No error rows found');
      return;
    }
    let csv =
      'Sr. No.,Intern ID,Candidate Name,Gender,Email,Mobile,Technology,Registration Date,Internship Start Date,Internship End Date,Internship Status,Registration Source,Offer Letter Status,Certificate Status,Validation Errors\n';
    errors.forEach((r) => {
      csv += `"${r.srNo || r.rowNum}","${r.internId || ''}","${r.name || r.candidateName || ''}","${r.gender || ''}","${r.email || ''}","${r.phone || r.mobile || ''}","${r.track || r.technology || ''}","${r.registrationDate || ''}","${r.startDate || ''}","${r.endDate || ''}","${r.internshipStatus || ''}","${r.registrationSource || ''}","${r.offerLetterStatus || ''}","${r.certificateStatus || ''}","${(r.errors || []).join('; ')}"\n`;
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'import_error_rows_14_fields.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Step 1: Upload file
  const handleFileUpload = async (file) => {
    if (!file) return;
    setImportUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const chosenTrack = track === 'all' ? importTrackChoice : trackName;
      fd.append('targetTrack', chosenTrack);
      const res = await api.post('/students/import/preview', fd);
      setPreviewData(res.data);
      setPreviewFilter('all');
      setPreviewSearch('');
      setImportStep(2);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to parse spreadsheet'));
    } finally {
      setImportUploading(false);
    }
  };

  const fetchPreviewPage = useCallback(
    async (previewId, nextPage, nextFilter, nextSearch) => {
      try {
        const res = await api.get(`/students/import/preview/${previewId}`, {
          params: { page: nextPage, limit: 50, filter: nextFilter, search: nextSearch },
        });
        setPreviewData(res.data);
      } catch (err) {
        toast.error(getErrorMessage(err, 'Failed to load preview page'));
      }
    },
    [toast]
  );

  // Step 2: Confirm import
  const handleConfirmImport = async () => {
    if (!previewData?.previewId) return;
    setImportConfirming(true);
    try {
      const chosenTrack = track === 'all' ? importTrackChoice : trackName;
      const res = await api.post('/students/import/confirm', {
        previewId: previewData.previewId,
        defaultTrack: chosenTrack,
      });
      setImportSuccessCount(res.data.importedCount);
      setImportStep(3);
      toast.success(`Successfully imported ${res.data.importedCount} interns`);
      fetchStudents();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Import confirmation failed'));
    } finally {
      setImportConfirming(false);
    }
  };

  // Export current filtered table view
  const handleExportTable = async (format) => {
    try {
      await downloadProtectedFile(
        '/reports/export/students',
        { track: effectiveTrackName, search: debouncedSearch, format },
        `students-${trackCode.toLowerCase()}.${format}`
      );
      toast.success(`Exported students roster (${format.toUpperCase()})`);
    } catch {
      // Fallback: client-side CSV export with all 14 fields
      let csv =
        'Sr. No.,Intern ID,Candidate Name,Gender,Email,Mobile,Technology,Registration Date,Internship Start Date,Internship End Date,Internship Status,Registration Source,Offer Letter Status,Certificate Status\n';
      sortedItems.forEach((st, idx) => {
        csv += `"${st.srNo || idx + 1}","${st.internId}","${st.name}","${st.gender || ''}","${st.email}","${st.phone}","${st.track}","${st.registrationDate || formatDate(st.joinedAt || st.createdAt)}","${st.startDate || ''}","${st.endDate || ''}","${st.internshipStatus || 'Active'}","${st.registrationSource || ''}","${st.offerLetterStatus || ''}","${st.certificateStatus || ''}"\n`;
      });
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `students_${trackCode.toLowerCase()}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      toast.success('Roster downloaded');
    }
  };

  const pageTitle = activeCategory === 'Python' ? 'Python Interns' : activeCategory === 'MERN' ? 'MERN Interns' : 'Student Directory';
  const pageSubtitle = activeCategory === 'Python' 
    ? 'Manage Python Full Stack interns, credentials, and track assignments.'
    : activeCategory === 'MERN'
    ? 'Manage MERN Stack interns, credentials, and track assignments.'
    : 'Unified roster management, credentials, and category assignments.';

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              {pageTitle}
            </h1>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                activeCategory === 'Python'
                  ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300'
                  : activeCategory === 'MERN'
                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                  : 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300'
              }`}
            >
              {trackName}
            </span>
          </div>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            {pageSubtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleExportTable('csv')}
            className="btn-secondary !py-1.5 text-xs"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => {
              setImportStep(1);
              setPreviewData(null);
              setImportOpen(true);
            }}
            className="btn-secondary !py-1.5 text-xs"
          >
            <Upload className="h-3.5 w-3.5" />
            Import Excel
          </button>
          <button type="button" onClick={openAdd} className="btn-primary !py-1.5 text-xs">
            <Plus className="h-3.5 w-3.5" />
            Add Intern
          </button>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Quick Search */}
          <div className="relative flex-1 min-w-[240px] max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, Intern ID, phone, or email..."
              className="input-field !py-1.5 pl-8 text-xs w-full"
            />
          </div>

          {/* Sort Dropdown */}
          <div className="flex items-center gap-2">
            <label className="text-xs font-medium text-slate-500">Sort by:</label>
            <select
              value={`${sortField}_${sortOrder}`}
              onChange={(e) => {
                const [f, o] = e.target.value.split('_');
                setSortField(f);
                setSortOrder(o);
              }}
              className="input-field !py-1 !text-xs !w-auto"
            >
              <option value="joinedAt_desc">Newest First (Joined Date)</option>
              <option value="joinedAt_asc">Oldest First (Joined Date)</option>
              <option value="internId_asc">Intern ID (A-Z)</option>
              <option value="internId_desc">Intern ID (Z-A)</option>
              <option value="name_asc">Name (A-Z)</option>
              <option value="name_desc">Name (Z-A)</option>
            </select>
          </div>
        </div>

        {/* Date & Auth Filter Chips */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-500">Joined Date:</span>
            {[
              { id: 'all', label: 'All Dates' },
              { id: 'today', label: 'Today' },
              { id: 'yesterday', label: 'Yesterday' },
              { id: 'custom', label: 'Custom Range' },
            ].map((df) => (
              <button
                key={df.id}
                type="button"
                onClick={() => setDateFilter(df.id)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  dateFilter === df.id
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 hover:bg-slate-200'
                }`}
              >
                {df.label}
              </button>
            ))}

            {dateFilter === 'custom' && (
              <div className="flex items-center gap-1.5 ml-1">
                <input
                  type="date"
                  value={customStartDate}
                  onChange={(e) => setCustomStartDate(e.target.value)}
                  className="input-field !py-0.5 !px-2 text-xs"
                />
                <span className="text-xs text-slate-400">to</span>
                <input
                  type="date"
                  value={customEndDate}
                  onChange={(e) => setCustomEndDate(e.target.value)}
                  className="input-field !py-0.5 !px-2 text-xs"
                />
              </div>
            )}
          </div>

          {/* Auth Status Filter Chips */}
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-semibold text-slate-500">Status:</span>
            {[
              { id: 'all', label: 'All' },
              { id: 'active', label: 'Active (Password Set)' },
              { id: 'pending_login', label: 'First Login Pending' },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilterAuth(f.id)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  filterAuth === f.id
                    ? 'bg-slate-900 text-white dark:bg-slate-700'
                    : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 hover:bg-slate-200'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {/* Selected Counter & Bulk Actions */}
        {selectedKeys.length > 0 && (
          <div className="flex items-center justify-between gap-2 p-2 bg-blue-50/70 dark:bg-blue-950/30 rounded-lg border border-blue-200 dark:border-blue-900">
            <span className="text-xs font-semibold text-blue-900 dark:text-blue-300">
              {selectedKeys.length} intern(s) selected
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setMoveTrackOpen(true)}
                className="btn-secondary !py-1 text-xs"
              >
                <MoveRight className="h-3.5 w-3.5" />
                Move Track
              </button>
              <button
                type="button"
                onClick={handleBulkDelete}
                className="btn-danger !py-1 text-xs"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete Selected
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Main Students Table */}
      <div className="panel overflow-hidden">
        {loading && items.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">Loading student roster...</div>
        ) : sortedItems.length === 0 ? (
          <div className="p-8">
            <EmptyState
              icon={Users}
              title={`No students found in ${trackName}`}
              description="Add an intern manually or import your roster spreadsheet using the template."
              action={
                <button
                  type="button"
                  onClick={() => {
                    setImportStep(1);
                    setPreviewData(null);
                    setImportOpen(true);
                  }}
                  className="btn-primary text-xs"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Import Excel
                </button>
              }
            />
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-xs font-semibold text-slate-600 dark:text-slate-400">
                  <tr>
                    <th className="w-10 px-4 py-3">
                      <input
                        type="checkbox"
                        checked={sortedItems.length > 0 && selectedKeys.length === sortedItems.length}
                        onChange={(e) => toggleSelectAll(e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-600"
                      />
                    </th>
                    <th
                      className="px-4 py-3 cursor-pointer select-none hover:text-slate-900 dark:hover:text-white"
                      onClick={() => handleSort('internId')}
                    >
                      <div className="flex items-center gap-1">
                        <span>Intern ID</span>
                        <ArrowUpDown className="h-3 w-3 text-slate-400" />
                      </div>
                    </th>
                    <th
                      className="px-4 py-3 cursor-pointer select-none hover:text-slate-900 dark:hover:text-white"
                      onClick={() => handleSort('name')}
                    >
                      <div className="flex items-center gap-1">
                        <span>Student Name</span>
                        <ArrowUpDown className="h-3 w-3 text-slate-400" />
                      </div>
                    </th>
                    <th className="px-3 py-3">Gender</th>
                    <th className="px-4 py-3">Phone</th>
                    <th className="px-4 py-3">Email</th>
                    <th className="px-4 py-3">Technology</th>
                    <th
                      className="px-4 py-3 cursor-pointer select-none hover:text-slate-900 dark:hover:text-white"
                      onClick={() => handleSort('joinedAt')}
                    >
                      <div className="flex items-center gap-1">
                        <span>Joined Date</span>
                        <ArrowUpDown className="h-3 w-3 text-slate-400" />
                      </div>
                    </th>
                    <th className="px-4 py-3">Auth Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
                  {sortedItems.map((st) => {
                    const isSelected = selectedKeys.includes(st.key);
                    return (
                      <tr
                        key={st.key}
                        className={`transition ${
                          isSelected
                            ? 'bg-blue-50/50 dark:bg-blue-900/20'
                            : 'hover:bg-slate-50/70 dark:hover:bg-slate-700/40'
                        }`}
                      >
                        <td className="px-4 py-2.5">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelect(st.key)}
                            className="rounded border-slate-300 dark:border-slate-600"
                          />
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setDetailStudent(st)}
                            className="text-blue-600 dark:text-blue-400 hover:underline text-left font-mono"
                            title="Click to view full intern details"
                          >
                            {st.internId}
                          </button>
                        </td>
                        <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-white whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setDetailStudent(st)}
                            className="hover:text-blue-600 dark:hover:text-blue-400 text-left font-medium"
                          >
                            {st.name}
                          </button>
                        </td>
                        <td className="px-3 py-2.5 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {st.gender ? (
                            <span className="rounded bg-slate-100 dark:bg-slate-700/60 px-1.5 py-0.5 text-[11px] font-medium text-slate-700 dark:text-slate-300">
                              {st.gender}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-600 dark:text-slate-400">
                          {st.phone}
                        </td>
                        <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-400">
                          {st.email}
                        </td>
                        <td className="px-4 py-2.5">
                          <StatusBadge value={st.track} />
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {formatDate(st.joinedAt || st.createdAt)}
                        </td>
                        <td className="px-4 py-2.5 text-xs">
                          {st.passwordChanged ? (
                            <span className="font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500"></span>
                              Active
                            </span>
                          ) : (
                            <span className="text-amber-600 dark:text-amber-400 flex items-center gap-1">
                              <span className="h-1.5 w-1.5 rounded-full bg-amber-500"></span>
                              Pending Login
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setDetailStudent(st)}
                            className="mr-1 rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-blue-600 dark:hover:bg-slate-700"
                            title="View Intern Details"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleResetPassword(st)}
                            className="mr-1 rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-amber-600 dark:hover:bg-slate-700"
                            title="Reset password back to phone number"
                          >
                            <KeyRound className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(st)}
                            className="mr-1 rounded p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 hover:text-slate-800"
                            title="Edit Student"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteOne(st)}
                            className="rounded p-1.5 text-slate-400 hover:bg-red-50 dark:hover:bg-red-900/40 hover:text-red-600"
                            title="Delete Student & Submissions"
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
            <PaginationBar pagination={pagination} onPageChange={(p) => setPage(p)} />
          </>
        )}
      </div>

      {/* Intern Details Modal */}
      {detailStudent && (
        <Modal
          open={Boolean(detailStudent)}
          onClose={() => setDetailStudent(null)}
          title={`Intern Profile: ${detailStudent.name}`}
          subtitle={`Intern ID: ${detailStudent.internId}`}
          maxWidth="max-w-2xl"
        >
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 p-3.5 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700 text-xs">
              <div>
                <span className="text-slate-400 block mb-0.5">Candidate Name</span>
                <span className="font-semibold text-slate-900 dark:text-white">{detailStudent.name}</span>
              </div>
              <div>
                <span className="text-slate-400 block mb-0.5">Intern ID</span>
                <span className="font-mono font-bold text-slate-900 dark:text-white">{detailStudent.internId}</span>
              </div>
              <div>
                <span className="text-slate-400 block mb-0.5">Gender</span>
                <span className="font-medium text-slate-800 dark:text-slate-200">{detailStudent.gender || '—'}</span>
              </div>
              <div>
                <span className="text-slate-400 block mb-0.5">Technology / Track</span>
                <StatusBadge value={detailStudent.track} />
              </div>
              <div>
                <span className="text-slate-400 block mb-0.5">Registered Email</span>
                <span className="font-mono text-slate-800 dark:text-slate-200">{detailStudent.email}</span>
              </div>
              <div>
                <span className="text-slate-400 block mb-0.5">Mobile Number</span>
                <span className="font-mono text-slate-800 dark:text-slate-200">{detailStudent.phone}</span>
              </div>
              <div>
                <span className="text-slate-400 block mb-0.5">Registration Date</span>
                <span className="font-mono text-slate-800 dark:text-slate-200">
                  {detailStudent.registrationDate ? formatDate(detailStudent.registrationDate) : formatDate(detailStudent.joinedAt || detailStudent.createdAt)}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block mb-0.5">Internship Duration</span>
                <span className="font-mono text-slate-800 dark:text-slate-200">
                  {detailStudent.startDate && detailStudent.endDate
                    ? `${formatDate(detailStudent.startDate)} to ${formatDate(detailStudent.endDate)}`
                    : detailStudent.startDate || detailStudent.endDate || '—'}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block mb-0.5">Internship Status</span>
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  {detailStudent.internshipStatus || 'Active'}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block mb-0.5">Registration Source</span>
                <span className="text-slate-800 dark:text-slate-200">{detailStudent.registrationSource || '—'}</span>
              </div>
              <div>
                <span className="text-slate-400 block mb-0.5">Offer Letter Status</span>
                <span className="font-medium text-slate-800 dark:text-slate-200">{detailStudent.offerLetterStatus || '—'}</span>
              </div>
              <div>
                <span className="text-slate-400 block mb-0.5">Certificate Status</span>
                <span className="font-medium text-slate-800 dark:text-slate-200">{detailStudent.certificateStatus || '—'}</span>
              </div>
              <div>
                <span className="text-slate-400 block mb-0.5">Authentication Status</span>
                {detailStudent.passwordChanged ? (
                  <span className="font-semibold text-emerald-600 flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500"></span>
                    Active (Password Set)
                  </span>
                ) : (
                  <span className="font-semibold text-amber-600 flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-500"></span>
                    Pending First Login
                  </span>
                )}
              </div>
              <div>
                <span className="text-slate-400 block mb-0.5">Internal System Key / Sr No</span>
                <span className="font-mono text-slate-500">
                  #{detailStudent.key} {detailStudent.srNo ? `(Sr: ${detailStudent.srNo})` : ''}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => {
                  const target = detailStudent;
                  setDetailStudent(null);
                  handleDeleteOne(target);
                }}
                className="btn-danger !py-1 text-xs"
              >
                <Trash2 className="h-3 w-3" />
                Delete Intern
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    handleResetPassword(detailStudent);
                  }}
                  className="btn-secondary !py-1 text-xs"
                >
                  <KeyRound className="h-3 w-3" />
                  Reset Password
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = detailStudent;
                    setDetailStudent(null);
                    openEdit(target);
                  }}
                  className="btn-primary !py-1 text-xs"
                >
                  <Pencil className="h-3 w-3" />
                  Edit Profile
                </button>
              </div>
            </div>
          </div>
        </Modal>
      )}

      {/* Add / Edit Student Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingKey ? 'Edit Student Details' : 'Add New Student'}
        subtitle="Initial password defaults to the student's phone number."
      >
        <form id="student-form" onSubmit={handleSaveStudent} className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Full Name</label>
            <input
              required
              value={formState.name}
              onChange={(e) => setFormState((s) => ({ ...s, name: e.target.value }))}
              placeholder="e.g. Aarav Sharma"
              className="input-field"
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Intern ID</label>
              <input
                required
                value={formState.internId}
                onChange={(e) => setFormState((s) => ({ ...s, internId: e.target.value }))}
                placeholder="PSK/INT/2026/#101"
                className="input-field font-mono"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Category / Track</label>
              <select
                value={formState.track}
                onChange={(e) => setFormState((s) => ({ ...s, track: e.target.value }))}
                className="input-field"
              >
                <option value="Python Full Stack">Python Full Stack</option>
                <option value="MERN Stack">MERN Stack</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Phone (10 Digits)</label>
              <input
                required
                value={formState.phone}
                onChange={(e) => setFormState((s) => ({ ...s, phone: e.target.value }))}
                placeholder="9876500001"
                className="input-field font-mono"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Email (Unique)</label>
              <input
                type="email"
                required
                value={formState.email}
                onChange={(e) => setFormState((s) => ({ ...s, email: e.target.value }))}
                placeholder="aarav@example.com"
                className="input-field"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Joined Date</label>
            <input
              type="date"
              required
              value={formState.joinedAt}
              onChange={(e) => setFormState((s) => ({ ...s, joinedAt: e.target.value }))}
              className="input-field"
            />
          </div>
          {editingKey && (
            <label className="flex items-center gap-2 rounded-lg bg-slate-50 dark:bg-slate-700/50 px-3 py-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={formState.resetPassword}
                onChange={(e) => setFormState((s) => ({ ...s, resetPassword: e.target.checked }))}
                className="rounded border-slate-300"
              />
              Reset login password back to phone number
            </label>
          )}
        </form>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={() => setFormOpen(false)} className="btn-secondary">
            Cancel
          </button>
          <button type="submit" form="student-form" disabled={saving} className="btn-primary">
            {saving ? 'Saving...' : editingKey ? 'Save Changes' : 'Add Intern'}
          </button>
        </div>
      </Modal>

      {/* Bulk Move Track Modal */}
      <Modal
        open={moveTrackOpen}
        onClose={() => setMoveTrackOpen(false)}
        title="Move Selected Interns to Track"
      >
        <div className="space-y-4">
          <p className="text-xs text-slate-600 dark:text-slate-300">
            Transfer {selectedKeys.length} selected intern(s) to another cohort:
          </p>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Target Track</label>
            <select
              value={targetMoveTrack}
              onChange={(e) => setTargetMoveTrack(e.target.value)}
              className="input-field"
            >
              <option value="Python Full Stack">Python Full Stack</option>
              <option value="MERN Stack">MERN Stack</option>
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setMoveTrackOpen(false)} className="btn-secondary">
              Cancel
            </button>
            <button
              type="button"
              disabled={moving}
              onClick={handleBulkMoveTrack}
              className="btn-primary"
            >
              {moving ? 'Transferring...' : 'Transfer Track'}
            </button>
          </div>
        </div>
      </Modal>

      {/* 3-STEP EXCEL/CSV IMPORT WIZARD MODAL */}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import Students from Spreadsheet"
        subtitle="Step 1: Upload • Step 2: Validate & Preview (14 Columns) • Step 3: Complete"
        maxWidth="max-w-6xl"
      >
        {/* Step Indicator */}
        <div className="flex items-center gap-2 mb-4 text-xs font-bold border-b border-slate-100 dark:border-slate-700/60 pb-3">
          <span className={`px-2.5 py-1 rounded-full ${importStep === 1 ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-600'}`}>
            1. Upload &amp; Template
          </span>
          <span className="text-slate-300">&rarr;</span>
          <span className={`px-2.5 py-1 rounded-full ${importStep === 2 ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-600'}`}>
            2. Row Validation Preview (14 Fields)
          </span>
          <span className="text-slate-300">&rarr;</span>
          <span className={`px-2.5 py-1 rounded-full ${importStep === 3 ? 'bg-emerald-600 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-600'}`}>
            3. Confirmation
          </span>
        </div>

        {/* STEP 1: Upload + Template */}
        {importStep === 1 && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 dark:bg-slate-800 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700">
              <div>
                <p className="text-xs font-bold text-slate-900 dark:text-white">Sample Excel/CSV Template (14 Columns)</p>
                <p className="text-[11px] text-slate-500 mt-0.5 font-mono">
                  Sr. No., Intern ID, Candidate Name, Gender, Email, Mobile, Technology, Registration Date, Internship Start Date, Internship End Date, Internship Status, Registration Source, Offer Letter Status, Certificate Status
                </p>
              </div>
              <button
                type="button"
                onClick={handleDownloadSample}
                className="btn-secondary !py-1.5 text-xs whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Download Sample Template (.xlsx)
              </button>
            </div>

            {/* If switcher is 'all', choose which track to import into */}
            {track === 'all' && (
              <div className="panel p-3.5 bg-blue-50/50 dark:bg-blue-950/20 border-blue-200 dark:border-blue-800">
                <label className="block text-xs font-bold text-blue-900 dark:text-blue-200 mb-1">
                  Default Target Track (when track column is omitted in file):
                </label>
                <select
                  value={importTrackChoice}
                  onChange={(e) => setImportTrackChoice(e.target.value)}
                  className="input-field text-xs !bg-white dark:!bg-slate-800"
                >
                  <option value="Python Full Stack">Python Full Stack</option>
                  <option value="MERN Stack">MERN Stack</option>
                </select>
              </div>
            )}

            <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800/50 px-6 py-12 text-center transition hover:border-blue-400 hover:bg-blue-50/30">
              <FileSpreadsheet className="h-10 w-10 text-blue-600" />
              <p className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">
                {importUploading ? 'Parsing & validating 14-column spreadsheet...' : 'Drag & drop .xlsx, .xls, or .csv here'}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                1000+ interns supported with automatic duplicate detection across Python and MERN tracks.
              </p>
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                disabled={importUploading}
                onChange={(e) => handleFileUpload(e.target.files?.[0])}
                className="hidden"
              />
            </label>
          </div>
        )}

        {/* STEP 2: Row-level Validation Preview */}
        {importStep === 2 && previewData && (
          <div className="space-y-4">
            {/* Summary Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-4 py-3">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <span className="font-semibold text-slate-900 dark:text-white">{previewData.filename}</span>
                <span className="rounded-md bg-white dark:bg-slate-700 px-2 py-1 font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-600">
                  Total: {previewData.summary.totalRows}
                </span>
                <span className="rounded-md bg-emerald-50 dark:bg-emerald-900/30 px-2 py-1 font-bold text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                  {previewData.summary.validCount} Valid
                </span>
                {previewData.summary.invalidCount > 0 && (
                  <span className="rounded-md bg-red-50 dark:bg-red-900/30 px-2 py-1 font-bold text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800">
                    {previewData.summary.invalidCount} Errors
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {previewData.summary.invalidCount > 0 && (
                  <button
                    type="button"
                    onClick={handleDownloadErrorRows}
                    className="btn-secondary !py-1 text-xs"
                  >
                    <Download className="h-3 w-3" />
                    Download Error Rows (.csv)
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setImportStep(1)}
                  className="text-xs text-blue-600 hover:underline"
                >
                  Upload different file
                </button>
              </div>
            </div>

            {/* Filter Chips + Search */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {['all', 'valid', 'invalid'].map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => {
                      setPreviewFilter(f);
                      fetchPreviewPage(previewData.previewId, 1, f, previewSearch);
                    }}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize ${
                      previewFilter === f
                        ? 'bg-slate-900 dark:bg-slate-700 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                    }`}
                  >
                    {f === 'invalid' ? `Errors (${previewData.summary.invalidCount})` : f}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={previewSearch}
                onChange={(e) => {
                  const val = e.target.value;
                  setPreviewSearch(val);
                  fetchPreviewPage(previewData.previewId, 1, previewFilter, val);
                }}
                placeholder="Filter preview rows..."
                className="input-field !w-56 !py-1 text-xs"
              />
            </div>

            {/* Preview Table with All 14 Mapped Fields */}
            <div className="max-h-80 overflow-auto rounded-lg border border-slate-200 dark:border-slate-700">
              <table className="w-full text-left text-xs whitespace-nowrap">
                <thead className="sticky top-0 border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-semibold text-slate-600 dark:text-slate-300">
                  <tr>
                    <th className="px-3 py-2 text-center">Sr. No.</th>
                    <th className="px-3 py-2 text-center">Status</th>
                    <th className="px-3 py-2">Intern ID</th>
                    <th className="px-3 py-2">Candidate Name</th>
                    <th className="px-3 py-2">Gender</th>
                    <th className="px-3 py-2">Email</th>
                    <th className="px-3 py-2">Mobile</th>
                    <th className="px-3 py-2">Technology</th>
                    <th className="px-3 py-2">Reg Date</th>
                    <th className="px-3 py-2">Start Date</th>
                    <th className="px-3 py-2">End Date</th>
                    <th className="px-3 py-2">Intern Status</th>
                    <th className="px-3 py-2">Source</th>
                    <th className="px-3 py-2">Offer Letter</th>
                    <th className="px-3 py-2">Certificate</th>
                    <th className="px-3 py-2 min-w-[200px]">Validation Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                  {previewData.items.map((r) => (
                    <tr key={r.rowNum} className={r.valid ? '' : 'bg-red-50/40 dark:bg-red-950/20'}>
                      <td className="px-3 py-2 font-mono text-center text-slate-500">{r.srNo || r.rowNum}</td>
                      <td className="px-3 py-2 text-center">
                        {r.valid ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-600 inline" />
                        ) : (
                          <XCircle className="h-4 w-4 text-red-600 inline" />
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono font-bold text-slate-800 dark:text-slate-200">{r.internId}</td>
                      <td className="px-3 py-2 font-medium text-slate-900 dark:text-white">{r.name || r.candidateName}</td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{r.gender || '—'}</td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{r.email}</td>
                      <td className="px-3 py-2 font-mono text-slate-600 dark:text-slate-300">{r.phone || r.mobile}</td>
                      <td className="px-3 py-2">
                        <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                          (r.track || '').toLowerCase().includes('mern')
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                            : 'bg-blue-100 text-blue-800 dark:bg-blue-950/40 dark:text-blue-300'
                        }`}>
                          {r.track || r.technology}
                        </span>
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-600 dark:text-slate-300">{r.registrationDate || '—'}</td>
                      <td className="px-3 py-2 font-mono text-slate-600 dark:text-slate-300">{r.startDate || '—'}</td>
                      <td className="px-3 py-2 font-mono text-slate-600 dark:text-slate-300">{r.endDate || '—'}</td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{r.internshipStatus || 'Active'}</td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{r.registrationSource || '—'}</td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{r.offerLetterStatus || '—'}</td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{r.certificateStatus || '—'}</td>
                      <td className="px-3 py-2 whitespace-normal text-xs text-red-700 dark:text-red-400">
                        {r.errors?.length > 0 ? r.errors.join('; ') : 'Ready to import'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <PaginationBar
              pagination={previewData.pagination}
              onPageChange={(nextP) =>
                fetchPreviewPage(previewData.previewId, nextP, previewFilter, previewSearch)
              }
            />

            <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 dark:border-slate-700 pt-3">
              <button type="button" onClick={() => setImportOpen(false)} className="btn-secondary">
                Cancel
              </button>
              <button
                type="button"
                disabled={importConfirming || previewData.summary.validCount === 0}
                onClick={handleConfirmImport}
                className="btn-primary"
              >
                {importConfirming
                  ? 'Importing...'
                  : `Confirm & Import ${previewData.summary.validCount} Valid Interns`}
              </button>
            </div>
          </div>
        )}

        {/* STEP 3: Complete */}
        {importStep === 3 && (
          <div className="py-8 text-center space-y-4">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-emerald-600">
              <CheckCircle2 className="h-8 w-8" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">Import Successful!</h3>
              <p className="text-xs text-slate-500 mt-1">
                {importSuccessCount} interns have been added to the database. They can immediately log in using their phone numbers.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setImportOpen(false);
                setImportStep(1);
              }}
              className="btn-primary text-xs"
            >
              Done &amp; Close Wizard
            </button>
          </div>
        )}
      </Modal>
    </div>
  );
}
