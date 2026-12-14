import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  deleteUser,
  EmailAuthProvider,
  getRedirectResult,
  linkWithCredential,
  linkWithPopup,
  onAuthStateChanged,
  OAuthProvider,
  reauthenticateWithCredential,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updatePassword,
  updateProfile,
  type AuthCredential,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  appleProvider,
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  isOfflineLikeError,
  OperationType,
} from '../lib/firebase';
import { toDate } from '../lib/formatters';
import { bootstrapOrganization, writePlatformAuditLog } from '../lib/inventoryService';
import {
  clearOfflineAuthCache,
  loadOfflineAuthCache,
  saveOfflineAuthCache,
} from '../lib/offlineDb';
import { isDeviceOnline } from '../lib/offlineOperations';
import type {
  AppNotification,
  Invitation,
  Organization,
  OrganizationSettings,
  PlatformAdmin,
  PlatformSettings,
  UserProfile,
  UserRole,
  Warehouse,
} from '../types/mentory';

export const BOOTSTRAPPED_ADMIN_EMAIL = 'nathy202444@gmail.com';

export const DEFAULT_PLATFORM_SETTINGS: PlatformSettings = {
  id: 'global',
  platformName: 'MENTORY',
  allowRegistration: true,
  requireEmailVerification: true,
  allowGoogleAuth: true,
  allowAppleAuth: true,
  allowSelfServeOrgCreation: true,
  maintenanceMode: false,
  maintenanceMessage: 'Scheduled platform maintenance is currently underway.',
  defaultCurrency: 'TZS',
  defaultTimezone: 'Africa/Dar_es_Salaam',
  sessionTimeoutMinutes: 1440,
  requireStrongPasswords: true,
  allowedRoles: ['owner', 'manager', 'inventory_staff', 'sales_staff', 'user'],
  updatedBy: 'system',
  updatedAt: null,
};

export type PermissionKey =
  | 'manage_settings'
  | 'manage_users'
  | 'manage_org'
  | 'view_audit_logs'
  | 'view_financial_reports'
  | 'manage_products'
  | 'manage_categories'
  | 'manage_suppliers'
  | 'adjust_stock'
  | 'manage_purchases'
  | 'manage_sales'
  | 'manage_customers';

const ROLE_PERMISSIONS: Record<UserRole, Set<PermissionKey>> = {
  owner: new Set([
    'manage_settings',
    'manage_users',
    'manage_org',
    'view_audit_logs',
    'view_financial_reports',
    'manage_products',
    'manage_categories',
    'manage_suppliers',
    'adjust_stock',
    'manage_purchases',
    'manage_sales',
    'manage_customers',
  ]),
  manager: new Set([
    'view_audit_logs',
    'view_financial_reports',
    'manage_products',
    'manage_categories',
    'manage_suppliers',
    'adjust_stock',
    'manage_purchases',
    'manage_sales',
    'manage_customers',
  ]),
  inventory_staff: new Set([
    'manage_products',
    'manage_categories',
    'manage_suppliers',
    'adjust_stock',
    'manage_purchases',
  ]),
  sales_staff: new Set(['manage_sales', 'manage_customers']),
  user: new Set(),
};

export interface PendingCredentialLink {
  email: string;
  providerId: string;
  credential: AuthCredential;
  existingMethods: string[];
}

export function mapFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  switch (code) {
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/user-disabled':
      return 'This account has been disabled in Firebase Authentication.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Invalid email or password. Please check your credentials and try again.';
    case 'auth/email-already-in-use':
      return 'An account with this email address already exists. Sign in or reset your password instead.';
    case 'auth/weak-password':
      return 'Password is too weak. Use at least 8 characters with uppercase, lowercase, and numbers.';
    case 'auth/too-many-requests':
      return 'Too many attempts detected. Please wait a few minutes before trying again.';
    case 'auth/popup-closed-by-user':
      return 'Sign-in window was closed before authentication completed.';
    case 'auth/popup-blocked':
      return 'Sign-in popup was blocked by your browser. Redirecting or allow popups to continue.';
    case 'auth/operation-not-allowed':
      return 'This sign-in provider is not enabled yet in Firebase Authentication. Enable it in Firebase Console → Authentication → Sign-in method.';
    case 'auth/unauthorized-domain':
      return 'This app domain is not authorized yet in Firebase Console → Authentication → Settings → Authorized domains.';
    case 'auth/requires-recent-login':
      return 'For your security, please re-authenticate before changing your password or deleting your account.';
    case 'auth/provider-already-linked':
      return 'This sign-in provider is already linked to your account.';
    case 'auth/credential-already-in-use':
      return 'That social account is already linked to a different MENTORY user.';
    default:
      return error instanceof Error ? error.message : 'Authentication error occurred.';
  }
}

function extractProviders(user: User, extraProvider?: string): string[] {
  const set = new Set<string>();
  for (const p of user.providerData || []) {
    if (p?.providerId) set.add(p.providerId);
  }
  if (extraProvider) set.add(extraProvider);
  if (set.size === 0) set.add('password');
  return Array.from(set);
}

function deriveDisplayName(user: User, fallbackEmail?: string | null): string {
  if (user.displayName && user.displayName.trim()) {
    return user.displayName.trim().slice(0, 120);
  }
  const email = user.email || fallbackEmail || '';
  if (email.includes('@')) {
    return email.split('@')[0].slice(0, 120) || 'MENTORY User';
  }
  return 'MENTORY User';
}

function deriveSafeEmail(user: User): string {
  if (user.email && user.email.trim()) {
    return user.email.trim().toLowerCase().slice(0, 160);
  }
  const providerEmail = user.providerData?.find((p) => p?.email)?.email;
  if (providerEmail && providerEmail.trim()) {
    return providerEmail.trim().toLowerCase().slice(0, 160);
  }
  return `${user.uid}@privaterelay.appleid.local`.slice(0, 160);
}

interface AuthContextValue {
  authReady: boolean;
  firebaseUser: User | null;
  userProfile: UserProfile | null;
  organization: Organization | null;
  settings: OrganizationSettings | null;
  platformSettings: PlatformSettings;
  platformAdminRecord: PlatformAdmin | null;
  warehouses: Warehouse[];
  notifications: AppNotification[];
  pendingInvitation: Invitation | null;
  pendingCredentialLink: PendingCredentialLink | null;
  isBootstrappedAdmin: boolean;
  isPlatformAdmin: boolean;
  needsEmailVerification: boolean;
  needsOnboarding: boolean;
  profileLoading: boolean;
  authError: string | null;
  clearAuthError: () => void;
  clearPendingCredentialLink: () => void;
  registerWithEmail: (data: { fullName: string; email: string; password: string }) => Promise<void>;
  signInWithEmail: (data: { email: string; password: string; rememberMe: boolean }) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signInWithApple: () => Promise<void>;
  sendResetPassword: (email: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshAuthUser: () => Promise<boolean>;
  updateOwnProfile: (data: {
    fullName: string;
    phone?: string;
    avatarStoragePath?: string;
    avatarAssetId?: string;
  }) => Promise<void>;
  linkAuthProvider: (provider: 'google.com' | 'apple.com') => Promise<void>;
  changeOrSetPassword: (data: { currentPassword?: string; newPassword: string }) => Promise<void>;
  requestAccountDeletion: (reason: string) => Promise<void>;
  deleteOwnAccount: () => Promise<void>;
  logout: () => Promise<void>;
  initializeWorkspace: (data: {
    businessName: string;
    phone?: string;
    city?: string;
    country?: string;
    address?: string;
  }) => Promise<void>;
  acceptPendingInvitation: () => Promise<void>;
  refreshWorkspaceData: () => Promise<void>;
  can: (permission: PermissionKey) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [organization, setOrganization] = useState<Organization | null>(null);
  const [settings, setSettings] = useState<OrganizationSettings | null>(null);
  const [platformSettings, setPlatformSettings] = useState<PlatformSettings>(DEFAULT_PLATFORM_SETTINGS);
  const [platformAdminRecord, setPlatformAdminRecord] = useState<PlatformAdmin | null>(null);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [pendingInvitation, setPendingInvitation] = useState<Invitation | null>(null);
  const [pendingCredentialLink, setPendingCredentialLink] = useState<PendingCredentialLink | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [cachedPlatformAdmin, setCachedPlatformAdmin] = useState(false);

  const syncedLoginSessionRef = useRef<string | null>(null);
  const workspaceLoadSeqRef = useRef(0);
  const latestAuthCacheStateRef = useRef<{
    userProfile: UserProfile | null;
    organization: Organization | null;
    settings: OrganizationSettings | null;
    warehouses: Warehouse[];
    platformSettings: PlatformSettings;
    isPlatformAdmin: boolean;
  }>({
    userProfile: null,
    organization: null,
    settings: null,
    warehouses: [],
    platformSettings: DEFAULT_PLATFORM_SETTINGS,
    isPlatformAdmin: false,
  });

  const isBootstrappedAdmin = Boolean(
    firebaseUser?.email &&
      firebaseUser.emailVerified &&
      firebaseUser.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL,
  );

  const isPlatformAdmin = Boolean(
    firebaseUser?.emailVerified &&
      (isBootstrappedAdmin || platformAdminRecord?.status === 'active' || cachedPlatformAdmin),
  );

  useEffect(() => {
    latestAuthCacheStateRef.current = {
      userProfile,
      organization,
      settings,
      warehouses,
      platformSettings,
      isPlatformAdmin,
    };
  }, [userProfile, organization, settings, warehouses, platformSettings, isPlatformAdmin]);

  const syncUserDocumentAfterAuth = useCallback(
    async (user: User, providerHint?: string, explicitName?: string): Promise<UserProfile | null> => {
      const userRef = doc(db, 'users', user.uid);
      const snap = await getDoc(userRef);
      const providers = extractProviders(user, providerHint);
      const safeEmail = deriveSafeEmail(user);
      const displayName = (explicitName || deriveDisplayName(user, safeEmail)).slice(0, 120);

      if (!snap.exists()) {
        const now = serverTimestamp();
        const newProfile: UserProfile = {
          uid: user.uid,
          organizationId: 'unassigned',
          organizationIds: [],
          email: safeEmail,
          displayName,
          fullName: displayName,
          phone: '',
          role: 'user',
          status: 'active',
          accountStatus: 'active',
          authProviders: providers,
          emailVerified: user.emailVerified,
          ...(user.photoURL ? { oauthPhotoURL: user.photoURL.slice(0, 600) } : {}),
          lastLoginAt: now,
          createdAt: now,
          updatedAt: now,
        };
        await setDoc(userRef, newProfile);
        await writePlatformAuditLog({
          action: 'USER_REGISTERED',
          eventType: 'auth',
          targetType: 'user',
          targetId: user.uid,
          summary: `New user account registered via ${providerHint || providers.join(', ')} (${safeEmail}).`,
          actorUid: user.uid,
          actorRole: 'user',
          actorEmail: safeEmail,
          actorName: displayName,
          newState: `role=user; providers=${providers.join(',')}`,
        });
        return newProfile;
      }

      const existing = snap.data() as UserProfile;
      const mergedProviders = Array.from(new Set([...(existing.authProviders || []), ...providers]));
      const updates: Record<string, unknown> = {
        authProviders: mergedProviders,
        emailVerified: user.emailVerified,
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (user.photoURL && user.photoURL !== existing.oauthPhotoURL) {
        updates.oauthPhotoURL = user.photoURL.slice(0, 600);
      }
      await updateDoc(userRef, updates);

      if (syncedLoginSessionRef.current !== user.uid) {
        syncedLoginSessionRef.current = user.uid;
        await writePlatformAuditLog({
          action: 'USER_SIGNED_IN',
          eventType: 'auth',
          targetType: 'user',
          targetId: user.uid,
          organizationId: existing.organizationId !== 'unassigned' ? existing.organizationId : undefined,
          summary: `User signed in via ${providerHint || mergedProviders.join(', ')} (${existing.email}).`,
          actorUid: user.uid,
          actorRole: existing.role,
          actorEmail: existing.email,
          actorName: existing.displayName,
        });
      }

      return {
        ...existing,
        authProviders: mergedProviders,
        emailVerified: user.emailVerified,
      };
    },
    [],
  );

  // Fetch safe public platform config before/during auth
  useEffect(() => {
    let cancelled = false;
    fetch('/api/platform/public-config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data && typeof data === 'object') {
          setPlatformSettings((prev) => ({ ...prev, ...data }));
        }
      })
      .catch(() => {
        // Non-fatal fallback to defaults
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadUserWorkspace = useCallback(
    async (user: User) => {
      const reqId = ++workspaceLoadSeqRef.current;
      setProfileLoading(true);
      setAuthError(null);

      // Step 1: Hydrate immediately from IndexedDB auth cache so returning/offline sessions load without delay
      const cached = await loadOfflineAuthCache(user.uid);
      if (workspaceLoadSeqRef.current !== reqId) return;

      if (cached) {
        if (cached.platformSettings) {
          setPlatformSettings({ ...DEFAULT_PLATFORM_SETTINGS, ...cached.platformSettings });
        }
        setCachedPlatformAdmin(Boolean(cached.isPlatformAdmin));
        setUserProfile(cached.userProfile);
        setOrganization(cached.organization);
        setSettings(cached.settings);
        setWarehouses(cached.warehouses || []);
      }

      if (!isDeviceOnline()) {
        // Offline session: keep hydrated IndexedDB workspace cache without throwing network errors
        if (workspaceLoadSeqRef.current === reqId) {
          if (!cached && !user.emailVerified) {
            setAuthError('You are offline. Connect to the internet to complete account verification.');
          } else if (!cached) {
            setAuthError('You are offline and this workspace has not been synced to this device yet.');
          }
          setProfileLoading(false);
        }
        return;
      }

      try {
        if (user.emailVerified) {
          try {
            const tokenResult = await user.getIdTokenResult();
            if (!tokenResult.claims.email_verified) {
              await user.getIdToken(true);
            }
          } catch (tokenErr) {
            const code =
              typeof tokenErr === 'object' && tokenErr !== null && 'code' in tokenErr
                ? String((tokenErr as { code?: unknown }).code || '')
                : '';
            if (
              code === 'auth/user-token-expired' ||
              code === 'auth/user-disabled' ||
              code === 'auth/invalid-user-token'
            ) {
              await clearOfflineAuthCache(user.uid);
              await signOut(auth);
              if (workspaceLoadSeqRef.current === reqId) {
                setAuthError('Your session expired or was revoked. Please sign in again.');
              }
              return;
            }
            // Non-fatal transient token check
          }
        }
        if (workspaceLoadSeqRef.current !== reqId) return;

        let resolvedPlatformSettings = platformSettings;
        // Check platformSettings/global while signed in
        try {
          const psSnap = await getDoc(doc(db, 'platformSettings', 'global'));
          if (psSnap.exists() && workspaceLoadSeqRef.current === reqId) {
            resolvedPlatformSettings = {
              ...DEFAULT_PLATFORM_SETTINGS,
              ...(psSnap.data() as PlatformSettings),
            };
            setPlatformSettings(resolvedPlatformSettings);
          }
        } catch {
          // Non-fatal if platformSettings doc hasn't been initialized yet
        }
        if (workspaceLoadSeqRef.current !== reqId) return;

        // Check if verified user is a platform admin
        let adminDoc: PlatformAdmin | null = null;
        if (user.emailVerified) {
          try {
            const adminSnap = await getDoc(doc(db, 'platformAdmins', user.uid));
            if (adminSnap.exists()) {
              adminDoc = adminSnap.data() as PlatformAdmin;
            } else if (user.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL) {
              const now = serverTimestamp();
              const seedAdmin: PlatformAdmin = {
                uid: user.uid,
                email: user.email.toLowerCase(),
                displayName: deriveDisplayName(user),
                status: 'active',
                grantedBy: user.uid,
                notes: 'Bootstrapped initial platform super admin',
                createdAt: now,
                updatedAt: now,
              };
              await setDoc(doc(db, 'platformAdmins', user.uid), seedAdmin);
              adminDoc = seedAdmin;
            }
          } catch {
            // Non-admin user simply has no platformAdmin record
          }
        }
        setPlatformAdminRecord(adminDoc);
        const resolvedIsPlatformAdmin = Boolean(
          user.emailVerified &&
            (user.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL ||
              adminDoc?.status === 'active'),
        );
        setCachedPlatformAdmin(resolvedIsPlatformAdmin);

        let userSnap = await getDoc(doc(db, 'users', user.uid));
        let profile: UserProfile | null = userSnap.exists() ? (userSnap.data() as UserProfile) : null;

        // Auto-create standard unassigned profile on first OAuth sign-in when no profile exists yet
        const isOAuthOnly = (user.providerData || []).some(
          (p) => p?.providerId === 'google.com' || p?.providerId === 'apple.com',
        );
        if (!profile && isOAuthOnly) {
          profile = await syncUserDocumentAfterAuth(user);
          userSnap = await getDoc(doc(db, 'users', user.uid));
          if (userSnap.exists()) profile = userSnap.data() as UserProfile;
        } else if (profile && user.emailVerified && profile.emailVerified === false) {
          // Sync verified flag into Firestore once user clicks verification link
          await updateDoc(doc(db, 'users', user.uid), {
            emailVerified: true,
            updatedAt: serverTimestamp(),
          });
          await writePlatformAuditLog({
            action: 'EMAIL_VERIFIED',
            eventType: 'auth',
            targetType: 'user',
            targetId: user.uid,
            summary: `Email verification confirmed for ${profile.email}.`,
            actorUid: user.uid,
            actorRole: profile.role,
            actorEmail: profile.email,
            actorName: profile.displayName,
          });
          profile = { ...profile, emailVerified: true };
        }

        setUserProfile(profile);

        if (!user.emailVerified) {
          setOrganization(null);
          setSettings(null);
          setWarehouses([]);
          setNotifications([]);
          setPendingInvitation(null);
          return;
        }

        // Check pending invitations when user has no profile or is unassigned
        if (!profile || profile.organizationId === 'unassigned') {
          setOrganization(null);
          setSettings(null);
          setWarehouses([]);
          setNotifications([]);
          if (user.email) {
            const inviteSnap = await getDocs(
              query(
                collection(db, 'invitations'),
                where('email', '==', user.email.toLowerCase()),
                limit(10),
              ),
            );
            const pending = inviteSnap.docs
              .map((d) => d.data() as Invitation)
              .find((inv) => inv.status === 'pending');
            setPendingInvitation(pending || null);
          } else {
            setPendingInvitation(null);
          }
          await saveOfflineAuthCache({
            uid: user.uid,
            email: deriveSafeEmail(user),
            emailVerified: user.emailVerified,
            userProfile: profile,
            organization: null,
            settings: null,
            warehouses: [],
            platformSettings: resolvedPlatformSettings,
            isPlatformAdmin: resolvedIsPlatformAdmin,
            updatedAt: Date.now(),
          });
          return;
        }

        setPendingInvitation(null);

        if (profile.status !== 'active') {
          setOrganization(null);
          setSettings(null);
          setWarehouses([]);
          setNotifications([]);
          return;
        }

        const [orgSnap, settingsSnap, whSnap] = await Promise.all([
          getDoc(doc(db, 'organizations', profile.organizationId)),
          getDoc(doc(db, 'organizationSettings', profile.organizationId)),
          getDocs(
            query(
              collection(db, 'warehouses'),
              where('organizationId', '==', profile.organizationId),
              limit(50),
            ),
          ),
        ]);

        if (workspaceLoadSeqRef.current !== reqId) return;
        const resolvedOrg = orgSnap.exists() ? (orgSnap.data() as Organization) : null;
        const resolvedSettings = settingsSnap.exists()
          ? (settingsSnap.data() as OrganizationSettings)
          : null;
        const resolvedWarehouses = whSnap.docs.map((d) => d.data() as Warehouse);

        setOrganization(resolvedOrg);
        setSettings(resolvedSettings);
        setWarehouses(resolvedWarehouses);

        await saveOfflineAuthCache({
          uid: user.uid,
          email: deriveSafeEmail(user),
          emailVerified: user.emailVerified,
          userProfile: profile,
          organization: resolvedOrg,
          settings: resolvedSettings,
          warehouses: resolvedWarehouses,
          platformSettings: resolvedPlatformSettings,
          isPlatformAdmin: resolvedIsPlatformAdmin,
          updatedAt: Date.now(),
        });
      } catch (error) {
        if (workspaceLoadSeqRef.current === reqId) {
          if (isOfflineLikeError(error) && cached) {
            // Preserve hydrated IndexedDB session silently when network drops mid-load
            setAuthError(null);
          } else {
            setAuthError(mapFirebaseAuthError(error));
          }
        }
      } finally {
        if (workspaceLoadSeqRef.current === reqId) {
          setProfileLoading(false);
        }
      }
    },
    [syncUserDocumentAfterAuth, platformSettings],
  );

  // Handle redirect results (e.g., Apple or Google redirect flow) + pending credential links
  useEffect(() => {
    getRedirectResult(auth)
      .then(async (result) => {
        if (result?.user) {
          await syncUserDocumentAfterAuth(result.user, result.providerId || undefined);
          await loadUserWorkspace(result.user);
        }
      })
      .catch((error: unknown) => {
        const code =
          typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code?: unknown }).code || '')
            : '';
        if (code === 'auth/account-exists-with-different-credential') {
          const cred = OAuthProvider.credentialFromError(error as never);
          const customData = (error as { customData?: { email?: string } })?.customData;
          if (cred && customData?.email) {
            setPendingCredentialLink({
              email: customData.email,
              providerId: cred.providerId,
              credential: cred,
              existingMethods: [],
            });
          }
        }
        setAuthError(mapFirebaseAuthError(error));
      });
  }, [syncUserDocumentAfterAuth, loadUserWorkspace]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (user) {
        void loadUserWorkspace(user);
      } else {
        syncedLoginSessionRef.current = null;
        setCachedPlatformAdmin(false);
        setUserProfile(null);
        setOrganization(null);
        setSettings(null);
        setPlatformAdminRecord(null);
        setWarehouses([]);
        setNotifications([]);
        setPendingInvitation(null);
        setProfileLoading(false);
      }
    });
    return unsub;
  }, [loadUserWorkspace]);

  // Live listener for user profile, org, settings, notifications
  useEffect(() => {
    if (!authReady || !firebaseUser) return;

    const persistUpdatedCache = (partial: {
      userProfile?: UserProfile | null;
      organization?: Organization | null;
      settings?: OrganizationSettings | null;
    }) => {
      const cur = latestAuthCacheStateRef.current;
      void saveOfflineAuthCache({
        uid: firebaseUser.uid,
        email: deriveSafeEmail(firebaseUser),
        emailVerified: firebaseUser.emailVerified,
        userProfile: partial.userProfile !== undefined ? partial.userProfile : cur.userProfile,
        organization: partial.organization !== undefined ? partial.organization : cur.organization,
        settings: partial.settings !== undefined ? partial.settings : cur.settings,
        warehouses: cur.warehouses,
        platformSettings: cur.platformSettings,
        isPlatformAdmin: cur.isPlatformAdmin,
        updatedAt: Date.now(),
      });
    };

    const unsubUser = onSnapshot(
      doc(db, 'users', firebaseUser.uid),
      (snap) => {
        if (snap.exists()) {
          const nextProfile = snap.data() as UserProfile;
          setUserProfile(nextProfile);
          if (!snap.metadata.fromCache) {
            persistUpdatedCache({ userProfile: nextProfile });
          }
        }
      },
      (err) => {
        if (!isOfflineLikeError(err)) {
          handleFirestoreError(err, OperationType.GET, `users/${firebaseUser.uid}`);
        }
      },
    );

    const orgId = userProfile?.organizationId;
    const canSubscribeOrg = Boolean(
      firebaseUser.emailVerified &&
        orgId &&
        orgId !== 'unassigned' &&
        userProfile?.role !== 'user' &&
        userProfile?.status === 'active' &&
        organization &&
        organization.status !== 'suspended',
    );

    if (!canSubscribeOrg || !orgId) {
      return () => {
        unsubUser();
      };
    }

    const unsubOrg = onSnapshot(
      doc(db, 'organizations', orgId),
      (snap) => {
        if (snap.exists()) {
          const nextOrg = snap.data() as Organization;
          setOrganization(nextOrg);
          if (!snap.metadata.fromCache) {
            persistUpdatedCache({ organization: nextOrg });
          }
        }
      },
      (err) => {
        if (!isOfflineLikeError(err)) {
          handleFirestoreError(err, OperationType.GET, `organizations/${orgId}`);
        }
      },
    );

    const unsubSettings = onSnapshot(
      doc(db, 'organizationSettings', orgId),
      (snap) => {
        if (snap.exists()) {
          const nextSettings = snap.data() as OrganizationSettings;
          setSettings(nextSettings);
          if (!snap.metadata.fromCache) {
            persistUpdatedCache({ settings: nextSettings });
          }
        }
      },
      (err) => {
        if (!isOfflineLikeError(err)) {
          handleFirestoreError(err, OperationType.GET, `organizationSettings/${orgId}`);
        }
      },
    );

    const unsubNotifs = onSnapshot(
      query(
        collection(db, 'notifications'),
        where('organizationId', '==', orgId),
        limit(120),
      ),
      (snap) => {
        const sorted = snap.docs
          .map((d) => d.data() as AppNotification)
          .sort((a, b) => (toDate(b.createdAt)?.getTime() || 0) - (toDate(a.createdAt)?.getTime() || 0));
        setNotifications(sorted);
      },
      (err) => {
        if (!isOfflineLikeError(err)) {
          handleFirestoreError(err, OperationType.LIST, 'notifications');
        }
      },
    );

    return () => {
      unsubUser();
      unsubOrg();
      unsubSettings();
      unsubNotifs();
    };
  }, [
    authReady,
    firebaseUser,
    userProfile?.organizationId,
    userProfile?.role,
    userProfile?.status,
    organization?.id,
    organization?.status,
  ]);

  const completePendingLinkIfAny = useCallback(async (user: User) => {
    if (!pendingCredentialLink) return;
    if (
      user.email &&
      pendingCredentialLink.email &&
      user.email.toLowerCase() === pendingCredentialLink.email.toLowerCase()
    ) {
      try {
        await linkWithCredential(user, pendingCredentialLink.credential);
        setPendingCredentialLink(null);
      } catch {
        // Keep link non-fatal if already linked
        setPendingCredentialLink(null);
      }
    }
  }, [pendingCredentialLink]);

  const registerWithEmail = useCallback(
    async (data: { fullName: string; email: string; password: string }) => {
      setAuthError(null);
      if (!isDeviceOnline()) {
        const msg = 'An internet connection is required to create a new account.';
        setAuthError(msg);
        throw new Error(msg);
      }
      if (platformSettings.allowRegistration === false) {
        const msg = 'Public self-registration is currently disabled by the platform administrator.';
        setAuthError(msg);
        throw new Error(msg);
      }
      try {
        await setPersistence(auth, browserLocalPersistence);
        const cred = await createUserWithEmailAndPassword(
          auth,
          data.email.trim().toLowerCase(),
          data.password,
        );
        const cleanName = data.fullName.trim().slice(0, 120);
        await updateProfile(cred.user, { displayName: cleanName });
        await sendEmailVerification(cred.user);
        await syncUserDocumentAfterAuth(cred.user, 'password', cleanName);
        await loadUserWorkspace(cred.user);
      } catch (error) {
        const msg = mapFirebaseAuthError(error);
        setAuthError(msg);
        throw new Error(msg);
      }
    },
    [platformSettings.allowRegistration, syncUserDocumentAfterAuth, loadUserWorkspace],
  );

  const signInWithEmail = useCallback(
    async (data: { email: string; password: string; rememberMe: boolean }) => {
      setAuthError(null);
      if (!isDeviceOnline()) {
        const msg = 'An internet connection is required to sign in.';
        setAuthError(msg);
        throw new Error(msg);
      }
      try {
        await setPersistence(
          auth,
          data.rememberMe ? browserLocalPersistence : browserSessionPersistence,
        );
        const cred = await signInWithEmailAndPassword(auth, data.email.trim().toLowerCase(), data.password);
        await completePendingLinkIfAny(cred.user);
        await syncUserDocumentAfterAuth(cred.user, 'password');
        await loadUserWorkspace(cred.user);
      } catch (error) {
        const msg = mapFirebaseAuthError(error);
        setAuthError(msg);
        throw new Error(msg);
      }
    },
    [completePendingLinkIfAny, syncUserDocumentAfterAuth, loadUserWorkspace],
  );

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    if (!isDeviceOnline()) {
      const msg = 'An internet connection is required to sign in with Google.';
      setAuthError(msg);
      throw new Error(msg);
    }
    if (platformSettings.allowGoogleAuth === false) {
      const msg = 'Google sign-in is currently disabled by the platform administrator.';
      setAuthError(msg);
      throw new Error(msg);
    }
    try {
      await setPersistence(auth, browserLocalPersistence);
      const cred = await signInWithPopup(auth, googleProvider);
      await completePendingLinkIfAny(cred.user);
      await syncUserDocumentAfterAuth(cred.user, 'google.com');
      await loadUserWorkspace(cred.user);
    } catch (error: unknown) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code || '')
          : '';
      if (code === 'auth/popup-blocked') {
        await signInWithRedirect(auth, googleProvider);
        return;
      }
      if (code === 'auth/account-exists-with-different-credential') {
        const oauthCred = OAuthProvider.credentialFromError(error as never);
        const email = (error as { customData?: { email?: string } })?.customData?.email || '';
        if (oauthCred && email) {
          setPendingCredentialLink({
            email,
            providerId: 'google.com',
            credential: oauthCred,
            existingMethods: [],
          });
        }
        const msg =
          'An account with this email already exists using another sign-in method. Sign in with your existing method to automatically link Google.';
        setAuthError(msg);
        throw new Error(msg);
      }
      const msg = mapFirebaseAuthError(error);
      setAuthError(msg);
      throw new Error(msg);
    }
  }, [platformSettings.allowGoogleAuth, completePendingLinkIfAny, syncUserDocumentAfterAuth, loadUserWorkspace]);

  const signInWithApple = useCallback(async () => {
    setAuthError(null);
    if (!isDeviceOnline()) {
      const msg = 'An internet connection is required to sign in with Apple.';
      setAuthError(msg);
      throw new Error(msg);
    }
    if (platformSettings.allowAppleAuth === false) {
      const msg = 'Apple sign-in is currently disabled by the platform administrator.';
      setAuthError(msg);
      throw new Error(msg);
    }
    try {
      await setPersistence(auth, browserLocalPersistence);
      const cred = await signInWithPopup(auth, appleProvider);
      await completePendingLinkIfAny(cred.user);
      await syncUserDocumentAfterAuth(cred.user, 'apple.com');
      await loadUserWorkspace(cred.user);
    } catch (error: unknown) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code || '')
          : '';
      if (code === 'auth/popup-blocked') {
        await signInWithRedirect(auth, appleProvider);
        return;
      }
      if (code === 'auth/account-exists-with-different-credential') {
        const oauthCred = OAuthProvider.credentialFromError(error as never);
        const email = (error as { customData?: { email?: string } })?.customData?.email || '';
        if (oauthCred && email) {
          setPendingCredentialLink({
            email,
            providerId: 'apple.com',
            credential: oauthCred,
            existingMethods: [],
          });
        }
        const msg =
          'An account with this email already exists using another sign-in method. Sign in with your existing method to automatically link Apple.';
        setAuthError(msg);
        throw new Error(msg);
      }
      const msg = mapFirebaseAuthError(error);
      setAuthError(msg);
      throw new Error(msg);
    }
  }, [platformSettings.allowAppleAuth, completePendingLinkIfAny, syncUserDocumentAfterAuth, loadUserWorkspace]);

  const sendResetPassword = useCallback(async (email: string) => {
    setAuthError(null);
    if (!isDeviceOnline()) {
      const msg = 'An internet connection is required to send password reset instructions.';
      setAuthError(msg);
      throw new Error(msg);
    }
    try {
      await sendPasswordResetEmail(auth, email.trim().toLowerCase());
    } catch (error: unknown) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code || '')
          : '';
      // Privacy safeguard: never reveal whether a specific email exists
      if (code === 'auth/user-not-found') {
        return;
      }
      const msg = mapFirebaseAuthError(error);
      setAuthError(msg);
      throw new Error(msg);
    }
  }, []);

  const resendVerificationEmail = useCallback(async () => {
    if (!auth.currentUser) throw new Error('Must be signed in.');
    if (!isDeviceOnline()) throw new Error('Connect to the internet to resend verification emails.');
    try {
      await sendEmailVerification(auth.currentUser);
    } catch (error) {
      throw new Error(mapFirebaseAuthError(error));
    }
  }, []);

  const refreshAuthUser = useCallback(async (): Promise<boolean> => {
    if (!auth.currentUser) return false;
    if (!isDeviceOnline()) throw new Error('Connect to the internet to verify your email status.');
    await auth.currentUser.reload();
    await auth.currentUser.getIdToken(true);
    setFirebaseUser(auth.currentUser);
    await loadUserWorkspace(auth.currentUser);
    return auth.currentUser.emailVerified;
  }, [loadUserWorkspace]);

  const updateOwnProfile = useCallback(
    async (data: {
      fullName: string;
      phone?: string;
      avatarStoragePath?: string;
      avatarAssetId?: string;
    }) => {
      if (!auth.currentUser || !userProfile) {
        throw new Error('Must be signed in to update profile.');
      }
      if (!isDeviceOnline()) {
        throw new Error('Connect to the internet to update your account profile.');
      }
      const cleanName = data.fullName.trim().slice(0, 120);
      if (!cleanName) throw new Error('Full name is required.');

      await updateProfile(auth.currentUser, { displayName: cleanName });

      const updates: Record<string, unknown> = {
        displayName: cleanName,
        fullName: cleanName,
        phone: (data.phone ?? userProfile.phone ?? '').trim().slice(0, 40),
        updatedAt: serverTimestamp(),
      };
      if (data.avatarStoragePath !== undefined) {
        updates.avatarStoragePath = data.avatarStoragePath;
      }
      if (data.avatarAssetId !== undefined) {
        updates.avatarAssetId = data.avatarAssetId;
      }

      await updateDoc(doc(db, 'users', auth.currentUser.uid), updates);
      await writePlatformAuditLog({
        action: 'PROFILE_UPDATED',
        eventType: 'profile',
        targetType: 'user',
        targetId: auth.currentUser.uid,
        organizationId:
          userProfile.organizationId !== 'unassigned' ? userProfile.organizationId : undefined,
        summary: `Updated profile details for ${userProfile.email}.`,
        actorUid: auth.currentUser.uid,
        actorRole: userProfile.role,
        actorEmail: userProfile.email,
        actorName: cleanName,
      });
    },
    [userProfile],
  );

  const linkAuthProvider = useCallback(
    async (providerId: 'google.com' | 'apple.com') => {
      if (!auth.currentUser) throw new Error('Must be signed in.');
      if (!isDeviceOnline()) throw new Error('Connect to the internet to link a sign-in provider.');
      try {
        const provider = providerId === 'google.com' ? googleProvider : appleProvider;
        const res = await linkWithPopup(auth.currentUser, provider);
        await syncUserDocumentAfterAuth(res.user, providerId);
        await loadUserWorkspace(res.user);
      } catch (error) {
        throw new Error(mapFirebaseAuthError(error));
      }
    },
    [syncUserDocumentAfterAuth, loadUserWorkspace],
  );

  const changeOrSetPassword = useCallback(
    async (data: { currentPassword?: string; newPassword: string }) => {
      const user = auth.currentUser;
      if (!user || !user.email) throw new Error('Signed-in account with email is required.');
      if (!isDeviceOnline()) throw new Error('Connect to the internet to update your password.');
      const hasPasswordProvider = (user.providerData || []).some(
        (p) => p?.providerId === 'password',
      );
      try {
        if (hasPasswordProvider) {
          if (!data.currentPassword) {
            throw new Error('Current password is required to change your password.');
          }
          const cred = EmailAuthProvider.credential(user.email, data.currentPassword);
          await reauthenticateWithCredential(user, cred);
          await updatePassword(user, data.newPassword);
        } else {
          const cred = EmailAuthProvider.credential(user.email, data.newPassword);
          await linkWithCredential(user, cred);
          await syncUserDocumentAfterAuth(user, 'password');
        }
      } catch (error) {
        throw new Error(mapFirebaseAuthError(error));
      }
    },
    [syncUserDocumentAfterAuth],
  );

  const requestAccountDeletion = useCallback(
    async (reason: string) => {
      if (!auth.currentUser || !userProfile) throw new Error('Must be signed in.');
      if (!isDeviceOnline()) throw new Error('Connect to the internet to submit a deletion request.');
      await updateDoc(doc(db, 'users', auth.currentUser.uid), {
        accountStatus: 'pending_deletion',
        deletionRequestedAt: serverTimestamp(),
        deletionReason: reason.trim().slice(0, 500) || 'Requested by user',
        updatedAt: serverTimestamp(),
      });
      await writePlatformAuditLog({
        action: 'ACCOUNT_DELETION_REQUESTED',
        eventType: 'account',
        targetType: 'user',
        targetId: auth.currentUser.uid,
        organizationId:
          userProfile.organizationId !== 'unassigned' ? userProfile.organizationId : undefined,
        summary: `Account deletion requested by ${userProfile.email}.`,
        actorUid: auth.currentUser.uid,
        actorRole: userProfile.role,
        actorEmail: userProfile.email,
        actorName: userProfile.displayName,
        reason: reason.trim().slice(0, 500),
      });
    },
    [userProfile],
  );

  const deleteOwnAccount = useCallback(async () => {
    const user = auth.currentUser;
    if (!user || !userProfile) throw new Error('Must be signed in.');
    if (!isDeviceOnline()) throw new Error('Connect to the internet to delete your account.');
    if (userProfile.role === 'owner') {
      throw new Error(
        'Organization owners must transfer ownership or request deletion through an administrator.',
      );
    }
    try {
      await clearOfflineAuthCache(user.uid);
      await deleteDoc(doc(db, 'users', user.uid));
      await deleteUser(user);
    } catch (error) {
      throw new Error(mapFirebaseAuthError(error));
    }
  }, [userProfile]);

  const logout = useCallback(async () => {
    syncedLoginSessionRef.current = null;
    await clearOfflineAuthCache(auth.currentUser?.uid);
    await signOut(auth);
  }, []);

  const initializeWorkspace = useCallback(
    async (data: {
      businessName: string;
      phone?: string;
      city?: string;
      country?: string;
      address?: string;
    }) => {
      if (!firebaseUser || !firebaseUser.email) {
        throw new Error('Must be signed in to initialize workspace.');
      }
      if (!isDeviceOnline()) {
        throw new Error('Connect to the internet to initialize your business workspace.');
      }
      if (!firebaseUser.emailVerified) {
        throw new Error('Please verify your email address before creating a business workspace.');
      }
      if (!platformSettings.allowSelfServeOrgCreation && !isPlatformAdmin && !isBootstrappedAdmin) {
        throw new Error('Self-service workspace creation is currently restricted by the administrator.');
      }
      setProfileLoading(true);
      try {
        const res = await bootstrapOrganization({
          uid: firebaseUser.uid,
          email: firebaseUser.email,
          displayName: userProfile?.displayName || firebaseUser.displayName || 'Owner',
          businessName: data.businessName,
          phone: data.phone,
          city: data.city,
          country: data.country,
          address: data.address,
          hasExistingUserDoc: Boolean(userProfile),
        });
        setOrganization(res.organization);
        setSettings(res.settings);
        setUserProfile(res.userProfile);
        await writePlatformAuditLog({
          action: 'ORG_SELF_CREATED',
          eventType: 'organization',
          targetType: 'organization',
          targetId: res.organization.id,
          organizationId: res.organization.id,
          summary: `Created business workspace "${res.organization.name}".`,
          actorUid: firebaseUser.uid,
          actorRole: 'owner',
          actorEmail: firebaseUser.email,
          actorName: res.userProfile.displayName,
        });
        await loadUserWorkspace(firebaseUser);
      } finally {
        setProfileLoading(false);
      }
    },
    [
      firebaseUser,
      userProfile,
      platformSettings.allowSelfServeOrgCreation,
      isPlatformAdmin,
      isBootstrappedAdmin,
      loadUserWorkspace,
    ],
  );

  const acceptPendingInvitation = useCallback(async () => {
    if (!firebaseUser || !firebaseUser.email || !pendingInvitation) {
      throw new Error('No pending invitation available.');
    }
    if (!isDeviceOnline()) {
      throw new Error('Connect to the internet to accept a workspace invitation.');
    }
    if (!firebaseUser.emailVerified) {
      throw new Error('Please verify your email address before accepting a workspace invitation.');
    }
    setProfileLoading(true);
    try {
      const now = serverTimestamp();
      const batch = writeBatch(db);
      const cleanName =
        pendingInvitation.displayName ||
        userProfile?.displayName ||
        firebaseUser.displayName ||
        firebaseUser.email.split('@')[0];

      if (userProfile) {
        batch.update(doc(db, 'users', firebaseUser.uid), {
          organizationId: pendingInvitation.organizationId,
          organizationIds: [pendingInvitation.organizationId],
          role: pendingInvitation.role,
          inviteId: pendingInvitation.id,
          displayName: cleanName,
          fullName: cleanName,
          emailVerified: true,
          updatedAt: now,
        });
      } else {
        const profile: UserProfile = {
          uid: firebaseUser.uid,
          organizationId: pendingInvitation.organizationId,
          organizationIds: [pendingInvitation.organizationId],
          email: firebaseUser.email.toLowerCase(),
          displayName: cleanName,
          fullName: cleanName,
          role: pendingInvitation.role,
          status: 'active',
          accountStatus: 'active',
          authProviders: extractProviders(firebaseUser),
          emailVerified: true,
          inviteId: pendingInvitation.id,
          lastLoginAt: now,
          createdAt: now,
          updatedAt: now,
        };
        batch.set(doc(db, 'users', firebaseUser.uid), profile);
      }

      batch.update(doc(db, 'invitations', pendingInvitation.id), {
        status: 'accepted',
        updatedAt: now,
      });
      await batch.commit();
      await loadUserWorkspace(firebaseUser);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${firebaseUser.uid}`);
    } finally {
      setProfileLoading(false);
    }
  }, [firebaseUser, pendingInvitation, userProfile, loadUserWorkspace]);

  const refreshWorkspaceData = useCallback(async () => {
    if (firebaseUser) {
      await loadUserWorkspace(firebaseUser);
    }
  }, [firebaseUser, loadUserWorkspace]);

  const can = useCallback(
    (permission: PermissionKey) => {
      if (
        !userProfile ||
        userProfile.status !== 'active' ||
        userProfile.organizationId === 'unassigned' ||
        organization?.status === 'suspended'
      ) {
        return false;
      }
      return ROLE_PERMISSIONS[userProfile.role]?.has(permission) ?? false;
    },
    [userProfile, organization?.status],
  );

  const needsEmailVerification = Boolean(
    authReady &&
      firebaseUser &&
      !firebaseUser.emailVerified &&
      platformSettings.requireEmailVerification !== false,
  );

  const needsOnboarding = Boolean(
    authReady &&
      firebaseUser &&
      !needsEmailVerification &&
      (!userProfile || userProfile.organizationId === 'unassigned' || userProfile.role === 'user'),
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      authReady,
      firebaseUser,
      userProfile,
      organization,
      settings,
      platformSettings,
      platformAdminRecord,
      warehouses,
      notifications,
      pendingInvitation,
      pendingCredentialLink,
      isBootstrappedAdmin,
      isPlatformAdmin,
      needsEmailVerification,
      needsOnboarding,
      profileLoading,
      authError,
      clearAuthError: () => setAuthError(null),
      clearPendingCredentialLink: () => setPendingCredentialLink(null),
      registerWithEmail,
      signInWithEmail,
      signInWithGoogle,
      signInWithApple,
      sendResetPassword,
      resendVerificationEmail,
      refreshAuthUser,
      updateOwnProfile,
      linkAuthProvider,
      changeOrSetPassword,
      requestAccountDeletion,
      deleteOwnAccount,
      logout,
      initializeWorkspace,
      acceptPendingInvitation,
      refreshWorkspaceData,
      can,
    }),
    [
      authReady,
      firebaseUser,
      userProfile,
      organization,
      settings,
      platformSettings,
      platformAdminRecord,
      warehouses,
      notifications,
      pendingInvitation,
      pendingCredentialLink,
      isBootstrappedAdmin,
      isPlatformAdmin,
      needsEmailVerification,
      needsOnboarding,
      profileLoading,
      authError,
      registerWithEmail,
      signInWithEmail,
      signInWithGoogle,
      signInWithApple,
      sendResetPassword,
      resendVerificationEmail,
      refreshAuthUser,
      updateOwnProfile,
      linkAuthProvider,
      changeOrSetPassword,
      requestAccountDeletion,
      deleteOwnAccount,
      logout,
      initializeWorkspace,
      acceptPendingInvitation,
      refreshWorkspaceData,
      can,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
