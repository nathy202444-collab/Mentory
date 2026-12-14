import React, { useEffect, useState } from 'react';
import { Building2, FolderKanban, ImageOff, Package, Truck, User } from 'lucide-react';
import { resolveSignedUrls } from '../../lib/storageClient';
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
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);

    if (!storagePath) {
      setSignedUrl(null);
      setLoading(false);
      return;
    }

    if (storagePath.startsWith('http://') || storagePath.startsWith('https://')) {
      setSignedUrl(storagePath);
      setLoading(false);
      return;
    }

    setLoading(true);
    resolveSignedUrls([storagePath])
      .then((map) => {
        if (!cancelled) {
          const url = map[storagePath] || null;
          setSignedUrl(url);
          if (!url) setFailed(true);
        }
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [storagePath]);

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

  if (loading && !signedUrl) {
    return (
      <div
        className={`animate-pulse bg-slate-200 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0 ${className}`}
      />
    );
  }

  return (
    <img
      src={signedUrl || undefined}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 object-cover shrink-0 ${className}`}
    />
  );
}
