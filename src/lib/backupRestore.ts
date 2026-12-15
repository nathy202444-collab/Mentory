import {
  BlobReader,
  configure,
  TextWriter,
  Uint8ArrayWriter,
  ZipReader,
  type FileEntry,
} from '@zip.js/zip.js';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from './firebase';
import { makeEntityId } from './inventoryService';
import {
  clearPendingMediaForOrg,
  clearSyncQueueForOrg,
  deleteAllSnapshotsForOrg,
  deleteCachedImagesForOrg,
  enqueueSyncOperation,
  extractLocalMediaId,
  getBrowserStorageEstimate,
  isLocalMediaUri,
  listSyncQueue,
  loadAllSnapshotsForOrg,
  loadOfflineAuthCache,
  saveCachedImageBlob,
  saveOfflineAuthCache,
  savePendingMedia,
  savePreference,
  saveSafetyBackupRecord,
  saveSnapshotCollection,
  serializeForIndexedDb,
  setLocalSequenceValue,
  type LocalSequenceState,
  type SafetyBackupRecord,
  type SyncCollectionName,
  type SyncQueueItem,
} from './offlineDb';
import { notifyLocalSnapshotsUpdated } from './offlineOperations';
import { createLocalBackupArchive } from './backupExport';
import {
  ALL_SYNC_COLLECTIONS,
  COLLECTION_TO_ZIP_PATH,
  formatBytes,
  isSupportedBackupVersion,
  MAX_BACKUP_UNCOMPRESSED_BYTES,
  MAX_BACKUP_ZIP_ENTRIES,
  MAX_SINGLE_ENTRY_BYTES,
  sanitizeZipEntryPath,
  sha256Hex,
  toMillisSafe,
  TRANSACTIONAL_COLLECTIONS,
  yieldToMainThread,
  type BackupImageManifestEntry,
  type BackupManifest,
  type BackupProgressState,
} from './backupTypes';
import type {
  Organization,
  OrganizationSettings,
  UserProfile,
  Warehouse,
} from '../types/mentory';

configure({ useWebWorkers: false });

export type RestoreMode = 'full_restore' | 'replace_local' | 'merge_missing';
export type RestoreConflictStrategy = 'skip_conflicts' | 'keep_newer' | 'overwrite_local';

export interface CollectionRestorePreview {
  collection: SyncCollectionName;
  incomingCount: number;
  existingLocalCount: number;
  newRecordCount: number;
  matchingIdCount: number;
  naturalKeyMatchCount: number;
}

export interface BackupInspectionResult {
  valid: boolean;
  manifest: BackupManifest | null;
  errors: string[];
  warnings: string[];
  businessMismatch: boolean;
  backupOrganizationId: string;
  backupBusinessName: string;
  targetOrganizationId: string;
  currentLocalTotalRecords: number;
  currentLocalPendingSyncCount: number;
  checksumVerified: boolean;
  checksumMismatches: string[];
  collectionPreviews: CollectionRestorePreview[];
  incomingTotalRecords: number;
  includedImagesCount: number;
  missingImagesCount: number;
  pendingOperationsInBackup: number;
  settingsIncluded: boolean;
  zipSizeBytes: number;
  zipChecksumSha256: string;
}

export interface RestoreConflictDetail {
  collection: string;
  recordId: string;
  naturalKey?: string;
  action: 'skipped_existing' | 'kept_newer_local' | 'replaced_with_backup' | 'prevented_duplicate';
  reason: string;
}

export interface RestoreExecutionOptions {
  zipBlob: Blob;
  targetOrganizationId: string;
  userProfile: UserProfile | null;
  currentOrganization: Organization | null;
  currentSettings: OrganizationSettings | null;
  currentWarehouses: Warehouse[];
  mode: RestoreMode;
  conflictStrategy: RestoreConflictStrategy;
  allowCrossBusinessOverride?: boolean;
  isPlatformAdmin?: boolean;
  restoreSettings?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: BackupProgressState) => void;
}

export interface RestoreExecutionReport {
  success: boolean;
  mode: RestoreMode;
  conflictStrategy: RestoreConflictStrategy;
  backupId: string;
  backupBusinessName: string;
  restoredRecordsCount: number;
  skippedRecordsCount: number;
  conflictsCount: number;
  restoredCollections: Record<string, number>;
  restoredImagesLocalCount: number;
  queuedImagesCloudUploadCount: number;
  missingImagesCount: number;
  queuedCloudSyncBatchesCount: number;
  restoredPendingOpsCount: number;
  safetyBackup?: {
    id: string;
    filename: string;
    totalRecords: number;
    zipSizeBytes: number;
    blob: Blob;
  };
  conflictsLog: RestoreConflictDetail[];
  warnings: string[];
  completedAt: number;
}

const SAFE_RECORD_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Restore operation was cancelled by the user.', 'AbortError');
  }
}

function getNaturalKeyForRecord(collection: SyncCollectionName, rec: Record<string, unknown>): string | null {
  switch (collection) {
    case 'products':
      return rec.sku ? `sku:${String(rec.sku).trim().toLowerCase()}` : null;
    case 'categories':
    case 'warehouses':
      return rec.code ? `code:${String(rec.code).trim().toUpperCase()}` : null;
    case 'quotations':
      return rec.quoteNumber ? `qtn:${String(rec.quoteNumber).trim().toUpperCase()}` : null;
    case 'salesOrders':
    case 'purchaseOrders':
      return rec.orderNumber ? `ord:${String(rec.orderNumber).trim().toUpperCase()}` : null;
    case 'invoices':
      return rec.invoiceNumber ? `inv:${String(rec.invoiceNumber).trim().toUpperCase()}` : null;
    case 'customerPayments':
    case 'purchaseReceipts':
      return rec.receiptNumber ? `rct:${String(rec.receiptNumber).trim().toUpperCase()}` : null;
    case 'salesReturns':
      return rec.returnNumber ? `ret:${String(rec.returnNumber).trim().toUpperCase()}` : null;
    case 'supplierBills':
      return rec.billNumber ? `bill:${String(rec.billNumber).trim().toUpperCase()}` : null;
    case 'supplierPayments':
      return rec.paymentNumber ? `spay:${String(rec.paymentNumber).trim().toUpperCase()}` : null;
    default:
      return null;
  }
}

function sanitizeAndValidateRecordArray(
  collection: SyncCollectionName,
  raw: unknown,
  targetOrgId: string,
  remapOrgId: boolean,
): { validRecords: Array<Record<string, unknown>>; invalidCount: number } {
  if (!Array.isArray(raw)) {
    throw new Error(`Invalid schema in database file for ${collection}: expected a JSON array.`);
  }
  const validRecords: Array<Record<string, unknown>> = [];
  let invalidCount = 0;

  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      invalidCount += 1;
      continue;
    }
    const obj = { ...(item as Record<string, unknown>) };
    const id = typeof obj.id === 'string' ? obj.id.trim() : '';
    if (!id || !SAFE_RECORD_ID_REGEX.test(id)) {
      invalidCount += 1;
      continue;
    }
    obj.id = id;
    if (remapOrgId || !obj.organizationId) {
      obj.organizationId = targetOrgId;
    }
    validRecords.push(serializeForIndexedDb(obj));
  }

  return { validRecords, invalidCount };
}

function normalizeLegacyOrCurrentManifest(raw: Record<string, unknown>): BackupManifest {
  const version = String(raw.backupFormatVersion || raw.version || '').trim();
  const businessRaw = (raw.business || {}) as Record<string, unknown>;
  const orgId = String(businessRaw.organizationId || raw.organizationId || '').trim();
  const bizName = String(businessRaw.businessName || raw.businessName || 'Business Workspace').trim();

  // Normalize 1.0 legacy shape into 1.0.0 BackupManifest if encountered
  if (version === '1.0' && !Array.isArray(raw.databaseFiles)) {
    const dbFiles = ALL_SYNC_COLLECTIONS.map((col) => ({
      collection: col,
      zipPath: COLLECTION_TO_ZIP_PATH[col],
      recordCount: 0,
      sha256: '',
      byteSize: 0,
    }));
    return {
      backupFormatVersion: '1.0',
      appVersion: String(raw.appVersion || '1.0.0'),
      backupId: String(raw.backupId || makeEntityId('bkp')),
      createdAt: Number(raw.createdAt || Date.now()),
      createdAtIso: String(raw.createdAtIso || new Date().toISOString()),
      mode: raw.mode === 'offline' ? 'offline' : 'online',
      completenessStatus: (raw.completenessStatus as BackupManifest['completenessStatus']) || 'PARTIAL',
      warnings: Array.isArray(raw.warnings) ? (raw.warnings as string[]) : ['Migrated from legacy v1.0 manifest format.'],
      business: {
        organizationId: orgId,
        businessName: bizName,
        legalName: typeof businessRaw.legalName === 'string' ? businessRaw.legalName : undefined,
        currency: typeof businessRaw.currency === 'string' ? businessRaw.currency : undefined,
        timezone: typeof businessRaw.timezone === 'string' ? businessRaw.timezone : undefined,
        createdByUid: String(businessRaw.createdByUid || 'unknown'),
        createdByName: String(businessRaw.createdByName || 'Administrator'),
      },
      databaseFiles: dbFiles,
      offlineFiles: [],
      images: Array.isArray(raw.images) ? (raw.images as BackupImageManifestEntry[]) : [],
      missingImages: Array.isArray(raw.missingImages)
        ? (raw.missingImages as BackupManifest['missingImages'])
        : [],
      counts: {
        totalRecords: Number((raw.counts as Record<string, unknown> | undefined)?.totalRecords || 0),
        collections: ((raw.counts as Record<string, unknown> | undefined)?.collections as Record<string, number>) || {},
        includedImages: Array.isArray(raw.images) ? raw.images.length : 0,
        missingImages: Array.isArray(raw.missingImages) ? raw.missingImages.length : 0,
        pendingOperations: 0,
        pendingMedia: 0,
      },
    };
  }

  return raw as unknown as BackupManifest;
}

export async function inspectBackupZipFile(params: {
  zipBlob: Blob;
  targetOrganizationId: string;
  signal?: AbortSignal;
}): Promise<BackupInspectionResult> {
  const { zipBlob, targetOrganizationId, signal } = params;
  const errors: string[] = [];
  const warnings: string[] = [];
  const checksumMismatches: string[] = [];
  let manifest: BackupManifest | null = null;
  let settingsIncluded = false;

  throwIfAborted(signal);
  const zipBytes = new Uint8Array(await zipBlob.arrayBuffer());
  const zipChecksumSha256 = await sha256Hex(zipBytes);

  const [existingSnapshots, existingQueue] = await Promise.all([
    loadAllSnapshotsForOrg(targetOrganizationId),
    listSyncQueue(targetOrganizationId),
  ]);

  let currentLocalTotalRecords = 0;
  for (const col of ALL_SYNC_COLLECTIONS) {
    currentLocalTotalRecords += (existingSnapshots[col]?.length || 0);
  }

  const zipReader = new ZipReader(new BlobReader(zipBlob));
  const parsedCollections: Partial<Record<SyncCollectionName, Array<Record<string, unknown>>>> = {};
  let pendingOpsCountInBackup = 0;

  try {
    const entries = await zipReader.getEntries();
    if (entries.length > MAX_BACKUP_ZIP_ENTRIES) {
      errors.push(`Backup ZIP contains too many entries (${entries.length}).`);
    }

    let totalUncompressed = 0;
    const entryMap = new Map<string, FileEntry>();
    for (const entry of entries) {
      throwIfAborted(signal);
      if (entry.directory) continue;
      const safe = sanitizeZipEntryPath(entry.filename);
      if (!safe) {
        errors.push(`Unsafe archive entry path rejected: "${entry.filename}"`);
        continue;
      }
      if (entry.uncompressedSize > MAX_SINGLE_ENTRY_BYTES) {
        errors.push(`Archive entry "${safe}" exceeds 64 MB limit.`);
        continue;
      }
      totalUncompressed += entry.uncompressedSize;
      if (totalUncompressed > MAX_BACKUP_UNCOMPRESSED_BYTES) {
        errors.push('Archive uncompressed payload exceeds 512 MB limit.');
        break;
      }
      entryMap.set(safe, entry);
    }

    const manifestEntry = entryMap.get('manifest.json');
    if (!manifestEntry || !manifestEntry.getData) {
      errors.push('Missing manifest.json in backup ZIP archive.');
      return {
        valid: false,
        manifest: null,
        errors,
        warnings,
        businessMismatch: false,
        backupOrganizationId: '',
        backupBusinessName: 'Unknown',
        targetOrganizationId,
        currentLocalTotalRecords,
        currentLocalPendingSyncCount: existingQueue.length,
        checksumVerified: false,
        checksumMismatches,
        collectionPreviews: [],
        incomingTotalRecords: 0,
        includedImagesCount: 0,
        missingImagesCount: 0,
        pendingOperationsInBackup: 0,
        settingsIncluded: false,
        zipSizeBytes: zipBlob.size,
        zipChecksumSha256,
      };
    }

    const manifestText = await manifestEntry.getData(new TextWriter());
    const rawManifest = JSON.parse(manifestText) as Record<string, unknown>;
    const rawVersion = rawManifest.backupFormatVersion || rawManifest.version;
    if (!isSupportedBackupVersion(rawVersion)) {
      errors.push(
        `Unsupported backup format version "${String(rawVersion || 'unknown')}". Supported versions: 1.0.0, 1.0.`,
      );
    }

    manifest = normalizeLegacyOrCurrentManifest(rawManifest);
    if (!manifest.business.organizationId) {
      errors.push('manifest.json does not specify a source organizationId.');
    }

    // Verify checksums and parse collections
    const manifestDbSha = new Map<string, string>();
    for (const df of [...(manifest.databaseFiles || []), ...(manifest.offlineFiles || [])]) {
      if (df.sha256) manifestDbSha.set(df.zipPath, df.sha256);
    }

    for (const col of ALL_SYNC_COLLECTIONS) {
      throwIfAborted(signal);
      const zipPath = COLLECTION_TO_ZIP_PATH[col];
      const entry = entryMap.get(zipPath);
      if (!entry || !entry.getData) {
        parsedCollections[col] = [];
        continue;
      }
      const bytes = await entry.getData(new Uint8ArrayWriter());
      const expectedSha = manifestDbSha.get(zipPath);
      if (expectedSha) {
        const actual = await sha256Hex(bytes);
        if (actual !== expectedSha) {
          checksumMismatches.push(zipPath);
          errors.push(`Checksum mismatch detected for ${zipPath}`);
        }
      }
      try {
        const parsedJson = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
        const { validRecords, invalidCount } = sanitizeAndValidateRecordArray(
          col,
          parsedJson,
          manifest.business.organizationId || targetOrganizationId,
          false,
        );
        if (invalidCount > 0) {
          warnings.push(`Ignored ${invalidCount} malformed record(s) in ${col}.`);
        }
        parsedCollections[col] = validRecords;
      } catch (err) {
        errors.push(
          `Corrupted JSON in ${zipPath}: ${err instanceof Error ? err.message : 'parse failed'}`,
        );
      }
    }

    const settingsEntry = entryMap.get('database/settings.json');
    if (settingsEntry && settingsEntry.getData) {
      const sBytes = await settingsEntry.getData(new Uint8ArrayWriter());
      const expectedSha = manifestDbSha.get('database/settings.json');
      if (expectedSha && (await sha256Hex(sBytes)) !== expectedSha) {
        checksumMismatches.push('database/settings.json');
        errors.push('Checksum mismatch detected for database/settings.json');
      } else {
        settingsIncluded = true;
      }
    }

    const pendingOpsEntry = entryMap.get('offline/pending_operations.json');
    if (pendingOpsEntry && pendingOpsEntry.getData) {
      const pBytes = await pendingOpsEntry.getData(new Uint8ArrayWriter());
      const expectedSha = manifestDbSha.get('offline/pending_operations.json');
      if (expectedSha && (await sha256Hex(pBytes)) !== expectedSha) {
        checksumMismatches.push('offline/pending_operations.json');
        errors.push('Checksum mismatch detected for offline/pending_operations.json');
      } else {
        try {
          const ops = JSON.parse(new TextDecoder().decode(pBytes));
          if (Array.isArray(ops)) pendingOpsCountInBackup = ops.length;
        } catch {
          errors.push('Corrupted offline/pending_operations.json inside backup ZIP.');
        }
      }
    }

    // Verify image entries exist and match SHA-256
    for (let i = 0; i < (manifest.images || []).length; i++) {
      throwIfAborted(signal);
      const img = manifest.images[i];
      const entry = entryMap.get(img.zipPath);
      if (!entry || !entry.getData) {
        errors.push(`Referenced image file is missing from ZIP: ${img.zipPath}`);
        continue;
      }
      if (img.sha256) {
        const bytes = await entry.getData(new Uint8ArrayWriter());
        const actual = await sha256Hex(bytes);
        if (actual !== img.sha256) {
          checksumMismatches.push(img.zipPath);
          errors.push(`Image checksum mismatch for ${img.zipPath}`);
        }
      }
      if (i % 10 === 0) await yieldToMainThread();
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    errors.push(
      `Unable to read backup ZIP file: ${err instanceof Error ? err.message : 'corrupted archive'}`,
    );
  } finally {
    await zipReader.close();
  }

  const collectionPreviews: CollectionRestorePreview[] = [];
  let incomingTotalRecords = 0;

  for (const col of ALL_SYNC_COLLECTIONS) {
    const incoming = parsedCollections[col] || [];
    const existing = ((existingSnapshots[col] as Array<Record<string, unknown>>) || []);
    const existingIds = new Set(existing.map((r) => String(r.id || '')));
    const existingKeys = new Set<string>();
    for (const ex of existing) {
      const nk = getNaturalKeyForRecord(col, ex);
      if (nk) existingKeys.add(nk);
    }

    let matchingIdCount = 0;
    let naturalKeyMatchCount = 0;
    let newRecordCount = 0;

    for (const rec of incoming) {
      const id = String(rec.id || '');
      if (existingIds.has(id)) {
        matchingIdCount += 1;
      } else {
        const nk = getNaturalKeyForRecord(col, rec);
        if (nk && existingKeys.has(nk)) {
          naturalKeyMatchCount += 1;
        } else {
          newRecordCount += 1;
        }
      }
    }

    incomingTotalRecords += incoming.length;
    if (incoming.length > 0 || existing.length > 0) {
      collectionPreviews.push({
        collection: col,
        incomingCount: incoming.length,
        existingLocalCount: existing.length,
        newRecordCount,
        matchingIdCount,
        naturalKeyMatchCount,
      });
    }
  }

  const backupOrgId = manifest?.business.organizationId || '';
  const businessMismatch = Boolean(
    backupOrgId && targetOrganizationId && backupOrgId !== targetOrganizationId,
  );
  if (businessMismatch) {
    warnings.push(
      `This backup belongs to organization "${manifest?.business.businessName}" (${backupOrgId}), which differs from your active workspace (${targetOrganizationId}).`,
    );
  }
  if (manifest && manifest.completenessStatus !== 'COMPLETE') {
    warnings.push(
      `Backup completeness status is ${manifest.completenessStatus}: ${manifest.missingImages.length} image(s) are not included in this archive.`,
    );
  }
  if (existingQueue.length > 0) {
    warnings.push(
      `You currently have ${existingQueue.length} unsynchronized local change(s) pending cloud sync. Using "Replace Existing Local Data" will discard unsynced local changes after saving a safety backup.`,
    );
  }

  return {
    valid: errors.length === 0 && manifest !== null,
    manifest,
    errors,
    warnings,
    businessMismatch,
    backupOrganizationId: backupOrgId,
    backupBusinessName: manifest?.business.businessName || 'Unknown Business',
    targetOrganizationId,
    currentLocalTotalRecords,
    currentLocalPendingSyncCount: existingQueue.length,
    checksumVerified: checksumMismatches.length === 0 && errors.length === 0,
    checksumMismatches,
    collectionPreviews,
    incomingTotalRecords,
    includedImagesCount: manifest?.images.length || 0,
    missingImagesCount: manifest?.missingImages.length || 0,
    pendingOperationsInBackup: pendingOpsCountInBackup,
    settingsIncluded,
    zipSizeBytes: zipBlob.size,
    zipChecksumSha256,
  };
}

// Dependency-safe order for syncing restored records to Firestore
const RESTORE_SYNC_ORDER: SyncCollectionName[] = [
  'warehouses',
  'categories',
  'suppliers',
  'customers',
  'products',
  'supplierProducts',
  'inventoryMovements',
  'stockCounts',
  'purchaseOrders',
  'purchaseReceipts',
  'supplierBills',
  'supplierPayments',
  'quotations',
  'salesOrders',
  'invoices',
  'customerPayments',
  'salesReturns',
  'auditLogs',
  'notifications',
];

export async function executeBackupRestore(
  options: RestoreExecutionOptions,
): Promise<RestoreExecutionReport> {
  const {
    zipBlob,
    targetOrganizationId,
    userProfile,
    mode,
    conflictStrategy,
    allowCrossBusinessOverride = false,
    isPlatformAdmin = false,
    signal,
    onProgress,
  } = options;

  if (!targetOrganizationId || targetOrganizationId === 'unassigned') {
    throw new Error('An active organization workspace is required before restoring a backup.');
  }
  if (!userProfile || userProfile.status !== 'active') {
    throw new Error('An active authorized administrator account is required to restore backups.');
  }

  throwIfAborted(signal);
  onProgress?.({
    phase: 'validating',
    current: 1,
    total: 6,
    percent: 8,
    label: 'Inspecting backup integrity, manifest schema, and checksums...',
  });

  const inspection = await inspectBackupZipFile({
    zipBlob,
    targetOrganizationId,
    signal,
  });

  if (!inspection.valid || !inspection.manifest) {
    throw new Error(
      `Backup validation failed: ${inspection.errors[0] || 'Invalid or corrupted backup archive.'}`,
    );
  }

  if (inspection.businessMismatch) {
    if (!isPlatformAdmin || !allowCrossBusinessOverride) {
      throw new Error(
        `Cross-business restore blocked: backup belongs to "${inspection.backupBusinessName}" (${inspection.backupOrganizationId}) and cannot be imported into ${targetOrganizationId} without Platform Admin authorization.`,
      );
    }
  }

  const remapOrgId = inspection.businessMismatch;
  const manifest = inspection.manifest;

  const quota = await getBrowserStorageEstimate();
  if (quota.supported && quota.availableBytes < zipBlob.size) {
    throw new Error(
      `Insufficient browser storage space to restore this backup (${formatBytes(quota.availableBytes)} available). Free up browser storage and retry.`,
    );
  }

  let safetyBackupInfo: RestoreExecutionReport['safetyBackup'] | undefined;
  const warnings = [...inspection.warnings];

  // Mode B: Automatic temporary safety backup before wiping local data
  if (mode === 'replace_local' && inspection.currentLocalTotalRecords > 0) {
    throwIfAborted(signal);
    onProgress?.({
      phase: 'preparing',
      current: 2,
      total: 6,
      percent: 20,
      label: 'Creating automatic local safety backup before replacing workspace data...',
    });
    const safety = await createLocalBackupArchive({
      organizationId: targetOrganizationId,
      organization: options.currentOrganization,
      settings: options.currentSettings,
      warehouses: options.currentWarehouses,
      userProfile,
      includeOnlineImages: false,
      skipHistoryPersist: true,
      notes: 'Automatic pre-restore safety backup',
      signal,
    });
    const safetyRec: SafetyBackupRecord = {
      id: makeEntityId('safe'),
      organizationId: targetOrganizationId,
      createdAt: Date.now(),
      createdByUid: userProfile.uid,
      reason: `Pre-restore safety backup before restoring ${manifest.backupId}`,
      filename: `SAFETY_${safety.filename}`,
      zipBlob: safety.blob,
      totalRecords: safety.manifest.counts.totalRecords,
      zipSizeBytes: safety.blob.size,
    };
    try {
      await saveSafetyBackupRecord(safetyRec);
    } catch {
      warnings.push('Could not persist automatic safety backup in IndexedDB due to storage quota; download the safety archive from the report.');
    }
    safetyBackupInfo = {
      id: safetyRec.id,
      filename: safetyRec.filename,
      totalRecords: safetyRec.totalRecords,
      zipSizeBytes: safetyRec.zipSizeBytes,
      blob: safety.blob,
    };
  }

  throwIfAborted(signal);
  onProgress?.({
    phase: 'extracting',
    current: 3,
    total: 6,
    percent: 38,
    label: 'Extracting database collections and media assets from ZIP archive...',
  });

  const zipReader = new ZipReader(new BlobReader(zipBlob));
  const incomingCollections: Record<SyncCollectionName, Array<Record<string, unknown>>> = {} as Record<
    SyncCollectionName,
    Array<Record<string, unknown>>
  >;
  let settingsBundle: {
    organization?: Organization | null;
    organizationSettings?: OrganizationSettings | null;
    preferences?: Array<{ key: string; value: unknown }>;
    localSequences?: LocalSequenceState[];
  } = {};
  let incomingPendingOps: SyncQueueItem[] = [];
  const extractedImages = new Map<string, Blob>();

  try {
    const entries = await zipReader.getEntries();
    const entryMap = new Map<string, FileEntry>();
    for (const entry of entries) {
      if (entry.directory) continue;
      const safe = sanitizeZipEntryPath(entry.filename);
      if (safe) entryMap.set(safe, entry);
    }

    for (const col of ALL_SYNC_COLLECTIONS) {
      throwIfAborted(signal);
      const entry = entryMap.get(COLLECTION_TO_ZIP_PATH[col]);
      if (!entry || !entry.getData) {
        incomingCollections[col] = [];
        continue;
      }
      const text = await entry.getData(new TextWriter());
      const parsed = JSON.parse(text) as unknown;
      const { validRecords } = sanitizeAndValidateRecordArray(
        col,
        parsed,
        targetOrganizationId,
        remapOrgId,
      );
      incomingCollections[col] = validRecords;
    }

    const settingsEntry = entryMap.get('database/settings.json');
    if (settingsEntry && settingsEntry.getData) {
      const sText = await settingsEntry.getData(new TextWriter());
      settingsBundle = JSON.parse(sText);
    }

    const opsEntry = entryMap.get('offline/pending_operations.json');
    if (opsEntry && opsEntry.getData) {
      const opsText = await opsEntry.getData(new TextWriter());
      const rawOps = JSON.parse(opsText);
      if (Array.isArray(rawOps)) {
        incomingPendingOps = rawOps as SyncQueueItem[];
      }
    }

    for (let i = 0; i < (manifest.images || []).length; i++) {
      throwIfAborted(signal);
      const img = manifest.images[i];
      const entry = entryMap.get(img.zipPath);
      if (!entry || !entry.getData) continue;
      const bytes = await entry.getData(new Uint8ArrayWriter());
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      extractedImages.set(img.zipPath, new Blob([copy.buffer], { type: img.contentType || 'image/jpeg' }));
      if (i % 10 === 0) await yieldToMainThread();
    }
  } finally {
    await zipReader.close();
  }

  throwIfAborted(signal);
  onProgress?.({
    phase: 'restoring',
    current: 4,
    total: 6,
    percent: 62,
    label: 'Writing restored records to local IndexedDB workspace...',
  });

  if (mode === 'replace_local') {
    await Promise.all([
      deleteAllSnapshotsForOrg(targetOrganizationId),
      deleteCachedImagesForOrg(targetOrganizationId),
      clearPendingMediaForOrg(targetOrganizationId),
      clearSyncQueueForOrg(targetOrganizationId),
    ]);
  }

  const existingSnapshots =
    mode === 'replace_local'
      ? {}
      : await loadAllSnapshotsForOrg(targetOrganizationId);

  const conflictsLog: RestoreConflictDetail[] = [];
  const restoredCollectionsCounts: Record<string, number> = {};
  const recordsToCloudSync: Record<SyncCollectionName, Array<Record<string, unknown>>> = {} as Record<
    SyncCollectionName,
    Array<Record<string, unknown>>
  >;
  let restoredRecordsCount = 0;
  let skippedRecordsCount = 0;
  let conflictsCount = 0;

  for (const col of ALL_SYNC_COLLECTIONS) {
    throwIfAborted(signal);
    const incoming = incomingCollections[col] || [];
    const existing = ((existingSnapshots[col] as Array<Record<string, unknown>>) || []).map((r) => ({
      ...r,
    }));

    const finalById = new Map<string, Record<string, unknown>>();
    const existingByNaturalKey = new Map<string, Record<string, unknown>>();
    for (const ex of existing) {
      const id = String(ex.id || '');
      if (id) finalById.set(id, ex);
      const nk = getNaturalKeyForRecord(col, ex);
      if (nk) existingByNaturalKey.set(nk, ex);
    }

    const toSyncCol: Array<Record<string, unknown>> = [];
    let colRestored = 0;

    for (const rec of incoming) {
      const id = String(rec.id || '');
      if (!id) continue;

      if (mode === 'replace_local' || !finalById.has(id)) {
        // Check natural key collision on merge/full to prevent duplicate business documents
        const nk = getNaturalKeyForRecord(col, rec);
        const nkMatch = mode !== 'replace_local' && nk ? existingByNaturalKey.get(nk) : undefined;
        if (nkMatch) {
          skippedRecordsCount += 1;
          conflictsCount += 1;
          conflictsLog.push({
            collection: col,
            recordId: id,
            naturalKey: nk || undefined,
            action: 'prevented_duplicate',
            reason: `Skipped duplicate ${col} record matching existing ${nk} (existing ID: ${String(nkMatch.id)}).`,
          });
          continue;
        }

        finalById.set(id, rec);
        if (nk) existingByNaturalKey.set(nk, rec);
        toSyncCol.push(rec);
        colRestored += 1;
        restoredRecordsCount += 1;
      } else {
        // Matching ID exists locally
        const localRec = finalById.get(id)!;
        const isTransactional = TRANSACTIONAL_COLLECTIONS.has(col);

        if (mode === 'merge_missing') {
          if (conflictStrategy === 'skip_conflicts' || isTransactional) {
            skippedRecordsCount += 1;
            conflictsCount += 1;
            conflictsLog.push({
              collection: col,
              recordId: id,
              action: isTransactional ? 'prevented_duplicate' : 'skipped_existing',
              reason: isTransactional
                ? `Preserved existing transactional ${col} record (${id}) to prevent duplicate accounting/stock mutations.`
                : `Skipped conflicting ${col} record (${id}) per Skip Conflicts policy.`,
            });
            continue;
          }

          if (conflictStrategy === 'keep_newer') {
            const localMs = toMillisSafe(localRec.updatedAt) || toMillisSafe(localRec.createdAt);
            const backupMs = toMillisSafe(rec.updatedAt) || toMillisSafe(rec.createdAt);
            if (localMs >= backupMs) {
              skippedRecordsCount += 1;
              conflictsCount += 1;
              conflictsLog.push({
                collection: col,
                recordId: id,
                action: 'kept_newer_local',
                reason: `Kept newer local ${col} record (${id}).`,
              });
              continue;
            }
          }

          finalById.set(id, rec);
          toSyncCol.push(rec);
          colRestored += 1;
          restoredRecordsCount += 1;
          conflictsCount += 1;
          conflictsLog.push({
            collection: col,
            recordId: id,
            action: 'replaced_with_backup',
            reason: `Updated local ${col} record (${id}) from backup.`,
          });
        } else {
          // full_restore with matching local ID
          const localMs = toMillisSafe(localRec.updatedAt) || toMillisSafe(localRec.createdAt);
          const backupMs = toMillisSafe(rec.updatedAt) || toMillisSafe(rec.createdAt);
          if (localMs > backupMs) {
            skippedRecordsCount += 1;
            conflictsCount += 1;
            conflictsLog.push({
              collection: col,
              recordId: id,
              action: 'kept_newer_local',
              reason: `Kept newer local ${col} record (${id}) during full restore.`,
            });
          } else {
            finalById.set(id, rec);
            toSyncCol.push(rec);
            colRestored += 1;
            restoredRecordsCount += 1;
          }
        }
      }
    }

    const mergedList = Array.from(finalById.values());
    await saveSnapshotCollection(targetOrganizationId, col, mergedList);
    restoredCollectionsCounts[col] = colRestored;
    recordsToCloudSync[col] = toSyncCol;
  }

  // Restore local sequences & preferences & authCache (settings/organization/warehouses)
  if (Array.isArray(settingsBundle.localSequences)) {
    for (const seq of settingsBundle.localSequences) {
      const seqKey = seq.key.includes(':') ? seq.key.split(':').slice(1).join(':') : seq.key;
      if (seqKey && typeof seq.value === 'number') {
        await setLocalSequenceValue(targetOrganizationId, seqKey, seq.value);
      }
    }
  }

  if (options.restoreSettings !== false) {
    if (Array.isArray(settingsBundle.preferences)) {
      for (const pref of settingsBundle.preferences) {
        if (pref.key && typeof pref.key === 'string') {
          await savePreference(pref.key, pref.value);
        }
      }
    }

    const existingAuthCache = await loadOfflineAuthCache(userProfile.uid);
    const restoredOrg = settingsBundle.organization
      ? {
          ...settingsBundle.organization,
          id: targetOrganizationId,
        }
      : existingAuthCache?.organization || options.currentOrganization;
    const restoredSettings = settingsBundle.organizationSettings
      ? {
          ...settingsBundle.organizationSettings,
          organizationId: targetOrganizationId,
        }
      : existingAuthCache?.settings || options.currentSettings;
    const restoredWarehouses =
      incomingCollections.warehouses.length > 0
        ? (incomingCollections.warehouses as unknown as Warehouse[])
        : existingAuthCache?.warehouses || options.currentWarehouses;

    await saveOfflineAuthCache({
      uid: userProfile.uid,
      email: userProfile.email,
      emailVerified: existingAuthCache?.emailVerified ?? true,
      userProfile: existingAuthCache?.userProfile ?? userProfile,
      organization: restoredOrg || null,
      settings: restoredSettings || null,
      warehouses: restoredWarehouses,
      platformSettings: existingAuthCache?.platformSettings ?? null,
      isPlatformAdmin: Boolean(existingAuthCache?.isPlatformAdmin || isPlatformAdmin),
      updatedAt: Date.now(),
    });
  }

  // Restore images locally & queue missing/pending uploads
  throwIfAborted(signal);
  onProgress?.({
    phase: 'restoring',
    current: 5,
    total: 6,
    percent: 82,
    label: 'Restoring local image cache and queueing cloud media reconciliation...',
  });

  let restoredImagesLocalCount = 0;
  let queuedImagesCloudUploadCount = 0;

  for (const img of manifest.images || []) {
    throwIfAborted(signal);
    const blob = extractedImages.get(img.zipPath);
    if (!blob || blob.size === 0) continue;

    if (img.isPendingLocalMedia && isLocalMediaUri(img.originalStoragePath)) {
      const mediaId = extractLocalMediaId(img.originalStoragePath);
      await savePendingMedia({
        id: mediaId,
        localUri: img.originalStoragePath,
        organizationId: targetOrganizationId,
        entityType: img.entityType,
        entityId: img.entityId,
        filename: img.filename,
        contentType: img.contentType || blob.type || 'image/jpeg',
        fileSize: blob.size,
        blob,
        status: 'pending',
        createdAt: Date.now(),
      });
      restoredImagesLocalCount += 1;

      await enqueueSyncOperation({
        id: makeEntityId('sync'),
        idempotencyKey: `upload_media_${mediaId}`,
        organizationId: targetOrganizationId,
        actorUid: userProfile.uid,
        actorName: userProfile.displayName,
        operationType: 'UPLOAD_MEDIA',
        summary: `Upload restored pending ${img.entityType} image (${img.filename})`,
        entityRefs: [],
        payload: {
          mediaId,
          localUri: img.originalStoragePath,
          organizationId: targetOrganizationId,
          entityType: img.entityType,
          entityId: img.entityId,
        },
      });
      queuedImagesCloudUploadCount += 1;
    } else {
      // Standard Supabase storagePath: store immediately in cachedImages so SignedImage displays offline!
      const effectiveStoragePath = remapOrgId
        ? img.originalStoragePath.replace(`${manifest.business.organizationId}/`, `${targetOrganizationId}/`)
        : img.originalStoragePath;

      await saveCachedImageBlob(effectiveStoragePath, targetOrganizationId, blob);
      restoredImagesLocalCount += 1;

      // Also save in pendingMedia so RESTORE_MEDIA sync can verify existence & upload to Supabase if missing
      const mediaId = `rest_${makeEntityId('med')}`;
      await savePendingMedia({
        id: mediaId,
        localUri: `local-media://${mediaId}`,
        organizationId: targetOrganizationId,
        entityType: img.entityType,
        entityId: img.entityId,
        filename: img.filename,
        contentType: img.contentType || blob.type || 'image/jpeg',
        fileSize: blob.size,
        blob,
        status: 'pending',
        createdAt: Date.now(),
      });

      await enqueueSyncOperation({
        id: makeEntityId('sync'),
        idempotencyKey: `restore_media_${targetOrganizationId}_${effectiveStoragePath}`,
        organizationId: targetOrganizationId,
        actorUid: userProfile.uid,
        actorName: userProfile.displayName,
        operationType: 'RESTORE_MEDIA',
        summary: `Verify & restore ${img.entityType} image (${img.filename}) to Supabase`,
        entityRefs: [],
        payload: {
          mediaId,
          targetStoragePath: effectiveStoragePath,
          organizationId: targetOrganizationId,
          entityType: img.entityType,
          entityId: img.entityId,
          assetId: img.assetId,
        },
      });
      queuedImagesCloudUploadCount += 1;
    }
  }

  // Enqueue collection sync batches marked as pending cloud reconciliation
  let queuedCloudSyncBatchesCount = 0;
  const BATCH_SIZE = 40;
  for (const col of RESTORE_SYNC_ORDER) {
    const colRecords = recordsToCloudSync[col] || [];
    for (let i = 0; i < colRecords.length; i += BATCH_SIZE) {
      const chunk = colRecords.slice(i, i + BATCH_SIZE);
      const batchId = makeEntityId('sync');
      await enqueueSyncOperation({
        id: batchId,
        idempotencyKey: `restore_${manifest.backupId}_${col}_${i}`,
        organizationId: targetOrganizationId,
        actorUid: userProfile.uid,
        actorName: userProfile.displayName,
        operationType: 'RESTORE_RECORD',
        summary: `Reconcile restored ${col} (${chunk.length} record${chunk.length === 1 ? '' : 's'}) with Firestore`,
        entityRefs: chunk.map((r) => ({ collection: col, id: String(r.id) })),
        payload: {
          collectionName: col,
          records: chunk,
          conflictStrategy:
            conflictStrategy === 'overwrite_local' ? 'overwrite_cloud' : conflictStrategy,
          backupId: manifest.backupId,
        },
      });
      queuedCloudSyncBatchesCount += 1;
    }
  }

  // Re-enqueue preserved pending offline operations from backup if applicable
  let restoredPendingOpsCount = 0;
  for (const op of incomingPendingOps) {
    if (!op || !op.operationType || !op.idempotencyKey) continue;
    await enqueueSyncOperation({
      id: op.id || makeEntityId('sync'),
      idempotencyKey: op.idempotencyKey,
      organizationId: targetOrganizationId,
      actorUid: userProfile.uid,
      actorName: userProfile.displayName,
      operationType: op.operationType,
      summary: op.summary || `Restored pending ${op.operationType}`,
      entityRefs: Array.isArray(op.entityRefs) ? op.entityRefs : [],
      payload: {
        ...(op.payload || {}),
        organizationId: targetOrganizationId,
      },
    });
    restoredPendingOpsCount += 1;
  }

  // Notify live React workspace listeners immediately
  notifyLocalSnapshotsUpdated(targetOrganizationId, ALL_SYNC_COLLECTIONS);

  const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
  if (isOnline) {
    try {
      const logId = makeEntityId('aud');
      await setDoc(doc(db, 'auditLogs', logId), {
        id: logId,
        organizationId: targetOrganizationId,
        action: 'BACKUP_RESTORED',
        entityType: 'backup',
        entityId: manifest.backupId,
        summary: `Restored local backup (${mode}): ${restoredRecordsCount} records, ${restoredImagesLocalCount} local images; queued ${queuedCloudSyncBatchesCount} sync batches.`,
        actorUid: auth.currentUser?.uid || userProfile.uid,
        actorName: userProfile.displayName,
        createdAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal
    }
  }

  onProgress?.({
    phase: 'complete',
    current: 6,
    total: 6,
    percent: 100,
    label: 'Local restore complete. Cloud reconciliation queued.',
  });

  return {
    success: true,
    mode,
    conflictStrategy,
    backupId: manifest.backupId,
    backupBusinessName: manifest.business.businessName,
    restoredRecordsCount,
    skippedRecordsCount,
    conflictsCount,
    restoredCollections: restoredCollectionsCounts,
    restoredImagesLocalCount,
    queuedImagesCloudUploadCount,
    missingImagesCount: manifest.missingImages.length,
    queuedCloudSyncBatchesCount,
    restoredPendingOpsCount,
    safetyBackup: safetyBackupInfo,
    conflictsLog,
    warnings,
    completedAt: Date.now(),
  };
}
