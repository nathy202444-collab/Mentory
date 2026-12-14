import { doc, serverTimestamp, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';
import { db, handleFirestoreError, isOfflineLikeError, OperationType } from './firebase';
import { formatProductCode } from './formatters';
import {
  computeInvoiceBalanceDue,
  computeInvoiceReturnedTotal,
  createOrUpdatePurchaseOrder,
  createOrUpdateQuotation,
  createOrUpdateSalesOrder,
  createProductRecord,
  createSalesInvoice,
  createSupplierBill,
  formatDocumentNumber,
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
  allocateLocalSequence,
  enqueueSyncOperation,
  loadSnapshotCollection,
  saveSnapshotCollection,
  serializeForIndexedDb,
  type SyncCollectionName,
  type SyncEntityRef,
  type SyncOperationType,
} from './offlineDb';
import type {
  AuditLog,
  Category,
  Customer,
  CustomerPayment,
  InventoryMovement,
  Invoice,
  InvoiceItem,
  MovementType,
  OrganizationSettings,
  Product,
  PurchaseOrder,
  PurchaseReceipt,
  Quotation,
  SalesOrder,
  SalesReturn,
  StockCount,
  Supplier,
  SupplierBill,
  SupplierPayment,
  SupplierProduct,
} from '../types/mentory';

type LocalSnapshotListener = (organizationId: string, collections: SyncCollectionName[]) => void;

const snapshotListeners = new Set<LocalSnapshotListener>();

export function subscribeLocalSnapshotsUpdated(cb: LocalSnapshotListener): () => void {
  snapshotListeners.add(cb);
  return () => {
    snapshotListeners.delete(cb);
  };
}

export function notifyLocalSnapshotsUpdated(
  organizationId: string,
  collections: SyncCollectionName[],
): void {
  for (const cb of snapshotListeners) {
    try {
      cb(organizationId, collections);
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function isDeviceOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

async function patchSnapshot<T>(
  organizationId: string,
  collectionName: SyncCollectionName,
  updater: (items: T[]) => T[],
): Promise<T[]> {
  const existing = await loadSnapshotCollection<T>(organizationId, collectionName);
  const next = updater(existing);
  await saveSnapshotCollection(organizationId, collectionName, next);
  return next;
}

function nowIso(): string {
  return new Date().toISOString();
}

function resolveLocalWarehouseStockState(
  product: Product,
  warehouseId: string,
): { warehouseStocks: Record<string, number>; currentWhQty: number } {
  const currentTotal = Number(product.stockQty || 0);
  const warehouseStocks: Record<string, number> = { ...(product.warehouseStocks || {}) };
  const hasWhMap = Object.keys(warehouseStocks).length > 0;
  if (!hasWhMap && currentTotal !== 0) {
    const legacyWh = product.defaultWarehouseId || warehouseId;
    warehouseStocks[legacyWh] = currentTotal;
  }
  const currentWhQty = Number(warehouseStocks[warehouseId] ?? 0);
  return { warehouseStocks, currentWhQty };
}

async function appendLocalAuditLog(params: {
  organizationId: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const entry: AuditLog = {
    id: makeEntityId('aud'),
    organizationId: params.organizationId,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId,
    summary: params.summary,
    actorUid: params.actorUid,
    actorName: params.actorName,
    createdAt: nowIso(),
  };
  await patchSnapshot<AuditLog>(params.organizationId, 'auditLogs', (rows) => [entry, ...rows].slice(0, 300));
}

async function queueOfflineMutation(params: {
  organizationId: string;
  actorUid: string;
  actorName: string;
  operationType: SyncOperationType;
  summary: string;
  entityRefs: SyncEntityRef[];
  payload: Record<string, unknown>;
  idempotencyKey?: string;
  touchedCollections: SyncCollectionName[];
}): Promise<void> {
  const id = makeEntityId('sync');
  await enqueueSyncOperation({
    id,
    idempotencyKey: params.idempotencyKey || `${params.operationType}:${id}`,
    organizationId: params.organizationId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    operationType: params.operationType,
    summary: params.summary,
    entityRefs: params.entityRefs,
    payload: serializeForIndexedDb(params.payload),
  });
  notifyLocalSnapshotsUpdated(params.organizationId, params.touchedCollections);
}

// ---------------------------------------------------------------------------
// Offline-Safe Product Code Generation & Product CRUD
// ---------------------------------------------------------------------------

export async function generateProductCodeOfflineAware(
  organizationId: string,
  settings: Partial<Pick<OrganizationSettings, 'skuPrefix' | 'skuSeparator' | 'skuPadding'>> | null | undefined,
  categoryCode: string,
): Promise<{ code: string; offlineGenerated: boolean }> {
  if (isDeviceOnline()) {
    try {
      const code = await generateUniqueProductCode(organizationId, settings, categoryCode);
      return { code, offlineGenerated: false };
    } catch (err) {
      if (!isOfflineLikeError(err)) throw err;
    }
  }

  const prefix = settings?.skuPrefix || 'PRT';
  const separator = settings?.skuSeparator ?? '-';
  const padding = settings?.skuPadding ?? 6;
  const cleanCat = (categoryCode || 'GEN').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || 'GEN';
  const cleanPrefix = prefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'PRT';

  const localProducts = await loadSnapshotCollection<Product>(organizationId, 'products');
  const usedCodes = new Set<string>();
  let maxExistingNum = 0;
  const patternPrefix = `${cleanPrefix}${separator}${cleanCat}${separator}`;

  for (const p of localProducts) {
    const code = String(p.productCode || '').trim().toUpperCase();
    const sku = String(p.sku || '').trim().toUpperCase();
    if (code) usedCodes.add(code);
    if (sku) usedCodes.add(sku);
    for (const cand of [code, sku]) {
      if (cand.startsWith(patternPrefix)) {
        const tail = cand.slice(patternPrefix.length);
        if (/^\d+$/.test(tail)) {
          maxExistingNum = Math.max(maxExistingNum, Number(tail));
        }
      }
    }
  }

  for (let attempt = 0; attempt < 50; attempt += 1) {
    const seqNum = await allocateLocalSequence(organizationId, `PRD_${cleanCat}`);
    const candidateSeq = Math.max(seqNum, maxExistingNum + 1 + attempt);
    const candidate = formatProductCode(cleanPrefix, separator, cleanCat, candidateSeq, padding);
    if (!usedCodes.has(candidate.toUpperCase())) {
      return { code: candidate, offlineGenerated: true };
    }
  }

  const fallbackSeq = await allocateLocalSequence(organizationId, `PRD_${cleanCat}`);
  return {
    code: formatProductCode(cleanPrefix, separator, cleanCat, maxExistingNum + fallbackSeq + 100, padding),
    offlineGenerated: true,
  };
}

export async function createProductOfflineAware(params: {
  product: Omit<Product, 'id' | 'createdAt' | 'updatedAt' | 'lastMovementId'>;
  openingStockQty: number;
  warehouseId: string;
  actorUid: string;
  actorName: string;
  preAllocatedId?: string;
  autoGeneratedCode?: boolean;
  categoryCode?: string;
}): Promise<{ id: string; queued: boolean }> {
  if (isDeviceOnline()) {
    try {
      const id = await createProductRecord(params);
      return { id, queued: false };
    } catch (err) {
      if (!isOfflineLikeError(err)) throw err;
    }
  }

  const productId = params.preAllocatedId || makeEntityId('prd');
  const sku = params.product.sku.trim().toUpperCase();
  const productCode = params.product.productCode.trim().toUpperCase();
  if (!sku || !productCode) {
    throw new Error('SKU and Product Code are required.');
  }

  const existingProducts = await loadSnapshotCollection<Product>(params.product.organizationId, 'products');
  const skuClash = existingProducts.find((p) => p.sku.trim().toUpperCase() === sku);
  if (skuClash) {
    throw new Error(`Duplicate SKU "${sku}" already exists on product "${skuClash.name}".`);
  }
  const codeClash = existingProducts.find((p) => p.productCode.trim().toUpperCase() === productCode);
  if (codeClash) {
    throw new Error(`Duplicate Product Code "${productCode}" already exists on product "${codeClash.name}".`);
  }

  const openingQty = Math.max(0, Number(params.openingStockQty) || 0);
  const warehouseId = (params.warehouseId || params.product.defaultWarehouseId || '').trim();
  if (openingQty > 0 && !warehouseId) {
    throw new Error('Select a warehouse for the opening stock balance.');
  }

  const warehouseStocks: Record<string, number> = {};
  if (warehouseId) warehouseStocks[warehouseId] = openingQty;

  const ts = nowIso();
  const movementId = openingQty > 0 ? makeEntityId('mov') : undefined;
  const newProduct: Product = {
    ...params.product,
    id: productId,
    sku,
    productCode,
    stockQty: openingQty,
    reservedQty: 0,
    defaultWarehouseId: warehouseId,
    warehouseStocks,
    ...(movementId ? { lastMovementId: movementId } : {}),
    createdBy: params.actorUid,
    updatedBy: params.actorUid,
    createdAt: ts,
    updatedAt: ts,
  };

  await patchSnapshot<Product>(params.product.organizationId, 'products', (rows) => [
    newProduct,
    ...rows.filter((r) => r.id !== productId),
  ]);

  await patchSnapshot<Category>(params.product.organizationId, 'categories', (cats) =>
    cats.map((c) =>
      c.id === params.product.categoryId
        ? { ...c, productCount: Number(c.productCount || 0) + 1, updatedAt: ts }
        : c,
    ),
  );

  const touchedCollections: SyncCollectionName[] = ['products', 'categories', 'auditLogs'];
  if (openingQty > 0 && movementId) {
    const mov: InventoryMovement = {
      id: movementId,
      organizationId: params.product.organizationId,
      productId,
      productName: params.product.name,
      sku,
      warehouseId,
      movementType: 'opening_balance',
      quantityDelta: openingQty,
      balanceAfter: openingQty,
      unitCost: Math.max(0, Number(params.product.purchaseCost) || 0),
      referenceType: 'product_creation',
      referenceId: productId,
      referenceNumber: productCode,
      reason: 'Initial opening stock balance on product registration',
      actorUid: params.actorUid,
      actorName: params.actorName,
      createdAt: ts,
    };
    await patchSnapshot<InventoryMovement>(params.product.organizationId, 'inventoryMovements', (m) => [
      mov,
      ...m,
    ]);
    touchedCollections.push('inventoryMovements');
  }

  await appendLocalAuditLog({
    organizationId: params.product.organizationId,
    action: 'PRODUCT_CREATED',
    entityType: 'product',
    entityId: productId,
    summary: `Registered product "${params.product.name}" (${sku}) offline.`,
    actorUid: params.actorUid,
    actorName: params.actorName,
  });

  await queueOfflineMutation({
    organizationId: params.product.organizationId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    operationType: 'CREATE_PRODUCT',
    summary: `Create part "${params.product.name}" (${sku})`,
    entityRefs: [{ collection: 'products', id: productId }],
    idempotencyKey: `CREATE_PRODUCT:${productId}`,
    payload: {
      preAllocatedId: productId,
      product: params.product,
      openingStockQty: openingQty,
      warehouseId,
      actorUid: params.actorUid,
      actorName: params.actorName,
      autoGeneratedCode: Boolean(params.autoGeneratedCode),
      categoryCode: params.categoryCode || 'GEN',
    },
    touchedCollections,
  });

  return { id: productId, queued: true };
}

export async function updateProductOfflineAware(params: {
  productId: string;
  organizationId: string;
  updates: Partial<Omit<Product, 'wholesalePrice'>> & { wholesalePrice?: number | null };
  actorUid: string;
  actorName: string;
  auditAction?: string;
  auditSummary?: string;
}): Promise<{ queued: boolean }> {
  if (isDeviceOnline()) {
    try {
      await updateProductDetails(params);
      return { queued: false };
    } catch (err) {
      if (!isOfflineLikeError(err)) throw err;
    }
  }

  const existingProducts = await loadSnapshotCollection<Product>(params.organizationId, 'products');
  if (typeof params.updates.sku === 'string' && typeof params.updates.productCode === 'string') {
    const normSku = params.updates.sku.trim().toUpperCase();
    const normCode = params.updates.productCode.trim().toUpperCase();
    const skuClash = existingProducts.find(
      (p) => p.id !== params.productId && p.sku.trim().toUpperCase() === normSku,
    );
    if (skuClash) {
      throw new Error(`Duplicate SKU "${normSku}" already exists on product "${skuClash.name}".`);
    }
    const codeClash = existingProducts.find(
      (p) => p.id !== params.productId && p.productCode.trim().toUpperCase() === normCode,
    );
    if (codeClash) {
      throw new Error(`Duplicate Product Code "${normCode}" already exists on product "${codeClash.name}".`);
    }
  }

  const ts = nowIso();
  const safeUpdates: Record<string, unknown> = { ...params.updates };
  delete safeUpdates.stockQty;
  delete safeUpdates.reservedQty;
  delete safeUpdates.warehouseStocks;
  delete safeUpdates.lastMovementId;
  delete safeUpdates.createdAt;
  delete safeUpdates.createdBy;
  delete safeUpdates.id;
  delete safeUpdates.organizationId;

  await patchSnapshot<Product>(params.organizationId, 'products', (rows) =>
    rows.map((p) => {
      if (p.id !== params.productId) return p;
      const merged: Product = {
        ...p,
        ...(safeUpdates as Partial<Product>),
        updatedBy: params.actorUid,
        updatedAt: ts,
      };
      if (params.updates.wholesalePrice === null) {
        delete merged.wholesalePrice;
      }
      if (typeof merged.sku === 'string') merged.sku = merged.sku.trim().toUpperCase();
      if (typeof merged.productCode === 'string') {
        merged.productCode = merged.productCode.trim().toUpperCase();
      }
      return merged;
    }),
  );

  await appendLocalAuditLog({
    organizationId: params.organizationId,
    action: params.auditAction || 'PRODUCT_UPDATED',
    entityType: 'product',
    entityId: params.productId,
    summary: params.auditSummary || `Updated product "${params.updates.name || params.productId}" offline.`,
    actorUid: params.actorUid,
    actorName: params.actorName,
  });

  await queueOfflineMutation({
    organizationId: params.organizationId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    operationType: 'UPDATE_PRODUCT',
    summary: params.auditSummary || `Update part "${params.updates.name || params.productId}"`,
    entityRefs: [{ collection: 'products', id: params.productId }],
    payload: {
      productId: params.productId,
      organizationId: params.organizationId,
      updates: params.updates,
      actorUid: params.actorUid,
      actorName: params.actorName,
    },
    touchedCollections: ['products', 'auditLogs'],
  });

  return { queued: true };
}

export async function setProductStatusOfflineAware(params: {
  product: Product;
  organizationId: string;
  status: 'active' | 'archived';
  actorUid: string;
  actorName: string;
}): Promise<{ queued: boolean }> {
  if (isDeviceOnline()) {
    try {
      await updateDoc(doc(db, 'products', params.product.id), {
        status: params.status,
        updatedBy: params.actorUid,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        organizationId: params.organizationId,
        action: params.status === 'archived' ? 'PRODUCT_ARCHIVED' : 'PRODUCT_RESTORED',
        entityType: 'product',
        entityId: params.product.id,
        summary: `${params.status === 'archived' ? 'Archived' : 'Restored'} product "${params.product.name}" (${params.product.sku}).`,
        actorUid: params.actorUid,
        actorName: params.actorName,
      });
      return { queued: false };
    } catch (err) {
      if (!isOfflineLikeError(err)) throw err;
    }
  }

  return updateProductOfflineAware({
    productId: params.product.id,
    organizationId: params.organizationId,
    updates: { status: params.status },
    actorUid: params.actorUid,
    actorName: params.actorName,
    auditAction: params.status === 'archived' ? 'PRODUCT_ARCHIVED' : 'PRODUCT_RESTORED',
    auditSummary: `${params.status === 'archived' ? 'Archive' : 'Restore'} product "${params.product.name}" (${params.product.sku})`,
  });
}

// ---------------------------------------------------------------------------
// Inventory Movements & Stock Counts
// ---------------------------------------------------------------------------

export async function recordInventoryMovementOfflineAware(params: {
  organizationId: string;
  productId: string;
  warehouseId: string;
  targetWarehouseId?: string;
  movementType: MovementType;
  quantity: number;
  reason: string;
  referenceType?: string;
  referenceId?: string;
  referenceNumber?: string;
  allowNegativeStock: boolean;
  notifyLowStock?: boolean;
  actorUid: string;
  actorName: string;
}): Promise<{ queued: boolean }> {
  if (isDeviceOnline()) {
    try {
      await recordInventoryMovement(params);
      return { queued: false };
    } catch (err) {
      if (!isOfflineLikeError(err)) throw err;
    }
  }

  const qty = Math.abs(Number(params.quantity));
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error('Movement quantity must be greater than zero.');
  }

  const products = await loadSnapshotCollection<Product>(params.organizationId, 'products');
  const product = products.find((p) => p.id === params.productId);
  if (!product) {
    throw new Error('Product record not found in local cache.');
  }

  const currentTotal = Number(product.stockQty || 0);
  const { warehouseStocks, currentWhQty } = resolveLocalWarehouseStockState(product, params.warehouseId);
  let delta = 0;
  let newTotal = currentTotal;

  if (params.movementType === 'warehouse_transfer') {
    if (!params.targetWarehouseId || params.targetWarehouseId === params.warehouseId) {
      throw new Error('Select a different destination warehouse for transfer.');
    }
    if (!params.allowNegativeStock && currentWhQty < qty) {
      throw new Error(`Insufficient stock in source warehouse (available: ${currentWhQty}).`);
    }
    warehouseStocks[params.warehouseId] = currentWhQty - qty;
    warehouseStocks[params.targetWarehouseId] = Number(warehouseStocks[params.targetWarehouseId] ?? 0) + qty;
    delta = 0;
    newTotal = currentTotal;
  } else {
    const isDeduction =
      params.movementType === 'sale' ||
      params.movementType === 'supplier_return' ||
      params.movementType === 'stock_decrease';
    delta = isDeduction ? -qty : qty;
    newTotal = currentTotal + delta;
    if (!params.allowNegativeStock && (newTotal < 0 || currentWhQty + delta < 0)) {
      throw new Error(`Negative stock is disabled. Available stock in selected warehouse is ${currentWhQty}.`);
    }
    warehouseStocks[params.warehouseId] = currentWhQty + delta;
  }

  const movementId = makeEntityId('mov');
  const ts = nowIso();
  const movement: InventoryMovement = {
    id: movementId,
    organizationId: params.organizationId,
    productId: params.productId,
    productName: product.name,
    sku: product.sku,
    warehouseId: params.warehouseId,
    ...(params.targetWarehouseId ? { targetWarehouseId: params.targetWarehouseId } : {}),
    movementType: params.movementType,
    quantityDelta: delta,
    balanceAfter: newTotal,
    unitCost: product.purchaseCost,
    referenceType: params.referenceType || 'manual_adjustment',
    referenceId: params.referenceId || movementId,
    referenceNumber: params.referenceNumber || movementId.toUpperCase(),
    reason: params.reason.trim().slice(0, 500) || 'Inventory movement',
    actorUid: params.actorUid,
    actorName: params.actorName,
    createdAt: ts,
  };

  await patchSnapshot<Product>(params.organizationId, 'products', (rows) =>
    rows.map((p) =>
      p.id === params.productId
        ? {
            ...p,
            stockQty: newTotal,
            warehouseStocks,
            lastMovementId: movementId,
            updatedBy: params.actorUid,
            updatedAt: ts,
          }
        : p,
    ),
  );
  await patchSnapshot<InventoryMovement>(params.organizationId, 'inventoryMovements', (rows) => [
    movement,
    ...rows,
  ]);
  await appendLocalAuditLog({
    organizationId: params.organizationId,
    action: `STOCK_${params.movementType.toUpperCase()}`,
    entityType: 'product',
    entityId: params.productId,
    summary: `${params.movementType} (${delta >= 0 ? `+${delta}` : delta}) on ${product.sku} offline.`,
    actorUid: params.actorUid,
    actorName: params.actorName,
  });

  await queueOfflineMutation({
    organizationId: params.organizationId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    operationType: 'RECORD_MOVEMENT',
    summary: `Stock ${params.movementType.replace(/_/g, ' ')} on ${product.sku} (${delta >= 0 ? `+${delta}` : delta})`,
    entityRefs: [
      { collection: 'inventoryMovements', id: movementId },
      { collection: 'products', id: params.productId },
    ],
    idempotencyKey: `RECORD_MOVEMENT:${movementId}`,
    payload: {
      ...params,
      preAllocatedId: movementId,
    },
    touchedCollections: ['products', 'inventoryMovements', 'auditLogs'],
  });

  return { queued: true };
}

export async function saveStockCountDraftOfflineAware(params: {
  organizationId: string;
  existingCountId?: string;
  existingReferenceNumber?: string;
  warehouseId: string;
  items: Array<{
    productId: string;
    productName: string;
    sku: string;
    systemQty: number;
    countedQty: number;
    variance: number;
    notes?: string;
  }>;
  notes: string;
  actorUid: string;
  actorName?: string;
}): Promise<{ countId: string; queued: boolean }> {
  if (isDeviceOnline()) {
    try {
      const countId = await saveStockCountDraft(params);
      return { countId, queued: false };
    } catch (err) {
      if (!isOfflineLikeError(err)) throw err;
    }
  }

  const countId = params.existingCountId || makeEntityId('sc');
  let referenceNumber = params.existingReferenceNumber || '';
  if (!referenceNumber) {
    const seq = await allocateLocalSequence(params.organizationId, 'SC');
    referenceNumber = `SC-OFF${String(seq).padStart(4, '0')}`;
  }
  const ts = nowIso();
  const cleanItems = params.items.map((it) => {
    const sys = Number(it.systemQty || 0);
    const cnt = Math.max(0, Number(it.countedQty || 0));
    return {
      productId: it.productId,
      productName: it.productName.slice(0, 200),
      sku: it.sku.slice(0, 80),
      systemQty: sys,
      countedQty: cnt,
      variance: cnt - sys,
      notes: (it.notes || '').slice(0, 200),
    };
  });

  await patchSnapshot<StockCount>(params.organizationId, 'stockCounts', (rows) => {
    const exists = rows.some((r) => r.id === countId);
    if (exists) {
      return rows.map((r) =>
        r.id === countId
          ? { ...r, warehouseId: params.warehouseId, items: cleanItems, notes: params.notes, updatedAt: ts }
          : r,
      );
    }
    const created: StockCount = {
      id: countId,
      organizationId: params.organizationId,
      warehouseId: params.warehouseId,
      referenceNumber,
      status: 'draft',
      items: cleanItems,
      notes: params.notes,
      createdBy: params.actorUid,
      createdAt: ts,
      updatedAt: ts,
    };
    return [created, ...rows];
  });

  await queueOfflineMutation({
    organizationId: params.organizationId,
    actorUid: params.actorUid,
    actorName: params.actorName || 'User',
    operationType: 'SAVE_STOCK_COUNT_DRAFT',
    summary: `Save stock count draft ${referenceNumber}`,
    entityRefs: [{ collection: 'stockCounts', id: countId }],
    payload: {
      ...params,
      preAllocatedId: countId,
      existingReferenceNumber: referenceNumber,
    },
    touchedCollections: ['stockCounts'],
  });

  return { countId, queued: true };
}

export async function completeStockCountOfflineAware(params: {
  organizationId: string;
  existingCountId?: string;
  existingReferenceNumber?: string;
  warehouseId: string;
  items: Array<{
    productId: string;
    productName: string;
    sku: string;
    countedQty: number;
    notes?: string;
  }>;
  notes: string;
  allowNegativeStock: boolean;
  notifyLowStock?: boolean;
  actorUid: string;
  actorName: string;
}): Promise<{ countId: string; referenceNumber: string; adjustedCount: number; queued: boolean }> {
  if (isDeviceOnline()) {
    try {
      const res = await completeStockCount(params);
      return { ...res, queued: false };
    } catch (err) {
      if (!isOfflineLikeError(err)) throw err;
    }
  }

  const countId = params.existingCountId || makeEntityId('sc');
  let referenceNumber = params.existingReferenceNumber || '';
  if (!referenceNumber) {
    const seq = await allocateLocalSequence(params.organizationId, 'SC');
    referenceNumber = `SC-OFF${String(seq).padStart(4, '0')}`;
  }

  const products = await loadSnapshotCollection<Product>(params.organizationId, 'products');
  const ts = nowIso();
  const updatedProducts = [...products];
  const newMovements: InventoryMovement[] = [];
  let adjustedCount = 0;

  const finalItems = params.items.map((item) => {
    const idx = updatedProducts.findIndex((p) => p.id === item.productId);
    if (idx < 0) {
      throw new Error(`Product ${item.productName || item.productId} not found locally.`);
    }
    const prod = updatedProducts[idx];
    const { warehouseStocks, currentWhQty } = resolveLocalWarehouseStockState(prod, params.warehouseId);
    const counted = Math.max(0, Number(item.countedQty) || 0);
    const variance = counted - currentWhQty;
    if (variance !== 0) {
      const newTotal = Number(prod.stockQty || 0) + variance;
      if (!params.allowNegativeStock && (newTotal < 0 || counted < 0)) {
        throw new Error(`Negative stock is disabled and variance for ${prod.sku} results in ${newTotal}.`);
      }
      adjustedCount += 1;
      warehouseStocks[params.warehouseId] = counted;
      const movId = makeEntityId('mov');
      newMovements.push({
        id: movId,
        organizationId: params.organizationId,
        productId: prod.id,
        productName: prod.name,
        sku: prod.sku,
        warehouseId: params.warehouseId,
        movementType: variance > 0 ? 'stock_increase' : 'stock_decrease',
        quantityDelta: variance,
        balanceAfter: newTotal,
        unitCost: prod.purchaseCost,
        referenceType: 'stock_count',
        referenceId: countId,
        referenceNumber,
        reason: `Stock count reconciliation (${referenceNumber})`,
        actorUid: params.actorUid,
        actorName: params.actorName,
        createdAt: ts,
      });
      updatedProducts[idx] = {
        ...prod,
        stockQty: newTotal,
        warehouseStocks,
        lastMovementId: movId,
        updatedBy: params.actorUid,
        updatedAt: ts,
      };
    }
    return {
      productId: item.productId,
      productName: prod.name,
      sku: prod.sku,
      systemQty: currentWhQty,
      countedQty: counted,
      variance,
      notes: item.notes || '',
    };
  });

  await saveSnapshotCollection(params.organizationId, 'products', updatedProducts);
  if (newMovements.length > 0) {
    await patchSnapshot<InventoryMovement>(params.organizationId, 'inventoryMovements', (rows) => [
      ...newMovements,
      ...rows,
    ]);
  }
  await patchSnapshot<StockCount>(params.organizationId, 'stockCounts', (rows) => {
    const exists = rows.some((r) => r.id === countId);
    if (exists) {
      return rows.map((r) =>
        r.id === countId ? { ...r, status: 'completed', items: finalItems, notes: params.notes, updatedAt: ts } : r,
      );
    }
    return [
      {
        id: countId,
        organizationId: params.organizationId,
        warehouseId: params.warehouseId,
        referenceNumber,
        status: 'completed',
        items: finalItems,
        notes: params.notes,
        createdBy: params.actorUid,
        createdAt: ts,
        updatedAt: ts,
      },
      ...rows,
    ];
  });

  await queueOfflineMutation({
    organizationId: params.organizationId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    operationType: 'COMPLETE_STOCK_COUNT',
    summary: `Complete stock count ${referenceNumber} (${adjustedCount} adjustments)`,
    entityRefs: [{ collection: 'stockCounts', id: countId }],
    idempotencyKey: `COMPLETE_STOCK_COUNT:${countId}`,
    payload: {
      ...params,
      preAllocatedId: countId,
      existingReferenceNumber: referenceNumber,
    },
    touchedCollections: ['products', 'inventoryMovements', 'stockCounts'],
  });

  return { countId, referenceNumber, adjustedCount, queued: true };
}

// ---------------------------------------------------------------------------
// Categories, Customers, Suppliers & Supplier Links
// ---------------------------------------------------------------------------

export async function saveCategoryOfflineAware(params: {
  organizationId: string;
  categoryId: string;
  isEdit: boolean;
  data: {
    name: string;
    code: string;
    description: string;
    subcategories: string[];
    imageStoragePath: string;
    imageAssetId: string;
    isActive: boolean;
  };
  actorUid: string;
  actorName: string;
}): Promise<{ queued: boolean }> {
  if (isDeviceOnline()) {
    try {
      if (params.isEdit) {
        await updateDoc(doc(db, 'categories', params.categoryId), {
          ...params.data,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(doc(db, 'categories', params.categoryId), {
          id: params.categoryId,
          organizationId: params.organizationId,
          ...params.data,
          productCount: 0,
          createdBy: params.actorUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await writeAuditLog({
        organizationId: params.organizationId,
        action: params.isEdit ? 'CATEGORY_UPDATED' : 'CATEGORY_CREATED',
        entityType: 'category',
        entityId: params.categoryId,
        summary: `${params.isEdit ? 'Updated' : 'Created'} category "${params.data.name}" (${params.data.code}).`,
        actorUid: params.actorUid,
        actorName: params.actorName,
      });
      return { queued: false };
    } catch (err) {
      if (!isOfflineLikeError(err)) {
        handleFirestoreError(err, OperationType.WRITE, `categories/${params.categoryId}`);
      }
    }
  }

  const ts = nowIso();
  await patchSnapshot<Category>(params.organizationId, 'categories', (rows) => {
    if (params.isEdit) {
      return rows.map((c) => (c.id === params.categoryId ? { ...c, ...params.data, updatedAt: ts } : c));
    }
    const created: Category = {
      id: params.categoryId,
      organizationId: params.organizationId,
      ...params.data,
      productCount: 0,
      createdBy: params.actorUid,
      createdAt: ts,
      updatedAt: ts,
    };
    return [created, ...rows];
  });

  await queueOfflineMutation({
    organizationId: params.organizationId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    operationType: params.isEdit ? 'UPDATE_CATEGORY' : 'CREATE_CATEGORY',
    summary: `${params.isEdit ? 'Update' : 'Create'} category "${params.data.name}" (${params.data.code})`,
    entityRefs: [{ collection: 'categories', id: params.categoryId }],
    idempotencyKey: params.isEdit ? undefined : `CREATE_CATEGORY:${params.categoryId}`,
    payload: params,
    touchedCollections: ['categories'],
  });

  return { queued: true };
}

export async function saveCustomerOfflineAware(params: {
  organizationId: string;
  customerId: string;
  isEdit: boolean;
  data: {
    name: string;
    customerType: Customer['customerType'];
    phone: string;
    email: string;
    address: string;
    taxId: string;
    notes: string;
  };
  actorUid: string;
  actorName: string;
}): Promise<{ queued: boolean }> {
  if (isDeviceOnline()) {
    try {
      if (params.isEdit) {
        await updateDoc(doc(db, 'customers', params.customerId), {
          ...params.data,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(doc(db, 'customers', params.customerId), {
          ...params.data,
          id: params.customerId,
          organizationId: params.organizationId,
          totalPurchases: 0,
          outstandingBalance: 0,
          createdBy: params.actorUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await writeAuditLog({
        organizationId: params.organizationId,
        action: params.isEdit ? 'CUSTOMER_UPDATED' : 'CUSTOMER_CREATED',
        entityType: 'customer',
        entityId: params.customerId,
        summary: `${params.isEdit ? 'Updated' : 'Registered'} customer "${params.data.name}" (${params.data.customerType}).`,
        actorUid: params.actorUid,
        actorName: params.actorName,
      });
      return { queued: false };
    } catch (err) {
      if (!isOfflineLikeError(err)) {
        handleFirestoreError(err, OperationType.WRITE, `customers/${params.customerId}`);
      }
    }
  }

  const ts = nowIso();
  await patchSnapshot<Customer>(params.organizationId, 'customers', (rows) => {
    if (params.isEdit) {
      return rows.map((c) => (c.id === params.customerId ? { ...c, ...params.data, updatedAt: ts } : c));
    }
    const created: Customer = {
      ...params.data,
      id: params.customerId,
      organizationId: params.organizationId,
      totalPurchases: 0,
      outstandingBalance: 0,
      createdBy: params.actorUid,
      createdAt: ts,
      updatedAt: ts,
    };
    return [created, ...rows];
  });

  await queueOfflineMutation({
    organizationId: params.organizationId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    operationType: params.isEdit ? 'UPDATE_CUSTOMER' : 'CREATE_CUSTOMER',
    summary: `${params.isEdit ? 'Update' : 'Register'} customer "${params.data.name}"`,
    entityRefs: [{ collection: 'customers', id: params.customerId }],
    idempotencyKey: params.isEdit ? undefined : `CREATE_CUSTOMER:${params.customerId}`,
    payload: params,
    touchedCollections: ['customers'],
  });

  return { queued: true };
}

export async function saveSupplierOfflineAware(params: {
  organizationId: string;
  supplierId: string;
  isEdit: boolean;
  data: {
    name: string;
    contactPerson: string;
    phone: string;
    email: string;
    address: string;
    city: string;
    country: string;
    taxId: string;
    paymentTerms: string;
    deliveryLeadDays: number;
    reliabilityRating: number;
    qualityObservations: string;
    notes: string;
    logoStoragePath: string;
    logoAssetId: string;
    status: 'active' | 'inactive';
  };
  actorUid: string;
  actorName: string;
}): Promise<{ queued: boolean }> {
  if (isDeviceOnline()) {
    try {
      if (params.isEdit) {
        await updateDoc(doc(db, 'suppliers', params.supplierId), {
          ...params.data,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(doc(db, 'suppliers', params.supplierId), {
          ...params.data,
          id: params.supplierId,
          organizationId: params.organizationId,
          totalPurchaseValue: 0,
          outstandingBalance: 0,
          createdBy: params.actorUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await writeAuditLog({
        organizationId: params.organizationId,
        action: params.isEdit ? 'SUPPLIER_UPDATED' : 'SUPPLIER_CREATED',
        entityType: 'supplier',
        entityId: params.supplierId,
        summary: `${params.isEdit ? 'Updated' : 'Registered'} supplier "${params.data.name}".`,
        actorUid: params.actorUid,
        actorName: params.actorName,
      });
      return { queued: false };
    } catch (err) {
      if (!isOfflineLikeError(err)) {
        handleFirestoreError(err, OperationType.WRITE, `suppliers/${params.supplierId}`);
      }
    }
  }

  const ts = nowIso();
  await patchSnapshot<Supplier>(params.organizationId, 'suppliers', (rows) => {
    if (params.isEdit) {
      return rows.map((s) => (s.id === params.supplierId ? { ...s, ...params.data, updatedAt: ts } : s));
    }
    const created: Supplier = {
      ...params.data,
      id: params.supplierId,
      organizationId: params.organizationId,
      totalPurchaseValue: 0,
      outstandingBalance: 0,
      createdBy: params.actorUid,
      createdAt: ts,
      updatedAt: ts,
    };
    return [created, ...rows];
  });

  await queueOfflineMutation({
    organizationId: params.organizationId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    operationType: params.isEdit ? 'UPDATE_SUPPLIER' : 'CREATE_SUPPLIER',
    summary: `${params.isEdit ? 'Update' : 'Register'} supplier "${params.data.name}"`,
    entityRefs: [{ collection: 'suppliers', id: params.supplierId }],
    idempotencyKey: params.isEdit ? undefined : `CREATE_SUPPLIER:${params.supplierId}`,
    payload: params,
    touchedCollections: ['suppliers'],
  });

  return { queued: true };
}

export async function linkSupplierProductOfflineAware(params: {
  organizationId: string;
  linkId: string;
  supplierId: string;
  supplierName: string;
  productId: string;
  supplierSku: string;
  lastCost: number;
  leadTimeDays: number;
  isPreferred: boolean;
  actorUid: string;
  actorName: string;
}): Promise<{ queued: boolean }> {
  if (isDeviceOnline()) {
    try {
      await setDoc(doc(db, 'supplierProducts', params.linkId), {
        id: params.linkId,
        organizationId: params.organizationId,
        supplierId: params.supplierId,
        productId: params.productId,
        supplierSku: params.supplierSku,
        lastCost: params.lastCost,
        leadTimeDays: params.leadTimeDays,
        isPreferred: params.isPreferred,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (params.isPreferred) {
        await updateDoc(doc(db, 'products', params.productId), {
          preferredSupplierId: params.supplierId,
          preferredSupplierName: params.supplierName,
          updatedAt: serverTimestamp(),
        });
      }
      return { queued: false };
    } catch (err) {
      if (!isOfflineLikeError(err)) {
        handleFirestoreError(err, OperationType.WRITE, `supplierProducts/${params.linkId}`);
      }
    }
  }

  const ts = nowIso();
  const touched: SyncCollectionName[] = ['supplierProducts'];
  await patchSnapshot<SupplierProduct>(params.organizationId, 'supplierProducts', (rows) => [
    {
      id: params.linkId,
      organizationId: params.organizationId,
      supplierId: params.supplierId,
      productId: params.productId,
      supplierSku: params.supplierSku,
      lastCost: params.lastCost,
      leadTimeDays: params.leadTimeDays,
      isPreferred: params.isPreferred,
      createdAt: ts,
      updatedAt: ts,
    },
    ...rows.filter((r) => r.id !== params.linkId),
  ]);
  if (params.isPreferred) {
    touched.push('products');
    await patchSnapshot<Product>(params.organizationId, 'products', (rows) =>
      rows.map((p) =>
        p.id === params.productId
          ? { ...p, preferredSupplierId: params.supplierId, preferredSupplierName: params.supplierName, updatedAt: ts }
          : p,
      ),
    );
  }

  await queueOfflineMutation({
    organizationId: params.organizationId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    operationType: 'LINK_SUPPLIER_PRODUCT',
    summary: `Link product to supplier ${params.supplierName}`,
    entityRefs: [{ collection: 'supplierProducts', id: params.linkId }],
    idempotencyKey: `LINK_SUPPLIER_PRODUCT:${params.linkId}`,
    payload: params,
    touchedCollections: touched,
  });

  return { queued: true };
}

export async function unlinkSupplierProductOfflineAware(params: {
  organizationId: string;
  linkId: string;
  actorUid: string;
  actorName: string;
}): Promise<{ queued: boolean }> {
  if (isDeviceOnline()) {
    try {
      await deleteDoc(doc(db, 'supplierProducts', params.linkId));
      return { queued: false };
    } catch (err) {
      if (!isOfflineLikeError(err)) throw err;
    }
  }

  await patchSnapshot<SupplierProduct>(params.organizationId, 'supplierProducts', (rows) =>
    rows.filter((r) => r.id !== params.linkId),
  );
  await queueOfflineMutation({
    organizationId: params.organizationId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    operationType: 'UNLINK_SUPPLIER_PRODUCT',
    summary: `Remove supplier-part link`,
    entityRefs: [{ collection: 'supplierProducts', id: params.linkId }],
    payload: { linkId: params.linkId },
    touchedCollections: ['supplierProducts'],
  });
  return { queued: true };
}

// ---------------------------------------------------------------------------
// Sales: Quotations, Sales Orders, Invoices, Customer Payments & Returns
// ---------------------------------------------------------------------------

export async function createOrUpdateQuotationOfflineAware(params: Parameters<typeof createOrUpdateQuotation>[0]): Promise<{
  quotationId: string;
  quoteNumber: string;
  queued: boolean;
}> {
  if (isDeviceOnline()) {
    try {
      const res = await createOrUpdateQuotation(params);
      return { ...res, queued: false };
    } catch (err) {
      if (!isOfflineLikeError(err)) throw err;
    }
  }

  const isEdit = Boolean(params.existingQuotation);
  const quotationId = params.existingQuotation?.id || makeEntityId('qtn');
  let quoteNumber = params.existingQuotation?.quoteNumber || '';
  if (!quoteNumber) {
    const seq = await allocateLocalSequence(params.organizationId, 'QTN');
    const prefix = params.settings.documentPrefixes?.quotation || 'QTN';
    quoteNumber = `${prefix}-OFF${String(seq).padStart(4, '0')}`;
  }
  const ts = nowIso();
  const cleanItems: InvoiceItem[] = params.items.map((it) => ({
    productId: it.productId,
    productName: it.productName,
    sku: it.sku,
    quantity: Math.max(1, Math.round(Number(it.quantity) || 1)),
    returnedQuantity: 0,
    unitPrice: Math.max(0, Number(it.unitPrice) || 0),
    unitCost: Math.max(0, Number(it.unitCost) || 0),
    discount: Math.max(0, Number(it.discount) || 0),
    taxAmount: Math.max(0, Number(it.taxAmount) || 0),
    lineTotal: Math.max(0, Number(it.lineTotal) || 0),
  }));

  await patchSnapshot<Quotation>(params.organizationId, 'quotations', (rows) => {
    if (isEdit) {
      return rows.map((q) =>
        q.id === quotationId
          ? {
              ...q,
              customerId: params.customerId,
              customerName: params.customerName,
              status: params.status,
              items: cleanItems,
              subtotal: params.subtotal,
              discountTotal: params.discountTotal,
              taxTotal: params.taxTotal,
              totalAmount: params.totalAmount,
              notes: params.notes,
              updatedAt: ts,
            }
          : q,
      );
    }
    return [
      {
        id: quotationId,
        organizationId: params.organizationId,
        quoteNumber,
        ...(params.customerId ? { customerId: params.customerId } : {}),
        customerName: params.customerName,
        status: params.status,
        items: cleanItems,
        subtotal: params.subtotal,
        discountTotal: params.discountTotal,
        taxTotal: params.taxTotal,
        totalAmount: params.totalAmount,
        notes: params.notes,
        createdBy: params.actorUid,
        createdAt: ts,
        updatedAt: ts,
      },
      ...rows,
    ];
  });

  await queueOfflineMutation({
    organizationId: params.organizationId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    operationType: isEdit ? 'UPDATE_QUOTATION' : 'CREATE_QUOTATION',
    summary: `${isEdit ? 'Update' : 'Create'} quotation ${quoteNumber} (${params.customerName})`,
    entityRefs: [{ collection: 'quotations', id: quotationId }],
    idempotencyKey: isEdit ? undefined : `CREATE_QUOTATION:${quotationId}`,
    payload: {
      ...params,
      preAllocatedId: quotationId,
    },
    touchedCollections: ['quotations'],
  });

  return { quotationId, quoteNumber, queued: true };
}

export async function updateQuotationStatusOfflineAware(
  params: Parameters<typeof updateQuotationStatus>[0],
): Promise<{ queued: boolean }> {
  if (isDeviceOnline()) {
    try {
      await updateQuotationStatus(params);
      return { queued: false };
    } catch (err) {
      if (!isOfflineLikeError(err)) throw err;
    }
  }

  const ts = nowIso();
  await patchSnapshot<Quotation>(params.organizationId, 'quotations', (rows) =>
    rows.map((q) => (q.id === params.quotationId ? { ...q, status: params.status, updatedAt: ts } : q)),
  );
  await queueOfflineMutation({
    organizationId: params.organizationId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    operationType: 'UPDATE_QUOTATION_STATUS',
    summary: `Mark quotation ${params.quoteNumber} as ${params.status}`,
    entityRefs: [{ collection: 'quotations', id: params.quotationId }],
    payload: params,
    touchedCollections: ['quotations'],
  });
  return { queued: true };
}

export async function createOrUpdateSalesOrderOfflineAware(params: Parameters<typeof createOrUpdateSalesOrder>[0]): Promise<{
  salesOrderId: string;
  orderNumber: string;
  queued: boolean;
}> {
  if (isDeviceOnline()) {
    try {
      const res = await createOrUpdateSalesOrder(params);
      return { ...res, queued: false };
    } catch (err) {
      if (!isOfflineLikeError(err)) throw err;
    }
  }

  const isEdit = Boolean(params.existingOrder);
  const salesOrderId = params.existingOrder?.id || makeEntityId('so');
  let orderNumber = params.existingOrder?.orderNumber || '';
  if (!orderNumber) {
    const seq = await allocateLocalSequence(params.organizationId, 'SO');
    const prefix = params.settings.documentPrefixes?.salesOrder || 'SO';
    orderNumber = `${prefix}-OFF${String(seq).padStart(4, '0')}`;
  }
  const ts = nowIso();
  const cleanItems: InvoiceItem[] = params.items.map((it) => ({
    productId: it.productId,
    productName: it.productName,
    sku: it.sku,
    quantity: Math.max(1, Math.round(Number(it.quantity) || 1)),
    returnedQuantity: 0,
    unitPrice: Math.max(0, Number(it.unitPrice) || 0),
    unitCost: Math.max(0, Number(it.unitCost) || 0),
    discount: Math.max(0, Number(it.discount) || 0),
    taxAmount: Math.max(0, Number(it.taxAmount) || 0),
    lineTotal: Math.max(0, Number(it.lineTotal) || 0),
  }));

  await patchSnapshot<SalesOrder>(params.organizationId, 'salesOrders', (rows) => {
    if (isEdit) {
      return rows.map((so) =>
        so.id === salesOrderId
          ? {
              ...so,
              customerId: params.customerId,
              customerName: params.customerName,
              status: params.status,
              items: cleanItems,
              subtotal: params.subtotal,
              discountTotal: params.discountTotal,
              taxTotal: params.taxTotal,
              totalAmount: params.totalAmount,
              updatedAt: ts,
            }
          : so,
      );
    }
    return [
      {
        id: salesOrderId,
        organizationId: params.organizationId,
        orderNumber,
        ...(params.quotationId ? { quotationId: params.quotationId } : {}),
        ...(params.customerId ? { customerId: params.customerId } : {}),
        customerName: params.customerName,
        status: params.status,
        items: cleanItems,
        subtotal: params.subtotal,
        discountTotal: params.discountTotal,
        taxTotal: params.taxTotal,
        totalAmount: params.totalAmount,
        createdBy: params.actorUid,
        createdAt: ts,
        updatedAt: ts,
      },
      ...rows,
    ];
  });

  const touched: SyncCollectionName[] = ['salesOrders'];
  if (!isEdit && params.quotationId) {
    touched.push('quotations');
    await patchSnapshot<Quotation>(params.organizationId, 'quotations', (rows) =>
      rows.map((q) => (q.id === params.quotationId ? { ...q, status: 'converted', updatedAt: ts } : q)),
    );
  }

  await queueOfflineMutation({
    organizationId: params.organizationId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    operationType: isEdit ? 'UPDATE_SALES_ORDER' : 'CREATE_SALES_ORDER',
    summary: `${isEdit ? 'Update' : 'Create'} sales order ${orderNumber} (${params.customerName})`,
    entityRefs: [{ collection: 'salesOrders', id: salesOrderId }],
    idempotencyKey: isEdit ? undefined : `CREATE_SALES_ORDER:${salesOrderId}`,
    payload: {
      ...params,
      preAllocatedId: salesOrderId,
    },
    touchedCollections: touched,
  });

  return { salesOrderId, orderNumber, queued: true };
}

export async function updateSalesOrderStatusOfflineAware(
  params: Parameters<typeof updateSalesOrderStatus>[0],
): Promise<{ queued: boolean }> {
  if (isDeviceOnline()) {
    try {
      await updateSalesOrderStatus(params);
      return { queued: false };
    } catch (err) {
      if (!isOfflineLikeError(err)) throw err;
    }
  }

  const ts = nowIso();
  await patchSnapshot<SalesOrder>(params.organizationId, 'salesOrders', (rows) =>
    rows.map((so) => (so.id === params.salesOrderId ? { ...so, status: params.status, updatedAt: ts } : so)),
  );
  await queueOfflineMutation({
    organizationId: params.organizationId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    operationType: 'UPDATE_SALES_ORDER_STATUS',
    summary: `Mark sales order ${params.orderNumber} as ${params.status}`,
    entityRefs: [{ collection: 'salesOrders', id: params.salesOrderId }],
    payload: params,
    touchedCollections: ['salesOrders'],
  });
  return { queued: true };
}

export async function createSalesInvoiceOfflineAware(params: Parameters<typeof createSalesInvoice>[0]): Promise<{
  invoiceId: string;
  invoiceNumber: string;
  paymentId?: string;
  receiptNumber?: string;
  queued: boolean;
}> {
  if (isDeviceOnline()) {
    try {
      const res = await createSalesInvoice(params);
      return { ...res, queued: false };
    } catch (err) {
      if (!isOfflineLikeError(err)) throw err;
    }
  }

  const cleanCustomerName = params.customerName.trim().slice(0, 160);
  if (!cleanCustomerName) throw new Error('Customer name is required to issue an invoice.');
  if (!params.warehouseId) throw new Error('Select a fulfillment warehouse.');
  if (!params.items.length || params.items.length > 100) {
    throw new Error('Invoice must contain between 1 and 100 line items.');
  }

  const products = await loadSnapshotCollection<Product>(params.organizationId, 'products');
  const allowNegativeStock = Boolean(params.settings.allowNegativeStock);

  const qtyByProduct = new Map<string, number>();
  for (const line of params.items) {
    const q = Math.max(1, Math.round(Number(line.quantity) || 1));
    qtyByProduct.set(line.productId, (qtyByProduct.get(line.productId) || 0) + q);
  }

  const updatedProducts = [...products];
  const productSnapshotsMap = new Map<string, Product>();

  for (const [pid, qtyNeeded] of qtyByProduct.entries()) {
    const idx = updatedProducts.findIndex((p) => p.id === pid);
    if (idx < 0) {
      throw new Error(`Spare part (${pid}) not found in local cache.`);
    }
    const prod = updatedProducts[idx];
    const { warehouseStocks, currentWhQty } = resolveLocalWarehouseStockState(prod, params.warehouseId);
    const newWhQty = currentWhQty - qtyNeeded;
    const newTotal = Number(prod.stockQty || 0) - qtyNeeded;
    if (!allowNegativeStock && (newWhQty < 0 || newTotal < 0)) {
      throw new Error(
        `Insufficient stock for ${prod.name} (${prod.sku}) in selected warehouse. Available: ${currentWhQty}, Requested: ${qtyNeeded}.`,
      );
    }
    warehouseStocks[params.warehouseId] = newWhQty;
    productSnapshotsMap.set(pid, prod);
    updatedProducts[idx] = {
      ...prod,
      stockQty: newTotal,
      warehouseStocks,
      updatedBy: params.actorUid,
      updatedAt: nowIso(),
    };
  }

  const totalAmount = Math.max(0, Math.round(Number(params.totalAmount) * 100) / 100);
  const initialPayment = Math.min(
    totalAmount,
    Math.max(0, Math.round((Number(params.initialPaymentAmount) || 0) * 100) / 100),
  );

  const invSeq = await allocateLocalSequence(params.organizationId, 'INV');
  const invoiceNumber = `${params.settings.documentPrefixes?.invoice || 'INV'}-OFF${String(invSeq).padStart(4, '0')}`;
  const invoiceId = makeEntityId('inv');

  let paymentId: string | undefined;
  let receiptNumber: string | undefined;
  if (initialPayment > 0) {
    const rctSeq = await allocateLocalSequence(params.organizationId, 'RCT');
    receiptNumber = `${params.settings.documentPrefixes?.receipt || 'RCT'}-OFF${String(rctSeq).padStart(4, '0')}`;
    paymentId = makeEntityId('cpay');
  }

  const ts = nowIso();
  let totalCostBasis = 0;
  const sanitizedItems: InvoiceItem[] = params.items.map((it) => {
    const prod = productSnapshotsMap.get(it.productId)!;
    const qty = Math.max(1, Math.round(Number(it.quantity) || 1));
    const unitPrice = Math.max(0, Number(it.unitPrice) || 0);
    const discount = Math.max(0, Number(it.discount) || 0);
    const lineTotal = Math.max(0, Number(it.lineTotal) || Math.max(0, qty * unitPrice - discount));
    totalCostBasis += qty * Number(prod.purchaseCost || 0);
    return {
      productId: it.productId,
      productName: it.productName || prod.name,
      sku: it.sku || prod.sku,
      quantity: qty,
      returnedQuantity: 0,
      unitPrice,
      unitCost: Number(prod.purchaseCost || 0),
      discount,
      taxAmount: Math.max(0, Number(it.taxAmount) || 0),
      lineTotal,
    };
  });

  const newMovements: InventoryMovement[] = [];
  for (const [pid, qtyDeducted] of qtyByProduct.entries()) {
    const updatedProd = updatedProducts.find((p) => p.id === pid)!;
    const movId = makeEntityId('mov');
    updatedProd.lastMovementId = movId;
    newMovements.push({
      id: movId,
      organizationId: params.organizationId,
      productId: pid,
      productName: updatedProd.name,
      sku: updatedProd.sku,
      warehouseId: params.warehouseId,
      movementType: 'sale',
      quantityDelta: -qtyDeducted,
      balanceAfter: updatedProd.stockQty,
      unitCost: updatedProd.purchaseCost,
      referenceType: 'invoice',
      referenceId: invoiceId,
      referenceNumber: invoiceNumber,
      reason: `Sold on invoice ${invoiceNumber} to ${cleanCustomerName}`,
      actorUid: params.actorUid,
      actorName: params.actorName,
      createdAt: ts,
    });
  }

  const paymentStatus: Invoice['paymentStatus'] =
    totalAmount <= 0 || initialPayment >= totalAmount - 0.001
      ? 'paid'
      : initialPayment > 0
        ? 'partially_paid'
        : 'unpaid';

  const newInvoice: Invoice = {
    id: invoiceId,
    organizationId: params.organizationId,
    invoiceNumber,
    ...(params.salesOrderId ? { salesOrderId: params.salesOrderId } : {}),
    ...(params.customerId ? { customerId: params.customerId } : {}),
    customerName: cleanCustomerName,
    items: sanitizedItems,
    subtotal: Math.max(0, params.subtotal),
    discountTotal: Math.max(0, params.discountTotal),
    taxTotal: Math.max(0, params.taxTotal),
    totalAmount,
    totalCostBasis: Math.round(totalCostBasis * 100) / 100,
    paidAmount: initialPayment,
    ...(initialPayment > 0 ? { paymentMethod: params.paymentMethod || 'Cash' } : {}),
    paymentStatus,
    salespersonUid: params.actorUid,
    salespersonName: params.actorName,
    stockDeducted: true,
    notes: params.notes,
    createdAt: ts,
    updatedAt: ts,
  };

  await saveSnapshotCollection(params.organizationId, 'products', updatedProducts);
  await patchSnapshot<InventoryMovement>(params.organizationId, 'inventoryMovements', (m) => [
    ...newMovements,
    ...m,
  ]);
  await patchSnapshot<Invoice>(params.organizationId, 'invoices', (rows) => [newInvoice, ...rows]);

  const touched: SyncCollectionName[] = ['products', 'inventoryMovements', 'invoices', 'auditLogs'];

  if (paymentId && receiptNumber && initialPayment > 0) {
    touched.push('customerPayments');
    await patchSnapshot<CustomerPayment>(params.organizationId, 'customerPayments', (rows) => [
      {
        id: paymentId!,
        organizationId: params.organizationId,
        receiptNumber: receiptNumber!,
        invoiceId,
        ...(params.customerId ? { customerId: params.customerId } : {}),
        amount: initialPayment,
        method: params.paymentMethod || 'Cash',
        reference: params.paymentReference || '',
        recordedBy: params.actorUid,
        createdAt: ts,
      },
      ...rows,
    ]);
  }

  if (params.customerId) {
    touched.push('customers');
    const balanceAdded = Math.max(0, totalAmount - initialPayment);
    await patchSnapshot<Customer>(params.organizationId, 'customers', (rows) =>
      rows.map((c) =>
        c.id === params.customerId
          ? {
              ...c,
              totalPurchases: Number(c.totalPurchases || 0) + totalAmount,
              outstandingBalance: Number(c.outstandingBalance || 0) + balanceAdded,
              updatedAt: ts,
            }
          : c,
      ),
    );
  }

  if (params.salesOrderId) {
    touched.push('salesOrders');
    await patchSnapshot<SalesOrder>(params.organizationId, 'salesOrders', (rows) =>
      rows.map((so) => (so.id === params.salesOrderId ? { ...so, status: 'invoiced', updatedAt: ts } : so)),
    );
  }
  if (params.quotationId) {
    touched.push('quotations');
    await patchSnapshot<Quotation>(params.organizationId, 'quotations', (rows) =>
      rows.map((q) => (q.id === params.quotationId ? { ...q, status: 'converted', updatedAt: ts } : q)),
    );
  }

  await appendLocalAuditLog({
    organizationId: params.organizationId,
    action: 'INVOICE_ISSUED',
    entityType: 'invoice',
    entityId: invoiceId,
    summary: `Issued invoice ${invoiceNumber} for ${cleanCustomerName} offline.`,
    actorUid: params.actorUid,
    actorName: params.actorName,
  });

  await queueOfflineMutation({
    organizationId: params.organizationId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    operationType: 'CREATE_INVOICE',
    summary: `Issue invoice ${invoiceNumber} (${cleanCustomerName})`,
    entityRefs: [
      { collection: 'invoices', id: invoiceId },
      ...(paymentId ? [{ collection: 'customerPayments' as SyncCollectionName, id: paymentId }] : []),
      ...Array.from(qtyByProduct.keys()).map((pid) => ({
        collection: 'products' as SyncCollectionName,
        id: pid,
      })),
    ],
    idempotencyKey: `CREATE_INVOICE:${invoiceId}`,
    payload: {
      ...params,
      preAllocatedId: invoiceId,
      ...(paymentId ? { preAllocatedPaymentId: paymentId } : {}),
    },
    touchedCollections: touched,
  });

  return { invoiceId, invoiceNumber, paymentId, receiptNumber, queued: true };
}

export async function recordCustomerPaymentOfflineAware(
  params: Parameters<typeof recordCustomerPayment>[0],
): Promise<{ paymentId: string; receiptNumber: string; queued: boolean }> {
  if (isDeviceOnline()) {
    try {
      const res = await recordCustomerPayment(params);
      return { ...res, queued: false };
    } catch (err) {
      if (!isOfflineLikeError(err)) throw err;
    }
  }

  const amount = Math.round((Number(params.amount) || 0) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Payment amount must be greater than zero.');
  }

  const invoices = await loadSnapshotCollection<Invoice>(params.organizationId, 'invoices');
  const invoice = invoices.find((i) => i.id === params.invoiceId);
  if (!invoice) throw new Error('Invoice not found in local cache.');
  if (invoice.paymentStatus === 'refunded') {
    throw new Error('Cannot record payment against a fully refunded invoice.');
  }

  const remaining = computeInvoiceBalanceDue(invoice);
  if (amount > remaining + 0.001) {
    throw new Error(`Payment exceeds remaining invoice balance (${remaining}).`);
  }

  const rctSeq = await allocateLocalSequence(params.organizationId, 'RCT');
  const receiptNumber = `${params.settings.documentPrefixes?.receipt || 'RCT'}-OFF${String(rctSeq).padStart(4, '0')}`;
  const paymentId = makeEntityId('cpay');
  const ts = nowIso();

  const returnedTotal = computeInvoiceReturnedTotal(invoice);
  const collectibleTotal = Math.max(0, Number(invoice.totalAmount || 0) - returnedTotal);
  const newPaid = Math.round((Number(invoice.paidAmount || 0) + amount) * 100) / 100;
  const newStatus: Invoice['paymentStatus'] =
    newPaid >= collectibleTotal - 0.001 ? 'paid' : 'partially_paid';

  await patchSnapshot<CustomerPayment>(params.organizationId, 'customerPayments', (rows) => [
    {
      id: paymentId,
      organizationId: params.organizationId,
      receiptNumber,
      invoiceId: params.invoiceId,
      ...(invoice.customerId ? { customerId: invoice.customerId } : {}),
      amount,
      method: params.method || 'Cash',
      reference: params.reference || '',
      recordedBy: params.actorUid,
      createdAt: ts,
    },
    ...rows,
  ]);
  await patchSnapshot<Invoice>(params.organizationId, 'invoices', (rows) =>
    rows.map((inv) =>
      inv.id === params.invoiceId
        ? { ...inv, paidAmount: newPaid, paymentMethod: params.method || inv.paymentMethod, paymentStatus: newStatus, updatedAt: ts }
        : inv,
    ),
  );
  const touched: SyncCollectionName[] = ['customerPayments', 'invoices'];
  if (invoice.customerId) {
    touched.push('customers');
    await patchSnapshot<Customer>(params.organizationId, 'customers', (rows) =>
      rows.map((c) =>
        c.id === invoice.customerId
          ? { ...c, outstandingBalance: Math.max(0, Math.round((Number(c.outstandingBalance || 0) - amount) * 100) / 100), updatedAt: ts }
          : c,
      ),
    );
  }

  await queueOfflineMutation({
    organizationId: params.organizationId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    operationType: 'RECORD_CUSTOMER_PAYMENT',
    summary: `Customer payment ${receiptNumber} (${amount})`,
    entityRefs: [
      { collection: 'customerPayments', id: paymentId },
      { collection: 'invoices', id: params.invoiceId },
    ],
    idempotencyKey: `RECORD_CUSTOMER_PAYMENT:${paymentId}`,
    payload: { ...params, preAllocatedId: paymentId },
    touchedCollections: touched,
  });

  return { paymentId, receiptNumber, queued: true };
}

export async function processSalesReturnOfflineAware(
  params: Parameters<typeof processSalesReturn>[0],
): Promise<{ returnId: string; returnNumber: string; totalRefund: number; queued: boolean }> {
  if (isDeviceOnline()) {
    try {
      const res = await processSalesReturn(params);
      return { ...res, queued: false };
    } catch (err) {
      if (!isOfflineLikeError(err)) throw err;
    }
  }

  const validLines = params.lines.filter((l) => Number(l.returnQuantity) > 0);
  if (validLines.length === 0) throw new Error('Enter a return quantity greater than 0.');
  if (!params.warehouseId) throw new Error('Select a destination warehouse for returned parts.');

  const invoices = await loadSnapshotCollection<Invoice>(params.organizationId, 'invoices');
  const invoice = invoices.find((i) => i.id === params.invoiceId);
  if (!invoice) throw new Error('Invoice not found locally.');

  const lineMap = new Map(
    validLines.map((l) => [
      l.productId,
      { returnQuantity: Math.round(Number(l.returnQuantity) || 0), restock: Boolean(l.restock), reason: l.reason },
    ]),
  );

  const preTaxNet = Math.max(0, Number(invoice.subtotal || 0) - Number(invoice.discountTotal || 0));
  const taxRatio = preTaxNet > 0 ? Number(invoice.taxTotal || 0) / preTaxNet : 0;

  let totalRefund = 0;
  const returnItems: SalesReturn['items'] = [];
  const updatedInvoiceItems = (invoice.items || []).map((item) => {
    const req = lineMap.get(item.productId);
    if (!req) return item;
    const alreadyReturned = Number(item.returnedQuantity || 0);
    const remaining = Math.max(0, Number(item.quantity) - alreadyReturned);
    if (req.returnQuantity > remaining) {
      throw new Error(`Cannot return ${req.returnQuantity} of ${item.productName || item.sku}: only ${remaining} returnable.`);
    }
    const netShare = (req.returnQuantity / Number(item.quantity)) * Number(item.lineTotal || 0);
    const refundLineTotal = Math.round(netShare * (1 + taxRatio) * 100) / 100;
    totalRefund += refundLineTotal;
    returnItems.push({
      productId: item.productId,
      productName: item.productName || item.productId,
      sku: item.sku || '',
      quantity: req.returnQuantity,
      unitPrice: Number(item.unitPrice || 0),
      lineTotal: refundLineTotal,
      restock: req.restock,
      reason: req.reason,
    });
    return { ...item, returnedQuantity: alreadyReturned + req.returnQuantity };
  });

  if (returnItems.length === 0) throw new Error('No matching invoice items found to return.');

  totalRefund = Math.min(Number(invoice.totalAmount || 0), Math.round(totalRefund * 100) / 100);
  const cnSeq = await allocateLocalSequence(params.organizationId, 'CN');
  const returnNumber = `${params.settings.documentPrefixes?.creditNote || 'CN'}-OFF${String(cnSeq).padStart(4, '0')}`;
  const returnId = makeEntityId('ret');
  const ts = nowIso();

  const allReturned = updatedInvoiceItems.every((it) => Number(it.returnedQuantity || 0) >= Number(it.quantity));
  const returnedTotalAfter = computeInvoiceReturnedTotal({ ...invoice, items: updatedInvoiceItems });
  const collectibleAfter = Math.max(0, Number(invoice.totalAmount || 0) - returnedTotalAfter);
  let nextPaymentStatus = invoice.paymentStatus;
  if (allReturned) nextPaymentStatus = 'refunded';
  else if (Number(invoice.paidAmount || 0) >= collectibleAfter - 0.001 && Number(invoice.paidAmount || 0) > 0) {
    nextPaymentStatus = 'paid';
  }

  const touched: SyncCollectionName[] = ['salesReturns', 'invoices'];
  const restockLines = returnItems.filter((r) => r.restock);
  if (restockLines.length > 0) {
    touched.push('products', 'inventoryMovements');
    const products = await loadSnapshotCollection<Product>(params.organizationId, 'products');
    const updatedProducts = [...products];
    const movs: InventoryMovement[] = [];
    for (const rItem of restockLines) {
      const idx = updatedProducts.findIndex((p) => p.id === rItem.productId);
      if (idx < 0) continue;
      const prod = updatedProducts[idx];
      const { warehouseStocks, currentWhQty } = resolveLocalWarehouseStockState(prod, params.warehouseId);
      const newTotal = Number(prod.stockQty || 0) + rItem.quantity;
      warehouseStocks[params.warehouseId] = currentWhQty + rItem.quantity;
      const movId = makeEntityId('mov');
      movs.push({
        id: movId,
        organizationId: params.organizationId,
        productId: prod.id,
        productName: prod.name,
        sku: prod.sku,
        warehouseId: params.warehouseId,
        movementType: 'customer_return',
        quantityDelta: rItem.quantity,
        balanceAfter: newTotal,
        unitCost: prod.purchaseCost,
        referenceType: 'sales_return',
        referenceId: returnId,
        referenceNumber: returnNumber,
        reason: `Customer return (${returnNumber}) on ${invoice.invoiceNumber}`,
        actorUid: params.actorUid,
        actorName: params.actorName,
        createdAt: ts,
      });
      updatedProducts[idx] = { ...prod, stockQty: newTotal, warehouseStocks, lastMovementId: movId, updatedAt: ts };
    }
    await saveSnapshotCollection(params.organizationId, 'products', updatedProducts);
    await patchSnapshot<InventoryMovement>(params.organizationId, 'inventoryMovements', (m) => [...movs, ...m]);
  }

  await patchSnapshot<SalesReturn>(params.organizationId, 'salesReturns', (rows) => [
    {
      id: returnId,
      organizationId: params.organizationId,
      returnNumber,
      invoiceId: params.invoiceId,
      ...(invoice.customerId ? { customerId: invoice.customerId } : {}),
      items: returnItems,
      totalRefund,
      processedBy: params.actorUid,
      createdAt: ts,
    },
    ...rows,
  ]);
  await patchSnapshot<Invoice>(params.organizationId, 'invoices', (rows) =>
    rows.map((inv) =>
      inv.id === params.invoiceId ? { ...inv, items: updatedInvoiceItems, paymentStatus: nextPaymentStatus, updatedAt: ts } : inv,
    ),
  );
  if (invoice.customerId) {
    touched.push('customers');
    await patchSnapshot<Customer>(params.organizationId, 'customers', (rows) =>
      rows.map((c) =>
        c.id === invoice.customerId
          ? {
              ...c,
              totalPurchases: Math.max(0, Math.round((Number(c.totalPurchases || 0) - totalRefund) * 100) / 100),
              outstandingBalance: Math.max(0, Math.round((Number(c.outstandingBalance || 0) - totalRefund) * 100) / 100),
              updatedAt: ts,
            }
          : c,
      ),
    );
  }

  await queueOfflineMutation({
    organizationId: params.organizationId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    operationType: 'PROCESS_SALES_RETURN',
    summary: `Sales return ${returnNumber} on ${invoice.invoiceNumber}`,
    entityRefs: [
      { collection: 'salesReturns', id: returnId },
      { collection: 'invoices', id: params.invoiceId },
    ],
    idempotencyKey: `PROCESS_SALES_RETURN:${returnId}`,
    payload: { ...params, preAllocatedId: returnId },
    touchedCollections: touched,
  });

  return { returnId, returnNumber, totalRefund, queued: true };
}

// ---------------------------------------------------------------------------
// Purchases: POs, Goods Received (GRN), Supplier Bills & Payments
// ---------------------------------------------------------------------------

export async function createOrUpdatePurchaseOrderOfflineAware(
  params: Parameters<typeof createOrUpdatePurchaseOrder>[0],
): Promise<{ poId: string; queued: boolean }> {
  if (isDeviceOnline()) {
    try {
      const poId = await createOrUpdatePurchaseOrder(params);
      return { poId, queued: false };
    } catch (err) {
      if (!isOfflineLikeError(err)) throw err;
    }
  }

  const isEdit = Boolean(params.existingOrder);
  const poId = params.existingOrder?.id || makeEntityId('po');
  let orderNumber = params.existingOrder?.orderNumber || '';
  if (!orderNumber) {
    const seq = await allocateLocalSequence(params.organizationId, 'PO');
    orderNumber = `${params.settings.documentPrefixes?.purchaseOrder || 'PO'}-OFF${String(seq).padStart(4, '0')}`;
  }
  const ts = nowIso();
  const sanitizedItems = params.items.map((it) => ({
    productId: it.productId,
    productName: it.productName,
    sku: it.sku,
    quantity: Math.max(1, Number(it.quantity) || 1),
    receivedQuantity: 0,
    unitCost: Math.max(0, Number(it.unitCost) || 0),
    discount: Math.max(0, Number(it.discount) || 0),
    taxAmount: Math.max(0, Number(it.taxAmount) || 0),
    lineTotal: Math.max(0, Number(it.lineTotal) || 0),
  }));

  await patchSnapshot<PurchaseOrder>(params.organizationId, 'purchaseOrders', (rows) => {
    if (isEdit) {
      return rows.map((po) =>
        po.id === poId
          ? {
              ...po,
              supplierId: params.supplierId,
              supplierName: params.supplierName,
              status: params.status,
              orderDate: params.orderDate,
              expectedDeliveryDate: params.expectedDeliveryDate,
              items: sanitizedItems,
              subtotal: params.subtotal,
              discountTotal: params.discountTotal,
              taxTotal: params.taxTotal,
              totalAmount: params.totalAmount,
              paymentTerms: params.paymentTerms,
              notes: params.notes,
              updatedAt: ts,
            }
          : po,
      );
    }
    return [
      {
        id: poId,
        organizationId: params.organizationId,
        orderNumber,
        supplierId: params.supplierId,
        supplierName: params.supplierName,
        status: params.status,
        orderDate: params.orderDate,
        expectedDeliveryDate: params.expectedDeliveryDate,
        items: sanitizedItems,
        subtotal: params.subtotal,
        discountTotal: params.discountTotal,
        taxTotal: params.taxTotal,
        totalAmount: params.totalAmount,
        paymentTerms: params.paymentTerms,
        notes: params.notes,
        createdBy: params.actorUid,
        createdAt: ts,
        updatedAt: ts,
      },
      ...rows,
    ];
  });

  await queueOfflineMutation({
    organizationId: params.organizationId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    operationType: isEdit ? 'UPDATE_PURCHASE_ORDER' : 'CREATE_PURCHASE_ORDER',
    summary: `${isEdit ? 'Update' : 'Create'} purchase order ${orderNumber}`,
    entityRefs: [{ collection: 'purchaseOrders', id: poId }],
    idempotencyKey: isEdit ? undefined : `CREATE_PURCHASE_ORDER:${poId}`,
    payload: { ...params, preAllocatedId: poId },
    touchedCollections: ['purchaseOrders'],
  });

  return { poId, queued: true };
}

export async function updatePurchaseOrderStatusOfflineAware(
  params: Parameters<typeof updatePurchaseOrderStatus>[0],
): Promise<{ queued: boolean }> {
  if (isDeviceOnline()) {
    try {
      await updatePurchaseOrderStatus(params);
      return { queued: false };
    } catch (err) {
      if (!isOfflineLikeError(err)) throw err;
    }
  }

  const ts = nowIso();
  await patchSnapshot<PurchaseOrder>(params.organizationId, 'purchaseOrders', (rows) =>
    rows.map((po) => (po.id === params.purchaseOrderId ? { ...po, status: params.status, updatedAt: ts } : po)),
  );
  await queueOfflineMutation({
    organizationId: params.organizationId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    operationType: 'UPDATE_PURCHASE_ORDER_STATUS',
    summary: `Mark PO ${params.orderNumber} as ${params.status}`,
    entityRefs: [{ collection: 'purchaseOrders', id: params.purchaseOrderId }],
    payload: params,
    touchedCollections: ['purchaseOrders'],
  });
  return { queued: true };
}

export async function receivePurchaseOrderOfflineAware(
  params: Parameters<typeof receivePurchaseOrder>[0],
): Promise<{ receiptId: string; receiptNumber: string; totalReceivedValue: number; queued: boolean }> {
  if (isDeviceOnline()) {
    try {
      const res = await receivePurchaseOrder(params);
      return { ...res, queued: false };
    } catch (err) {
      if (!isOfflineLikeError(err)) throw err;
    }
  }

  const validLines = params.lines.filter((l) => Number(l.receiveQuantity) > 0);
  if (validLines.length === 0) throw new Error('Enter a received quantity greater than 0.');
  if (!params.warehouseId) throw new Error('Select a destination warehouse.');

  const pos = await loadSnapshotCollection<PurchaseOrder>(params.organizationId, 'purchaseOrders');
  const po = pos.find((p) => p.id === params.purchaseOrderId);
  if (!po) throw new Error('Purchase order not found locally.');
  if (po.status !== 'sent' && po.status !== 'partially_received') {
    throw new Error('Only sent or partially received purchase orders can receive stock.');
  }

  const lineMap = new Map(
    validLines.map((l) => [l.productId, { receiveQuantity: Number(l.receiveQuantity), unitCost: Number(l.unitCost) }]),
  );

  let totalReceivedValue = 0;
  const receiptItems: PurchaseReceipt['items'] = [];
  const updatedPoItems = (po.items || []).map((item) => {
    const inc = lineMap.get(item.productId);
    if (!inc) return item;
    const already = Number(item.receivedQuantity || 0);
    const remaining = Math.max(0, Number(item.quantity) - already);
    if (inc.receiveQuantity > remaining) {
      throw new Error(`Cannot receive ${inc.receiveQuantity} of ${item.productName || item.sku}: only ${remaining} remaining.`);
    }
    const lineTotal = inc.receiveQuantity * inc.unitCost;
    totalReceivedValue += lineTotal;
    receiptItems.push({
      productId: item.productId,
      productName: item.productName || item.productId,
      sku: item.sku || '',
      orderedQuantity: Number(item.quantity),
      receivedQuantity: inc.receiveQuantity,
      unitCost: inc.unitCost,
      lineTotal,
    });
    return { ...item, receivedQuantity: already + inc.receiveQuantity };
  });

  if (receiptItems.length === 0) throw new Error('No matching purchase order line items to receive.');

  const grnSeq = await allocateLocalSequence(params.organizationId, 'GRN');
  const receiptNumber = `${params.settings.documentPrefixes?.goodsReceived || 'GRN'}-OFF${String(grnSeq).padStart(4, '0')}`;
  const receiptId = makeEntityId('grn');

  let billId = '';
  let billNumber = '';
  if (params.autoCreateBill && params.canManageBills) {
    const billSeq = await allocateLocalSequence(params.organizationId, 'BILL');
    billNumber = `BL-OFF${String(billSeq).padStart(4, '0')}`;
    billId = makeEntityId('bill');
  }

  const nextPoStatus: PurchaseOrder['status'] = updatedPoItems.every(
    (it) => Number(it.receivedQuantity || 0) >= Number(it.quantity),
  )
    ? 'received'
    : 'partially_received';

  const ts = nowIso();
  const products = await loadSnapshotCollection<Product>(params.organizationId, 'products');
  const updatedProducts = [...products];
  const movs: InventoryMovement[] = [];

  for (const rItem of receiptItems) {
    const idx = updatedProducts.findIndex((p) => p.id === rItem.productId);
    if (idx < 0) continue;
    const prod = updatedProducts[idx];
    const { warehouseStocks, currentWhQty } = resolveLocalWarehouseStockState(prod, params.warehouseId);
    const newTotal = Number(prod.stockQty || 0) + rItem.receivedQuantity;
    warehouseStocks[params.warehouseId] = currentWhQty + rItem.receivedQuantity;
    const movId = makeEntityId('mov');
    movs.push({
      id: movId,
      organizationId: params.organizationId,
      productId: rItem.productId,
      productName: prod.name,
      sku: prod.sku,
      warehouseId: params.warehouseId,
      movementType: 'purchase_received',
      quantityDelta: rItem.receivedQuantity,
      balanceAfter: newTotal,
      unitCost: rItem.unitCost,
      referenceType: 'purchase_receipt',
      referenceId: receiptId,
      referenceNumber: receiptNumber,
      reason: `Goods received against ${po.orderNumber}`,
      actorUid: params.actorUid,
      actorName: params.actorName,
      createdAt: ts,
    });
    updatedProducts[idx] = {
      ...prod,
      stockQty: newTotal,
      warehouseStocks,
      purchaseCost: rItem.unitCost !== prod.purchaseCost ? rItem.unitCost : prod.purchaseCost,
      lastMovementId: movId,
      updatedBy: params.actorUid,
      updatedAt: ts,
    };
  }

  await saveSnapshotCollection(params.organizationId, 'products', updatedProducts);
  await patchSnapshot<InventoryMovement>(params.organizationId, 'inventoryMovements', (m) => [...movs, ...m]);
  await patchSnapshot<PurchaseReceipt>(params.organizationId, 'purchaseReceipts', (rows) => [
    {
      id: receiptId,
      organizationId: params.organizationId,
      receiptNumber,
      purchaseOrderId: params.purchaseOrderId,
      supplierId: po.supplierId,
      warehouseId: params.warehouseId,
      items: receiptItems,
      receivedBy: params.actorUid,
      receivedAt: ts,
      notes: params.notes,
      createdAt: ts,
    },
    ...rows,
  ]);
  await patchSnapshot<PurchaseOrder>(params.organizationId, 'purchaseOrders', (rows) =>
    rows.map((p) => (p.id === params.purchaseOrderId ? { ...p, items: updatedPoItems, status: nextPoStatus, updatedAt: ts } : p)),
  );

  const touched: SyncCollectionName[] = ['products', 'inventoryMovements', 'purchaseReceipts', 'purchaseOrders'];
  if (billId && billNumber) {
    touched.push('supplierBills');
    await patchSnapshot<SupplierBill>(params.organizationId, 'supplierBills', (rows) => [
      {
        id: billId,
        organizationId: params.organizationId,
        billNumber,
        supplierId: po.supplierId,
        purchaseOrderId: params.purchaseOrderId,
        totalAmount: totalReceivedValue,
        paidAmount: 0,
        status: 'unpaid',
        dueDate: params.billDueDate || '',
        createdBy: params.actorUid,
        createdAt: ts,
        updatedAt: ts,
      },
      ...rows,
    ]);
  }
  if (totalReceivedValue > 0) {
    touched.push('suppliers');
    await patchSnapshot<Supplier>(params.organizationId, 'suppliers', (rows) =>
      rows.map((s) =>
        s.id === po.supplierId
          ? {
              ...s,
              totalPurchaseValue: Number(s.totalPurchaseValue || 0) + totalReceivedValue,
              outstandingBalance: billId ? Number(s.outstandingBalance || 0) + totalReceivedValue : s.outstandingBalance,
              updatedAt: ts,
            }
          : s,
      ),
    );
  }

  await queueOfflineMutation({
    organizationId: params.organizationId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    operationType: 'RECEIVE_PURCHASE_ORDER',
    summary: `Receive ${receiptNumber} for ${po.orderNumber}`,
    entityRefs: [
      { collection: 'purchaseReceipts', id: receiptId },
      { collection: 'purchaseOrders', id: params.purchaseOrderId },
    ],
    idempotencyKey: `RECEIVE_PURCHASE_ORDER:${receiptId}`,
    payload: {
      ...params,
      preAllocatedReceiptId: receiptId,
      ...(billId ? { preAllocatedBillId: billId } : {}),
    },
    touchedCollections: touched,
  });

  return { receiptId, receiptNumber, totalReceivedValue, queued: true };
}

export async function createSupplierBillOfflineAware(
  params: Parameters<typeof createSupplierBill>[0],
): Promise<{ billId: string; queued: boolean }> {
  if (isDeviceOnline()) {
    try {
      const billId = await createSupplierBill(params);
      return { billId, queued: false };
    } catch (err) {
      if (!isOfflineLikeError(err)) throw err;
    }
  }

  const totalAmount = Math.max(0, Number(params.totalAmount) || 0);
  if (!params.supplierId) throw new Error('Select a supplier.');
  if (totalAmount <= 0) throw new Error('Bill amount must be greater than zero.');

  let billNumber = (params.billNumber || '').trim().toUpperCase();
  if (!billNumber) {
    const seq = await allocateLocalSequence(params.organizationId, 'BILL');
    billNumber = `BL-OFF${String(seq).padStart(4, '0')}`;
  }
  const billId = makeEntityId('bill');
  const ts = nowIso();

  await patchSnapshot<SupplierBill>(params.organizationId, 'supplierBills', (rows) => [
    {
      id: billId,
      organizationId: params.organizationId,
      billNumber,
      supplierId: params.supplierId,
      ...(params.purchaseOrderId ? { purchaseOrderId: params.purchaseOrderId } : {}),
      totalAmount,
      paidAmount: 0,
      status: 'unpaid',
      dueDate: params.dueDate || '',
      createdBy: params.actorUid,
      createdAt: ts,
      updatedAt: ts,
    },
    ...rows,
  ]);
  await patchSnapshot<Supplier>(params.organizationId, 'suppliers', (rows) =>
    rows.map((s) =>
      s.id === params.supplierId
        ? { ...s, outstandingBalance: Number(s.outstandingBalance || 0) + totalAmount, updatedAt: ts }
        : s,
    ),
  );

  await queueOfflineMutation({
    organizationId: params.organizationId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    operationType: 'CREATE_SUPPLIER_BILL',
    summary: `Record supplier bill ${billNumber}`,
    entityRefs: [{ collection: 'supplierBills', id: billId }],
    idempotencyKey: `CREATE_SUPPLIER_BILL:${billId}`,
    payload: { ...params, preAllocatedId: billId, billNumber },
    touchedCollections: ['supplierBills', 'suppliers'],
  });

  return { billId, queued: true };
}

export async function recordSupplierPaymentOfflineAware(
  params: Parameters<typeof recordSupplierPayment>[0],
): Promise<{ paymentId: string; queued: boolean }> {
  if (isDeviceOnline()) {
    try {
      const paymentId = await recordSupplierPayment(params);
      return { paymentId, queued: false };
    } catch (err) {
      if (!isOfflineLikeError(err)) throw err;
    }
  }

  const amount = Number(params.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Payment amount must be greater than zero.');
  const bills = await loadSnapshotCollection<SupplierBill>(params.organizationId, 'supplierBills');
  const bill = bills.find((b) => b.id === params.billId);
  if (!bill) throw new Error('Supplier bill not found locally.');

  const remaining = Math.max(0, Number(bill.totalAmount) - Number(bill.paidAmount || 0));
  if (amount > remaining + 0.001) {
    throw new Error(`Payment exceeds remaining bill balance (${remaining}).`);
  }

  const seq = await allocateLocalSequence(params.organizationId, 'SPAY');
  const paymentNumber = `PAY-OFF${String(seq).padStart(4, '0')}`;
  const paymentId = makeEntityId('spay');
  const ts = nowIso();
  const newPaid = Number(bill.paidAmount || 0) + amount;
  const newStatus: SupplierBill['status'] = newPaid >= Number(bill.totalAmount) - 0.001 ? 'paid' : 'partially_paid';

  await patchSnapshot<SupplierPayment>(params.organizationId, 'supplierPayments', (rows) => [
    {
      id: paymentId,
      organizationId: params.organizationId,
      paymentNumber,
      supplierId: bill.supplierId,
      billId: params.billId,
      amount,
      method: params.method || 'Bank transfer',
      reference: params.reference || '',
      paidBy: params.actorUid,
      createdAt: ts,
    },
    ...rows,
  ]);
  await patchSnapshot<SupplierBill>(params.organizationId, 'supplierBills', (rows) =>
    rows.map((b) => (b.id === params.billId ? { ...b, paidAmount: newPaid, status: newStatus, updatedAt: ts } : b)),
  );
  await patchSnapshot<Supplier>(params.organizationId, 'suppliers', (rows) =>
    rows.map((s) =>
      s.id === bill.supplierId
        ? { ...s, outstandingBalance: Math.max(0, Number(s.outstandingBalance || 0) - amount), updatedAt: ts }
        : s,
    ),
  );

  await queueOfflineMutation({
    organizationId: params.organizationId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    operationType: 'RECORD_SUPPLIER_PAYMENT',
    summary: `Supplier payment ${paymentNumber} (${amount})`,
    entityRefs: [
      { collection: 'supplierPayments', id: paymentId },
      { collection: 'supplierBills', id: params.billId },
    ],
    idempotencyKey: `RECORD_SUPPLIER_PAYMENT:${paymentId}`,
    payload: { ...params, preAllocatedId: paymentId },
    touchedCollections: ['supplierPayments', 'supplierBills', 'suppliers'],
  });

  return { paymentId, queued: true };
}

// ---------------------------------------------------------------------------
// Image Path Patch Helper (when picking/removing images offline on existing entities)
// ---------------------------------------------------------------------------

export async function patchEntityImageOfflineAware(params: {
  organizationId: string;
  collectionName: 'products' | 'categories' | 'suppliers';
  entityId: string;
  storagePath: string;
  assetId: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const pathField = params.collectionName === 'suppliers' ? 'logoStoragePath' : 'imageStoragePath';
  const assetField = params.collectionName === 'suppliers' ? 'logoAssetId' : 'imageAssetId';
  const updates = {
    [pathField]: params.storagePath,
    [assetField]: params.assetId,
  };

  if (isDeviceOnline()) {
    try {
      await updateDoc(doc(db, params.collectionName, params.entityId), {
        ...updates,
        updatedAt: serverTimestamp(),
      });
      return;
    } catch (err) {
      if (!isOfflineLikeError(err)) throw err;
    }
  }

  const ts = nowIso();
  if (params.collectionName === 'products') {
    await patchSnapshot<Product>(params.organizationId, 'products', (rows) =>
      rows.map((r) => (r.id === params.entityId ? { ...r, ...updates, updatedAt: ts } : r)),
    );
    await queueOfflineMutation({
      organizationId: params.organizationId,
      actorUid: params.actorUid,
      actorName: params.actorName,
      operationType: 'UPDATE_PRODUCT',
      summary: `Update product image reference`,
      entityRefs: [{ collection: 'products', id: params.entityId }],
      payload: {
        productId: params.entityId,
        organizationId: params.organizationId,
        updates,
        actorUid: params.actorUid,
        actorName: params.actorName,
      },
      touchedCollections: ['products'],
    });
  } else if (params.collectionName === 'categories') {
    await patchSnapshot<Category>(params.organizationId, 'categories', (rows) =>
      rows.map((r) => (r.id === params.entityId ? { ...r, ...updates, updatedAt: ts } : r)),
    );
    await queueOfflineMutation({
      organizationId: params.organizationId,
      actorUid: params.actorUid,
      actorName: params.actorName,
      operationType: 'UPDATE_CATEGORY',
      summary: `Update category image reference`,
      entityRefs: [{ collection: 'categories', id: params.entityId }],
      payload: {
        organizationId: params.organizationId,
        categoryId: params.entityId,
        isEdit: true,
        data: updates,
        actorUid: params.actorUid,
        actorName: params.actorName,
      },
      touchedCollections: ['categories'],
    });
  } else {
    await patchSnapshot<Supplier>(params.organizationId, 'suppliers', (rows) =>
      rows.map((r) => (r.id === params.entityId ? { ...r, ...updates, updatedAt: ts } : r)),
    );
    await queueOfflineMutation({
      organizationId: params.organizationId,
      actorUid: params.actorUid,
      actorName: params.actorName,
      operationType: 'UPDATE_SUPPLIER',
      summary: `Update supplier logo reference`,
      entityRefs: [{ collection: 'suppliers', id: params.entityId }],
      payload: {
        organizationId: params.organizationId,
        supplierId: params.entityId,
        isEdit: true,
        data: updates,
        actorUid: params.actorUid,
        actorName: params.actorName,
      },
      touchedCollections: ['suppliers'],
    });
  }
}

export { formatDocumentNumber };
