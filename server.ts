import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import multer from 'multer';

const PORT = Number(process.env.PORT) || 3000;
const BUCKET_NAME = 'mentory-assets';
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_ENTITY_TYPES = new Set(['products', 'categories', 'suppliers', 'business', 'users']);
const VALID_STORAGE_PATH_REGEX =
  /^[a-zA-Z0-9_-]{1,128}\/(products|categories|suppliers|business|users)\/[a-zA-Z0-9_-]{1,128}\/[a-zA-Z0-9_.-]{1,160}$/;
const BOOTSTRAPPED_ADMIN_EMAIL = 'nathy202444@gmail.com';
const VALID_ROLES = new Set(['owner', 'manager', 'inventory_staff', 'sales_staff', 'user']);

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    throw new Error('firebase-applet-config.json not found');
  }
  const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseAppletConfig;
  if (!parsed.projectId || parsed.projectId === 'remixed-project-id') {
    throw new Error('Firebase project is not provisioned yet');
  }
  return parsed;
}

const firebaseConfig = loadFirebaseConfig();
const DB_ID = firebaseConfig.firestoreDatabaseId || '(default)';
const FIRESTORE_BASE_URL = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(DB_ID)}/documents`;

const firebaseAdminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const firebaseAdminAuth = getAuth(firebaseAdminApp);

let cachedSupabase: SupabaseClient | null = null;
let bucketVerified = false;

function isSupabaseConfigured(): boolean {
  return Boolean(process.env.SUPABASE_URL?.trim() && process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());
}

function getSupabaseAdmin(): SupabaseClient {
  const url = process.env.SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceRoleKey) {
    throw new Error('SUPABASE_NOT_CONFIGURED');
  }
  if (!cachedSupabase) {
    cachedSupabase = createClient(url, serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return cachedSupabase;
}

async function ensurePrivateBucket(supabase: SupabaseClient): Promise<void> {
  if (bucketVerified) return;
  const { data: existing, error: getError } = await supabase.storage.getBucket(BUCKET_NAME);
  if (existing) {
    bucketVerified = true;
    return;
  }
  if (getError && !getError.message.toLowerCase().includes('not found')) {
    throw new Error(`Failed to verify Supabase bucket: ${getError.message}`);
  }
  const { error: createError } = await supabase.storage.createBucket(BUCKET_NAME, {
    public: false,
    fileSizeLimit: MAX_FILE_SIZE_BYTES,
    allowedMimeTypes: Array.from(ALLOWED_MIME_TYPES),
  });
  if (createError && !createError.message.toLowerCase().includes('already exists')) {
    throw new Error(`Failed to create Supabase bucket: ${createError.message}`);
  }
  bucketVerified = true;
}

// ---------------------------------------------------------------------------
// Firestore REST Value Codec & Helpers (Bearer Token Passthrough)
// ---------------------------------------------------------------------------

type FsValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { timestampValue: string }
  | { stringValue: string }
  | { arrayValue: { values?: FsValue[] } }
  | { mapValue: { fields?: Record<string, FsValue> } };

interface FsDocument {
  name: string;
  fields?: Record<string, FsValue>;
  createTime?: string;
  updateTime?: string;
}

function decodeFsValue(val: FsValue | undefined): unknown {
  if (!val) return undefined;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return val.doubleValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('stringValue' in val) return val.stringValue;
  if ('arrayValue' in val) {
    return (val.arrayValue.values || []).map((v) => decodeFsValue(v));
  }
  if ('mapValue' in val) {
    return decodeFsFields(val.mapValue.fields);
  }
  return undefined;
}

function decodeFsFields(fields?: Record<string, FsValue>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeFsValue(v);
  }
  return out;
}

function decodeFsDoc(doc: FsDocument): Record<string, unknown> {
  const docId = doc.name.split('/').pop() || '';
  const data = decodeFsFields(doc.fields);
  if (!data.id && docId) {
    data._docId = docId;
  }
  return data;
}

async function fsGetDoc(
  collectionName: string,
  docId: string,
  idToken: string,
): Promise<Record<string, unknown> | null> {
  const url = `${FIRESTORE_BASE_URL}/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw Object.assign(new Error(`Firestore read failed (${collectionName}/${docId}): ${text || res.status}`), {
      status: res.status === 403 ? 403 : 502,
    });
  }
  const json = (await res.json()) as FsDocument;
  return decodeFsDoc(json);
}

// ---------------------------------------------------------------------------
// Public Platform Config Cache (Non-Secret Safe Defaults)
// ---------------------------------------------------------------------------

interface SafePublicPlatformConfig {
  id: 'global';
  platformName: string;
  allowRegistration: boolean;
  requireEmailVerification: boolean;
  allowGoogleAuth: boolean;
  allowAppleAuth: boolean;
  allowSelfServeOrgCreation: boolean;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  defaultCurrency: string;
  defaultTimezone: string;
  sessionTimeoutMinutes: number;
  requireStrongPasswords: boolean;
  allowedRoles: string[];
}

const DEFAULT_PUBLIC_CONFIG: SafePublicPlatformConfig = {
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

let cachedPublicPlatformConfig: SafePublicPlatformConfig = { ...DEFAULT_PUBLIC_CONFIG };

function sanitizePublicPlatformConfig(raw: Record<string, unknown>): SafePublicPlatformConfig {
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
    allowedRoles: Array.isArray(raw.allowedRoles)
      ? raw.allowedRoles.filter((r): r is string => typeof r === 'string' && VALID_ROLES.has(r))
      : DEFAULT_PUBLIC_CONFIG.allowedRoles,
  };
}

// ---------------------------------------------------------------------------
// Auth & Admin Verification Middleware
// ---------------------------------------------------------------------------

interface VerifiedCaller {
  uid: string;
  email: string;
  idToken: string;
  organizationId: string;
  role: 'owner' | 'manager' | 'inventory_staff' | 'sales_staff' | 'user';
  status: string;
  isPlatformAdmin: boolean;
}

interface VerifiedAdmin {
  uid: string;
  email: string;
  displayName: string;
  idToken: string;
}

function extractBearerToken(req: Request): string {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw Object.assign(new Error('Missing Authorization Bearer token'), { status: 401 });
  }
  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    throw Object.assign(new Error('Empty Authorization Bearer token'), { status: 401 });
  }
  return idToken;
}

async function verifyIdTokenOnly(req: Request) {
  const idToken = extractBearerToken(req);
  try {
    const decoded = await firebaseAdminAuth.verifyIdToken(idToken);
    return { decoded, idToken };
  } catch {
    throw Object.assign(new Error('Invalid or expired Firebase ID token'), { status: 401 });
  }
}

async function checkIsPlatformAdmin(
  uid: string,
  email: string | undefined,
  idToken: string,
): Promise<boolean> {
  if (email && email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL) {
    return true;
  }
  const adminDoc = await fsGetDoc('platformAdmins', uid, idToken).catch(() => null);
  return Boolean(adminDoc && adminDoc.status === 'active');
}

async function verifyCaller(req: Request): Promise<VerifiedCaller> {
  const { decoded, idToken } = await verifyIdTokenOnly(req);

  if (!decoded.email_verified) {
    throw Object.assign(new Error('Verified email address required'), { status: 403 });
  }

  const [userDoc, isAdmin] = await Promise.all([
    fsGetDoc('users', decoded.uid, idToken),
    checkIsPlatformAdmin(decoded.uid, decoded.email, idToken),
  ]);

  if (!userDoc) {
    if (isAdmin) {
      return {
        uid: decoded.uid,
        email: decoded.email ?? '',
        idToken,
        organizationId: 'unassigned',
        role: 'user',
        status: 'active',
        isPlatformAdmin: true,
      };
    }
    throw Object.assign(new Error('User profile not initialized'), { status: 403 });
  }

  const organizationId = String(userDoc.organizationId ?? '');
  const role = String(userDoc.role ?? '') as VerifiedCaller['role'];
  const status = String(userDoc.status ?? '');

  if (status !== 'active') {
    throw Object.assign(new Error('User account is suspended'), { status: 403 });
  }
  if (!VALID_ID_REGEX.test(organizationId)) {
    throw Object.assign(new Error('Invalid organization membership'), { status: 403 });
  }
  if (!VALID_ROLES.has(role)) {
    throw Object.assign(new Error('Invalid user role'), { status: 403 });
  }

  return {
    uid: decoded.uid,
    email: decoded.email ?? '',
    idToken,
    organizationId,
    role,
    status,
    isPlatformAdmin: isAdmin,
  };
}

async function verifyPlatformAdmin(req: Request): Promise<VerifiedAdmin> {
  const { decoded, idToken } = await verifyIdTokenOnly(req);
  if (!decoded.email_verified) {
    throw Object.assign(new Error('Verified email required for admin access'), { status: 403 });
  }

  const email = (decoded.email ?? '').toLowerCase();
  const isBootstrapped = email === BOOTSTRAPPED_ADMIN_EMAIL;
  const adminDoc = await fsGetDoc('platformAdmins', decoded.uid, idToken).catch(() => null);

  if (!isBootstrapped && (!adminDoc || adminDoc.status !== 'active')) {
    throw Object.assign(new Error('Platform Administrator privileges required'), { status: 403 });
  }

  const userDoc = await fsGetDoc('users', decoded.uid, idToken).catch(() => null);
  if (userDoc && userDoc.status === 'suspended') {
    throw Object.assign(new Error('Admin account is suspended'), { status: 403 });
  }

  return {
    uid: decoded.uid,
    email,
    displayName:
      String(userDoc?.displayName || adminDoc?.displayName || decoded.name || email || 'Admin'),
    idToken,
  };
}

function canMutateEntityImage(caller: VerifiedCaller, entityType: string, entityId: string): boolean {
  if (entityType === 'users') {
    if (entityId === caller.uid) return true;
    return caller.organizationId !== 'unassigned' && (caller.role === 'owner' || caller.role === 'manager');
  }
  if (caller.organizationId === 'unassigned') return false;
  if (entityType === 'business') {
    return caller.role === 'owner' || caller.role === 'manager';
  }
  if (entityType === 'products' || entityType === 'categories' || entityType === 'suppliers') {
    return caller.role === 'owner' || caller.role === 'manager' || caller.role === 'inventory_staff';
  }
  return false;
}

function validateImageMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (buffer.length < 12) return false;
  if (mimeType === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }
  if (mimeType === 'image/webp') {
    return (
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

function normalizeImageMime(mimeType: string): string {
  const lower = (mimeType || '').toLowerCase().trim();
  if (lower === 'image/jpg' || lower === 'image/pjpeg') return 'image/jpeg';
  return lower;
}

function extensionForMime(mimeType: string): string {
  const normalized = normalizeImageMime(mimeType);
  if (normalized === 'image/jpeg') return 'jpg';
  if (normalized === 'image/png') return 'png';
  if (normalized === 'image/webp') return 'webp';
  return 'bin';
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const normalized = normalizeImageMime(file.mimetype);
    if (!ALLOWED_MIME_TYPES.has(normalized)) {
      cb(new Error('Unsupported file type. Only JPEG, PNG, and WebP images are allowed.'));
      return;
    }
    cb(null, true);
  },
});

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'mentory-api' });
  });

  // Safe non-secret public platform flags for auth & onboarding screens
  app.get('/api/platform/public-config', (_req, res) => {
    res.json(cachedPublicPlatformConfig);
  });

  app.post('/api/platform/public-config', async (req, res, next) => {
    try {
      await verifyPlatformAdmin(req);
      cachedPublicPlatformConfig = sanitizePublicPlatformConfig(
        (req.body || {}) as Record<string, unknown>,
      );
      res.json({ ok: true, config: cachedPublicPlatformConfig });
    } catch (err) {
      next(err);
    }
  });

  // -------------------------------------------------------------------------
  // Supabase Storage Routes
  // -------------------------------------------------------------------------

  app.get('/api/storage/status', async (req, res, next) => {
    try {
      await verifyCaller(req);
      const configured = isSupabaseConfigured();
      let bucketReady = false;
      let statusMessage = configured
        ? 'Supabase Storage credentials loaded. Private bucket mentory-assets is active.'
        : 'Supabase Storage is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in environment secrets.';

      if (configured) {
        try {
          const supabase = getSupabaseAdmin();
          await ensurePrivateBucket(supabase);
          bucketReady = true;
        } catch (err) {
          statusMessage = err instanceof Error ? err.message : 'Unable to reach Supabase Storage';
        }
      }

      res.json({
        configured,
        bucketReady,
        bucketName: BUCKET_NAME,
        maxFileSizeBytes: MAX_FILE_SIZE_BYTES,
        allowedMimeTypes: Array.from(ALLOWED_MIME_TYPES),
        message: statusMessage,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/storage/upload', (req, res, next) => {
    upload.single('file')(req, res, async (multerErr) => {
      if (multerErr) {
        res.status(400).json({ error: multerErr.message });
        return;
      }
      try {
        const caller = await verifyCaller(req);
        if (!isSupabaseConfigured()) {
          res.status(503).json({
            error:
              'Supabase Storage is not configured. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in environment secrets.',
            code: 'SUPABASE_NOT_CONFIGURED',
          });
          return;
        }

        const organizationId = String(req.body?.organizationId ?? '').trim();
        const entityType = String(req.body?.entityType ?? '').trim();
        const entityId = String(req.body?.entityId ?? '').trim();
        const replaceStoragePath = String(req.body?.replaceStoragePath ?? '').trim();

        const isSelfAvatar = entityType === 'users' && entityId === caller.uid;
        if (
          !VALID_ID_REGEX.test(organizationId) ||
          (organizationId !== caller.organizationId && !(isSelfAvatar && organizationId === 'unassigned'))
        ) {
          res.status(403).json({ error: 'Unauthorized organization access' });
          return;
        }
        if (!VALID_ENTITY_TYPES.has(entityType) || !VALID_ID_REGEX.test(entityId)) {
          res.status(400).json({ error: 'Invalid entityType or entityId' });
          return;
        }
        if (!canMutateEntityImage(caller, entityType, entityId)) {
          res.status(403).json({ error: 'Insufficient role permissions for this image upload' });
          return;
        }

        if (replaceStoragePath) {
          const validOwnReplace =
            replaceStoragePath.startsWith(`${caller.organizationId}/`) ||
            (isSelfAvatar && replaceStoragePath.includes(`/users/${caller.uid}/`));
          if (!VALID_STORAGE_PATH_REGEX.test(replaceStoragePath) || !validOwnReplace) {
            res.status(403).json({ error: 'Unauthorized replacement storage path' });
            return;
          }
          const oldParts = replaceStoragePath.split('/');
          if (!canMutateEntityImage(caller, oldParts[1], oldParts[2])) {
            res.status(403).json({ error: 'Insufficient role permissions to replace existing image' });
            return;
          }
        }

        const targetStoragePath = String(req.body?.targetStoragePath ?? '').trim();

        const file = req.file;
        if (!file) {
          res.status(400).json({ error: 'Image file is required' });
          return;
        }
        const normalizedMime = normalizeImageMime(file.mimetype);
        if (!validateImageMagicBytes(file.buffer, normalizedMime)) {
          res.status(400).json({ error: 'File contents do not match a valid JPEG, PNG, or WebP image' });
          return;
        }

        const supabase = getSupabaseAdmin();
        await ensurePrivateBucket(supabase);

        const ext = extensionForMime(normalizedMime);
        let imageId = crypto.randomUUID().replace(/-/g, '');
        let storagePath = `${organizationId}/${entityType}/${entityId}/${imageId}.${ext}`;

        if (targetStoragePath) {
          if (!VALID_STORAGE_PATH_REGEX.test(targetStoragePath)) {
            res.status(400).json({ error: 'Invalid target storage path format' });
            return;
          }
          const [tOrg, tType, tEntityId, tFilename] = targetStoragePath.split('/');
          if (tOrg !== organizationId || tType !== entityType || tEntityId !== entityId) {
            res.status(403).json({ error: 'Target storage path does not match authorized entity' });
            return;
          }
          const folderPrefix = `${tOrg}/${tType}/${tEntityId}`;
          const { data: listed } = await supabase.storage
            .from(BUCKET_NAME)
            .list(folderPrefix, { limit: 100, search: tFilename });

          const alreadyPresent = (listed ?? []).some((obj) => obj.name === tFilename);
          storagePath = targetStoragePath;
          const baseName = path.parse(tFilename).name.replace(/[^a-zA-Z0-9_-]/g, '');
          if (baseName && VALID_ID_REGEX.test(baseName)) {
            imageId = baseName;
          }

          if (alreadyPresent) {
            const { data: existingSigned, error: existingSignedErr } = await supabase.storage
              .from(BUCKET_NAME)
              .createSignedUrl(storagePath, 3600);
            if (existingSignedErr || !existingSigned?.signedUrl) {
              res.status(502).json({ error: 'Image already exists, but failed to create signed URL' });
              return;
            }
            const cleanOriginalName = path.basename(file.originalname || tFilename).slice(0, 200);
            res.status(200).json({
              id: imageId,
              organizationId,
              entityType,
              entityId,
              bucketName: BUCKET_NAME,
              storagePath,
              originalFilename: cleanOriginalName,
              contentType: normalizedMime,
              fileSize: file.size,
              uploadedBy: caller.uid,
              signedUrl: existingSigned.signedUrl,
              expiresIn: 3600,
              alreadyExisted: true,
            });
            return;
          }
        }

        const { error: uploadError } = await supabase.storage
          .from(BUCKET_NAME)
          .upload(storagePath, file.buffer, {
            contentType: normalizedMime,
            upsert: false,
          });

        if (uploadError) {
          // If concurrent or pre-existing object conflict occurs on targetStoragePath, return existing object cleanly
          if (targetStoragePath && uploadError.message.toLowerCase().includes('already exists')) {
            const { data: existingSigned } = await supabase.storage
              .from(BUCKET_NAME)
              .createSignedUrl(storagePath, 3600);
            if (existingSigned?.signedUrl) {
              const cleanOriginalName = path.basename(file.originalname || `${imageId}.${ext}`).slice(0, 200);
              res.status(200).json({
                id: imageId,
                organizationId,
                entityType,
                entityId,
                bucketName: BUCKET_NAME,
                storagePath,
                originalFilename: cleanOriginalName,
                contentType: normalizedMime,
                fileSize: file.size,
                uploadedBy: caller.uid,
                signedUrl: existingSigned.signedUrl,
                expiresIn: 3600,
                alreadyExisted: true,
              });
              return;
            }
          }
          res.status(502).json({ error: `Supabase upload failed: ${uploadError.message}` });
          return;
        }

        if (replaceStoragePath && replaceStoragePath !== storagePath) {
          await supabase.storage.from(BUCKET_NAME).remove([replaceStoragePath]);
        }

        const { data: signedData, error: signedErr } = await supabase.storage
          .from(BUCKET_NAME)
          .createSignedUrl(storagePath, 3600);

        if (signedErr || !signedData?.signedUrl) {
          res.status(502).json({ error: 'Uploaded image, but failed to create signed preview URL' });
          return;
        }

        const cleanOriginalName = path.basename(file.originalname || `${imageId}.${ext}`).slice(0, 200);

        res.status(201).json({
          id: imageId,
          organizationId,
          entityType,
          entityId,
          bucketName: BUCKET_NAME,
          storagePath,
          originalFilename: cleanOriginalName,
          contentType: normalizedMime,
          fileSize: file.size,
          uploadedBy: caller.uid,
          signedUrl: signedData.signedUrl,
          expiresIn: 3600,
        });
      } catch (err) {
        next(err);
      }
    });
  });

  app.post('/api/storage/exists', async (req, res, next) => {
    try {
      const caller = await verifyCaller(req);
      if (!isSupabaseConfigured()) {
        res.status(503).json({
          error: 'Supabase Storage is not configured.',
          code: 'SUPABASE_NOT_CONFIGURED',
        });
        return;
      }

      const rawPaths = Array.isArray(req.body?.storagePaths) ? req.body.storagePaths : [];
      const paths = rawPaths
        .map((p: unknown) => (typeof p === 'string' ? p.trim() : ''))
        .filter((p: string) => p.length > 0)
        .slice(0, 200);

      if (paths.length === 0) {
        res.json({ existing: {} });
        return;
      }

      for (const storagePath of paths) {
        const isAllowed =
          VALID_STORAGE_PATH_REGEX.test(storagePath) &&
          (caller.isPlatformAdmin ||
            (caller.organizationId !== 'unassigned' && storagePath.startsWith(`${caller.organizationId}/`)) ||
            storagePath.includes(`/users/${caller.uid}/`));
        if (!isAllowed) {
          res.status(403).json({ error: 'Unauthorized storage path check' });
          return;
        }
      }

      const supabase = getSupabaseAdmin();
      await ensurePrivateBucket(supabase);

      const byFolder = new Map<string, string[]>();
      for (const p of paths) {
        const parts = p.split('/');
        const folder = `${parts[0]}/${parts[1]}/${parts[2]}`;
        const file = parts[3];
        const list = byFolder.get(folder) || [];
        list.push(file);
        byFolder.set(folder, list);
      }

      const existing: Record<string, boolean> = {};
      for (const p of paths) {
        existing[p] = false;
      }

      for (const [folder, filenames] of byFolder.entries()) {
        const { data, error } = await supabase.storage.from(BUCKET_NAME).list(folder, { limit: 1000 });
        if (error) {
          continue;
        }
        const presentNames = new Set((data ?? []).map((item) => item.name));
        for (const name of filenames) {
          if (presentNames.has(name)) {
            existing[`${folder}/${name}`] = true;
          }
        }
      }

      res.json({ existing });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/storage/signed-url', async (req, res, next) => {
    try {
      const caller = await verifyCaller(req);
      if (!isSupabaseConfigured()) {
        res.status(503).json({
          error: 'Supabase Storage is not configured.',
          code: 'SUPABASE_NOT_CONFIGURED',
        });
        return;
      }

      const rawPaths = Array.isArray(req.body?.storagePaths)
        ? req.body.storagePaths
        : req.body?.storagePath
          ? [req.body.storagePath]
          : [];

      const paths = rawPaths
        .map((p: unknown) => (typeof p === 'string' ? p.trim() : ''))
        .filter((p: string) => p.length > 0)
        .slice(0, 100);

      if (paths.length === 0) {
        res.json({ signedUrls: {} });
        return;
      }

      for (const storagePath of paths) {
        const isAllowed =
          VALID_STORAGE_PATH_REGEX.test(storagePath) &&
          (caller.isPlatformAdmin ||
            (caller.organizationId !== 'unassigned' && storagePath.startsWith(`${caller.organizationId}/`)) ||
            storagePath.includes(`/users/${caller.uid}/`));
        if (!isAllowed) {
          res.status(403).json({ error: 'Unauthorized storage path access' });
          return;
        }
      }

      const supabase = getSupabaseAdmin();
      await ensurePrivateBucket(supabase);

      const { data, error } = await supabase.storage.from(BUCKET_NAME).createSignedUrls(paths, 3600);
      if (error) {
        res.status(502).json({ error: `Failed to generate signed URLs: ${error.message}` });
        return;
      }

      const signedUrls: Record<string, string> = {};
      for (const item of data ?? []) {
        if (item.path && item.signedUrl) {
          signedUrls[item.path] = item.signedUrl;
        }
      }

      res.json({ signedUrls, expiresIn: 3600 });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/storage/object', async (req, res, next) => {
    try {
      const caller = await verifyCaller(req);
      if (!isSupabaseConfigured()) {
        res.status(503).json({
          error: 'Supabase Storage is not configured.',
          code: 'SUPABASE_NOT_CONFIGURED',
        });
        return;
      }

      const storagePath = String(req.body?.storagePath ?? '').trim();
      const parts = storagePath.split('/');
      const entityType = parts[1];
      const entityId = parts[2];
      const isOwnAvatar = entityType === 'users' && entityId === caller.uid;

      if (
        !VALID_STORAGE_PATH_REGEX.test(storagePath) ||
        (!storagePath.startsWith(`${caller.organizationId}/`) && !isOwnAvatar)
      ) {
        res.status(403).json({ error: 'Unauthorized storage path deletion' });
        return;
      }

      if (!canMutateEntityImage(caller, entityType, entityId)) {
        res.status(403).json({ error: 'Insufficient role permissions to delete this image' });
        return;
      }

      const supabase = getSupabaseAdmin();
      await ensurePrivateBucket(supabase);

      const { error } = await supabase.storage.from(BUCKET_NAME).remove([storagePath]);
      if (error) {
        res.status(502).json({ error: `Failed to delete image: ${error.message}` });
        return;
      }

      res.json({ deleted: true, storagePath });
    } catch (err) {
      next(err);
    }
  });

  app.use((err: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status || 500;
    res.status(status).json({ error: err.message || 'Internal server error' });
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: false,
        ws: {
          server: httpServer,
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distPath, {
        setHeaders(res, filePath) {
          if (filePath.endsWith('manifest.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
          } else if (filePath.endsWith('sw.js') || filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      }),
    );
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`MENTORY server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start MENTORY server:', err);
  process.exit(1);
});
