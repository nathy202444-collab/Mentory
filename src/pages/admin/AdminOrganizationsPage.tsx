import React, { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  RefreshCw,
  Search,
  ShieldAlert,
  Users,
  X,
} from 'lucide-react';
import {
  fetchAdminOrganizations,
  updateAdminOrganizationStatus,
  type AdminOrganizationRecord,
} from '../../lib/adminClient';
import { ROLE_LABELS } from '../../lib/automotiveSeeds';
import { formatDateTime, formatNumber } from '../../lib/formatters';
import { useAppRoute } from '../../lib/router';
import { useToast } from '../../components/ui/Toast';
import type { UserRole } from '../../types/mentory';

export function AdminOrganizationsPage() {
  const { navigate } = useAppRoute();
  const { notify } = useToast();

  const [orgs, setOrgs] = useState<AdminOrganizationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selectedOrg, setSelectedOrg] = useState<AdminOrganizationRecord | null>(null);

  const [statusModalOrg, setStatusModalOrg] = useState<AdminOrganizationRecord | null>(null);
  const [statusReason, setStatusReason] = useState('');
  const [savingStatus, setSavingStatus] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminOrganizations();
      setOrgs(res.items);
      if (selectedOrg) {
        const updated = res.items.find((o) => o.id === selectedOrg.id) || null;
        setSelectedOrg(updated);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load organizations.');
    } finally {
      setLoading(false);
    }
  }, [selectedOrg]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filtered = orgs.filter((o) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      o.name.toLowerCase().includes(q) ||
      o.id.toLowerCase().includes(q) ||
      o.ownerEmail.toLowerCase().includes(q) ||
      (o.city || '').toLowerCase().includes(q)
    );
  });

  const handleToggleStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!statusModalOrg) return;
    if (statusReason.trim().length < 3) {
      notify('Please provide a reason (at least 3 characters).', 'error');
      return;
    }
    const nextStatus = statusModalOrg.status === 'suspended' ? 'active' : 'suspended';
    setSavingStatus(true);
    try {
      await updateAdminOrganizationStatus(statusModalOrg.id, nextStatus, statusReason.trim());
      notify(
        nextStatus === 'suspended'
          ? `Suspended organization "${statusModalOrg.name}".`
          : `Reactivated organization "${statusModalOrg.name}".`,
        'success',
      );
      setStatusModalOrg(null);
      setStatusReason('');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update organization status.', 'error');
    } finally {
      setSavingStatus(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">Organizations</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Inspect tenant workspaces, owners, member rosters, catalog size, and suspension
            controls.
          </p>
        </div>

        <button type="button" onClick={() => void load()} className="ui-btn-secondary h-8">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      <div className="ui-card p-3.5 flex items-center gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search organizations by name, owner email, city, or ID..."
            className="ui-input-sm pl-9"
          />
        </div>
        <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          {filtered.length} organizations
        </span>
      </div>

      {error && (
        <div className="p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-md">
          {error}
        </div>
      )}

      <div className="ui-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400 uppercase">
                <th className="py-2.5 px-4">Organization</th>
                <th className="py-2.5 px-4">Owner</th>
                <th className="py-2.5 px-4">Members</th>
                <th className="py-2.5 px-4">Products</th>
                <th className="py-2.5 px-4">Invoices / POs</th>
                <th className="py-2.5 px-4">Sales Volume</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4">Created</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {loading && filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-500 dark:text-slate-400">
                    Loading organizations...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-500 dark:text-slate-400">
                    No organizations found.
                  </td>
                </tr>
              ) : (
                filtered.map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{o.name}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {o.city || '—'} {o.country ? `· ${o.country}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="text-slate-900 dark:text-slate-100">{o.ownerName || '—'}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {o.ownerEmail || o.ownerUid}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {o.memberCount}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {o.productCount}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {o.invoiceCount} / {o.purchaseOrderCount}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {o.currency} {formatNumber(o.salesVolume)}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`text-[11px] font-medium capitalize ${
                          o.status === 'suspended'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {o.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                      {formatDateTime(o.createdAt)}
                    </td>
                    <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setSelectedOrg(o)}
                        className="px-2.5 py-1 text-xs font-medium text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-950/70 rounded transition-colors"
                      >
                        Details
                      </button>
                      <button
                        type="button"
                        onClick={() => setStatusModalOrg(o)}
                        className={`px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                          o.status === 'suspended'
                            ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-950/70'
                            : 'text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 dark:hover:bg-red-950/70'
                        }`}
                      >
                        {o.status === 'suspended' ? 'Reactivate' : 'Suspend'}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Organization Detail Modal */}
      {selectedOrg && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-4 animate-ui-fade">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl p-6 space-y-4 max-h-[90vh] overflow-y-auto animate-ui-modal">
            <div className="flex items-start justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <Building2 className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    {selectedOrg.name}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                    {selectedOrg.id}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrg(null)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {selectedOrg.status === 'suspended' && selectedOrg.suspendedReason && (
              <div className="p-3 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded text-xs text-red-900 dark:text-red-200">
                <strong>Suspended:</strong> {selectedOrg.suspendedReason}
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 rounded">
                <div className="text-slate-500 dark:text-slate-400">Members</div>
                <div className="text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                  {selectedOrg.memberCount}
                </div>
              </div>
              <div className="p-3 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 rounded">
                <div className="text-slate-500 dark:text-slate-400">Products</div>
                <div className="text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                  {selectedOrg.productCount}
                </div>
              </div>
              <div className="p-3 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 rounded">
                <div className="text-slate-500 dark:text-slate-400">Purchase Orders</div>
                <div className="text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                  {selectedOrg.purchaseOrderCount}
                </div>
              </div>
              <div className="p-3 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 rounded">
                <div className="text-slate-500 dark:text-slate-400">Invoices</div>
                <div className="text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                  {selectedOrg.invoiceCount}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                <Users className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                Members ({selectedOrg.members.length})
              </div>
              <div className="border border-slate-200 dark:border-slate-800 rounded-md divide-y divide-slate-100 dark:divide-slate-800">
                {selectedOrg.members.map((m) => (
                  <div key={m.uid} className="px-3.5 py-2 flex items-center justify-between text-xs">
                    <div>
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {m.displayName}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">{m.email}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-slate-600 dark:text-slate-400">
                        {ROLE_LABELS[m.role as UserRole] || m.role}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedOrg(null);
                          navigate(`/admin/users/${encodeURIComponent(m.uid)}`);
                        }}
                        className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                      >
                        Inspect
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Suspend / Reactivate Org Modal */}
      {statusModalOrg && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-4 animate-ui-fade">
          <form
            onSubmit={handleToggleStatus}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl p-6 space-y-4 animate-ui-modal"
          >
            <div className="flex items-center gap-2">
              {statusModalOrg.status === 'suspended' ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <ShieldAlert className="w-5 h-5 text-red-600 dark:text-red-400" />
              )}
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {statusModalOrg.status === 'suspended'
                  ? 'Reactivate Organization'
                  : 'Suspend Organization'}
              </h3>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Organization: <strong className="text-slate-900 dark:text-slate-100">{statusModalOrg.name}</strong>
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Reason *
              </label>
              <textarea
                required
                minLength={3}
                rows={3}
                value={statusReason}
                onChange={(e) => setStatusReason(e.target.value)}
                placeholder="Enter reason for audit log..."
                className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setStatusModalOrg(null)}
                className="ui-btn-secondary h-8"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingStatus}
                className={`inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-white rounded-md disabled:opacity-50 transition-colors ${
                  statusModalOrg.status === 'suspended'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-red-600 hover:bg-red-700'
                }`}
              >
                {savingStatus ? 'Saving...' : 'Confirm'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
