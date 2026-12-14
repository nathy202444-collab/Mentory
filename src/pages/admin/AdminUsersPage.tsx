import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  MailPlus,
  RefreshCw,
  Search,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react';
import {
  createAdminInvitation,
  fetchAdminOrganizations,
  fetchAdminUsers,
  type AdminOrganizationRecord,
  type AdminUserRecord,
} from '../../lib/adminClient';
import { ROLE_LABELS } from '../../lib/automotiveSeeds';
import { formatDateTime } from '../../lib/formatters';
import { useAppRoute } from '../../lib/router';
import { useToast } from '../../components/ui/Toast';

export function AdminUsersPage({ initialSearch = '' }: { initialSearch?: string }) {
  const { navigate } = useAppRoute();
  const { notify } = useToast();

  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [orgs, setOrgs] = useState<AdminOrganizationRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState(initialSearch);
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [providerFilter, setProviderFilter] = useState('all');
  const [verifiedFilter, setVerifiedFilter] = useState('all');
  const [orgFilter, setOrgFilter] = useState('all');
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const pageSize = 20;

  // Invite Modal
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteOrgId, setInviteOrgId] = useState('');
  const [inviteRole, setInviteRole] = useState<'manager' | 'inventory_staff' | 'sales_staff'>(
    'inventory_staff',
  );
  const [inviting, setInviting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, orgRes] = await Promise.all([
        fetchAdminUsers({
          search,
          role: roleFilter,
          status: statusFilter,
          provider: providerFilter,
          verified: verifiedFilter,
          organizationId: orgFilter,
          sortBy,
          sortDir,
          page,
          pageSize,
        }),
        fetchAdminOrganizations(),
      ]);
      setUsers(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
      setOrgs(orgRes.items);
      if (!inviteOrgId && orgRes.items.length > 0) {
        setInviteOrgId(orgRes.items[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load users.');
    } finally {
      setLoading(false);
    }
  }, [
    search,
    roleFilter,
    statusFilter,
    providerFilter,
    verifiedFilter,
    orgFilter,
    sortBy,
    sortDir,
    page,
    inviteOrgId,
  ]);

  useEffect(() => {
    void load();
  }, [load]);

  const exportCsv = () => {
    const headers = [
      'UID',
      'Full Name',
      'Email',
      'Organization',
      'Role',
      'Platform Admin',
      'Auth Providers',
      'Email Verified',
      'Status',
      'Created At',
      'Last Login',
    ];
    const rows = users.map((u) => [
      u.uid,
      u.displayName,
      u.email,
      u.organizationName || u.organizationId,
      u.role,
      u.isPlatformAdmin ? 'Yes' : 'No',
      u.authProviders.join('; '),
      u.emailVerified ? 'Verified' : 'Unverified',
      u.accountStatus || u.status,
      formatDateTime(u.createdAt),
      formatDateTime(u.lastLoginAt),
    ]);
    const csv = [headers, ...rows]
      .map((line) => line.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mentory-users-page-${page}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteOrgId || !inviteEmail.trim()) {
      notify('Organization and email are required.', 'error');
      return;
    }
    setInviting(true);
    try {
      await createAdminInvitation({
        organizationId: inviteOrgId,
        email: inviteEmail.trim(),
        displayName: inviteName.trim() || undefined,
        role: inviteRole,
      });
      notify(`Invitation created for ${inviteEmail.trim()}.`, 'success');
      setInviteOpen(false);
      setInviteEmail('');
      setInviteName('');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create invitation.', 'error');
    } finally {
      setInviting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">User Management</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            Search, inspect, assign organizations/roles, suspend, or promote platform users ({total}{' '}
            total).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={exportCsv} className="ui-btn-secondary h-8">
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => setInviteOpen(true)}
            className="ui-btn-primary h-8"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Invite Staff Member
          </button>
          <button type="button" onClick={() => void load()} className="ui-btn-secondary h-8">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="ui-card p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="lg:col-span-2 relative">
          <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search name, email, UID, org..."
            className="ui-input-sm pl-9"
          />
        </div>

        <select
          value={roleFilter}
          onChange={(e) => {
            setRoleFilter(e.target.value);
            setPage(1);
          }}
          className="ui-select-sm"
        >
          <option value="all">All Roles</option>
          <option value="owner">Business Owner</option>
          <option value="manager">Manager</option>
          <option value="inventory_staff">Inventory Staff</option>
          <option value="sales_staff">Sales Staff</option>
          <option value="user">Regular User</option>
        </select>

        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="ui-select-sm"
        >
          <option value="all">All Statuses</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
          <option value="pending_deletion">Pending Deletion</option>
        </select>

        <select
          value={providerFilter}
          onChange={(e) => {
            setProviderFilter(e.target.value);
            setPage(1);
          }}
          className="ui-select-sm"
        >
          <option value="all">All Providers</option>
          <option value="password">Email / Password</option>
          <option value="google.com">Google</option>
          <option value="apple.com">Apple</option>
        </select>

        <select
          value={verifiedFilter}
          onChange={(e) => {
            setVerifiedFilter(e.target.value);
            setPage(1);
          }}
          className="ui-select-sm"
        >
          <option value="all">Verification: All</option>
          <option value="verified">Verified Only</option>
          <option value="unverified">Unverified Only</option>
        </select>

        <div className="lg:col-span-3 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500 dark:text-slate-400">Organization:</span>
          <select
            value={orgFilter}
            onChange={(e) => {
              setOrgFilter(e.target.value);
              setPage(1);
            }}
            className="ui-select-sm"
          >
            <option value="all">All Organizations</option>
            <option value="unassigned">Unassigned Users</option>
            {orgs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </div>

        <div className="lg:col-span-3 flex items-center justify-end gap-2 text-xs">
          <span className="text-slate-500 dark:text-slate-400">Sort by:</span>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="ui-select-sm"
          >
            <option value="createdAt">Created Date</option>
            <option value="lastLoginAt">Last Login</option>
            <option value="displayName">Name</option>
            <option value="email">Email</option>
            <option value="role">Role</option>
            <option value="status">Status</option>
          </select>
          <button
            type="button"
            onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
            className="ui-btn-secondary h-8 px-2.5"
          >
            {sortDir === 'desc' ? 'Newest / Z-A' : 'Oldest / A-Z'}
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-md">
          {error}
        </div>
      )}

      {/* Users Table */}
      <div className="ui-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400 uppercase">
                <th className="py-2.5 px-3">User / UID</th>
                <th className="py-2.5 px-3">Email</th>
                <th className="py-2.5 px-3">Organization</th>
                <th className="py-2.5 px-3">Role</th>
                <th className="py-2.5 px-3">Providers</th>
                <th className="py-2.5 px-3">Verified</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3">Created</th>
                <th className="py-2.5 px-3">Last Login</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {loading && users.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-slate-500 dark:text-slate-400">
                    Loading user records...
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-slate-500 dark:text-slate-400">
                    No users match the selected filters.
                  </td>
                </tr>
              ) : (
                users.map((u) => (
                  <tr key={u.uid} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                        {u.displayName}
                        {u.isPlatformAdmin && (
                          <span
                            title="Platform Super Admin"
                            className="text-blue-600 dark:text-blue-400"
                          >
                            <ShieldCheck className="w-3.5 h-3.5 inline" />
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                        {u.uid.slice(0, 12)}...
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">{u.email}</td>
                    <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">
                      {u.organizationName || u.organizationId}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="text-slate-700 dark:text-slate-300 text-[11px] font-medium">
                        {ROLE_LABELS[u.role] || u.role}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-[11px] text-slate-600 dark:text-slate-400">
                      {u.authProviders.join(', ')}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`text-[11px] font-medium ${
                          u.emailVerified
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {u.emailVerified ? 'Verified' : 'Unverified'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`text-[11px] font-medium capitalize ${
                          u.status === 'suspended'
                            ? 'text-red-600 dark:text-red-400'
                            : u.accountStatus === 'pending_deletion'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {u.accountStatus === 'pending_deletion' ? 'pending deletion' : u.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                      {formatDateTime(u.createdAt)}
                    </td>
                    <td className="py-2.5 px-3 text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                      {u.lastLoginAt ? formatDateTime(u.lastLoginAt) : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => navigate(`/admin/users/${encodeURIComponent(u.uid)}`)}
                        className="px-2.5 py-1 text-xs font-medium text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-950/70 rounded transition-colors"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400 tabular-nums">
          <span>
            Showing page {page} of {totalPages} ({total} users)
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="ui-btn-secondary h-7 w-7 p-0"
              aria-label="Previous page"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="ui-btn-secondary h-7 w-7 p-0"
              aria-label="Next page"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Invite Modal */}
      {inviteOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-4 animate-ui-fade">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl p-6 space-y-4 animate-ui-modal">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <MailPlus className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Invite User to Organization
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setInviteOpen(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSendInvite} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Target Organization *
                </label>
                <select
                  required
                  value={inviteOrgId}
                  onChange={(e) => setInviteOrgId(e.target.value)}
                  className="ui-select w-full text-xs"
                >
                  {orgs.length === 0 && <option value="">No organizations available</option>}
                  {orgs.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Email Address *
                </label>
                <input
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="staff@company.com"
                  className="ui-input text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Display Name
                </label>
                <input
                  type="text"
                  value={inviteName}
                  onChange={(e) => setInviteName(e.target.value)}
                  placeholder="Optional full name"
                  className="ui-input text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Assigned Role *
                </label>
                <select
                  value={inviteRole}
                  onChange={(e) =>
                    setInviteRole(e.target.value as 'manager' | 'inventory_staff' | 'sales_staff')
                  }
                  className="ui-select w-full text-xs"
                >
                  <option value="manager">Manager</option>
                  <option value="inventory_staff">Inventory Staff</option>
                  <option value="sales_staff">Sales Staff</option>
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setInviteOpen(false)}
                  className="ui-btn-secondary h-8"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={inviting || !inviteOrgId}
                  className="ui-btn-primary h-8"
                >
                  {inviting ? 'Creating...' : 'Create Invitation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
