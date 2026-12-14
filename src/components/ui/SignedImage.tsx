import React, { useEffect, useState } from 'react';
import { Building2, FolderKanban, ImageOff, Package, Truck, User } from 'lucide-react';
import {
  extractLocalMediaId,
  getPendingMedia,
  isLocalMediaUri,
  loadCachedImageBlob,
} from '../../lib/offlineDb';
import { resolveSignedUrls, warmCachedImageFromUrl } from '../../lib/storageClient';
import type { MediaEntityType } from '../../types/mentory';

interface SignedImageProps {
  storagePath?: string | null;
  alt: string;
  entityType?: MediaEntityType;
  className?: string;
}

export function SignedImage({
  storagePath,
  alt,
  entityType = 'products',
  className = 'w-10 h-10 rounded-md object-cover',
}: SignedImageProps) {
  const [displaySrc, setDisplaySrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let activeObjectUrl: string | null = null;
    setFailed(false);

    const setRevocableUrl = (blob: Blob) => {
      if (activeObjectUrl) URL.revokeObjectURL(activeObjectUrl);
      activeObjectUrl = URL.createObjectURL(blob);
      if (!cancelled) {
        setDisplaySrc(activeObjectUrl);
      } else {
        URL.revokeObjectURL(activeObjectUrl);
        activeObjectUrl = null;
      }
    };

    const load = async () => {
      if (!storagePath) {
        setDisplaySrc(null);
        setLoading(false);
        return;
      }

      setLoading(true);

      // 1. Offline-queued local media preview (local-media://<id>)
      if (isLocalMediaUri(storagePath)) {
        const mediaId = extractLocalMediaId(storagePath);
        const rec = await getPendingMedia(mediaId);
        if (cancelled) return;
        if (rec?.blob) {
          setRevocableUrl(rec.blob);
          setLoading(false);
          return;
        }
        if (rec?.uploadedStoragePath) {
          const map = await resolveSignedUrls([rec.uploadedStoragePath]);
          if (!cancelled && map[rec.uploadedStoragePath]) {
            setDisplaySrc(map[rec.uploadedStoragePath]);
            setLoading(false);
            return;
          }
        }
        setFailed(true);
        setLoading(false);
        return;
      }

      // 2. Direct HTTP/HTTPS URL (e.g. OAuth avatar)
      if (storagePath.startsWith('http://') || storagePath.startsWith('https://')) {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          const cached = await loadCachedImageBlob(storagePath);
          if (!cancelled && cached) {
            setRevocableUrl(cached);
            setLoading(false);
            return;
          }
        }
        if (!cancelled) {
          setDisplaySrc(storagePath);
          setLoading(false);
          void warmCachedImageFromUrl(storagePath, storagePath, 'oauth');
        }
        return;
      }

      // 3. Managed Supabase Storage path: check local IndexedDB cache when offline or as fast fallback
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const cached = await loadCachedImageBlob(storagePath);
        if (!cancelled) {
          if (cached) {
            setRevocableUrl(cached);
          } else {
            setFailed(true);
          }
          setLoading(false);
        }
        return;
      }

      try {
        const map = await resolveSignedUrls([storagePath]);
        const url = map[storagePath] || null;
        if (!cancelled && url) {
          setDisplaySrc(url);
          setLoading(false);
          const orgPrefix = storagePath.split('/')[0] || 'shared';
          void warmCachedImageFromUrl(storagePath, url, orgPrefix);
          return;
        }
      } catch {
        // Fallback to IndexedDB blob cache below
      }

      const fallbackBlob = await loadCachedImageBlob(storagePath);
      if (!cancelled) {
        if (fallbackBlob) {
          setRevocableUrl(fallbackBlob);
        } else {
          setFailed(true);
        }
        setLoading(false);
      }
    };

    void load();

    return () => {
      cancelled = true;
      if (activeObjectUrl) {
        URL.revokeObjectURL(activeObjectUrl);
      }
    };
  }, [storagePath]);

  const handleImgError = async () => {
    if (!storagePath || isLocalMediaUri(storagePath)) {
      setFailed(true);
      return;
    }
    const cached = await loadCachedImageBlob(storagePath);
    if (cached) {
      setDisplaySrc(URL.createObjectURL(cached));
      setFailed(false);
    } else {
      setFailed(true);
    }
  };

  const FallbackIcon =
    entityType === 'users'
      ? User
      : entityType === 'business'
        ? Building2
        : entityType === 'suppliers'
          ? Truck
          : entityType === 'categories'
            ? FolderKanban
            : failed
              ? ImageOff
              : Package;

  if (!storagePath || failed) {
    return (
      <div
        className={`flex items-center justify-center bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-400 dark:text-slate-500 shrink-0 ${className}`}
        title={alt}
      >
        <FallbackIcon className="w-4 h-4" />
      </div>
    );
  }

  if (loading && !displaySrc) {
    return (
      <div
        className={`animate-pulse bg-slate-200 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0 ${className}`}
      />
    );
  }

  return (
    <img
      src={displaySrc || undefined}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => void handleImgError()}
      className={`border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 object-cover shrink-0 ${className}`}
    />
  );
}
