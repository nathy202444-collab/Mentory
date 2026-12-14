import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db, isOfflineLikeError } from './firebase';
import {
  createOrUpdatePurchaseOrder,
  createOrUpdateQuotation,
  createOrUpdateSalesOrder,
  createProductRecord,
  createSalesInvoice,
  createSupplierBill,
  generateUniqueProductCode,
  processSalesReturn,
  receivePurchaseOrder,
  recordCustomerPayment,
  recordInventoryMovement,
  recordSupplierPayment,
  saveStockCountDraft,
  completeStockCount,
  updateProductDetails,
  updatePurchaseOrderStatus,
  updateQuotationStatus,
  updateSalesOrderStatus,
  writeAuditLog,
} from './inventoryService';
import {
  deletePendingMedia,
  getPendingMedia,
  listSyncQueue,
  loadSnapshotCollection,
  removeSyncQueueItem,
  saveSnapshotCollection,
  updateSyncQueueItem,
  type SyncCollectionName,
  type SyncQueueItem,
} from './offlineDb';
import { notifyLocalSnapshotsUpdated } from './offlineOperations';
import { deleteManagedImage, uploadManagedImage } from './storageClient';
import type {
  Category,
  MediaEntityType,
  OrganizationSettings,
  Product,
  Supplier,
} from '../types/mentory';

export interface SyncRunResult {
  syncedCount: number;
  failedCount: number;
  skippedCount: number;
  authRequired: boolean;
  lastError?: string;
}

export interface SyncEngineState {
  status: 'idle' | 'syncing' | 'completed' | 'failed';
  lastSyncedAt?: number;
  lastError?: string;
  authRequired: boolean;
  currentSummary?: string;
}

let engineState: SyncEngineState = {
  status: 'idle',
  authRequired: false,
};

const stateListeners = new Set<(state: SyncEngineState) => void>();

function setEngineState(patch: Partial<SyncEngineState>): void {
  engineState = { ...engineState, ...patch };
  for (const cb of stateListeners) {
    try {
      cb(engineState);
    } catch {
      // Ignore subscriber error
    }
  }
}

export function getSyncEngineState(): SyncEngineState {
  return engineState;
}

export function subscribeSyncEngineState(cb: (state: SyncEngineState) => void): () => void {
  stateListeners.add(cb);
  cb(engineState);
  return () => {
    stateListeners.delete(cb);
  };
}

let inflightSync: Promise<SyncRunResult> | null = null;

function isPermanentBusinessOrAuthError(err: unknown): boolean {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '').toLowerCase()
      : '';
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();

  if (
    code.includes('permission-denied') ||
    code.includes('unauthenticated') ||
    code.includes('invalid-argument')
  ) {
    return true;
  }

  return (
    msg.includes('duplicate sku') ||
    msg.includes('duplicate product code') ||
    msg.includes('insufficient stock') ||
    msg.includes('negative stock') ||
    msg.includes('already been invoiced') ||
    msg.includes('already been converted') ||
    msg.includes('already been completed') ||
    msg.includes('cancelled') ||
    msg.includes('exceeds remaining') ||
    msg.includes('cannot receive') ||
    msg.includes('cannot return') ||
    msg.includes('unauthorized') ||
    msg.includes('no longer exists') ||
    msg.includes('not found') ||
    msg.includes('refunded')
  );
}

function isAuthTokenError(err: unknown): boolean {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '').toLowerCase()
      : '';
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    code.includes('user-token-expired') ||
    code.includes('invalid-user-token') ||
    code.includes('requires-recent-login') ||
    code.includes('unauthenticated') ||
    msg.includes('authentication required')
  );
}

async function docExists(col: string, id: string): Promise<boolean> {
  if (!id) return false;
  const snap = await getDoc(doc(db, col, id));
  return snap.exists();
}

async function patchLocalSnapshotField(
  organizationId: string,
  collectionName: 'products' | 'categories' | 'suppliers',
  entityId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const rows = await loadSnapshotCollection<Record<string, unknown>>(organizationId, collectionName);
  let changed = false;
  const next = rows.map((row) => {
    if (row.id === entityId) {
      changed = true;
      return { ...row, ...patch };
    }
    return row;
  });
  if (changed) {
    await saveSnapshotCollection(organizationId, collectionName, next);
    notifyLocalSnapshotsUpdated(organizationId, [collectionName]);
  }
}

async function executeSyncItem(
  item: SyncQueueItem,
  settings: OrganizationSettings | null,
): Promise<void> {
  const p = item.payload || {};
  const orgId = item.organizationId;

  switch (item.operationType) {
    case 'CREATE_PRODUCT': {
      const preAllocatedId = String(p.preAllocatedId || '');
      if (preAllocatedId && (await docExists('products', preAllocatedId))) {
        return; // Idempotent already-synced
      }
      const productData = p.product as Omit<Product, 'id' | 'createdAt' | 'updatedAt' | 'lastMovementId'>;
      const autoGeneratedCode = Boolean(p.autoGeneratedCode);
      const categoryCode = String(p.categoryCode || 'GEN');

      try {
        await createProductRecord({
          preAllocatedId,
          product: productData,
          openingStockQty: Number(p.openingStockQty || 0),
          warehouseId: String(p.warehouseId || ''),
          actorUid: String(p.actorUid || item.actorUid),
          actorName: String(p.actorName || item.actorName),
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (autoGeneratedCode && msg.startsWith('Duplicate ')) {
          // Another user generated the exact same SKU/code while offline -> re-allocate safely
          const freshCode = await generateUniqueProductCode(orgId, settings, categoryCode);
          const oldCode = String(productData.productCode || '').trim().toUpperCase();
          const oldSku = String(productData.sku || '').trim().toUpperCase();
          const updatedProd: typeof productData = {
            ...productData,
            productCode: freshCode,
            sku: oldSku === oldCode ? freshCode : productData.sku,
            barcode:
              String(productData.barcode || '').trim().toUpperCase() === oldCode
                ? freshCode
                : productData.barcode,
          };
          await createProductRecord({
            preAllocatedId,
            product: updatedProd,
            openingStockQty: Number(p.openingStockQty || 0),
            warehouseId: String(p.warehouseId || ''),
            actorUid: String(p.actorUid || item.actorUid),
            actorName: String(p.actorName || item.actorName),
          });
          await patchLocalSnapshotField(orgId, 'products', preAllocatedId, {
            productCode: updatedProd.productCode,
            sku: updatedProd.sku,
            barcode: updatedProd.barcode,
          });
        } else {
          throw err;
        }
      }
      return;
    }

    case 'UPDATE_PRODUCT': {
      await updateProductDetails({
        productId: String(p.productId),
        organizationId: orgId,
        updates: (p.updates || {}) as Parameters<typeof updateProductDetails>[0]['updates'],
        actorUid: String(p.actorUid || item.actorUid),
        actorName: String(p.actorName || item.actorName),
      });
      return;
    }

    case 'RECORD_MOVEMENT': {
      const movId = String(p.preAllocatedId || '');
      if (movId && (await docExists('inventoryMovements', movId))) {
        return;
      }
      await recordInventoryMovement(p as unknown as Parameters<typeof recordInventoryMovement>[0]);
      return;
    }

    case 'SAVE_STOCK_COUNT_DRAFT': {
      await saveStockCountDraft(p as unknown as Parameters<typeof saveStockCountDraft>[0]);
      return;
    }

    case 'COMPLETE_STOCK_COUNT': {
      const countId = String(p.preAllocatedId || p.existingCountId || '');
      if (countId) {
        const snap = await getDoc(doc(db, 'stockCounts', countId));
        if (snap.exists() && snap.data()?.status === 'completed') {
          return;
        }
      }
      await completeStockCount(p as unknown as Parameters<typeof completeStockCount>[0]);
      return;
    }

    case 'CREATE_CATEGORY': {
      const catId = String(p.categoryId || '');
      if (catId && (await docExists('categories', catId))) return;
      const data = (p.data || {}) as Partial<Category>;
      await setDoc(doc(db, 'categories', catId), {
        id: catId,
        organizationId: orgId,
        ...data,
        productCount: 0,
        createdBy: String(p.actorUid || item.actorUid),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        organizationId: orgId,
        action: 'CATEGORY_CREATED',
        entityType: 'category',
        entityId: catId,
        summary: `Created category "${data.name || catId}" (${data.code || ''}).`,
        actorUid: String(p.actorUid || item.actorUid),
        actorName: String(p.actorName || item.actorName),
      });
      return;
    }

    case 'UPDATE_CATEGORY': {
      const catId = String(p.categoryId || '');
      const data = (p.data || {}) as Record<string, unknown>;
      await updateDoc(doc(db, 'categories', catId), {
        ...data,
        updatedAt: serverTimestamp(),
      });
      return;
    }

    case 'CREATE_CUSTOMER': {
      const custId = String(p.customerId || '');
      if (custId && (await docExists('customers', custId))) return;
      const data = (p.data || {}) as Record<string, unknown>;
      await setDoc(doc(db, 'customers', custId), {
        ...data,
        id: custId,
        organizationId: orgId,
        totalPurchases: 0,
        outstandingBalance: 0,
        createdBy: String(p.actorUid || item.actorUid),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        organizationId: orgId,
        action: 'CUSTOMER_CREATED',
        entityType: 'customer',
        entityId: custId,
        summary: `Registered customer "${String(data.name || custId)}".`,
        actorUid: String(p.actorUid || item.actorUid),
        actorName: String(p.actorName || item.actorName),
      });
      return;
    }

    case 'UPDATE_CUSTOMER': {
      const custId = String(p.customerId || '');
      const data = (p.data || {}) as Record<string, unknown>;
      await updateDoc(doc(db, 'customers', custId), {
        ...data,
        updatedAt: serverTimestamp(),
      });
      return;
    }

    case 'CREATE_SUPPLIER': {
      const supId = String(p.supplierId || '');
      if (supId && (await docExists('suppliers', supId))) return;
      const data = (p.data || {}) as Partial<Supplier>;
      await setDoc(doc(db, 'suppliers', supId), {
        ...data,
        id: supId,
        organizationId: orgId,
        totalPurchaseValue: 0,
        outstandingBalance: 0,
        createdBy: String(p.actorUid || item.actorUid),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        organizationId: orgId,
        action: 'SUPPLIER_CREATED',
        entityType: 'supplier',
        entityId: supId,
        summary: `Registered supplier "${data.name || supId}".`,
        actorUid: String(p.actorUid || item.actorUid),
        actorName: String(p.actorName || item.actorName),
      });
      return;
    }

    case 'UPDATE_SUPPLIER': {
      const supId = String(p.supplierId || '');
      const data = (p.data || {}) as Record<string, unknown>;
      await updateDoc(doc(db, 'suppliers', supId), {
        ...data,
        updatedAt: serverTimestamp(),
      });
      return;
    }

    case 'LINK_SUPPLIER_PRODUCT': {
      const linkId = String(p.linkId || '');
      await setDoc(doc(db, 'supplierProducts', linkId), {
        id: linkId,
        organizationId: orgId,
        supplierId: p.supplierId,
        productId: p.productId,
        supplierSku: p.supplierSku || '',
        lastCost: Number(p.lastCost || 0),
        leadTimeDays: Number(p.leadTimeDays || 0),
        isPreferred: Boolean(p.isPreferred),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (p.isPreferred) {
        await updateDoc(doc(db, 'products', String(p.productId)), {
          preferredSupplierId: p.supplierId,
          preferredSupplierName: p.supplierName || '',
          updatedAt: serverTimestamp(),
        });
      }
      return;
    }

    case 'UNLINK_SUPPLIER_PRODUCT': {
      const linkId = String(p.linkId || '');
      if (linkId) {
        await deleteDoc(doc(db, 'supplierProducts', linkId));
      }
      return;
    }

    case 'CREATE_QUOTATION': {
      const qtnId = String(p.preAllocatedId || '');
      if (qtnId && (await docExists('quotations', qtnId))) return;
      await createOrUpdateQuotation(p as unknown as Parameters<typeof createOrUpdateQuotation>[0]);
      return;
    }

    case 'UPDATE_QUOTATION': {
      await createOrUpdateQuotation(p as unknown as Parameters<typeof createOrUpdateQuotation>[0]);
      return;
    }

    case 'UPDATE_QUOTATION_STATUS': {
      await updateQuotationStatus(p as unknown as Parameters<typeof updateQuotationStatus>[0]);
      return;
    }

    case 'CREATE_SALES_ORDER': {
      const soId = String(p.preAllocatedId || '');
      if (soId && (await docExists('salesOrders', soId))) return;
      await createOrUpdateSalesOrder(p as unknown as Parameters<typeof createOrUpdateSalesOrder>[0]);
      return;
    }

    case 'UPDATE_SALES_ORDER': {
      await createOrUpdateSalesOrder(p as unknown as Parameters<typeof createOrUpdateSalesOrder>[0]);
      return;
    }

    case 'UPDATE_SALES_ORDER_STATUS': {
      await updateSalesOrderStatus(p as unknown as Parameters<typeof updateSalesOrderStatus>[0]);
      return;
    }

    case 'CREATE_INVOICE': {
      const invId = String(p.preAllocatedId || '');
      if (invId && (await docExists('invoices', invId))) return;
      await createSalesInvoice(p as unknown as Parameters<typeof createSalesInvoice>[0]);
      return;
    }

    case 'RECORD_CUSTOMER_PAYMENT': {
      const payId = String(p.preAllocatedId || '');
      if (payId && (await docExists('customerPayments', payId))) return;
      await recordCustomerPayment(p as unknown as Parameters<typeof recordCustomerPayment>[0]);
      return;
    }

    case 'PROCESS_SALES_RETURN': {
      const retId = String(p.preAllocatedId || '');
      if (retId && (await docExists('salesReturns', retId))) return;
      await processSalesReturn(p as unknown as Parameters<typeof processSalesReturn>[0]);
      return;
    }

    case 'CREATE_PURCHASE_ORDER': {
      const poId = String(p.preAllocatedId || '');
      if (poId && (await docExists('purchaseOrders', poId))) return;
      await createOrUpdatePurchaseOrder(p as unknown as Parameters<typeof createOrUpdatePurchaseOrder>[0]);
      return;
    }

    case 'UPDATE_PURCHASE_ORDER': {
      await createOrUpdatePurchaseOrder(p as unknown as Parameters<typeof createOrUpdatePurchaseOrder>[0]);
      return;
    }

    case 'UPDATE_PURCHASE_ORDER_STATUS': {
      await updatePurchaseOrderStatus(p as unknown as Parameters<typeof updatePurchaseOrderStatus>[0]);
      return;
    }

    case 'RECEIVE_PURCHASE_ORDER': {
      const grnId = String(p.preAllocatedReceiptId || '');
      if (grnId && (await docExists('purchaseReceipts', grnId))) return;
      await receivePurchaseOrder(p as unknown as Parameters<typeof receivePurchaseOrder>[0]);
      return;
    }

    case 'CREATE_SUPPLIER_BILL': {
      const billId = String(p.preAllocatedId || '');
      if (billId && (await docExists('supplierBills', billId))) return;
      await createSupplierBill(p as unknown as Parameters<typeof createSupplierBill>[0]);
      return;
    }

    case 'RECORD_SUPPLIER_PAYMENT': {
      const payId = String(p.preAllocatedId || '');
      if (payId && (await docExists('supplierPayments', payId))) return;
      await recordSupplierPayment(p as unknown as Parameters<typeof recordSupplierPayment>[0]);
      return;
    }

    case 'UPLOAD_MEDIA': {
      const mediaId = String(p.mediaId || '');
      const localUri = String(p.localUri || '');
      const pending = await getPendingMedia(mediaId);
      if (!pending) return;

      const file = new File([pending.blob], pending.filename, { type: pending.contentType });
      const uploaded = await uploadManagedImage({
        file,
        organizationId: pending.organizationId,
        entityType: pending.entityType,
        entityId: pending.entityId,
        replaceAssetId: pending.replaceAssetId,
        replaceStoragePath: pending.replaceStoragePath,
      });

      const targetCollectionMap: Record<MediaEntityType, string> = {
        products: 'products',
        categories: 'categories',
        suppliers: 'suppliers',
        business: 'organizations',
        users: 'users',
      };
      const targetCol = targetCollectionMap[pending.entityType];
      const fieldUpdates =
        pending.entityType === 'suppliers' || pending.entityType === 'business'
          ? { logoStoragePath: uploaded.asset.storagePath, logoAssetId: uploaded.asset.id }
          : pending.entityType === 'users'
            ? { avatarStoragePath: uploaded.asset.storagePath, avatarAssetId: uploaded.asset.id }
            : { imageStoragePath: uploaded.asset.storagePath, imageAssetId: uploaded.asset.id };

      if (await docExists(targetCol, pending.entityId)) {
        await updateDoc(doc(db, targetCol, pending.entityId), {
          ...fieldUpdates,
          updatedAt: serverTimestamp(),
        });
      }

      if (
        pending.entityType === 'products' ||
        pending.entityType === 'categories' ||
        pending.entityType === 'suppliers'
      ) {
        await patchLocalSnapshotField(
          pending.organizationId,
          pending.entityType,
          pending.entityId,
          fieldUpdates,
        );
      }

      // Clean up local pending blob and update any remaining failed queue references
      await deletePendingMedia(mediaId);
      if (localUri) {
        const remaining = await listSyncQueue(pending.organizationId);
        for (const rem of remaining) {
          if (rem.id === item.id) continue;
          const str = JSON.stringify(rem.payload || {});
          if (str.includes(localUri)) {
            const patchedPayload = JSON.parse(
              str.replaceAll(localUri, uploaded.asset.storagePath),
            ) as Record<string, unknown>;
            await updateSyncQueueItem(rem.id, { payload: patchedPayload });
          }
        }
      }
      return;
    }

    case 'DELETE_MEDIA': {
      await deleteManagedImage({
        storagePath: String(p.storagePath || ''),
        assetId: p.assetId ? String(p.assetId) : undefined,
        organizationId: orgId,
      });
      return;
    }
  }
}

export async function runSync(params: {
  organizationId: string;
  settings: OrganizationSettings | null;
  forceRetryFailed?: boolean;
}): Promise<SyncRunResult> {
  if (!params.organizationId) {
    return { syncedCount: 0, failedCount: 0, skippedCount: 0, authRequired: false };
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { syncedCount: 0, failedCount: 0, skippedCount: 0, authRequired: false };
  }
  if (inflightSync) {
    return inflightSync;
  }

  inflightSync = (async () => {
    const user = auth.currentUser;
    if (!user) {
      setEngineState({
        status: 'failed',
        authRequired: true,
        lastError: 'Sign in required before syncing pending offline changes.',
      });
      return {
        syncedCount: 0,
        failedCount: 0,
        skippedCount: 0,
        authRequired: true,
        lastError: 'Sign in required before syncing pending offline changes.',
      };
    }

    try {
      await user.getIdToken(false);
    } catch (err) {
      if (isAuthTokenError(err)) {
        const msg = 'Your session expired while offline. Please sign in again to synchronize.';
        setEngineState({ status: 'failed', authRequired: true, lastError: msg });
        return { syncedCount: 0, failedCount: 0, skippedCount: 0, authRequired: true, lastError: msg };
      }
    }

    const allItems = await listSyncQueue(params.organizationId);
    const now = Date.now();
    const eligible = allItems.filter((item) => {
      if (item.status === 'failed' && !params.forceRetryFailed) return false;
      if (!params.forceRetryFailed && item.nextRetryAt > now) return false;
      return true;
    });

    if (eligible.length === 0) {
      const remainingFailed = allItems.filter((i) => i.status === 'failed').length;
      setEngineState({
        status: remainingFailed > 0 ? 'failed' : allItems.length === 0 ? 'completed' : 'idle',
        authRequired: false,
      });
      return { syncedCount: 0, failedCount: remainingFailed, skippedCount: allItems.length - eligible.length, authRequired: false };
    }

    setEngineState({
      status: 'syncing',
      authRequired: false,
      lastError: undefined,
      currentSummary: eligible[0]?.summary,
    });

    // Critical Phase ordering:
    // Phase 1: All entity/inventory/sales/purchase operations in strict FIFO order
    // Phase 2: Media uploads and deletions (so newly created entities already exist in Firestore)
    const phase1 = eligible.filter(
      (i) => i.operationType !== 'UPLOAD_MEDIA' && i.operationType !== 'DELETE_MEDIA',
    );
    const phase2 = eligible.filter(
      (i) => i.operationType === 'UPLOAD_MEDIA' || i.operationType === 'DELETE_MEDIA',
    );
    const ordered = [...phase1, ...phase2];

    let syncedCount = 0;
    let failedCount = 0;
    let lastError: string | undefined;
    let authRequired = false;

    for (const item of ordered) {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        break;
      }

      setEngineState({ currentSummary: item.summary });
      await updateSyncQueueItem(item.id, { status: 'syncing' });

      try {
        await executeSyncItem(item, params.settings);
        await removeSyncQueueItem(item.id);
        syncedCount += 1;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Synchronization error occurred.';
        lastError = message;

        if (isAuthTokenError(err)) {
          authRequired = true;
          await updateSyncQueueItem(item.id, {
            status: 'failed',
            lastError: 'Session expired. Sign in again and retry synchronization.',
          });
          failedCount += 1;
          break;
        }

        if (isOfflineLikeError(err)) {
          await updateSyncQueueItem(item.id, {
            status: 'pending',
            attempts: item.attempts + 1,
            nextRetryAt: Date.now() + Math.min(300_000, 3_000 * Math.pow(2, item.attempts)),
            lastError: 'Connection interrupted during sync. Will retry automatically.',
          });
          break;
        }

        if (isPermanentBusinessOrAuthError(err)) {
          failedCount += 1;
          await updateSyncQueueItem(item.id, {
            status: 'failed',
            attempts: item.attempts + 1,
            lastError: message,
          });
        } else {
          const nextAttempts = item.attempts + 1;
          const exhausted = nextAttempts >= 5;
          if (exhausted) failedCount += 1;
          await updateSyncQueueItem(item.id, {
            status: exhausted ? 'failed' : 'pending',
            attempts: nextAttempts,
            nextRetryAt: Date.now() + Math.min(300_000, 3_000 * Math.pow(2, nextAttempts)),
            lastError: message,
          });
        }
      }
    }

    const postQueue = await listSyncQueue(params.organizationId);
    const totalFailed = postQueue.filter((i) => i.status === 'failed').length;
    const totalRemaining = postQueue.length;

    if (authRequired) {
      setEngineState({
        status: 'failed',
        authRequired: true,
        lastError: 'Session expired. Sign in to resume sync.',
        currentSummary: undefined,
      });
    } else if (totalFailed > 0) {
      setEngineState({
        status: 'failed',
        authRequired: false,
        lastError: lastError || `${totalFailed} queued change(s) need attention.`,
        currentSummary: undefined,
      });
    } else if (totalRemaining === 0) {
      setEngineState({
        status: 'completed',
        authRequired: false,
        lastSyncedAt: Date.now(),
        lastError: undefined,
        currentSummary: undefined,
      });
    } else {
      setEngineState({
        status: 'idle',
        authRequired: false,
        lastError,
        currentSummary: undefined,
      });
    }

    return {
      syncedCount,
      failedCount: Math.max(failedCount, totalFailed),
      skippedCount: allItems.length - eligible.length,
      authRequired,
      lastError,
    };
  })();

  try {
    return await inflightSync;
  } finally {
    inflightSync = null;
  }
}

export async function retryFailedSyncItems(
  organizationId: string,
  settings: OrganizationSettings | null,
): Promise<SyncRunResult> {
  const items = await listSyncQueue(organizationId);
  for (const item of items) {
    if (item.status === 'failed') {
      await updateSyncQueueItem(item.id, {
        status: 'pending',
        nextRetryAt: Date.now(),
      });
    }
  }
  return runSync({ organizationId, settings, forceRetryFailed: true });
}

export async function discardFailedSyncItem(id: string): Promise<void> {
  await removeSyncQueueItem(id);
}
