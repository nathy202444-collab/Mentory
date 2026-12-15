import type {
  MediaEntityType,
  Organization,
  OrganizationSettings,
  PlatformSettings,
  UserProfile,
  Warehouse,
} from '../types/mentory';

const DB_NAME = 'mentory_offline_db';
const DB_VERSION = 2;

export type SyncCollectionName =
  | 'categories'
  | 'products'
  | 'suppliers'
  | 'supplierProducts'
  | 'inventoryMovements'
  | 'stockCounts'
  | 'customers'
  | 'quotations'
  | 'salesOrders'
  | 'invoices'
  | 'customerPayments'
  | 'salesReturns'
  | 'purchaseOrders'
  | 'purchaseReceipts'
  | 'supplierBills'
  | 'supplierPayments'
  | 'auditLogs'
  | 'notifications'
  | 'warehouses';

export type SyncOperationType =
  | 'CREATE_PRODUCT'
  | 'UPDATE_PRODUCT'
  | 'RECORD_MOVEMENT'
  | 'SAVE_STOCK_COUNT_DRAFT'
  | 'COMPLETE_STOCK_COUNT'
  | 'CREATE_QUOTATION'
  | 'UPDATE_QUOTATION'
  | 'UPDATE_QUOTATION_STATUS'
  | 'CREATE_SALES_ORDER'
  | 'UPDATE_SALES_ORDER'
  | 'UPDATE_SALES_ORDER_STATUS'
  | 'CREATE_INVOICE'
  | 'RECORD_CUSTOMER_PAYMENT'
  | 'PROCESS_SALES_RETURN'
  | 'CREATE_CUSTOMER'
  | 'UPDATE_CUSTOMER'
  | 'CREATE_CATEGORY'
  | 'UPDATE_CATEGORY'
  | 'CREATE_SUPPLIER'
  | 'UPDATE_SUPPLIER'
  | 'LINK_SUPPLIER_PRODUCT'
  | 'UNLINK_SUPPLIER_PRODUCT'
  | 'CREATE_PURCHASE_ORDER'
  | 'UPDATE_PURCHASE_ORDER'
  | 'UPDATE_PURCHASE_ORDER_STATUS'
  | 'RECEIVE_PURCHASE_ORDER'
  | 'CREATE_SUPPLIER_BILL'
  | 'RECORD_SUPPLIER_PAYMENT'
  | 'UPLOAD_MEDIA'
  | 'DELETE_MEDIA'
  | 'RESTORE_RECORD'
  | 'RESTORE_MEDIA';

export interface SyncEntityRef {
  collection: SyncCollectionName | 'organizations' | 'users';
  id: string;
}

export interface SyncQueueItem {
  id: string;
  idempotencyKey: string;
  organizationId: string;
  actorUid: string;
  actorName: string;
  operationType: SyncOperationType;
  summary: string;
  entityRefs: SyncEntityRef[];
  payload: Record<string, unknown>;
  status: 'pending' | 'syncing' | 'failed';
  attempts: number;
  nextRetryAt: number;
  lastError?: string;
  createdAt: number;
  updatedAt: number;
}

export interface SnapshotRecord<T = unknown> {
  key: string;
  organizationId: string;
  collectionName: SyncCollectionName;
  items: T[];
  updatedAt: number;
}

export interface OfflineAuthCacheRecord {
  uid: string;
  email: string;
  emailVerified: boolean;
  userProfile: UserProfile | null;
  organization: Organization | null;
  settings: OrganizationSettings | null;
  warehouses: Warehouse[];
  platformSettings: PlatformSettings | null;
  isPlatformAdmin: boolean;
  updatedAt: number;
}

export interface CachedImageRecord {
  storagePath: string;
  organizationId: string;
  blob: Blob;
  contentType: string;
  cachedAt: number;
}

export interface PendingMediaRecord {
  id: string;
  localUri: string;
  organizationId: string;
  entityType: MediaEntityType;
  entityId: string;
  replaceAssetId?: string;
  replaceStoragePath?: string;
  filename: string;
  contentType: string;
  fileSize: number;
  blob: Blob;
  status: 'pending' | 'uploading' | 'uploaded' | 'failed';
  uploadedStoragePath?: string;
  uploadedAssetId?: string;
  lastError?: string;
  createdAt: number;
}

export interface LocalSequenceState {
  key: string;
  value: number;
}

export type BackupCompletenessStatus = 'COMPLETE' | 'PARTIAL' | 'INCOMPLETE';

export interface BackupHistoryRecord {
  id: string;
  organizationId: string;
  businessName: string;
  filename: string;
  backupFormatVersion: string;
  appVersion: string;
  createdAt: number;
  createdByUid: string;
  createdByName: string;
  mode: 'online' | 'offline';
  status: BackupCompletenessStatus;
  verificationStatus: 'verified' | 'warnings' | 'failed';
  zipSizeBytes: number;
  totalRecords: number;
  includedImagesCount: number;
  missingImagesCount: number;
  pendingOperationsCount: number;
  checksumSha256: string;
  notes?: string;
}

export interface SafetyBackupRecord {
  id: string;
  organizationId: string;
  createdAt: number;
  createdByUid: string;
  reason: string;
  filename: string;
  zipBlob: Blob;
  totalRecords: number;
  zipSizeBytes: number;
}

export interface StorageQuotaEstimate {
  supported: boolean;
  usageBytes: number;
  quotaBytes: number;
  availableBytes: number;
  usagePercent: number;
}

export const LOCAL_MEDIA_PREFIX = 'local-media://';

export function isLocalMediaUri(value?: string | null): boolean {
  return Boolean(value && value.startsWith(LOCAL_MEDIA_PREFIX));
}

export function extractLocalMediaId(uri: string): string {
  return uri.slice(LOCAL_MEDIA_PREFIX.length);
}

/**
 * Strips non-cloneable Firestore Timestamp/FieldValue methods into plain JSON-safe
 * objects so IndexedDB structured cloning never fails.
 */
export function serializeForIndexedDb<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString() as unknown as T;
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => serializeForIndexedDb(item)) as unknown as T;
  }

  const obj = value as Record<string, unknown>;
  if (typeof obj.toDate === 'function') {
    try {
      const d = (obj.toDate as () => Date)();
      return { seconds: Math.floor(d.getTime() / 1000), nanoseconds: 0 } as unknown as T;
    } catch {
      return new Date().toISOString() as unknown as T;
    }
  }
  if ('_methodName' in obj) {
    // Firestore FieldValue sentinel (e.g., serverTimestamp()) -> current ISO string locally
    return new Date().toISOString() as unknown as T;
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'function' || v === undefined) continue;
    out[k] = serializeForIndexedDb(v);
  }
  return out as T;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openOfflineDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable in this browser context.'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains('snapshots')) {
        const store = db.createObjectStore('snapshots', { keyPath: 'key' });
        store.createIndex('organizationId', 'organizationId', { unique: false });
      }
      if (!db.objectStoreNames.contains('authCache')) {
        db.createObjectStore('authCache', { keyPath: 'uid' });
      }
      if (!db.objectStoreNames.contains('preferences')) {
        db.createObjectStore('preferences', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('cachedImages')) {
        const imgStore = db.createObjectStore('cachedImages', { keyPath: 'storagePath' });
        imgStore.createIndex('cachedAt', 'cachedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains('pendingMedia')) {
        const mediaStore = db.createObjectStore('pendingMedia', { keyPath: 'id' });
        mediaStore.createIndex('organizationId', 'organizationId', { unique: false });
        mediaStore.createIndex('status', 'status', { unique: false });
      }
      if (!db.objectStoreNames.contains('syncQueue')) {
        const qStore = db.createObjectStore('syncQueue', { keyPath: 'id' });
        qStore.createIndex('organizationId', 'organizationId', { unique: false });
        qStore.createIndex('status', 'status', { unique: false });
        qStore.createIndex('createdAt', 'createdAt', { unique: false });
      }
      if (!db.objectStoreNames.contains('localSequences')) {
        db.createObjectStore('localSequences', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('backupHistory')) {
        const bhStore = db.createObjectStore('backupHistory', { keyPath: 'id' });
        bhStore.createIndex('organizationId', 'organizationId', { unique: false });
        bhStore.createIndex('createdAt', 'createdAt', { unique: false });
      }
      if (!db.objectStoreNames.contains('safetyBackups')) {
        const sbStore = db.createObjectStore('safetyBackups', { keyPath: 'id' });
        sbStore.createIndex('organizationId', 'organizationId', { unique: false });
        sbStore.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error || new Error('Failed to open MENTORY offline database.'));
    };
  });

  return dbPromise;
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
  });
}

async function withStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => Promise<T>,
): Promise<T> {
  const db = await openOfflineDb();
  const tx = db.transaction(storeName, mode);
  const store = tx.objectStore(storeName);
  const result = await fn(store);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
  return result;
}

// ---------------------------------------------------------------------------
// Workspace Collection Snapshots
// ---------------------------------------------------------------------------

export async function saveSnapshotCollection<T>(
  organizationId: string,
  collectionName: SyncCollectionName,
  items: T[],
): Promise<void> {
  if (!organizationId) return;
  const key = `${organizationId}:${collectionName}`;
  const cleanItems = serializeForIndexedDb(items);
  await withStore('snapshots', 'readwrite', async (store) => {
    await idbReq(
      store.put({
        key,
        organizationId,
        collectionName,
        items: cleanItems,
        updatedAt: Date.now(),
      } satisfies SnapshotRecord<T>),
    );
  });
}

export async function loadSnapshotCollection<T>(
  organizationId: string,
  collectionName: SyncCollectionName,
): Promise<T[]> {
  if (!organizationId) return [];
  const key = `${organizationId}:${collectionName}`;
  try {
    const rec = await withStore('snapshots', 'readonly', (store) =>
      idbReq<SnapshotRecord<T> | undefined>(store.get(key)),
    );
    return Array.isArray(rec?.items) ? rec.items : [];
  } catch {
    return [];
  }
}

export async function loadAllSnapshotsForOrg(
  organizationId: string,
): Promise<Partial<Record<SyncCollectionName, unknown[]>>> {
  if (!organizationId) return {};
  try {
    const rows = await withStore('snapshots', 'readonly', (store) => {
      const idx = store.index('organizationId');
      return idbReq<SnapshotRecord[]>(idx.getAll(organizationId));
    });
    const out: Partial<Record<SyncCollectionName, unknown[]>> = {};
    for (const row of rows) {
      out[row.collectionName] = Array.isArray(row.items) ? row.items : [];
    }
    return out;
  } catch {
    return {};
  }
}

export async function deleteAllSnapshotsForOrg(organizationId: string): Promise<void> {
  if (!organizationId) return;
  await withStore('snapshots', 'readwrite', async (store) => {
    const idx = store.index('organizationId');
    const keys = await idbReq<IDBValidKey[]>(idx.getAllKeys(organizationId));
    for (const k of keys) {
      await idbReq(store.delete(k));
    }
  });
}

// ---------------------------------------------------------------------------
// Safe Offline Auth / Workspace Profile Cache (No passwords or raw tokens)
// ---------------------------------------------------------------------------

export async function saveOfflineAuthCache(record: OfflineAuthCacheRecord): Promise<void> {
  const clean = serializeForIndexedDb(record);
  await withStore('authCache', 'readwrite', async (store) => {
    await idbReq(store.put(clean));
  });
}

export async function loadOfflineAuthCache(uid: string): Promise<OfflineAuthCacheRecord | null> {
  if (!uid) return null;
  try {
    const rec = await withStore('authCache', 'readonly', (store) =>
      idbReq<OfflineAuthCacheRecord | undefined>(store.get(uid)),
    );
    return rec || null;
  } catch {
    return null;
  }
}

export async function clearOfflineAuthCache(uid?: string): Promise<void> {
  try {
    await withStore('authCache', 'readwrite', async (store) => {
      if (uid) {
        await idbReq(store.delete(uid));
      } else {
        await idbReq(store.clear());
      }
    });
  } catch {
    // Non-fatal
  }
}

// ---------------------------------------------------------------------------
// User Preferences
// ---------------------------------------------------------------------------

export async function savePreference<T>(key: string, value: T): Promise<void> {
  try {
    await withStore('preferences', 'readwrite', async (store) => {
      await idbReq(store.put({ key, value: serializeForIndexedDb(value), updatedAt: Date.now() }));
    });
  } catch {
    // Non-fatal
  }
}

export async function loadPreference<T>(key: string): Promise<T | null> {
  try {
    const rec = await withStore('preferences', 'readonly', (store) =>
      idbReq<{ key: string; value: T } | undefined>(store.get(key)),
    );
    return rec ? rec.value : null;
  } catch {
    return null;
  }
}

export async function listAllPreferences(): Promise<Array<{ key: string; value: unknown; updatedAt?: number }>> {
  try {
    return await withStore('preferences', 'readonly', (store) =>
      idbReq<Array<{ key: string; value: unknown; updatedAt?: number }>>(store.getAll()),
    );
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Local Offline Document Sequence Counter
// ---------------------------------------------------------------------------

export async function allocateLocalSequence(organizationId: string, key: string): Promise<number> {
  const fullKey = `${organizationId}:${key}`;
  return withStore('localSequences', 'readwrite', async (store) => {
    const existing = await idbReq<LocalSequenceState | undefined>(store.get(fullKey));
    const nextVal = (existing?.value || 0) + 1;
    await idbReq(store.put({ key: fullKey, value: nextVal }));
    return nextVal;
  });
}

export async function listLocalSequencesForOrg(organizationId: string): Promise<LocalSequenceState[]> {
  if (!organizationId) return [];
  try {
    const all = await withStore('localSequences', 'readonly', (store) =>
      idbReq<LocalSequenceState[]>(store.getAll()),
    );
    const prefix = `${organizationId}:`;
    return all.filter((item) => item.key.startsWith(prefix));
  } catch {
    return [];
  }
}

export async function setLocalSequenceValue(
  organizationId: string,
  key: string,
  value: number,
): Promise<void> {
  const fullKey = key.startsWith(`${organizationId}:`) ? key : `${organizationId}:${key}`;
  await withStore('localSequences', 'readwrite', async (store) => {
    const existing = await idbReq<LocalSequenceState | undefined>(store.get(fullKey));
    const nextVal = Math.max(existing?.value || 0, Math.max(0, Math.floor(value)));
    await idbReq(store.put({ key: fullKey, value: nextVal }));
  });
}

// ---------------------------------------------------------------------------
// Cached Images (Blob Store for Offline Display After Signed URLs Expire)
// ---------------------------------------------------------------------------

const MAX_CACHED_IMAGES = 250;

export async function saveCachedImageBlob(
  storagePath: string,
  organizationId: string,
  blob: Blob,
): Promise<void> {
  if (!storagePath || !blob || blob.size === 0) return;
  try {
    await withStore('cachedImages', 'readwrite', async (store) => {
      await idbReq(
        store.put({
          storagePath,
          organizationId,
          blob,
          contentType: blob.type || 'image/jpeg',
          cachedAt: Date.now(),
        } satisfies CachedImageRecord),
      );
      const count = await idbReq<number>(store.count());
      if (count > MAX_CACHED_IMAGES) {
        const idx = store.index('cachedAt');
        const all = await idbReq<CachedImageRecord[]>(idx.getAll());
        const toDelete = all.slice(0, all.length - MAX_CACHED_IMAGES);
        for (const item of toDelete) {
          await idbReq(store.delete(item.storagePath));
        }
      }
    });
  } catch {
    // Non-fatal quota / transient storage guard
  }
}

export async function loadCachedImageBlob(storagePath: string): Promise<Blob | null> {
  if (!storagePath) return null;
  try {
    const rec = await withStore('cachedImages', 'readonly', (store) =>
      idbReq<CachedImageRecord | undefined>(store.get(storagePath)),
    );
    return rec?.blob || null;
  } catch {
    return null;
  }
}

export async function deleteCachedImageBlob(storagePath: string): Promise<void> {
  if (!storagePath) return;
  try {
    await withStore('cachedImages', 'readwrite', async (store) => {
      await idbReq(store.delete(storagePath));
    });
  } catch {
    // Non-fatal
  }
}

export async function listCachedImagesForOrg(organizationId: string): Promise<CachedImageRecord[]> {
  if (!organizationId) return [];
  try {
    const all = await withStore('cachedImages', 'readonly', (store) =>
      idbReq<CachedImageRecord[]>(store.getAll()),
    );
    return all.filter(
      (item) =>
        item.organizationId === organizationId ||
        item.storagePath.startsWith(`${organizationId}/`),
    );
  } catch {
    return [];
  }
}

export async function deleteCachedImagesForOrg(organizationId: string): Promise<void> {
  if (!organizationId) return;
  try {
    await withStore('cachedImages', 'readwrite', async (store) => {
      const all = await idbReq<CachedImageRecord[]>(store.getAll());
      for (const item of all) {
        if (
          item.organizationId === organizationId ||
          item.storagePath.startsWith(`${organizationId}/`)
        ) {
          await idbReq(store.delete(item.storagePath));
        }
      }
    });
  } catch {
    // Non-fatal
  }
}

// ---------------------------------------------------------------------------
// Pending Offline Image Uploads
// ---------------------------------------------------------------------------

export async function savePendingMedia(record: PendingMediaRecord): Promise<void> {
  await withStore('pendingMedia', 'readwrite', async (store) => {
    await idbReq(store.put(record));
  });
}

export async function getPendingMedia(id: string): Promise<PendingMediaRecord | null> {
  if (!id) return null;
  try {
    const rec = await withStore('pendingMedia', 'readonly', (store) =>
      idbReq<PendingMediaRecord | undefined>(store.get(id)),
    );
    return rec || null;
  } catch {
    return null;
  }
}

export async function listPendingMediaForOrg(organizationId?: string): Promise<PendingMediaRecord[]> {
  try {
    const all = await withStore('pendingMedia', 'readonly', (store) => {
      if (organizationId) {
        return idbReq<PendingMediaRecord[]>(store.index('organizationId').getAll(organizationId));
      }
      return idbReq<PendingMediaRecord[]>(store.getAll());
    });
    return all.sort((a, b) => a.createdAt - b.createdAt);
  } catch {
    return [];
  }
}

export async function deletePendingMedia(id: string): Promise<void> {
  if (!id) return;
  try {
    await withStore('pendingMedia', 'readwrite', async (store) => {
      await idbReq(store.delete(id));
    });
  } catch {
    // Non-fatal
  }
}

export async function clearPendingMediaForOrg(organizationId: string): Promise<void> {
  if (!organizationId) return;
  try {
    await withStore('pendingMedia', 'readwrite', async (store) => {
      const keys = await idbReq<IDBValidKey[]>(store.index('organizationId').getAllKeys(organizationId));
      for (const key of keys) {
        await idbReq(store.delete(key));
      }
    });
  } catch {
    // Non-fatal
  }
}

// ---------------------------------------------------------------------------
// Persistent Synchronization Queue
// ---------------------------------------------------------------------------

const syncListeners = new Set<() => void>();

export function subscribeSyncQueueChanged(cb: () => void): () => void {
  syncListeners.add(cb);
  return () => {
    syncListeners.delete(cb);
  };
}

function notifySyncQueueChanged(): void {
  for (const cb of syncListeners) {
    try {
      cb();
    } catch {
      // Ignore subscriber error
    }
  }
}

export async function enqueueSyncOperation(
  item: Omit<SyncQueueItem, 'status' | 'attempts' | 'nextRetryAt' | 'createdAt' | 'updatedAt'>,
): Promise<SyncQueueItem> {
  const now = Date.now();
  const full: SyncQueueItem = {
    ...serializeForIndexedDb(item),
    status: 'pending',
    attempts: 0,
    nextRetryAt: now,
    createdAt: now,
    updatedAt: now,
  };
  await withStore('syncQueue', 'readwrite', async (store) => {
    // Deduplicate by idempotencyKey if already queued & not failed
    const existingAll = await idbReq<SyncQueueItem[]>(store.getAll());
    const dup = existingAll.find((x) => x.idempotencyKey === full.idempotencyKey);
    if (dup) {
      await idbReq(store.put({ ...dup, ...full, id: dup.id, createdAt: dup.createdAt }));
    } else {
      await idbReq(store.put(full));
    }
  });
  notifySyncQueueChanged();
  return full;
}

export async function listSyncQueue(organizationId?: string): Promise<SyncQueueItem[]> {
  try {
    const items = await withStore('syncQueue', 'readonly', (store) => {
      if (organizationId) {
        return idbReq<SyncQueueItem[]>(store.index('organizationId').getAll(organizationId));
      }
      return idbReq<SyncQueueItem[]>(store.getAll());
    });
    return items.sort((a, b) => a.createdAt - b.createdAt);
  } catch {
    return [];
  }
}

export async function updateSyncQueueItem(
  id: string,
  patch: Partial<Pick<SyncQueueItem, 'status' | 'attempts' | 'nextRetryAt' | 'lastError' | 'payload'>>,
): Promise<void> {
  await withStore('syncQueue', 'readwrite', async (store) => {
    const existing = await idbReq<SyncQueueItem | undefined>(store.get(id));
    if (!existing) return;
    await idbReq(
      store.put({
        ...existing,
        ...serializeForIndexedDb(patch),
        updatedAt: Date.now(),
      }),
    );
  });
  notifySyncQueueChanged();
}

export async function removeSyncQueueItem(id: string): Promise<void> {
  await withStore('syncQueue', 'readwrite', async (store) => {
    await idbReq(store.delete(id));
  });
  notifySyncQueueChanged();
}

export async function clearSyncQueueForOrg(organizationId: string): Promise<void> {
  if (!organizationId) return;
  await withStore('syncQueue', 'readwrite', async (store) => {
    const keys = await idbReq<IDBValidKey[]>(store.index('organizationId').getAllKeys(organizationId));
    for (const key of keys) {
      await idbReq(store.delete(key));
    }
  });
  notifySyncQueueChanged();
}

// ---------------------------------------------------------------------------
// Backup History & Safety Snapshots (Persisted in IndexedDB)
// ---------------------------------------------------------------------------

const MAX_BACKUP_HISTORY_PER_ORG = 50;
const MAX_SAFETY_BACKUPS_PER_ORG = 3;

export async function saveBackupHistoryRecord(record: BackupHistoryRecord): Promise<void> {
  const clean = serializeForIndexedDb(record);
  await withStore('backupHistory', 'readwrite', async (store) => {
    await idbReq(store.put(clean));
    const idx = store.index('organizationId');
    const orgRecords = await idbReq<BackupHistoryRecord[]>(idx.getAll(record.organizationId));
    if (orgRecords.length > MAX_BACKUP_HISTORY_PER_ORG) {
      orgRecords.sort((a, b) => a.createdAt - b.createdAt);
      const toRemove = orgRecords.slice(0, orgRecords.length - MAX_BACKUP_HISTORY_PER_ORG);
      for (const old of toRemove) {
        await idbReq(store.delete(old.id));
      }
    }
  });
}

export async function listBackupHistory(organizationId: string): Promise<BackupHistoryRecord[]> {
  if (!organizationId) return [];
  try {
    const rows = await withStore('backupHistory', 'readonly', (store) =>
      idbReq<BackupHistoryRecord[]>(store.index('organizationId').getAll(organizationId)),
    );
    return rows.sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export async function updateBackupHistoryVerification(
  id: string,
  verificationStatus: BackupHistoryRecord['verificationStatus'],
): Promise<void> {
  await withStore('backupHistory', 'readwrite', async (store) => {
    const existing = await idbReq<BackupHistoryRecord | undefined>(store.get(id));
    if (!existing) return;
    await idbReq(store.put({ ...existing, verificationStatus }));
  });
}

export async function saveSafetyBackupRecord(record: SafetyBackupRecord): Promise<void> {
  await withStore('safetyBackups', 'readwrite', async (store) => {
    await idbReq(store.put(record));
    const idx = store.index('organizationId');
    const orgRows = await idbReq<SafetyBackupRecord[]>(idx.getAll(record.organizationId));
    if (orgRows.length > MAX_SAFETY_BACKUPS_PER_ORG) {
      orgRows.sort((a, b) => a.createdAt - b.createdAt);
      const oldRows = orgRows.slice(0, orgRows.length - MAX_SAFETY_BACKUPS_PER_ORG);
      for (const old of oldRows) {
        await idbReq(store.delete(old.id));
      }
    }
  });
}

export async function listSafetyBackups(organizationId: string): Promise<SafetyBackupRecord[]> {
  if (!organizationId) return [];
  try {
    const rows = await withStore('safetyBackups', 'readonly', (store) =>
      idbReq<SafetyBackupRecord[]>(store.index('organizationId').getAll(organizationId)),
    );
    return rows.sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export async function deleteSafetyBackupRecord(id: string): Promise<void> {
  if (!id) return;
  try {
    await withStore('safetyBackups', 'readwrite', async (store) => {
      await idbReq(store.delete(id));
    });
  } catch {
    // Non-fatal
  }
}

export async function getBrowserStorageEstimate(): Promise<StorageQuotaEstimate> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
    return {
      supported: false,
      usageBytes: 0,
      quotaBytes: 0,
      availableBytes: Number.MAX_SAFE_INTEGER,
      usagePercent: 0,
    };
  }
  try {
    const est = await navigator.storage.estimate();
    const usageBytes = est.usage ?? 0;
    const quotaBytes = est.quota ?? 0;
    const availableBytes = Math.max(0, quotaBytes - usageBytes);
    const usagePercent = quotaBytes > 0 ? Math.min(100, Math.round((usageBytes / quotaBytes) * 100)) : 0;
    return {
      supported: true,
      usageBytes,
      quotaBytes,
      availableBytes,
      usagePercent,
    };
  } catch {
    return {
      supported: false,
      usageBytes: 0,
      quotaBytes: 0,
      availableBytes: Number.MAX_SAFE_INTEGER,
      usagePercent: 0,
    };
  }
}
