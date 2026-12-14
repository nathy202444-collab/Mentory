import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CloudOff, ImagePlus, Loader2, Trash2, UploadCloud } from 'lucide-react';
import { isLocalMediaUri } from '../../lib/offlineDb';
import {
  deleteManagedImage,
  fetchStorageStatus,
  queueOfflineImageUpload,
  uploadManagedImage,
  validateImageFileClient,
  type StorageStatusResponse,
} from '../../lib/storageClient';
import type { MediaEntityType } from '../../types/mentory';
import { SignedImage } from './SignedImage';
import { useToast } from './Toast';

interface ImageUploaderProps {
  organizationId: string;
  entityType: MediaEntityType;
  entityId: string;
  currentStoragePath?: string;
  currentAssetId?: string;
  label: string;
  helperText?: string;
  onUploaded: (asset: {
    storagePath: string;
    assetId: string;
    signedUrl: string;
  }) => Promise<void> | void;
  onDeleted?: () => Promise<void> | void;
  aspectClass?: string;
  disabled?: boolean;
}

function formatUploadError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : fallback;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.error === 'string') {
      return parsed.error;
    }
  } catch {
    // Plain error message
  }
  return raw || fallback;
}

export function ImageUploader({
  organizationId,
  entityType,
  entityId,
  currentStoragePath,
  currentAssetId,
  label,
  helperText,
  onUploaded,
  onDeleted,
  aspectClass = 'w-20 h-20',
  disabled = false,
}: ImageUploaderProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const { notify } = useToast();
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState<number>(0);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [storageStatus, setStorageStatus] = useState<StorageStatusResponse | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!isOnline) return;
    fetchStorageStatus()
      .then((status) => {
        if (!cancelled) setStorageStatus(status);
      })
      .catch(() => {
        // Non-fatal if status check fails prior to upload
      });
    return () => {
      cancelled = true;
    };
  }, [isOnline]);

  // Only block online upload if backend explicitly reports missing Supabase configuration;
  // when offline, always allow local image selection & queueing.
  const storageBlocked =
    isOnline &&
    storageStatus !== null &&
    (!storageStatus.configured || !storageStatus.bucketReady);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setInlineError(null);

    if (!organizationId || !entityId) {
      const msg = 'Record reference is still initializing. Please try again.';
      setInlineError(msg);
      notify(msg, 'error');
      if (inputRef.current) inputRef.current.value = '';
      return;
    }

    const validationError = validateImageFileClient(file);
    if (validationError) {
      setInlineError(validationError);
      notify(validationError, 'error');
      if (inputRef.current) inputRef.current.value = '';
      return;
    }

    setUploading(true);
    setProgress(10);
    try {
      if (!navigator.onLine) {
        const queued = await queueOfflineImageUpload({
          file,
          organizationId,
          entityType,
          entityId,
          replaceAssetId: currentAssetId,
          replaceStoragePath: currentStoragePath,
        });
        await onUploaded({
          storagePath: queued.localUri,
          assetId: queued.mediaId,
          signedUrl: '',
        });
        notify('Image saved locally and queued for upload when online.', 'info');
        setInlineError(null);
        return;
      }

      try {
        const result = await uploadManagedImage({
          file,
          organizationId,
          entityType,
          entityId,
          replaceAssetId: currentAssetId,
          replaceStoragePath: currentStoragePath,
          onProgress: (pct) => setProgress(pct),
        });
        await onUploaded({
          storagePath: result.asset.storagePath,
          assetId: result.asset.id,
          signedUrl: result.signedUrl,
        });
        setInlineError(null);
      } catch (uploadErr) {
        // If a network disconnect happened mid-upload, transparently fall back to offline queue
        const rawMsg = uploadErr instanceof Error ? uploadErr.message : '';
        if (!navigator.onLine || rawMsg.toLowerCase().includes('network error')) {
          const queued = await queueOfflineImageUpload({
            file,
            organizationId,
            entityType,
            entityId,
            replaceAssetId: currentAssetId,
            replaceStoragePath: currentStoragePath,
          });
          await onUploaded({
            storagePath: queued.localUri,
            assetId: queued.mediaId,
            signedUrl: '',
          });
          notify('Connection dropped — image saved locally for automatic sync.', 'info');
          setInlineError(null);
        } else {
          throw uploadErr;
        }
      }
    } catch (err) {
      const msg = formatUploadError(err, 'Image upload failed.');
      setInlineError(msg);
      notify(msg, 'error');
      if (navigator.onLine) {
        void fetchStorageStatus(true)
          .then((status) => setStorageStatus(status))
          .catch(() => {});
      }
    } finally {
      setUploading(false);
      setProgress(0);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const handleRemove = async () => {
    if (!currentStoragePath || disabled) return;
    setUploading(true);
    setInlineError(null);
    try {
      await deleteManagedImage({
        storagePath: currentStoragePath,
        assetId: currentAssetId,
        organizationId,
      });
      await onDeleted?.();
    } catch (err) {
      const msg = formatUploadError(err, 'Failed to remove image.');
      setInlineError(msg);
      notify(msg, 'error');
    } finally {
      setUploading(false);
    }
  };

  const isOfflinePendingImage = isLocalMediaUri(currentStoragePath);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-medium text-slate-700 dark:text-slate-300">{label}</label>
        {helperText && (
          <span className="text-[11px] text-slate-500 dark:text-slate-400">{helperText}</span>
        )}
      </div>

      <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 space-y-2.5">
        <div className="flex items-center gap-4">
          <div
            className={`${aspectClass} rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 overflow-hidden shrink-0 flex items-center justify-center relative`}
          >
            {uploading ? (
              <div className="flex flex-col items-center justify-center gap-1">
                <Loader2 className="w-4 h-4 text-blue-600 dark:text-blue-400 animate-spin" />
                {progress > 0 && (
                  <span className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {progress}%
                  </span>
                )}
              </div>
            ) : (
              <SignedImage
                storagePath={currentStoragePath}
                alt={label}
                entityType={entityType}
                className="w-full h-full object-cover"
              />
            )}
          </div>

          <div className="flex flex-col gap-1.5 min-w-0">
            <input
              ref={inputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleFileChange}
              disabled={disabled || uploading || !entityId || storageBlocked}
              className="hidden"
            />

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={disabled || uploading || !entityId || storageBlocked}
                onClick={() => inputRef.current?.click()}
                className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-700/70 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {currentStoragePath ? (
                  <>
                    <UploadCloud className="w-3.5 h-3.5" />
                    Replace image
                  </>
                ) : (
                  <>
                    <ImagePlus className="w-3.5 h-3.5" />
                    Upload image
                  </>
                )}
              </button>

              {currentStoragePath && onDeleted && (
                <button
                  type="button"
                  disabled={disabled || uploading}
                  onClick={handleRemove}
                  className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium text-red-600 dark:text-red-400 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-50 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove
                </button>
              )}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {!isOnline ? (
                <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300">
                  <CloudOff className="w-3 h-3" />
                  Offline mode: image is stored locally and will upload when online.
                </span>
              ) : isOfflinePendingImage ? (
                <span className="text-blue-600 dark:text-blue-400 font-medium">
                  Local preview ready · pending cloud upload sync.
                </span>
              ) : (
                'JPEG, PNG, or WebP up to 5 MB. Stored privately in Supabase Storage (optional).'
              )}
            </p>
          </div>
        </div>

        {(inlineError || storageBlocked) && (
          <div className="flex items-start gap-2 px-3 py-2 rounded-md text-xs border bg-amber-50 dark:bg-amber-950/35 border-amber-200 dark:border-amber-900/60 text-amber-900 dark:text-amber-200">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <div className="flex-1 min-w-0">
              {inlineError || storageStatus?.message}
              {storageBlocked && (
                <span className="block text-[11px] opacity-85 mt-0.5">
                  Configure <span className="font-mono font-semibold">SUPABASE_URL</span> and{' '}
                  <span className="font-mono font-semibold">SUPABASE_SERVICE_ROLE_KEY</span> in server secrets, then check Settings → Storage &amp; Audit.
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
