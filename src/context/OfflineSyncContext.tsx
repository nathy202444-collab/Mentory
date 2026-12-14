import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from './AuthContext';
import { useToast } from '../components/ui/Toast';
import {
  listSyncQueue,
  subscribeSyncQueueChanged,
  type SyncQueueItem,
} from '../lib/offlineDb';
import {
  discardFailedSyncItem,
  getSyncEngineState,
  retryFailedSyncItems,
  runSync,
  subscribeSyncEngineState,
  type SyncEngineState,
  type SyncRunResult,
} from '../lib/syncEngine';

export type SyncDisplayStatus =
  | 'online'
  | 'offline'
  | 'syncing'
  | 'synced'
  | 'failed'
  | 'auth_required';

interface OfflineSyncContextValue {
  isOnline: boolean;
  queueItems: SyncQueueItem[];
  pendingCount: number;
  failedCount: number;
  pendingEntityIds: Set<string>;
  syncState: SyncEngineState;
  displayStatus: SyncDisplayStatus;
  lastSyncedAt?: number;
  syncNow: () => Promise<SyncRunResult | null>;
  retryFailed: () => Promise<SyncRunResult | null>;
  discardItem: (id: string) => Promise<void>;
}

const OfflineSyncContext = createContext<OfflineSyncContextValue | undefined>(undefined);

export function OfflineSyncProvider({ children }: { children: React.ReactNode }) {
  const { authReady, firebaseUser, userProfile, organization, settings } = useAuth();
  const { notify } = useToast();

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  const [queueItems, setQueueItems] = useState<SyncQueueItem[]>([]);
  const [syncState, setSyncState] = useState<SyncEngineState>(() => getSyncEngineState());
  const [showSyncedBanner, setShowSyncedBanner] = useState(false);

  const syncedTimerRef = useRef<number | null>(null);
  const prevOnlineRef = useRef<boolean>(isOnline);

  const orgId =
    userProfile?.organizationId &&
    userProfile.organizationId !== 'unassigned' &&
    userProfile.status === 'active' &&
    organization &&
    organization.status !== 'suspended'
      ? userProfile.organizationId
      : '';

  const refreshQueue = useCallback(async () => {
    if (!orgId) {
      setQueueItems([]);
      return;
    }
    const items = await listSyncQueue(orgId);
    setQueueItems(items);
  }, [orgId]);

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
    void refreshQueue();
    const unsubQueue = subscribeSyncQueueChanged(() => {
      void refreshQueue();
    });
    const unsubEngine = subscribeSyncEngineState((next) => {
      setSyncState(next);
    });
    return () => {
      unsubQueue();
      unsubEngine();
    };
  }, [refreshQueue]);

  useEffect(() => {
    return () => {
      if (syncedTimerRef.current) {
        window.clearTimeout(syncedTimerRef.current);
      }
    };
  }, []);

  const markJustSynced = useCallback(() => {
    setShowSyncedBanner(true);
    if (syncedTimerRef.current) {
      window.clearTimeout(syncedTimerRef.current);
    }
    syncedTimerRef.current = window.setTimeout(() => {
      setShowSyncedBanner(false);
      syncedTimerRef.current = null;
    }, 6000);
  }, []);

  const executeSync = useCallback(
    async (options?: { manual?: boolean; forceRetryFailed?: boolean }): Promise<SyncRunResult | null> => {
      if (!authReady || !firebaseUser || !orgId) return null;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (options?.manual) {
          notify('You are currently offline. Queued changes will sync automatically on reconnect.', 'info');
        }
        return null;
      }

      const result = options?.forceRetryFailed
        ? await retryFailedSyncItems(orgId, settings)
        : await runSync({
            organizationId: orgId,
            settings,
            forceRetryFailed: options?.forceRetryFailed,
          });

      await refreshQueue();

      if (result.authRequired) {
        notify('Session expired. Sign in again to resume syncing queued changes.', 'error');
      } else if (result.syncedCount > 0 && result.failedCount === 0) {
        markJustSynced();
        notify(`Synchronized ${result.syncedCount} offline change(s) to cloud.`, 'success');
      } else if (result.failedCount > 0 && (options?.manual || result.syncedCount > 0)) {
        notify(
          result.lastError || `${result.failedCount} queued change(s) need attention.`,
          'error',
        );
      } else if (options?.manual && result.syncedCount === 0 && result.failedCount === 0) {
        markJustSynced();
        notify('Workspace is already up to date.', 'info');
      }

      return result;
    },
    [authReady, firebaseUser, orgId, settings, refreshQueue, markJustSynced, notify],
  );

  // Automatically sync when network comes back online or when workspace mounts online with pending items
  useEffect(() => {
    const cameOnline = !prevOnlineRef.current && isOnline;
    prevOnlineRef.current = isOnline;

    if (!isOnline || !authReady || !firebaseUser || !orgId) return;

    const hasEligiblePending = queueItems.some(
      (item) =>
        item.status === 'pending' &&
        (cameOnline || item.nextRetryAt <= Date.now()),
    );

    if (hasEligiblePending && syncState.status !== 'syncing') {
      const timer = window.setTimeout(() => {
        void executeSync({ manual: false });
      }, cameOnline ? 350 : 200);
      return () => window.clearTimeout(timer);
    }
  }, [isOnline, authReady, firebaseUser, orgId, queueItems, syncState.status, executeSync]);

  // Periodic check for backoff-scheduled retries while online
  useEffect(() => {
    if (!isOnline || !authReady || !firebaseUser || !orgId) return;
    const hasPending = queueItems.some((item) => item.status === 'pending');
    if (!hasPending) return;

    const interval = window.setInterval(() => {
      if (!navigator.onLine) return;
      const ready = queueItems.some(
        (item) => item.status === 'pending' && item.nextRetryAt <= Date.now(),
      );
      if (ready && getSyncEngineState().status !== 'syncing') {
        void executeSync({ manual: false });
      }
    }, 15_000);

    return () => window.clearInterval(interval);
  }, [isOnline, authReady, firebaseUser, orgId, queueItems, executeSync]);

  const syncNow = useCallback(() => executeSync({ manual: true }), [executeSync]);

  const retryFailed = useCallback(
    () => executeSync({ manual: true, forceRetryFailed: true }),
    [executeSync],
  );

  const discardItem = useCallback(
    async (id: string) => {
      await discardFailedSyncItem(id);
      await refreshQueue();
      notify('Removed queued sync item.', 'info');
    },
    [refreshQueue, notify],
  );

  const pendingCount = useMemo(
    () => queueItems.filter((item) => item.status === 'pending' || item.status === 'syncing').length,
    [queueItems],
  );

  const failedCount = useMemo(
    () => queueItems.filter((item) => item.status === 'failed').length,
    [queueItems],
  );

  const pendingEntityIds = useMemo(() => {
    const ids = new Set<string>();
    for (const item of queueItems) {
      for (const ref of item.entityRefs || []) {
        if (ref.id) ids.add(ref.id);
      }
    }
    return ids;
  }, [queueItems]);

  const displayStatus: SyncDisplayStatus = useMemo(() => {
    if (!isOnline) return 'offline';
    if (syncState.status === 'syncing') return 'syncing';
    if (syncState.authRequired) return 'auth_required';
    if (failedCount > 0 || syncState.status === 'failed') return 'failed';
    if (showSyncedBanner && queueItems.length === 0) return 'synced';
    return 'online';
  }, [isOnline, syncState.status, syncState.authRequired, failedCount, showSyncedBanner, queueItems.length]);

  const value = useMemo<OfflineSyncContextValue>(
    () => ({
      isOnline,
      queueItems,
      pendingCount,
      failedCount,
      pendingEntityIds,
      syncState,
      displayStatus,
      lastSyncedAt: syncState.lastSyncedAt,
      syncNow,
      retryFailed,
      discardItem,
    }),
    [
      isOnline,
      queueItems,
      pendingCount,
      failedCount,
      pendingEntityIds,
      syncState,
      displayStatus,
      syncNow,
      retryFailed,
      discardItem,
    ],
  );

  return <OfflineSyncContext.Provider value={value}>{children}</OfflineSyncContext.Provider>;
}

export function useOfflineSync(): OfflineSyncContextValue {
  const ctx = useContext(OfflineSyncContext);
  if (!ctx) {
    throw new Error('useOfflineSync must be used within an OfflineSyncProvider');
  }
  return ctx;
}
