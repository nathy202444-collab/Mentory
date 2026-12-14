import { deleteDoc, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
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
}

interface SignedUrlCacheEntry {
  url: string;
  expiresAt: number;
}

const signedUrlCache = new Map<string, SignedUrlCacheEntry>();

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

export async function uploadManagedImage(params: {
  file: File;
  organizationId: string;
  entityType: MediaEntityType;
  entityId: string;
  replaceAssetId?: string;
  replaceStoragePath?: string;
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
  if (params.replaceStoragePath) {
    formData.append('replaceStoragePath', params.replaceStoragePath);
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

  // Record metadata in Firestore mediaAssets collection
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

  try {
    await setDoc(doc(db, 'mediaAssets', uploadResponse.id), assetDoc);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `mediaAssets/${uploadResponse.id}`);
  }

  // Clean up replaced metadata doc if provided
  if (params.replaceAssetId && params.replaceAssetId !== uploadResponse.id) {
    try {
      await deleteDoc(doc(db, 'mediaAssets', params.replaceAssetId));
    } catch {
      // Non-fatal if old metadata was already removed
    }
  }

  if (params.replaceStoragePath) {
    signedUrlCache.delete(params.replaceStoragePath);
  }
  signedUrlCache.set(uploadResponse.storagePath, {
    url: uploadResponse.signedUrl,
    expiresAt: Date.now() + Math.max(60, uploadResponse.expiresIn - 300) * 1000,
  });

  return {
    asset: assetDoc,
    signedUrl: uploadResponse.signedUrl,
  };
}

export async function deleteManagedImage(params: {
  storagePath: string;
  assetId?: string;
}): Promise<void> {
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
    if (!p) continue;
    const cached = signedUrlCache.get(p);
    if (cached && cached.expiresAt > now) {
      result[p] = cached.url;
    } else if (!missing.includes(p)) {
      missing.push(p);
    }
  }

  if (missing.length === 0) return result;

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

  return result;
}
