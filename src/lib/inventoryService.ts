import {
  collection,
  deleteField,
  doc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  increment,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  DEFAULT_DOCUMENT_PREFIXES,
  DEFAULT_PAYMENT_METHODS,
  PRELOADED_AUTOMOTIVE_CATEGORIES,
} from './automotiveSeeds';
import { formatProductCode } from './formatters';
import type {
  Category,
  Invoice,
  InvoiceItem,
  MovementType,
  Organization,
  OrganizationSettings,
  Product,
  SupplierBill,
  UserProfile,
  Warehouse,
} from '../types/mentory';

export function makeEntityId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

export async function writeAuditLog(params: {
  organizationId: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const logId = makeEntityId('aud');
  try {
    await setDoc(doc(db, 'auditLogs', logId), {
      id: logId,
      organizationId: params.organizationId,
      action: params.action.slice(0, 100),
      entityType: params.entityType.slice(0, 80),
      entityId: params.entityId.slice(0, 128),
      summary: params.summary.slice(0, 400),
      actorUid: params.actorUid,
      actorName: params.actorName.slice(0, 120),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `auditLogs/${logId}`);
  }
}

export async function writePlatformAuditLog(params: {
  action: string;
  eventType: string;
  targetType: string;
  targetId: string;
  organizationId?: string;
  summary: string;
  actorUid: string;
  actorRole: string;
  actorEmail?: string;
  actorName?: string;
  previousState?: string;
  newState?: string;
  reason?: string;
}): Promise<void> {
  const logId = makeEntityId('paud');
  try {
    await setDoc(doc(db, 'platformAuditLogs', logId), {
      id: logId,
      action: params.action.slice(0, 100),
      eventType: params.eventType.slice(0, 80),
      targetType: params.targetType.slice(0, 80),
      targetId: params.targetId.slice(0, 128),
      ...(params.organizationId ? { organizationId: params.organizationId.slice(0, 128) } : {}),
      summary: params.summary.slice(0, 500),
      actorUid: params.actorUid,
      actorRole: params.actorRole.slice(0, 60),
      ...(params.actorEmail ? { actorEmail: params.actorEmail.slice(0, 160) } : {}),
      ...(params.actorName ? { actorName: params.actorName.slice(0, 120) } : {}),
      ...(params.previousState ? { previousState: params.previousState.slice(0, 400) } : {}),
      ...(params.newState ? { newState: params.newState.slice(0, 400) } : {}),
      ...(params.reason ? { reason: params.reason.slice(0, 500) } : {}),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking for non-admin telemetry actions
  }
}

export async function bootstrapOrganization(params: {
  uid: string;
  email: string;
  displayName: string;
  businessName: string;
  phone?: string;
  city?: string;
  country?: string;
  address?: string;
  hasExistingUserDoc?: boolean;
}): Promise<{
  organization: Organization;
  settings: OrganizationSettings;
  userProfile: UserProfile;
}> {
  const orgId = makeEntityId('org');
  const warehouseId = makeEntityId('wh');
  const now = serverTimestamp();

  const organization: Organization = {
    id: orgId,
    name: params.businessName.trim().slice(0, 160),
    legalName: params.businessName.trim().slice(0, 200),
    email: params.email.trim().toLowerCase().slice(0, 160),
    phone: (params.phone || '').trim().slice(0, 40),
    address: (params.address || '').trim().slice(0, 300),
    city: (params.city || 'Dar es Salaam').trim().slice(0, 100),
    country: (params.country || 'Tanzania').trim().slice(0, 100),
    ownerUid: params.uid,
    status: 'active',
    createdAt: now,
    updatedAt: now,
  };

  const settings: OrganizationSettings = {
    organizationId: orgId,
    currency: 'TZS',
    timezone: 'Africa/Dar_es_Salaam',
    dateFormat: 'DD/MM/YYYY',
    taxEnabled: false,
    taxLabel: 'VAT',
    defaultTaxRate: 0,
    skuPrefix: 'PRT',
    skuSeparator: '-',
    skuPadding: 6,
    allowNegativeStock: false,
    barcodeFormat: 'CODE128',
    defaultWarehouseId: warehouseId,
    paymentMethods: DEFAULT_PAYMENT_METHODS,
    documentPrefixes: DEFAULT_DOCUMENT_PREFIXES,
    notifyLowStock: true,
    notifyPurchaseReceipts: true,
    notifyUnpaidInvoices: true,
    updatedBy: params.uid,
    updatedAt: now,
  };

  const userProfile: UserProfile = {
    uid: params.uid,
    organizationId: orgId,
    organizationIds: [orgId],
    email: params.email.trim().toLowerCase(),
    displayName: params.displayName.trim().slice(0, 120) || 'Owner',
    fullName: params.displayName.trim().slice(0, 120) || 'Owner',
    phone: (params.phone || '').trim().slice(0, 40),
    role: 'owner',
    status: 'active',
    accountStatus: 'active',
    emailVerified: true,
    createdAt: now,
    updatedAt: now,
  };

  const defaultWarehouse: Warehouse = {
    id: warehouseId,
    organizationId: orgId,
    name: 'Main Spare-Parts Warehouse',
    code: 'MAIN',
    description: 'Primary storage facility',
    address: (params.address || '').trim().slice(0, 300),
    isDefault: true,
    isActive: true,
    createdBy: params.uid,
    createdAt: now,
    updatedAt: now,
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'organizations', orgId), organization);
  batch.set(doc(db, 'organizationSettings', orgId), settings);
  batch.set(doc(db, 'warehouses', warehouseId), defaultWarehouse);
  if (params.hasExistingUserDoc) {
    batch.update(doc(db, 'users', params.uid), {
      organizationId: orgId,
      organizationIds: [orgId],
      role: 'owner',
      displayName: userProfile.displayName,
      fullName: userProfile.fullName,
      phone: userProfile.phone,
      emailVerified: true,
      updatedAt: now,
    });
  } else {
    batch.set(doc(db, 'users', params.uid), userProfile);
  }

  for (const seed of PRELOADED_AUTOMOTIVE_CATEGORIES) {
    const catId = makeEntityId('cat');
    const category: Category = {
      id: catId,
      organizationId: orgId,
      name: seed.name,
      code: seed.code,
      description: seed.description,
      subcategories: seed.subcategories,
      productCount: 0,
      isActive: true,
      createdBy: params.uid,
      createdAt: now,
      updatedAt: now,
    };
    batch.set(doc(db, 'categories', catId), category);
  }

  const auditId = makeEntityId('aud');
  batch.set(doc(db, 'auditLogs', auditId), {
    id: auditId,
    organizationId: orgId,
    action: 'ORGANIZATION_CREATED',
    entityType: 'organization',
    entityId: orgId,
    summary: `Initialized MENTORY workspace "${organization.name}" with 12 automotive categories and default warehouse.`,
    actorUid: params.uid,
    actorName: userProfile.displayName,
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `organizations/${orgId}`);
  }

  return { organization, settings, userProfile };
}

export async function allocateNextSequence(
  organizationId: string,
  sequenceKey: string,
  minStart = 1,
): Promise<number> {
  const safeKey = sequenceKey.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'DEFAULT';
  const seqId = `${organizationId}_${safeKey}`.slice(0, 128);
  const seqRef = doc(db, 'documentSequences', seqId);
  const floorNum = Math.max(1, Math.floor(minStart || 1));

  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(seqRef);
      if (!snap.exists()) {
        tx.set(seqRef, {
          id: seqId,
          organizationId,
          sequenceKey: safeKey,
          nextNumber: floorNum + 1,
          updatedAt: serverTimestamp(),
        });
        return floorNum;
      }
      const current = Math.max(1, Number(snap.data().nextNumber || 1));
      const allocated = Math.max(current, floorNum);
      tx.update(seqRef, {
        nextNumber: allocated + 1,
        updatedAt: serverTimestamp(),
      });
      return allocated;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `documentSequences/${seqId}`);
  }
}

export async function generateUniqueProductCode(
  organizationId: string,
  settings: Partial<Pick<OrganizationSettings, 'skuPrefix' | 'skuSeparator' | 'skuPadding'>> | null | undefined,
  categoryCode: string,
): Promise<string> {
  const prefix = settings?.skuPrefix || 'PRT';
  const separator = settings?.skuSeparator ?? '-';
  const padding = settings?.skuPadding ?? 6;
  const cleanCat = (categoryCode || 'GEN').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || 'GEN';
  const cleanPrefix = prefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'PRT';

  const usedCodes = new Set<string>();
  let maxExistingNum = 0;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'products'),
        where('organizationId', '==', organizationId),
        limit(1000),
      ),
    );
    const patternPrefix = `${cleanPrefix}${separator}${cleanCat}${separator}`;
    for (const d of snap.docs) {
      const data = d.data();
      const code = String(data.productCode || '').trim().toUpperCase();
      const sku = String(data.sku || '').trim().toUpperCase();
      if (code) usedCodes.add(code);
      if (sku) usedCodes.add(sku);
      for (const candidate of [code, sku]) {
        if (candidate.startsWith(patternPrefix)) {
          const tail = candidate.slice(patternPrefix.length);
          if (/^\d+$/.test(tail)) {
            maxExistingNum = Math.max(maxExistingNum, Number(tail));
          }
        }
      }
    }
  } catch {
    // Proceed with sequence allocation even if pre-scan fails
  }

  let minStart = maxExistingNum + 1;
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const seqNum = await allocateNextSequence(organizationId, `PRD_${cleanCat}`, minStart);
    const candidate = formatProductCode(cleanPrefix, separator, cleanCat, seqNum, padding);
    if (!usedCodes.has(candidate.toUpperCase())) {
      return candidate;
    }
    minStart = seqNum + 1;
  }

  const fallbackSeq = await allocateNextSequence(organizationId, `PRD_${cleanCat}`, minStart);
  return formatProductCode(cleanPrefix, separator, cleanCat, fallbackSeq, padding);
}

export async function ensureUniqueSkuAndCode(params: {
  organizationId: string;
  sku: string;
  productCode: string;
  excludeProductId?: string;
}): Promise<void> {
  const normalizedSku = params.sku.trim().toUpperCase();
  const normalizedCode = params.productCode.trim().toUpperCase();

  try {
    const snap = await getDocs(
      query(
        collection(db, 'products'),
        where('organizationId', '==', params.organizationId),
        limit(1000),
      ),
    );
    const skuClash = snap.docs.find((d) => {
      if (d.id === params.excludeProductId) return false;
      return String(d.data().sku || '').trim().toUpperCase() === normalizedSku;
    });
    if (skuClash) {
      throw new Error(`Duplicate SKU "${normalizedSku}" already exists on product "${skuClash.data().name}".`);
    }

    const codeClash = snap.docs.find((d) => {
      if (d.id === params.excludeProductId) return false;
      return String(d.data().productCode || '').trim().toUpperCase() === normalizedCode;
    });
    if (codeClash) {
      throw new Error(`Duplicate Product Code "${normalizedCode}" already exists on product "${codeClash.data().name}".`);
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Duplicate ')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.LIST, 'products');
  }
}

export async function createProductRecord(params: {
  product: Omit<Product, 'id' | 'createdAt' | 'updatedAt' | 'lastMovementId'>;
  openingStockQty: number;
  warehouseId: string;
  actorUid: string;
  actorName: string;
  preAllocatedId?: string;
}): Promise<string> {
  const productId = params.preAllocatedId || makeEntityId('prd');
  const sku = params.product.sku.trim().toUpperCase();
  const productCode = params.product.productCode.trim().toUpperCase();
  if (!sku || !productCode) {
    throw new Error('SKU and Product Code are required.');
  }

  await ensureUniqueSkuAndCode({
    organizationId: params.product.organizationId,
    sku,
    productCode,
  });

  const openingQty = Math.max(0, Number(params.openingStockQty) || 0);
  const warehouseId = (params.warehouseId || params.product.defaultWarehouseId || '').trim();
  if (openingQty > 0 && !warehouseId) {
    throw new Error('Select a warehouse for the opening stock balance.');
  }

  const warehouseStocks: Record<string, number> = {};
  if (warehouseId) {
    warehouseStocks[warehouseId] = openingQty;
  }

  const batch = writeBatch(db);
  const now = serverTimestamp();

  let movementId: string | undefined;
  if (openingQty > 0) {
    movementId = makeEntityId('mov');
    batch.set(doc(db, 'inventoryMovements', movementId), {
      id: movementId,
      organizationId: params.product.organizationId,
      productId,
      productName: params.product.name.slice(0, 200),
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
      actorName: params.actorName.slice(0, 120),
      createdAt: now,
    });
  }

  const productPayload: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params.product)) {
    if (v !== undefined) {
      productPayload[k] = v;
    }
  }
  productPayload.id = productId;
  productPayload.sku = sku;
  productPayload.productCode = productCode;
  productPayload.stockQty = openingQty;
  productPayload.reservedQty = 0;
  productPayload.defaultWarehouseId = warehouseId;
  productPayload.warehouseStocks = warehouseStocks;
  productPayload.createdBy = params.actorUid;
  productPayload.updatedBy = params.actorUid;
  productPayload.createdAt = now;
  productPayload.updatedAt = now;
  if (movementId) {
    productPayload.lastMovementId = movementId;
  }

  batch.set(doc(db, 'products', productId), productPayload);

  // Increment category product count
  batch.update(doc(db, 'categories', params.product.categoryId), {
    productCount: increment(1),
    updatedAt: now,
  });

  // Low stock / out of stock notification if applicable
  if (openingQty <= params.product.reorderLevel) {
    const notifId = makeEntityId('ntf');
    const isZero = openingQty <= 0;
    batch.set(doc(db, 'notifications', notifId), {
      id: notifId,
      organizationId: params.product.organizationId,
      type: isZero ? 'out_of_stock' : 'low_stock',
      title: (isZero ? `Out of stock: ${params.product.name}` : `Low stock alert: ${params.product.name}`).slice(0, 160),
      message: `${sku} has ${openingQty} ${params.product.unit} available (reorder level: ${params.product.reorderLevel}).`.slice(0, 500),
      entityId: productId,
      isRead: false,
      createdAt: now,
    });
  }

  const auditId = makeEntityId('aud');
  batch.set(doc(db, 'auditLogs', auditId), {
    id: auditId,
    organizationId: params.product.organizationId,
    action: 'PRODUCT_CREATED',
    entityType: 'product',
    entityId: productId,
    summary: `Registered product "${params.product.name}" (${sku} / ${productCode}) with opening stock ${openingQty}.`,
    actorUid: params.actorUid,
    actorName: params.actorName.slice(0, 120),
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `products/${productId}`);
  }

  return productId;
}

export async function updateProductDetails(params: {
  productId: string;
  organizationId: string;
  updates: Partial<Omit<Product, 'wholesalePrice'>> & { wholesalePrice?: number | null };
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const cleanUpdates: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params.updates)) {
    if (v !== undefined) {
      cleanUpdates[k] = v;
    }
  }
  if (cleanUpdates.wholesalePrice === null) {
    cleanUpdates.wholesalePrice = deleteField();
  }
  // Enforce business rule: never silently alter stock fields during product edits
  delete cleanUpdates.stockQty;
  delete cleanUpdates.reservedQty;
  delete cleanUpdates.warehouseStocks;
  delete cleanUpdates.lastMovementId;
  delete cleanUpdates.createdAt;
  delete cleanUpdates.createdBy;
  delete cleanUpdates.id;
  delete cleanUpdates.organizationId;

  if (typeof cleanUpdates.sku === 'string' && typeof cleanUpdates.productCode === 'string') {
    const sku = cleanUpdates.sku.trim().toUpperCase();
    const productCode = cleanUpdates.productCode.trim().toUpperCase();
    await ensureUniqueSkuAndCode({
      organizationId: params.organizationId,
      sku,
      productCode,
      excludeProductId: params.productId,
    });
    cleanUpdates.sku = sku;
    cleanUpdates.productCode = productCode;
  }

  cleanUpdates.updatedBy = params.actorUid;
  cleanUpdates.updatedAt = serverTimestamp();

  try {
    await updateDoc(doc(db, 'products', params.productId), cleanUpdates);
    await writeAuditLog({
      organizationId: params.organizationId,
      action: 'PRODUCT_UPDATED',
      entityType: 'product',
      entityId: params.productId,
      summary: `Updated product "${cleanUpdates.name || params.productId}" details.`,
      actorUid: params.actorUid,
      actorName: params.actorName,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `products/${params.productId}`);
  }
}

export function formatDocumentNumber(
  prefix: string,
  seqNumber: number,
  padding = 6,
): string {
  const cleanPrefix = (prefix || 'DOC').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'DOC';
  const numStr = String(Math.max(1, seqNumber)).padStart(Math.max(4, padding), '0');
  return `${cleanPrefix}-${numStr}`;
}

function resolveWarehouseStockState(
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

export async function recordInventoryMovement(params: {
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
  preAllocatedId?: string;
}): Promise<void> {
  const qty = Math.abs(Number(params.quantity));
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error('Movement quantity must be greater than zero.');
  }

  const productRef = doc(db, 'products', params.productId);
  const movementId = params.preAllocatedId || makeEntityId('mov');
  const movementRef = doc(db, 'inventoryMovements', movementId);

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(productRef);
      if (!snap.exists()) {
        throw new Error('Product record not found.');
      }
      const product = snap.data() as Product;
      if (product.organizationId !== params.organizationId) {
        throw new Error('Unauthorized product access.');
      }

      const currentTotal = Number(product.stockQty || 0);
      const { warehouseStocks, currentWhQty } = resolveWarehouseStockState(
        product,
        params.warehouseId,
      );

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
        warehouseStocks[params.targetWarehouseId] =
          Number(warehouseStocks[params.targetWarehouseId] ?? 0) + qty;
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
          throw new Error(
            `Negative stock is disabled. Available stock in selected warehouse is ${currentWhQty}.`,
          );
        }

        warehouseStocks[params.warehouseId] = currentWhQty + delta;
      }

      tx.set(movementRef, {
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
        actorName: params.actorName.slice(0, 120),
        createdAt: serverTimestamp(),
      });

      tx.update(productRef, {
        stockQty: newTotal,
        warehouseStocks,
        lastMovementId: movementId,
        updatedBy: params.actorUid,
        updatedAt: serverTimestamp(),
      });

      if (
        (params.notifyLowStock ?? true) &&
        newTotal <= product.reorderLevel &&
        params.movementType !== 'warehouse_transfer'
      ) {
        const notifId = makeEntityId('ntf');
        tx.set(doc(db, 'notifications', notifId), {
          id: notifId,
          organizationId: params.organizationId,
          type: newTotal <= 0 ? 'out_of_stock' : 'low_stock',
          title: (newTotal <= 0 ? `Out of stock: ${product.name}` : `Low stock alert: ${product.name}`).slice(0, 160),
          message: `${product.sku} dropped to ${newTotal} ${product.unit} (reorder level: ${product.reorderLevel}).`.slice(0, 500),
          entityId: params.productId,
          isRead: false,
          createdAt: serverTimestamp(),
        });
      }

      const auditId = makeEntityId('aud');
      tx.set(doc(db, 'auditLogs', auditId), {
        id: auditId,
        organizationId: params.organizationId,
        action: `STOCK_${params.movementType.toUpperCase()}`,
        entityType: 'product',
        entityId: params.productId,
        summary: `${params.movementType} (${delta >= 0 ? `+${delta}` : delta}) on ${product.sku}. Reason: ${params.reason}`,
        actorUid: params.actorUid,
        actorName: params.actorName.slice(0, 120),
        createdAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Negative stock') ||
        error.message.includes('Insufficient stock') ||
        error.message.includes('destination warehouse'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `products/${params.productId}`);
  }
}

export async function createOrUpdatePurchaseOrder(params: {
  organizationId: string;
  settings: OrganizationSettings;
  existingOrder?: {
    id: string;
    orderNumber: string;
    status: 'draft' | 'sent' | 'partially_received' | 'received' | 'cancelled';
  };
  supplierId: string;
  supplierName: string;
  status: 'draft' | 'sent';
  orderDate: string;
  expectedDeliveryDate: string;
  paymentTerms: string;
  notes: string;
  items: Array<{
    productId: string;
    productName: string;
    sku: string;
    quantity: number;
    unitCost: number;
    discount: number;
    taxAmount: number;
    lineTotal: number;
  }>;
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  totalAmount: number;
  actorUid: string;
  actorName: string;
  preAllocatedId?: string;
}): Promise<string> {
  if (!params.supplierId) {
    throw new Error('Select a supplier for this purchase order.');
  }
  if (!params.items.length || params.items.length > 100) {
    throw new Error('Purchase order must contain between 1 and 100 line items.');
  }

  const isEdit = Boolean(params.existingOrder);
  const poId = params.existingOrder?.id || params.preAllocatedId || makeEntityId('po');
  let orderNumber = params.existingOrder?.orderNumber || '';
  if (!orderNumber) {
    const seq = await allocateNextSequence(params.organizationId, 'PO');
    orderNumber = formatDocumentNumber(params.settings.documentPrefixes?.purchaseOrder || 'PO', seq);
  }

  const sanitizedItems = params.items.map((it) => ({
    productId: it.productId,
    productName: it.productName.slice(0, 200),
    sku: it.sku.slice(0, 80),
    quantity: Math.max(1, Number(it.quantity) || 1),
    receivedQuantity: 0,
    unitCost: Math.max(0, Number(it.unitCost) || 0),
    discount: Math.max(0, Number(it.discount) || 0),
    taxAmount: Math.max(0, Number(it.taxAmount) || 0),
    lineTotal: Math.max(0, Number(it.lineTotal) || 0),
  }));

  const now = serverTimestamp();

  try {
    if (isEdit) {
      await updateDoc(doc(db, 'purchaseOrders', poId), {
        supplierId: params.supplierId,
        supplierName: params.supplierName.slice(0, 160),
        status: params.status,
        orderDate: params.orderDate.slice(0, 40),
        expectedDeliveryDate: params.expectedDeliveryDate.slice(0, 40),
        items: sanitizedItems,
        subtotal: Math.max(0, params.subtotal),
        discountTotal: Math.max(0, params.discountTotal),
        taxTotal: Math.max(0, params.taxTotal),
        totalAmount: Math.max(0, params.totalAmount),
        paymentTerms: params.paymentTerms.slice(0, 120),
        notes: params.notes.slice(0, 1500),
        updatedAt: now,
      });
    } else {
      await setDoc(doc(db, 'purchaseOrders', poId), {
        id: poId,
        organizationId: params.organizationId,
        orderNumber,
        supplierId: params.supplierId,
        supplierName: params.supplierName.slice(0, 160),
        status: params.status,
        orderDate: params.orderDate.slice(0, 40),
        expectedDeliveryDate: params.expectedDeliveryDate.slice(0, 40),
        items: sanitizedItems,
        subtotal: Math.max(0, params.subtotal),
        discountTotal: Math.max(0, params.discountTotal),
        taxTotal: Math.max(0, params.taxTotal),
        totalAmount: Math.max(0, params.totalAmount),
        paymentTerms: params.paymentTerms.slice(0, 120),
        notes: params.notes.slice(0, 1500),
        createdBy: params.actorUid,
        createdAt: now,
        updatedAt: now,
      });
    }

    await writeAuditLog({
      organizationId: params.organizationId,
      action: isEdit ? 'PURCHASE_ORDER_UPDATED' : 'PURCHASE_ORDER_CREATED',
      entityType: 'purchaseOrder',
      entityId: poId,
      summary: `${isEdit ? 'Updated' : 'Created'} Purchase Order ${orderNumber} for ${params.supplierName} (${params.status}). Stock unchanged until receipt.`,
      actorUid: params.actorUid,
      actorName: params.actorName,
    });
  } catch (error) {
    handleFirestoreError(
      error,
      isEdit ? OperationType.UPDATE : OperationType.CREATE,
      `purchaseOrders/${poId}`,
    );
  }

  return poId;
}

export async function updatePurchaseOrderStatus(params: {
  organizationId: string;
  purchaseOrderId: string;
  orderNumber: string;
  status: 'sent' | 'cancelled';
  actorUid: string;
  actorName: string;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'purchaseOrders', params.purchaseOrderId), {
      status: params.status,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      organizationId: params.organizationId,
      action: `PURCHASE_ORDER_${params.status.toUpperCase()}`,
      entityType: 'purchaseOrder',
      entityId: params.purchaseOrderId,
      summary: `Marked Purchase Order ${params.orderNumber} as ${params.status}.`,
      actorUid: params.actorUid,
      actorName: params.actorName,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `purchaseOrders/${params.purchaseOrderId}`);
  }
}

export async function receivePurchaseOrder(params: {
  organizationId: string;
  settings: OrganizationSettings;
  purchaseOrderId: string;
  warehouseId: string;
  lines: Array<{
    productId: string;
    receiveQuantity: number;
    unitCost: number;
  }>;
  notes: string;
  autoCreateBill?: boolean;
  canManageBills?: boolean;
  billDueDate?: string;
  actorUid: string;
  actorName: string;
  preAllocatedReceiptId?: string;
  preAllocatedBillId?: string;
}): Promise<{ receiptId: string; receiptNumber: string; totalReceivedValue: number }> {
  const validLines = params.lines.filter((l) => Number(l.receiveQuantity) > 0);
  if (validLines.length === 0) {
    throw new Error('Enter a received quantity greater than 0 for at least one line item.');
  }
  if (!params.warehouseId) {
    throw new Error('Select a destination warehouse for receiving goods.');
  }

  const grnSeq = await allocateNextSequence(params.organizationId, 'GRN');
  const receiptNumber = formatDocumentNumber(
    params.settings.documentPrefixes?.goodsReceived || 'GRN',
    grnSeq,
  );
  const receiptId = params.preAllocatedReceiptId || makeEntityId('grn');

  let billNumber = '';
  let billId = '';
  if (params.autoCreateBill && params.canManageBills) {
    const billSeq = await allocateNextSequence(params.organizationId, 'BILL');
    billNumber = formatDocumentNumber('BL', billSeq);
    billId = params.preAllocatedBillId || makeEntityId('bill');
  }

  const poRef = doc(db, 'purchaseOrders', params.purchaseOrderId);
  const receiptRef = doc(db, 'purchaseReceipts', receiptId);

  const costUpdates: Array<{
    productId: string;
    newCost: number;
    supplierName: string;
    costHistory: Array<{ cost: number; supplierName?: string; recordedAt: string; reference?: string }>;
  }> = [];

  let totalReceivedValue = 0;
  let supplierIdForUpdate = '';

  try {
    await runTransaction(db, async (tx) => {
      // 1. ALL READS FIRST
      const poSnap = await tx.get(poRef);
      if (!poSnap.exists()) {
        throw new Error('Purchase order not found.');
      }
      const po = poSnap.data() as {
        organizationId: string;
        orderNumber: string;
        supplierId: string;
        supplierName?: string;
        status: 'draft' | 'sent' | 'partially_received' | 'received' | 'cancelled';
        items: Array<{
          productId: string;
          productName?: string;
          sku?: string;
          quantity: number;
          receivedQuantity?: number;
          unitCost: number;
          discount?: number;
          taxAmount?: number;
          lineTotal: number;
        }>;
      };

      if (po.organizationId !== params.organizationId) {
        throw new Error('Unauthorized purchase order access.');
      }
      if (po.status !== 'sent' && po.status !== 'partially_received') {
        throw new Error('Only sent or partially received purchase orders can receive stock.');
      }

      supplierIdForUpdate = po.supplierId;

      const uniqueProductIds = Array.from(new Set(validLines.map((l) => l.productId)));
      const productSnaps = new Map<string, Product>();
      for (const pid of uniqueProductIds) {
        const pSnap = await tx.get(doc(db, 'products', pid));
        if (!pSnap.exists()) {
          throw new Error(`Product ${pid} not found.`);
        }
        const prod = pSnap.data() as Product;
        if (prod.organizationId !== params.organizationId) {
          throw new Error(`Unauthorized access to product ${prod.name}.`);
        }
        productSnaps.set(pid, prod);
      }

      // 2. COMPUTE ALL STATE TRANSITIONS
      const lineMap = new Map<string, { receiveQuantity: number; unitCost: number }>();
      for (const l of validLines) {
        const existingEntry = lineMap.get(l.productId);
        if (existingEntry) {
          existingEntry.receiveQuantity += Number(l.receiveQuantity);
          existingEntry.unitCost = Math.max(0, Number(l.unitCost) || 0);
        } else {
          lineMap.set(l.productId, {
            receiveQuantity: Number(l.receiveQuantity),
            unitCost: Math.max(0, Number(l.unitCost) || 0),
          });
        }
      }

      const receiptItems: Array<{
        productId: string;
        productName: string;
        sku: string;
        orderedQuantity: number;
        receivedQuantity: number;
        unitCost: number;
        lineTotal: number;
      }> = [];

      const updatedPoItems = po.items.map((item) => {
        const incoming = lineMap.get(item.productId);
        if (!incoming) return item;

        const alreadyReceived = Number(item.receivedQuantity || 0);
        const remaining = Math.max(0, Number(item.quantity) - alreadyReceived);
        const qty = incoming.receiveQuantity;

        if (qty > remaining) {
          throw new Error(
            `Cannot receive ${qty} of ${item.productName || item.sku}: only ${remaining} remaining on ${po.orderNumber}.`,
          );
        }

        const unitCost = incoming.unitCost;
        const lineTotal = qty * unitCost;
        totalReceivedValue += lineTotal;

        receiptItems.push({
          productId: item.productId,
          productName: item.productName || item.productId,
          sku: item.sku || '',
          orderedQuantity: Number(item.quantity),
          receivedQuantity: qty,
          unitCost,
          lineTotal,
        });

        return {
          ...item,
          receivedQuantity: alreadyReceived + qty,
        };
      });

      if (receiptItems.length === 0) {
        throw new Error('No matching purchase order line items to receive.');
      }

      const allComplete = updatedPoItems.every(
        (it) => Number(it.receivedQuantity || 0) >= Number(it.quantity),
      );
      const nextPoStatus = allComplete ? 'received' : 'partially_received';

      // 3. ALL WRITES
      const now = serverTimestamp();

      for (const rItem of receiptItems) {
        const prod = productSnaps.get(rItem.productId)!;
        const { warehouseStocks, currentWhQty } = resolveWarehouseStockState(
          prod,
          params.warehouseId,
        );
        const newTotal = Number(prod.stockQty || 0) + rItem.receivedQuantity;
        warehouseStocks[params.warehouseId] = currentWhQty + rItem.receivedQuantity;

        const movId = makeEntityId('mov');
        tx.set(doc(db, 'inventoryMovements', movId), {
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
          reason: `Goods received against ${po.orderNumber} from ${po.supplierName || po.supplierId}`,
          actorUid: params.actorUid,
          actorName: params.actorName.slice(0, 120),
          createdAt: now,
        });

        tx.update(doc(db, 'products', rItem.productId), {
          stockQty: newTotal,
          warehouseStocks,
          lastMovementId: movId,
          updatedBy: params.actorUid,
          updatedAt: now,
        });

        if (rItem.unitCost !== prod.purchaseCost) {
          const history = [...(prod.costHistory || [])];
          history.unshift({
            cost: rItem.unitCost,
            supplierName: po.supplierName || '',
            recordedAt: new Date().toISOString().slice(0, 10),
            reference: receiptNumber,
          });
          costUpdates.push({
            productId: rItem.productId,
            newCost: rItem.unitCost,
            supplierName: po.supplierName || '',
            costHistory: history.slice(0, 50),
          });
        }
      }

      tx.set(receiptRef, {
        id: receiptId,
        organizationId: params.organizationId,
        receiptNumber,
        purchaseOrderId: params.purchaseOrderId,
        supplierId: po.supplierId,
        warehouseId: params.warehouseId,
        items: receiptItems,
        receivedBy: params.actorUid,
        receivedAt: new Date().toISOString(),
        notes: params.notes.trim().slice(0, 1000),
        createdAt: now,
      });

      tx.update(poRef, {
        items: updatedPoItems,
        status: nextPoStatus,
        updatedAt: now,
      });

      if (billId && billNumber && totalReceivedValue >= 0) {
        tx.set(doc(db, 'supplierBills', billId), {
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
          createdAt: now,
          updatedAt: now,
        });
      }

      if (params.settings.notifyPurchaseReceipts ?? true) {
        const notifId = makeEntityId('ntf');
        tx.set(doc(db, 'notifications', notifId), {
          id: notifId,
          organizationId: params.organizationId,
          type: 'purchase_received',
          title: `Goods received: ${receiptNumber}`.slice(0, 160),
          message: `Received ${receiptItems.length} part line(s) for ${po.orderNumber} (${nextPoStatus.replace('_', ' ')}).`.slice(0, 500),
          entityId: params.purchaseOrderId,
          isRead: false,
          createdAt: now,
        });
      }

      const auditId = makeEntityId('aud');
      tx.set(doc(db, 'auditLogs', auditId), {
        id: auditId,
        organizationId: params.organizationId,
        action: 'PURCHASE_GOODS_RECEIVED',
        entityType: 'purchaseReceipt',
        entityId: receiptId,
        summary: `Posted ${receiptNumber} against ${po.orderNumber} (${nextPoStatus}), total received value ${totalReceivedValue}.`,
        actorUid: params.actorUid,
        actorName: params.actorName.slice(0, 120),
        createdAt: now,
      });
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('Cannot receive') || error.message.includes('Only sent'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `purchaseReceipts/${receiptId}`);
  }

  // Post-transaction non-stock metadata updates (cost history & supplier balances)
  for (const cu of costUpdates) {
    try {
      await updateDoc(doc(db, 'products', cu.productId), {
        purchaseCost: cu.newCost,
        costHistory: cu.costHistory,
        updatedBy: params.actorUid,
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal if caller lacks product cost metadata edit rights
    }
  }

  if (supplierIdForUpdate && totalReceivedValue > 0) {
    try {
      const supplierUpdates: Record<string, unknown> = {
        totalPurchaseValue: increment(totalReceivedValue),
        updatedAt: serverTimestamp(),
      };
      if (billId) {
        supplierUpdates.outstandingBalance = increment(totalReceivedValue);
      }
      await updateDoc(doc(db, 'suppliers', supplierIdForUpdate), supplierUpdates);
    } catch {
      // Non-fatal
    }
  }

  return { receiptId, receiptNumber, totalReceivedValue };
}

export async function createSupplierBill(params: {
  organizationId: string;
  supplierId: string;
  purchaseOrderId?: string;
  billNumber?: string;
  totalAmount: number;
  dueDate?: string;
  actorUid: string;
  actorName: string;
  preAllocatedId?: string;
}): Promise<string> {
  const totalAmount = Math.max(0, Number(params.totalAmount) || 0);
  if (!params.supplierId) throw new Error('Select a supplier.');
  if (totalAmount <= 0) throw new Error('Bill amount must be greater than zero.');

  let billNumber = (params.billNumber || '').trim().toUpperCase();
  if (!billNumber) {
    const seq = await allocateNextSequence(params.organizationId, 'BILL');
    billNumber = formatDocumentNumber('BL', seq);
  }

  const billId = params.preAllocatedId || makeEntityId('bill');
  const now = serverTimestamp();

  const batch = writeBatch(db);
  batch.set(doc(db, 'supplierBills', billId), {
    id: billId,
    organizationId: params.organizationId,
    billNumber: billNumber.slice(0, 80),
    supplierId: params.supplierId,
    ...(params.purchaseOrderId ? { purchaseOrderId: params.purchaseOrderId } : {}),
    totalAmount,
    paidAmount: 0,
    status: 'unpaid',
    dueDate: (params.dueDate || '').slice(0, 40),
    createdBy: params.actorUid,
    createdAt: now,
    updatedAt: now,
  });

  batch.update(doc(db, 'suppliers', params.supplierId), {
    outstandingBalance: increment(totalAmount),
    updatedAt: now,
  });

  const auditId = makeEntityId('aud');
  batch.set(doc(db, 'auditLogs', auditId), {
    id: auditId,
    organizationId: params.organizationId,
    action: 'SUPPLIER_BILL_CREATED',
    entityType: 'supplierBill',
    entityId: billId,
    summary: `Recorded supplier bill ${billNumber} for amount ${totalAmount}.`,
    actorUid: params.actorUid,
    actorName: params.actorName.slice(0, 120),
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `supplierBills/${billId}`);
  }

  return billId;
}

export async function recordSupplierPayment(params: {
  organizationId: string;
  billId: string;
  amount: number;
  method: string;
  reference: string;
  actorUid: string;
  actorName: string;
  preAllocatedId?: string;
}): Promise<string> {
  const amount = Number(params.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Payment amount must be greater than zero.');
  }

  const paySeq = await allocateNextSequence(params.organizationId, 'SPAY');
  const paymentNumber = formatDocumentNumber('PAY', paySeq);
  const paymentId = params.preAllocatedId || makeEntityId('spay');

  const billRef = doc(db, 'supplierBills', params.billId);
  const payRef = doc(db, 'supplierPayments', paymentId);

  try {
    await runTransaction(db, async (tx) => {
      const billSnap = await tx.get(billRef);
      if (!billSnap.exists()) {
        throw new Error('Supplier bill not found.');
      }
      const bill = billSnap.data() as {
        organizationId: string;
        billNumber: string;
        supplierId: string;
        totalAmount: number;
        paidAmount: number;
        status: string;
      };
      if (bill.organizationId !== params.organizationId) {
        throw new Error('Unauthorized bill access.');
      }

      const remaining = Math.max(0, Number(bill.totalAmount) - Number(bill.paidAmount || 0));
      if (amount > remaining + 0.001) {
        throw new Error(`Payment exceeds remaining bill balance (${remaining}).`);
      }

      const supplierRef = doc(db, 'suppliers', bill.supplierId);
      const supSnap = await tx.get(supplierRef);

      const newPaid = Number(bill.paidAmount || 0) + amount;
      const newStatus = newPaid >= Number(bill.totalAmount) - 0.001 ? 'paid' : 'partially_paid';
      const now = serverTimestamp();

      tx.set(payRef, {
        id: paymentId,
        organizationId: params.organizationId,
        paymentNumber,
        supplierId: bill.supplierId,
        billId: params.billId,
        amount,
        method: params.method.trim().slice(0, 60) || 'Bank transfer',
        reference: params.reference.trim().slice(0, 120),
        paidBy: params.actorUid,
        createdAt: now,
      });

      tx.update(billRef, {
        paidAmount: newPaid,
        status: newStatus,
        updatedAt: now,
      });

      if (supSnap.exists()) {
        const currOut = Number(supSnap.data().outstandingBalance || 0);
        tx.update(supplierRef, {
          outstandingBalance: Math.max(0, currOut - amount),
          updatedAt: now,
        });
      }

      const auditId = makeEntityId('aud');
      tx.set(doc(db, 'auditLogs', auditId), {
        id: auditId,
        organizationId: params.organizationId,
        action: 'SUPPLIER_PAYMENT_RECORDED',
        entityType: 'supplierPayment',
        entityId: paymentId,
        summary: `Recorded payment ${paymentNumber} (${amount}) against bill ${bill.billNumber} via ${params.method}.`,
        actorUid: params.actorUid,
        actorName: params.actorName.slice(0, 120),
        createdAt: now,
      });
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('exceeds remaining')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `supplierPayments/${paymentId}`);
  }

  return paymentId;
}

export async function saveStockCountDraft(params: {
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
  preAllocatedId?: string;
}): Promise<string> {
  if (!params.warehouseId) throw new Error('Select a warehouse for the stock count.');
  if (params.items.length === 0 || params.items.length > 100) {
    throw new Error('A stock count session supports between 1 and 100 items.');
  }

  const countId = params.existingCountId || params.preAllocatedId || makeEntityId('sc');
  let referenceNumber = params.existingReferenceNumber || '';
  if (!referenceNumber) {
    const seq = await allocateNextSequence(params.organizationId, 'SC');
    referenceNumber = formatDocumentNumber('SC', seq);
  }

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

  const now = serverTimestamp();

  try {
    if (params.existingCountId) {
      await updateDoc(doc(db, 'stockCounts', countId), {
        warehouseId: params.warehouseId,
        items: cleanItems,
        notes: params.notes.trim().slice(0, 1000),
        updatedAt: now,
      });
    } else {
      await setDoc(doc(db, 'stockCounts', countId), {
        id: countId,
        organizationId: params.organizationId,
        warehouseId: params.warehouseId,
        referenceNumber,
        status: 'draft',
        items: cleanItems,
        notes: params.notes.trim().slice(0, 1000),
        createdBy: params.actorUid,
        createdAt: now,
        updatedAt: now,
      });
    }
  } catch (error) {
    handleFirestoreError(
      error,
      params.existingCountId ? OperationType.UPDATE : OperationType.CREATE,
      `stockCounts/${countId}`,
    );
  }

  return countId;
}

export async function completeStockCount(params: {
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
  preAllocatedId?: string;
}): Promise<{ countId: string; referenceNumber: string; adjustedCount: number }> {
  if (!params.warehouseId) throw new Error('Select a warehouse for the stock count.');
  if (params.items.length === 0 || params.items.length > 100) {
    throw new Error('A stock count session supports between 1 and 100 items.');
  }

  const countId = params.existingCountId || params.preAllocatedId || makeEntityId('sc');
  let referenceNumber = params.existingReferenceNumber || '';
  if (!referenceNumber) {
    const seq = await allocateNextSequence(params.organizationId, 'SC');
    referenceNumber = formatDocumentNumber('SC', seq);
  }

  const countRef = doc(db, 'stockCounts', countId);
  let adjustedCount = 0;

  try {
    await runTransaction(db, async (tx) => {
      // 1. ALL READS FIRST
      if (params.existingCountId) {
        const existingSnap = await tx.get(countRef);
        if (existingSnap.exists() && existingSnap.data().status === 'completed') {
          throw new Error('This stock count session has already been completed.');
        }
      }

      const productSnaps = new Map<string, Product>();
      for (const item of params.items) {
        if (!productSnaps.has(item.productId)) {
          const pSnap = await tx.get(doc(db, 'products', item.productId));
          if (!pSnap.exists()) {
            throw new Error(`Product ${item.productName || item.productId} not found.`);
          }
          const prod = pSnap.data() as Product;
          if (prod.organizationId !== params.organizationId) {
            throw new Error('Unauthorized product access during stock count.');
          }
          productSnaps.set(item.productId, prod);
        }
      }

      // 2. COMPUTE & WRITE
      const now = serverTimestamp();
      const finalItems: Array<{
        productId: string;
        productName: string;
        sku: string;
        systemQty: number;
        countedQty: number;
        variance: number;
        notes: string;
      }> = [];

      adjustedCount = 0;

      for (const item of params.items) {
        const prod = productSnaps.get(item.productId)!;
        const { warehouseStocks, currentWhQty } = resolveWarehouseStockState(
          prod,
          params.warehouseId,
        );
        const counted = Math.max(0, Number(item.countedQty) || 0);
        const variance = counted - currentWhQty;

        finalItems.push({
          productId: item.productId,
          productName: prod.name.slice(0, 200),
          sku: prod.sku.slice(0, 80),
          systemQty: currentWhQty,
          countedQty: counted,
          variance,
          notes: (item.notes || '').slice(0, 200),
        });

        if (variance !== 0) {
          adjustedCount += 1;
          const newTotal = Number(prod.stockQty || 0) + variance;
          if (!params.allowNegativeStock && (newTotal < 0 || counted < 0)) {
            throw new Error(
              `Negative stock is disabled and variance for ${prod.sku} results in ${newTotal}.`,
            );
          }
          warehouseStocks[params.warehouseId] = counted;

          const movId = makeEntityId('mov');
          tx.set(doc(db, 'inventoryMovements', movId), {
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
            reason: `Stock count reconciliation (${referenceNumber}): system ${currentWhQty} -> counted ${counted}`,
            actorUid: params.actorUid,
            actorName: params.actorName.slice(0, 120),
            createdAt: now,
          });

          tx.update(doc(db, 'products', prod.id), {
            stockQty: newTotal,
            warehouseStocks,
            lastMovementId: movId,
            updatedBy: params.actorUid,
            updatedAt: now,
          });

          if ((params.notifyLowStock ?? true) && newTotal <= prod.reorderLevel) {
            const notifId = makeEntityId('ntf');
            tx.set(doc(db, 'notifications', notifId), {
              id: notifId,
              organizationId: params.organizationId,
              type: newTotal <= 0 ? 'out_of_stock' : 'low_stock',
              title: (newTotal <= 0 ? `Out of stock: ${prod.name}` : `Low stock alert: ${prod.name}`).slice(0, 160),
              message: `${prod.sku} adjusted to ${newTotal} ${prod.unit} during stock count ${referenceNumber} (reorder level: ${prod.reorderLevel}).`.slice(0, 500),
              entityId: prod.id,
              isRead: false,
              createdAt: now,
            });
          }
        }
      }

      if (params.existingCountId) {
        tx.update(countRef, {
          warehouseId: params.warehouseId,
          status: 'completed',
          items: finalItems,
          notes: params.notes.trim().slice(0, 1000),
          updatedAt: now,
        });
      } else {
        tx.set(countRef, {
          id: countId,
          organizationId: params.organizationId,
          warehouseId: params.warehouseId,
          referenceNumber,
          status: 'completed',
          items: finalItems,
          notes: params.notes.trim().slice(0, 1000),
          createdBy: params.actorUid,
          createdAt: now,
          updatedAt: now,
        });
      }

      const auditId = makeEntityId('aud');
      tx.set(doc(db, 'auditLogs', auditId), {
        id: auditId,
        organizationId: params.organizationId,
        action: 'STOCK_COUNT_COMPLETED',
        entityType: 'stockCount',
        entityId: countId,
        summary: `Completed stock count ${referenceNumber} (${finalItems.length} parts checked, ${adjustedCount} adjusted).`,
        actorUid: params.actorUid,
        actorName: params.actorName.slice(0, 120),
        createdAt: now,
      });
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('already been completed') || error.message.includes('Negative stock'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `stockCounts/${countId}`);
  }

  return { countId, referenceNumber, adjustedCount };
}

export async function syncReorderNotifications(params: {
  organizationId: string;
  products: Product[];
  existingUnreadNotifications: Array<{ entityId?: string; type: string; isRead: boolean }>;
  notifyLowStock: boolean;
}): Promise<number> {
  if (!params.notifyLowStock) return 0;

  const existingKeys = new Set(
    params.existingUnreadNotifications
      .filter((n) => !n.isRead && n.entityId)
      .map((n) => `${n.entityId}:${n.type}`),
  );

  const candidates = params.products.filter(
    (p) => p.status !== 'archived' && Number(p.stockQty) <= Number(p.reorderLevel),
  );

  const toCreate = candidates
    .filter((p) => {
      const targetType = Number(p.stockQty) <= 0 ? 'out_of_stock' : 'low_stock';
      return !existingKeys.has(`${p.id}:${targetType}`);
    })
    .slice(0, 25);

  if (toCreate.length === 0) return 0;

  const batch = writeBatch(db);
  const now = serverTimestamp();

  for (const p of toCreate) {
    const isZero = Number(p.stockQty) <= 0;
    const notifId = makeEntityId('ntf');
    batch.set(doc(db, 'notifications', notifId), {
      id: notifId,
      organizationId: params.organizationId,
      type: isZero ? 'out_of_stock' : 'low_stock',
      title: (isZero ? `Out of stock: ${p.name}` : `Low stock alert: ${p.name}`).slice(0, 160),
      message: `${p.sku} has ${p.stockQty} ${p.unit} remaining (reorder level: ${p.reorderLevel}).`.slice(0, 500),
      entityId: p.id,
      isRead: false,
      createdAt: now,
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'notifications');
  }

  return toCreate.length;
}

export async function syncOperationalNotifications(params: {
  organizationId: string;
  products: Product[];
  invoices: Invoice[];
  supplierBills: SupplierBill[];
  existingUnreadNotifications: Array<{ entityId?: string; type: string; isRead: boolean }>;
  notifyLowStock: boolean;
  notifyUnpaidInvoices: boolean;
  currency?: string;
}): Promise<number> {
  let createdCount = 0;

  if (params.notifyLowStock) {
    createdCount += await syncReorderNotifications({
      organizationId: params.organizationId,
      products: params.products,
      existingUnreadNotifications: params.existingUnreadNotifications,
      notifyLowStock: true,
    });
  }

  if (!params.notifyUnpaidInvoices) {
    return createdCount;
  }

  const existingSystemEntityIds = new Set(
    params.existingUnreadNotifications
      .filter((n) => !n.isRead && n.type === 'system' && n.entityId)
      .map((n) => n.entityId!),
  );

  const unpaidInvoices = params.invoices
    .filter((inv) => {
      if (inv.paymentStatus === 'paid' || inv.paymentStatus === 'refunded') return false;
      return computeInvoiceBalanceDue(inv) > 0.01;
    })
    .filter((inv) => !existingSystemEntityIds.has(inv.id))
    .slice(0, 15);

  const unpaidBills = params.supplierBills
    .filter((b) => {
      if (b.status === 'paid') return false;
      return Math.max(0, Number(b.totalAmount || 0) - Number(b.paidAmount || 0)) > 0.01;
    })
    .filter((b) => !existingSystemEntityIds.has(b.id))
    .slice(0, 15);

  if (unpaidInvoices.length === 0 && unpaidBills.length === 0) {
    return createdCount;
  }

  const batch = writeBatch(db);
  const now = serverTimestamp();
  const curr = params.currency || 'TZS';

  for (const inv of unpaidInvoices) {
    const balance = computeInvoiceBalanceDue(inv);
    const notifId = makeEntityId('ntf');
    batch.set(doc(db, 'notifications', notifId), {
      id: notifId,
      organizationId: params.organizationId,
      type: 'system',
      title: `Unpaid invoice ${inv.invoiceNumber} (${inv.customerName})`.slice(0, 160),
      message: `Outstanding receivable balance: ${balance.toLocaleString('en-US')} ${curr}.`.slice(0, 500),
      entityId: inv.id,
      isRead: false,
      createdAt: now,
    });
  }

  for (const bill of unpaidBills) {
    const balance = Math.max(0, Number(bill.totalAmount || 0) - Number(bill.paidAmount || 0));
    const notifId = makeEntityId('ntf');
    batch.set(doc(db, 'notifications', notifId), {
      id: notifId,
      organizationId: params.organizationId,
      type: 'system',
      title: `Unpaid supplier bill ${bill.billNumber}`.slice(0, 160),
      message: `Outstanding payable balance: ${balance.toLocaleString('en-US')} ${curr}${bill.dueDate ? ` · Due ${bill.dueDate}` : ''}.`.slice(0, 500),
      entityId: bill.id,
      isRead: false,
      createdAt: now,
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'notifications');
  }

  return createdCount + unpaidInvoices.length + unpaidBills.length;
}

export async function importProductsFromCsvBatch(params: {
  organizationId: string;
  settings: OrganizationSettings;
  actorUid: string;
  actorName: string;
  rows: Array<{
    name: string;
    brand?: string;
    categoryId: string;
    categoryName: string;
    categoryCode: string;
    subcategory?: string;
    mpn?: string;
    sku?: string;
    productCode?: string;
    barcode?: string;
    unit: string;
    purchaseCost: number;
    sellingPrice: number;
    wholesalePrice?: number;
    openingStockQty: number;
    reorderLevel: number;
    warehouseId: string;
    binLocation?: string;
    description?: string;
    preferredSupplierId?: string;
    preferredSupplierName?: string;
  }>;
}): Promise<{ importedCount: number }> {
  if (params.rows.length === 0) return { importedCount: 0 };

  const CHUNK_SIZE = 100;
  let importedCount = 0;

  for (let i = 0; i < params.rows.length; i += CHUNK_SIZE) {
    const chunk = params.rows.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    const now = serverTimestamp();
    const catCountIncrements = new Map<string, number>();

    for (const row of chunk) {
      const productId = makeEntityId('prd');
      const generatedCode =
        row.productCode?.trim().toUpperCase() ||
        (await generateUniqueProductCode(params.organizationId, params.settings, row.categoryCode));
      const finalSku = (row.sku?.trim() || generatedCode).toUpperCase();
      const openingQty = Math.max(0, Math.round(Number(row.openingStockQty) || 0));
      const reorderLevel = Math.max(0, Math.round(Number(row.reorderLevel) || 0));

      const warehouseStocks: Record<string, number> = {};
      if (row.warehouseId) {
        warehouseStocks[row.warehouseId] = openingQty;
      }

      let movementId: string | undefined;
      if (openingQty > 0 && row.warehouseId) {
        movementId = makeEntityId('mov');
        batch.set(doc(db, 'inventoryMovements', movementId), {
          id: movementId,
          organizationId: params.organizationId,
          productId,
          productName: row.name.slice(0, 200),
          sku: finalSku,
          warehouseId: row.warehouseId,
          movementType: 'opening_balance' as MovementType,
          quantityDelta: openingQty,
          balanceAfter: openingQty,
          unitCost: Math.max(0, Number(row.purchaseCost) || 0),
          referenceType: 'csv_import',
          referenceId: productId,
          referenceNumber: finalSku,
          reason: 'Opening stock via CSV spare-parts import',
          actorUid: params.actorUid,
          actorName: params.actorName.slice(0, 120),
          createdAt: now,
        });
      }

      const productDoc: Record<string, unknown> = {
        id: productId,
        organizationId: params.organizationId,
        name: row.name.trim().slice(0, 200),
        brand: (row.brand || '').trim().slice(0, 120),
        categoryId: row.categoryId,
        categoryName: row.categoryName.slice(0, 120),
        subcategory: (row.subcategory || '').trim().slice(0, 120),
        mpn: (row.mpn || '').trim().slice(0, 120),
        sku: finalSku,
        productCode: generatedCode,
        barcode: (row.barcode || finalSku).trim().slice(0, 120),
        description: (row.description || '').trim().slice(0, 2000),
        specifications: [],
        unit: (row.unit || 'pcs').trim().slice(0, 32),
        compatibilities: [],
        purchaseCost: Math.max(0, Number(row.purchaseCost) || 0),
        sellingPrice: Math.max(0, Number(row.sellingPrice) || 0),
        ...(row.wholesalePrice !== undefined ? { wholesalePrice: Math.max(0, Number(row.wholesalePrice) || 0) } : {}),
        costHistory: [
          {
            cost: Math.max(0, Number(row.purchaseCost) || 0),
            recordedAt: new Date().toISOString().slice(0, 10),
            reference: 'CSV Import',
          },
        ],
        stockQty: openingQty,
        reservedQty: 0,
        reorderLevel,
        ...(row.preferredSupplierId ? { preferredSupplierId: row.preferredSupplierId } : {}),
        ...(row.preferredSupplierName ? { preferredSupplierName: row.preferredSupplierName } : {}),
        defaultWarehouseId: row.warehouseId,
        warehouseStocks,
        binLocation: (row.binLocation || '').trim().slice(0, 80),
        ...(movementId ? { lastMovementId: movementId } : {}),
        status: 'active',
        createdBy: params.actorUid,
        updatedBy: params.actorUid,
        createdAt: now,
        updatedAt: now,
      };

      batch.set(doc(db, 'products', productId), productDoc);
      catCountIncrements.set(row.categoryId, (catCountIncrements.get(row.categoryId) || 0) + 1);

      if (openingQty <= reorderLevel && params.settings.notifyLowStock) {
        const notifId = makeEntityId('ntf');
        batch.set(doc(db, 'notifications', notifId), {
          id: notifId,
          organizationId: params.organizationId,
          type: openingQty <= 0 ? 'out_of_stock' : 'low_stock',
          title: (openingQty <= 0 ? `Out of stock: ${row.name}` : `Low stock: ${row.name}`).slice(0, 160),
          message: `Imported SKU ${finalSku} with ${openingQty} ${row.unit || 'pcs'} (reorder level: ${reorderLevel}).`.slice(0, 500),
          entityId: productId,
          isRead: false,
          createdAt: now,
        });
      }

      importedCount += 1;
    }

    for (const [catId, delta] of catCountIncrements.entries()) {
      batch.update(doc(db, 'categories', catId), {
        productCount: increment(delta),
        updatedAt: now,
      });
    }

    const auditId = makeEntityId('aud');
    batch.set(doc(db, 'auditLogs', auditId), {
      id: auditId,
      organizationId: params.organizationId,
      action: 'PRODUCT_CSV_IMPORTED',
      entityType: 'product',
      entityId: 'csv_batch',
      summary: `Imported ${chunk.length} spare part(s) via CSV bulk import.`,
      actorUid: params.actorUid,
      actorName: params.actorName.slice(0, 120),
      createdAt: now,
    });

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'products');
    }
  }

  return { importedCount };
}

// ---------------------------------------------------------------------------
// Milestone 3: Quotations, Sales Orders, Invoices, Payments & Sales Returns
// ---------------------------------------------------------------------------

export function computeInvoiceReturnedTotal(invoice: Pick<Invoice, 'items' | 'subtotal' | 'discountTotal' | 'taxTotal' | 'totalAmount'>): number {
  const preTaxNet = Math.max(0, Number(invoice.subtotal || 0) - Number(invoice.discountTotal || 0));
  const taxRatio = preTaxNet > 0 ? Number(invoice.taxTotal || 0) / preTaxNet : 0;

  let returned = 0;
  for (const item of invoice.items || []) {
    const qty = Math.max(0, Number(item.quantity || 0));
    const retQty = Math.min(qty, Math.max(0, Number(item.returnedQuantity || 0)));
    if (qty <= 0 || retQty <= 0) continue;
    const itemNet = (retQty / qty) * Number(item.lineTotal || 0);
    returned += itemNet * (1 + taxRatio);
  }
  return Math.min(Number(invoice.totalAmount || 0), Math.round(returned * 100) / 100);
}

export function computeInvoiceBalanceDue(invoice: Pick<Invoice, 'items' | 'subtotal' | 'discountTotal' | 'taxTotal' | 'totalAmount' | 'paidAmount' | 'paymentStatus'>): number {
  if (invoice.paymentStatus === 'refunded') return 0;
  const returned = computeInvoiceReturnedTotal(invoice);
  return Math.max(
    0,
    Math.round((Number(invoice.totalAmount || 0) - returned - Number(invoice.paidAmount || 0)) * 100) / 100,
  );
}

function sanitizeSalesLineItems(
  items: Array<{
    productId: string;
    productName: string;
    sku: string;
    quantity: number;
    unitPrice: number;
    unitCost?: number;
    discount?: number;
    taxAmount?: number;
    lineTotal: number;
  }>,
): InvoiceItem[] {
  return items.map((it) => {
    const qty = Math.max(1, Math.round(Number(it.quantity) || 1));
    const unitPrice = Math.max(0, Number(it.unitPrice) || 0);
    const discount = Math.max(0, Number(it.discount) || 0);
    const lineTotal = Math.max(0, Number(it.lineTotal) || Math.max(0, qty * unitPrice - discount));
    return {
      productId: it.productId,
      productName: it.productName.slice(0, 200),
      sku: it.sku.slice(0, 80),
      quantity: qty,
      returnedQuantity: 0,
      unitPrice,
      unitCost: Math.max(0, Number(it.unitCost) || 0),
      discount,
      taxAmount: Math.max(0, Number(it.taxAmount) || 0),
      lineTotal,
    };
  });
}

export async function createOrUpdateQuotation(params: {
  organizationId: string;
  settings: OrganizationSettings;
  existingQuotation?: { id: string; quoteNumber: string };
  customerId?: string;
  customerName: string;
  status: 'draft' | 'sent';
  notes: string;
  items: Array<{
    productId: string;
    productName: string;
    sku: string;
    quantity: number;
    unitPrice: number;
    unitCost?: number;
    discount?: number;
    taxAmount?: number;
    lineTotal: number;
  }>;
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  totalAmount: number;
  actorUid: string;
  actorName: string;
  preAllocatedId?: string;
}): Promise<{ quotationId: string; quoteNumber: string }> {
  const cleanCustomerName = params.customerName.trim().slice(0, 160);
  if (!cleanCustomerName) throw new Error('Enter a customer name for the quotation.');
  if (!params.items.length || params.items.length > 100) {
    throw new Error('Quotation must contain between 1 and 100 spare-part line items.');
  }

  const isEdit = Boolean(params.existingQuotation);
  const quotationId = params.existingQuotation?.id || params.preAllocatedId || makeEntityId('qtn');
  let quoteNumber = params.existingQuotation?.quoteNumber || '';
  if (!quoteNumber) {
    const seq = await allocateNextSequence(params.organizationId, 'QTN');
    quoteNumber = formatDocumentNumber(params.settings.documentPrefixes?.quotation || 'QTN', seq);
  }

  const sanitizedItems = sanitizeSalesLineItems(params.items);
  const now = serverTimestamp();

  try {
    if (isEdit) {
      await updateDoc(doc(db, 'quotations', quotationId), {
        ...(params.customerId ? { customerId: params.customerId } : {}),
        customerName: cleanCustomerName,
        status: params.status,
        items: sanitizedItems,
        subtotal: Math.max(0, params.subtotal),
        discountTotal: Math.max(0, params.discountTotal),
        taxTotal: Math.max(0, params.taxTotal),
        totalAmount: Math.max(0, params.totalAmount),
        notes: params.notes.trim().slice(0, 1500),
        updatedAt: now,
      });
    } else {
      await setDoc(doc(db, 'quotations', quotationId), {
        id: quotationId,
        organizationId: params.organizationId,
        quoteNumber,
        ...(params.customerId ? { customerId: params.customerId } : {}),
        customerName: cleanCustomerName,
        status: params.status,
        items: sanitizedItems,
        subtotal: Math.max(0, params.subtotal),
        discountTotal: Math.max(0, params.discountTotal),
        taxTotal: Math.max(0, params.taxTotal),
        totalAmount: Math.max(0, params.totalAmount),
        notes: params.notes.trim().slice(0, 1500),
        createdBy: params.actorUid,
        createdAt: now,
        updatedAt: now,
      });
    }

    await writeAuditLog({
      organizationId: params.organizationId,
      action: isEdit ? 'QUOTATION_UPDATED' : 'QUOTATION_CREATED',
      entityType: 'quotation',
      entityId: quotationId,
      summary: `${isEdit ? 'Updated' : 'Created'} Quotation ${quoteNumber} for ${cleanCustomerName} (${params.totalAmount}).`,
      actorUid: params.actorUid,
      actorName: params.actorName,
    });
  } catch (error) {
    handleFirestoreError(
      error,
      isEdit ? OperationType.UPDATE : OperationType.CREATE,
      `quotations/${quotationId}`,
    );
  }

  return { quotationId, quoteNumber };
}

export async function updateQuotationStatus(params: {
  organizationId: string;
  quotationId: string;
  quoteNumber: string;
  status: 'sent' | 'expired';
  actorUid: string;
  actorName: string;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'quotations', params.quotationId), {
      status: params.status,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      organizationId: params.organizationId,
      action: `QUOTATION_${params.status.toUpperCase()}`,
      entityType: 'quotation',
      entityId: params.quotationId,
      summary: `Marked Quotation ${params.quoteNumber} as ${params.status}.`,
      actorUid: params.actorUid,
      actorName: params.actorName,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `quotations/${params.quotationId}`);
  }
}

export async function createOrUpdateSalesOrder(params: {
  organizationId: string;
  settings: OrganizationSettings;
  existingOrder?: { id: string; orderNumber: string };
  quotationId?: string;
  customerId?: string;
  customerName: string;
  status: 'draft' | 'confirmed';
  items: Array<{
    productId: string;
    productName: string;
    sku: string;
    quantity: number;
    unitPrice: number;
    unitCost?: number;
    discount?: number;
    taxAmount?: number;
    lineTotal: number;
  }>;
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  totalAmount: number;
  actorUid: string;
  actorName: string;
  preAllocatedId?: string;
}): Promise<{ salesOrderId: string; orderNumber: string }> {
  const cleanCustomerName = params.customerName.trim().slice(0, 160);
  if (!cleanCustomerName) throw new Error('Enter a customer name for the sales order.');
  if (!params.items.length || params.items.length > 100) {
    throw new Error('Sales order must contain between 1 and 100 spare-part line items.');
  }

  const isEdit = Boolean(params.existingOrder);
  const salesOrderId = params.existingOrder?.id || params.preAllocatedId || makeEntityId('so');
  let orderNumber = params.existingOrder?.orderNumber || '';
  if (!orderNumber) {
    const seq = await allocateNextSequence(params.organizationId, 'SO');
    orderNumber = formatDocumentNumber(params.settings.documentPrefixes?.salesOrder || 'SO', seq);
  }

  const sanitizedItems = sanitizeSalesLineItems(params.items);
  const now = serverTimestamp();

  try {
    if (isEdit) {
      await updateDoc(doc(db, 'salesOrders', salesOrderId), {
        ...(params.customerId ? { customerId: params.customerId } : {}),
        customerName: cleanCustomerName,
        status: params.status,
        items: sanitizedItems,
        subtotal: Math.max(0, params.subtotal),
        discountTotal: Math.max(0, params.discountTotal),
        taxTotal: Math.max(0, params.taxTotal),
        totalAmount: Math.max(0, params.totalAmount),
        updatedAt: now,
      });
    } else {
      const batch = writeBatch(db);
      batch.set(doc(db, 'salesOrders', salesOrderId), {
        id: salesOrderId,
        organizationId: params.organizationId,
        orderNumber,
        ...(params.quotationId ? { quotationId: params.quotationId } : {}),
        ...(params.customerId ? { customerId: params.customerId } : {}),
        customerName: cleanCustomerName,
        status: params.status,
        items: sanitizedItems,
        subtotal: Math.max(0, params.subtotal),
        discountTotal: Math.max(0, params.discountTotal),
        taxTotal: Math.max(0, params.taxTotal),
        totalAmount: Math.max(0, params.totalAmount),
        createdBy: params.actorUid,
        createdAt: now,
        updatedAt: now,
      });

      if (params.quotationId) {
        batch.update(doc(db, 'quotations', params.quotationId), {
          status: 'converted',
          updatedAt: now,
        });
      }

      await batch.commit();
    }

    await writeAuditLog({
      organizationId: params.organizationId,
      action: isEdit ? 'SALES_ORDER_UPDATED' : 'SALES_ORDER_CREATED',
      entityType: 'salesOrder',
      entityId: salesOrderId,
      summary: `${isEdit ? 'Updated' : 'Created'} Sales Order ${orderNumber} for ${cleanCustomerName} (${params.status}). Stock unchanged until invoiced.`,
      actorUid: params.actorUid,
      actorName: params.actorName,
    });
  } catch (error) {
    handleFirestoreError(
      error,
      isEdit ? OperationType.UPDATE : OperationType.CREATE,
      `salesOrders/${salesOrderId}`,
    );
  }

  return { salesOrderId, orderNumber };
}

export async function updateSalesOrderStatus(params: {
  organizationId: string;
  salesOrderId: string;
  orderNumber: string;
  status: 'confirmed' | 'cancelled';
  actorUid: string;
  actorName: string;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'salesOrders', params.salesOrderId), {
      status: params.status,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      organizationId: params.organizationId,
      action: `SALES_ORDER_${params.status.toUpperCase()}`,
      entityType: 'salesOrder',
      entityId: params.salesOrderId,
      summary: `Marked Sales Order ${params.orderNumber} as ${params.status}.`,
      actorUid: params.actorUid,
      actorName: params.actorName,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `salesOrders/${params.salesOrderId}`);
  }
}

export async function createSalesInvoice(params: {
  organizationId: string;
  settings: OrganizationSettings;
  warehouseId: string;
  salesOrderId?: string;
  quotationId?: string;
  customerId?: string;
  customerName: string;
  items: Array<{
    productId: string;
    productName: string;
    sku: string;
    quantity: number;
    unitPrice: number;
    discount?: number;
    taxAmount?: number;
    lineTotal: number;
  }>;
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  totalAmount: number;
  initialPaymentAmount: number;
  paymentMethod: string;
  paymentReference: string;
  notes: string;
  actorUid: string;
  actorName: string;
  preAllocatedId?: string;
  preAllocatedPaymentId?: string;
}): Promise<{
  invoiceId: string;
  invoiceNumber: string;
  paymentId?: string;
  receiptNumber?: string;
}> {
  const cleanCustomerName = params.customerName.trim().slice(0, 160);
  if (!cleanCustomerName) throw new Error('Customer name is required to issue an invoice.');
  if (!params.warehouseId) throw new Error('Select a fulfillment warehouse.');
  if (!params.items.length || params.items.length > 100) {
    throw new Error('Invoice must contain between 1 and 100 line items.');
  }

  const totalAmount = Math.max(0, Math.round(Number(params.totalAmount) * 100) / 100);
  const initialPayment = Math.min(
    totalAmount,
    Math.max(0, Math.round((Number(params.initialPaymentAmount) || 0) * 100) / 100),
  );

  const invSeq = await allocateNextSequence(params.organizationId, 'INV');
  const invoiceNumber = formatDocumentNumber(
    params.settings.documentPrefixes?.invoice || 'INV',
    invSeq,
  );
  const invoiceId = params.preAllocatedId || makeEntityId('inv');

  let paymentId: string | undefined;
  let receiptNumber: string | undefined;
  if (initialPayment > 0) {
    const rctSeq = await allocateNextSequence(params.organizationId, 'RCT');
    receiptNumber = formatDocumentNumber(
      params.settings.documentPrefixes?.receipt || 'RCT',
      rctSeq,
    );
    paymentId = params.preAllocatedPaymentId || makeEntityId('cpay');
  }

  const invoiceRef = doc(db, 'invoices', invoiceId);
  const allowNegativeStock = Boolean(params.settings.allowNegativeStock);
  const notifyLowStock = params.settings.notifyLowStock ?? true;

  try {
    await runTransaction(db, async (tx) => {
      // 1. ALL READS FIRST
      if (params.salesOrderId) {
        const soSnap = await tx.get(doc(db, 'salesOrders', params.salesOrderId));
        if (!soSnap.exists()) {
          throw new Error('Linked sales order not found.');
        }
        const so = soSnap.data() as { organizationId: string; status: string; orderNumber: string };
        if (so.organizationId !== params.organizationId) {
          throw new Error('Unauthorized sales order access.');
        }
        if (so.status === 'invoiced') {
          throw new Error(`Sales order ${so.orderNumber} has already been invoiced and stock deducted.`);
        }
        if (so.status === 'cancelled') {
          throw new Error(`Sales order ${so.orderNumber} is cancelled and cannot be invoiced.`);
        }
      }

      if (params.quotationId) {
        const qtnSnap = await tx.get(doc(db, 'quotations', params.quotationId));
        if (!qtnSnap.exists()) {
          throw new Error('Linked quotation not found.');
        }
        const qtn = qtnSnap.data() as { organizationId: string; status: string; quoteNumber: string };
        if (qtn.organizationId !== params.organizationId) {
          throw new Error('Unauthorized quotation access.');
        }
        if (qtn.status === 'converted') {
          throw new Error(`Quotation ${qtn.quoteNumber} has already been converted.`);
        }
      }

      let customerRef: ReturnType<typeof doc> | null = null;
      let customerData: { organizationId: string; totalPurchases?: number; outstandingBalance?: number } | null = null;
      if (params.customerId) {
        customerRef = doc(db, 'customers', params.customerId);
        const cSnap = await tx.get(customerRef);
        if (cSnap.exists()) {
          const cData = cSnap.data() as {
            organizationId: string;
            totalPurchases?: number;
            outstandingBalance?: number;
          };
          if (cData.organizationId !== params.organizationId) {
            throw new Error('Unauthorized customer access.');
          }
          customerData = cData;
        }
      }

      // Aggregate needed qty per unique productId
      const qtyByProduct = new Map<string, number>();
      for (const line of params.items) {
        const qty = Math.max(1, Math.round(Number(line.quantity) || 1));
        qtyByProduct.set(line.productId, (qtyByProduct.get(line.productId) || 0) + qty);
      }

      const productSnaps = new Map<string, Product>();
      for (const pid of qtyByProduct.keys()) {
        const pSnap = await tx.get(doc(db, 'products', pid));
        if (!pSnap.exists()) {
          throw new Error(`Spare part (${pid}) no longer exists.`);
        }
        const prod = pSnap.data() as Product;
        if (prod.organizationId !== params.organizationId) {
          throw new Error(`Unauthorized access to product ${prod.name}.`);
        }
        productSnaps.set(pid, prod);
      }

      // 2. VALIDATE STOCK & BUILD SANITIZED INVOICE LINES
      let totalCostBasis = 0;
      const sanitizedItems: InvoiceItem[] = params.items.map((it) => {
        const prod = productSnaps.get(it.productId)!;
        const qty = Math.max(1, Math.round(Number(it.quantity) || 1));
        const unitPrice = Math.max(0, Number(it.unitPrice) || 0);
        const discount = Math.max(0, Number(it.discount) || 0);
        const lineTotal = Math.max(0, Number(it.lineTotal) || Math.max(0, qty * unitPrice - discount));
        totalCostBasis += qty * Number(prod.purchaseCost || 0);
        return {
          productId: it.productId,
          productName: (it.productName || prod.name).slice(0, 200),
          sku: (it.sku || prod.sku).slice(0, 80),
          quantity: qty,
          returnedQuantity: 0,
          unitPrice,
          unitCost: Number(prod.purchaseCost || 0),
          discount,
          taxAmount: Math.max(0, Number(it.taxAmount) || 0),
          lineTotal,
        };
      });

      const productMutations: Array<{
        prod: Product;
        qtyDeducted: number;
        newTotal: number;
        warehouseStocks: Record<string, number>;
      }> = [];

      for (const [pid, qtyNeeded] of qtyByProduct.entries()) {
        const prod = productSnaps.get(pid)!;
        const { warehouseStocks, currentWhQty } = resolveWarehouseStockState(
          prod,
          params.warehouseId,
        );
        const newWhQty = currentWhQty - qtyNeeded;
        const newTotal = Number(prod.stockQty || 0) - qtyNeeded;

        if (!allowNegativeStock && (newWhQty < 0 || newTotal < 0)) {
          throw new Error(
            `Insufficient stock for ${prod.name} (${prod.sku}) in selected warehouse. Available: ${currentWhQty}, Requested: ${qtyNeeded}.`,
          );
        }

        warehouseStocks[params.warehouseId] = newWhQty;
        productMutations.push({
          prod,
          qtyDeducted: qtyNeeded,
          newTotal,
          warehouseStocks,
        });
      }

      const paymentStatus: Invoice['paymentStatus'] =
        totalAmount <= 0 || initialPayment >= totalAmount - 0.001
          ? 'paid'
          : initialPayment > 0
            ? 'partially_paid'
            : 'unpaid';

      // 3. ALL WRITES
      const now = serverTimestamp();

      for (const pm of productMutations) {
        const movId = makeEntityId('mov');
        tx.set(doc(db, 'inventoryMovements', movId), {
          id: movId,
          organizationId: params.organizationId,
          productId: pm.prod.id,
          productName: pm.prod.name,
          sku: pm.prod.sku,
          warehouseId: params.warehouseId,
          movementType: 'sale',
          quantityDelta: -pm.qtyDeducted,
          balanceAfter: pm.newTotal,
          unitCost: pm.prod.purchaseCost,
          referenceType: 'invoice',
          referenceId: invoiceId,
          referenceNumber: invoiceNumber,
          reason: `Sold on invoice ${invoiceNumber} to ${cleanCustomerName}`.slice(0, 500),
          actorUid: params.actorUid,
          actorName: params.actorName.slice(0, 120),
          createdAt: now,
        });

        tx.update(doc(db, 'products', pm.prod.id), {
          stockQty: pm.newTotal,
          warehouseStocks: pm.warehouseStocks,
          lastMovementId: movId,
          updatedBy: params.actorUid,
          updatedAt: now,
        });

        if (notifyLowStock && pm.newTotal <= pm.prod.reorderLevel) {
          const notifId = makeEntityId('ntf');
          tx.set(doc(db, 'notifications', notifId), {
            id: notifId,
            organizationId: params.organizationId,
            type: pm.newTotal <= 0 ? 'out_of_stock' : 'low_stock',
            title: (pm.newTotal <= 0 ? `Out of stock: ${pm.prod.name}` : `Low stock alert: ${pm.prod.name}`).slice(0, 160),
            message: `${pm.prod.sku} dropped to ${pm.newTotal} ${pm.prod.unit} after invoice ${invoiceNumber} (reorder level: ${pm.prod.reorderLevel}).`.slice(0, 500),
            entityId: pm.prod.id,
            isRead: false,
            createdAt: now,
          });
        }
      }

      tx.set(invoiceRef, {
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
        ...(initialPayment > 0
          ? { paymentMethod: (params.paymentMethod || 'Cash').trim().slice(0, 60) }
          : {}),
        paymentStatus,
        salespersonUid: params.actorUid,
        salespersonName: params.actorName.slice(0, 120),
        stockDeducted: true,
        notes: params.notes.trim().slice(0, 1500),
        createdAt: now,
        updatedAt: now,
      });

      if (paymentId && receiptNumber && initialPayment > 0) {
        tx.set(doc(db, 'customerPayments', paymentId), {
          id: paymentId,
          organizationId: params.organizationId,
          receiptNumber,
          invoiceId,
          ...(params.customerId ? { customerId: params.customerId } : {}),
          amount: initialPayment,
          method: (params.paymentMethod || 'Cash').trim().slice(0, 60),
          reference: params.paymentReference.trim().slice(0, 120),
          recordedBy: params.actorUid,
          createdAt: now,
        });
      }

      if (customerRef && customerData) {
        const balanceAdded = Math.max(0, totalAmount - initialPayment);
        tx.update(customerRef, {
          totalPurchases: Number(customerData.totalPurchases || 0) + totalAmount,
          outstandingBalance: Number(customerData.outstandingBalance || 0) + balanceAdded,
          updatedAt: now,
        });
      }

      if (params.salesOrderId) {
        tx.update(doc(db, 'salesOrders', params.salesOrderId), {
          status: 'invoiced',
          updatedAt: now,
        });
      }

      if (params.quotationId) {
        tx.update(doc(db, 'quotations', params.quotationId), {
          status: 'converted',
          updatedAt: now,
        });
      }

      const auditId = makeEntityId('aud');
      tx.set(doc(db, 'auditLogs', auditId), {
        id: auditId,
        organizationId: params.organizationId,
        action: 'INVOICE_ISSUED',
        entityType: 'invoice',
        entityId: invoiceId,
        summary: `Issued invoice ${invoiceNumber} for ${cleanCustomerName} (${totalAmount}, paid ${initialPayment}, stock deducted once).`.slice(0, 400),
        actorUid: params.actorUid,
        actorName: params.actorName.slice(0, 120),
        createdAt: now,
      });
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Insufficient stock') ||
        error.message.includes('already been invoiced') ||
        error.message.includes('already been converted') ||
        error.message.includes('cancelled'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `invoices/${invoiceId}`);
  }

  return { invoiceId, invoiceNumber, paymentId, receiptNumber };
}

export async function recordCustomerPayment(params: {
  organizationId: string;
  settings: OrganizationSettings;
  invoiceId: string;
  amount: number;
  method: string;
  reference: string;
  actorUid: string;
  actorName: string;
  preAllocatedId?: string;
}): Promise<{ paymentId: string; receiptNumber: string }> {
  const amount = Math.round((Number(params.amount) || 0) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Payment amount must be greater than zero.');
  }

  const rctSeq = await allocateNextSequence(params.organizationId, 'RCT');
  const receiptNumber = formatDocumentNumber(
    params.settings.documentPrefixes?.receipt || 'RCT',
    rctSeq,
  );
  const paymentId = params.preAllocatedId || makeEntityId('cpay');

  const invoiceRef = doc(db, 'invoices', params.invoiceId);
  const paymentRef = doc(db, 'customerPayments', paymentId);

  try {
    await runTransaction(db, async (tx) => {
      const invSnap = await tx.get(invoiceRef);
      if (!invSnap.exists()) {
        throw new Error('Invoice not found.');
      }
      const invoice = invSnap.data() as Invoice;
      if (invoice.organizationId !== params.organizationId) {
        throw new Error('Unauthorized invoice access.');
      }
      if (invoice.paymentStatus === 'refunded') {
        throw new Error('Cannot record payment against a fully refunded invoice.');
      }

      const remaining = computeInvoiceBalanceDue(invoice);
      if (amount > remaining + 0.001) {
        throw new Error(`Payment exceeds remaining invoice balance (${remaining}).`);
      }

      let customerRef: ReturnType<typeof doc> | null = null;
      let currentCustOutstanding = 0;
      let customerFound = false;
      if (invoice.customerId) {
        customerRef = doc(db, 'customers', invoice.customerId);
        const cSnap = await tx.get(customerRef);
        if (cSnap.exists()) {
          customerFound = true;
          currentCustOutstanding = Number(cSnap.data().outstandingBalance || 0);
        }
      }

      const returnedTotal = computeInvoiceReturnedTotal(invoice);
      const collectibleTotal = Math.max(0, Number(invoice.totalAmount || 0) - returnedTotal);
      const newPaid = Math.round((Number(invoice.paidAmount || 0) + amount) * 100) / 100;
      const newStatus: Invoice['paymentStatus'] =
        newPaid >= collectibleTotal - 0.001 ? 'paid' : 'partially_paid';
      const now = serverTimestamp();

      tx.set(paymentRef, {
        id: paymentId,
        organizationId: params.organizationId,
        receiptNumber,
        invoiceId: params.invoiceId,
        ...(invoice.customerId ? { customerId: invoice.customerId } : {}),
        amount,
        method: params.method.trim().slice(0, 60) || 'Cash',
        reference: params.reference.trim().slice(0, 120),
        recordedBy: params.actorUid,
        createdAt: now,
      });

      tx.update(invoiceRef, {
        paidAmount: newPaid,
        paymentMethod: params.method.trim().slice(0, 60) || invoice.paymentMethod || 'Cash',
        paymentStatus: newStatus,
        updatedAt: now,
      });

      if (customerRef && customerFound) {
        tx.update(customerRef, {
          outstandingBalance: Math.max(0, Math.round((currentCustOutstanding - amount) * 100) / 100),
          updatedAt: now,
        });
      }

      const auditId = makeEntityId('aud');
      tx.set(doc(db, 'auditLogs', auditId), {
        id: auditId,
        organizationId: params.organizationId,
        action: 'CUSTOMER_PAYMENT_RECORDED',
        entityType: 'customerPayment',
        entityId: paymentId,
        summary: `Recorded receipt ${receiptNumber} (${amount}) against invoice ${invoice.invoiceNumber} via ${params.method}.`.slice(0, 400),
        actorUid: params.actorUid,
        actorName: params.actorName.slice(0, 120),
        createdAt: now,
      });
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('exceeds remaining') || error.message.includes('refunded'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `customerPayments/${paymentId}`);
  }

  return { paymentId, receiptNumber };
}

export async function processSalesReturn(params: {
  organizationId: string;
  settings: OrganizationSettings;
  invoiceId: string;
  warehouseId: string;
  lines: Array<{
    productId: string;
    returnQuantity: number;
    restock: boolean;
    reason: string;
  }>;
  actorUid: string;
  actorName: string;
  preAllocatedId?: string;
}): Promise<{ returnId: string; returnNumber: string; totalRefund: number }> {
  const validLines = params.lines.filter((l) => Number(l.returnQuantity) > 0);
  if (validLines.length === 0) {
    throw new Error('Enter a return quantity greater than 0 for at least one item.');
  }
  if (!params.warehouseId) {
    throw new Error('Select a destination warehouse for returned parts.');
  }

  const cnSeq = await allocateNextSequence(params.organizationId, 'CN');
  const returnNumber = formatDocumentNumber(
    params.settings.documentPrefixes?.creditNote || 'CN',
    cnSeq,
  );
  const returnId = params.preAllocatedId || makeEntityId('ret');

  const invoiceRef = doc(db, 'invoices', params.invoiceId);
  const returnRef = doc(db, 'salesReturns', returnId);
  let totalRefund = 0;

  try {
    await runTransaction(db, async (tx) => {
      // 1. ALL READS FIRST
      const invSnap = await tx.get(invoiceRef);
      if (!invSnap.exists()) {
        throw new Error('Invoice not found.');
      }
      const invoice = invSnap.data() as Invoice;
      if (invoice.organizationId !== params.organizationId) {
        throw new Error('Unauthorized invoice access.');
      }

      let customerRef: ReturnType<typeof doc> | null = null;
      let custData: { totalPurchases?: number; outstandingBalance?: number } | null = null;
      if (invoice.customerId) {
        customerRef = doc(db, 'customers', invoice.customerId);
        const cSnap = await tx.get(customerRef);
        if (cSnap.exists()) {
          custData = cSnap.data() as { totalPurchases?: number; outstandingBalance?: number };
        }
      }

      const restockProductIds = Array.from(
        new Set(validLines.filter((l) => l.restock).map((l) => l.productId)),
      );
      const productSnaps = new Map<string, Product>();
      for (const pid of restockProductIds) {
        const pSnap = await tx.get(doc(db, 'products', pid));
        if (!pSnap.exists()) {
          throw new Error(`Product ${pid} not found for restocking.`);
        }
        const prod = pSnap.data() as Product;
        if (prod.organizationId !== params.organizationId) {
          throw new Error(`Unauthorized access to product ${prod.name}.`);
        }
        productSnaps.set(pid, prod);
      }

      // 2. VALIDATE QUANTITIES & COMPUTE REFUND
      const lineMap = new Map<
        string,
        { returnQuantity: number; restock: boolean; reason: string }
      >();
      for (const l of validLines) {
        lineMap.set(l.productId, {
          returnQuantity: Math.round(Number(l.returnQuantity) || 0),
          restock: Boolean(l.restock),
          reason: l.reason.trim().slice(0, 200),
        });
      }

      const preTaxNet = Math.max(0, Number(invoice.subtotal || 0) - Number(invoice.discountTotal || 0));
      const taxRatio = preTaxNet > 0 ? Number(invoice.taxTotal || 0) / preTaxNet : 0;

      const returnItems: Array<{
        productId: string;
        productName: string;
        sku: string;
        quantity: number;
        unitPrice: number;
        lineTotal: number;
        restock: boolean;
        reason: string;
      }> = [];

      const updatedInvoiceItems = (invoice.items || []).map((item) => {
        const req = lineMap.get(item.productId);
        if (!req) return item;

        const alreadyReturned = Number(item.returnedQuantity || 0);
        const remainingReturnable = Math.max(0, Number(item.quantity) - alreadyReturned);
        if (req.returnQuantity > remainingReturnable) {
          throw new Error(
            `Cannot return ${req.returnQuantity} of ${item.productName || item.sku}: only ${remainingReturnable} returnable on ${invoice.invoiceNumber}.`,
          );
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

        return {
          ...item,
          returnedQuantity: alreadyReturned + req.returnQuantity,
        };
      });

      if (returnItems.length === 0) {
        throw new Error('No matching invoice items found to return.');
      }

      totalRefund = Math.min(Number(invoice.totalAmount || 0), Math.round(totalRefund * 100) / 100);
      const allReturned = updatedInvoiceItems.every(
        (it) => Number(it.returnedQuantity || 0) >= Number(it.quantity),
      );
      const totalReturnedAfter = computeInvoiceReturnedTotal({
        ...invoice,
        items: updatedInvoiceItems,
      });
      const collectibleAfter = Math.max(0, Number(invoice.totalAmount || 0) - totalReturnedAfter);

      let nextPaymentStatus: Invoice['paymentStatus'] = invoice.paymentStatus;
      if (allReturned) {
        nextPaymentStatus = 'refunded';
      } else if (Number(invoice.paidAmount || 0) >= collectibleAfter - 0.001 && Number(invoice.paidAmount || 0) > 0) {
        nextPaymentStatus = 'paid';
      }

      // 3. ALL WRITES
      const now = serverTimestamp();

      for (const rItem of returnItems) {
        if (!rItem.restock) continue;
        const prod = productSnaps.get(rItem.productId)!;
        const { warehouseStocks, currentWhQty } = resolveWarehouseStockState(
          prod,
          params.warehouseId,
        );
        const newTotal = Number(prod.stockQty || 0) + rItem.quantity;
        warehouseStocks[params.warehouseId] = currentWhQty + rItem.quantity;

        const movId = makeEntityId('mov');
        tx.set(doc(db, 'inventoryMovements', movId), {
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
          reason: `Customer return (${returnNumber}) on ${invoice.invoiceNumber}${rItem.reason ? `: ${rItem.reason}` : ''}`.slice(0, 500),
          actorUid: params.actorUid,
          actorName: params.actorName.slice(0, 120),
          createdAt: now,
        });

        tx.update(doc(db, 'products', prod.id), {
          stockQty: newTotal,
          warehouseStocks,
          lastMovementId: movId,
          updatedBy: params.actorUid,
          updatedAt: now,
        });
      }

      tx.set(returnRef, {
        id: returnId,
        organizationId: params.organizationId,
        returnNumber,
        invoiceId: params.invoiceId,
        ...(invoice.customerId ? { customerId: invoice.customerId } : {}),
        items: returnItems,
        totalRefund,
        processedBy: params.actorUid,
        createdAt: now,
      });

      tx.update(invoiceRef, {
        items: updatedInvoiceItems,
        paymentStatus: nextPaymentStatus,
        updatedAt: now,
      });

      if (customerRef && custData) {
        tx.update(customerRef, {
          totalPurchases: Math.max(0, Math.round((Number(custData.totalPurchases || 0) - totalRefund) * 100) / 100),
          outstandingBalance: Math.max(0, Math.round((Number(custData.outstandingBalance || 0) - totalRefund) * 100) / 100),
          updatedAt: now,
        });
      }

      const auditId = makeEntityId('aud');
      tx.set(doc(db, 'auditLogs', auditId), {
        id: auditId,
        organizationId: params.organizationId,
        action: 'SALES_RETURN_PROCESSED',
        entityType: 'salesReturn',
        entityId: returnId,
        summary: `Processed sales return ${returnNumber} on ${invoice.invoiceNumber}, credit ${totalRefund} (${returnItems.filter((r) => r.restock).length} line(s) restocked).`.slice(0, 400),
        actorUid: params.actorUid,
        actorName: params.actorName.slice(0, 120),
        createdAt: now,
      });
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Cannot return')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `salesReturns/${returnId}`);
  }

  return { returnId, returnNumber, totalRefund };
}

