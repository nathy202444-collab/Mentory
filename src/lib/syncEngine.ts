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
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, isOfflineLikeError } from './firebase';
import {
  createOrUpdatePurchaseOrder,
  createOrUpdateQuotation,
  createOrUpdateSalesOrder,
  createProductRecord,
  createSalesInvoice,
  createSupplierBill,
  generateUniqueProductCode,
  makeEntityId,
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
import {
  checkStorageObjectsExist,
  deleteManagedImage,
  uploadManagedImage,
} from './storageClient';
import { toMillisSafe } from './backupTypes';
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

const IMMUTABLE_CLOUD_COLLECTIONS = new Set<SyncCollectionName>([
  'inventoryMovements',
  'purchaseReceipts',
  'supplierPayments',
  'customerPayments',
  'salesReturns',
  'auditLogs',
]);

const CREATE_ONLY_TIMESTAMP_COLLECTIONS = new Set<SyncCollectionName>([
  'inventoryMovements',
  'purchaseReceipts',
  'supplierPayments',
  'customerPayments',
  'salesReturns',
  'notifications',
  'auditLogs',
]);

const NATURAL_NUMBER_FIELDS: Partial<Record<SyncCollectionName, string>> = {
  quotations: 'quoteNumber',
  salesOrders: 'orderNumber',
  invoices: 'invoiceNumber',
  customerPayments: 'receiptNumber',
  salesReturns: 'returnNumber',
  purchaseOrders: 'orderNumber',
  purchaseReceipts: 'receiptNumber',
  supplierBills: 'billNumber',
  supplierPayments: 'paymentNumber',
};

export interface CloudReconcileDecision {
  action: 'create' | 'update' | 'skip_immutable' | 'skip_cloud_newer' | 'skip_conflict';
  reason: string;
}

export function decideCloudReconciliation(params: {
  collectionName: SyncCollectionName;
  localRec: Record<string, unknown>;
  cloudRec: Record<string, unknown> | null;
  conflictStrategy: 'skip_conflicts' | 'keep_newer' | 'overwrite_cloud';
}): CloudReconcileDecision {
  const { collectionName, localRec, cloudRec, conflictStrategy } = params;
  if (!cloudRec) {
    return { action: 'create', reason: 'Document does not exist in Firestore yet.' };
  }
  if (IMMUTABLE_CLOUD_COLLECTIONS.has(collectionName)) {
    return {
      action: 'skip_immutable',
      reason: `Immutable ${collectionName} record already exists in Firestore.`,
    };
  }
  if (collectionName === 'stockCounts' && cloudRec.status === 'completed') {
    return {
      action: 'skip_immutable',
      reason: 'Completed stock count cannot be modified in Firestore.',
    };
  }
  if (collectionName === 'notifications') {
    return {
      action: 'skip_conflict',
      reason: 'Notification already exists in Firestore.',
    };
  }
  if (conflictStrategy === 'skip_conflicts') {
    return {
      action: 'skip_conflict',
      reason: 'Skipped existing Firestore document per conflict policy.',
    };
  }
  if (conflictStrategy === 'keep_newer') {
    const localMs = toMillisSafe(localRec.updatedAt) || toMillisSafe(localRec.createdAt);
    const cloudMs = toMillisSafe(cloudRec.updatedAt) || toMillisSafe(cloudRec.createdAt);
    if (cloudMs >= localMs) {
      return {
        action: 'skip_cloud_newer',
        reason: 'Firestore document has newer or equal timestamp.',
      };
    }
  }
  return {
    action: 'update',
    reason: 'Backup record is newer or overwrite strategy requested.',
  };
}

function sanitizeRecordForFirestoreCreate(
  collectionName: SyncCollectionName,
  raw: Record<string, unknown>,
  orgId: string,
  actorUid: string,
): Record<string, unknown> {
  const rec: Record<string, unknown> = { ...raw, organizationId: orgId };

  rec.createdAt = serverTimestamp();
  if (!CREATE_ONLY_TIMESTAMP_COLLECTIONS.has(collectionName)) {
    rec.updatedAt = serverTimestamp();
  } else {
    delete rec.updatedAt;
  }

  if (collectionName === 'inventoryMovements' || collectionName === 'auditLogs') {
    rec.actorUid = actorUid;
  } else if (collectionName === 'invoices') {
    rec.salespersonUid = actorUid;
  } else if (collectionName === 'purchaseReceipts') {
    rec.receivedBy = actorUid;
  } else if (collectionName === 'supplierPayments') {
    rec.paidBy = actorUid;
  } else if (collectionName === 'customerPayments') {
    rec.recordedBy = actorUid;
  } else if (collectionName === 'salesReturns') {
    rec.processedBy = actorUid;
  } else if (collectionName !== 'supplierProducts' && collectionName !== 'notifications') {
    rec.createdBy = actorUid;
  }

  if (collectionName === 'products') {
    const allowed = new Set([
      'id', 'organizationId', 'name', 'brand', 'categoryId', 'categoryName',
      'subcategory', 'mpn', 'sku', 'productCode', 'barcode', 'description',
      'specifications', 'unit', 'compatibilities', 'purchaseCost', 'sellingPrice',
      'wholesalePrice', 'customerPricing', 'costHistory', 'stockQty', 'reservedQty',
      'reorderLevel', 'preferredSupplierId', 'preferredSupplierName',
      'defaultWarehouseId', 'warehouseStocks', 'binLocation',
      'imageStoragePath', 'imageAssetId', 'lastMovementId', 'status',
      'createdBy', 'updatedBy', 'createdAt', 'updatedAt',
    ]);
    for (const k of Object.keys(rec)) {
      if (!allowed.has(k)) delete rec[k];
    }
  } else if (collectionName === 'inventoryMovements') {
    const allowed = new Set([
      'id', 'organizationId', 'productId', 'productName', 'sku',
      'warehouseId', 'targetWarehouseId', 'movementType', 'quantityDelta',
      'balanceAfter', 'unitCost', 'referenceType', 'referenceId',
      'referenceNumber', 'reason', 'actorUid', 'actorName', 'createdAt',
    ]);
    for (const k of Object.keys(rec)) {
      if (!allowed.has(k)) delete rec[k];
    }
  } else if (collectionName === 'invoices') {
    const allowed = new Set([
      'id', 'organizationId', 'invoiceNumber', 'salesOrderId', 'customerId',
      'customerName', 'items', 'subtotal', 'discountTotal', 'taxTotal',
      'totalAmount', 'totalCostBasis', 'paidAmount', 'paymentMethod',
      'paymentStatus', 'salespersonUid', 'salespersonName', 'stockDeducted',
      'notes', 'createdAt', 'updatedAt',
    ]);
    for (const k of Object.keys(rec)) {
      if (!allowed.has(k)) delete rec[k];
    }
  } else if (collectionName === 'auditLogs') {
    const allowed = new Set([
      'id', 'organizationId', 'action', 'entityType', 'entityId',
      'summary', 'actorUid', 'actorName', 'createdAt',
    ]);
    for (const k of Object.keys(rec)) {
      if (!allowed.has(k)) delete rec[k];
    }
  }

  return rec;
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

    case 'RESTORE_RECORD': {
      const collectionName = String(p.collectionName || '') as SyncCollectionName;
      const records = Array.isArray(p.records)
        ? (p.records as Array<Record<string, unknown>>)
        : [];
      const conflictStrategy =
        (p.conflictStrategy as 'skip_conflicts' | 'keep_newer' | 'overwrite_cloud') ||
        'keep_newer';
      const actorUid = auth.currentUser?.uid || item.actorUid;
      if (!collectionName || records.length === 0) return;

      const numberField = NATURAL_NUMBER_FIELDS[collectionName];

      for (const rawRec of records) {
        const docId = String(rawRec.id || '').trim();
        if (!docId) continue;

        const docRef = doc(db, collectionName, docId);
        const existingSnap = await getDoc(docRef);
        const cloudRec = existingSnap.exists()
          ? (existingSnap.data() as Record<string, unknown>)
          : null;

        const decision = decideCloudReconciliation({
          collectionName,
          localRec: rawRec,
          cloudRec,
          conflictStrategy,
        });

        if (
          decision.action === 'skip_immutable' ||
          decision.action === 'skip_cloud_newer' ||
          decision.action === 'skip_conflict'
        ) {
          continue;
        }

        if (decision.action === 'create') {
          // Check duplicate document number in Firestore before creating transactional records
          if (numberField && rawRec[numberField]) {
            const dupSnap = await getDocs(
              query(
                collection(db, collectionName),
                where('organizationId', '==', orgId),
                where(numberField, '==', rawRec[numberField]),
                limit(1),
              ),
            );
            if (!dupSnap.empty) {
              continue;
            }
          }

          const createPayload = sanitizeRecordForFirestoreCreate(
            collectionName,
            rawRec,
            orgId,
            actorUid,
          );

          // Special Firestore rule compliance for products with non-zero opening/restored stock
          if (collectionName === 'products') {
            const stockQty = Number(createPayload.stockQty || 0);
            const reservedQty = Number(createPayload.reservedQty || 0);
            if (stockQty !== 0 || reservedQty !== 0) {
              const movId =
                typeof createPayload.lastMovementId === 'string' && createPayload.lastMovementId
                  ? createPayload.lastMovementId
                  : makeEntityId('mov');
              const movExists = await docExists('inventoryMovements', movId);
              if (!movExists) {
                const batch = writeBatch(db);
                const warehouseId = String(createPayload.defaultWarehouseId || 'wh_default');
                createPayload.lastMovementId = movId;
                batch.set(doc(db, 'inventoryMovements', movId), {
                  id: movId,
                  organizationId: orgId,
                  productId: docId,
                  productName: String(createPayload.name || ''),
                  sku: String(createPayload.sku || ''),
                  warehouseId,
                  movementType: 'opening_balance',
                  quantityDelta: stockQty,
                  balanceAfter: stockQty,
                  unitCost: Number(createPayload.purchaseCost || 0),
                  reason: 'Restored from local offline backup',
                  actorUid,
                  actorName: item.actorName || 'Administrator',
                  createdAt: serverTimestamp(),
                });
                batch.set(docRef, createPayload);
                await batch.commit();
                continue;
              }
            }
          }

          await setDoc(docRef, createPayload);
          continue;
        }

        if (decision.action === 'update' && cloudRec) {
          const updatePayload = sanitizeRecordForFirestoreCreate(
            collectionName,
            rawRec,
            orgId,
            actorUid,
          );
          // Preserve immutable cloud creation identity
          if (cloudRec.createdAt !== undefined) updatePayload.createdAt = cloudRec.createdAt;
          if (cloudRec.createdBy !== undefined) updatePayload.createdBy = cloudRec.createdBy;
          if (cloudRec.salespersonUid !== undefined) {
            updatePayload.salespersonUid = cloudRec.salespersonUid;
          }

          if (collectionName === 'products') {
            // Firestore rules forbid mixing stock keys with metadata updates
            const metadataOnly = { ...updatePayload };
            delete metadataOnly.stockQty;
            delete metadataOnly.reservedQty;
            delete metadataOnly.warehouseStocks;
            delete metadataOnly.lastMovementId;
            await updateDoc(docRef, metadataOnly);
          } else {
            await updateDoc(docRef, updatePayload);
          }
        }
      }
      return;
    }

    case 'RESTORE_MEDIA': {
      const mediaId = String(p.mediaId || '');
      const targetStoragePath = String(p.targetStoragePath || '');
      if (!targetStoragePath) {
        if (mediaId) await deletePendingMedia(mediaId);
        return;
      }

      const existence = await checkStorageObjectsExist([targetStoragePath]);
      if (existence[targetStoragePath]) {
        // Object already exists in Supabase Storage — skip duplicate upload
        if (mediaId) await deletePendingMedia(mediaId);
        return;
      }

      const pending = mediaId ? await getPendingMedia(mediaId) : null;
      if (!pending || !pending.blob || pending.blob.size === 0) return;

      const file = new File([pending.blob], pending.filename, { type: pending.contentType });
      const uploaded = await uploadManagedImage({
        file,
        organizationId: pending.organizationId,
        entityType: pending.entityType,
        entityId: pending.entityId,
        targetStoragePath,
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

      if (mediaId) await deletePendingMedia(mediaId);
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
    // Phase 1: All entity/inventory/sales/purchase/restore operations in strict FIFO order
    // Phase 2: Media uploads, restoration uploads, and deletions (so entities already exist in Firestore)
    const phase1 = eligible.filter(
      (i) =>
        i.operationType !== 'UPLOAD_MEDIA' &&
        i.operationType !== 'RESTORE_MEDIA' &&
        i.operationType !== 'DELETE_MEDIA',
    );
    const phase2 = eligible.filter(
      (i) =>
        i.operationType === 'UPLOAD_MEDIA' ||
        i.operationType === 'RESTORE_MEDIA' ||
        i.operationType === 'DELETE_MEDIA',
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
