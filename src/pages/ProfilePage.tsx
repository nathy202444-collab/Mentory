import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  LogOut,
  Mail,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ROLE_LABELS } from '../lib/automotiveSeeds';
import { formatDateTime } from '../lib/formatters';
import { useAppRoute } from '../lib/router';
import { MentoryLogoMark } from '../components/layout/AppShell';
import { ImageUploader } from '../components/ui/ImageUploader';
import { ThemeToggle } from '../components/ui/ThemeToggle';
import { useToast } from '../components/ui/Toast';
import { StatusText } from '../components/ui/UiPrimitives';

export function ProfilePage() {
  const {
    firebaseUser,
    userProfile,
    organization,
    isPlatformAdmin,
    resendVerificationEmail,
    refreshAuthUser,
    updateOwnProfile,
    linkAuthProvider,
    changeOrSetPassword,
    requestAccountDeletion,
    deleteOwnAccount,
    logout,
  } = useAuth();
  const { navigate } = useAppRoute();
  const { notify } = useToast();

  const [fullName, setFullName] = useState(userProfile?.fullName || userProfile?.displayName || '');
  const [phone, setPhone] = useState(userProfile?.phone || '');
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  const [linkingProvider, setLinkingProvider] = useState<'google.com' | 'apple.com' | null>(null);
  const [verifyingAction, setVerifyingAction] = useState(false);

  const [deleteReason, setDeleteReason] = useState('');
  const [confirmDeleteText, setConfirmDeleteText] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);

  useEffect(() => {
    setFullName(userProfile?.fullName || userProfile?.displayName || firebaseUser?.displayName || '');
    setPhone(userProfile?.phone || '');
  }, [userProfile, firebaseUser?.displayName]);

  if (!firebaseUser) {
    return null;
  }

  const providers = Array.from(
    new Set([
      ...(userProfile?.authProviders || []),
      ...(firebaseUser.providerData || []).map((p) => p?.providerId).filter(Boolean) as string[],
    ]),
  );
  const hasPasswordProvider = providers.includes('password');
  const hasGoogleProvider = providers.includes('google.com');
  const hasAppleProvider = providers.includes('apple.com');

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim()) {
      notify('Full name is required.', 'error');
      return;
    }
    setSavingProfile(true);
    try {
      await updateOwnProfile({ fullName, phone });
      notify('Account profile updated.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update profile.', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 8) {
      notify('New password must be at least 8 characters.', 'error');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      notify('New password and confirmation do not match.', 'error');
      return;
    }
    setSavingPassword(true);
    try {
      await changeOrSetPassword({
        currentPassword: hasPasswordProvider ? currentPassword : undefined,
        newPassword,
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      notify(hasPasswordProvider ? 'Password updated.' : 'Password set for your account.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update password.', 'error');
    } finally {
      setSavingPassword(false);
    }
  };

  const handleLinkProvider = async (providerId: 'google.com' | 'apple.com') => {
    setLinkingProvider(providerId);
    try {
      await linkAuthProvider(providerId);
      notify(
        `${providerId === 'google.com' ? 'Google' : 'Apple'} sign-in linked to your account.`,
        'success',
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to link provider.', 'error');
    } finally {
      setLinkingProvider(null);
    }
  };

  const handleRequestDeletion = async () => {
    setDeletingAccount(true);
    try {
      await requestAccountDeletion(deleteReason || 'User requested account deletion');
      notify('Account deletion request recorded.', 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to record deletion request.', 'error');
    } finally {
      setDeletingAccount(false);
    }
  };

  const handlePermanentDelete = async () => {
    if (confirmDeleteText !== 'DELETE') {
      notify('Type DELETE to permanently remove your account.', 'error');
      return;
    }
    setDeletingAccount(true);
    try {
      await deleteOwnAccount();
      navigate('/login');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not delete account.', 'error');
      setDeletingAccount(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <header className="sticky top-0 z-20 h-14 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="ui-btn-secondary h-8 px-2.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Workspace
          </button>
          <div className="flex items-center gap-2">
            <MentoryLogoMark className="w-6 h-6" />
            <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Account Profile
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <ThemeToggle variant="segmented" className="hidden sm:inline-flex" />
          <ThemeToggle className="sm:hidden" />
          {isPlatformAdmin && (
            <button
              type="button"
              onClick={() => navigate('/admin')}
              className="ui-btn-secondary h-8 px-3"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span className="hidden sm:inline">Admin Control Center</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-red-600 dark:text-red-400 bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900/60 rounded-md hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </header>

      <main className="max-w-4xl mx-auto p-4 sm:p-6 space-y-6">
        {/* Account Overview */}
        <section className="ui-card p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-900/60 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
                <UserIcon className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  {userProfile?.fullName ||
                    userProfile?.displayName ||
                    firebaseUser.displayName ||
                    'MENTORY User'}
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {userProfile?.email || firebaseUser.email}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs">
              <StatusText
                tone={firebaseUser.emailVerified ? 'success' : 'warning'}
                label={firebaseUser.emailVerified ? 'Email Verified' : 'Email Unverified'}
              />
              <span className="text-slate-300 dark:text-slate-700">·</span>
              <span className="font-medium text-slate-700 dark:text-slate-300">
                {userProfile ? ROLE_LABELS[userProfile.role] || userProfile.role : 'Standard User'}
              </span>
              {isPlatformAdmin && (
                <>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <span className="font-semibold text-blue-600 dark:text-blue-400">
                    Platform Admin
                  </span>
                </>
              )}
            </div>
          </div>

          {!firebaseUser.emailVerified && (
            <div className="p-3.5 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-md flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
              <span>
                Please verify your email address before uploading avatars or accessing workspace
                modules.
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={verifyingAction}
                  onClick={async () => {
                    setVerifyingAction(true);
                    try {
                      await resendVerificationEmail();
                      notify('Verification email sent.', 'success');
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Failed to send email.', 'error');
                    } finally {
                      setVerifyingAction(false);
                    }
                  }}
                  className="ui-btn-secondary h-8"
                >
                  <Mail className="w-3.5 h-3.5" />
                  Resend Email
                </button>
                <button
                  type="button"
                  disabled={verifyingAction}
                  onClick={async () => {
                    setVerifyingAction(true);
                    try {
                      const ok = await refreshAuthUser();
                      notify(
                        ok ? 'Email verification confirmed.' : 'Not verified yet.',
                        ok ? 'success' : 'info',
                      );
                    } finally {
                      setVerifyingAction(false);
                    }
                  }}
                  className="ui-btn-primary h-8"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Refresh Status
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 text-xs">
            <div className="p-3.5 rounded-md bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500 dark:text-slate-400">Organization</div>
              <div className="font-semibold text-slate-900 dark:text-slate-100 mt-1">
                {organization?.name ||
                  (userProfile?.organizationId && userProfile.organizationId !== 'unassigned'
                    ? userProfile.organizationId
                    : 'Not Assigned')}
              </div>
            </div>
            <div className="p-3.5 rounded-md bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500 dark:text-slate-400">Account Status</div>
              <div className="font-semibold text-slate-900 dark:text-slate-100 mt-1 capitalize">
                {(userProfile?.accountStatus || userProfile?.status || 'active').replace('_', ' ')}
              </div>
            </div>
            <div className="p-3.5 rounded-md bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500 dark:text-slate-400">Last Sign-In</div>
              <div className="font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
                {userProfile?.lastLoginAt
                  ? formatDateTime(userProfile.lastLoginAt)
                  : 'Current session'}
              </div>
            </div>
          </div>

          {/* Profile Avatar Upload via Supabase Storage */}
          <div className="space-y-2">
            <ImageUploader
              organizationId={userProfile?.organizationId || 'unassigned'}
              entityType="users"
              entityId={firebaseUser.uid}
              currentStoragePath={userProfile?.avatarStoragePath}
              currentAssetId={userProfile?.avatarAssetId}
              label="Profile Picture (Supabase Storage)"
              helperText="JPEG, PNG, or WebP up to 5 MB."
              disabled={!firebaseUser.emailVerified}
              onUploaded={async ({ storagePath, assetId }) => {
                await updateOwnProfile({
                  fullName: fullName.trim() || userProfile?.displayName || 'MENTORY User',
                  phone,
                  avatarStoragePath: storagePath,
                  avatarAssetId: assetId,
                });
                notify('Profile photo updated.', 'success');
              }}
              onDeleted={async () => {
                await updateOwnProfile({
                  fullName: fullName.trim() || userProfile?.displayName || 'MENTORY User',
                  phone,
                  avatarStoragePath: '',
                  avatarAssetId: '',
                });
                notify('Profile photo removed.', 'info');
              }}
            />
            {!userProfile?.avatarStoragePath && userProfile?.oauthPhotoURL && (
              <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <img
                  src={userProfile.oauthPhotoURL}
                  alt="Provider avatar"
                  referrerPolicy="no-referrer"
                  className="w-6 h-6 rounded-full border border-slate-200 dark:border-slate-700"
                />
                <span>
                  Currently showing your sign-in provider photo until you upload a custom avatar.
                </span>
              </div>
            )}
          </div>

          <form onSubmit={handleSaveProfile} className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Full Name *
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="ui-input"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Phone Number
              </label>
              <input
                type="text"
                maxLength={40}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+255 700 000 000"
                className="ui-input"
              />
            </div>

            <div className="sm:col-span-2 flex justify-end">
              <button type="submit" disabled={savingProfile} className="ui-btn-primary">
                <Save className="w-3.5 h-3.5" />
                {savingProfile ? 'Saving...' : 'Save Profile Changes'}
              </button>
            </div>
          </form>
        </section>

        {/* Linked Authentication Providers */}
        <section className="ui-card p-6 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            <Link2 className="w-4 h-4 text-slate-400 dark:text-slate-500" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Linked Sign-In Methods
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3.5 border border-slate-200 dark:border-slate-800 rounded-md flex items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Email & Password
                </div>
                <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                  {hasPasswordProvider ? 'Configured' : 'Not set yet'}
                </div>
              </div>
              <StatusText
                tone={hasPasswordProvider ? 'success' : 'muted'}
                label={hasPasswordProvider ? 'Linked' : 'Off'}
              />
            </div>

            <div className="p-3.5 border border-slate-200 dark:border-slate-800 rounded-md flex items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">Google</div>
                <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                  {hasGoogleProvider ? 'Connected' : 'Not linked'}
                </div>
              </div>
              {hasGoogleProvider ? (
                <StatusText tone="success" label="Linked" />
              ) : (
                <button
                  type="button"
                  disabled={linkingProvider !== null}
                  onClick={() => void handleLinkProvider('google.com')}
                  className="ui-btn-secondary h-7 px-2.5"
                >
                  {linkingProvider === 'google.com' ? 'Linking...' : 'Link'}
                </button>
              )}
            </div>

            <div className="p-3.5 border border-slate-200 dark:border-slate-800 rounded-md flex items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">Apple</div>
                <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                  {hasAppleProvider ? 'Connected' : 'Not linked'}
                </div>
              </div>
              {hasAppleProvider ? (
                <StatusText tone="success" label="Linked" />
              ) : (
                <button
                  type="button"
                  disabled={linkingProvider !== null}
                  onClick={() => void handleLinkProvider('apple.com')}
                  className="ui-btn-secondary h-7 px-2.5"
                >
                  {linkingProvider === 'apple.com' ? 'Linking...' : 'Link'}
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Password Security */}
        <section className="ui-card p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-slate-400 dark:text-slate-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {hasPasswordProvider ? 'Change Password' : 'Set Account Password'}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setShowPasswords((v) => !v)}
              className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
            >
              {showPasswords ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {showPasswords ? 'Hide' : 'Show'}
            </button>
          </div>

          <form onSubmit={handleSavePassword} className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {hasPasswordProvider && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Current Password *
                </label>
                <input
                  type={showPasswords ? 'text' : 'password'}
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="ui-input"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                New Password *
              </label>
              <input
                type={showPasswords ? 'text' : 'password'}
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                className="ui-input"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Confirm New Password *
              </label>
              <input
                type={showPasswords ? 'text' : 'password'}
                required
                minLength={8}
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
                className="ui-input"
              />
            </div>

            <div className="sm:col-span-3 flex justify-end">
              <button type="submit" disabled={savingPassword} className="ui-btn-primary">
                <KeyRound className="w-3.5 h-3.5" />
                {savingPassword
                  ? 'Updating...'
                  : hasPasswordProvider
                    ? 'Update Password'
                    : 'Set Password'}
              </button>
            </div>
          </form>
        </section>

        {/* Account Deletion */}
        <section className="bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900/60 rounded-lg p-6 space-y-4">
          <div className="flex items-center gap-2 border-b border-red-100 dark:border-red-900/40 pb-3 text-red-700 dark:text-red-400">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <h2 className="text-sm font-semibold">Account Deletion</h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 rounded-md space-y-2.5">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Request Account Deletion
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Flags your profile as <span className="font-mono">pending_deletion</span> for
                administrator review while preserving organization audit integrity.
              </p>
              <input
                type="text"
                maxLength={300}
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                placeholder="Optional reason for deletion request"
                className="ui-input-sm"
              />
              <button
                type="button"
                disabled={deletingAccount || userProfile?.accountStatus === 'pending_deletion'}
                onClick={() => void handleRequestDeletion()}
                className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800/60 rounded-md hover:bg-amber-100 dark:hover:bg-amber-950/60 disabled:opacity-50 transition-colors"
              >
                {userProfile?.accountStatus === 'pending_deletion'
                  ? 'Deletion Request Submitted'
                  : 'Submit Deletion Request'}
              </button>
            </div>

            <div className="p-4 bg-red-50/50 dark:bg-red-950/20 border border-red-200 dark:border-red-900/50 rounded-md space-y-2.5">
              <div className="text-xs font-semibold text-red-900 dark:text-red-300">
                Permanently Delete Account
              </div>
              {userProfile?.role === 'owner' ? (
                <p className="text-[11px] text-red-800 dark:text-red-300/90">
                  Organization owners cannot self-delete while owning an active business workspace.
                  Submit a deletion request or contact a platform administrator.
                </p>
              ) : (
                <>
                  <p className="text-[11px] text-red-800 dark:text-red-300/90">
                    Removes your user profile and authentication credentials permanently. Type{' '}
                    <span className="font-mono font-bold">DELETE</span> to confirm.
                  </p>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={confirmDeleteText}
                      onChange={(e) => setConfirmDeleteText(e.target.value)}
                      placeholder="Type DELETE"
                      className="ui-input-sm flex-1"
                    />
                    <button
                      type="button"
                      disabled={deletingAccount || confirmDeleteText !== 'DELETE'}
                      onClick={() => void handlePermanentDelete()}
                      className="ui-btn-danger h-8"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
