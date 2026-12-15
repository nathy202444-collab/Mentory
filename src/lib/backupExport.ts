import {
  BlobReader,
  BlobWriter,
  configure,
  TextReader,
  TextWriter,
  Uint8ArrayReader,
  Uint8ArrayWriter,
  ZipReader,
  ZipWriter,
  type FileEntry,
} from '@zip.js/zip.js';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from './firebase';
import { makeEntityId } from './inventoryService';
import {
  extractLocalMediaId,
  getBrowserStorageEstimate,
  getPendingMedia,
  isLocalMediaUri,
  listAllPreferences,
  listCachedImagesForOrg,
  listLocalSequencesForOrg,
  listPendingMediaForOrg,
  listSyncQueue,
  loadAllSnapshotsForOrg,
  loadCachedImageBlob,
  loadOfflineAuthCache,
  saveBackupHistoryRecord,
  serializeForIndexedDb,
  type BackupCompletenessStatus,
  type BackupHistoryRecord,
  type SyncCollectionName,
} from './offlineDb';
import { fetchStorageBlobForBackup } from './storageClient';
import {
  ALL_SYNC_COLLECTIONS,
  APP_VERSION,
  BACKUP_FORMAT_VERSION,
  buildSafeBackupFilename,
  COLLECTION_TO_ZIP_PATH,
  formatBytes,
  isSupportedBackupVersion,
  MAX_BACKUP_UNCOMPRESSED_BYTES,
  MAX_BACKUP_ZIP_ENTRIES,
  MAX_SINGLE_ENTRY_BYTES,
  sanitizeZipEntryPath,
  sha256Hex,
  yieldToMainThread,
  type BackupDatabaseFileEntry,
  type BackupImageManifestEntry,
  type BackupManifest,
  type BackupMissingImageEntry,
  type BackupProgressState,
  type ReferencedImageDescriptor,
} from './backupTypes';
import type {
  Category,
  MediaEntityType,
  Organization,
  OrganizationSettings,
  Product,
  Supplier,
  UserProfile,
  Warehouse,
} from '../types/mentory';

configure({ useWebWorkers: false });

export interface CreateBackupOptions {
  organizationId: string;
  organization: Organization | null;
  settings: OrganizationSettings | null;
  warehouses: Warehouse[];
  userProfile: UserProfile | null;
  includeOnlineImages?: boolean;
  skipHistoryPersist?: boolean;
  notes?: string;
  signal?: AbortSignal;
  onProgress?: (progress: BackupProgressState) => void;
}

export interface BackupVerificationResult {
  valid: boolean;
  manifest: BackupManifest | null;
  verifiedFiles: number;
  verifiedImages: number;
  checksumMismatches: string[];
  missingEntries: string[];
  errors: string[];
  warnings: string[];
  zipSizeBytes: number;
  zipChecksumSha256: string;
}

export interface CreateBackupResult {
  blob: Blob;
  filename: string;
  manifest: BackupManifest;
  historyRecord: BackupHistoryRecord;
  verification: BackupVerificationResult;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Backup operation was cancelled by the user.', 'AbortError');
  }
}

function sanitizeImageFilename(rawName: string, fallbackBase: string, contentType: string): string {
  const extFromMime =
    contentType === 'image/png'
      ? 'png'
      : contentType === 'image/webp'
        ? 'webp'
        : 'jpg';
  const cleaned = (rawName || '')
    .split('/')
    .pop()
    ?.replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 96);
  if (!cleaned) {
    return `${fallbackBase}.${extFromMime}`;
  }
  const hasValidExt = /\.(jpg|jpeg|png|webp)$/i.test(cleaned);
  return hasValidExt ? cleaned : `${cleaned}.${extFromMime}`;
}

async function tryMatchCacheApiBlob(storagePath: string): Promise<Blob | null> {
  if (typeof caches === 'undefined' || !storagePath) return null;
  try {
    const cacheNames = await caches.keys();
    for (const name of cacheNames) {
      const cache = await caches.open(name);
      const keys = await cache.keys();
      for (const req of keys) {
        if (req.url.includes(storagePath)) {
          const match = await cache.match(req);
          if (match && match.ok) {
            const blob = await match.blob();
            if (blob.size > 0) return blob;
          }
        }
      }
    }
  } catch {
    // Non-fatal Cache API fallback miss
  }
  return null;
}

function collectReferencedImages(params: {
  products: Product[];
  categories: Category[];
  suppliers: Supplier[];
  organization: Organization | null;
  userProfile: UserProfile | null;
}): ReferencedImageDescriptor[] {
  const refs: ReferencedImageDescriptor[] = [];
  const seen = new Set<string>();

  const pushRef = (
    storagePath: string | undefined,
    entityType: MediaEntityType,
    entityId: string,
    assetId?: string,
    label?: string,
  ) => {
    if (!storagePath || storagePath.startsWith('http://') || storagePath.startsWith('https://')) {
      return;
    }
    const key = `${entityType}:${entityId}:${storagePath}`;
    if (seen.has(key)) return;
    seen.add(key);
    refs.push({ storagePath, entityType, entityId, assetId, label });
  };

  for (const p of params.products) {
    pushRef(p.imageStoragePath, 'products', p.id, p.imageAssetId, p.name);
  }
  for (const c of params.categories) {
    pushRef(c.imageStoragePath, 'categories', c.id, c.imageAssetId, c.name);
  }
  for (const s of params.suppliers) {
    pushRef(s.logoStoragePath, 'suppliers', s.id, s.logoAssetId, s.name);
  }
  if (params.organization?.logoStoragePath) {
    pushRef(
      params.organization.logoStoragePath,
      'business',
      params.organization.id,
      params.organization.logoAssetId,
      params.organization.name,
    );
  }
  if (params.userProfile?.avatarStoragePath) {
    pushRef(
      params.userProfile.avatarStoragePath,
      'users',
      params.userProfile.uid,
      params.userProfile.avatarAssetId,
      params.userProfile.displayName,
    );
  }

  return refs;
}

function buildHumanReadableBackupInfo(manifest: BackupManifest): string {
  const lines: string[] = [
    '======================================================================',
    'MENTORY LOCAL OFFLINE BACKUP ARCHIVE',
    '======================================================================',
    `Backup ID             : ${manifest.backupId}`,
    `Business Name         : ${manifest.business.businessName}`,
    `Organization ID       : ${manifest.business.organizationId}`,
    `Created At            : ${manifest.createdAtIso}`,
    `Created By            : ${manifest.business.createdByName} (${manifest.business.createdByUid})`,
    `Backup Mode           : ${manifest.mode.toUpperCase()}`,
    `Completeness Status   : ${manifest.completenessStatus}`,
    `Backup Format Version : ${manifest.backupFormatVersion}`,
    `Application Version   : ${manifest.appVersion}`,
    '',
    '--- SUMMARY COUNTS ---',
    `Total Database Records: ${manifest.counts.totalRecords}`,
    `Included Images       : ${manifest.counts.includedImages}`,
    `Missing Images        : ${manifest.counts.missingImages}`,
    `Pending Sync Ops      : ${manifest.counts.pendingOperations}`,
    `Pending Media Queue   : ${manifest.counts.pendingMedia}`,
    '',
    '--- COLLECTION BREAKDOWN ---',
  ];

  for (const file of manifest.databaseFiles) {
    lines.push(
      `  - ${file.collection.padEnd(22, ' ')} : ${String(file.recordCount).padStart(6, ' ')} records  (${formatBytes(file.byteSize)})`,
    );
  }

  lines.push('');
  lines.push('--- OFFLINE & SYNC METADATA ---');
  for (const file of manifest.offlineFiles) {
    lines.push(
      `  - ${file.collection.padEnd(22, ' ')} : ${String(file.recordCount).padStart(6, ' ')} entries  (${formatBytes(file.byteSize)})`,
    );
  }

  if (manifest.warnings.length > 0) {
    lines.push('');
    lines.push('--- WARNINGS ---');
    for (const w of manifest.warnings) {
      lines.push(`  ! ${w}`);
    }
  }

  if (manifest.missingImages.length > 0) {
    lines.push('');
    lines.push('--- MISSING / UNAVAILABLE IMAGES ---');
    for (const img of manifest.missingImages) {
      lines.push(
        `  * [${img.entityType}:${img.entityId}] ${img.originalStoragePath} — ${img.reason}`,
      );
    }
  }

  lines.push('');
  lines.push('Keep this ZIP file stored in a secure location.');
  lines.push('Restore via MENTORY Settings -> Local Backup & Recovery.');
  lines.push('======================================================================');
  return lines.join('\n');
}

export async function createLocalBackupArchive(
  options: CreateBackupOptions,
): Promise<CreateBackupResult> {
  const { organizationId, signal, onProgress } = options;
  if (!organizationId || organizationId === 'unassigned') {
    throw new Error('Select or sign in to an active business organization before creating a backup.');
  }

  throwIfAborted(signal);
  const now = Date.now();
  const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
  const backupId = makeEntityId('bkp');

  onProgress?.({
    phase: 'preparing',
    current: 0,
    total: 5,
    percent: 4,
    label: 'Checking local storage capacity and workspace metadata...',
  });

  const quota = await getBrowserStorageEstimate();
  const warnings: string[] = [];
  if (quota.supported && quota.availableBytes < 15 * 1024 * 1024) {
    warnings.push(
      `Low browser storage space detected (${formatBytes(quota.availableBytes)} remaining). Archive download will proceed without retaining extra local copies.`,
    );
  }

  throwIfAborted(signal);
  onProgress?.({
    phase: 'reading_db',
    current: 1,
    total: 5,
    percent: 14,
    label: 'Reading workspace collections and offline sync queue from IndexedDB...',
  });

  const [
    snapshots,
    syncQueue,
    pendingMediaList,
    cachedImagesForOrg,
    localSequences,
    preferences,
    authCache,
  ] = await Promise.all([
    loadAllSnapshotsForOrg(organizationId),
    listSyncQueue(organizationId),
    listPendingMediaForOrg(organizationId),
    listCachedImagesForOrg(organizationId),
    listLocalSequencesForOrg(organizationId),
    listAllPreferences(),
    options.userProfile?.uid ? loadOfflineAuthCache(options.userProfile.uid) : Promise.resolve(null),
  ]);

  throwIfAborted(signal);

  const organization = options.organization ?? authCache?.organization ?? null;
  const settings = options.settings ?? authCache?.settings ?? null;
  const warehouses =
    options.warehouses.length > 0
      ? options.warehouses
      : ((snapshots.warehouses as Warehouse[] | undefined) ?? authCache?.warehouses ?? []);

  // Ensure warehouses snapshot carries latest warehouse list
  const normalizedSnapshots: Record<SyncCollectionName, unknown[]> = {} as Record<
    SyncCollectionName,
    unknown[]
  >;
  for (const col of ALL_SYNC_COLLECTIONS) {
    if (col === 'warehouses') {
      normalizedSnapshots.warehouses = serializeForIndexedDb(
        warehouses.length > 0 ? warehouses : ((snapshots.warehouses as unknown[]) ?? []),
      );
    } else {
      normalizedSnapshots[col] = serializeForIndexedDb((snapshots[col] as unknown[]) ?? []);
    }
  }

  const businessName = organization?.name || 'Business Workspace';
  const filename = buildSafeBackupFilename(businessName, now);

  // Collect image references
  const products = (normalizedSnapshots.products as Product[]) || [];
  const categories = (normalizedSnapshots.categories as Category[]) || [];
  const suppliers = (normalizedSnapshots.suppliers as Supplier[]) || [];

  const referencedImages = collectReferencedImages({
    products,
    categories,
    suppliers,
    organization,
    userProfile: options.userProfile,
  });

  // Also include any pendingMedia not directly linked yet & any org cachedImages not in referencedImages
  const refPathSet = new Set(referencedImages.map((r) => r.storagePath));
  for (const pm of pendingMediaList) {
    if (!refPathSet.has(pm.localUri)) {
      refPathSet.add(pm.localUri);
      referencedImages.push({
        storagePath: pm.localUri,
        entityType: pm.entityType,
        entityId: pm.entityId,
        label: pm.filename,
      });
    }
  }
  for (const ci of cachedImagesForOrg) {
    if (!refPathSet.has(ci.storagePath)) {
      const parts = ci.storagePath.split('/');
      const eType = (parts[1] as MediaEntityType) || 'products';
      const eId = parts[2] || 'unknown';
      refPathSet.add(ci.storagePath);
      referencedImages.push({
        storagePath: ci.storagePath,
        entityType:
          eType === 'products' ||
          eType === 'categories' ||
          eType === 'suppliers' ||
          eType === 'business' ||
          eType === 'users'
            ? eType
            : 'products',
        entityId: eId,
      });
    }
  }

  const blobWriter = new BlobWriter('application/zip');
  const zipWriter = new ZipWriter(blobWriter, {
    level: 6,
    bufferedWrite: true,
  });

  const databaseFiles: BackupDatabaseFileEntry[] = [];
  const offlineFiles: BackupDatabaseFileEntry[] = [];
  const collectionCounts: Record<string, number> = {};
  let totalRecords = 0;

  // Package database JSON files incrementally
  const totalDbSteps = ALL_SYNC_COLLECTIONS.length + 5;
  let stepIndex = 0;

  for (const col of ALL_SYNC_COLLECTIONS) {
    throwIfAborted(signal);
    const items = normalizedSnapshots[col] || [];
    const zipPath = COLLECTION_TO_ZIP_PATH[col];
    const jsonText = JSON.stringify(items, null, 2);
    const bytes = new TextEncoder().encode(jsonText);
    const digest = await sha256Hex(bytes);

    await zipWriter.add(zipPath, new TextReader(jsonText));

    collectionCounts[col] = items.length;
    totalRecords += items.length;
    databaseFiles.push({
      collection: col,
      zipPath,
      recordCount: items.length,
      sha256: digest,
      byteSize: bytes.byteLength,
    });

    stepIndex += 1;
    if (stepIndex % 4 === 0) {
      onProgress?.({
        phase: 'packaging',
        current: stepIndex,
        total: totalDbSteps + referencedImages.length,
        percent: Math.min(50, 15 + Math.round((stepIndex / totalDbSteps) * 30)),
        label: `Packaging ${col} (${items.length} records)...`,
      });
      await yieldToMainThread();
    }
  }

  // Settings & business config JSON
  const settingsBundle = serializeForIndexedDb({
    organization,
    organizationSettings: settings,
    preferences,
    localSequences,
  });
  const settingsJson = JSON.stringify(settingsBundle, null, 2);
  const settingsBytes = new TextEncoder().encode(settingsJson);
  const settingsSha = await sha256Hex(settingsBytes);
  await zipWriter.add('database/settings.json', new TextReader(settingsJson));
  databaseFiles.push({
    collection: 'settings',
    zipPath: 'database/settings.json',
    recordCount: 1,
    sha256: settingsSha,
    byteSize: settingsBytes.byteLength,
  });

  // Safe User Profile metadata (zero credentials/tokens)
  const safeUsers = options.userProfile
    ? [
        serializeForIndexedDb({
          uid: options.userProfile.uid,
          organizationId: options.userProfile.organizationId,
          email: options.userProfile.email,
          displayName: options.userProfile.displayName,
          fullName: options.userProfile.fullName,
          phone: options.userProfile.phone,
          role: options.userProfile.role,
          status: options.userProfile.status,
          avatarStoragePath: options.userProfile.avatarStoragePath,
          avatarAssetId: options.userProfile.avatarAssetId,
        }),
      ]
    : [];
  const usersJson = JSON.stringify(safeUsers, null, 2);
  const usersBytes = new TextEncoder().encode(usersJson);
  const usersSha = await sha256Hex(usersBytes);
  await zipWriter.add('database/users.json', new TextReader(usersJson));
  databaseFiles.push({
    collection: 'users',
    zipPath: 'database/users.json',
    recordCount: safeUsers.length,
    sha256: usersSha,
    byteSize: usersBytes.byteLength,
  });
  collectionCounts.users = safeUsers.length;
  totalRecords += safeUsers.length;

  // Offline pending operations & sync metadata
  const pendingOpsClean = serializeForIndexedDb(syncQueue);
  const pendingOpsJson = JSON.stringify(pendingOpsClean, null, 2);
  const pendingOpsBytes = new TextEncoder().encode(pendingOpsJson);
  const pendingOpsSha = await sha256Hex(pendingOpsBytes);
  await zipWriter.add('offline/pending_operations.json', new TextReader(pendingOpsJson));
  offlineFiles.push({
    collection: 'pending_operations',
    zipPath: 'offline/pending_operations.json',
    recordCount: syncQueue.length,
    sha256: pendingOpsSha,
    byteSize: pendingOpsBytes.byteLength,
  });

  const pendingMediaMeta = serializeForIndexedDb(
    pendingMediaList.map(({ blob: _blob, ...rest }) => rest),
  );
  const pendingMediaJson = JSON.stringify(pendingMediaMeta, null, 2);
  const pendingMediaBytes = new TextEncoder().encode(pendingMediaJson);
  const pendingMediaSha = await sha256Hex(pendingMediaBytes);
  await zipWriter.add('offline/pending_media.json', new TextReader(pendingMediaJson));
  offlineFiles.push({
    collection: 'pending_media',
    zipPath: 'offline/pending_media.json',
    recordCount: pendingMediaMeta.length,
    sha256: pendingMediaSha,
    byteSize: pendingMediaBytes.byteLength,
  });

  const syncMetadataObj = serializeForIndexedDb({
    generatedAt: now,
    organizationId,
    mode: isOnline ? 'online' : 'offline',
    pendingOperationsCount: syncQueue.length,
    failedOperationsCount: syncQueue.filter((q) => q.status === 'failed').length,
    pendingMediaCount: pendingMediaList.length,
    cachedImagesCount: cachedImagesForOrg.length,
    localSequences,
  });
  const syncMetaJson = JSON.stringify(syncMetadataObj, null, 2);
  const syncMetaBytes = new TextEncoder().encode(syncMetaJson);
  const syncMetaSha = await sha256Hex(syncMetaBytes);
  await zipWriter.add('offline/sync_metadata.json', new TextReader(syncMetaJson));
  offlineFiles.push({
    collection: 'sync_metadata',
    zipPath: 'offline/sync_metadata.json',
    recordCount: 1,
    sha256: syncMetaSha,
    byteSize: syncMetaBytes.byteLength,
  });

  // Collect & stream image binaries into ZIP
  const includedImages: BackupImageManifestEntry[] = [];
  const missingImages: BackupMissingImageEntry[] = [];
  const usedZipPaths = new Set<string>();

  for (let i = 0; i < referencedImages.length; i++) {
    throwIfAborted(signal);
    const ref = referencedImages[i];

    onProgress?.({
      phase: 'fetching_images',
      current: i + 1,
      total: Math.max(1, referencedImages.length),
      percent: 50 + Math.round(((i + 1) / Math.max(1, referencedImages.length)) * 38),
      label: `Processing image ${i + 1} of ${referencedImages.length}...`,
    });

    let blob: Blob | null = null;
    let source: BackupImageManifestEntry['source'] = 'cachedImages';
    let origFilename = '';
    const isPendingLocal = isLocalMediaUri(ref.storagePath);

    if (isPendingLocal) {
      const mediaId = extractLocalMediaId(ref.storagePath);
      const pm = await getPendingMedia(mediaId);
      if (pm?.blob && pm.blob.size > 0) {
        blob = pm.blob;
        origFilename = pm.filename;
        source = 'pendingMedia';
      }
    } else {
      blob = await loadCachedImageBlob(ref.storagePath);
      if (blob && blob.size > 0) {
        source = 'cachedImages';
      } else {
        blob = await tryMatchCacheApiBlob(ref.storagePath);
        if (blob && blob.size > 0) {
          source = 'cacheApi';
        } else if (isOnline && options.includeOnlineImages !== false) {
          try {
            blob = await fetchStorageBlobForBackup(ref.storagePath, organizationId, signal);
            if (blob && blob.size > 0) {
              source = 'supabaseFetched';
            }
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') throw err;
            blob = null;
          }
        }
      }
    }

    if (!blob || blob.size === 0) {
      missingImages.push({
        originalStoragePath: ref.storagePath,
        entityType: ref.entityType,
        entityId: ref.entityId,
        assetId: ref.assetId,
        reason: !isOnline
          ? 'Image binary was not cached locally while offline'
          : 'Image binary unavailable in local cache or remote storage',
      });
      continue;
    }

    const contentType = blob.type || 'image/jpeg';
    const rawName = origFilename || ref.storagePath.split('/').pop() || `${ref.entityId}.jpg`;
    const safeFilename = sanitizeImageFilename(rawName, ref.entityId, contentType);
    const folder = `images/${ref.entityType}`;
    let candidatePath = `${folder}/${ref.entityId}_${safeFilename}`;
    let counter = 2;
    while (usedZipPaths.has(candidatePath)) {
      candidatePath = `${folder}/${ref.entityId}_${counter}_${safeFilename}`;
      counter += 1;
    }
    usedZipPaths.add(candidatePath);

    const buf = new Uint8Array(await blob.arrayBuffer());
    const imgSha = await sha256Hex(buf);
    await zipWriter.add(candidatePath, new Uint8ArrayReader(buf), { level: 0 }); // Images already compressed

    includedImages.push({
      zipPath: candidatePath,
      originalStoragePath: ref.storagePath,
      entityType: ref.entityType,
      entityId: ref.entityId,
      assetId: ref.assetId,
      filename: safeFilename,
      contentType,
      byteSize: buf.byteLength,
      sha256: imgSha,
      source,
      isPendingLocalMedia: isPendingLocal,
    });

    if (i % 5 === 0) {
      await yieldToMainThread();
    }
  }

  let completenessStatus: BackupCompletenessStatus = 'COMPLETE';
  if (missingImages.length > 0) {
    completenessStatus = 'PARTIAL';
    warnings.push(
      `${missingImages.length} referenced image(s) were unavailable locally and excluded from this archive.`,
    );
  }
  if (syncQueue.length > 0) {
    warnings.push(
      `${syncQueue.length} pending offline operation(s) were not yet synced to cloud and are preserved inside offline/pending_operations.json.`,
    );
  }

  const manifest: BackupManifest = {
    backupFormatVersion: BACKUP_FORMAT_VERSION,
    appVersion: APP_VERSION,
    backupId,
    createdAt: now,
    createdAtIso: new Date(now).toISOString(),
    mode: isOnline ? 'online' : 'offline',
    completenessStatus,
    warnings,
    business: {
      organizationId,
      businessName,
      legalName: organization?.legalName,
      currency: settings?.currency,
      timezone: settings?.timezone,
      createdByUid: options.userProfile?.uid || 'unknown',
      createdByName: options.userProfile?.displayName || 'Administrator',
    },
    databaseFiles,
    offlineFiles,
    images: includedImages,
    missingImages,
    counts: {
      totalRecords,
      collections: collectionCounts,
      includedImages: includedImages.length,
      missingImages: missingImages.length,
      pendingOperations: syncQueue.length,
      pendingMedia: pendingMediaList.length,
    },
  };

  throwIfAborted(signal);
  const infoText = buildHumanReadableBackupInfo(manifest);
  await zipWriter.add('backup-info.txt', new TextReader(infoText));
  await zipWriter.add('manifest.json', new TextReader(JSON.stringify(manifest, null, 2)));

  onProgress?.({
    phase: 'packaging',
    current: 9,
    total: 10,
    percent: 92,
    label: 'Finalizing ZIP archive stream...',
  });

  const zipBlob = await zipWriter.close();

  throwIfAborted(signal);
  onProgress?.({
    phase: 'verifying',
    current: 10,
    total: 10,
    percent: 96,
    label: 'Verifying backup archive integrity and SHA-256 checksums...',
  });

  const verification = await verifyBackupZipBlob(zipBlob);
  if (!verification.valid) {
    throw new Error(
      `Generated backup failed integrity verification: ${verification.errors[0] || 'Unknown error'}`,
    );
  }

  const historyRecord: BackupHistoryRecord = {
    id: backupId,
    organizationId,
    businessName,
    filename,
    backupFormatVersion: BACKUP_FORMAT_VERSION,
    appVersion: APP_VERSION,
    createdAt: now,
    createdByUid: options.userProfile?.uid || 'unknown',
    createdByName: options.userProfile?.displayName || 'Administrator',
    mode: isOnline ? 'online' : 'offline',
    status: completenessStatus,
    verificationStatus:
      verification.errors.length > 0
        ? 'failed'
        : verification.warnings.length > 0 || missingImages.length > 0
          ? 'warnings'
          : 'verified',
    zipSizeBytes: zipBlob.size,
    totalRecords,
    includedImagesCount: includedImages.length,
    missingImagesCount: missingImages.length,
    pendingOperationsCount: syncQueue.length,
    checksumSha256: verification.zipChecksumSha256,
    notes: options.notes,
  };

  if (!options.skipHistoryPersist) {
    try {
      await saveBackupHistoryRecord(historyRecord);
    } catch {
      // Non-fatal if browser quota prevents writing history record
    }
  }

  // Record audit log entry when online (never fail offline backup creation)
  if (isOnline && options.userProfile?.uid && !options.skipHistoryPersist) {
    try {
      const logId = makeEntityId('aud');
      await setDoc(doc(db, 'auditLogs', logId), {
        id: logId,
        organizationId,
        action: 'BACKUP_CREATED',
        entityType: 'backup',
        entityId: backupId,
        summary: `Created ${completenessStatus} local ZIP backup (${totalRecords} records, ${includedImages.length} images).`,
        actorUid: auth.currentUser?.uid || options.userProfile.uid,
        actorName: options.userProfile.displayName,
        createdAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal if audit log write is offline or throttled
    }
  }

  onProgress?.({
    phase: 'complete',
    current: 10,
    total: 10,
    percent: 100,
    label: 'Backup package verified and ready.',
  });

  return {
    blob: zipBlob,
    filename,
    manifest,
    historyRecord,
    verification,
  };
}

export async function verifyBackupZipBlob(
  zipBlob: Blob,
  signal?: AbortSignal,
): Promise<BackupVerificationResult> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const checksumMismatches: string[] = [];
  const missingEntries: string[] = [];
  let manifest: BackupManifest | null = null;
  let verifiedFiles = 0;
  let verifiedImages = 0;

  const zipBytes = new Uint8Array(await zipBlob.arrayBuffer());
  const zipChecksumSha256 = await sha256Hex(zipBytes);

  const zipReader = new ZipReader(new BlobReader(zipBlob));
  try {
    const entries = await zipReader.getEntries();
    if (entries.length > MAX_BACKUP_ZIP_ENTRIES) {
      errors.push(`Archive contains ${entries.length} entries, exceeding safe limit of ${MAX_BACKUP_ZIP_ENTRIES}.`);
      return {
        valid: false,
        manifest: null,
        verifiedFiles: 0,
        verifiedImages: 0,
        checksumMismatches,
        missingEntries,
        errors,
        warnings,
        zipSizeBytes: zipBlob.size,
        zipChecksumSha256,
      };
    }

    let totalUncompressed = 0;
    const safeEntryMap = new Map<string, FileEntry>();

    for (const entry of entries) {
      throwIfAborted(signal);
      if (entry.directory) continue;
      const safePath = sanitizeZipEntryPath(entry.filename);
      if (!safePath) {
        errors.push(`Unsafe or disallowed archive entry path detected: "${entry.filename}".`);
        continue;
      }
      if (entry.uncompressedSize > MAX_SINGLE_ENTRY_BYTES) {
        errors.push(`Archive entry "${safePath}" exceeds maximum allowed size.`);
        continue;
      }
      totalUncompressed += entry.uncompressedSize;
      if (totalUncompressed > MAX_BACKUP_UNCOMPRESSED_BYTES) {
        errors.push('Archive total uncompressed size exceeds 512 MB safety threshold.');
        break;
      }
      safeEntryMap.set(safePath, entry);
    }

    const manifestEntry = safeEntryMap.get('manifest.json');
    if (!manifestEntry || !manifestEntry.getData) {
      errors.push('Missing manifest.json inside backup ZIP archive.');
      return {
        valid: false,
        manifest: null,
        verifiedFiles: 0,
        verifiedImages: 0,
        checksumMismatches,
        missingEntries,
        errors,
        warnings,
        zipSizeBytes: zipBlob.size,
        zipChecksumSha256,
      };
    }

    try {
      const rawManifestText = await manifestEntry.getData(new TextWriter());
      const parsed = JSON.parse(rawManifestText) as BackupManifest;
      if (!parsed || typeof parsed !== 'object' || !parsed.business?.organizationId) {
        errors.push('manifest.json is missing required business metadata.');
      } else if (!isSupportedBackupVersion(parsed.backupFormatVersion)) {
        errors.push(`Unsupported backup format version: ${String(parsed.backupFormatVersion || 'unknown')}.`);
      } else {
        manifest = parsed;
      }
    } catch (err) {
      errors.push(`Unable to parse manifest.json: ${err instanceof Error ? err.message : 'Invalid JSON'}`);
    }

    if (!manifest) {
      return {
        valid: false,
        manifest: null,
        verifiedFiles: 0,
        verifiedImages: 0,
        checksumMismatches,
        missingEntries,
        errors,
        warnings,
        zipSizeBytes: zipBlob.size,
        zipChecksumSha256,
      };
    }

    // Verify all database & offline files listed in manifest
    const allDataEntries = [...(manifest.databaseFiles || []), ...(manifest.offlineFiles || [])];
    for (const df of allDataEntries) {
      throwIfAborted(signal);
      const entry = safeEntryMap.get(df.zipPath);
      if (!entry || !entry.getData) {
        missingEntries.push(df.zipPath);
        errors.push(`Missing database file in ZIP: ${df.zipPath}`);
        continue;
      }
      const bytes = await entry.getData(new Uint8ArrayWriter());
      const actualSha = await sha256Hex(bytes);
      if (df.sha256 && actualSha !== df.sha256) {
        checksumMismatches.push(df.zipPath);
        errors.push(`SHA-256 checksum mismatch for ${df.zipPath}`);
      } else {
        verifiedFiles += 1;
      }
    }

    // Verify all included images listed in manifest
    for (let i = 0; i < (manifest.images || []).length; i++) {
      throwIfAborted(signal);
      const img = manifest.images[i];
      const entry = safeEntryMap.get(img.zipPath);
      if (!entry || !entry.getData) {
        missingEntries.push(img.zipPath);
        errors.push(`Missing image file in ZIP: ${img.zipPath}`);
        continue;
      }
      const bytes = await entry.getData(new Uint8ArrayWriter());
      const actualSha = await sha256Hex(bytes);
      if (img.sha256 && actualSha !== img.sha256) {
        checksumMismatches.push(img.zipPath);
        errors.push(`SHA-256 checksum mismatch for image ${img.zipPath}`);
      } else {
        verifiedImages += 1;
      }
      if (i % 10 === 0) await yieldToMainThread();
    }

    if (manifest.completenessStatus !== 'COMPLETE' || (manifest.missingImages?.length || 0) > 0) {
      warnings.push(
        `Archive is marked ${manifest.completenessStatus}: ${manifest.missingImages?.length || 0} image(s) were not cached locally during export.`,
      );
    }
  } finally {
    await zipReader.close();
  }

  return {
    valid: errors.length === 0,
    manifest,
    verifiedFiles,
    verifiedImages,
    checksumMismatches,
    missingEntries,
    errors,
    warnings,
    zipSizeBytes: zipBlob.size,
    zipChecksumSha256,
  };
}
