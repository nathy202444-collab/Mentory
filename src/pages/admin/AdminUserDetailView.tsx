import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { sendPasswordResetEmail } from 'firebase/auth';
import { useAuth } from '../../context/AuthContext';
import {
  fetchAdminUserDetail,
  removeAdminUserProfile,
  togglePlatformAdminRole,
  updateAdminUserRoleOrg,
  updateAdminUserStatus,
  type AdminUserDetailResponse,
} from '../../lib/adminClient';
import { ROLE_LABELS } from '../../lib/automotiveSeeds';
import { auth } from '../../lib/firebase';
import { formatDateTime } from '../../lib/formatters';
import { useAppRoute } from '../../lib/router';
import { SignedImage } from '../../components/ui/SignedImage';
import { useToast } from '../../components/ui/Toast';
import type { UserRole } from '../../types/mentory';

export function AdminUserDetailView({ uid }: { uid: string }) {
  const { firebaseUser } = useAuth();
  const { navigate } = useAppRoute();
  const { notify } = useToast();

  const [detail, setDetail] = useState<AdminUserDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedRole, setSelectedRole] = useState<UserRole>('user');
  const [selectedOrgId, setSelectedOrgId] = useState('unassigned');
  const [roleReason, setRoleReason] = useState('');
  const [savingRole, setSavingRole] = useState(false);

  const [statusModalOpen, setStatusModalOpen] = useState(false);
  const [statusReason, setStatusReason] = useState('');
  const [savingStatus, setSavingStatus] = useState(false);

  const [adminNotes, setAdminNotes] = useState('');
  const [savingAdmin, setSavingAdmin] = useState(false);

  const [sendingReset, setSendingReset] = useState(false);

  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminUserDetail(uid);
      setDetail(res);
      setSelectedRole(res.user.role);
      setSelectedOrgId(res.user.organizationId || 'unassigned');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load user details.');
    } finally {
      setLoading(false);
    }
  }, [uid]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !detail) {
    return (
      <div className="ui-card p-6 text-sm text-slate-600 dark:text-slate-400">
        Loading user profile...
      </div>
    );
  }

  if (error && !detail) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900/60 rounded-lg p-6 space-y-3">
        <div className="text-sm font-semibold text-red-900 dark:text-red-300">
          Error loading user
        </div>
        <p className="text-xs text-red-700 dark:text-red-400">{error}</p>
        <button
          type="button"
          onClick={() => navigate('/admin/users')}
          className="ui-btn-secondary h-8"
        >
          Back to Users
        </button>
      </div>
    );
  }

  if (!detail) return null;
  const { user, organizations, auditLogs } = detail;
  const isSelf = firebaseUser?.uid === user.uid;

  const handleSaveRoleOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRole(true);
    try {
      await updateAdminUserRoleOrg(user.uid, selectedRole, selectedOrgId, roleReason);
      notify('User role and organization assignment updated.', 'success');
      setRoleReason('');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update role/organization.', 'error');
    } finally {
      setSavingRole(false);
    }
  };

  const handleToggleSuspension = async (e: React.FormEvent) => {
    e.preventDefault();
    if (statusReason.trim().length < 3) {
      notify('Please enter a reason (minimum 3 characters).', 'error');
      return;
    }
    const nextStatus = user.status === 'suspended' ? 'active' : 'suspended';
    setSavingStatus(true);
    try {
      await updateAdminUserStatus(user.uid, nextStatus, statusReason.trim());
      notify(
        nextStatus === 'suspended' ? 'User account suspended.' : 'User account reactivated.',
        'success',
      );
      setStatusModalOpen(false);
      setStatusReason('');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update account status.', 'error');
    } finally {
      setSavingStatus(false);
    }
  };

  const handleTogglePlatformAdmin = async () => {
    const action = user.isPlatformAdmin ? 'revoke' : 'grant';
    setSavingAdmin(true);
    try {
      await togglePlatformAdminRole({
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        action,
        notes: adminNotes.trim() || undefined,
      });
      notify(
        action === 'grant' ? 'Platform Admin privileges granted.' : 'Platform Admin privileges revoked.',
        'success',
      );
      setAdminNotes('');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update admin status.', 'error');
    } finally {
      setSavingAdmin(false);
    }
  };

  const handleSendPasswordReset = async () => {
    if (!user.email) return;
    setSendingReset(true);
    try {
      await sendPasswordResetEmail(auth, user.email);
      notify(`Password reset email sent to ${user.email}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not trigger password reset.', 'error');
    } finally {
      setSendingReset(false);
    }
  };

  const handleRemoveUser = async () => {
    if (deleteConfirm !== 'REMOVE') {
      notify('Type REMOVE to confirm profile removal.', 'error');
      return;
    }
    setDeleting(true);
    try {
      const res = await removeAdminUserProfile(user.uid, deleteReason || 'Removed via Admin Center');
      notify(res.authNote, 'info');
      navigate('/admin/users');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to remove user profile.', 'error');
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate('/admin/users')}
            className="ui-btn-secondary h-8 px-2.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            All Users
          </button>
          <div>
            <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              {user.displayName}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">{user.uid}</p>
          </div>
        </div>

        <button type="button" onClick={() => void load()} className="ui-btn-secondary h-8">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Overview Header Card */}
      <div className="ui-card p-5 flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-4">
          <SignedImage
            storagePath={user.avatarStoragePath || user.oauthPhotoURL}
            alt={user.displayName}
            entityType="users"
            className="w-16 h-16 rounded-full object-cover"
          />
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-base font-bold text-slate-900 dark:text-slate-100">
                {user.fullName || user.displayName}
              </span>
              {user.isPlatformAdmin && (
                <span className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 text-xs font-semibold">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Platform Admin
                </span>
              )}
              <span className="text-slate-300 dark:text-slate-700">·</span>
              <span
                className={`text-xs font-medium capitalize ${
                  user.status === 'suspended'
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {(user.accountStatus || user.status).replace('_', ' ')}
              </span>
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-300">
              {user.email} · {user.phone || 'No phone'}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              Providers: {user.authProviders.join(', ')} · Email Verified:{' '}
              {user.emailVerified ? 'Yes' : 'No'} · Created: {formatDateTime(user.createdAt)} ·
              Last Login: {user.lastLoginAt ? formatDateTime(user.lastLoginAt) : '—'}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={sendingReset}
            onClick={() => void handleSendPasswordReset()}
            className="ui-btn-secondary h-8"
          >
            <KeyRound className="w-3.5 h-3.5" />
            {sendingReset ? 'Sending...' : 'Send Password Reset'}
          </button>

          {!isSelf && (
            <button
              type="button"
              onClick={() => setStatusModalOpen(true)}
              className={`inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium rounded-md text-white transition-colors ${
                user.status === 'suspended'
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-red-600 hover:bg-red-700'
              }`}
            >
              {user.status === 'suspended' ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Reactivate Account
                </>
              ) : (
                <>
                  <ShieldAlert className="w-3.5 h-3.5" />
                  Suspend Account
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {user.status === 'suspended' && user.suspensionReason && (
        <div className="p-4 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-lg text-xs text-red-900 dark:text-red-200">
          <strong>Suspension Reason:</strong> {user.suspensionReason}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Role & Organization Assignment */}
        <form onSubmit={handleSaveRoleOrg} className="ui-card p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 border-b border-slate-200 dark:border-slate-800 pb-2.5">
            Organization &amp; Role Assignment
          </h2>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Organization
            </label>
            <select
              value={selectedOrgId}
              onChange={(e) => setSelectedOrgId(e.target.value)}
              className="ui-select w-full text-xs"
            >
              <option value="unassigned">Unassigned</option>
              {organizations.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name} ({o.status})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Workspace Role
            </label>
            <select
              value={selectedRole}
              onChange={(e) => setSelectedRole(e.target.value as UserRole)}
              className="ui-select w-full text-xs"
            >
              {(['owner', 'manager', 'inventory_staff', 'sales_staff', 'user'] as UserRole[]).map(
                (r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ),
              )}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Audit Note (optional)
            </label>
            <input
              type="text"
              value={roleReason}
              onChange={(e) => setRoleReason(e.target.value)}
              placeholder="Reason for role or org reassignment"
              className="ui-input text-xs"
            />
          </div>

          <button type="submit" disabled={savingRole} className="ui-btn-primary">
            <Save className="w-3.5 h-3.5" />
            {savingRole ? 'Saving...' : 'Save Role & Organization'}
          </button>
        </form>

        {/* Platform Admin Privilege & Removal */}
        <div className="space-y-4">
          <div className="ui-card p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 border-b border-slate-200 dark:border-slate-800 pb-2.5">
              Platform Administrator Privileges
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Platform Administrators can inspect all organizations, suspend accounts, edit global
              settings, and review platform audit logs.
            </p>
            <input
              type="text"
              value={adminNotes}
              onChange={(e) => setAdminNotes(e.target.value)}
              placeholder="Grant/revoke justification note"
              className="ui-input text-xs"
            />
            <button
              type="button"
              disabled={savingAdmin || isSelf}
              onClick={() => void handleTogglePlatformAdmin()}
              className={`inline-flex items-center gap-1.5 h-9 px-4 text-xs font-medium rounded-md disabled:opacity-50 transition-colors ${
                user.isPlatformAdmin
                  ? 'text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 hover:bg-red-100 dark:hover:bg-red-950/60'
                  : 'text-white bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-500'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              {user.isPlatformAdmin ? 'Revoke Platform Admin' : 'Promote to Platform Admin'}
            </button>
          </div>

          {!isSelf && (
            <div className="bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900/60 rounded-lg p-5 space-y-3">
              <h2 className="text-sm font-semibold text-red-900 dark:text-red-300">
                Remove User Profile
              </h2>
              <p className="text-[11px] text-red-800 dark:text-red-300/90">
                Deletes the Firestore profile for this user and records an immutable audit event.
                Type <span className="font-mono font-bold">REMOVE</span> to confirm.
              </p>
              <input
                type="text"
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                placeholder="Reason for removal"
                className="ui-input-sm"
              />
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={deleteConfirm}
                  onChange={(e) => setDeleteConfirm(e.target.value)}
                  placeholder="Type REMOVE"
                  className="ui-input-sm flex-1"
                />
                <button
                  type="button"
                  disabled={deleting || deleteConfirm !== 'REMOVE'}
                  onClick={() => void handleRemoveUser()}
                  className="ui-btn-danger h-8"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* User Audit History */}
      <div className="ui-card overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            User Audit History
          </h2>
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {auditLogs.length === 0 ? (
            <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
              No platform audit records for this user yet.
            </div>
          ) : (
            auditLogs.map((log) => (
              <div key={log.id} className="px-5 py-3 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {log.action}
                  </span>
                  <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                    {formatDateTime(log.createdAt)}
                  </span>
                </div>
                <div className="text-slate-700 dark:text-slate-300">{log.summary}</div>
                {log.reason && (
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Reason: {log.reason}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* Suspend / Reactivate Modal */}
      {statusModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-4 animate-ui-fade">
          <form
            onSubmit={handleToggleSuspension}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl p-6 space-y-4 animate-ui-modal"
          >
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {user.status === 'suspended' ? 'Reactivate User Account' : 'Suspend User Account'}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {user.status === 'suspended'
                ? `Restore workspace access for ${user.email}.`
                : `Immediately block workspace access for ${user.email}. A mandatory reason will be logged in the audit trail.`}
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
                placeholder="Enter administrative justification..."
                className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setStatusModalOpen(false)}
                className="ui-btn-secondary h-8"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingStatus}
                className={`inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-white rounded-md disabled:opacity-50 transition-colors ${
                  user.status === 'suspended'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-red-600 hover:bg-red-700'
                }`}
              >
                {savingStatus
                  ? 'Saving...'
                  : user.status === 'suspended'
                    ? 'Confirm Reactivate'
                    : 'Confirm Suspend'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
