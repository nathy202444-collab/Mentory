import type { MediaEntityType } from '../types/mentory';
import type { BackupCompletenessStatus, SyncCollectionName } from './offlineDb';

export const BACKUP_FORMAT_VERSION = '1.0.0';
export const SUPPORTED_BACKUP_FORMAT_VERSIONS = ['1.0.0', '1.0'] as const;
export const APP_VERSION = '1.0.0';

export const MAX_BACKUP_ZIP_ENTRIES = 25_000;
export const MAX_BACKUP_UNCOMPRESSED_BYTES = 512 * 1024 * 1024; // 512 MB zip-bomb guard
export const MAX_SINGLE_ENTRY_BYTES = 64 * 1024 * 1024; // 64 MB per entry guard

export const COLLECTION_TO_ZIP_PATH: Record<SyncCollectionName, string> = {
  products: 'database/products.json',
  categories: 'database/categories.json',
  customers: 'database/customers.json',
  suppliers: 'database/suppliers.json',
  supplierProducts: 'database/supplier_products.json',
  purchaseOrders: 'database/purchase_orders.json',
  purchaseReceipts: 'database/purchase_receipts.json',
  supplierBills: 'database/supplier_bills.json',
  supplierPayments: 'database/supplier_payments.json',
  quotations: 'database/quotations.json',
  salesOrders: 'database/sales_orders.json',
  invoices: 'database/invoices.json',
  customerPayments: 'database/customer_payments.json',
  salesReturns: 'database/sales_returns.json',
  inventoryMovements: 'database/inventory_movements.json',
  stockCounts: 'database/stock_counts.json',
  warehouses: 'database/warehouses.json',
  auditLogs: 'database/audit_logs.json',
  notifications: 'database/notifications.json',
};

export const ZIP_PATH_TO_COLLECTION: Record<string, SyncCollectionName> = Object.fromEntries(
  Object.entries(COLLECTION_TO_ZIP_PATH).map(([col, path]) => [path, col as SyncCollectionName]),
) as Record<string, SyncCollectionName>;

export const ALL_SYNC_COLLECTIONS: SyncCollectionName[] = Object.keys(
  COLLECTION_TO_ZIP_PATH,
) as SyncCollectionName[];

// Transactional / immutable ledger collections where duplicate IDs or duplicate document numbers must be blocked
export const TRANSACTIONAL_COLLECTIONS = new Set<SyncCollectionName>([
  'inventoryMovements',
  'stockCounts',
  'quotations',
  'salesOrders',
  'invoices',
  'customerPayments',
  'salesReturns',
  'purchaseOrders',
  'purchaseReceipts',
  'supplierBills',
  'supplierPayments',
  'auditLogs',
]);

export interface BackupDatabaseFileEntry {
  collection: string;
  zipPath: string;
  recordCount: number;
  sha256: string;
  byteSize: number;
}

export interface BackupImageManifestEntry {
  zipPath: string;
  originalStoragePath: string;
  entityType: MediaEntityType;
  entityId: string;
  assetId?: string;
  filename: string;
  contentType: string;
  byteSize: number;
  sha256: string;
  source: 'cachedImages' | 'pendingMedia' | 'supabaseFetched' | 'cacheApi';
  isPendingLocalMedia: boolean;
}

export interface BackupMissingImageEntry {
  originalStoragePath: string;
  entityType: MediaEntityType;
  entityId: string;
  assetId?: string;
  reason: string;
}

export interface BackupManifest {
  backupFormatVersion: string;
  appVersion: string;
  backupId: string;
  createdAt: number;
  createdAtIso: string;
  mode: 'online' | 'offline';
  completenessStatus: BackupCompletenessStatus;
  warnings: string[];
  business: {
    organizationId: string;
    businessName: string;
    legalName?: string;
    currency?: string;
    timezone?: string;
    createdByUid: string;
    createdByName: string;
  };
  databaseFiles: BackupDatabaseFileEntry[];
  offlineFiles: BackupDatabaseFileEntry[];
  images: BackupImageManifestEntry[];
  missingImages: BackupMissingImageEntry[];
  counts: {
    totalRecords: number;
    collections: Record<string, number>;
    includedImages: number;
    missingImages: number;
    pendingOperations: number;
    pendingMedia: number;
  };
}

export interface BackupProgressState {
  phase:
    | 'preparing'
    | 'reading_db'
    | 'fetching_images'
    | 'packaging'
    | 'verifying'
    | 'extracting'
    | 'validating'
    | 'restoring'
    | 'complete';
  current: number;
  total: number;
  percent: number;
  label: string;
}

export interface ReferencedImageDescriptor {
  storagePath: string;
  entityType: MediaEntityType;
  entityId: string;
  assetId?: string;
  label?: string;
}

const ALLOWED_ZIP_EXTENSIONS = new Set(['json', 'txt', 'jpg', 'jpeg', 'png', 'webp']);

/**
 * Strictly validates and normalizes ZIP entry names to prevent path traversal,
 * Windows backslash escapes, null-byte injection, and unexpected binary executables.
 */
export function sanitizeZipEntryPath(rawPath: string): string | null {
  if (!rawPath || typeof rawPath !== 'string') return null;
  if (rawPath.includes('\0') || rawPath.includes('\\')) return null;
  if (rawPath.startsWith('/') || rawPath.startsWith('~') || /^[a-zA-Z]:/.test(rawPath)) return null;

  const trimmed = rawPath.replace(/\/+$/, '');
  if (!trimmed) return null;

  const segments = trimmed.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') return null;
    if (/[\x00-\x1f\x7f]/.test(seg)) return null;
  }

  const ext = trimmed.split('.').pop()?.toLowerCase() || '';
  if (!ALLOWED_ZIP_EXTENSIONS.has(ext)) return null;

  return trimmed;
}

export function isSupportedBackupVersion(version: unknown): boolean {
  if (typeof version !== 'string') return false;
  return (SUPPORTED_BACKUP_FORMAT_VERSIONS as readonly string[]).includes(version.trim());
}

export function buildSafeBackupFilename(businessName: string, timestampMs = Date.now()): string {
  const safeBiz = (businessName || 'BUSINESS')
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase()
    .slice(0, 32) || 'BUSINESS';
  const d = new Date(timestampMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const datePart = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
  return `MENTORY_BACKUP_${safeBiz}_${datePart}.zip`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export async function sha256Hex(input: Uint8Array | ArrayBuffer | string): Promise<string> {
  const bytes =
    typeof input === 'string'
      ? new TextEncoder().encode(input)
      : input instanceof Uint8Array
        ? input
        : new Uint8Array(input);

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);

  if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
    const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  // Deterministic fallback hash only if running in an unprivileged non-secure context without SubtleCrypto
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < copy.length; i++) {
    h1 ^= copy[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= copy[i] + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`.repeat(4);
}

export async function yieldToMainThread(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

export function toMillisSafe(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return Number.isFinite(ts) ? ts : 0;
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (ts instanceof Date) return ts.getTime();
  if (typeof ts === 'object') {
    const obj = ts as { seconds?: number; toDate?: () => Date };
    if (typeof obj.toDate === 'function') {
      try {
        return obj.toDate().getTime();
      } catch {
        return 0;
      }
    }
    if (typeof obj.seconds === 'number') {
      return obj.seconds * 1000;
    }
  }
  return 0;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener noreferrer';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 5000);
}
