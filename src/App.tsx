import React, { useCallback, useEffect, useRef, useState } from 'react';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { ArrowLeft, Loader2, LogOut, ShieldAlert } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { OfflineSyncProvider } from './context/OfflineSyncContext';
import { ThemeProvider } from './context/ThemeContext';
import { db, handleFirestoreError, isOfflineLikeError, OperationType } from './lib/firebase';
import { toDate } from './lib/formatters';
import {
  listSyncQueue,
  loadAllSnapshotsForOrg,
  saveSnapshotCollection,
  subscribeSyncQueueChanged,
  type SyncCollectionName,
  type SyncQueueItem,
} from './lib/offlineDb';
import { subscribeLocalSnapshotsUpdated } from './lib/offlineOperations';
import { useAppRoute } from './lib/router';
import type {
  AdminNavModuleId,
  AuditLog,
  Category,
  Customer,
  CustomerPayment,
  InventoryMovement,
  Invoice,
  NavModuleId,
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
} from './types/mentory';
import { AdminLayout } from './components/admin/AdminLayout';
import { AppShell } from './components/layout/AppShell';
import type { ReportSectionTab } from './components/reports/ReportsAnalyticsView';
import {
  BarcodeLabelSheetModal,
  type LabelBatchItem,
} from './components/ui/BarcodeLabelSheetModal';
import { BarcodeScannerModal } from './components/ui/BarcodeScannerModal';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { ToastProvider, useToast } from './components/ui/Toast';
import { AuthGatePage } from './pages/AuthGatePage';
import { CategoriesPage } from './pages/CategoriesPage';
import { CustomersPage } from './pages/CustomersPage';
import { DashboardPage } from './pages/DashboardPage';
import { InventoryPage } from './pages/InventoryPage';
import { ModuleWorkspacePage } from './pages/ModuleWorkspacePage';
import { ProductsPage } from './pages/ProductsPage';
import { ProfilePage } from './pages/ProfilePage';
import { PurchasesPage, type ReorderDraftRequest } from './pages/PurchasesPage';
import { SalesPage, type SalesDraftRequest } from './pages/SalesPage';
import { SettingsPage } from './pages/SettingsPage';
import { SuppliersPage } from './pages/SuppliersPage';
import { AdminAuditLogsPage } from './pages/admin/AdminAuditLogsPage';
import { AdminMonitoringPages } from './pages/admin/AdminMonitoringPages';
import { AdminOrganizationsPage } from './pages/admin/AdminOrganizationsPage';
import { AdminOverviewPage } from './pages/admin/AdminOverviewPage';
import { AdminSettingsPage } from './pages/admin/AdminSettingsPage';
import { LocalBackupRecoveryView } from './components/backup/LocalBackupRecoveryView';
import { AdminUserDetailView } from './pages/admin/AdminUserDetailView';
import { AdminUsersPage } from './pages/admin/AdminUsersPage';

function sortNewestFirst<T extends { createdAt?: unknown; updatedAt?: unknown }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const aMs = toDate(a.updatedAt || a.createdAt)?.getTime() || 0;
    const bMs = toDate(b.updatedAt || b.createdAt)?.getTime() || 0;
    return bMs - aMs;
  });
}

function getProtectedCollectionsForSyncItem(item: SyncQueueItem): SyncCollectionName[] {
  const cols = new Set<SyncCollectionName>();
  for (const ref of item.entityRefs || []) {
    if (ref.collection !== 'organizations' && ref.collection !== 'users') {
      cols.add(ref.collection);
    }
  }
  switch (item.operationType) {
    case 'CREATE_PRODUCT':
      cols.add('products');
      cols.add('inventoryMovements');
      cols.add('categories');
      cols.add('auditLogs');
      break;
    case 'UPDATE_PRODUCT':
      cols.add('products');
      cols.add('auditLogs');
      break;
    case 'RECORD_MOVEMENT':
      cols.add('products');
      cols.add('inventoryMovements');
      cols.add('auditLogs');
      break;
    case 'SAVE_STOCK_COUNT_DRAFT':
      cols.add('stockCounts');
      break;
    case 'COMPLETE_STOCK_COUNT':
      cols.add('stockCounts');
      cols.add('products');
      cols.add('inventoryMovements');
      cols.add('auditLogs');
      break;
    case 'CREATE_QUOTATION':
    case 'UPDATE_QUOTATION':
    case 'UPDATE_QUOTATION_STATUS':
      cols.add('quotations');
      break;
    case 'CREATE_SALES_ORDER':
      cols.add('salesOrders');
      cols.add('quotations');
      break;
    case 'UPDATE_SALES_ORDER':
    case 'UPDATE_SALES_ORDER_STATUS':
      cols.add('salesOrders');
      break;
    case 'CREATE_INVOICE':
      cols.add('invoices');
      cols.add('customerPayments');
      cols.add('products');
      cols.add('inventoryMovements');
      cols.add('customers');
      cols.add('salesOrders');
      cols.add('quotations');
      cols.add('auditLogs');
      break;
    case 'RECORD_CUSTOMER_PAYMENT':
      cols.add('customerPayments');
      cols.add('invoices');
      cols.add('customers');
      break;
    case 'PROCESS_SALES_RETURN':
      cols.add('salesReturns');
      cols.add('invoices');
      cols.add('products');
      cols.add('inventoryMovements');
      cols.add('customers');
      break;
    case 'CREATE_CUSTOMER':
    case 'UPDATE_CUSTOMER':
      cols.add('customers');
      break;
    case 'CREATE_CATEGORY':
    case 'UPDATE_CATEGORY':
      cols.add('categories');
      break;
    case 'CREATE_SUPPLIER':
    case 'UPDATE_SUPPLIER':
      cols.add('suppliers');
      break;
    case 'LINK_SUPPLIER_PRODUCT':
      cols.add('supplierProducts');
      cols.add('products');
      break;
    case 'UNLINK_SUPPLIER_PRODUCT':
      cols.add('supplierProducts');
      break;
    case 'CREATE_PURCHASE_ORDER':
    case 'UPDATE_PURCHASE_ORDER':
    case 'UPDATE_PURCHASE_ORDER_STATUS':
      cols.add('purchaseOrders');
      break;
    case 'RECEIVE_PURCHASE_ORDER':
      cols.add('purchaseReceipts');
      cols.add('purchaseOrders');
      cols.add('products');
      cols.add('inventoryMovements');
      cols.add('supplierBills');
      cols.add('suppliers');
      break;
    case 'CREATE_SUPPLIER_BILL':
      cols.add('supplierBills');
      cols.add('suppliers');
      break;
    case 'RECORD_SUPPLIER_PAYMENT':
      cols.add('supplierPayments');
      cols.add('supplierBills');
      cols.add('suppliers');
      break;
    case 'UPLOAD_MEDIA':
    case 'RESTORE_MEDIA':
    case 'DELETE_MEDIA':
      if (item.payload?.entityType === 'products') cols.add('products');
      if (item.payload?.entityType === 'categories') cols.add('categories');
      if (item.payload?.entityType === 'suppliers') cols.add('suppliers');
      break;
    case 'RESTORE_RECORD':
      if (typeof item.payload?.collectionName === 'string') {
        cols.add(item.payload.collectionName as SyncCollectionName);
      }
      break;
    default:
      break;
  }
  return Array.from(cols);
}

function AdminControlCenter({
  section,
  userUid,
}: {
  section: AdminNavModuleId;
  userUid?: string;
}) {
  const { navigate } = useAppRoute();
  const [quickSearch, setQuickSearch] = useState('');

  return (
    <AdminLayout
      activeSection={section}
      breadcrumbExtra={userUid ? `User ${userUid.slice(0, 10)}...` : undefined}
      onQuickSearch={(q) => {
        setQuickSearch(q);
        navigate('/admin/users');
      }}
    >
      {section === 'overview' && <AdminOverviewPage />}
      {section === 'users' &&
        (userUid ? <AdminUserDetailView uid={userUid} /> : <AdminUsersPage initialSearch={quickSearch} />)}
      {section === 'organizations' && <AdminOrganizationsPage />}
      {(section === 'products' ||
        section === 'inventory' ||
        section === 'purchases' ||
        section === 'sales' ||
        section === 'reports') && <AdminMonitoringPages section={section} />}
      {section === 'audit-logs' && <AdminAuditLogsPage />}
      {section === 'backup' && <LocalBackupRecoveryView />}
      {section === 'settings' && <AdminSettingsPage />}
    </AdminLayout>
  );
}

function MentoryWorkspace() {
  const { authReady, firebaseUser, userProfile, organization, settings, can } = useAuth();
  const { notify } = useToast();

  const [activeModule, setActiveModule] = useState<NavModuleId>('dashboard');
  const [reportInitialTab, setReportInitialTab] = useState<ReportSectionTab | undefined>(undefined);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [categoryFilterForProducts, setCategoryFilterForProducts] = useState('');

  // Quick-action & cross-module triggers
  const [createProductTrigger, setCreateProductTrigger] = useState(0);
  const [createCategoryTrigger, setCreateCategoryTrigger] = useState(0);
  const [createSupplierTrigger, setCreateSupplierTrigger] = useState(0);
  const [adjustStockTrigger, setAdjustStockTrigger] = useState(0);
  const [preselectedAdjustProduct, setPreselectedAdjustProduct] = useState<Product | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);

  // Batch Barcode Label Printing Modal
  const [labelSheetOpen, setLabelSheetOpen] = useState(false);
  const [labelSheetInitialItems, setLabelSheetInitialItems] = useState<LabelBatchItem[] | undefined>(
    undefined,
  );

  // Cross-module draft handoffs
  const [reorderRequest, setReorderRequest] = useState<ReorderDraftRequest | null>(null);
  const [salesDraftRequest, setSalesDraftRequest] = useState<SalesDraftRequest | null>(null);

  // Live Firestore collections
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supplierProducts, setSupplierProducts] = useState<SupplierProduct[]>([]);
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [stockCounts, setStockCounts] = useState<StockCount[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [purchaseReceipts, setPurchaseReceipts] = useState<PurchaseReceipt[]>([]);
  const [supplierBills, setSupplierBills] = useState<SupplierBill[]>([]);
  const [supplierPayments, setSupplierPayments] = useState<SupplierPayment[]>([]);
  const [quotations, setQuotations] = useState<Quotation[]>([]);
  const [salesOrders, setSalesOrders] = useState<SalesOrder[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [customerPayments, setCustomerPayments] = useState<CustomerPayment[]>([]);
  const [salesReturns, setSalesReturns] = useState<SalesReturn[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);

  const orgId = userProfile?.organizationId || '';
  const hasValidOrg = Boolean(
    orgId &&
      orgId !== 'unassigned' &&
      userProfile?.role !== 'user' &&
      organization &&
      organization.status !== 'suspended',
  );
  const isActiveUser = Boolean(
    firebaseUser?.emailVerified && userProfile?.status === 'active' && hasValidOrg,
  );
  const canReadSales = can('manage_sales') || can('manage_customers') || can('view_financial_reports');
  const canReadPurchases = can('manage_purchases') || can('view_financial_reports');
  const canAdjustStock = can('adjust_stock');
  const canReadBills = can('view_financial_reports');
  const canReadAuditLogs = can('view_audit_logs');

  const canAccessModule = React.useCallback(
    (module: NavModuleId): boolean => {
      if (!isActiveUser) return false;
      if (module === 'purchases' || module === 'suppliers') {
        return can('manage_purchases') || can('manage_suppliers') || can('view_financial_reports');
      }
      if (module === 'sales' || module === 'customers') {
        return can('manage_sales') || can('manage_customers') || can('view_financial_reports');
      }
      if (module === 'inventory') {
        return can('adjust_stock') || can('manage_products') || can('manage_purchases');
      }
      return true;
    },
    [isActiveUser, can],
  );

  useEffect(() => {
    if (isActiveUser && !canAccessModule(activeModule)) {
      setActiveModule('dashboard');
    }
  }, [isActiveUser, activeModule, canAccessModule]);

  const pendingCollectionsRef = useRef<Set<SyncCollectionName>>(new Set());
  const deferredSnapshotsRef = useRef<
    Partial<
      Record<
        SyncCollectionName,
        { raw: unknown[]; apply: () => void }
      >
    >
  >({});

  const applySnapshotsMap = useCallback(
    (
      snaps: Partial<Record<SyncCollectionName, unknown[]>>,
      onlyCollections?: SyncCollectionName[],
    ) => {
      const shouldApply = (name: SyncCollectionName) =>
        (!onlyCollections || onlyCollections.includes(name)) && snaps[name] !== undefined;

      if (shouldApply('categories')) setCategories((snaps.categories as Category[]) || []);
      if (shouldApply('products')) setProducts((snaps.products as Product[]) || []);
      if (shouldApply('suppliers')) setSuppliers((snaps.suppliers as Supplier[]) || []);
      if (shouldApply('supplierProducts'))
        setSupplierProducts((snaps.supplierProducts as SupplierProduct[]) || []);
      if (shouldApply('inventoryMovements'))
        setMovements(sortNewestFirst((snaps.inventoryMovements as InventoryMovement[]) || []));
      if (shouldApply('stockCounts'))
        setStockCounts(sortNewestFirst((snaps.stockCounts as StockCount[]) || []));
      if (shouldApply('customers')) setCustomers((snaps.customers as Customer[]) || []);
      if (shouldApply('quotations'))
        setQuotations(sortNewestFirst((snaps.quotations as Quotation[]) || []));
      if (shouldApply('salesOrders'))
        setSalesOrders(sortNewestFirst((snaps.salesOrders as SalesOrder[]) || []));
      if (shouldApply('invoices'))
        setInvoices(sortNewestFirst((snaps.invoices as Invoice[]) || []));
      if (shouldApply('customerPayments'))
        setCustomerPayments(sortNewestFirst((snaps.customerPayments as CustomerPayment[]) || []));
      if (shouldApply('salesReturns'))
        setSalesReturns(sortNewestFirst((snaps.salesReturns as SalesReturn[]) || []));
      if (shouldApply('purchaseOrders'))
        setPurchaseOrders(sortNewestFirst((snaps.purchaseOrders as PurchaseOrder[]) || []));
      if (shouldApply('purchaseReceipts'))
        setPurchaseReceipts(sortNewestFirst((snaps.purchaseReceipts as PurchaseReceipt[]) || []));
      if (shouldApply('supplierBills'))
        setSupplierBills(sortNewestFirst((snaps.supplierBills as SupplierBill[]) || []));
      if (shouldApply('supplierPayments'))
        setSupplierPayments(sortNewestFirst((snaps.supplierPayments as SupplierPayment[]) || []));
      if (shouldApply('auditLogs'))
        setAuditLogs(sortNewestFirst((snaps.auditLogs as AuditLog[]) || []));
    },
    [],
  );

  // Hydrate immediately from IndexedDB snapshots and listen for local offline mutations + sync queue changes
  useEffect(() => {
    if (!authReady || !firebaseUser || !hasValidOrg || !isActiveUser || !orgId) return;
    let cancelled = false;

    const refreshProtectedCollections = async () => {
      const items = await listSyncQueue(orgId);
      const nextSet = new Set<SyncCollectionName>();
      for (const item of items) {
        for (const col of getProtectedCollectionsForSyncItem(item)) {
          nextSet.add(col);
        }
      }
      if (!cancelled) {
        pendingCollectionsRef.current = nextSet;
        // Flush any server snapshots that arrived while a collection had pending queued changes
        const deferredEntries = Object.entries(deferredSnapshotsRef.current) as Array<
          [SyncCollectionName, { raw: unknown[]; apply: () => void } | undefined]
        >;
        for (const [col, entry] of deferredEntries) {
          if (entry && !nextSet.has(col)) {
            delete deferredSnapshotsRef.current[col];
            entry.apply();
            void saveSnapshotCollection(orgId, col, entry.raw);
          }
        }
      }
    };

    void refreshProtectedCollections();
    void loadAllSnapshotsForOrg(orgId).then((snaps) => {
      if (!cancelled) {
        applySnapshotsMap(snaps);
      }
    });

    const unsubLocal = subscribeLocalSnapshotsUpdated((targetOrgId, collections) => {
      if (targetOrgId !== orgId || cancelled) return;
      void refreshProtectedCollections().then(() =>
        loadAllSnapshotsForOrg(orgId).then((snaps) => {
          if (!cancelled) applySnapshotsMap(snaps, collections);
        }),
      );
    });

    const unsubQueue = subscribeSyncQueueChanged(() => {
      void refreshProtectedCollections();
    });

    return () => {
      cancelled = true;
      unsubLocal();
      unsubQueue();
    };
  }, [authReady, firebaseUser, orgId, hasValidOrg, isActiveUser, applySnapshotsMap]);

  useEffect(() => {
    if (!authReady || !firebaseUser || !hasValidOrg || !isActiveUser) return;

    const unsubs: Array<() => void> = [];

    const bindCollection = <T,>(
      collectionName: SyncCollectionName,
      qRef: ReturnType<typeof query>,
      setter: (rows: T[]) => void,
      sortRows?: (rows: T[]) => T[],
    ) => {
      unsubs.push(
        onSnapshot(
          qRef,
          (snap) => {
            const raw = snap.docs.map((d) => d.data() as T);
            const next = sortRows ? sortRows(raw) : raw;
            if (pendingCollectionsRef.current.has(collectionName)) {
              if (!snap.metadata.fromCache) {
                deferredSnapshotsRef.current[collectionName] = {
                  raw,
                  apply: () => setter(next),
                };
              }
              return;
            }
            delete deferredSnapshotsRef.current[collectionName];
            setter(next);
            if (!snap.metadata.fromCache || typeof navigator === 'undefined' || navigator.onLine) {
              void saveSnapshotCollection(orgId, collectionName, raw);
            }
          },
          (err) => {
            if (!isOfflineLikeError(err)) {
              handleFirestoreError(err, OperationType.LIST, collectionName);
            }
          },
        ),
      );
    };

    bindCollection<Category>(
      'categories',
      query(collection(db, 'categories'), where('organizationId', '==', orgId), limit(100)),
      setCategories,
    );
    bindCollection<Product>(
      'products',
      query(collection(db, 'products'), where('organizationId', '==', orgId), limit(500)),
      setProducts,
    );
    bindCollection<Supplier>(
      'suppliers',
      query(collection(db, 'suppliers'), where('organizationId', '==', orgId), limit(200)),
      setSuppliers,
    );
    bindCollection<SupplierProduct>(
      'supplierProducts',
      query(collection(db, 'supplierProducts'), where('organizationId', '==', orgId), limit(500)),
      setSupplierProducts,
    );
    bindCollection<InventoryMovement>(
      'inventoryMovements',
      query(collection(db, 'inventoryMovements'), where('organizationId', '==', orgId), limit(300)),
      setMovements,
      sortNewestFirst,
    );

    if (canAdjustStock) {
      bindCollection<StockCount>(
        'stockCounts',
        query(collection(db, 'stockCounts'), where('organizationId', '==', orgId), limit(100)),
        setStockCounts,
        sortNewestFirst,
      );
    }

    if (canReadSales) {
      bindCollection<Customer>(
        'customers',
        query(collection(db, 'customers'), where('organizationId', '==', orgId), limit(300)),
        setCustomers,
      );
      bindCollection<Quotation>(
        'quotations',
        query(collection(db, 'quotations'), where('organizationId', '==', orgId), limit(300)),
        setQuotations,
        sortNewestFirst,
      );
      bindCollection<SalesOrder>(
        'salesOrders',
        query(collection(db, 'salesOrders'), where('organizationId', '==', orgId), limit(300)),
        setSalesOrders,
        sortNewestFirst,
      );
      bindCollection<Invoice>(
        'invoices',
        query(collection(db, 'invoices'), where('organizationId', '==', orgId), limit(300)),
        setInvoices,
        sortNewestFirst,
      );
      bindCollection<CustomerPayment>(
        'customerPayments',
        query(collection(db, 'customerPayments'), where('organizationId', '==', orgId), limit(300)),
        setCustomerPayments,
        sortNewestFirst,
      );
      bindCollection<SalesReturn>(
        'salesReturns',
        query(collection(db, 'salesReturns'), where('organizationId', '==', orgId), limit(300)),
        setSalesReturns,
        sortNewestFirst,
      );
    }

    if (canReadPurchases) {
      bindCollection<PurchaseOrder>(
        'purchaseOrders',
        query(collection(db, 'purchaseOrders'), where('organizationId', '==', orgId), limit(300)),
        setPurchaseOrders,
        sortNewestFirst,
      );
      bindCollection<PurchaseReceipt>(
        'purchaseReceipts',
        query(collection(db, 'purchaseReceipts'), where('organizationId', '==', orgId), limit(300)),
        setPurchaseReceipts,
        sortNewestFirst,
      );
    }

    if (canReadBills) {
      bindCollection<SupplierBill>(
        'supplierBills',
        query(collection(db, 'supplierBills'), where('organizationId', '==', orgId), limit(300)),
        setSupplierBills,
        sortNewestFirst,
      );
      bindCollection<SupplierPayment>(
        'supplierPayments',
        query(collection(db, 'supplierPayments'), where('organizationId', '==', orgId), limit(300)),
        setSupplierPayments,
        sortNewestFirst,
      );
    }

    if (canReadAuditLogs) {
      bindCollection<AuditLog>(
        'auditLogs',
        query(collection(db, 'auditLogs'), where('organizationId', '==', orgId), limit(300)),
        setAuditLogs,
        sortNewestFirst,
      );
    }

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [
    authReady,
    firebaseUser,
    orgId,
    hasValidOrg,
    isActiveUser,
    canReadSales,
    canReadPurchases,
    canAdjustStock,
    canReadBills,
    canReadAuditLogs,
  ]);

  const handleNavigate = (module: NavModuleId) => {
    if (!canAccessModule(module)) {
      notify('You do not have permission to access that module.', 'error');
      return;
    }
    if (module !== 'reports') {
      setReportInitialTab(undefined);
    }
    setActiveModule(module);
    if (module !== 'products') {
      setSelectedProductId(null);
    }
  };

  const handleOpenProduct = (productId: string) => {
    setSelectedProductId(productId);
    setActiveModule('products');
  };

  const handleOpenLabelSheet = (items?: LabelBatchItem[]) => {
    setLabelSheetInitialItems(items && items.length > 0 ? items : undefined);
    setLabelSheetOpen(true);
  };

  const handleCreateReorderPo = (
    supplierId: string | undefined,
    items: Array<{ productId: string; quantity: number }>,
  ) => {
    if (!canAccessModule('purchases')) return;
    setReorderRequest({
      supplierId,
      items,
      nonce: Date.now(),
    });
    setActiveModule('purchases');
  };

  const handleStartSaleForCustomer = (mode: 'quotation' | 'invoice', customer: Customer) => {
    if (!canAccessModule('sales')) return;
    setSalesDraftRequest({
      mode,
      customer,
      nonce: Date.now(),
    });
    setActiveModule('sales');
  };

  const handleQuickAction = (
    action:
      | 'new_product'
      | 'new_category'
      | 'new_supplier'
      | 'stock_adjustment'
      | 'new_invoice'
      | 'scan_barcode',
  ) => {
    if (action === 'new_product' && can('manage_products')) {
      setSelectedProductId(null);
      setActiveModule('products');
      setCreateProductTrigger((n) => n + 1);
    } else if (action === 'new_category' && can('manage_categories')) {
      setActiveModule('categories');
      setCreateCategoryTrigger((n) => n + 1);
    } else if (action === 'new_supplier' && can('manage_suppliers')) {
      setActiveModule('suppliers');
      setCreateSupplierTrigger((n) => n + 1);
    } else if (action === 'stock_adjustment' && can('adjust_stock')) {
      setActiveModule('inventory');
      setAdjustStockTrigger((n) => n + 1);
    } else if (action === 'new_invoice' && can('manage_sales')) {
      setSalesDraftRequest({ mode: 'invoice', nonce: Date.now() });
      setActiveModule('sales');
    } else if (action === 'scan_barcode') {
      setScannerOpen(true);
    }
  };

  const handleBarcodeDetected = (code: string) => {
    const clean = code.trim().toLowerCase();
    const match = products.find(
      (p) =>
        (p.barcode && p.barcode.toLowerCase() === clean) ||
        p.sku.toLowerCase() === clean ||
        p.productCode.toLowerCase() === clean ||
        (p.mpn && p.mpn.toLowerCase() === clean),
    );
    if (match) {
      handleOpenProduct(match.id);
      notify(`Matched spare part: ${match.name} (${match.sku})`, 'success');
    } else {
      notify(`No spare part found with code "${code}".`, 'info');
    }
  };

  return (
    <AppShell
      activeModule={activeModule}
      onNavigate={handleNavigate}
      products={products}
      categories={categories}
      suppliers={suppliers}
      invoices={invoices}
      supplierBills={supplierBills}
      onSelectProduct={handleOpenProduct}
      onQuickAction={handleQuickAction}
    >
      {activeModule === 'dashboard' && (
        <DashboardPage
          products={products}
          categories={categories}
          suppliers={suppliers}
          customers={customers}
          purchaseOrders={purchaseOrders}
          supplierBills={supplierBills}
          invoices={invoices}
          movements={movements}
          onNavigate={handleNavigate}
          onSelectProduct={handleOpenProduct}
        />
      )}

      {activeModule === 'products' && (
        <ProductsPage
          products={products}
          categories={categories}
          suppliers={suppliers}
          supplierProducts={supplierProducts}
          movements={movements}
          purchaseOrders={purchaseOrders}
          invoices={invoices}
          selectedProductId={selectedProductId}
          onSelectProduct={setSelectedProductId}
          initialCategoryFilter={categoryFilterForProducts}
          externalCreateTrigger={createProductTrigger}
          onOpenScanner={() => setScannerOpen(true)}
          onOpenStockAdjustment={(product) => {
            setPreselectedAdjustProduct(product);
            setActiveModule('inventory');
          }}
          onOpenLabelSheet={handleOpenLabelSheet}
        />
      )}

      {activeModule === 'categories' && (
        <CategoriesPage
          categories={categories}
          products={products}
          externalCreateTrigger={createCategoryTrigger}
          onFilterProductsByCategory={(catId) => {
            setCategoryFilterForProducts(catId);
            setSelectedProductId(null);
            setActiveModule('products');
          }}
        />
      )}

      {activeModule === 'inventory' && canAccessModule('inventory') && (
        <InventoryPage
          products={products}
          categories={categories}
          suppliers={suppliers}
          movements={movements}
          stockCounts={stockCounts}
          onSelectProduct={handleOpenProduct}
          onOpenLabelSheet={handleOpenLabelSheet}
          onCreateReorderPo={handleCreateReorderPo}
          preselectedProductForAdjustment={preselectedAdjustProduct}
          onClearPreselected={() => setPreselectedAdjustProduct(null)}
          externalAdjustTrigger={adjustStockTrigger}
        />
      )}

      {activeModule === 'purchases' && canAccessModule('purchases') && (
        <PurchasesPage
          suppliers={suppliers}
          products={products}
          supplierProducts={supplierProducts}
          purchaseOrders={purchaseOrders}
          purchaseReceipts={purchaseReceipts}
          supplierBills={supplierBills}
          supplierPayments={supplierPayments}
          reorderRequest={reorderRequest}
          onClearReorderRequest={() => setReorderRequest(null)}
          onOpenLabelSheet={handleOpenLabelSheet}
          onNavigate={handleNavigate}
        />
      )}

      {activeModule === 'suppliers' && canAccessModule('suppliers') && (
        <SuppliersPage
          suppliers={suppliers}
          products={products}
          supplierProducts={supplierProducts}
          purchaseOrders={purchaseOrders}
          externalCreateTrigger={createSupplierTrigger}
        />
      )}

      {activeModule === 'sales' && canAccessModule('sales') && (
        <SalesPage
          customers={customers}
          products={products}
          quotations={quotations}
          salesOrders={salesOrders}
          invoices={invoices}
          customerPayments={customerPayments}
          salesReturns={salesReturns}
          draftRequest={salesDraftRequest}
          onClearDraftRequest={() => setSalesDraftRequest(null)}
          onNavigate={handleNavigate}
        />
      )}

      {activeModule === 'customers' && canAccessModule('customers') && (
        <CustomersPage
          customers={customers}
          quotations={quotations}
          salesOrders={salesOrders}
          invoices={invoices}
          customerPayments={customerPayments}
          onStartSaleForCustomer={handleStartSaleForCustomer}
        />
      )}

      {(activeModule === 'reports' || activeModule === 'documents') && (
        <ModuleWorkspacePage
          module={activeModule}
          products={products}
          categories={categories}
          suppliers={suppliers}
          customers={customers}
          purchaseOrders={purchaseOrders}
          purchaseReceipts={purchaseReceipts}
          supplierBills={supplierBills}
          supplierPayments={supplierPayments}
          quotations={quotations}
          salesOrders={salesOrders}
          invoices={invoices}
          customerPayments={customerPayments}
          salesReturns={salesReturns}
          movements={movements}
          auditLogs={auditLogs}
          initialReportTab={reportInitialTab}
          onNavigate={handleNavigate}
        />
      )}

      {activeModule === 'settings' && (
        <SettingsPage
          onOpenAuditLogs={() => {
            setReportInitialTab('audit_logs');
            setActiveModule('reports');
          }}
        />
      )}

      <BarcodeScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onCodeDetected={handleBarcodeDetected}
      />

      <BarcodeLabelSheetModal
        open={labelSheetOpen}
        onClose={() => setLabelSheetOpen(false)}
        products={products}
        settings={settings}
        organizationName={organization?.name}
        initialItems={labelSheetInitialItems}
      />
    </AppShell>
  );
}

function MentoryRouter() {
  const {
    authReady,
    firebaseUser,
    userProfile,
    organization,
    platformSettings,
    isPlatformAdmin,
    needsEmailVerification,
    needsOnboarding,
    profileLoading,
    logout,
  } = useAuth();
  const { route, navigate } = useAppRoute();

  // Redirect away from auth routes once signed in & verified
  useEffect(() => {
    if (!authReady || !firebaseUser || profileLoading) return;
    if (
      !needsEmailVerification &&
      (route.kind === 'login' ||
        route.kind === 'signup' ||
        route.kind === 'forgot_password' ||
        route.kind === 'verify_email')
    ) {
      navigate(isPlatformAdmin && needsOnboarding ? '/admin' : '/', true);
    }
  }, [
    authReady,
    firebaseUser,
    profileLoading,
    needsEmailVerification,
    isPlatformAdmin,
    needsOnboarding,
    route.kind,
    navigate,
  ]);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-5 py-3.5 text-sm text-slate-600 dark:text-slate-300 flex items-center gap-2.5">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600 dark:text-blue-400" />
          <span>Initializing MENTORY...</span>
        </div>
      </div>
    );
  }

  // Dedicated auth pages when unauthenticated, awaiting email verification, or loading workspace profile
  if (
    route.kind === 'login' ||
    route.kind === 'signup' ||
    route.kind === 'forgot_password' ||
    route.kind === 'verify_email'
  ) {
    if (!firebaseUser || needsEmailVerification || profileLoading) {
      return <AuthGatePage />;
    }
  }

  // Profile Route (available to any signed-in user)
  if (route.kind === 'profile') {
    if (!firebaseUser) {
      return <AuthGatePage />;
    }
    return <ProfilePage />;
  }

  // Admin Control Center Routes (/admin/*) — Strictly Guarded
  if (route.kind === 'admin') {
    if (!firebaseUser || needsEmailVerification) {
      return <AuthGatePage />;
    }
    if (profileLoading && !isPlatformAdmin) {
      return (
        <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-5 py-4 text-sm text-slate-600 dark:text-slate-300 flex flex-col items-center gap-3">
            <div className="flex items-center gap-2.5">
              <Loader2 className="w-4 h-4 animate-spin text-blue-600 dark:text-blue-400" />
              <span>Verifying administrator privileges...</span>
            </div>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              Return to Workspace
            </button>
          </div>
        </div>
      );
    }
    if (!isPlatformAdmin || userProfile?.status === 'suspended') {
      return (
        <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900/60 rounded-xl p-7 space-y-5">
            <div className="flex items-center gap-3 text-red-900 dark:text-red-300">
              <div className="w-10 h-10 rounded-lg bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900/60 flex items-center justify-center shrink-0">
                <ShieldAlert className="w-5 h-5 text-red-600 dark:text-red-400" />
              </div>
              <div>
                <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  Access Denied (403)
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400">{firebaseUser.email}</p>
              </div>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              The MENTORY Admin Control Center is restricted to verified Platform Administrators.
              Your account does not have permission to view this area.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => navigate('/')}
                className="flex-1 ui-btn-primary"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Return to Workspace
              </button>
              <button
                type="button"
                onClick={() => void logout()}
                className="ui-btn-secondary"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      );
    }
    return <AdminControlCenter section={route.section} userUid={route.userUid} />;
  }

  // Standard Workspace Gate Checks
  if (
    !firebaseUser ||
    needsEmailVerification ||
    needsOnboarding ||
    !userProfile ||
    userProfile.organizationId === 'unassigned' ||
    userProfile.role === 'user' ||
    userProfile.status !== 'active' ||
    !organization ||
    organization.status === 'suspended' ||
    (platformSettings.maintenanceMode && !isPlatformAdmin)
  ) {
    return <AuthGatePage />;
  }

  return <MentoryWorkspace />;
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <OfflineSyncProvider>
              <MentoryRouter />
            </OfflineSyncProvider>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
