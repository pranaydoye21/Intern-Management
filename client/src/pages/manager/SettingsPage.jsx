import { useCallback, useEffect, useState } from 'react';
import {
  Save,
  DatabaseBackup,
  RotateCcw,
  Archive,
  Trash2,
  Sparkles,
  HardDrive,
  KeyRound,
  Lock,
  Radio,
  RefreshCw,
} from 'lucide-react';
import { api, getErrorMessage } from '../../api/client';
import { useToast } from '../../context/ToastContext';

export function SettingsPage() {
  const toast = useToast();
  const [attendance, setAttendance] = useState({
    sessionMinutes: 60,
    minMinutes: 30,
    lowAttendanceThreshold: 75,
    timezone: 'Asia/Calcutta',
  });
  const [storage, setStorage] = useState({
    maxPdfMB: 2,
    storageLimitMB: 500,
    storageWarningPct: 80,
    autoCleanupEnabled: true,
    cleanupTaskDays: 30,
    cleanupReviewedDays: 7,
  });
  const [storageMetrics, setStorageMetrics] = useState(null);
  const [integrationStatus, setIntegrationStatus] = useState(null);
  const [webinars, setWebinars] = useState([]);
  const [loadingWebinars, setLoadingWebinars] = useState(false);
  const [columnMapping, setColumnMapping] = useState(null);
  const [aliases, setAliases] = useState({ mappings: [], ignored: [] });
  const [backups, setBackups] = useState([]);
  const [archiveDate, setArchiveDate] = useState('');
  const [saving, setSaving] = useState(false);

  // Manager password change
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [savingPw, setSavingPw] = useState(false);

  const handleManagerPasswordChange = async (e) => {
    e.preventDefault();
    if (newPw.length < 6) {
      toast.error('New password must be at least 6 characters');
      return;
    }
    if (newPw !== confirmPw) {
      toast.error('New passwords do not match');
      return;
    }
    setSavingPw(true);
    try {
      await api.post('/auth/change-password', {
        currentPassword: currentPw,
        newPassword: newPw,
      });
      toast.success('Manager password changed successfully');
      setCurrentPw('');
      setNewPw('');
      setConfirmPw('');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to update manager password'));
    } finally {
      setSavingPw(false);
    }
  };

  const loadAll = useCallback(async () => {
    try {
      const [setRes, aliasRes, bkpRes] = await Promise.all([
        api.get('/settings'),
        api.get('/settings/aliases'),
        api.get('/settings/backups'),
      ]);
      if (setRes.data.settings?.attendance) setAttendance(setRes.data.settings.attendance);
      if (setRes.data.settings?.storage) setStorage(setRes.data.settings.storage);
      setStorageMetrics(setRes.data.storageMetrics || null);
      setIntegrationStatus(setRes.data.integrationStatus || null);
      setColumnMapping(setRes.data.settings?.webinarColumnMapping || null);
      setAliases(aliasRes.data);
      setBackups(bkpRes.data.backups || []);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load settings'));
    }
  }, [toast]);

  const handleLoadWebinars = async () => {
    setLoadingWebinars(true);
    try {
      const res = await api.get('/sessions/webinars/list');
      setWebinars(res.data.items || []);
      if (!res.data.configured) {
        toast.info('Webinar.gg API token is not configured in server .env');
      } else {
        toast.success(`Loaded ${(res.data.items || []).length} webinar(s) from webinar.gg`);
      }
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to query webinar.gg API'));
    } finally {
      setLoadingWebinars(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSaveAll = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.put('/settings', { attendance, storage });
      toast.success('Settings saved');
      loadAll();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to save settings'));
    } finally {
      setSaving(false);
    }
  };

  const handleClearMapping = async () => {
    try {
      await api.put('/settings', { webinarColumnMapping: null });
      setColumnMapping(null);
      toast.info('Cleared saved webinar.gg column mapping');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to clear mapping'));
    }
  };

  const handleDeleteAlias = async (type, key) => {
    try {
      await api.delete('/settings/aliases', { data: { type, key } });
      toast.success('Alias removed');
      loadAll();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to remove alias'));
    }
  };

  const handleCreateBackup = async () => {
    try {
      await api.post('/settings/backups');
      toast.success('JSON backup created (uploads excluded)');
      loadAll();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Backup failed'));
    }
  };

  const handleRestoreBackup = async (id) => {
    if (!window.confirm(`Restore JSON data from ${id}?`)) return;
    try {
      await api.post(`/settings/backups/${id}/restore`);
      toast.success('Backup restored');
      loadAll();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Restore failed'));
    }
  };

  const handleCleanupExpired = async () => {
    try {
      const res = await api.post('/settings/cleanup-expired');
      toast.success(`Auto-cleanup removed ${res.data.deletedFiles} expired file(s). Freed ${res.data.freedMB} MB`);
      loadAll();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Cleanup failed'));
    }
  };

  const handleOrphanCleanup = async () => {
    try {
      const res = await api.post('/settings/orphan-cleanup');
      toast.success(
        `Orphan cleanup removed ${res.data.deletedDirs} dir(s) and ${res.data.deletedFiles} file(s). Freed ${res.data.freedMB} MB`
      );
      loadAll();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Orphan cleanup failed'));
    }
  };

  const handleArchive = async (e) => {
    e.preventDefault();
    if (!archiveDate) return;
    if (!window.confirm(`Archive all sessions & tasks older than ${archiveDate}?`)) return;
    try {
      const res = await api.post('/settings/archive', { beforeDate: archiveDate });
      toast.success(
        `Archived ${res.data.archivedSessions} session(s) and ${res.data.archivedTasks} task(s)`
      );
      setArchiveDate('');
      loadAll();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Archive failed'));
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Settings, Storage Cleanup & Backups
        </h1>
        <p className="mt-0.5 text-sm text-slate-500">
          Configure attendance thresholds, upload storage cleanup policies, aliases, and JSON-only backups.
        </p>
      </div>

      {/* Attendance & Storage Rules Form */}
      <form onSubmit={handleSaveAll} className="space-y-6">
        <div className="panel space-y-4 p-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">Attendance & Timezone Rules</h2>
            <button type="submit" disabled={saving} className="btn-primary text-xs">
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Default Session (min)</label>
              <input
                type="number"
                min={5}
                value={attendance.sessionMinutes}
                onChange={(e) => setAttendance((a) => ({ ...a, sessionMinutes: Number(e.target.value) }))}
                className="input-field"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Min Present (min)</label>
              <input
                type="number"
                min={1}
                value={attendance.minMinutes}
                onChange={(e) => setAttendance((a) => ({ ...a, minMinutes: Number(e.target.value) }))}
                className="input-field"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Low Attendance Warning (%)</label>
              <input
                type="number"
                min={1}
                max={100}
                value={attendance.lowAttendanceThreshold}
                onChange={(e) =>
                  setAttendance((a) => ({ ...a, lowAttendanceThreshold: Number(e.target.value) }))
                }
                className="input-field"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Timezone</label>
              <select
                value={attendance.timezone}
                onChange={(e) => setAttendance((a) => ({ ...a, timezone: e.target.value }))}
                className="input-field"
              >
                <option value="Asia/Calcutta">Asia/Calcutta (IST)</option>
                <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
                <option value="UTC">UTC</option>
                <option value="America/New_York">America/New_York</option>
                <option value="Europe/London">Europe/London</option>
              </select>
            </div>
          </div>
        </div>

        {/* Storage & Auto Cleanup */}
        <div className="panel space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <HardDrive className="h-4 w-4 text-slate-600" />
              <h2 className="text-sm font-semibold text-slate-900">
                Upload Storage Limits & Automatic File Cleanup
              </h2>
            </div>
            {storageMetrics && (
              <span className="font-mono text-xs text-slate-600">
                Using {storageMetrics.totalMB} / {storageMetrics.limitMB} MB (Uploads: {storageMetrics.uploadsMB} MB across {storageMetrics.uploadFilesCount} files)
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Max PDF Size (MB)</label>
              <input
                type="number"
                step="0.5"
                min={0.5}
                max={10}
                value={storage.maxPdfMB}
                onChange={(e) => setStorage((s) => ({ ...s, maxPdfMB: Number(e.target.value) }))}
                className="input-field"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Disk Quota (MB)</label>
              <input
                type="number"
                min={10}
                value={storage.storageLimitMB}
                onChange={(e) => setStorage((s) => ({ ...s, storageLimitMB: Number(e.target.value) }))}
                className="input-field"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Warning Threshold (%)</label>
              <input
                type="number"
                min={10}
                max={99}
                value={storage.storageWarningPct}
                onChange={(e) => setStorage((s) => ({ ...s, storageWarningPct: Number(e.target.value) }))}
                className="input-field"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Delete Files After Task (Days)</label>
              <input
                type="number"
                min={0}
                value={storage.cleanupTaskDays}
                onChange={(e) => setStorage((s) => ({ ...s, cleanupTaskDays: Number(e.target.value) }))}
                className="input-field"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Delete After Reviewed (Days)</label>
              <input
                type="number"
                min={0}
                value={storage.cleanupReviewedDays}
                onChange={(e) => setStorage((s) => ({ ...s, cleanupReviewedDays: Number(e.target.value) }))}
                className="input-field"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={storage.autoCleanupEnabled}
                onChange={(e) => setStorage((s) => ({ ...s, autoCleanupEnabled: e.target.checked }))}
                className="rounded border-slate-300"
              />
              Enable daily automatic cleanup of old upload files (keeps JSON marks &amp; feedback)
            </label>

            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={handleCleanupExpired} className="btn-secondary text-xs">
                Run Expired File Cleanup
              </button>
              <button type="button" onClick={handleOrphanCleanup} className="btn-secondary text-xs">
                <Sparkles className="h-3.5 w-3.5" />
                Run Orphan Cleanup
              </button>
            </div>
          </div>
        </div>
      </form>

      {/* Webinar.gg Auto-Sync Integration Status */}
      <div className="panel space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-700/60 pb-3">
          <div className="flex items-center gap-2">
            <Radio className="h-4 w-4 text-blue-600" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Webinar.gg API Auto-Sync &amp; Security Status
              </h2>
              <p className="text-xs text-slate-500">
                API secrets live only in server <code>.env</code> and are never exposed to browsers.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleLoadWebinars}
            disabled={loadingWebinars}
            className="btn-secondary text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingWebinars ? 'animate-spin' : ''}`} />
            {loadingWebinars ? 'Fetching...' : 'Fetch Webinars'}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 p-3">
            <span className="text-[11px] font-semibold uppercase text-slate-400">API Token</span>
            <p className="mt-1 font-semibold">
              {integrationStatus?.webinarGgConfigured ? (
                <span className="text-emerald-600">Configured in server .env</span>
              ) : (
                <span className="text-amber-600">Missing (CSV fallback active)</span>
              )}
            </p>
            <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
              {integrationStatus?.webinarGgBaseUrl || 'https://webinar-api.webinar.gg/api/v1'}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 p-3">
            <span className="text-[11px] font-semibold uppercase text-slate-400">Webhook Endpoint</span>
            <p className="mt-1 font-semibold">
              {integrationStatus?.webhookConfigured ? (
                <span className="text-emerald-600">HMAC Verified Active</span>
              ) : (
                <span className="text-slate-600">Secret not set</span>
              )}
            </p>
            <p className="mt-0.5 font-mono text-[11px] text-slate-500">POST /api/webhooks/webinargg</p>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 p-3">
            <span className="text-[11px] font-semibold uppercase text-slate-400">Backup Encryption</span>
            <p className="mt-1 font-semibold">
              {integrationStatus?.backupEncryptionEnabled ? (
                <span className="text-emerald-600">AES-256-GCM Enabled</span>
              ) : (
                <span className="text-slate-600">Plain JSON (set BACKUP_ENCRYPTION_KEY)</span>
              )}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">Cron sync runs every 10 minutes</p>
          </div>
        </div>

        {webinars.length > 0 && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 p-3">
            <p className="mb-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
              Available Webinar.gg Sessions ({webinars.length})
            </p>
            <div className="max-h-40 divide-y divide-slate-100 dark:divide-slate-700/60 overflow-y-auto text-xs">
              {webinars.map((w) => (
                <div key={w.id} className="flex items-center justify-between py-1.5">
                  <span className="font-medium text-slate-800 dark:text-slate-200">{w.title}</span>
                  <span className="font-mono text-[11px] text-slate-500">
                    ID: {w.id} {w.date ? `• ${w.date}` : ''}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Saved Column Mapping */}
      <div className="panel p-5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Saved Webinar.gg Column Mapping</h2>
            <p className="text-xs text-slate-500">Automatically applied on matching webinar.gg exports.</p>
          </div>
          {columnMapping && (
            <button type="button" onClick={handleClearMapping} className="btn-secondary text-xs">
              Reset Saved Mapping
            </button>
          )}
        </div>
        {columnMapping ? (
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
            {Object.entries(columnMapping)
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k} className="rounded-lg bg-slate-50 px-3 py-2">
                  <span className="text-slate-400">{k}:</span>{' '}
                  <strong className="font-mono text-slate-800">{v}</strong>
                </div>
              ))}
          </div>
        ) : (
          <p className="mt-2 text-xs text-slate-400">No column mapping saved yet.</p>
        )}
      </div>

      {/* Aliases */}
      <div className="panel overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-slate-900">
            Learned Aliases ({aliases.mappings.length}) & Ignored Participants ({aliases.ignored.length})
          </h2>
        </div>
        {aliases.mappings.length === 0 && aliases.ignored.length === 0 ? (
          <div className="px-5 py-6 text-xs text-slate-400">
            No aliases saved yet.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 text-xs">
            {aliases.mappings.map((a) => (
              <div key={`${a.type}-${a.key}`} className="flex items-center justify-between px-5 py-2.5">
                <div>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px]">{a.type}</span>{' '}
                  <strong className="text-slate-800">{a.raw}</strong> &rarr;{' '}
                  <span className="font-medium text-blue-700">
                    {a.studentName || 'Unknown'} ({a.internId || a.studentKey})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteAlias(a.type, a.key)}
                  className="text-slate-400 hover:text-red-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
            {aliases.ignored.map((ig) => (
              <div key={`${ig.type}-${ig.key}`} className="flex items-center justify-between px-5 py-2.5">
                <div>
                  <span className="rounded bg-amber-50 px-1.5 py-0.5 font-mono text-[11px] text-amber-800">
                    ignored
                  </span>{' '}
                  <span className="text-slate-700">{ig.raw}</span>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteAlias(ig.type, ig.key)}
                  className="text-slate-400 hover:text-red-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Backups (JSON only) & Archive */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="panel p-5">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">JSON Backups (Last 7 Kept)</h2>
              <p className="text-xs text-slate-500">Backs up JSON data only (uploads folder is excluded).</p>
            </div>
            <button type="button" onClick={handleCreateBackup} className="btn-secondary text-xs">
              <DatabaseBackup className="h-3.5 w-3.5" />
              Backup Now
            </button>
          </div>
          <div className="space-y-2">
            {backups.length === 0 ? (
              <p className="text-xs text-slate-400">No backups created yet.</p>
            ) : (
              backups.map((b) => (
                <div
                  key={b.id}
                  className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs"
                >
                  <div>
                    <p className="font-mono font-medium text-slate-800">{b.id}</p>
                    <p className="text-[11px] text-slate-500">
                      {b.fileCount} JSON files • {(b.totalBytes / 1024).toFixed(1)} KB
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRestoreBackup(b.id)}
                    className="inline-flex items-center gap-1 font-semibold text-blue-600 hover:underline"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Restore
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        <form onSubmit={handleArchive} className="panel flex flex-col justify-between p-5">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Archive Old Data</h2>
            <p className="mt-1 text-xs text-slate-500">
              Move historical sessions and tasks older than a cutoff date into <code>/data/archive/</code>.
            </p>
            <div className="mt-4">
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Archive everything before date
              </label>
              <input
                type="date"
                required
                value={archiveDate}
                onChange={(e) => setArchiveDate(e.target.value)}
                className="input-field"
              />
            </div>
          </div>
          <div className="mt-4 flex justify-end">
            <button type="submit" className="btn-secondary text-xs">
              <Archive className="h-3.5 w-3.5" />
              Archive Older Records
            </button>
          </div>
        </form>
      </div>

      {/* Manager Password Section */}
      <div className="panel p-5 space-y-4">
        <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-700/60 pb-3">
          <KeyRound className="h-4 w-4 text-slate-700 dark:text-slate-300" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Manager Account Password</h2>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Update the master administrative password used to log in as manager.
        </p>

        <form onSubmit={handleManagerPasswordChange} className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 max-w-3xl">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Current Password
            </label>
            <input
              type="password"
              required
              value={currentPw}
              onChange={(e) => setCurrentPw(e.target.value)}
              className="input-field text-xs"
              placeholder="Current password"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              New Password
            </label>
            <input
              type="password"
              required
              minLength={6}
              value={newPw}
              onChange={(e) => setNewPw(e.target.value)}
              className="input-field text-xs"
              placeholder="Min 6 characters"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Confirm Password
            </label>
            <input
              type="password"
              required
              minLength={6}
              value={confirmPw}
              onChange={(e) => setConfirmPw(e.target.value)}
              className="input-field text-xs"
              placeholder="Re-type new password"
            />
          </div>

          <div className="sm:col-span-3 flex justify-end">
            <button
              type="submit"
              disabled={savingPw}
              className="btn-primary text-xs"
            >
              <Lock className="h-3.5 w-3.5" />
              {savingPw ? 'Updating...' : 'Update Manager Password'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
