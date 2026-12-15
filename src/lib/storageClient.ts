import { deleteDoc, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { makeEntityId } from './inventoryService';
import {
  deleteCachedImageBlob,
  deletePendingMedia,
  enqueueSyncOperation,
  extractLocalMediaId,
  getPendingMedia,
  isLocalMediaUri,
  listSyncQueue,
  loadCachedImageBlob,
  LOCAL_MEDIA_PREFIX,
  removeSyncQueueItem,
  saveCachedImageBlob,
  savePendingMedia,
} from './offlineDb';
import type { MediaAsset, MediaEntityType } from '../types/mentory';

export const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_IMAGE_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export interface StorageStatusResponse {
  configured: boolean;
  bucketReady: boolean;
  bucketName: string;
  maxFileSizeBytes: number;
  allowedMimeTypes: string[];
  message: string;
}

export interface UploadImageResult {
  asset: MediaAsset;
  signedUrl: string;
  alreadyExisted?: boolean;
}

interface SignedUrlCacheEntry {
  url: string;
  expiresAt: number;
}

const signedUrlCache = new Map<string, SignedUrlCacheEntry>();
const inflightImageFetches = new Set<string>();

async function getIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication required before accessing image storage.');
  }
  return user.getIdToken();
}

let cachedStorageStatus: { data: StorageStatusResponse; expiresAt: number } | null = null;

function normalizeClientMime(file: File): string {
  const lower = (file.type || '').toLowerCase().trim();
  if (lower === 'image/jpg' || lower === 'image/pjpeg') return 'image/jpeg';
  if (!lower) {
    const ext = file.name.split('.').pop()?.toLowerCase();
    if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
    if (ext === 'png') return 'image/png';
    if (ext === 'webp') return 'image/webp';
  }
  return lower;
}

export function validateImageFileClient(file: File): string | null {
  const normalizedMime = normalizeClientMime(file);
  if (!ALLOWED_IMAGE_MIME_TYPES.includes(normalizedMime as (typeof ALLOWED_IMAGE_MIME_TYPES)[number])) {
    return 'Unsupported image format. Please choose a JPEG, PNG, or WebP file.';
  }
  if (file.size <= 0) {
    return 'Selected file is empty.';
  }
  if (file.size > MAX_IMAGE_FILE_SIZE_BYTES) {
    return 'Image exceeds the 5 MB size limit. Please compress or choose a smaller file.';
  }
  return null;
}

export async function fetchStorageStatus(forceRefresh = false): Promise<StorageStatusResponse> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      configured: true,
      bucketReady: true,
      bucketName: 'mentory-assets',
      maxFileSizeBytes: MAX_IMAGE_FILE_SIZE_BYTES,
      allowedMimeTypes: Array.from(ALLOWED_IMAGE_MIME_TYPES),
      message: 'Offline mode: selected images are cached locally and uploaded when online.',
    };
  }
  if (!forceRefresh && cachedStorageStatus && cachedStorageStatus.expiresAt > Date.now()) {
    return cachedStorageStatus.data;
  }
  const token = await getIdToken();
  const res = await fetch('/api/storage/status', {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to check Supabase Storage status');
  }
  const typed = data as StorageStatusResponse;
  cachedStorageStatus = { data: typed, expiresAt: Date.now() + 60_000 };
  return typed;
}

export async function warmCachedImageFromUrl(
  storagePath: string,
  url: string,
  organizationId = 'shared',
): Promise<void> {
  if (!storagePath || !url || isLocalMediaUri(storagePath)) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  if (inflightImageFetches.has(storagePath)) return;

  inflightImageFetches.add(storagePath);
  try {
    const existing = await loadCachedImageBlob(storagePath);
    if (existing) return;
    const res = await fetch(url, { mode: 'cors' });
    if (!res.ok) return;
    const blob = await res.blob();
    if (blob.size > 0 && blob.size <= MAX_IMAGE_FILE_SIZE_BYTES) {
      await saveCachedImageBlob(storagePath, organizationId, blob);
    }
  } catch {
    // Non-fatal if CORS or transient network error prevents background caching
  } finally {
    inflightImageFetches.delete(storagePath);
  }
}

export async function queueOfflineImageUpload(params: {
  file: File;
  organizationId: string;
  entityType: MediaEntityType;
  entityId: string;
  replaceAssetId?: string;
  replaceStoragePath?: string;
  actorUid?: string;
  actorName?: string;
}): Promise<{ localUri: string; mediaId: string }> {
  if (!params.organizationId || !params.entityId) {
    throw new Error('Missing organization or entity reference for image upload.');
  }
  const validationError = validateImageFileClient(params.file);
  if (validationError) {
    throw new Error(validationError);
  }

  const normalizedMime = normalizeClientMime(params.file);
  const mediaId = makeEntityId('med');
  const localUri = `${LOCAL_MEDIA_PREFIX}${mediaId}`;
  const blob = new Blob([await params.file.arrayBuffer()], { type: normalizedMime });

  // If replacing a previous offline-only pending image, remove that un-uploaded item
  if (params.replaceStoragePath && isLocalMediaUri(params.replaceStoragePath)) {
    const oldMediaId = extractLocalMediaId(params.replaceStoragePath);
    await deletePendingMedia(oldMediaId);
    const queue = await listSyncQueue(params.organizationId);
    const oldJob = queue.find(
      (q) => q.operationType === 'UPLOAD_MEDIA' && q.payload?.mediaId === oldMediaId,
    );
    if (oldJob) {
      await removeSyncQueueItem(oldJob.id);
    }
  }

  await savePendingMedia({
    id: mediaId,
    localUri,
    organizationId: params.organizationId,
    entityType: params.entityType,
    entityId: params.entityId,
    replaceAssetId: params.replaceAssetId,
    replaceStoragePath:
      params.replaceStoragePath && !isLocalMediaUri(params.replaceStoragePath)
        ? params.replaceStoragePath
        : undefined,
    filename: params.file.name || `${mediaId}.jpg`,
    contentType: normalizedMime,
    fileSize: blob.size,
    blob,
    status: 'pending',
    createdAt: Date.now(),
  });

  const targetCollection =
    params.entityType === 'products'
      ? 'products'
      : params.entityType === 'categories'
        ? 'categories'
        : params.entityType === 'suppliers'
          ? 'suppliers'
          : params.entityType === 'business'
            ? 'organizations'
            : 'users';

  await enqueueSyncOperation({
    id: makeEntityId('sync'),
    idempotencyKey: `upload_media_${mediaId}`,
    organizationId: params.organizationId,
    actorUid: params.actorUid || auth.currentUser?.uid || 'offline_user',
    actorName: params.actorName || auth.currentUser?.displayName || 'Offline User',
    operationType: 'UPLOAD_MEDIA',
    summary: `Upload ${params.entityType} image (${params.file.name})`,
    entityRefs: [{ collection: targetCollection, id: params.entityId }],
    payload: {
      mediaId,
      localUri,
      organizationId: params.organizationId,
      entityType: params.entityType,
      entityId: params.entityId,
    },
  });

  return { localUri, mediaId };
}

export async function uploadManagedImage(params: {
  file: File;
  organizationId: string;
  entityType: MediaEntityType;
  entityId: string;
  replaceAssetId?: string;
  replaceStoragePath?: string;
  targetStoragePath?: string;
  onProgress?: (percent: number) => void;
}): Promise<UploadImageResult> {
  if (!params.organizationId || !params.entityId) {
    throw new Error('Missing organization or entity reference for image upload.');
  }
  const validationError = validateImageFileClient(params.file);
  if (validationError) {
    throw new Error(validationError);
  }

  const normalizedMime = normalizeClientMime(params.file);
  const uploadFile =
    params.file.type === normalizedMime
      ? params.file
      : new File([params.file], params.file.name, { type: normalizedMime });

  const token = await getIdToken();
  const formData = new FormData();
  formData.append('organizationId', params.organizationId);
  formData.append('entityType', params.entityType);
  formData.append('entityId', params.entityId);
  if (params.replaceStoragePath && !isLocalMediaUri(params.replaceStoragePath)) {
    formData.append('replaceStoragePath', params.replaceStoragePath);
  }
  if (params.targetStoragePath && !isLocalMediaUri(params.targetStoragePath)) {
    formData.append('targetStoragePath', params.targetStoragePath);
  }
  formData.append('file', uploadFile);

  const uploadResponse = await new Promise<{
    id: string;
    organizationId: string;
    entityType: MediaEntityType;
    entityId: string;
    bucketName: 'mentory-assets';
    storagePath: string;
    originalFilename: string;
    contentType: 'image/jpeg' | 'image/png' | 'image/webp';
    fileSize: number;
    uploadedBy: string;
    signedUrl: string;
    expiresIn: number;
    alreadyExisted?: boolean;
  }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/storage/upload');
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && params.onProgress) {
        const pct = Math.min(95, Math.round((event.loaded / event.total) * 100));
        params.onProgress(pct);
      }
    };

    xhr.onload = () => {
      try {
        const parsed = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 200 && xhr.status < 300) {
          params.onProgress?.(100);
          resolve(parsed);
        } else {
          if (parsed?.code === 'SUPABASE_NOT_CONFIGURED') {
            cachedStorageStatus = null;
          }
          reject(new Error(parsed?.error || `Upload failed with status ${xhr.status}`));
        }
      } catch {
        reject(new Error(`Upload failed with status ${xhr.status}`));
      }
    };

    xhr.onerror = () => reject(new Error('Network error while uploading image.'));
    xhr.send(formData);
  });

  // Record metadata in Firestore mediaAssets collection (avoid overwrite errors if asset already existed)
  const assetDoc: MediaAsset = {
    id: uploadResponse.id,
    organizationId: uploadResponse.organizationId,
    entityType: uploadResponse.entityType,
    entityId: uploadResponse.entityId,
    bucketName: uploadResponse.bucketName,
    storagePath: uploadResponse.storagePath,
    originalFilename: uploadResponse.originalFilename,
    contentType: uploadResponse.contentType,
    fileSize: uploadResponse.fileSize,
    uploadedBy: uploadResponse.uploadedBy,
    uploadedAt: serverTimestamp(),
  };

  if (!uploadResponse.alreadyExisted) {
    try {
      await setDoc(doc(db, 'mediaAssets', uploadResponse.id), assetDoc);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `mediaAssets/${uploadResponse.id}`);
    }
  }

  // Clean up replaced metadata doc if provided
  if (params.replaceAssetId && params.replaceAssetId !== uploadResponse.id) {
    try {
      await deleteDoc(doc(db, 'mediaAssets', params.replaceAssetId));
    } catch {
      // Non-fatal if old metadata was already removed
    }
  }

  if (params.replaceStoragePath && params.replaceStoragePath !== uploadResponse.storagePath) {
    signedUrlCache.delete(params.replaceStoragePath);
    void deleteCachedImageBlob(params.replaceStoragePath);
  }
  signedUrlCache.set(uploadResponse.storagePath, {
    url: uploadResponse.signedUrl,
    expiresAt: Date.now() + Math.max(60, uploadResponse.expiresIn - 300) * 1000,
  });

  // Immediately cache uploaded bytes in IndexedDB so it renders offline right away
  void saveCachedImageBlob(uploadResponse.storagePath, uploadResponse.organizationId, uploadFile);

  return {
    asset: assetDoc,
    signedUrl: uploadResponse.signedUrl,
    alreadyExisted: uploadResponse.alreadyExisted,
  };
}

export async function deleteManagedImage(params: {
  storagePath: string;
  assetId?: string;
  organizationId?: string;
}): Promise<void> {
  if (isLocalMediaUri(params.storagePath)) {
    const mediaId = extractLocalMediaId(params.storagePath);
    await deletePendingMedia(mediaId);
    const queue = await listSyncQueue(params.organizationId);
    const job = queue.find(
      (q) => q.operationType === 'UPLOAD_MEDIA' && q.payload?.mediaId === mediaId,
    );
    if (job) {
      await removeSyncQueueItem(job.id);
    }
    return;
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await deleteCachedImageBlob(params.storagePath);
    signedUrlCache.delete(params.storagePath);
    if (params.organizationId) {
      await enqueueSyncOperation({
        id: makeEntityId('sync'),
        idempotencyKey: `delete_media_${params.storagePath}`,
        organizationId: params.organizationId,
        actorUid: auth.currentUser?.uid || 'offline_user',
        actorName: auth.currentUser?.displayName || 'Offline User',
        operationType: 'DELETE_MEDIA',
        summary: 'Delete removed image from cloud storage',
        entityRefs: [],
        payload: {
          storagePath: params.storagePath,
          assetId: params.assetId,
        },
      });
    }
    return;
  }

  const token = await getIdToken();
  const res = await fetch('/api/storage/object', {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ storagePath: params.storagePath }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to delete image from Supabase Storage');
  }

  signedUrlCache.delete(params.storagePath);
  void deleteCachedImageBlob(params.storagePath);

  if (params.assetId) {
    try {
      await deleteDoc(doc(db, 'mediaAssets', params.assetId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `mediaAssets/${params.assetId}`);
    }
  }
}

export async function resolveSignedUrls(storagePaths: string[]): Promise<Record<string, string>> {
  const now = Date.now();
  const result: Record<string, string> = {};
  const missing: string[] = [];

  for (const p of storagePaths) {
    if (!p || isLocalMediaUri(p) || p.startsWith('http://') || p.startsWith('https://')) continue;
    const cached = signedUrlCache.get(p);
    if (cached && cached.expiresAt > now) {
      result[p] = cached.url;
    } else if (!missing.includes(p)) {
      missing.push(p);
    }
  }

  if (missing.length === 0) return result;
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return result;
  }

  try {
    const token = await getIdToken();
    const res = await fetch('/api/storage/signed-url', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ storagePaths: missing }),
    });

    if (!res.ok) {
      return result;
    }

    const data = (await res.json()) as { signedUrls?: Record<string, string>; expiresIn?: number };
    const ttlMs = Math.max(60, (data.expiresIn ?? 3600) - 300) * 1000;
    for (const [storagePath, signedUrl] of Object.entries(data.signedUrls ?? {})) {
      signedUrlCache.set(storagePath, { url: signedUrl, expiresAt: now + ttlMs });
      result[storagePath] = signedUrl;
    }
  } catch {
    // Non-fatal offline fallback
  }

  return result;
}

export async function checkStorageObjectsExist(
  storagePaths: string[],
): Promise<Record<string, boolean>> {
  const valid = storagePaths.filter(
    (p) => p && !isLocalMediaUri(p) && !p.startsWith('http://') && !p.startsWith('https://'),
  );
  const out: Record<string, boolean> = {};
  if (valid.length === 0) return out;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return out;

  const token = await getIdToken();
  for (let i = 0; i < valid.length; i += 150) {
    const chunk = valid.slice(i, i + 150);
    const res = await fetch('/api/storage/exists', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ storagePaths: chunk }),
    });
    if (!res.ok) {
      throw new Error(`Failed to verify remote storage objects (HTTP ${res.status}).`);
    }
    const data = (await res.json()) as { existing?: Record<string, boolean> };
    Object.assign(out, data.existing ?? {});
  }
  return out;
}

export async function fetchStorageBlobForBackup(
  storagePath: string,
  organizationId: string,
  signal?: AbortSignal,
): Promise<Blob | null> {
  if (!storagePath || isLocalMediaUri(storagePath)) return null;
  const cached = await loadCachedImageBlob(storagePath);
  if (cached && cached.size > 0) return cached;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return null;
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  const urls = await resolveSignedUrls([storagePath]);
  const url = urls[storagePath];
  if (!url) return null;

  const res = await fetch(url, { mode: 'cors', signal });
  if (!res.ok) return null;
  const blob = await res.blob();
  if (blob.size > 0 && blob.size <= MAX_IMAGE_FILE_SIZE_BYTES) {
    await saveCachedImageBlob(storagePath, organizationId, blob);
    return blob;
  }
  return null;
}
