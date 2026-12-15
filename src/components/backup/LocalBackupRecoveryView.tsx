import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  CloudUpload,
  Download,
  FileCheck2,
  FolderArchive,
  HardDrive,
  History,
  Info,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useOfflineSync } from '../../context/OfflineSyncContext';
import { formatDate } from '../../lib/formatters';
import {
  deleteSafetyBackupRecord,
  getBrowserStorageEstimate,
  listBackupHistory,
  listCachedImagesForOrg,
  listPendingMediaForOrg,
  listSafetyBackups,
  loadAllSnapshotsForOrg,
  type BackupHistoryRecord,
  type SafetyBackupRecord,
  type StorageQuotaEstimate,
} from '../../lib/offlineDb';
import {
  createLocalBackupArchive,
  verifyBackupZipBlob,
  type BackupVerificationResult,
  type CreateBackupResult,
} from '../../lib/backupExport';
import {
  executeBackupRestore,
  inspectBackupZipFile,
  type BackupInspectionResult,
  type RestoreConflictStrategy,
  type RestoreExecutionReport,
  type RestoreMode,
} from '../../lib/backupRestore';
import {
  ALL_SYNC_COLLECTIONS,
  formatBytes,
  triggerBlobDownload,
  type BackupProgressState,
} from '../../lib/backupTypes';
import { Modal } from '../ui/Modal';
import { useToast } from '../ui/Toast';

interface LocalBackupRecoveryViewProps {
  compactHeader?: boolean;
}

export function LocalBackupRecoveryView({ compactHeader = false }: LocalBackupRecoveryViewProps) {
  const {
    userProfile,
    organization,
    settings,
    warehouses,
    can,
    isPlatformAdmin,
    refreshWorkspaceData,
  } = useAuth();
  const { isOnline, pendingCount, failedCount, syncNow, syncState } = useOfflineSync();
  const { notify } = useToast();

  const orgId =
    organization?.id ||
    (userProfile?.organizationId && userProfile.organizationId !== 'unassigned'
      ? userProfile.organizationId
      : '');
  const canManageBackup = Boolean(can('manage_settings') || isPlatformAdmin);

  // Dashboard summary metrics
  const [loadingStats, setLoadingStats] = useState(true);
  const [localRecordCount, setLocalRecordCount] = useState(0);
  const [localImageCount, setLocalImageCount] = useState(0);
  const [storageEstimate, setStorageEstimate] = useState<StorageQuotaEstimate | null>(null);
  const [history, setHistory] = useState<BackupHistoryRecord[]>([]);
  const [safetyBackups, setSafetyBackups] = useState<SafetyBackupRecord[]>([]);
  const [includeOnlineImages, setIncludeOnlineImages] = useState(true);

  // Last created backup blob cache in memory for instant re-download during session
  const [sessionArchives, setSessionArchives] = useState<Record<string, Blob>>({});

  // Progress & Cancellation
  const [activeProgress, setActiveProgress] = useState<BackupProgressState | null>(null);
  const [progressTitle, setProgressTitle] = useState('');
  const abortControllerRef = useRef<AbortController | null>(null);

  // Last export summary modal
  const [exportResult, setExportResult] = useState<CreateBackupResult | null>(null);

  // Verify backup modal state
  const [verifyModalOpen, setVerifyModalOpen] = useState(false);
  const [verifyFilename, setVerifyFilename] = useState('');
  const [verifyResult, setVerifyResult] = useState<BackupVerificationResult | null>(null);
  const verifyInputRef = useRef<HTMLInputElement>(null);

  // Restore wizard modal state
  const restoreInputRef = useRef<HTMLInputElement>(null);
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [inspection, setInspection] = useState<BackupInspectionResult | null>(null);
  const [restoreWizardOpen, setRestoreWizardOpen] = useState(false);
  const [restoreMode, setRestoreMode] = useState<RestoreMode>('full_restore');
  const [conflictStrategy, setConflictStrategy] = useState<RestoreConflictStrategy>('keep_newer');
  const [restoreSettingsFlag, setRestoreSettingsFlag] = useState(true);
  const [crossOrgConfirmed, setCrossOrgConfirmed] = useState(false);
  const [replaceConfirmed, setReplaceConfirmed] = useState(false);
  const [restoreReport, setRestoreReport] = useState<RestoreExecutionReport | null>(null);

  const loadDashboardData = useCallback(async () => {
    if (!orgId) {
      setLoadingStats(false);
      return;
    }
    setLoadingStats(true);
    try {
      const [snaps, cachedImgs, pendingImgs, est, hist, safety] = await Promise.all([
        loadAllSnapshotsForOrg(orgId),
        listCachedImagesForOrg(orgId),
        listPendingMediaForOrg(orgId),
        getBrowserStorageEstimate(),
        listBackupHistory(orgId),
        listSafetyBackups(orgId),
      ]);

      let totalRecs = 0;
      for (const col of ALL_SYNC_COLLECTIONS) {
        totalRecs += snaps[col]?.length || 0;
      }

      setLocalRecordCount(totalRecs);
      setLocalImageCount(cachedImgs.length + pendingImgs.length);
      setStorageEstimate(est);
      setHistory(hist);
      setSafetyBackups(safety);
    } finally {
      setLoadingStats(false);
    }
  }, [orgId]);

  useEffect(() => {
    void loadDashboardData();
  }, [loadDashboardData]);

  const cancelOngoingTask = () => {
    abortControllerRef.current?.abort();
  };

  const handleCreateBackup = async () => {
    if (!orgId) {
      notify('Select or sign in to an active workspace before creating a backup.', 'error');
      return;
    }
    if (!canManageBackup) {
      notify('Only workspace administrators can create backups.', 'error');
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setProgressTitle('Creating Local Backup Archive');
    setActiveProgress({
      phase: 'preparing',
      current: 0,
      total: 10,
      percent: 2,
      label: 'Starting offline archive build...',
    });

    try {
      const res = await createLocalBackupArchive({
        organizationId: orgId,
        organization,
        settings,
        warehouses,
        userProfile,
        includeOnlineImages: isOnline && includeOnlineImages,
        signal: controller.signal,
        onProgress: (prog) => setActiveProgress(prog),
      });

      setSessionArchives((prev) => ({ ...prev, [res.historyRecord.id]: res.blob }));
      triggerBlobDownload(res.blob, res.filename);
      setExportResult(res);
      await loadDashboardData();

      if (res.manifest.completenessStatus === 'COMPLETE') {
        notify(`Backup created and verified: ${res.filename}`, 'success');
      } else {
        notify(
          `Partial backup created (${res.manifest.missingImages.length} image(s) unavailable locally): ${res.filename}`,
          'info',
        );
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        notify('Backup creation cancelled.', 'info');
      } else {
        notify(err instanceof Error ? err.message : 'Failed to create local backup.', 'error');
      }
    } finally {
      abortControllerRef.current = null;
      setActiveProgress(null);
    }
  };

  const handleVerifyFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setProgressTitle('Verifying Backup Archive');
    setActiveProgress({
      phase: 'verifying',
      current: 1,
      total: 2,
      percent: 35,
      label: `Inspecting ${file.name} and verifying SHA-256 checksums...`,
    });

    try {
      const result = await verifyBackupZipBlob(file, controller.signal);
      setVerifyFilename(file.name);
      setVerifyResult(result);
      setVerifyModalOpen(true);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        notify('Verification cancelled.', 'info');
      } else {
        notify(err instanceof Error ? err.message : 'Unable to verify backup ZIP.', 'error');
      }
    } finally {
      abortControllerRef.current = null;
      setActiveProgress(null);
    }
  };

  const handleRestoreFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!orgId) {
      notify('An active business workspace is required before restoring a backup.', 'error');
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setProgressTitle('Inspecting Backup File');
    setActiveProgress({
      phase: 'validating',
      current: 1,
      total: 3,
      percent: 25,
      label: `Reading ${file.name} and comparing against local workspace...`,
    });

    try {
      const insp = await inspectBackupZipFile({
        zipBlob: file,
        targetOrganizationId: orgId,
        signal: controller.signal,
      });

      setRestoreFile(file);
      setInspection(insp);
      setRestoreReport(null);
      setCrossOrgConfirmed(false);
      setReplaceConfirmed(false);
      setRestoreSettingsFlag(insp.settingsIncluded);

      // Default mode recommendation: Full Restore if local DB is empty, else Import Missing Records
      if (insp.currentLocalTotalRecords === 0) {
        setRestoreMode('full_restore');
      } else {
        setRestoreMode('merge_missing');
      }
      setConflictStrategy('keep_newer');
      setRestoreWizardOpen(true);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        notify('Backup inspection cancelled.', 'info');
      } else {
        notify(err instanceof Error ? err.message : 'Unable to inspect backup archive.', 'error');
      }
    } finally {
      abortControllerRef.current = null;
      setActiveProgress(null);
    }
  };

  const handleExecuteRestore = async () => {
    if (!restoreFile || !inspection || !orgId) return;
    if (!inspection.valid) {
      notify('Cannot restore an archive that failed validation checks.', 'error');
      return;
    }
    if (inspection.businessMismatch && (!isPlatformAdmin || !crossOrgConfirmed)) {
      notify('Cross-business restore is blocked without Platform Administrator confirmation.', 'error');
      return;
    }
    if (restoreMode === 'replace_local' && !replaceConfirmed) {
      notify('Confirm replacement of existing local data before continuing.', 'error');
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setProgressTitle('Restoring Backup Data');
    setActiveProgress({
      phase: 'restoring',
      current: 0,
      total: 6,
      percent: 5,
      label: 'Preparing local restoration...',
    });

    try {
      const report = await executeBackupRestore({
        zipBlob: restoreFile,
        targetOrganizationId: orgId,
        userProfile,
        currentOrganization: organization,
        currentSettings: settings,
        currentWarehouses: warehouses,
        mode: restoreMode,
        conflictStrategy,
        allowCrossBusinessOverride: crossOrgConfirmed,
        isPlatformAdmin,
        restoreSettings: restoreSettingsFlag,
        signal: controller.signal,
        onProgress: (prog) => setActiveProgress(prog),
      });

      setRestoreReport(report);
      await loadDashboardData();
      if (!isOnline) {
        await refreshWorkspaceData();
      }
      notify(
        `Restored ${report.restoredRecordsCount} records and ${report.restoredImagesLocalCount} local images.`,
        'success',
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        notify('Restore cancelled. No partial cloud mutations were committed.', 'info');
      } else {
        notify(err instanceof Error ? err.message : 'Restore failed.', 'error');
      }
    } finally {
      abortControllerRef.current = null;
      setActiveProgress(null);
    }
  };

  const handleDeleteSafetyBackup = async (id: string) => {
    await deleteSafetyBackupRecord(id);
    await loadDashboardData();
    notify('Removed temporary safety backup from browser storage.', 'info');
  };

  const lastBackup = history[0] || null;

  if (!canManageBackup) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
        <div className="flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Administrator Access Required
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              Local offline backup creation and workspace restoration are restricted to authorized
              workspace owners and platform administrators.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (!orgId) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
        <div className="flex items-start gap-3">
          <Info className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              No Active Workspace Bound to This Profile
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              Sign in with a business owner account or join an organization to create and restore
              local offline backups for that workspace.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {!compactHeader && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
              Local Backup & Recovery
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Export portable ZIP archives directly from IndexedDB and restore offline without cloud storage costs.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadDashboardData()}
            disabled={loadingStats}
            className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md self-start sm:self-auto"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingStats ? 'animate-spin' : ''}`} />
            Refresh Overview
          </button>
        </div>
      )}

      {/* Offline / Sync Status Banner */}
      {!isOnline && (
        <div className="flex items-start gap-3 p-3.5 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded-lg text-xs text-amber-900 dark:text-amber-200">
          <WifiOff className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-400" />
          <div>
            <p className="font-semibold">Offline Backup & Recovery Mode Active</p>
            <p className="mt-0.5 text-amber-800 dark:text-amber-300">
              You can create backups, verify archives, and restore full data locally while offline.
              Any images not yet cached locally will be marked as missing in the manifest, and
              restored records will wait in the sync queue until internet returns.
            </p>
          </div>
        </div>
      )}

      {/* Overview KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Local IndexedDB Records</span>
            <HardDrive className="w-4 h-4 text-slate-400" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {loadingStats ? '—' : localRecordCount.toLocaleString()}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {pendingCount} pending sync {failedCount > 0 ? `• ${failedCount} failed` : ''}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Last Backup Created</span>
            <Archive className="w-4 h-4 text-slate-400" />
          </div>
          <p className="mt-2 text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums truncate">
            {lastBackup ? formatDate(new Date(lastBackup.createdAt)) : 'No local backup yet'}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {lastBackup
              ? `${lastBackup.status} • ${formatBytes(lastBackup.zipSizeBytes)}`
              : 'Create your first ZIP backup below'}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Local Cached Media</span>
            <FolderArchive className="w-4 h-4 text-slate-400" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {loadingStats ? '—' : localImageCount.toLocaleString()}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Cached + pending upload images
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Browser Storage Quota</span>
            <ShieldCheck className="w-4 h-4 text-slate-400" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {storageEstimate?.supported ? `${storageEstimate.usagePercent}%` : 'Available'}
          </p>
          {storageEstimate?.supported ? (
            <div className="mt-2 space-y-1">
              <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-sm overflow-hidden">
                <div
                  className="h-full bg-blue-600 transition-all"
                  style={{ width: `${Math.min(100, storageEstimate.usagePercent)}%` }}
                />
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {formatBytes(storageEstimate.usageBytes)} used of{' '}
                {formatBytes(storageEstimate.quotaBytes)}
              </p>
            </div>
          ) : (
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Browser quota telemetry unavailable
            </p>
          )}
        </div>
      </div>

      {/* Primary Action Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Create Backup */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-md bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border border-blue-100 dark:border-blue-900">
                <Download className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Create Local Backup
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Zero cloud fees • Direct ZIP download
                </p>
              </div>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Packages all IndexedDB products, sales, purchases, inventory movements, settings,
              pending sync queue items, and accessible images with SHA-256 checksums.
            </p>
            <label className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300 pt-1">
              <input
                type="checkbox"
                checked={includeOnlineImages}
                disabled={!isOnline}
                onChange={(e) => setIncludeOnlineImages(e.target.checked)}
                className="mt-0.5 rounded border-slate-300"
              />
              <span>
                Fetch uncached remote product/brand images while online
                {!isOnline && ' (disabled offline)'}
              </span>
            </label>
          </div>

          <button
            type="button"
            onClick={() => void handleCreateBackup()}
            disabled={Boolean(activeProgress)}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors"
          >
            <Download className="w-4 h-4" />
            Create Local Backup (.zip)
          </button>
        </div>

        {/* Restore Backup */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-md bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-100 dark:border-emerald-900">
                <RotateCcw className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Restore Local Backup
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Preview diff • 3 safe recovery modes
                </p>
              </div>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Validate a MENTORY backup ZIP, inspect collection counts before changing anything, and
              restore cleanly offline or online with automatic duplicate protection.
            </p>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-800 rounded-md px-2.5 py-2 bg-slate-50 dark:bg-slate-800/50">
              Restored records are queued for Firestore reconciliation and verified against
              existing cloud documents on reconnect.
            </div>
          </div>

          <div>
            <input
              ref={restoreInputRef}
              type="file"
              accept=".zip,application/zip"
              onChange={(e) => void handleRestoreFileSelected(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => restoreInputRef.current?.click()}
              disabled={Boolean(activeProgress)}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 rounded-md transition-colors"
            >
              <Upload className="w-4 h-4" />
              Select Backup File to Restore
            </button>
          </div>
        </div>

        {/* Verify Backup & Cloud Sync */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                <FileCheck2 className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Verify & Sync Reconciliation
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  SHA-256 integrity & cloud queue status
                </p>
              </div>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Check any backup archive for corruption, missing files, or manifest mismatches without
              modifying local or cloud data.
            </p>
            <div className="flex items-center justify-between text-xs border border-slate-200 dark:border-slate-800 rounded-md px-2.5 py-2 bg-slate-50 dark:bg-slate-800/50">
              <span className="text-slate-600 dark:text-slate-300">Pending cloud sync items</span>
              <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {pendingCount}
              </span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              ref={verifyInputRef}
              type="file"
              accept=".zip,application/zip"
              onChange={(e) => void handleVerifyFileSelected(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => verifyInputRef.current?.click()}
              disabled={Boolean(activeProgress)}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md"
            >
              <FileCheck2 className="w-3.5 h-3.5" />
              Verify Backup
            </button>
            <button
              type="button"
              onClick={() => void syncNow()}
              disabled={!isOnline || pendingCount === 0 || syncState.status === 'syncing'}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-800 dark:bg-blue-700 hover:bg-slate-900 dark:hover:bg-blue-800 disabled:opacity-40 rounded-md"
            >
              <CloudUpload className="w-3.5 h-3.5" />
              {syncState.status === 'syncing' ? 'Syncing...' : 'Sync Queue'}
            </button>
          </div>
        </div>
      </div>

      {/* Automatic Pre-Restore Safety Backups */}
      {safetyBackups.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Pre-Restore Safety Backups
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Automatically captured in IndexedDB before replacing existing local workspace data.
              </p>
            </div>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {safetyBackups.map((sb) => (
              <div
                key={sb.id}
                className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div>
                  <p className="font-medium text-slate-900 dark:text-slate-100 font-mono">
                    {sb.filename}
                  </p>
                  <p className="text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                    {formatDate(new Date(sb.createdAt))} • {sb.totalRecords} records •{' '}
                    {formatBytes(sb.zipSizeBytes)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => triggerBlobDownload(sb.zipBlob, sb.filename)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 rounded-md hover:bg-blue-100"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download Safety ZIP
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteSafetyBackup(sb.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-slate-600 dark:text-slate-400 hover:text-red-600 border border-slate-200 dark:border-slate-700 rounded-md"
                    title="Delete safety snapshot from browser storage"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Backup History Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-slate-500" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Local Backup History
            </h2>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {history.length} recorded export{history.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="px-5 py-2.5 bg-slate-50 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400 flex items-center gap-2">
          <Info className="w-3.5 h-3.5 shrink-0 text-slate-400" />
          <span>
            This log tracks backups created from this browser. Browsers cannot verify whether a
            downloaded ZIP file was later moved or deleted from your hard drive—use Verify Backup
            against the saved ZIP file before relying on an archive.
          </span>
        </div>

        {history.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No backups have been recorded in this browser yet. Click{' '}
            <strong className="text-slate-700 dark:text-slate-200">Create Local Backup</strong>{' '}
            above to generate your first verifiable ZIP archive.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-4 font-medium">Archive File</th>
                  <th className="py-2.5 px-4 font-medium">Created</th>
                  <th className="py-2.5 px-4 font-medium">Mode</th>
                  <th className="py-2.5 px-4 font-medium">Completeness</th>
                  <th className="py-2.5 px-4 font-medium">Contents</th>
                  <th className="py-2.5 px-4 font-medium">Size & Digest</th>
                  <th className="py-2.5 px-4 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {history.map((item) => {
                  const sessionBlob = sessionArchives[item.id];
                  return (
                    <tr key={item.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                      <td className="py-3 px-4">
                        <p className="font-mono font-medium text-slate-900 dark:text-slate-100">
                          {item.filename}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          By {item.createdByName}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                        {formatDate(new Date(item.createdAt))}
                      </td>
                      <td className="py-3 px-4 uppercase text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        {item.mode}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-block px-2 py-0.5 text-[11px] font-medium rounded-md border ${
                            item.status === 'COMPLETE'
                              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                              : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                          }`}
                        >
                          {item.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-700 dark:text-slate-300 tabular-nums">
                        <div>{item.totalRecords.toLocaleString()} records</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {item.includedImagesCount} imgs
                          {item.missingImagesCount > 0 ? ` (${item.missingImagesCount} missing)` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-4 tabular-nums">
                        <div className="text-slate-800 dark:text-slate-200">
                          {formatBytes(item.zipSizeBytes)}
                        </div>
                        <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          sha256:{item.checksumSha256.slice(0, 12)}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right">
                        {sessionBlob ? (
                          <button
                            type="button"
                            onClick={() => triggerBlobDownload(sessionBlob, item.filename)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 rounded-md hover:bg-blue-100"
                          >
                            <Download className="w-3 h-3" />
                            Download
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">Saved on device</span>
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

      {/* Live Progress Modal with Cancel Support */}
      <Modal
        open={Boolean(activeProgress)}
        onClose={cancelOngoingTask}
        title={progressTitle || 'Processing Backup'}
        subtitle="Large workspaces are streamed in chunks to prevent browser memory pressure."
        maxWidthClass="max-w-md"
      >
        {activeProgress && (
          <div className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-700 dark:text-slate-300 font-medium">
                  {activeProgress.label}
                </span>
                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                  {activeProgress.percent}%
                </span>
              </div>
              <div className="w-full h-2 bg-slate-100 dark:bg-slate-800 rounded-sm overflow-hidden">
                <div
                  className="h-full bg-blue-600 transition-all duration-150"
                  style={{ width: `${activeProgress.percent}%` }}
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={cancelOngoingTask}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-50"
              >
                Cancel Operation
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Export Summary Report Modal */}
      <Modal
        open={Boolean(exportResult)}
        onClose={() => setExportResult(null)}
        title="Backup Archive Created & Verified"
        subtitle={exportResult?.filename}
        maxWidthClass="max-w-lg"
      >
        {exportResult && (
          <div className="space-y-4 text-xs">
            <div
              className={`flex items-start gap-2.5 p-3 rounded-md border ${
                exportResult.manifest.completenessStatus === 'COMPLETE'
                  ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                  : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
              }`}
            >
              {exportResult.manifest.completenessStatus === 'COMPLETE' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
              )}
              <div>
                <p className="font-semibold">
                  Status: {exportResult.manifest.completenessStatus}
                </p>
                <p className="mt-0.5">
                  SHA-256 verified across {exportResult.verification.verifiedFiles} data files and{' '}
                  {exportResult.verification.verifiedImages} image files (
                  {formatBytes(exportResult.blob.size)}).
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 tabular-nums">
              <div className="p-2.5 border border-slate-200 dark:border-slate-800 rounded-md">
                <div className="text-slate-500">Records</div>
                <div className="text-base font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                  {exportResult.manifest.counts.totalRecords}
                </div>
              </div>
              <div className="p-2.5 border border-slate-200 dark:border-slate-800 rounded-md">
                <div className="text-slate-500">Images Included</div>
                <div className="text-base font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                  {exportResult.manifest.counts.includedImages}
                </div>
              </div>
              <div className="p-2.5 border border-slate-200 dark:border-slate-800 rounded-md">
                <div className="text-slate-500">Missing Images</div>
                <div className="text-base font-bold text-amber-700 dark:text-amber-400 mt-0.5">
                  {exportResult.manifest.counts.missingImages}
                </div>
              </div>
              <div className="p-2.5 border border-slate-200 dark:border-slate-800 rounded-md">
                <div className="text-slate-500">Pending Sync</div>
                <div className="text-base font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                  {exportResult.manifest.counts.pendingOperations}
                </div>
              </div>
            </div>

            {exportResult.manifest.warnings.length > 0 && (
              <div className="space-y-1 p-3 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 rounded-md">
                <p className="font-semibold text-slate-800 dark:text-slate-200">
                  Archive Notes & Missing Asset Report
                </p>
                {exportResult.manifest.warnings.map((w, idx) => (
                  <p key={idx} className="text-slate-600 dark:text-slate-400">
                    • {w}
                  </p>
                ))}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => triggerBlobDownload(exportResult.blob, exportResult.filename)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 rounded-md"
              >
                <Download className="w-3.5 h-3.5" />
                Download Again
              </button>
              <button
                type="button"
                onClick={() => setExportResult(null)}
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-blue-700 rounded-md"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Verify Backup Result Modal */}
      <Modal
        open={verifyModalOpen}
        onClose={() => setVerifyModalOpen(false)}
        title="Backup Archive Integrity Verification"
        subtitle={verifyFilename}
        maxWidthClass="max-w-lg"
      >
        {verifyResult && (
          <div className="space-y-4 text-xs">
            <div
              className={`flex items-start gap-2.5 p-3 rounded-md border ${
                verifyResult.valid
                  ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                  : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800 text-red-900 dark:text-red-200'
              }`}
            >
              {verifyResult.valid ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              ) : (
                <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              )}
              <div>
                <p className="font-semibold">
                  {verifyResult.valid
                    ? 'Archive Integrity Passed'
                    : 'Archive Integrity Check Failed'}
                </p>
                <p className="mt-0.5 tabular-nums">
                  {verifyResult.verifiedFiles} database/offline JSON files and{' '}
                  {verifyResult.verifiedImages} images verified ({formatBytes(verifyResult.zipSizeBytes)}).
                </p>
              </div>
            </div>

            {verifyResult.manifest && (
              <div className="p-3 border border-slate-200 dark:border-slate-800 rounded-md space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-500">Business</span>
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {verifyResult.manifest.business.businessName}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Created</span>
                  <span className="tabular-nums text-slate-800 dark:text-slate-200">
                    {formatDate(new Date(verifyResult.manifest.createdAt))}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Format Version</span>
                  <span className="font-mono text-slate-800 dark:text-slate-200">
                    {verifyResult.manifest.backupFormatVersion}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">SHA-256 Digest</span>
                  <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                    {verifyResult.zipChecksumSha256.slice(0, 24)}...
                  </span>
                </div>
              </div>
            )}

            {verifyResult.errors.length > 0 && (
              <div className="p-3 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 rounded-md space-y-1 text-red-800 dark:text-red-300">
                <p className="font-semibold">Validation Errors</p>
                {verifyResult.errors.map((e, i) => (
                  <p key={i}>• {e}</p>
                ))}
              </div>
            )}

            {verifyResult.warnings.length > 0 && (
              <div className="p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-md space-y-1 text-amber-800 dark:text-amber-300">
                <p className="font-semibold">Warnings</p>
                {verifyResult.warnings.map((w, i) => (
                  <p key={i}>• {w}</p>
                ))}
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setVerifyModalOpen(false)}
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-blue-700 rounded-md"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Restore Preview & Execution Wizard Modal */}
      <Modal
        open={restoreWizardOpen}
        onClose={() => {
          setRestoreWizardOpen(false);
          setInspection(null);
          setRestoreReport(null);
        }}
        title={restoreReport ? 'Restoration Completed' : 'Preview & Restore Local Backup'}
        subtitle={restoreFile?.name}
        maxWidthClass="max-w-3xl"
      >
        {!restoreReport && inspection && (
          <div className="space-y-5 text-xs">
            {/* Validation Banner */}
            {!inspection.valid ? (
              <div className="p-3.5 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 rounded-md text-red-900 dark:text-red-200 space-y-1">
                <div className="flex items-center gap-2 font-semibold">
                  <XCircle className="w-4 h-4 text-red-600" />
                  <span>Backup Validation Failed</span>
                </div>
                {inspection.errors.map((err, i) => (
                  <p key={i}>• {err}</p>
                ))}
              </div>
            ) : (
              <div className="p-3.5 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-md text-emerald-900 dark:text-emerald-200 flex items-start justify-between gap-4">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">
                      Archive Verified ({inspection.backupBusinessName})
                    </p>
                    <p className="mt-0.5 tabular-nums">
                      {inspection.incomingTotalRecords.toLocaleString()} records •{' '}
                      {inspection.includedImagesCount} images included •{' '}
                      {inspection.pendingOperationsInBackup} pending sync ops •{' '}
                      {formatBytes(inspection.zipSizeBytes)}
                    </p>
                  </div>
                </div>
                <span className="px-2 py-0.5 font-mono text-[11px] bg-white/80 dark:bg-slate-900/80 border border-emerald-200 dark:border-emerald-800 rounded-md">
                  v{inspection.manifest?.backupFormatVersion}
                </span>
              </div>
            )}

            {/* Cross-Business Warning */}
            {inspection.businessMismatch && (
              <div className="p-3.5 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 rounded-md text-red-900 dark:text-red-200 space-y-2">
                <div className="flex items-center gap-2 font-semibold">
                  <ShieldAlert className="w-4 h-4 text-red-600" />
                  <span>Cross-Business Organization Mismatch</span>
                </div>
                <p>
                  This backup belongs to <strong>{inspection.backupBusinessName}</strong> (
                  <code>{inspection.backupOrganizationId}</code>), while your active workspace is{' '}
                  <code>{inspection.targetOrganizationId}</code>.
                </p>
                {isPlatformAdmin ? (
                  <label className="flex items-center gap-2 font-medium pt-1">
                    <input
                      type="checkbox"
                      checked={crossOrgConfirmed}
                      onChange={(e) => setCrossOrgConfirmed(e.target.checked)}
                    />
                    Authorize Platform Administrator cross-organization import override
                  </label>
                ) : (
                  <p className="font-medium">
                    Import is blocked to prevent mixing another business&apos;s data into your
                    organization.
                  </p>
                )}
              </div>
            )}

            {/* Warnings */}
            {inspection.warnings.length > 0 && (
              <div className="p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-md text-amber-900 dark:text-amber-200 space-y-1">
                {inspection.warnings.map((w, i) => (
                  <p key={i} className="flex items-start gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600" />
                    <span>{w}</span>
                  </p>
                ))}
              </div>
            )}

            {/* Preview Table */}
            {inspection.collectionPreviews.length > 0 && (
              <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
                <div className="px-3.5 py-2 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 font-semibold text-slate-800 dark:text-slate-200">
                  Data Preview Comparison (Backup vs Local IndexedDB)
                </div>
                <div className="max-h-48 overflow-y-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-1.5 px-3 font-medium">Collection</th>
                        <th className="py-1.5 px-3 font-medium text-right">In Backup</th>
                        <th className="py-1.5 px-3 font-medium text-right">Local Now</th>
                        <th className="py-1.5 px-3 font-medium text-right">New</th>
                        <th className="py-1.5 px-3 font-medium text-right">Conflicts / Dupes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                      {inspection.collectionPreviews.map((row) => (
                        <tr key={row.collection}>
                          <td className="py-1.5 px-3 font-medium text-slate-800 dark:text-slate-200">
                            {row.collection}
                          </td>
                          <td className="py-1.5 px-3 text-right">{row.incomingCount}</td>
                          <td className="py-1.5 px-3 text-right">{row.existingLocalCount}</td>
                          <td className="py-1.5 px-3 text-right text-emerald-700 dark:text-emerald-400 font-medium">
                            +{row.newRecordCount}
                          </td>
                          <td className="py-1.5 px-3 text-right text-amber-700 dark:text-amber-400">
                            {row.matchingIdCount + row.naturalKeyMatchCount}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* 3 Restore Modes */}
            {inspection.valid && (
              <div className="space-y-3">
                <p className="font-semibold text-slate-900 dark:text-slate-100">
                  1. Choose Restore Mode
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <label
                    className={`p-3 rounded-md border cursor-pointer transition-colors ${
                      restoreMode === 'full_restore'
                        ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                      <input
                        type="radio"
                        name="restoreMode"
                        checked={restoreMode === 'full_restore'}
                        onChange={() => setRestoreMode('full_restore')}
                      />
                      Full Restore
                    </div>
                    <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
                      Best for empty or cleared devices. Restores records, images, and settings,
                      preserving newer local edits if any exist.
                    </p>
                  </label>

                  <label
                    className={`p-3 rounded-md border cursor-pointer transition-colors ${
                      restoreMode === 'replace_local'
                        ? 'border-red-600 bg-red-50/60 dark:bg-red-950/30'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                      <input
                        type="radio"
                        name="restoreMode"
                        checked={restoreMode === 'replace_local'}
                        onChange={() => setRestoreMode('replace_local')}
                      />
                      Replace Existing Local
                    </div>
                    <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
                      Auto-creates a local safety backup, clears current IndexedDB workspace data,
                      and loads the backup cleanly.
                    </p>
                  </label>

                  <label
                    className={`p-3 rounded-md border cursor-pointer transition-colors ${
                      restoreMode === 'merge_missing'
                        ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                      <input
                        type="radio"
                        name="restoreMode"
                        checked={restoreMode === 'merge_missing'}
                        onChange={() => setRestoreMode('merge_missing')}
                      />
                      Import Missing Records
                    </div>
                    <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
                      Keeps all local data and imports only missing IDs while preventing duplicate
                      SKUs, invoices, and orders.
                    </p>
                  </label>
                </div>

                {restoreMode === 'merge_missing' && (
                  <div className="p-3 border border-slate-200 dark:border-slate-800 rounded-md space-y-2">
                    <p className="font-semibold text-slate-800 dark:text-slate-200">
                      2. Conflict Resolution Policy
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <label className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="conflictStrategy"
                          checked={conflictStrategy === 'keep_newer'}
                          onChange={() => setConflictStrategy('keep_newer')}
                        />
                        <span>Keep newer timestamp (Recommended)</span>
                      </label>
                      <label className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="conflictStrategy"
                          checked={conflictStrategy === 'skip_conflicts'}
                          onChange={() => setConflictStrategy('skip_conflicts')}
                        />
                        <span>Skip all conflicts</span>
                      </label>
                      <label className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="conflictStrategy"
                          checked={conflictStrategy === 'overwrite_local'}
                          onChange={() => setConflictStrategy('overwrite_local')}
                        />
                        <span>Overwrite master records from backup</span>
                      </label>
                    </div>
                  </div>
                )}

                <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={restoreSettingsFlag}
                    onChange={(e) => setRestoreSettingsFlag(e.target.checked)}
                  />
                  Restore organization settings, warehouses, and document number sequences
                </label>

                {restoreMode === 'replace_local' && (
                  <label className="flex items-start gap-2 p-3 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 rounded-md text-red-900 dark:text-red-200 font-medium">
                    <input
                      type="checkbox"
                      checked={replaceConfirmed}
                      onChange={(e) => setReplaceConfirmed(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      I confirm replacing existing local workspace records (an automatic safety
                      backup will be captured before replacement).
                    </span>
                  </label>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setRestoreWizardOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  !inspection.valid ||
                  (inspection.businessMismatch && (!isPlatformAdmin || !crossOrgConfirmed)) ||
                  (restoreMode === 'replace_local' && !replaceConfirmed)
                }
                onClick={() => void handleExecuteRestore()}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-40 rounded-md"
              >
                Start Local Restore
              </button>
            </div>
          </div>
        )}

        {/* Restoration Completion Report */}
        {restoreReport && (
          <div className="space-y-4 text-xs">
            <div className="flex items-start gap-2.5 p-3.5 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-md text-emerald-900 dark:text-emerald-200">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              <div>
                <p className="font-semibold">Local Workspace Restored Successfully</p>
                <p className="mt-0.5">
                  Restored data is immediately available offline. {restoreReport.queuedCloudSyncBatchesCount}{' '}
                  cloud sync batch(es) and {restoreReport.queuedImagesCloudUploadCount} media
                  verification task(s) are queued to reconcile with Firestore and Supabase.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 tabular-nums">
              <div className="p-2.5 border border-slate-200 dark:border-slate-800 rounded-md">
                <div className="text-slate-500">Records Restored</div>
                <div className="text-base font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                  {restoreReport.restoredRecordsCount}
                </div>
              </div>
              <div className="p-2.5 border border-slate-200 dark:border-slate-800 rounded-md">
                <div className="text-slate-500">Skipped / Conflicts</div>
                <div className="text-base font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                  {restoreReport.skippedRecordsCount}
                </div>
              </div>
              <div className="p-2.5 border border-slate-200 dark:border-slate-800 rounded-md">
                <div className="text-slate-500">Images Restored</div>
                <div className="text-base font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                  {restoreReport.restoredImagesLocalCount}
                </div>
              </div>
              <div className="p-2.5 border border-slate-200 dark:border-slate-800 rounded-md">
                <div className="text-slate-500">Cloud Sync Batches</div>
                <div className="text-base font-bold text-blue-700 dark:text-blue-400 mt-0.5">
                  {restoreReport.queuedCloudSyncBatchesCount}
                </div>
              </div>
            </div>

            {restoreReport.safetyBackup && (
              <div className="p-3 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 rounded-md flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <p className="font-semibold text-blue-900 dark:text-blue-200">
                    Automatic Pre-Restore Safety Backup Saved
                  </p>
                  <p className="text-blue-800 dark:text-blue-300 font-mono">
                    {restoreReport.safetyBackup.filename} ({formatBytes(restoreReport.safetyBackup.zipSizeBytes)})
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    triggerBlobDownload(
                      restoreReport.safetyBackup!.blob,
                      restoreReport.safetyBackup!.filename,
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-800 bg-white border border-blue-300 rounded-md"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download Safety ZIP
                </button>
              </div>
            )}

            {restoreReport.conflictsLog.length > 0 && (
              <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
                <div className="px-3 py-2 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 font-semibold">
                  Conflict & Duplicate Prevention Log ({restoreReport.conflictsLog.length})
                </div>
                <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                  {restoreReport.conflictsLog.slice(0, 50).map((c, idx) => (
                    <div key={idx} className="px-3 py-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                      <span className="font-mono font-semibold">{c.collection}</span>: {c.reason}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              {isOnline && (
                <button
                  type="button"
                  onClick={() => {
                    void syncNow();
                    setRestoreWizardOpen(false);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 rounded-md"
                >
                  <CloudUpload className="w-3.5 h-3.5" />
                  Sync Restored Data to Cloud Now
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setRestoreWizardOpen(false);
                  setRestoreReport(null);
                  setInspection(null);
                }}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-blue-700 rounded-md"
              >
                Finish
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
