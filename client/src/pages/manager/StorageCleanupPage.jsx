import React, { useCallback, useEffect, useState } from 'react';
import {
  HardDrive,
  Trash2,
  Sparkles,
  Download,
  RotateCcw,
  AlertTriangle,
  ShieldCheck,
  RefreshCw,
  FolderArchive
} from 'lucide-react';
import { api, getErrorMessage } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { StatCard } from '../../components/StatCard';

export function StorageCleanupPage() {
  const toast = useToast();
  const [metrics, setMetrics] = useState(null);
  const [backups, setBackups] = useState([]);
  const [_loading, setLoading] = useState(true);

  // Auto cleanup settings
  const [settings, setSettings] = useState({
    storageLimitMB: 1024,
    storageWarningPct: 80,
    autoCleanupDays: 30,
    backupRetentionDays: 7,
  });
  const [savingSettings, setSavingSettings] = useState(false);

  // Manual cleanup modal
  const [cleanupDays, setCleanupDays] = useState(30);
  const [cleaning, setCleaning] = useState(false);

  // Archive modal
  const [archiveBeforeDate, setArchiveBeforeDate] = useState('');
  const [archiving, setArchiving] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [storageRes, backupRes, settingsRes] = await Promise.all([
        api.get('/settings/storage'),
        api.get('/settings/backups'),
        api.get('/settings'),
      ]);
      setMetrics(storageRes.data);
      setBackups(backupRes.data.backups || []);
      if (settingsRes.data.settings) {
        setSettings({
          storageLimitMB: settingsRes.data.settings.storageLimitMB || 1024,
          storageWarningPct: settingsRes.data.settings.storageWarningPct || 80,
          autoCleanupDays: settingsRes.data.settings.autoCleanupDays || 30,
          backupRetentionDays: settingsRes.data.settings.backupRetentionDays || 7,
        });
      }
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load storage details'));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      await api.put('/settings', {
        storageLimitMB: Number(settings.storageLimitMB),
        storageWarningPct: Number(settings.storageWarningPct),
        autoCleanupDays: Number(settings.autoCleanupDays),
        backupRetentionDays: Number(settings.backupRetentionDays),
      });
      toast.success('Storage and retention rules updated');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to save settings'));
    } finally {
      setSavingSettings(false);
    }
  };

  const handleRunCleanup = async () => {
    if (!window.confirm(`Prune uploaded files older than ${cleanupDays} days? Marks and feedback are preserved.`)) return;
    setCleaning(true);
    try {
      const res = await api.post('/settings/cleanup', { olderThanDays: cleanupDays });
      toast.success(`Cleanup complete: deleted ${res.data.deletedFiles} files, freed ${res.data.freedMB} MB`);
      loadData();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Cleanup failed'));
    } finally {
      setCleaning(false);
    }
  };

  const handleOrphanCleanup = async () => {
    try {
      const res = await api.post('/settings/orphan-cleanup');
      toast.success(`Orphan cleanup freed ${res.data.freedMB} MB across ${res.data.deletedFiles} orphaned files`);
      loadData();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Orphan cleanup failed'));
    }
  };

  const handleTriggerBackup = async () => {
    try {
      const res = await api.post('/settings/backups');
      toast.success(`Backup created: ${res.data.backup.name}`);
      loadData();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Backup failed'));
    }
  };

  const handleRestoreBackup = async (name) => {
    if (!window.confirm(`Restore from backup "${name}"? Current data will be replaced.`)) return;
    try {
      await api.post(`/settings/backups/${encodeURIComponent(name)}/restore`);
      toast.success('Data restored successfully. Refreshing application...');
      window.location.reload();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Restore failed'));
    }
  };

  const handleArchive = async () => {
    if (!archiveBeforeDate) return;
    if (!window.confirm(`Archive sessions & tasks before ${archiveBeforeDate}? Archived records are archived to a separate JSON zip.`)) return;
    setArchiving(true);
    try {
      const res = await api.post('/settings/archive', { beforeDate: archiveBeforeDate });
      toast.success(`Archived ${res.data.sessionsArchived} session(s) and ${res.data.tasksArchived} task(s)`);
      loadData();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Archive failed'));
    } finally {
      setArchiving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Storage &amp; Data Cleanup
          </h1>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            Monitor disk footprint, prune expired submission files, execute orphan sweeps, and maintain daily JSON backups.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleTriggerBackup}
            className="btn-secondary text-xs"
          >
            <ShieldCheck className="h-4 w-4 text-blue-600" />
            Create Backup Now
          </button>
          <button
            type="button"
            onClick={handleOrphanCleanup}
            className="btn-secondary text-xs"
          >
            <Sparkles className="h-4 w-4 text-amber-500" />
            Orphan Sweep
          </button>
        </div>
      </div>

      {/* Storage Meters */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          title="Total Storage"
          value={metrics ? `${metrics.totalMB} MB` : '—'}
          subtitle={metrics ? `${metrics.usedPct}% of ${metrics.limitMB} MB limit` : ''}
          icon={HardDrive}
          tone={metrics?.warningTriggered ? 'red' : 'blue'}
        />
        <StatCard
          title="Uploaded Submissions"
          value={metrics ? `${metrics.uploadsMB} MB` : '—'}
          subtitle={metrics ? `${metrics.uploadsFileCount} files stored` : ''}
          icon={Download}
          tone="amber"
        />
        <StatCard
          title="JSON Database"
          value={metrics ? `${metrics.dataMB} MB` : '—'}
          subtitle="Compact atomic data store"
          icon={FolderArchive}
          tone="emerald"
        />
        <StatCard
          title="Automatic Backups"
          value={backups.length}
          subtitle={`Retention: last ${settings.backupRetentionDays} days`}
          icon={ShieldCheck}
          tone="slate"
        />
      </div>

      {/* Warning banner if high */}
      {metrics?.warningTriggered && (
        <div className="flex items-center gap-2.5 rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-900/30 p-4 text-xs font-semibold text-red-900 dark:text-red-200">
          <AlertTriangle className="h-5 w-5 shrink-0 text-red-600" />
          <span>
            Storage usage has surpassed {metrics.warningPct}% ({metrics.totalMB} MB of {metrics.limitMB} MB).
            Run an uploads cleanup or delete expired tasks below.
          </span>
        </div>
      )}

      {/* Cleanup Action Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {/* Prune Expired Task Submissions */}
        <div className="panel p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-700/60 pb-3">
            <Trash2 className="h-4 w-4 text-red-600" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Prune Uploaded Files
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Deletes physical submission PDFs &amp; images older than the selected threshold.
            <strong> Student marks, submission timestamps, and feedback are 100% preserved.</strong>
          </p>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 flex-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Older than:</label>
              <input
                type="number"
                min="1"
                max="365"
                value={cleanupDays}
                onChange={(e) => setCleanupDays(Number(e.target.value) || 1)}
                className="input-field !w-20 text-center text-xs"
              />
              <span className="text-xs text-slate-500">days</span>
            </div>
            <button
              type="button"
              disabled={cleaning}
              onClick={handleRunCleanup}
              className="btn-danger text-xs"
            >
              {cleaning ? 'Pruning...' : 'Prune Files Now'}
            </button>
          </div>
        </div>

        {/* Archive Old Data */}
        <div className="panel p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-700/60 pb-3">
            <FolderArchive className="h-4 w-4 text-blue-600" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Archive Past Sessions &amp; Tasks
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Moves finished sessions and tasks prior to a date into an archive file, keeping hot JSON tables fast and compact.
          </p>

          <div className="flex items-center gap-3">
            <input
              type="date"
              value={archiveBeforeDate}
              onChange={(e) => setArchiveBeforeDate(e.target.value)}
              className="input-field text-xs flex-1"
            />
            <button
              type="button"
              disabled={!archiveBeforeDate || archiving}
              onClick={handleArchive}
              className="btn-secondary text-xs"
            >
              {archiving ? 'Archiving...' : 'Archive Data'}
            </button>
          </div>
        </div>
      </div>

      {/* Auto-Cleanup & Storage Settings Form */}
      <div className="panel p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white border-b border-slate-100 dark:border-slate-700/60 pb-3">
          Storage Policy &amp; Automated Thresholds
        </h2>

        <form onSubmit={handleSaveSettings} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Storage Cap (MB)
            </label>
            <input
              type="number"
              min="200"
              max="10240"
              value={settings.storageLimitMB}
              onChange={(e) => setSettings({ ...settings, storageLimitMB: e.target.value })}
              className="input-field text-xs"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Warning Trigger (% of cap)
            </label>
            <input
              type="number"
              min="50"
              max="95"
              value={settings.storageWarningPct}
              onChange={(e) => setSettings({ ...settings, storageWarningPct: e.target.value })}
              className="input-field text-xs"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Auto-Prune Files (Days)
            </label>
            <input
              type="number"
              min="7"
              max="180"
              value={settings.autoCleanupDays}
              onChange={(e) => setSettings({ ...settings, autoCleanupDays: e.target.value })}
              className="input-field text-xs"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Daily Backup Retention (Days)
            </label>
            <input
              type="number"
              min="3"
              max="30"
              value={settings.backupRetentionDays}
              onChange={(e) => setSettings({ ...settings, backupRetentionDays: e.target.value })}
              className="input-field text-xs"
            />
          </div>

          <div className="sm:col-span-2 lg:col-span-4 flex justify-end">
            <button
              type="submit"
              disabled={savingSettings}
              className="btn-primary text-xs"
            >
              {savingSettings ? 'Saving...' : 'Save Storage Policies'}
            </button>
          </div>
        </form>
      </div>

      {/* Backups List */}
      <div className="panel overflow-hidden">
        <div className="border-b border-slate-200 dark:border-slate-700 px-5 py-4 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Daily JSON Backups
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Backups exclude heavy uploaded files and store point-in-time copies of all rosters, sessions, and submissions.
            </p>
          </div>
          <button
            type="button"
            onClick={loadData}
            className="btn-secondary !px-2.5 !py-1 text-xs"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>

        {backups.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No backups generated yet. Click &quot;Create Backup Now&quot; above to create one.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 font-semibold text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="px-4 py-2.5">Backup Name</th>
                  <th className="px-4 py-2.5">Created At</th>
                  <th className="px-4 py-2.5">Size</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                {backups.map((b) => (
                  <tr key={b.name} className="hover:bg-slate-50 dark:hover:bg-slate-700/40">
                    <td className="px-4 py-2.5 font-mono font-medium text-slate-800 dark:text-slate-200">
                      {b.name}
                    </td>
                    <td className="px-4 py-2.5 text-slate-500">
                      {new Date(b.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-500">
                      {(b.sizeBytes / 1024).toFixed(1)} KB
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => handleRestoreBackup(b.name)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Restore
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
