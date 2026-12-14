import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Lock,
  RefreshCw,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useOfflineSync } from '../../context/OfflineSyncContext';
import { formatDate } from '../../lib/formatters';

export function SyncStatusIndicator() {
  const { settings } = useAuth();
  const {
    isOnline,
    queueItems,
    pendingCount,
    failedCount,
    syncState,
    displayStatus,
    lastSyncedAt,
    syncNow,
    retryFailed,
    discardItem,
  } = useOfflineSync();

  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const totalQueued = queueItems.length;

  let label = 'Online';
  let buttonClass =
    'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800';
  let icon = <Wifi className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />;

  if (displayStatus === 'offline') {
    label = 'Offline';
    buttonClass =
      'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 hover:bg-amber-100/80 dark:hover:bg-amber-950/60';
    icon = <WifiOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />;
  } else if (displayStatus === 'syncing') {
    label = 'Synchronizing';
    buttonClass =
      'border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200 hover:bg-blue-100/80 dark:hover:bg-blue-950/60';
    icon = <RefreshCw className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 animate-spin shrink-0" />;
  } else if (displayStatus === 'auth_required') {
    label = 'Sign-In Required';
    buttonClass =
      'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200 hover:bg-red-100/80 dark:hover:bg-red-950/60';
    icon = <Lock className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />;
  } else if (displayStatus === 'failed') {
    label = 'Sync Failed';
    buttonClass =
      'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200 hover:bg-red-100/80 dark:hover:bg-red-950/60';
    icon = <AlertTriangle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />;
  } else if (displayStatus === 'synced') {
    label = 'Sync Complete';
    buttonClass =
      'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/60';
    icon = <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />;
  } else if (pendingCount > 0) {
    label = 'Pending Sync';
    buttonClass =
      'border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200 hover:bg-blue-100/80 dark:hover:bg-blue-950/60';
    icon = <Clock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />;
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Sync status: ${label}`}
        className={`inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap ${buttonClass}`}
      >
        {icon}
        <span className="hidden sm:inline">{label}</span>
        {totalQueued > 0 && (
          <span className="font-mono text-[11px] font-semibold tabular-nums px-1 py-0.2 rounded bg-black/5 dark:bg-white/10">
            {totalQueued}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-1.5 w-80 sm:w-96 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-lg z-40 overflow-hidden animate-ui-fade">
          <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Offline &amp; Sync Queue
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {isOnline ? 'Connected to MENTORY cloud' : 'Working offline from local IndexedDB'}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              {failedCount > 0 && isOnline && (
                <button
                  type="button"
                  disabled={syncState.status === 'syncing'}
                  onClick={() => void retryFailed()}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-50"
                >
                  Retry Failed
                </button>
              )}
              {isOnline && (
                <button
                  type="button"
                  disabled={syncState.status === 'syncing'}
                  onClick={() => void syncNow()}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${syncState.status === 'syncing' ? 'animate-spin' : ''}`}
                  />
                  Sync Now
                </button>
              )}
            </div>
          </div>

          {syncState.status === 'syncing' && syncState.currentSummary && (
            <div className="px-3.5 py-2 bg-blue-50/70 dark:bg-blue-950/30 border-b border-blue-100 dark:border-blue-900/50 text-[11px] text-blue-800 dark:text-blue-200">
              Syncing: {syncState.currentSummary}
            </div>
          )}

          {syncState.authRequired && (
            <div className="px-3.5 py-2 bg-red-50 dark:bg-red-950/30 border-b border-red-100 dark:border-red-900/50 text-[11px] text-red-800 dark:text-red-200">
              Authentication session expired. Sign in again to push queued changes.
            </div>
          )}

          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {queueItems.length === 0 ? (
              <div className="p-4 text-xs text-slate-500 dark:text-slate-400 space-y-1">
                <div className="font-medium text-slate-700 dark:text-slate-300">
                  All changes synchronized
                </div>
                <div>
                  {lastSyncedAt
                    ? `Last synced ${formatDate(new Date(lastSyncedAt).toISOString(), settings?.dateFormat, settings?.timezone, true)}`
                    : 'Offline edits made without internet appear here until synced.'}
                </div>
              </div>
            ) : (
              queueItems.map((item) => (
                <div key={item.id} className="px-3.5 py-2.5 text-xs space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-medium text-slate-900 dark:text-slate-100 leading-snug">
                      {item.summary}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`text-[10px] font-semibold uppercase ${
                          item.status === 'failed'
                            ? 'text-red-600 dark:text-red-400'
                            : item.status === 'syncing'
                              ? 'text-blue-600 dark:text-blue-400'
                              : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {item.status}
                      </span>
                      {item.status === 'failed' && (
                        <button
                          type="button"
                          onClick={() => void discardItem(item.id)}
                          title="Discard failed sync item"
                          className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded"
                          aria-label="Discard failed sync item"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                    <span>
                      {formatDate(
                        new Date(item.createdAt).toISOString(),
                        settings?.dateFormat,
                        settings?.timezone,
                        true,
                      )}
                    </span>
                    {item.attempts > 0 && <span>Attempts: {item.attempts}</span>}
                  </div>
                  {item.lastError && (
                    <div className="text-[11px] text-red-600 dark:text-red-400 break-words">
                      {item.lastError}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
