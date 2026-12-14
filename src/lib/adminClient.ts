import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { toDate } from './formatters';
import { makeEntityId } from './inventoryService';
import type { PlatformAuditLog, PlatformSettings, UserRole } from '../types/mentory';

const BOOTSTRAPPED_ADMIN_EMAIL = 'nathy202444@gmail.com';
const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_ROLES = new Set<UserRole>([
  'owner',
  'manager',
  'inventory_staff',
  'sales_staff',
  'user',
]);

const DEFAULT_PUBLIC_CONFIG: Omit<PlatformSettings, 'updatedBy' | 'updatedAt'> = {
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
};

export interface AdminUserRecord {
  uid: string;
  organizationId: string;
  organizationName?: string;
  organizationIds: string[];
  email: string;
  displayName: string;
  fullName: string;
  phone: string;
  role: UserRole;
  status: 'active' | 'suspended';
  accountStatus: 'active' | 'suspended' | 'pending_deletion';
  authProviders: string[];
  emailVerified: boolean;
  oauthPhotoURL?: string;
  avatarStoragePath?: string;
  suspensionReason?: string;
  suspendedBy?: string;
  suspendedAt?: unknown;
  deletionRequestedAt?: unknown;
  deletionReason?: string;
  lastLoginAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
  isPlatformAdmin: boolean;
}

export interface AdminOverviewResponse {
  kpis: {
    totalUsers: number;
    activeUsers: number;
    suspendedUsers: number;
    pendingDeletionUsers: number;
    verifiedUsers: number;
    unverifiedUsers: number;
    newUsersToday: number;
    newUsersWeek: number;
    newUsersMonth: number;
    emailSignups: number;
    googleUsers: number;
    appleUsers: number;
    multiProviderUsers: number;
    totalOrganizations: number;
    activeOrganizations: number;
    suspendedOrganizations: number;
    totalProducts: number;
    totalSuppliers: number;
    totalCustomers: number;
    totalInventoryMovements: number;
    totalPurchaseOrders: number;
    totalInvoices: number;
    salesTotalValue: number;
    purchaseTotalValue: number;
  };
  providerBreakdown: Array<{ name: string; count: number }>;
  timeSeries: Array<{ date: string; registrations: number; activity: number }>;
  recentUsers: AdminUserRecord[];
  recentAuditLogs: PlatformAuditLog[];
}

export interface AdminUsersListResponse {
  items: AdminUserRecord[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface AdminUserDetailResponse {
  user: AdminUserRecord;
  organization: Record<string, unknown> | null;
  organizations: Array<{ id: string; name: string; status: string }>;
  auditLogs: PlatformAuditLog[];
}

export interface AdminOrganizationRecord {
  id: string;
  name: string;
  legalName?: string;
  email?: string;
  phone?: string;
  city?: string;
  country?: string;
  ownerUid: string;
  ownerEmail: string;
  ownerName: string;
  status: 'active' | 'suspended';
  suspendedReason?: string;
  currency: string;
  memberCount: number;
  members: Array<{
    uid: string;
    displayName: string;
    email: string;
    role: string;
    status: string;
  }>;
  productCount: number;
  invoiceCount: number;
  purchaseOrderCount: number;
  salesVolume: number;
  createdAt?: unknown;
}

export interface AdminActivityResponse {
  organizations: Array<{ id: string; name: string }>;
  orgNames: Record<string, string>;
  products: Array<Record<string, unknown>>;
  movements: Array<Record<string, unknown>>;
  purchaseOrders: Array<Record<string, unknown>>;
  purchaseReceipts: Array<Record<string, unknown>>;
  invoices: Array<Record<string, unknown>>;
}

export interface AdminAuditLogsResponse {
  items: Array<
    PlatformAuditLog & {
      logScope: 'platform' | 'organization';
      organizationName?: string;
    }
  >;
  total: number;
  organizations: Array<{ id: string; name: string }>;
}

export interface AdminSettingsResponse {
  settings: PlatformSettings;
  integrations: {
    firebaseProjectId: string;
    firestoreDatabaseId: string;
    supabase: {
      configured: boolean;
      bucketReady: boolean;
      bucketName: string;
    };
  };
}

interface CurrentAdminActor {
  uid: string;
  email: string;
  displayName: string;
}

function requireCurrentAdmin(): CurrentAdminActor {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication required.');
  }
  if (!user.emailVerified) {
    throw new Error('Verified email required for Platform Administrator access.');
  }
  const email = (user.email || '').toLowerCase();
  const displayName = user.displayName || email.split('@')[0] || 'Platform Admin';
  return { uid: user.uid, email, displayName };
}

function toTimestampMs(val: unknown): number {
  return toDate(val)?.getTime() || 0;
}

async function listCollectionDocs(
  collectionName: string,
  maxItems = 500,
): Promise<Array<Record<string, unknown>>> {
  try {
    const snap = await getDocs(query(collection(db, collectionName), limit(maxItems)));
    return snap.docs.map((d) => ({
      ...(d.data() as Record<string, unknown>),
      _docId: d.id,
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, collectionName);
  }
}

async function getSingleDoc(
  collectionName: string,
  docId: string,
): Promise<Record<string, unknown> | null> {
  try {
    const snap = await getDoc(doc(db, collectionName, docId));
    if (!snap.exists()) return null;
    return {
      ...(snap.data() as Record<string, unknown>),
      _docId: snap.id,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `${collectionName}/${docId}`);
  }
}

function sanitizeUserForAdmin(
  user: Record<string, unknown>,
  adminMap: Map<string, Record<string, unknown>>,
): AdminUserRecord {
  const uid = String(user.uid || user._docId || '');
  const email = String(user.email || '').toLowerCase();
  const adminRec = adminMap.get(uid);
  const isAdmin =
    email === BOOTSTRAPPED_ADMIN_EMAIL || Boolean(adminRec && adminRec.status === 'active');

  const roleRaw = String(user.role || 'user') as UserRole;
  const role: UserRole = VALID_ROLES.has(roleRaw) ? roleRaw : 'user';
  const status: 'active' | 'suspended' = user.status === 'suspended' ? 'suspended' : 'active';
  const rawAccountStatus = String(user.accountStatus || status);
  const accountStatus: 'active' | 'suspended' | 'pending_deletion' =
    rawAccountStatus === 'suspended' || rawAccountStatus === 'pending_deletion'
      ? rawAccountStatus
      : 'active';

  return {
    uid,
    organizationId: String(user.organizationId || 'unassigned'),
    organizationIds: Array.isArray(user.organizationIds)
      ? user.organizationIds.map(String)
      : [],
    email,
    displayName: String(user.displayName || user.fullName || email || 'User'),
    fullName: String(user.fullName || user.displayName || ''),
    phone: String(user.phone || ''),
    role,
    status,
    accountStatus,
    authProviders: Array.isArray(user.authProviders)
      ? user.authProviders.map(String)
      : ['password'],
    emailVerified: Boolean(user.emailVerified),
    oauthPhotoURL: typeof user.oauthPhotoURL === 'string' ? user.oauthPhotoURL : undefined,
    avatarStoragePath:
      typeof user.avatarStoragePath === 'string' ? user.avatarStoragePath : undefined,
    suspensionReason:
      typeof user.suspensionReason === 'string' ? user.suspensionReason : undefined,
    suspendedBy: typeof user.suspendedBy === 'string' ? user.suspendedBy : undefined,
    suspendedAt: user.suspendedAt || null,
    deletionRequestedAt: user.deletionRequestedAt || null,
    deletionReason: typeof user.deletionReason === 'string' ? user.deletionReason : undefined,
    lastLoginAt: user.lastLoginAt || null,
    createdAt: user.createdAt || null,
    updatedAt: user.updatedAt || null,
    isPlatformAdmin: isAdmin,
  };
}

async function writeAdminAuditLog(
  admin: CurrentAdminActor,
  entry: {
    action: string;
    eventType: string;
    targetType: string;
    targetId: string;
    organizationId?: string;
    summary: string;
    previousState?: string;
    newState?: string;
    reason?: string;
  },
): Promise<void> {
  const logId = makeEntityId('pal');
  const payload: Record<string, unknown> = {
    id: logId,
    action: entry.action,
    eventType: entry.eventType,
    targetType: entry.targetType,
    targetId: entry.targetId,
    summary: entry.summary.slice(0, 400),
    actorUid: admin.uid,
    actorRole: 'platform_admin',
    actorEmail: admin.email,
    actorName: admin.displayName.slice(0, 120),
    createdAt: serverTimestamp(),
  };
  if (entry.organizationId) payload.organizationId = entry.organizationId;
  if (entry.previousState !== undefined) payload.previousState = entry.previousState.slice(0, 300);
  if (entry.newState !== undefined) payload.newState = entry.newState.slice(0, 300);
  if (entry.reason !== undefined && entry.reason.trim()) {
    payload.reason = entry.reason.trim().slice(0, 400);
  }

  try {
    await setDoc(doc(db, 'platformAuditLogs', logId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `platformAuditLogs/${logId}`);
  }
}

function sanitizePlatformSettingsPayload(
  raw: Record<string, unknown>,
  updatedBy: string,
): PlatformSettings {
  const allowedRolesRaw = Array.isArray(raw.allowedRoles)
    ? raw.allowedRoles.filter(
        (r): r is UserRole => typeof r === 'string' && VALID_ROLES.has(r as UserRole),
      )
    : DEFAULT_PUBLIC_CONFIG.allowedRoles;

  return {
    id: 'global',
    platformName:
      typeof raw.platformName === 'string' && raw.platformName.trim()
        ? raw.platformName.trim().slice(0, 80)
        : DEFAULT_PUBLIC_CONFIG.platformName,
    allowRegistration:
      typeof raw.allowRegistration === 'boolean'
        ? raw.allowRegistration
        : DEFAULT_PUBLIC_CONFIG.allowRegistration,
    requireEmailVerification:
      typeof raw.requireEmailVerification === 'boolean'
        ? raw.requireEmailVerification
        : DEFAULT_PUBLIC_CONFIG.requireEmailVerification,
    allowGoogleAuth:
      typeof raw.allowGoogleAuth === 'boolean'
        ? raw.allowGoogleAuth
        : DEFAULT_PUBLIC_CONFIG.allowGoogleAuth,
    allowAppleAuth:
      typeof raw.allowAppleAuth === 'boolean'
        ? raw.allowAppleAuth
        : DEFAULT_PUBLIC_CONFIG.allowAppleAuth,
    allowSelfServeOrgCreation:
      typeof raw.allowSelfServeOrgCreation === 'boolean'
        ? raw.allowSelfServeOrgCreation
        : DEFAULT_PUBLIC_CONFIG.allowSelfServeOrgCreation,
    maintenanceMode:
      typeof raw.maintenanceMode === 'boolean'
        ? raw.maintenanceMode
        : DEFAULT_PUBLIC_CONFIG.maintenanceMode,
    maintenanceMessage:
      typeof raw.maintenanceMessage === 'string'
        ? raw.maintenanceMessage.slice(0, 300)
        : DEFAULT_PUBLIC_CONFIG.maintenanceMessage,
    defaultCurrency:
      typeof raw.defaultCurrency === 'string' && raw.defaultCurrency.trim()
        ? raw.defaultCurrency.trim().slice(0, 12)
        : DEFAULT_PUBLIC_CONFIG.defaultCurrency,
    defaultTimezone:
      typeof raw.defaultTimezone === 'string' && raw.defaultTimezone.trim()
        ? raw.defaultTimezone.trim().slice(0, 64)
        : DEFAULT_PUBLIC_CONFIG.defaultTimezone,
    sessionTimeoutMinutes:
      typeof raw.sessionTimeoutMinutes === 'number' &&
      raw.sessionTimeoutMinutes >= 15 &&
      raw.sessionTimeoutMinutes <= 10080
        ? Math.round(raw.sessionTimeoutMinutes)
        : DEFAULT_PUBLIC_CONFIG.sessionTimeoutMinutes,
    requireStrongPasswords:
      typeof raw.requireStrongPasswords === 'boolean'
        ? raw.requireStrongPasswords
        : DEFAULT_PUBLIC_CONFIG.requireStrongPasswords,
    allowedRoles: allowedRolesRaw?.length
      ? allowedRolesRaw
      : DEFAULT_PUBLIC_CONFIG.allowedRoles,
    updatedBy,
  };
}

export async function fetchAdminOverview(): Promise<AdminOverviewResponse> {
  requireCurrentAdmin();

  const [
    users,
    platformAdmins,
    organizations,
    products,
    suppliers,
    customers,
    movements,
    purchaseOrders,
    invoices,
    platformAuditLogs,
  ] = await Promise.all([
    listCollectionDocs('users', 1000),
    listCollectionDocs('platformAdmins', 200),
    listCollectionDocs('organizations', 500),
    listCollectionDocs('products', 1000),
    listCollectionDocs('suppliers', 1000),
    listCollectionDocs('customers', 1000),
    listCollectionDocs('inventoryMovements', 1000),
    listCollectionDocs('purchaseOrders', 1000),
    listCollectionDocs('invoices', 1000),
    listCollectionDocs('platformAuditLogs', 200),
  ]);

  const adminMap = new Map<string, Record<string, unknown>>();
  for (const rec of platformAdmins) {
    adminMap.set(String(rec.uid || rec._docId || ''), rec);
  }

  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  const startToday = new Date();
  startToday.setHours(0, 0, 0, 0);
  const todayMs = startToday.getTime();
  const weekMs = now - 7 * dayMs;
  const monthMs = now - 30 * dayMs;

  let activeUsers = 0;
  let suspendedUsers = 0;
  let pendingDeletionUsers = 0;
  let verifiedUsers = 0;
  let unverifiedUsers = 0;
  let newUsersToday = 0;
  let newUsersWeek = 0;
  let newUsersMonth = 0;
  let emailSignups = 0;
  let googleUsers = 0;
  let appleUsers = 0;
  let multiProviderUsers = 0;

  const dailyBuckets = new Map<string, { date: string; registrations: number; activity: number }>();
  for (let i = 13; i >= 0; i--) {
    const d = new Date(now - i * dayMs);
    const key = d.toISOString().slice(0, 10);
    dailyBuckets.set(key, { date: key, registrations: 0, activity: 0 });
  }

  for (const u of users) {
    const status = String(u.status || 'active');
    const accountStatus = String(u.accountStatus || status);
    if (status === 'suspended') suspendedUsers += 1;
    else activeUsers += 1;
    if (accountStatus === 'pending_deletion') pendingDeletionUsers += 1;
    if (u.emailVerified) verifiedUsers += 1;
    else unverifiedUsers += 1;

    const createdMs = toTimestampMs(u.createdAt);
    if (createdMs >= todayMs) newUsersToday += 1;
    if (createdMs >= weekMs) newUsersWeek += 1;
    if (createdMs >= monthMs) newUsersMonth += 1;
    if (createdMs > 0) {
      const dayKey = new Date(createdMs).toISOString().slice(0, 10);
      const bucket = dailyBuckets.get(dayKey);
      if (bucket) bucket.registrations += 1;
    }

    const providers = Array.isArray(u.authProviders) ? u.authProviders.map(String) : [];
    if (providers.includes('password')) emailSignups += 1;
    if (providers.includes('google.com')) googleUsers += 1;
    if (providers.includes('apple.com')) appleUsers += 1;
    if (providers.length > 1) multiProviderUsers += 1;
  }

  for (const m of movements) {
    const ms = toTimestampMs(m.createdAt);
    if (ms > 0) {
      const dayKey = new Date(ms).toISOString().slice(0, 10);
      const bucket = dailyBuckets.get(dayKey);
      if (bucket) bucket.activity += 1;
    }
  }
  for (const inv of invoices) {
    const ms = toTimestampMs(inv.createdAt);
    if (ms > 0) {
      const dayKey = new Date(ms).toISOString().slice(0, 10);
      const bucket = dailyBuckets.get(dayKey);
      if (bucket) bucket.activity += 1;
    }
  }

  const recentUsers = [...users]
    .sort((a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt))
    .slice(0, 8)
    .map((u) => sanitizeUserForAdmin(u, adminMap));

  const recentAuditLogs = [...platformAuditLogs]
    .sort((a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt))
    .slice(0, 15) as unknown as PlatformAuditLog[];

  const salesTotalValue = invoices.reduce((sum, inv) => sum + (Number(inv.totalAmount) || 0), 0);
  const purchaseTotalValue = purchaseOrders.reduce(
    (sum, po) => sum + (Number(po.totalAmount) || 0),
    0,
  );

  return {
    kpis: {
      totalUsers: users.length,
      activeUsers,
      suspendedUsers,
      pendingDeletionUsers,
      verifiedUsers,
      unverifiedUsers,
      newUsersToday,
      newUsersWeek,
      newUsersMonth,
      emailSignups,
      googleUsers,
      appleUsers,
      multiProviderUsers,
      totalOrganizations: organizations.length,
      activeOrganizations: organizations.filter((o) => o.status !== 'suspended').length,
      suspendedOrganizations: organizations.filter((o) => o.status === 'suspended').length,
      totalProducts: products.length,
      totalSuppliers: suppliers.length,
      totalCustomers: customers.length,
      totalInventoryMovements: movements.length,
      totalPurchaseOrders: purchaseOrders.length,
      totalInvoices: invoices.length,
      salesTotalValue,
      purchaseTotalValue,
    },
    providerBreakdown: [
      { name: 'Email & Password', count: emailSignups },
      { name: 'Google', count: googleUsers },
      { name: 'Apple', count: appleUsers },
      { name: 'Multi-Provider', count: multiProviderUsers },
    ],
    timeSeries: Array.from(dailyBuckets.values()),
    recentUsers,
    recentAuditLogs,
  };
}

export async function fetchAdminUsers(params: {
  search?: string;
  role?: string;
  status?: string;
  provider?: string;
  verified?: string;
  organizationId?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}): Promise<AdminUsersListResponse> {
  requireCurrentAdmin();

  const search = String(params.search || '').trim().toLowerCase();
  const roleFilter = String(params.role || 'all');
  const statusFilter = String(params.status || 'all');
  const providerFilter = String(params.provider || 'all');
  const verifiedFilter = String(params.verified || 'all');
  const orgFilter = String(params.organizationId || 'all');
  const sortBy = String(params.sortBy || 'createdAt');
  const sortDir = params.sortDir === 'asc' ? 1 : -1;
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = Math.min(100, Math.max(5, Number(params.pageSize) || 25));

  const [users, platformAdmins, organizations] = await Promise.all([
    listCollectionDocs('users', 1000),
    listCollectionDocs('platformAdmins', 200),
    listCollectionDocs('organizations', 500),
  ]);

  const adminMap = new Map<string, Record<string, unknown>>();
  for (const rec of platformAdmins) {
    adminMap.set(String(rec.uid || rec._docId || ''), rec);
  }

  const orgNameMap = new Map<string, string>();
  for (const o of organizations) {
    orgNameMap.set(String(o.id || o._docId || ''), String(o.name || o.id || ''));
  }

  let rows: AdminUserRecord[] = users.map((u) => {
    const sanitized = sanitizeUserForAdmin(u, adminMap);
    const oid = sanitized.organizationId || 'unassigned';
    return {
      ...sanitized,
      organizationName: oid === 'unassigned' ? 'Unassigned' : orgNameMap.get(oid) || oid,
    };
  });

  if (search) {
    rows = rows.filter(
      (u) =>
        u.email.toLowerCase().includes(search) ||
        u.displayName.toLowerCase().includes(search) ||
        u.fullName.toLowerCase().includes(search) ||
        u.uid.toLowerCase().includes(search) ||
        String(u.organizationName || '').toLowerCase().includes(search),
    );
  }
  if (roleFilter !== 'all') rows = rows.filter((u) => u.role === roleFilter);
  if (statusFilter !== 'all') {
    rows = rows.filter((u) => u.status === statusFilter || u.accountStatus === statusFilter);
  }
  if (providerFilter !== 'all') {
    rows = rows.filter((u) => u.authProviders.includes(providerFilter));
  }
  if (verifiedFilter === 'verified') rows = rows.filter((u) => u.emailVerified);
  if (verifiedFilter === 'unverified') rows = rows.filter((u) => !u.emailVerified);
  if (orgFilter !== 'all') rows = rows.filter((u) => u.organizationId === orgFilter);

  rows.sort((a, b) => {
    if (sortBy === 'displayName' || sortBy === 'email' || sortBy === 'role' || sortBy === 'status') {
      return String(a[sortBy]).localeCompare(String(b[sortBy])) * sortDir;
    }
    if (sortBy === 'lastLoginAt') {
      return (toTimestampMs(a.lastLoginAt) - toTimestampMs(b.lastLoginAt)) * sortDir;
    }
    return (toTimestampMs(a.createdAt) - toTimestampMs(b.createdAt)) * sortDir;
  });

  const total = rows.length;
  const start = (page - 1) * pageSize;
  const items = rows.slice(start, start + pageSize);

  return {
    items,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function fetchAdminUserDetail(uid: string): Promise<AdminUserDetailResponse> {
  requireCurrentAdmin();
  if (!VALID_ID_REGEX.test(uid)) {
    throw new Error('Invalid user UID.');
  }

  const [userDoc, adminDoc, platformLogs, organizations] = await Promise.all([
    getSingleDoc('users', uid),
    getSingleDoc('platformAdmins', uid).catch(() => null),
    listCollectionDocs('platformAuditLogs', 400),
    listCollectionDocs('organizations', 500),
  ]);

  if (!userDoc) {
    throw new Error('User profile not found.');
  }

  const adminMap = new Map<string, Record<string, unknown>>();
  if (adminDoc) adminMap.set(uid, adminDoc);

  const sanitized = sanitizeUserForAdmin(userDoc, adminMap);
  const orgId = sanitized.organizationId || 'unassigned';
  const orgDoc =
    orgId !== 'unassigned'
      ? organizations.find((o) => String(o.id || o._docId) === orgId) || null
      : null;

  const userAuditLogs = (platformLogs as unknown as PlatformAuditLog[])
    .filter((l) => l.targetId === uid || l.actorUid === uid)
    .sort((a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt))
    .slice(0, 50);

  return {
    user: sanitized,
    organization: orgDoc,
    organizations: organizations.map((o) => ({
      id: String(o.id || o._docId || ''),
      name: String(o.name || o.id || ''),
      status: String(o.status || 'active'),
    })),
    auditLogs: userAuditLogs,
  };
}

export async function updateAdminUserStatus(
  uid: string,
  status: 'active' | 'suspended',
  reason: string,
): Promise<void> {
  const admin = requireCurrentAdmin();
  if (!VALID_ID_REGEX.test(uid)) {
    throw new Error('Invalid user UID.');
  }
  if (uid === admin.uid && status === 'suspended') {
    throw new Error('You cannot suspend your own administrator account.');
  }
  const cleanReason = reason.trim();
  if (cleanReason.length < 3) {
    throw new Error('A clear administrative reason (at least 3 characters) is required.');
  }

  const existing = await getSingleDoc('users', uid);
  if (!existing) {
    throw new Error('User profile not found.');
  }

  const prevStatus = String(existing.status || 'active');
  const updates: Record<string, unknown> = {
    status,
    accountStatus: status,
    suspensionReason: status === 'suspended' ? cleanReason.slice(0, 400) : '',
    suspendedBy: status === 'suspended' ? admin.uid : '',
    updatedAt: serverTimestamp(),
  };
  if (status === 'suspended') {
    updates.suspendedAt = serverTimestamp();
  }

  try {
    await updateDoc(doc(db, 'users', uid), updates);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }

  await writeAdminAuditLog(admin, {
    action: status === 'suspended' ? 'USER_SUSPENDED' : 'USER_REACTIVATED',
    eventType: 'admin_user',
    targetType: 'user',
    targetId: uid,
    organizationId:
      existing.organizationId && existing.organizationId !== 'unassigned'
        ? String(existing.organizationId)
        : undefined,
    summary: `${status === 'suspended' ? 'Suspended' : 'Reactivated'} user ${String(existing.email || uid)}.`,
    previousState: `status=${prevStatus}`,
    newState: `status=${status}`,
    reason: cleanReason,
  });
}

export async function updateAdminUserRoleOrg(
  uid: string,
  role: UserRole,
  organizationId: string,
  reason?: string,
): Promise<void> {
  const admin = requireCurrentAdmin();
  if (!VALID_ID_REGEX.test(uid)) {
    throw new Error('Invalid user UID.');
  }
  if (!VALID_ROLES.has(role)) {
    throw new Error('Invalid user role.');
  }
  if (!VALID_ID_REGEX.test(organizationId)) {
    throw new Error('Invalid organizationId.');
  }

  const existing = await getSingleDoc('users', uid);
  if (!existing) {
    throw new Error('User profile not found.');
  }

  if (organizationId !== 'unassigned') {
    const orgDoc = await getSingleDoc('organizations', organizationId);
    if (!orgDoc) {
      throw new Error('Target organization not found.');
    }
  }

  try {
    await updateDoc(doc(db, 'users', uid), {
      role,
      organizationId,
      organizationIds: organizationId === 'unassigned' ? [] : [organizationId],
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }

  await writeAdminAuditLog(admin, {
    action: 'USER_ROLE_ORG_UPDATED',
    eventType: 'admin_user',
    targetType: 'user',
    targetId: uid,
    organizationId: organizationId !== 'unassigned' ? organizationId : undefined,
    summary: `Updated ${String(existing.email || uid)} to role=${role}, org=${organizationId}.`,
    previousState: `role=${String(existing.role)}, org=${String(existing.organizationId)}`,
    newState: `role=${role}, org=${organizationId}`,
    reason: reason?.trim() || 'Updated by Platform Administrator',
  });
}

export async function togglePlatformAdminRole(params: {
  uid: string;
  email: string;
  displayName?: string;
  action: 'grant' | 'revoke';
  notes?: string;
}): Promise<void> {
  const admin = requireCurrentAdmin();
  const targetUid = params.uid.trim();
  const targetEmail = params.email.trim().toLowerCase();
  const notes = (params.notes || '').trim();

  if (!VALID_ID_REGEX.test(targetUid) || !targetEmail) {
    throw new Error('Valid target uid and email are required.');
  }
  if (params.action === 'revoke' && targetUid === admin.uid) {
    throw new Error('You cannot revoke your own Platform Administrator access.');
  }
  if (params.action === 'revoke' && targetEmail === BOOTSTRAPPED_ADMIN_EMAIL) {
    throw new Error('Bootstrapped primary super admin cannot be revoked.');
  }

  const existing = await getSingleDoc('platformAdmins', targetUid);
  const nextStatus = params.action === 'grant' ? 'active' : 'revoked';

  if (!existing) {
    if (params.action === 'revoke') {
      throw new Error('Platform admin record not found.');
    }
    try {
      await setDoc(doc(db, 'platformAdmins', targetUid), {
        uid: targetUid,
        email: targetEmail.slice(0, 160),
        displayName: (params.displayName?.trim() || targetEmail.split('@')[0]).slice(0, 120),
        status: 'active',
        grantedBy: admin.uid,
        notes: notes.slice(0, 300),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `platformAdmins/${targetUid}`);
    }
  } else {
    try {
      await updateDoc(doc(db, 'platformAdmins', targetUid), {
        status: nextStatus,
        grantedBy: admin.uid,
        notes: notes.slice(0, 300),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `platformAdmins/${targetUid}`);
    }
  }

  try {
    const userDoc = await getSingleDoc('users', targetUid).catch(() => null);
    if (userDoc) {
      await updateDoc(doc(db, 'users', targetUid), {
        isPlatformAdmin: nextStatus === 'active',
        updatedAt: serverTimestamp(),
      });
    }
  } catch {
    // Non-fatal if user profile hasn't been created yet
  }

  await writeAdminAuditLog(admin, {
    action: params.action === 'grant' ? 'PLATFORM_ADMIN_GRANTED' : 'PLATFORM_ADMIN_REVOKED',
    eventType: 'admin_security',
    targetType: 'platformAdmin',
    targetId: targetUid,
    summary: `${params.action === 'grant' ? 'Granted' : 'Revoked'} Platform Admin privileges for ${targetEmail}.`,
    previousState: `admin=${existing?.status || 'none'}`,
    newState: `admin=${nextStatus}`,
    reason: notes || undefined,
  });
}

export async function removeAdminUserProfile(
  uid: string,
  reason: string,
): Promise<{ deleted: boolean; authNote: string }> {
  const admin = requireCurrentAdmin();
  if (!VALID_ID_REGEX.test(uid)) {
    throw new Error('Invalid user UID.');
  }
  if (uid === admin.uid) {
    throw new Error('Administrators cannot delete their own account from Admin Center.');
  }

  const existing = await getSingleDoc('users', uid);
  if (!existing) {
    throw new Error('User profile not found.');
  }

  try {
    await deleteDoc(doc(db, 'users', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}`);
  }

  await writeAdminAuditLog(admin, {
    action: 'USER_PROFILE_REMOVED',
    eventType: 'admin_user',
    targetType: 'user',
    targetId: uid,
    organizationId:
      existing.organizationId && existing.organizationId !== 'unassigned'
        ? String(existing.organizationId)
        : undefined,
    summary: `Removed user profile ${String(existing.email || uid)} from Firestore.`,
    previousState: `email=${String(existing.email)}; role=${String(existing.role)}`,
    newState: 'deleted',
    reason: reason.trim() || 'Removed by Platform Administrator',
  });

  return {
    deleted: true,
    authNote:
      'User profile removed from MENTORY Firestore. Remove or disable login credentials in Firebase Console → Authentication if full credential revocation is required.',
  };
}

export async function createAdminInvitation(params: {
  organizationId: string;
  email: string;
  displayName?: string;
  role: 'manager' | 'inventory_staff' | 'sales_staff';
}): Promise<{ id: string }> {
  const admin = requireCurrentAdmin();
  const organizationId = params.organizationId.trim();
  const email = params.email.trim().toLowerCase();

  if (!VALID_ID_REGEX.test(organizationId) || organizationId === 'unassigned') {
    throw new Error('Valid target organizationId is required.');
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Valid invitation email is required.');
  }

  const orgDoc = await getSingleDoc('organizations', organizationId);
  if (!orgDoc) {
    throw new Error('Organization not found.');
  }

  const invId = makeEntityId('inv');
  try {
    await setDoc(doc(db, 'invitations', invId), {
      id: invId,
      organizationId,
      email: email.slice(0, 160),
      displayName: (params.displayName?.trim() || email.split('@')[0]).slice(0, 120),
      role: params.role,
      status: 'pending',
      invitedBy: admin.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `invitations/${invId}`);
  }

  await writeAdminAuditLog(admin, {
    action: 'INVITATION_CREATED',
    eventType: 'admin_user',
    targetType: 'invitation',
    targetId: invId,
    organizationId,
    summary: `Invited ${email} to ${String(orgDoc.name || organizationId)} as ${params.role}.`,
    newState: `email=${email}; role=${params.role}`,
  });

  return { id: invId };
}

export async function fetchAdminOrganizations(): Promise<{
  items: AdminOrganizationRecord[];
  total: number;
}> {
  requireCurrentAdmin();

  const [organizations, users, products, invoices, purchaseOrders, orgSettings] =
    await Promise.all([
      listCollectionDocs('organizations', 500),
      listCollectionDocs('users', 1000),
      listCollectionDocs('products', 1000),
      listCollectionDocs('invoices', 1000),
      listCollectionDocs('purchaseOrders', 1000),
      listCollectionDocs('organizationSettings', 500),
    ]);

  const settingsByOrg = new Map<string, Record<string, unknown>>();
  for (const s of orgSettings) {
    settingsByOrg.set(String(s.organizationId || s._docId || ''), s);
  }

  const items: AdminOrganizationRecord[] = organizations
    .map((org): AdminOrganizationRecord => {
      const orgId = String(org.id || org._docId || '');
      const members = users.filter((u) => u.organizationId === orgId);
      const owner =
        members.find((u) => u.uid === org.ownerUid) ||
        users.find((u) => u.uid === org.ownerUid);
      const orgProducts = products.filter((p) => p.organizationId === orgId);
      const orgInvoices = invoices.filter((i) => i.organizationId === orgId);
      const orgPos = purchaseOrders.filter((p) => p.organizationId === orgId);
      const settingsRec = settingsByOrg.get(orgId);

      return {
        id: orgId,
        name: String(org.name || orgId),
        legalName: typeof org.legalName === 'string' ? org.legalName : undefined,
        email: typeof org.email === 'string' ? org.email : undefined,
        phone: typeof org.phone === 'string' ? org.phone : undefined,
        city: typeof org.city === 'string' ? org.city : undefined,
        country: typeof org.country === 'string' ? org.country : undefined,
        ownerUid: String(org.ownerUid || ''),
        ownerEmail: owner ? String(owner.email || '') : '',
        ownerName: owner ? String(owner.displayName || '') : '',
        status: org.status === 'suspended' ? 'suspended' : 'active',
        suspendedReason:
          typeof org.suspendedReason === 'string' ? org.suspendedReason : undefined,
        currency: String(settingsRec?.currency || 'TZS'),
        memberCount: members.length,
        members: members.map((m) => ({
          uid: String(m.uid || m._docId || ''),
          displayName: String(m.displayName || ''),
          email: String(m.email || ''),
          role: String(m.role || 'user'),
          status: String(m.status || 'active'),
        })),
        productCount: orgProducts.length,
        invoiceCount: orgInvoices.length,
        purchaseOrderCount: orgPos.length,
        salesVolume: orgInvoices.reduce((s, i) => s + (Number(i.totalAmount) || 0), 0),
        createdAt: org.createdAt,
      };
    })
    .sort((a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt));

  return { items, total: items.length };
}

export async function updateAdminOrganizationStatus(
  orgId: string,
  status: 'active' | 'suspended',
  reason: string,
): Promise<void> {
  const admin = requireCurrentAdmin();
  if (!VALID_ID_REGEX.test(orgId) || orgId === 'unassigned') {
    throw new Error('Invalid organization ID.');
  }
  const cleanReason = reason.trim();
  if (cleanReason.length < 3) {
    throw new Error('A clear administrative reason (at least 3 characters) is required.');
  }

  const existing = await getSingleDoc('organizations', orgId);
  if (!existing) {
    throw new Error('Organization not found.');
  }

  const prevStatus = String(existing.status || 'active');
  const updates: Record<string, unknown> = {
    status,
    suspendedReason: status === 'suspended' ? cleanReason.slice(0, 400) : '',
    suspendedBy: status === 'suspended' ? admin.uid : '',
    updatedAt: serverTimestamp(),
  };
  if (status === 'suspended') {
    updates.suspendedAt = serverTimestamp();
  }

  try {
    await updateDoc(doc(db, 'organizations', orgId), updates);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `organizations/${orgId}`);
  }

  await writeAdminAuditLog(admin, {
    action: status === 'suspended' ? 'ORGANIZATION_SUSPENDED' : 'ORGANIZATION_REACTIVATED',
    eventType: 'admin_organization',
    targetType: 'organization',
    targetId: orgId,
    organizationId: orgId,
    summary: `${status === 'suspended' ? 'Suspended' : 'Reactivated'} organization "${String(existing.name || orgId)}".`,
    previousState: `status=${prevStatus}`,
    newState: `status=${status}`,
    reason: cleanReason,
  });
}

export async function fetchAdminActivity(params: {
  type?: string;
  organizationId?: string;
}): Promise<AdminActivityResponse> {
  requireCurrentAdmin();
  const type = params.type || 'all';
  const organizationId = params.organizationId || 'all';

  const [organizations, products, movements, purchaseOrders, purchaseReceipts, invoices] =
    await Promise.all([
      listCollectionDocs('organizations', 500),
      type === 'all' || type === 'products'
        ? listCollectionDocs('products', 600)
        : Promise.resolve([]),
      type === 'all' || type === 'inventory'
        ? listCollectionDocs('inventoryMovements', 600)
        : Promise.resolve([]),
      type === 'all' || type === 'purchases'
        ? listCollectionDocs('purchaseOrders', 600)
        : Promise.resolve([]),
      type === 'all' || type === 'purchases'
        ? listCollectionDocs('purchaseReceipts', 400)
        : Promise.resolve([]),
      type === 'all' || type === 'sales'
        ? listCollectionDocs('invoices', 600)
        : Promise.resolve([]),
    ]);

  const filterByOrg = <T extends Record<string, unknown>>(rows: T[]): T[] => {
    if (organizationId === 'all') return rows;
    return rows.filter((r) => r.organizationId === organizationId);
  };

  const orgNames: Record<string, string> = {};
  for (const o of organizations) {
    const id = String(o.id || o._docId || '');
    orgNames[id] = String(o.name || id);
  }

  return {
    organizations: organizations.map((o) => ({
      id: String(o.id || o._docId || ''),
      name: String(o.name || o.id || ''),
    })),
    orgNames,
    products: filterByOrg(products).sort(
      (a, b) => toTimestampMs(b.updatedAt) - toTimestampMs(a.updatedAt),
    ),
    movements: filterByOrg(movements).sort(
      (a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt),
    ),
    purchaseOrders: filterByOrg(purchaseOrders).sort(
      (a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt),
    ),
    purchaseReceipts: filterByOrg(purchaseReceipts).sort(
      (a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt),
    ),
    invoices: filterByOrg(invoices).sort(
      (a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt),
    ),
  };
}

export async function fetchAdminAuditLogs(params: {
  scope?: string;
  search?: string;
  organizationId?: string;
}): Promise<AdminAuditLogsResponse> {
  requireCurrentAdmin();
  const scope = params.scope || 'all';
  const search = (params.search || '').trim().toLowerCase();
  const orgFilter = params.organizationId || 'all';

  const [platformLogs, orgLogs, organizations] = await Promise.all([
    scope === 'organization'
      ? Promise.resolve([])
      : listCollectionDocs('platformAuditLogs', 600),
    scope === 'platform' ? Promise.resolve([]) : listCollectionDocs('auditLogs', 600),
    listCollectionDocs('organizations', 500),
  ]);

  const orgNames: Record<string, string> = {};
  for (const o of organizations) {
    const id = String(o.id || o._docId || '');
    orgNames[id] = String(o.name || id);
  }

  let combined: AdminAuditLogsResponse['items'] = [
    ...platformLogs.map((l) => ({
      ...(l as unknown as PlatformAuditLog),
      id: String(l.id || l._docId || ''),
      logScope: 'platform' as const,
      organizationName: l.organizationId
        ? orgNames[String(l.organizationId)] || String(l.organizationId)
        : 'Platform',
    })),
    ...orgLogs.map((l) => ({
      ...(l as unknown as PlatformAuditLog),
      id: String(l.id || l._docId || ''),
      logScope: 'organization' as const,
      eventType: String(l.entityType || 'workspace'),
      targetType: String(l.entityType || ''),
      targetId: String(l.entityId || ''),
      actorRole: 'workspace_member',
      organizationName: l.organizationId
        ? orgNames[String(l.organizationId)] || String(l.organizationId)
        : '',
    })),
  ];

  if (orgFilter !== 'all') {
    combined = combined.filter((l) => l.organizationId === orgFilter);
  }
  if (search) {
    combined = combined.filter(
      (l) =>
        String(l.action || '').toLowerCase().includes(search) ||
        String(l.summary || '').toLowerCase().includes(search) ||
        String(l.actorEmail || l.actorName || l.actorUid || '').toLowerCase().includes(search) ||
        String(l.targetId || '').toLowerCase().includes(search),
    );
  }

  combined.sort((a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt));

  return {
    items: combined.slice(0, 500),
    total: combined.length,
    organizations: organizations.map((o) => ({
      id: String(o.id || o._docId || ''),
      name: String(o.name || o.id || ''),
    })),
  };
}

export async function fetchAdminSettings(): Promise<AdminSettingsResponse> {
  const admin = requireCurrentAdmin();

  const settingsDoc = await getSingleDoc('platformSettings', 'global').catch(() => null);
  const settings: PlatformSettings = settingsDoc
    ? {
        ...sanitizePlatformSettingsPayload(
          settingsDoc,
          String(settingsDoc.updatedBy || admin.uid),
        ),
        updatedAt: settingsDoc.updatedAt as PlatformSettings['updatedAt'],
      }
    : {
        ...DEFAULT_PUBLIC_CONFIG,
        updatedBy: 'system',
        updatedAt: null,
      };

  let supabaseStatus = {
    configured: false,
    bucketReady: false,
    bucketName: 'mentory-assets',
  };

  try {
    const token = await auth.currentUser?.getIdToken();
    if (token) {
      const res = await fetch('/api/storage/status', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const json = (await res.json()) as {
          configured?: boolean;
          bucketReady?: boolean;
          bucketName?: string;
        };
        supabaseStatus = {
          configured: Boolean(json.configured),
          bucketReady: Boolean(json.bucketReady),
          bucketName: json.bucketName || 'mentory-assets',
        };
      }
    }
  } catch {
    // Non-fatal fallback for storage health indicator
  }

  return {
    settings,
    integrations: {
      firebaseProjectId: firebaseConfig.projectId,
      firestoreDatabaseId: firebaseConfig.firestoreDatabaseId || '(default)',
      supabase: supabaseStatus,
    },
  };
}

export async function saveAdminSettings(settings: PlatformSettings): Promise<void> {
  const admin = requireCurrentAdmin();
  const sanitized = sanitizePlatformSettingsPayload(
    settings as unknown as Record<string, unknown>,
    admin.uid,
  );

  try {
    await setDoc(doc(db, 'platformSettings', 'global'), {
      ...sanitized,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'platformSettings/global');
  }

  // Best-effort refresh of server public-config cache for unauthenticated login/signup views
  try {
    const token = await auth.currentUser?.getIdToken();
    if (token) {
      await fetch('/api/platform/public-config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(sanitized),
      });
    }
  } catch {
    // Non-fatal
  }

  await writeAdminAuditLog(admin, {
    action: 'PLATFORM_SETTINGS_UPDATED',
    eventType: 'admin_settings',
    targetType: 'platformSettings',
    targetId: 'global',
    summary: `Updated global platform settings (${sanitized.platformName}; registration=${sanitized.allowRegistration}; maintenance=${sanitized.maintenanceMode}).`,
    newState: `allowRegistration=${sanitized.allowRegistration}; allowGoogle=${sanitized.allowGoogleAuth}; allowApple=${sanitized.allowAppleAuth}; maintenance=${sanitized.maintenanceMode}`,
  });
}
