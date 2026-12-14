import React, { useMemo, useState } from 'react';
import { BellRing, CheckCheck, RefreshCw, Trash2 } from 'lucide-react';
import { deleteDoc, doc, updateDoc } from 'firebase/firestore';
import { useAuth } from '../../context/AuthContext';
import { db } from '../../lib/firebase';
import { formatDate } from '../../lib/formatters';
import { syncOperationalNotifications } from '../../lib/inventoryService';
import type {
  AppNotification,
  Invoice,
  NavModuleId,
  Product,
  SupplierBill,
} from '../../types/mentory';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Modal } from '../ui/Modal';
import { useToast } from '../ui/Toast';
import { EmptyState, SearchInput } from '../ui/UiPrimitives';

interface NotificationsCenterModalProps {
  open: boolean;
  onClose: () => void;
  products: Product[];
  invoices: Invoice[];
  supplierBills: SupplierBill[];
  onSelectProduct: (productId: string) => void;
  onNavigate: (module: NavModuleId) => void;
}

export function NotificationsCenterModal({
  open,
  onClose,
  products,
  invoices,
  supplierBills,
  onSelectProduct,
  onNavigate,
}: NotificationsCenterModalProps) {
  const { organization, settings, notifications, userProfile, can } = useAuth();
  const { notify } = useToast();

  const [typeFilter, setTypeFilter] = useState<
    'all' | 'low_stock' | 'out_of_stock' | 'purchase_received' | 'system'
  >('all');
  const [readFilter, setReadFilter] = useState<'all' | 'unread' | 'read'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AppNotification | null>(null);
  const [deleting, setDeleting] = useState(false);

  const canDeleteNotifs =
    userProfile?.role === 'owner' || userProfile?.role === 'manager';

  const filteredNotifications = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return notifications.filter((n) => {
      if (typeFilter !== 'all' && n.type !== typeFilter) return false;
      if (readFilter === 'unread' && n.isRead) return false;
      if (readFilter === 'read' && !n.isRead) return false;
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) ||
        n.message.toLowerCase().includes(q)
      );
    });
  }, [notifications, typeFilter, readFilter, searchQuery]);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.isRead).length,
    [notifications],
  );

  const toggleRead = async (notif: AppNotification) => {
    if (!navigator.onLine) {
      notify('Connect to the internet to update notification status.', 'info');
      return;
    }
    try {
      await updateDoc(doc(db, 'notifications', notif.id), { isRead: !notif.isRead });
    } catch {
      notify('Unable to update notification state.', 'error');
    }
  };

  const markAllRead = async () => {
    if (!navigator.onLine) {
      notify('Connect to the internet to mark notifications as read.', 'info');
      return;
    }
    const unread = notifications.filter((n) => !n.isRead);
    if (unread.length === 0) return;
    await Promise.all(
      unread.map((n) =>
        updateDoc(doc(db, 'notifications', n.id), { isRead: true }).catch(() => undefined),
      ),
    );
    notify('All notifications marked as read.', 'success');
  };

  const confirmDeleteNotification = async () => {
    if (!canDeleteNotifs || !deleteTarget) return;
    if (!navigator.onLine) {
      notify('Connect to the internet to delete notifications.', 'error');
      return;
    }
    setDeleting(true);
    try {
      await deleteDoc(doc(db, 'notifications', deleteTarget.id));
      notify('Notification deleted.', 'info');
      setDeleteTarget(null);
    } catch {
      notify('Unable to delete notification.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleSyncAlerts = async () => {
    if (!organization) return;
    if (!navigator.onLine) {
      notify('Connect to the internet to sync operational alerts.', 'info');
      return;
    }
    setSyncing(true);
    try {
      const created = await syncOperationalNotifications({
        organizationId: organization.id,
        products,
        invoices: can('manage_sales') || can('view_financial_reports') ? invoices : [],
        supplierBills: can('view_financial_reports') ? supplierBills : [],
        existingUnreadNotifications: notifications,
        notifyLowStock: settings?.notifyLowStock ?? true,
        notifyUnpaidInvoices: settings?.notifyUnpaidInvoices ?? true,
        currency: settings?.currency || 'TZS',
      });
      notify(
        created > 0
          ? `Published ${created} new operational alert(s).`
          : 'All stock and payment alerts are already up to date.',
        created > 0 ? 'success' : 'info',
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to sync operational alerts.', 'error');
    } finally {
      setSyncing(false);
    }
  };

  const handleOpenEntity = async (notif: AppNotification) => {
    if (!notif.isRead) {
      await updateDoc(doc(db, 'notifications', notif.id), { isRead: true }).catch(() => undefined);
    }
    if (notif.type === 'low_stock' || notif.type === 'out_of_stock') {
      if (notif.entityId && products.some((p) => p.id === notif.entityId)) {
        onSelectProduct(notif.entityId);
        onClose();
        return;
      }
      onNavigate('inventory');
      onClose();
      return;
    }
    if (notif.type === 'purchase_received' || notif.title.toLowerCase().includes('bill')) {
      onNavigate('purchases');
      onClose();
      return;
    }
    if (notif.title.toLowerCase().includes('invoice')) {
      onNavigate('sales');
      onClose();
      return;
    }
    if (notif.entityId && products.some((p) => p.id === notif.entityId)) {
      onSelectProduct(notif.entityId);
      onClose();
    }
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="Notifications & Alert Center"
        subtitle="Filter reorder alerts, goods receipts, and unpaid balance notifications."
        maxWidthClass="max-w-3xl"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <SearchInput
                value={searchQuery}
                onChange={setSearchQuery}
                placeholder="Search alerts..."
                className="flex-1 min-w-[180px]"
              />

              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}
                className="ui-select h-9 text-xs"
              >
                <option value="all">All Types</option>
                <option value="low_stock">Low Stock</option>
                <option value="out_of_stock">Out of Stock</option>
                <option value="purchase_received">Goods Received</option>
                <option value="system">System & Billing</option>
              </select>

              <select
                value={readFilter}
                onChange={(e) => setReadFilter(e.target.value as typeof readFilter)}
                className="ui-select h-9 text-xs"
              >
                <option value="all">All Statuses</option>
                <option value="unread">Unread ({unreadCount})</option>
                <option value="read">Read</option>
              </select>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={syncing}
                onClick={() => void handleSyncAlerts()}
                className="ui-btn-secondary"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                Sync Alerts
              </button>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={() => void markAllRead()}
                  className="ui-btn-primary"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  Mark All Read
                </button>
              )}
            </div>
          </div>

          <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800 max-h-[420px] overflow-y-auto">
            {filteredNotifications.length === 0 ? (
              <EmptyState
                icon={BellRing}
                title="No notifications match your filters"
                description="Use Sync Alerts to check for low-stock parts and unpaid customer or supplier balances."
              />
            ) : (
              filteredNotifications.map((n) => (
                <div
                  key={n.id}
                  className={`px-4 py-3 flex items-start justify-between gap-3 transition-colors ${
                    n.isRead
                      ? 'bg-white dark:bg-slate-900'
                      : 'bg-blue-50/40 dark:bg-blue-950/20'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void handleOpenEntity(n)}
                    className="flex-1 text-left min-w-0 group"
                  >
                    <div className="flex items-center gap-2">
                      {!n.isRead && (
                        <span className="w-1.5 h-1.5 rounded-full bg-blue-600 dark:bg-blue-400 shrink-0" />
                      )}
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 truncate">
                        {n.title}
                      </span>
                      <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500 shrink-0">
                        · {n.type.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">{n.message}</p>
                    <div className="text-[11px] font-mono text-slate-400 dark:text-slate-500 mt-1 tabular-nums">
                      {formatDate(n.createdAt, settings?.dateFormat, settings?.timezone, true)}
                    </div>
                  </button>

                  <div className="flex items-center gap-2 shrink-0 pt-0.5">
                    <button
                      type="button"
                      onClick={() => void toggleRead(n)}
                      className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      {n.isRead ? 'Mark unread' : 'Mark read'}
                    </button>
                    {canDeleteNotifs && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(n)}
                        className="p-1 text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 rounded"
                        title="Delete notification"
                        aria-label="Delete notification"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDeleteNotification}
        loading={deleting}
        variant="danger"
        title="Delete Notification"
        description={
          deleteTarget
            ? `Remove "${deleteTarget.title}" from the organization notification log?`
            : ''
        }
        confirmLabel="Delete"
      />
    </>
  );
}
