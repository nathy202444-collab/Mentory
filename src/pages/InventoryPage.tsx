import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  BellRing,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Edit2,
  Layers,
  PackageCheck,
  Plus,
  ScanBarcode,
  ShoppingCart,
  Tags,
  Trash2,
  Warehouse as WarehouseIcon,
} from 'lucide-react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import { useOfflineSync } from '../context/OfflineSyncContext';
import { db } from '../lib/firebase';
import { exportRowsToCsv, formatCurrency, formatDate, toDate } from '../lib/formatters';
import {
  makeEntityId,
  syncReorderNotifications,
  writeAuditLog,
} from '../lib/inventoryService';
import {
  completeStockCountOfflineAware,
  recordInventoryMovementOfflineAware,
  saveStockCountDraftOfflineAware,
} from '../lib/offlineOperations';
import type {
  Category,
  InventoryMovement,
  MovementType,
  Product,
  StockCount,
  Supplier,
  Warehouse,
} from '../types/mentory';
import type { LabelBatchItem } from '../components/ui/BarcodeLabelSheetModal';
import { BarcodeScannerModal } from '../components/ui/BarcodeScannerModal';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import {
  EmptyState,
  KpiStatCard,
  PageHeader,
  PaginationBar,
  SearchInput,
  StatusText,
} from '../components/ui/UiPrimitives';

type InventoryTab = 'levels' | 'low_stock' | 'counts' | 'warehouses' | 'movements';

const PAGE_SIZE = 15;

interface StockCountDraftLine {
  productId: string;
  productName: string;
  sku: string;
  countedQty: string;
  notes: string;
}

interface InventoryPageProps {
  products: Product[];
  categories?: Category[];
  suppliers: Supplier[];
  movements: InventoryMovement[];
  stockCounts: StockCount[];
  onSelectProduct: (productId: string) => void;
  onOpenLabelSheet: (items: LabelBatchItem[]) => void;
  onCreateReorderPo: (
    supplierId: string | undefined,
    items: Array<{ productId: string; quantity: number }>,
  ) => void;
  preselectedProductForAdjustment?: Product | null;
  onClearPreselected?: () => void;
  externalAdjustTrigger?: number;
}

export function InventoryPage({
  products,
  categories = [],
  suppliers,
  movements,
  stockCounts,
  onSelectProduct,
  onOpenLabelSheet,
  onCreateReorderPo,
  preselectedProductForAdjustment,
  onClearPreselected,
  externalAdjustTrigger = 0,
}: InventoryPageProps) {
  const {
    organization,
    settings,
    warehouses,
    notifications,
    userProfile,
    can,
    refreshWorkspaceData,
  } = useAuth();
  const { pendingEntityIds } = useOfflineSync();
  const { notify } = useToast();

  const canAdjust = can('adjust_stock');
  const canManageOrg = can('manage_org');
  const canPurchase = can('manage_purchases');
  const currency = settings?.currency || 'TZS';

  const [tab, setTab] = useState<InventoryTab>('levels');
  const [searchQuery, setSearchQuery] = useState('');
  const [warehouseFilter, setWarehouseFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [movementTypeFilter, setMovementTypeFilter] = useState<'all' | MovementType>('all');
  const [page, setPage] = useState(1);

  // Movement / Transfer Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [productId, setProductId] = useState('');
  const [movementType, setMovementType] = useState<MovementType>('stock_increase');
  const [warehouseId, setWarehouseId] = useState('');
  const [targetWarehouseId, setTargetWarehouseId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [movementScannerOpen, setMovementScannerOpen] = useState(false);

  // Reorder Alerts selection & sync
  const [selectedReorderIds, setSelectedReorderIds] = useState<string[]>([]);
  const [reorderQtyMap, setReorderQtyMap] = useState<Record<string, number>>({});
  const [reorderSupplierOverride, setReorderSupplierOverride] = useState('');
  const [syncingAlerts, setSyncingAlerts] = useState(false);

  // Stock Count Modal
  const [countModalOpen, setCountModalOpen] = useState(false);
  const [editingCount, setEditingCount] = useState<StockCount | null>(null);
  const [countWarehouseId, setCountWarehouseId] = useState('');
  const [countNotes, setCountNotes] = useState('');
  const [countLines, setCountLines] = useState<StockCountDraftLine[]>([]);
  const [addCountProductId, setAddCountProductId] = useState('');
  const [countScannerOpen, setCountScannerOpen] = useState(false);
  const [countSaving, setCountSaving] = useState(false);
  const [countError, setCountError] = useState<string | null>(null);
  const [confirmReconcileOpen, setConfirmReconcileOpen] = useState(false);

  // Warehouse Modal
  const [whModalOpen, setWhModalOpen] = useState(false);
  const [editingWh, setEditingWh] = useState<Warehouse | null>(null);
  const [whName, setWhName] = useState('');
  const [whCode, setWhCode] = useState('');
  const [whDesc, setWhDesc] = useState('');
  const [whAddr, setWhAddr] = useState('');
  const [whActive, setWhActive] = useState(true);
  const [whSaving, setWhSaving] = useState(false);

  const defaultWhId =
    settings?.defaultWarehouseId || warehouses.find((w) => w.isDefault)?.id || warehouses[0]?.id || '';

  const activeWarehouses = useMemo(
    () => warehouses.filter((w) => w.isActive !== false),
    [warehouses],
  );

  const warehouseNameMap = useMemo(() => {
    const map = new Map<string, string>();
    warehouses.forEach((w) => map.set(w.id, `${w.name} (${w.code})`));
    return map;
  }, [warehouses]);

  const getProductWhQty = (product: Product, whId: string): number => {
    if (!whId) return Number(product.stockQty || 0);
    const ws = product.warehouseStocks || {};
    if (Object.keys(ws).length > 0) {
      return Number(ws[whId] ?? 0);
    }
    const fallbackWh = product.defaultWarehouseId || defaultWhId;
    return whId === fallbackWh ? Number(product.stockQty || 0) : 0;
  };

  const activeProducts = useMemo(
    () => products.filter((p) => p.status !== 'archived'),
    [products],
  );

  const openMovementModal = (
    product?: Product,
    presetType: MovementType = 'stock_increase',
    presetSourceWh?: string,
  ) => {
    const srcWh = presetSourceWh || product?.defaultWarehouseId || defaultWhId;
    const altWh =
      activeWarehouses.find((w) => w.id !== srcWh)?.id ||
      warehouses.find((w) => w.id !== srcWh)?.id ||
      '';
    setProductId(product?.id || activeProducts[0]?.id || '');
    setWarehouseId(srcWh);
    setTargetWarehouseId(altWh);
    setMovementType(presetType);
    setQuantity('1');
    setReason('');
    setFormError(null);
    setModalOpen(true);
  };

  useEffect(() => {
    if (preselectedProductForAdjustment && canAdjust) {
      openMovementModal(preselectedProductForAdjustment);
      onClearPreselected?.();
    }
  }, [preselectedProductForAdjustment]);

  useEffect(() => {
    if (externalAdjustTrigger > 0 && canAdjust) {
      openMovementModal();
    }
  }, [externalAdjustTrigger]);

  useEffect(() => {
    setPage(1);
  }, [tab, searchQuery, warehouseFilter, categoryFilter, movementTypeFilter, dateFrom, dateTo]);

  const lowStockProducts = useMemo(
    () =>
      activeProducts
        .filter((p) => Number(p.stockQty) <= Number(p.reorderLevel))
        .sort((a, b) => a.stockQty - b.stockQty),
    [activeProducts],
  );

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const base = tab === 'low_stock' ? lowStockProducts : activeProducts;
    return base.filter((p) => {
      if (categoryFilter && p.categoryId !== categoryFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.productCode.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.toLowerCase().includes(q)) ||
        (p.binLocation && p.binLocation.toLowerCase().includes(q))
      );
    });
  }, [activeProducts, lowStockProducts, tab, searchQuery, categoryFilter]);

  const filteredMovements = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const fromMs = dateFrom ? new Date(dateFrom).setHours(0, 0, 0, 0) : null;
    const toMs = dateTo ? new Date(dateTo).setHours(23, 59, 59, 999) : null;
    return movements.filter((m) => {
      if (
        warehouseFilter &&
        m.warehouseId !== warehouseFilter &&
        m.targetWarehouseId !== warehouseFilter
      ) {
        return false;
      }
      if (movementTypeFilter !== 'all' && m.movementType !== movementTypeFilter) {
        return false;
      }
      if (fromMs !== null || toMs !== null) {
        const ms = toDate(m.createdAt)?.getTime() ?? null;
        if (ms === null) return false;
        if (fromMs !== null && ms < fromMs) return false;
        if (toMs !== null && ms > toMs) return false;
      }
      if (!q) return true;
      return (
        (m.productName || '').toLowerCase().includes(q) ||
        (m.sku || '').toLowerCase().includes(q) ||
        (m.reason || '').toLowerCase().includes(q) ||
        (m.referenceNumber || '').toLowerCase().includes(q)
      );
    });
  }, [movements, warehouseFilter, movementTypeFilter, searchQuery, dateFrom, dateTo]);

  const filteredStockCounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return stockCounts.filter((sc) => {
      if (warehouseFilter && sc.warehouseId !== warehouseFilter) return false;
      if (!q) return true;
      return (
        (sc.referenceNumber || '').toLowerCase().includes(q) ||
        (warehouseNameMap.get(sc.warehouseId) || '').toLowerCase().includes(q) ||
        (sc.notes || '').toLowerCase().includes(q)
      );
    });
  }, [stockCounts, warehouseFilter, searchQuery, warehouseNameMap]);

  const productsTotalPages = Math.max(1, Math.ceil(filteredProducts.length / PAGE_SIZE));
  const countsTotalPages = Math.max(1, Math.ceil(filteredStockCounts.length / PAGE_SIZE));
  const movementsTotalPages = Math.max(1, Math.ceil(filteredMovements.length / PAGE_SIZE));

  const paginatedProducts = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filteredProducts.slice(start, start + PAGE_SIZE);
  }, [filteredProducts, page]);

  const paginatedCounts = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filteredStockCounts.slice(start, start + PAGE_SIZE);
  }, [filteredStockCounts, page]);

  const paginatedMovements = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filteredMovements.slice(start, start + PAGE_SIZE);
  }, [filteredMovements, page]);

  const totalValuation = useMemo(
    () =>
      activeProducts.reduce(
        (sum, p) => sum + Number(p.stockQty || 0) * Number(p.purchaseCost || 0),
        0,
      ),
    [activeProducts],
  );

  const selectedMovementProduct = useMemo(
    () => activeProducts.find((p) => p.id === productId) || null,
    [activeProducts, productId],
  );

  const handleRecordMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !userProfile || !canAdjust) return;
    if (!productId || !warehouseId) {
      setFormError('Select a product and warehouse.');
      return;
    }
    if (!reason.trim()) {
      setFormError('Reason / audit notes are required for every stock adjustment.');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      const res = await recordInventoryMovementOfflineAware({
        organizationId: organization.id,
        productId,
        warehouseId,
        targetWarehouseId: movementType === 'warehouse_transfer' ? targetWarehouseId : undefined,
        movementType,
        quantity: Number(quantity),
        reason: reason.trim(),
        allowNegativeStock: Boolean(settings?.allowNegativeStock),
        notifyLowStock: settings?.notifyLowStock ?? true,
        actorUid: userProfile.uid,
        actorName: userProfile.displayName,
      });
      notify(
        res.queued
          ? 'Inventory movement saved locally (will sync when online).'
          : 'Inventory movement recorded atomically.',
        'success',
      );
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to record movement.');
    } finally {
      setSaving(false);
    }
  };

  const handleMovementBarcodeMatch = (code: string) => {
    const clean = code.trim().toLowerCase();
    const match = activeProducts.find(
      (p) =>
        (p.barcode && p.barcode.toLowerCase() === clean) ||
        p.sku.toLowerCase() === clean ||
        p.productCode.toLowerCase() === clean ||
        (p.mpn && p.mpn.toLowerCase() === clean),
    );
    if (!match) {
      notify(`No spare part found with code "${code}".`, 'error');
      return;
    }
    setProductId(match.id);
    notify(`Selected ${match.name} (${match.sku})`, 'success');
  };

  // Reorder Alerts actions
  const getSuggestedOrderQty = (p: Product) => {
    if (reorderQtyMap[p.id] && reorderQtyMap[p.id] > 0) return reorderQtyMap[p.id];
    return Math.max(5, Number(p.reorderLevel || 0) * 2 - Math.max(0, Number(p.stockQty || 0)));
  };

  const handleSyncReorderAlerts = async () => {
    if (!organization) return;
    if (!navigator.onLine) {
      notify('Connect to the internet to publish organization reorder alerts.', 'info');
      return;
    }
    setSyncingAlerts(true);
    try {
      const created = await syncReorderNotifications({
        organizationId: organization.id,
        products: activeProducts,
        existingUnreadNotifications: notifications,
        notifyLowStock: settings?.notifyLowStock ?? true,
      });
      if (created > 0) {
        notify(`Published ${created} new reorder alert notification(s).`, 'success');
      } else if (!(settings?.notifyLowStock ?? true)) {
        notify('Low-stock notifications are disabled in Organization Settings.', 'info');
      } else {
        notify('All low-stock items already have active notifications.', 'info');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to sync reorder alerts.', 'error');
    } finally {
      setSyncingAlerts(false);
    }
  };

  const handleCreateBulkReorderPo = () => {
    const selectedProducts = lowStockProducts.filter((p) => selectedReorderIds.includes(p.id));
    if (selectedProducts.length === 0) {
      notify('Select at least one low-stock part to reorder.', 'error');
      return;
    }
    const inferredSupplier =
      reorderSupplierOverride ||
      selectedProducts.find((p) => p.preferredSupplierId)?.preferredSupplierId;
    onCreateReorderPo(
      inferredSupplier,
      selectedProducts.map((p) => ({
        productId: p.id,
        quantity: getSuggestedOrderQty(p),
      })),
    );
  };

  // Stock Count actions
  const openStockCountModal = (existing?: StockCount) => {
    setCountError(null);
    if (existing) {
      setEditingCount(existing);
      setCountWarehouseId(existing.warehouseId);
      setCountNotes(existing.notes || '');
      setCountLines(
        existing.items.map((it) => ({
          productId: it.productId,
          productName: it.productName,
          sku: it.sku,
          countedQty: String(it.countedQty),
          notes: it.notes || '',
        })),
      );
    } else {
      setEditingCount(null);
      setCountWarehouseId(warehouseFilter || defaultWhId);
      setCountNotes('');
      const initialLines = activeProducts.slice(0, 25).map((p) => ({
        productId: p.id,
        productName: p.name,
        sku: p.sku,
        countedQty: String(getProductWhQty(p, warehouseFilter || defaultWhId)),
        notes: '',
      }));
      setCountLines(initialLines);
    }
    setAddCountProductId(activeProducts[0]?.id || '');
    setCountModalOpen(true);
  };

  const isCompletedView = editingCount?.status === 'completed';

  const loadPresetCountItems = (mode: 'all' | 'low_stock') => {
    const source = mode === 'low_stock' ? lowStockProducts : activeProducts;
    const capped = source.slice(0, 100);
    setCountLines(
      capped.map((p) => ({
        productId: p.id,
        productName: p.name,
        sku: p.sku,
        countedQty: String(getProductWhQty(p, countWarehouseId)),
        notes: '',
      })),
    );
    if (source.length > 100) {
      notify('Stock count session capped at 100 parts per sheet.', 'info');
    }
  };

  const addProductToCount = (prod: Product, incrementIfPresent = false) => {
    if (isCompletedView) return;
    setCountLines((prev) => {
      const idx = prev.findIndex((l) => l.productId === prod.id);
      if (idx >= 0) {
        if (!incrementIfPresent) {
          notify(`${prod.sku} is already on this count sheet.`, 'info');
          return prev;
        }
        return prev.map((l, i) =>
          i === idx ? { ...l, countedQty: String((Number(l.countedQty) || 0) + 1) } : l,
        );
      }
      if (prev.length >= 100) {
        notify('Maximum 100 items allowed per stock count session.', 'error');
        return prev;
      }
      return [
        ...prev,
        {
          productId: prod.id,
          productName: prod.name,
          sku: prod.sku,
          countedQty: incrementIfPresent
            ? '1'
            : String(getProductWhQty(prod, countWarehouseId)),
          notes: '',
        },
      ];
    });
  };

  const handleCountBarcodeScan = (code: string) => {
    const clean = code.trim().toLowerCase();
    const match = activeProducts.find(
      (p) =>
        (p.barcode && p.barcode.toLowerCase() === clean) ||
        p.sku.toLowerCase() === clean ||
        p.productCode.toLowerCase() === clean ||
        (p.mpn && p.mpn.toLowerCase() === clean),
    );
    if (!match) {
      notify(`No spare part found with code "${code}".`, 'error');
      return;
    }
    addProductToCount(match, true);
    notify(`Counted +1 for ${match.name} (${match.sku})`, 'success');
  };

  const handleSaveCount = async (finalize: boolean) => {
    if (!organization || !userProfile || !canAdjust || isCompletedView) return;
    if (!countWarehouseId) {
      setCountError('Select a warehouse for this stock count.');
      return;
    }
    if (countLines.length === 0) {
      setCountError('Add at least one spare part to the stock count sheet.');
      return;
    }

    setCountSaving(true);
    setCountError(null);
    try {
      if (finalize) {
        const res = await completeStockCountOfflineAware({
          organizationId: organization.id,
          existingCountId: editingCount?.id,
          existingReferenceNumber: editingCount?.referenceNumber,
          warehouseId: countWarehouseId,
          items: countLines.map((l) => ({
            productId: l.productId,
            productName: l.productName,
            sku: l.sku,
            countedQty: Math.max(0, Number(l.countedQty) || 0),
            notes: l.notes,
          })),
          notes: countNotes,
          allowNegativeStock: Boolean(settings?.allowNegativeStock),
          notifyLowStock: settings?.notifyLowStock ?? true,
          actorUid: userProfile.uid,
          actorName: userProfile.displayName,
        });
        notify(
          res.queued
            ? `Stock count ${res.referenceNumber} saved locally (${res.adjustedCount} variance adjustment${res.adjustedCount === 1 ? '' : 's'}). Will sync when online.`
            : `Stock count ${res.referenceNumber} reconciled (${res.adjustedCount} variance adjustment${res.adjustedCount === 1 ? '' : 's'}).`,
          'success',
        );
      } else {
        const draftRes = await saveStockCountDraftOfflineAware({
          organizationId: organization.id,
          existingCountId: editingCount?.id,
          existingReferenceNumber: editingCount?.referenceNumber,
          warehouseId: countWarehouseId,
          items: countLines.map((l) => {
            const prod = products.find((p) => p.id === l.productId);
            const sys = prod ? getProductWhQty(prod, countWarehouseId) : 0;
            const cnt = Math.max(0, Number(l.countedQty) || 0);
            return {
              productId: l.productId,
              productName: l.productName,
              sku: l.sku,
              systemQty: sys,
              countedQty: cnt,
              variance: cnt - sys,
              notes: l.notes,
            };
          }),
          notes: countNotes,
          actorUid: userProfile.uid,
          actorName: userProfile.displayName,
        });
        notify(
          draftRes.queued
            ? 'Stock count draft saved locally (queued for sync).'
            : 'Stock count draft saved.',
          'success',
        );
      }
      setConfirmReconcileOpen(false);
      setCountModalOpen(false);
    } catch (err) {
      setCountError(err instanceof Error ? err.message : 'Failed to save stock count.');
    } finally {
      setCountSaving(false);
    }
  };

  // Warehouse CRUD modal
  const openWarehouseModal = (wh?: Warehouse) => {
    if (wh) {
      setEditingWh(wh);
      setWhName(wh.name);
      setWhCode(wh.code);
      setWhDesc(wh.description || '');
      setWhAddr(wh.address || '');
      setWhActive(wh.isActive !== false);
    } else {
      setEditingWh(null);
      setWhName('');
      setWhCode('');
      setWhDesc('');
      setWhAddr('');
      setWhActive(true);
    }
    setWhModalOpen(true);
  };

  const handleSaveWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !userProfile || !canManageOrg) return;
    if (!whName.trim() || !whCode.trim()) return;
    if (!navigator.onLine) {
      notify('Connect to the internet to create or edit warehouses.', 'error');
      return;
    }

    setWhSaving(true);
    try {
      if (editingWh) {
        await updateDoc(doc(db, 'warehouses', editingWh.id), {
          name: whName.trim().slice(0, 120),
          code: whCode.trim().toUpperCase().slice(0, 20),
          description: whDesc.trim().slice(0, 400),
          address: whAddr.trim().slice(0, 300),
          isActive: whActive,
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          organizationId: organization.id,
          action: 'WAREHOUSE_UPDATED',
          entityType: 'warehouse',
          entityId: editingWh.id,
          summary: `Updated warehouse ${whName.trim()} (${whCode.trim().toUpperCase()}).`,
          actorUid: userProfile.uid,
          actorName: userProfile.displayName,
        });
        notify('Warehouse updated.', 'success');
      } else {
        const whId = makeEntityId('wh');
        await setDoc(doc(db, 'warehouses', whId), {
          id: whId,
          organizationId: organization.id,
          name: whName.trim().slice(0, 120),
          code: whCode.trim().toUpperCase().slice(0, 20),
          description: whDesc.trim().slice(0, 400),
          address: whAddr.trim().slice(0, 300),
          isDefault: warehouses.length === 0,
          isActive: whActive,
          createdBy: userProfile.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          organizationId: organization.id,
          action: 'WAREHOUSE_CREATED',
          entityType: 'warehouse',
          entityId: whId,
          summary: `Created warehouse ${whName.trim()} (${whCode.trim().toUpperCase()}).`,
          actorUid: userProfile.uid,
          actorName: userProfile.displayName,
        });
        notify('Warehouse created.', 'success');
      }
      setWhModalOpen(false);
      await refreshWorkspaceData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save warehouse.', 'error');
    } finally {
      setWhSaving(false);
    }
  };

  const handleExportLedgerCsv = () => {
    exportRowsToCsv(
      `mentory-movement-ledger-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Date',
        'SKU',
        'Part Name',
        'Movement Type',
        'Source Warehouse',
        'Destination Warehouse',
        'Delta',
        'Balance After',
        'Reference',
        'User',
        'Reason',
      ],
      filteredMovements.map((m) => [
        formatDate(m.createdAt, settings?.dateFormat, settings?.timezone, true),
        m.sku || '',
        m.productName || m.productId,
        m.movementType,
        warehouseNameMap.get(m.warehouseId) || m.warehouseId,
        m.targetWarehouseId ? warehouseNameMap.get(m.targetWarehouseId) || m.targetWarehouseId : '',
        m.quantityDelta,
        m.balanceAfter,
        m.referenceNumber || '',
        m.actorName || m.actorUid,
        m.reason || '',
      ]),
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inventory & Warehouse Control"
        description="Track live warehouse balances, audit physical stock counts, manage transfers, and inspect the immutable movement ledger."
        actions={
          <>
            {tab === 'levels' && (
              <button
                type="button"
                onClick={() =>
                  exportRowsToCsv(
                    `mentory-stock-levels-${new Date().toISOString().slice(0, 10)}.csv`,
                    ['SKU', 'Part Name', 'Category', 'On Hand', 'Reserved', 'Available', 'Reorder Level', 'Unit Cost', 'Stock Value'],
                    filteredProducts.map((p) => {
                      const whQty = warehouseFilter ? getProductWhQty(p, warehouseFilter) : Number(p.stockQty || 0);
                      return [
                        p.sku,
                        p.name,
                        p.categoryName || '',
                        whQty,
                        p.reservedQty || 0,
                        Math.max(0, whQty - Number(p.reservedQty || 0)),
                        p.reorderLevel,
                        p.purchaseCost,
                        whQty * Number(p.purchaseCost || 0),
                      ];
                    }),
                  )
                }
                className="ui-btn-secondary"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
            )}
            {tab === 'movements' && (
              <button
                type="button"
                onClick={handleExportLedgerCsv}
                className="ui-btn-secondary"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
            )}
            {canAdjust && tab === 'counts' && (
              <button
                type="button"
                onClick={() => openStockCountModal()}
                disabled={activeProducts.length === 0}
                className="ui-btn-primary"
              >
                <ClipboardCheck className="w-3.5 h-3.5" />
                New Stock Count
              </button>
            )}
            {canManageOrg && tab === 'warehouses' && (
              <button
                type="button"
                onClick={() => openWarehouseModal()}
                className="ui-btn-secondary"
              >
                <Building2 className="w-3.5 h-3.5" />
                Add Warehouse
              </button>
            )}
            {canAdjust && (
              <button
                type="button"
                onClick={() => openMovementModal()}
                disabled={activeProducts.length === 0}
                className="ui-btn-primary"
              >
                <Plus className="w-3.5 h-3.5" />
                Adjust / Transfer Stock
              </button>
            )}
          </>
        }
      />

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiStatCard
          label="Stock Valuation"
          value={formatCurrency(totalValuation, currency)}
          subtext="Cost basis across all warehouses"
          icon={Layers}
        />
        <KpiStatCard
          label="Active Spare Parts"
          value={activeProducts.length}
          subtext={`${warehouses.filter((w) => w.isActive !== false).length} active warehouse(s)`}
          icon={PackageCheck}
          onClick={() => setTab('levels')}
        />
        <KpiStatCard
          label="Low / Out of Stock"
          value={lowStockProducts.length}
          subtext="At or below reorder point"
          icon={AlertTriangle}
          tone={lowStockProducts.length > 0 ? 'warning' : 'success'}
          onClick={() => setTab('low_stock')}
        />
        <KpiStatCard
          label="Stock Counts & Ledger"
          value={`${stockCounts.length} / ${movements.length}`}
          subtext="Count sheets · Traceable entries"
          icon={ClipboardCheck}
          onClick={() => setTab('movements')}
        />
      </div>

      {/* Tabs & Filters */}
      <div className="ui-card p-3 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-md overflow-x-auto">
          {(
            [
              ['levels', `Stock Levels (${activeProducts.length})`],
              ['low_stock', `Reorder Alerts (${lowStockProducts.length})`],
              ['counts', `Stock Counts (${stockCounts.length})`],
              ['warehouses', `Warehouses (${warehouses.length})`],
              ['movements', `Movement Ledger (${movements.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                tab === id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 flex-1 xl:justify-end">
          <SearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search SKU, part, barcode, ref..."
            className="flex-1 min-w-[200px] max-w-xs"
          />
          {(tab === 'levels' || tab === 'low_stock') && categories.length > 0 && (
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="ui-select-sm"
            >
              <option value="">All Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.code})
                </option>
              ))}
            </select>
          )}
          {tab === 'movements' && (
            <>
              <select
                value={movementTypeFilter}
                onChange={(e) => setMovementTypeFilter(e.target.value as 'all' | MovementType)}
                className="ui-select-sm"
              >
                <option value="all">All Movement Types</option>
                <option value="purchase_received">Purchase Received</option>
                <option value="stock_increase">Stock Increase</option>
                <option value="stock_decrease">Stock Decrease</option>
                <option value="warehouse_transfer">Warehouse Transfer</option>
                <option value="opening_balance">Opening Balance</option>
                <option value="supplier_return">Supplier Return</option>
                <option value="sale">Sale</option>
                <option value="customer_return">Customer Return</option>
              </select>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                aria-label="From date"
                className="ui-input-sm w-auto font-mono"
              />
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                aria-label="To date"
                className="ui-input-sm w-auto font-mono"
              />
            </>
          )}
          <select
            value={warehouseFilter}
            onChange={(e) => setWarehouseFilter(e.target.value)}
            className="ui-select-sm"
          >
            <option value="">All Warehouses</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code} — {w.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* TAB 1: Stock Levels */}
      {tab === 'levels' && (
        <div className="ui-card overflow-hidden">
          {filteredProducts.length === 0 ? (
            <EmptyState
              icon={PackageCheck}
              title="No spare parts match your filters"
              description="Try clearing the search term, category, or warehouse selection to inspect all stock levels."
            />
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-3">Part</th>
                      <th className="px-4 py-3">SKU / Bin</th>
                      <th className="px-4 py-3 text-right">
                        {warehouseFilter ? 'Wh Stock' : 'On Hand'}
                      </th>
                      <th className="px-4 py-3 text-right">Reserved</th>
                      <th className="px-4 py-3 text-right">Available</th>
                      <th className="px-4 py-3 text-right">Reorder</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Valuation</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {paginatedProducts.map((p) => {
                      const whQty = warehouseFilter
                        ? getProductWhQty(p, warehouseFilter)
                        : Number(p.stockQty || 0);
                      const available = Math.max(0, whQty - Number(p.reservedQty || 0));
                      const valuation = whQty * Number(p.purchaseCost || 0);
                      const statusTone: 'danger' | 'warning' | 'success' =
                        whQty <= 0 ? 'danger' : whQty <= p.reorderLevel ? 'warning' : 'success';
                      const statusLabel =
                        whQty <= 0 ? 'Out of Stock' : whQty <= p.reorderLevel ? 'Low Stock' : 'Optimal';

                      return (
                        <tr
                          key={p.id}
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="px-4 py-3">
                            <button
                              type="button"
                              onClick={() => onSelectProduct(p.id)}
                              className="font-medium text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 text-left"
                            >
                              {p.name}
                            </button>
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                            <div>{p.sku}</div>
                            {p.binLocation && (
                              <div className="text-[11px] text-slate-400 dark:text-slate-500">
                                Bin: {p.binLocation}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs text-slate-900 dark:text-slate-100 tabular-nums">
                            {whQty}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                            {p.reservedQty || 0}
                          </td>
                          <td
                            className={`px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums ${
                              whQty <= 0
                                ? 'text-red-600 dark:text-red-400'
                                : whQty <= p.reorderLevel
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {available}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                            {p.reorderLevel}
                          </td>
                          <td className="px-4 py-3">
                            <StatusText tone={statusTone} label={statusLabel} />
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs text-slate-900 dark:text-slate-100 tabular-nums">
                            {formatCurrency(valuation, currency)}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap space-x-3">
                            <button
                              type="button"
                              onClick={() =>
                                onOpenLabelSheet([
                                  { productId: p.id, quantity: Math.max(1, Math.min(20, whQty || 1)) },
                                ])
                              }
                              className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                            >
                              <Tags className="w-3 h-3" />
                              Label
                            </button>
                            {canAdjust && (
                              <button
                                type="button"
                                onClick={() =>
                                  openMovementModal(p, 'stock_increase', warehouseFilter || undefined)
                                }
                                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                              >
                                <ArrowLeftRight className="w-3 h-3" />
                                Adjust
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards */}
              <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                {paginatedProducts.map((p) => {
                  const whQty = warehouseFilter
                    ? getProductWhQty(p, warehouseFilter)
                    : Number(p.stockQty || 0);
                  const available = Math.max(0, whQty - Number(p.reservedQty || 0));
                  const statusTone: 'danger' | 'warning' | 'success' =
                    whQty <= 0 ? 'danger' : whQty <= p.reorderLevel ? 'warning' : 'success';
                  const statusLabel =
                    whQty <= 0 ? 'Out of Stock' : whQty <= p.reorderLevel ? 'Low Stock' : 'Optimal';

                  return (
                    <div key={p.id} className="p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => onSelectProduct(p.id)}
                            className="font-medium text-sm text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 text-left truncate block"
                          >
                            {p.name}
                          </button>
                          <div className="font-mono text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            {p.sku}
                            {p.binLocation ? ` · Bin ${p.binLocation}` : ''}
                          </div>
                        </div>
                        <StatusText tone={statusTone} label={statusLabel} />
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-xs pt-1">
                        <div>
                          <div className="text-[11px] text-slate-400 dark:text-slate-500">On Hand</div>
                          <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                            {whQty}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-400 dark:text-slate-500">Available</div>
                          <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                            {available}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[11px] text-slate-400 dark:text-slate-500">Valuation</div>
                          <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                            {formatCurrency(whQty * Number(p.purchaseCost || 0), currency)}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center justify-end gap-3 pt-1">
                        <button
                          type="button"
                          onClick={() =>
                            onOpenLabelSheet([
                              { productId: p.id, quantity: Math.max(1, Math.min(20, whQty || 1)) },
                            ])
                          }
                          className="text-xs font-medium text-slate-600 dark:text-slate-400"
                        >
                          Print Label
                        </button>
                        {canAdjust && (
                          <button
                            type="button"
                            onClick={() =>
                              openMovementModal(p, 'stock_increase', warehouseFilter || undefined)
                            }
                            className="text-xs font-medium text-blue-600 dark:text-blue-400"
                          >
                            Adjust Stock
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <PaginationBar
                page={page}
                totalPages={productsTotalPages}
                totalItems={filteredProducts.length}
                pageSize={PAGE_SIZE}
                onPageChange={setPage}
                itemLabel="parts"
              />
            </>
          )}
        </div>
      )}

      {/* TAB 2: Low Stock & Automatic Reorder Alerts */}
      {tab === 'low_stock' && (
        <div className="space-y-4">
          <div className="bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
              <div className="text-xs text-amber-950 dark:text-amber-100">
                <div className="font-semibold">
                  {lowStockProducts.length} spare part(s) at or below reorder threshold
                </div>
                <p className="text-amber-800 dark:text-amber-300/90 mt-0.5">
                  Select parts below to generate a pre-filled Purchase Order for your supplier, or sync unread bell alerts across your workspace.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleSyncReorderAlerts()}
                disabled={syncingAlerts || lowStockProducts.length === 0}
                className="ui-btn-secondary h-8 text-xs"
              >
                <BellRing className="w-3.5 h-3.5" />
                {syncingAlerts ? 'Syncing...' : 'Sync Reorder Notifications'}
              </button>

              {canPurchase && (
                <>
                  <select
                    value={reorderSupplierOverride}
                    onChange={(e) => setReorderSupplierOverride(e.target.value)}
                    className="ui-select-sm"
                  >
                    <option value="">Use Preferred Supplier</option>
                    {suppliers
                      .filter((s) => s.status === 'active')
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleCreateBulkReorderPo}
                    disabled={selectedReorderIds.length === 0}
                    className="ui-btn-primary h-8 text-xs"
                  >
                    <ShoppingCart className="w-3.5 h-3.5" />
                    Create Reorder PO ({selectedReorderIds.length})
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="ui-card overflow-hidden">
            {filteredProducts.length === 0 ? (
              <EmptyState
                icon={CheckCircle2}
                title="All spare parts above reorder threshold"
                description="No parts currently require replenishment. New alerts appear here automatically as sales or adjustments reduce stock."
              />
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-semibold">
                      <tr>
                        <th className="px-4 py-3 w-10">
                          <input
                            type="checkbox"
                            checked={
                              filteredProducts.length > 0 &&
                              filteredProducts.every((p) => selectedReorderIds.includes(p.id))
                            }
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedReorderIds(filteredProducts.map((p) => p.id));
                              } else {
                                setSelectedReorderIds([]);
                              }
                            }}
                            aria-label="Select all low-stock parts"
                          />
                        </th>
                        <th className="px-4 py-3">Part / SKU</th>
                        <th className="px-4 py-3">Preferred Supplier</th>
                        <th className="px-4 py-3 text-right">Current Stock</th>
                        <th className="px-4 py-3 text-right">Reorder Level</th>
                        <th className="px-4 py-3 text-right">Order Qty</th>
                        <th className="px-4 py-3 text-right">Est. Cost</th>
                        <th className="px-4 py-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {paginatedProducts.map((p) => {
                        const checked = selectedReorderIds.includes(p.id);
                        const orderQty = getSuggestedOrderQty(p);
                        const estCost = orderQty * Number(p.purchaseCost || 0);
                        return (
                          <tr
                            key={p.id}
                            className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                          >
                            <td className="px-4 py-3">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  setSelectedReorderIds((prev) =>
                                    e.target.checked
                                      ? [...prev, p.id]
                                      : prev.filter((id) => id !== p.id),
                                  );
                                }}
                              />
                            </td>
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() => onSelectProduct(p.id)}
                                className="font-medium text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 text-left"
                              >
                                {p.name}
                              </button>
                              <div className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                                {p.sku}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                              {p.preferredSupplierName || 'Unassigned'}
                            </td>
                            <td
                              className={`px-4 py-3 text-right font-mono font-semibold tabular-nums ${
                                p.stockQty <= 0
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-amber-600 dark:text-amber-400'
                              }`}
                            >
                              {p.stockQty}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                              {p.reorderLevel}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <input
                                type="number"
                                min="1"
                                value={orderQty}
                                onChange={(e) =>
                                  setReorderQtyMap((prev) => ({
                                    ...prev,
                                    [p.id]: Math.max(1, Number(e.target.value) || 1),
                                  }))
                                }
                                className="ui-input-sm w-16 font-mono text-right inline-block"
                              />
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                              {formatCurrency(estCost, currency)}
                            </td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              {canPurchase && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onCreateReorderPo(
                                      reorderSupplierOverride || p.preferredSupplierId,
                                      [{ productId: p.id, quantity: orderQty }],
                                    )
                                  }
                                  className="font-medium text-blue-600 dark:text-blue-400 hover:underline"
                                >
                                  Reorder PO
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <PaginationBar
                  page={page}
                  totalPages={productsTotalPages}
                  totalItems={filteredProducts.length}
                  pageSize={PAGE_SIZE}
                  onPageChange={setPage}
                  itemLabel="alerts"
                />
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: Physical Stock Counts */}
      {tab === 'counts' && (
        <div className="ui-card overflow-hidden">
          {!canAdjust ? (
            <EmptyState
              icon={ClipboardCheck}
              title="Access restricted"
              description="Your role does not have permission to view or reconcile physical stock counts."
            />
          ) : filteredStockCounts.length === 0 ? (
            <EmptyState
              icon={ClipboardCheck}
              title="No physical stock counts recorded"
              description="Audit physical shelf quantities by warehouse, scan barcodes to tally quickly, and reconcile variances atomically."
              action={
                <button
                  type="button"
                  onClick={() => openStockCountModal()}
                  disabled={activeProducts.length === 0}
                  className="ui-btn-primary"
                >
                  <ClipboardCheck className="w-3.5 h-3.5" />
                  New Stock Count
                </button>
              }
            />
          ) : (
            <>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-semibold">
                    <tr>
                      <th className="px-4 py-3">Count Sheet #</th>
                      <th className="px-4 py-3">Warehouse</th>
                      <th className="px-4 py-3 text-right">Parts Checked</th>
                      <th className="px-4 py-3 text-right">Net Variance</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Last Updated</th>
                      <th className="px-4 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {paginatedCounts.map((sc) => {
                      const netVar = (sc.items || []).reduce(
                        (s, it) => s + Number(it.variance || 0),
                        0,
                      );
                      const isDone = sc.status === 'completed';
                      return (
                        <tr
                          key={sc.id}
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {sc.referenceNumber}
                          </td>
                          <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                            {warehouseNameMap.get(sc.warehouseId) || sc.warehouseId}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                            {sc.items?.length || 0}
                          </td>
                          <td
                            className={`px-4 py-3 text-right font-mono font-semibold tabular-nums ${
                              netVar > 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : netVar < 0
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {netVar > 0 ? `+${netVar}` : netVar}
                          </td>
                          <td className="px-4 py-3">
                            <StatusText
                              tone={isDone ? 'success' : 'warning'}
                              label={isDone ? 'Completed & Reconciled' : 'Draft'}
                            />
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                            {formatDate(
                              sc.updatedAt || sc.createdAt,
                              settings?.dateFormat,
                              settings?.timezone,
                              true,
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => openStockCountModal(sc)}
                              className="font-medium text-blue-600 dark:text-blue-400 hover:underline"
                            >
                              {isDone ? 'View Sheet' : 'Resume Count'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                {paginatedCounts.map((sc) => {
                  const netVar = (sc.items || []).reduce(
                    (s, it) => s + Number(it.variance || 0),
                    0,
                  );
                  const isDone = sc.status === 'completed';
                  return (
                    <div key={sc.id} className="p-4 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-mono font-semibold text-sm text-slate-900 dark:text-slate-100">
                            {sc.referenceNumber}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {warehouseNameMap.get(sc.warehouseId) || sc.warehouseId}
                          </div>
                        </div>
                        <StatusText
                          tone={isDone ? 'success' : 'warning'}
                          label={isDone ? 'Reconciled' : 'Draft'}
                        />
                      </div>
                      <div className="flex items-center justify-between text-xs pt-1">
                        <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          {sc.items?.length || 0} parts · Var {netVar > 0 ? `+${netVar}` : netVar}
                        </span>
                        <button
                          type="button"
                          onClick={() => openStockCountModal(sc)}
                          className="font-medium text-blue-600 dark:text-blue-400"
                        >
                          {isDone ? 'View Sheet' : 'Resume'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <PaginationBar
                page={page}
                totalPages={countsTotalPages}
                totalItems={filteredStockCounts.length}
                pageSize={PAGE_SIZE}
                onPageChange={setPage}
                itemLabel="count sheets"
              />
            </>
          )}
        </div>
      )}

      {/* TAB 4: Warehouses & Transfers */}
      {tab === 'warehouses' && (
        <div className="space-y-4">
          {warehouses.length === 0 ? (
            <div className="ui-card">
              <EmptyState
                icon={WarehouseIcon}
                title="No warehouses configured"
                description="Add a warehouse or branch depot to track multi-location spare-part quantities and inter-branch stock transfers."
                action={
                  canManageOrg ? (
                    <button
                      type="button"
                      onClick={() => openWarehouseModal()}
                      className="ui-btn-primary"
                    >
                      <Building2 className="w-3.5 h-3.5" />
                      Add Warehouse
                    </button>
                  ) : undefined
                }
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {warehouses.map((w) => {
                let skusInWh = 0;
                let unitsInWh = 0;
                let valueInWh = 0;
                for (const p of activeProducts) {
                  const qty = getProductWhQty(p, w.id);
                  if (qty > 0) {
                    skusInWh += 1;
                    unitsInWh += qty;
                    valueInWh += qty * Number(p.purchaseCost || 0);
                  }
                }
                return (
                  <div
                    key={w.id}
                    className="ui-card p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {w.name}
                            {w.isDefault && (
                              <span className="ml-2 text-xs font-medium text-blue-600 dark:text-blue-400">
                                · Default
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 mt-1">
                            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                              Code: {w.code}
                            </span>
                            <StatusText
                              tone={w.isActive === false ? 'muted' : 'success'}
                              label={w.isActive === false ? 'Inactive' : 'Active'}
                            />
                          </div>
                        </div>
                        {canManageOrg && (
                          <button
                            type="button"
                            onClick={() => openWarehouseModal(w)}
                            className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded border border-slate-200 dark:border-slate-700"
                            aria-label={`Edit ${w.name}`}
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      {w.address && (
                        <p className="text-xs text-slate-500 dark:text-slate-400">{w.address}</p>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                      <div>
                        <div className="text-slate-400 dark:text-slate-500">Stocked SKUs</div>
                        <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                          {skusInWh}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400 dark:text-slate-500">Total Units</div>
                        <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                          {unitsInWh}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400 dark:text-slate-500">Valuation</div>
                        <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5 truncate">
                          {formatCurrency(valueInWh, currency)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => {
                          setWarehouseFilter(w.id);
                          setTab('levels');
                        }}
                        className="text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100"
                      >
                        View Stock Levels
                      </button>
                      {canAdjust && warehouses.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            openMovementModal(activeProducts[0], 'warehouse_transfer', w.id)
                          }
                          disabled={activeProducts.length === 0}
                          className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50"
                        >
                          <ArrowLeftRight className="w-3 h-3" />
                          Transfer Out
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 5: Movement Ledger */}
      {tab === 'movements' && (
        <div className="ui-card overflow-hidden">
          {filteredMovements.length === 0 ? (
            <EmptyState
              icon={ArrowLeftRight}
              title="No inventory movements match your filters"
              description="Adjust search terms, movement type, warehouse, or date range to inspect immutable ledger records."
            />
          ) : (
            <>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-semibold">
                    <tr>
                      <th className="px-4 py-3">Date & Time</th>
                      <th className="px-4 py-3">Product</th>
                      <th className="px-4 py-3">Movement Type</th>
                      <th className="px-4 py-3">Warehouse</th>
                      <th className="px-4 py-3 text-right">Delta</th>
                      <th className="px-4 py-3 text-right">Balance</th>
                      <th className="px-4 py-3">User</th>
                      <th className="px-4 py-3">Reason / Reference</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {paginatedMovements.map((m) => (
                      <tr
                        key={m.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="px-4 py-3 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                          {formatDate(m.createdAt, settings?.dateFormat, settings?.timezone, true)}
                        </td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => onSelectProduct(m.productId)}
                            className="font-medium text-blue-600 dark:text-blue-400 hover:underline text-left"
                          >
                            {m.productName || m.productId}
                          </button>
                          <div className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                            {m.sku}
                          </div>
                        </td>
                        <td className="px-4 py-3 capitalize font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          <div>{m.movementType.replace(/_/g, ' ')}</div>
                          {pendingEntityIds.has(m.id) && (
                            <div className="normal-case text-[11px] font-medium text-amber-700 dark:text-amber-400">
                              Pending sync
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {warehouseNameMap.get(m.warehouseId) || m.warehouseId}
                          {m.targetWarehouseId && (
                            <span className="text-blue-600 dark:text-blue-400">
                              {' '}
                              → {warehouseNameMap.get(m.targetWarehouseId) || m.targetWarehouseId}
                            </span>
                          )}
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-mono font-semibold tabular-nums ${
                            m.quantityDelta > 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : m.quantityDelta < 0
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                          {m.balanceAfter}
                        </td>
                        <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                          {m.actorName || m.actorUid}
                        </td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-400">
                          <div>{m.reason || '—'}</div>
                          {m.referenceNumber && (
                            <div className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                              Ref: {m.referenceNumber}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                {paginatedMovements.map((m) => (
                  <div key={m.id} className="p-4 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectProduct(m.productId)}
                        className="font-medium text-xs text-blue-600 dark:text-blue-400 text-left"
                      >
                        {m.productName || m.productId}
                      </button>
                      <span
                        className={`font-mono text-xs font-semibold tabular-nums ${
                          m.quantityDelta > 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : m.quantityDelta < 0
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta} (Bal {m.balanceAfter})
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 capitalize">
                      {m.movementType.replace(/_/g, ' ')} · {warehouseNameMap.get(m.warehouseId) || m.warehouseId}
                      {m.targetWarehouseId
                        ? ` → ${warehouseNameMap.get(m.targetWarehouseId) || m.targetWarehouseId}`
                        : ''}
                      {pendingEntityIds.has(m.id) && (
                        <span className="normal-case font-medium text-amber-700 dark:text-amber-400">
                          {' '}· Pending sync
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-400 dark:text-slate-500 font-mono tabular-nums">
                      <span>{formatDate(m.createdAt, settings?.dateFormat, settings?.timezone, true)}</span>
                      <span>{m.actorName || m.actorUid}</span>
                    </div>
                  </div>
                ))}
              </div>

              <PaginationBar
                page={page}
                totalPages={movementsTotalPages}
                totalItems={filteredMovements.length}
                pageSize={PAGE_SIZE}
                onPageChange={setPage}
                itemLabel="movements"
              />
            </>
          )}
        </div>
      )}

      {/* Atomic Stock Movement & Warehouse Transfer Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Record Inventory Movement"
        subtitle="Executed inside an atomic Firestore transaction to keep warehouse balances and ledger history synchronized."
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleRecordMovement} className="space-y-4">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Spare Part *
              </label>
              <button
                type="button"
                onClick={() => setMovementScannerOpen(true)}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                <ScanBarcode className="w-3.5 h-3.5" />
                Scan Barcode
              </button>
            </div>
            <select
              required
              value={productId}
              onChange={(e) => setProductId(e.target.value)}
              className="ui-select w-full"
            >
              {activeProducts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.sku}) — Total: {p.stockQty}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Movement Type *
              </label>
              <select
                value={movementType}
                onChange={(e) => setMovementType(e.target.value as MovementType)}
                className="ui-select w-full"
              >
                <option value="stock_increase">Stock Increase Adjustment (+)</option>
                <option value="stock_decrease">Stock Decrease Adjustment (-)</option>
                <option value="opening_balance">Opening Balance (+)</option>
                <option value="supplier_return">Supplier Return (-)</option>
                <option value="warehouse_transfer">Warehouse Transfer</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Quantity *
              </label>
              <input
                type="number"
                min="1"
                step="1"
                required
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="ui-input font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {movementType === 'warehouse_transfer' ? 'Source Warehouse *' : 'Warehouse *'}
              </label>
              <select
                required
                value={warehouseId}
                onChange={(e) => setWarehouseId(e.target.value)}
                className="ui-select w-full"
              >
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.code})
                  </option>
                ))}
              </select>
              {selectedMovementProduct && warehouseId && (
                <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-1">
                  Current in warehouse: {getProductWhQty(selectedMovementProduct, warehouseId)}
                </div>
              )}
            </div>
            {movementType === 'warehouse_transfer' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Destination Warehouse *
                </label>
                <select
                  required
                  value={targetWarehouseId}
                  onChange={(e) => setTargetWarehouseId(e.target.value)}
                  className="ui-select w-full"
                >
                  <option value="">Select destination...</option>
                  {warehouses
                    .filter((w) => w.id !== warehouseId)
                    .map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({w.code})
                      </option>
                    ))}
                </select>
                {selectedMovementProduct && targetWarehouseId && (
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-1">
                    Current in destination:{' '}
                    {getProductWhQty(selectedMovementProduct, targetWarehouseId)}
                  </div>
                )}
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Reason / Audit Notes *
            </label>
            <textarea
              rows={2}
              required
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Physical count reconciliation, damaged seal removal, branch transfer..."
              className="ui-input h-auto py-2"
            />
          </div>

          {formError && (
            <div className="p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-md">
              {formError}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="ui-btn-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="ui-btn-primary"
            >
              {saving ? 'Recording...' : 'Commit Stock Movement'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Physical Stock Count Modal */}
      <Modal
        open={countModalOpen}
        onClose={() => setCountModalOpen(false)}
        title={
          editingCount
            ? `${editingCount.status === 'completed' ? 'Stock Count Sheet' : 'Resume Stock Count'} — ${editingCount.referenceNumber}`
            : 'New Physical Stock Count'
        }
        subtitle="Count shelf quantities by warehouse, scan barcodes to tally fast, and reconcile variances atomically."
        maxWidthClass="max-w-4xl"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Warehouse *
              </label>
              <select
                disabled={Boolean(editingCount)}
                value={countWarehouseId}
                onChange={(e) => setCountWarehouseId(e.target.value)}
                className="ui-select w-full"
              >
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.code})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Session Notes
              </label>
              <input
                type="text"
                disabled={isCompletedView}
                value={countNotes}
                onChange={(e) => setCountNotes(e.target.value)}
                placeholder="e.g. Monthly cycle count — Brake & Filter aisle"
                className="ui-input"
              />
            </div>
          </div>

          {!isCompletedView && (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-md p-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => loadPresetCountItems('all')}
                  className="ui-btn-secondary h-8 text-xs"
                >
                  Load All Active (≤100)
                </button>
                <button
                  type="button"
                  onClick={() => loadPresetCountItems('low_stock')}
                  className="ui-btn-secondary h-8 text-xs"
                >
                  Load Low Stock
                </button>
                <button
                  type="button"
                  onClick={() => setCountScannerOpen(true)}
                  className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 rounded-md hover:bg-blue-100 dark:hover:bg-blue-900/50"
                >
                  <ScanBarcode className="w-3.5 h-3.5" />
                  Scan-to-Count
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <select
                  value={addCountProductId}
                  onChange={(e) => setAddCountProductId(e.target.value)}
                  className="ui-select-sm max-w-[220px]"
                >
                  {activeProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.sku})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    const p = activeProducts.find((it) => it.id === addCountProductId);
                    if (p) addProductToCount(p, false);
                  }}
                  className="ui-btn-primary h-8 text-xs"
                >
                  Add Part
                </button>
              </div>
            </div>
          )}

          <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden max-h-80 overflow-y-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-semibold sticky top-0">
                <tr>
                  <th className="px-3 py-2.5">Spare Part</th>
                  <th className="px-3 py-2.5 text-right">System Qty</th>
                  <th className="px-3 py-2.5 text-right">Counted Qty</th>
                  <th className="px-3 py-2.5 text-right">Variance</th>
                  <th className="px-3 py-2.5">Item Note</th>
                  {!isCompletedView && <th className="px-3 py-2.5 w-8"></th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {countLines.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                      No parts added to count sheet. Load parts or scan a barcode above.
                    </td>
                  </tr>
                ) : (
                  countLines.map((line, idx) => {
                    const prod = products.find((p) => p.id === line.productId);
                    const storedItem = editingCount?.items.find(
                      (it) => it.productId === line.productId,
                    );
                    const sysQty = isCompletedView
                      ? Number(storedItem?.systemQty ?? 0)
                      : prod
                        ? getProductWhQty(prod, countWarehouseId)
                        : 0;
                    const cntQty = Math.max(0, Number(line.countedQty) || 0);
                    const variance = isCompletedView
                      ? Number(storedItem?.variance ?? cntQty - sysQty)
                      : cntQty - sysQty;
                    return (
                      <tr key={line.productId}>
                        <td className="px-3 py-2">
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            {line.productName}
                          </div>
                          <div className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                            {line.sku}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                          {sysQty}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <input
                            type="number"
                            min="0"
                            step="1"
                            disabled={isCompletedView}
                            value={line.countedQty}
                            onChange={(e) =>
                              setCountLines((prev) =>
                                prev.map((it, i) =>
                                  i === idx ? { ...it, countedQty: e.target.value } : it,
                                ),
                              )
                            }
                            className="ui-input-sm w-20 font-mono text-right inline-block"
                          />
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-mono font-semibold tabular-nums ${
                            variance > 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : variance < 0
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {variance > 0 ? `+${variance}` : variance}
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="text"
                            disabled={isCompletedView}
                            value={line.notes}
                            onChange={(e) =>
                              setCountLines((prev) =>
                                prev.map((it, i) =>
                                  i === idx ? { ...it, notes: e.target.value } : it,
                                ),
                              )
                            }
                            placeholder="Optional note..."
                            className="ui-input-sm"
                          />
                        </td>
                        {!isCompletedView && (
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              onClick={() =>
                                setCountLines((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                              aria-label="Remove item from count"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {countError && (
            <div className="p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-md">
              {countError}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setCountModalOpen(false)}
              className="ui-btn-secondary"
            >
              Close
            </button>
            {!isCompletedView && (
              <>
                <button
                  type="button"
                  disabled={countSaving || countLines.length === 0}
                  onClick={() => void handleSaveCount(false)}
                  className="ui-btn-secondary"
                >
                  Save Draft
                </button>
                <button
                  type="button"
                  disabled={countSaving || countLines.length === 0}
                  onClick={() => setConfirmReconcileOpen(true)}
                  className="ui-btn-primary"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {countSaving ? 'Reconciling...' : 'Complete & Reconcile Stock'}
                </button>
              </>
            )}
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmReconcileOpen}
        onClose={() => setConfirmReconcileOpen(false)}
        onConfirm={() => handleSaveCount(true)}
        loading={countSaving}
        variant="warning"
        title="Reconcile Physical Stock Count"
        description={`Finalize this count sheet across ${countLines.length} spare part(s) in ${
          warehouseNameMap.get(countWarehouseId) || 'the selected warehouse'
        }?`}
        detailNote="Any variances between system quantity and counted quantity will immediately post permanent inventory adjustment movements."
        confirmLabel="Reconcile Stock"
      />

      {/* Warehouse Create / Edit Modal */}
      <Modal
        open={whModalOpen}
        onClose={() => setWhModalOpen(false)}
        title={editingWh ? `Edit Warehouse — ${editingWh.name}` : 'Add Warehouse / Branch'}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSaveWarehouse} className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Warehouse Name *
              </label>
              <input
                type="text"
                required
                value={whName}
                onChange={(e) => setWhName(e.target.value)}
                placeholder="e.g. Arusha Branch Depot"
                className="ui-input"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Code *
              </label>
              <input
                type="text"
                required
                maxLength={20}
                value={whCode}
                onChange={(e) => setWhCode(e.target.value.toUpperCase())}
                placeholder="ARU"
                className="ui-input font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Address
            </label>
            <input
              type="text"
              value={whAddr}
              onChange={(e) => setWhAddr(e.target.value)}
              className="ui-input"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Description
            </label>
            <input
              type="text"
              value={whDesc}
              onChange={(e) => setWhDesc(e.target.value)}
              className="ui-input"
            />
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={whActive}
              onChange={(e) => setWhActive(e.target.checked)}
            />
            Warehouse is active for receiving and transfers
          </label>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setWhModalOpen(false)}
              className="ui-btn-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={whSaving}
              className="ui-btn-primary"
            >
              {whSaving ? 'Saving...' : editingWh ? 'Update Warehouse' : 'Create Warehouse'}
            </button>
          </div>
        </form>
      </Modal>

      <BarcodeScannerModal
        open={movementScannerOpen}
        onClose={() => setMovementScannerOpen(false)}
        onCodeDetected={handleMovementBarcodeMatch}
      />

      <BarcodeScannerModal
        open={countScannerOpen}
        onClose={() => setCountScannerOpen(false)}
        onCodeDetected={handleCountBarcodeScan}
      />
    </div>
  );
}
