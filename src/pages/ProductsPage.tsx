import React, { useMemo, useState } from 'react';
import {
  Download,
  Package,
  Plus,
  ScanBarcode,
  Tags,
  Upload,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useOfflineSync } from '../context/OfflineSyncContext';
import { calculateMarginPercent, exportRowsToCsv, formatCurrency } from '../lib/formatters';
import type {
  Category,
  InventoryMovement,
  Invoice,
  Product,
  PurchaseOrder,
  Supplier,
  SupplierProduct,
} from '../types/mentory';
import type { LabelBatchItem } from '../components/ui/BarcodeLabelSheetModal';
import { ProductCsvImportModal } from '../components/products/ProductCsvImportModal';
import { ProductFormModal } from '../components/products/ProductFormModal';
import { SignedImage } from '../components/ui/SignedImage';
import {
  EmptyState,
  PageHeader,
  PaginationBar,
  SearchInput,
  SortableTh,
  StatusText,
} from '../components/ui/UiPrimitives';
import { ProductDetailPage } from './ProductDetailPage';

interface ProductsPageProps {
  products: Product[];
  categories: Category[];
  suppliers: Supplier[];
  supplierProducts: SupplierProduct[];
  movements: InventoryMovement[];
  purchaseOrders: PurchaseOrder[];
  invoices: Invoice[];
  selectedProductId: string | null;
  onSelectProduct: (productId: string | null) => void;
  initialCategoryFilter?: string;
  externalCreateTrigger?: number;
  onOpenScanner: () => void;
  onOpenStockAdjustment: (product: Product) => void;
  onOpenLabelSheet: (items?: LabelBatchItem[]) => void;
}

const PAGE_SIZE = 15;

type ProductSortKey = 'name' | 'sku' | 'stockQty' | 'sellingPrice';

export function ProductsPage({
  products,
  categories,
  suppliers,
  supplierProducts,
  movements,
  purchaseOrders,
  invoices,
  selectedProductId,
  onSelectProduct,
  initialCategoryFilter = '',
  externalCreateTrigger = 0,
  onOpenScanner,
  onOpenStockAdjustment,
  onOpenLabelSheet,
}: ProductsPageProps) {
  const { settings, can } = useAuth();
  const { pendingEntityIds } = useOfflineSync();
  const canManage = can('manage_products');
  const canViewCosts =
    can('view_financial_reports') || can('manage_products') || can('manage_purchases');
  const currency = settings?.currency || 'TZS';

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState(initialCategoryFilter);
  const [brandFilter, setBrandFilter] = useState('');
  const [supplierFilter, setSupplierFilter] = useState('');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [stockFilter, setStockFilter] = useState<
    'all' | 'in_stock' | 'low_stock' | 'out_of_stock' | 'archived'
  >('all');
  const [sortKey, setSortKey] = useState<ProductSortKey>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);

  const [formOpen, setFormOpen] = useState(false);
  const [csvImportOpen, setCsvImportOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);

  React.useEffect(() => {
    if (initialCategoryFilter) {
      setCategoryFilter(initialCategoryFilter);
      setPage(1);
    }
  }, [initialCategoryFilter]);

  React.useEffect(() => {
    if (externalCreateTrigger > 0 && canManage) {
      setEditingProduct(null);
      setFormOpen(true);
    }
  }, [externalCreateTrigger, canManage]);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) || null,
    [products, selectedProductId],
  );

  const uniqueBrands = useMemo(
    () =>
      Array.from(new Set(products.map((p) => (p.brand || '').trim()).filter(Boolean))).sort(),
    [products],
  );

  const handleSort = (key: ProductSortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'sellingPrice' ? 'desc' : 'asc');
    }
    setPage(1);
  };

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const minP = minPrice ? Number(minPrice) : null;
    const maxP = maxPrice ? Number(maxPrice) : null;

    const list = products.filter((p) => {
      if (stockFilter === 'archived') {
        if (p.status !== 'archived') return false;
      } else {
        if (p.status === 'archived') return false;
        if (stockFilter === 'out_of_stock' && p.stockQty > 0) return false;
        if (stockFilter === 'low_stock' && (p.stockQty <= 0 || p.stockQty > p.reorderLevel)) {
          return false;
        }
        if (stockFilter === 'in_stock' && p.stockQty <= p.reorderLevel) return false;
      }

      if (categoryFilter && p.categoryId !== categoryFilter) return false;
      if (brandFilter && (p.brand || '').trim() !== brandFilter) return false;
      if (supplierFilter && p.preferredSupplierId !== supplierFilter) return false;
      if (minP !== null && Number.isFinite(minP) && Number(p.sellingPrice || 0) < minP) return false;
      if (maxP !== null && Number.isFinite(maxP) && Number(p.sellingPrice || 0) > maxP) return false;

      if (!q) return true;
      const vehicleMatch = (p.compatibilities || []).some(
        (c) =>
          c.make.toLowerCase().includes(q) ||
          c.model.toLowerCase().includes(q) ||
          c.engine.toLowerCase().includes(q),
      );
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.productCode.toLowerCase().includes(q) ||
        (p.mpn && p.mpn.toLowerCase().includes(q)) ||
        (p.barcode && p.barcode.toLowerCase().includes(q)) ||
        (p.brand && p.brand.toLowerCase().includes(q)) ||
        vehicleMatch
      );
    });

    const mult = sortDir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      if (sortKey === 'sku') return a.sku.localeCompare(b.sku) * mult;
      if (sortKey === 'stockQty') return (a.stockQty - b.stockQty) * mult;
      if (sortKey === 'sellingPrice') return (a.sellingPrice - b.sellingPrice) * mult;
      return a.name.localeCompare(b.name) * mult;
    });

    return list;
  }, [
    products,
    searchQuery,
    categoryFilter,
    brandFilter,
    supplierFilter,
    minPrice,
    maxPrice,
    stockFilter,
    sortKey,
    sortDir,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const paginated = filteredProducts.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );

  const hasActiveFilters = Boolean(
    brandFilter ||
      supplierFilter ||
      minPrice ||
      maxPrice ||
      categoryFilter ||
      searchQuery ||
      stockFilter !== 'all',
  );

  const resetFilters = () => {
    setSearchQuery('');
    setCategoryFilter('');
    setBrandFilter('');
    setSupplierFilter('');
    setMinPrice('');
    setMaxPrice('');
    setStockFilter('all');
    setPage(1);
  };

  if (selectedProduct) {
    return (
      <>
        <ProductDetailPage
          product={selectedProduct}
          suppliers={suppliers}
          supplierProducts={supplierProducts}
          movements={movements}
          purchaseOrders={purchaseOrders}
          invoices={invoices}
          onBack={() => onSelectProduct(null)}
          onEdit={(prod) => {
            setEditingProduct(prod);
            setFormOpen(true);
          }}
          onAdjustStock={onOpenStockAdjustment}
          onOpenLabelSheet={(items) => onOpenLabelSheet(items)}
        />
        <ProductFormModal
          open={formOpen}
          onClose={() => setFormOpen(false)}
          editingProduct={editingProduct}
          categories={categories}
          suppliers={suppliers}
          onSaved={(id) => onSelectProduct(id)}
        />
      </>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Spare-Parts Catalogue"
        description="Manage parts, SKUs, MPNs, vehicle fitment, pricing tiers, barcodes, and product photography."
        actions={
          <>
            <button
              type="button"
              onClick={() =>
                exportRowsToCsv(
                  'mentory-spare-parts-catalogue.csv',
                  canViewCosts
                    ? [
                        'Name',
                        'Category',
                        'Brand',
                        'SKU',
                        'Product Code',
                        'MPN',
                        'Barcode',
                        'Unit',
                        'Purchase Cost',
                        'Selling Price',
                        'Wholesale Price',
                        'Stock Qty',
                        'Reorder Level',
                        'Bin Location',
                      ]
                    : [
                        'Name',
                        'Category',
                        'Brand',
                        'SKU',
                        'Product Code',
                        'MPN',
                        'Barcode',
                        'Unit',
                        'Selling Price',
                        'Wholesale Price',
                        'Stock Qty',
                      ],
                  filteredProducts.map((p) =>
                    canViewCosts
                      ? [
                          p.name,
                          p.categoryName || '',
                          p.brand || '',
                          p.sku,
                          p.productCode,
                          p.mpn || '',
                          p.barcode || '',
                          p.unit,
                          p.purchaseCost,
                          p.sellingPrice,
                          p.wholesalePrice ?? '',
                          p.stockQty,
                          p.reorderLevel,
                          p.binLocation || '',
                        ]
                      : [
                          p.name,
                          p.categoryName || '',
                          p.brand || '',
                          p.sku,
                          p.productCode,
                          p.mpn || '',
                          p.barcode || '',
                          p.unit,
                          p.sellingPrice,
                          p.wholesalePrice ?? '',
                          p.stockQty,
                        ],
                  ),
                )
              }
              disabled={filteredProducts.length === 0}
              className="ui-btn-secondary"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
            {canManage && (
              <button
                type="button"
                onClick={() => setCsvImportOpen(true)}
                className="ui-btn-secondary"
              >
                <Upload className="w-3.5 h-3.5" />
                Import CSV
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                onOpenLabelSheet(
                  paginated.slice(0, 6).map((p) => ({
                    productId: p.id,
                    quantity: 2,
                  })),
                )
              }
              disabled={products.length === 0}
              className="ui-btn-secondary"
            >
              <Tags className="w-3.5 h-3.5" />
              Print Labels
            </button>
            <button
              type="button"
              onClick={onOpenScanner}
              className="ui-btn-secondary"
            >
              <ScanBarcode className="w-3.5 h-3.5" />
              Scan Barcode
            </button>
            {canManage && (
              <button
                type="button"
                onClick={() => {
                  setEditingProduct(null);
                  setFormOpen(true);
                }}
                className="ui-btn-primary"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Spare Part
              </button>
            )}
          </>
        }
      />

      {/* Filters & Sorting */}
      <div className="ui-card p-3 space-y-2.5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 flex-1">
            <SearchInput
              value={searchQuery}
              onChange={(val) => {
                setSearchQuery(val);
                setPage(1);
              }}
              placeholder="Search name, SKU, MPN, barcode, brand, or vehicle..."
              className="flex-1 max-w-md"
            />

            <select
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
              className="ui-select"
            >
              <option value="">All Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.code})
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-md overflow-x-auto">
            {(
              [
                ['all', 'All Active'],
                ['in_stock', 'In Stock'],
                ['low_stock', 'Low Stock'],
                ['out_of_stock', 'Out of Stock'],
                ['archived', 'Archived'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => {
                  setStockFilter(val);
                  setPage(1);
                }}
                className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                  stockFilter === val
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Advanced Filter Strip */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
          <select
            value={brandFilter}
            onChange={(e) => {
              setBrandFilter(e.target.value);
              setPage(1);
            }}
            className="ui-select-sm"
          >
            <option value="">All Brands</option>
            {uniqueBrands.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>

          <select
            value={supplierFilter}
            onChange={(e) => {
              setSupplierFilter(e.target.value);
              setPage(1);
            }}
            className="ui-select-sm"
          >
            <option value="">All Preferred Suppliers</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <input
            type="number"
            min="0"
            value={minPrice}
            onChange={(e) => {
              setMinPrice(e.target.value);
              setPage(1);
            }}
            placeholder={`Min price (${currency})`}
            className="ui-input-sm !w-32 font-mono"
          />
          <input
            type="number"
            min="0"
            value={maxPrice}
            onChange={(e) => {
              setMaxPrice(e.target.value);
              setPage(1);
            }}
            placeholder={`Max price (${currency})`}
            className="ui-input-sm !w-32 font-mono"
          />

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline px-2"
            >
              Reset Filters
            </button>
          )}
        </div>
      </div>

      {/* Product Table & Mobile Cards */}
      <div className="ui-card overflow-hidden">
        {paginated.length === 0 ? (
          <EmptyState
            icon={Package}
            title={products.length === 0 ? 'No spare parts registered yet' : 'No matching spare parts'}
            description={
              products.length === 0
                ? 'Register your first automotive spare part to start tracking SKUs, pricing, and warehouse stock.'
                : 'Try adjusting your search query, category, brand, or price range filters.'
            }
            action={
              products.length === 0 && canManage ? (
                <button
                  type="button"
                  onClick={() => {
                    setEditingProduct(null);
                    setFormOpen(true);
                  }}
                  className="ui-btn-primary"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Spare Part
                </button>
              ) : hasActiveFilters ? (
                <button type="button" onClick={resetFilters} className="ui-btn-secondary">
                  Reset Filters
                </button>
              ) : undefined
            }
          />
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  <tr>
                    <SortableTh
                      label="Part"
                      sortKey="name"
                      activeKey={sortKey}
                      sortDir={sortDir}
                      onSort={handleSort}
                    />
                    <SortableTh
                      label="SKU / Code"
                      sortKey="sku"
                      activeKey={sortKey}
                      sortDir={sortDir}
                      onSort={handleSort}
                    />
                    <th className="px-4 py-2.5">Category</th>
                    <SortableTh
                      label="Stock"
                      sortKey="stockQty"
                      activeKey={sortKey}
                      sortDir={sortDir}
                      onSort={handleSort}
                      align="right"
                    />
                    <th className="px-4 py-2.5">Status</th>
                    {canViewCosts && <th className="px-4 py-2.5 text-right">Cost</th>}
                    <SortableTh
                      label="Selling Price"
                      sortKey="sellingPrice"
                      activeKey={sortKey}
                      sortDir={sortDir}
                      onSort={handleSort}
                      align="right"
                    />
                    {canViewCosts && <th className="px-4 py-2.5 text-right">Margin</th>}
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {paginated.map((p) => {
                    const margin = calculateMarginPercent(p.purchaseCost, p.sellingPrice);
                    const isOut = p.stockQty <= 0;
                    const isLow = p.stockQty > 0 && p.stockQty <= p.reorderLevel;
                    return (
                      <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => onSelectProduct(p.id)}
                            className="flex items-center gap-3 text-left group"
                          >
                            <SignedImage
                              storagePath={p.imageStoragePath}
                              alt={p.name}
                              entityType="products"
                              className="w-10 h-10 rounded-md object-cover shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="font-medium text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 truncate max-w-[260px]">
                                {p.name}
                              </div>
                              <div className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[260px]">
                                {p.brand || 'Generic'}
                                {p.mpn ? ` · MPN ${p.mpn}` : ''}
                              </div>
                            </div>
                          </button>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{p.sku}</div>
                          <div className="text-slate-500 dark:text-slate-400">{p.productCode}</div>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-700 dark:text-slate-300">
                          <div>{p.categoryName || '—'}</div>
                          {p.subcategory && (
                            <div className="text-slate-400 dark:text-slate-500">{p.subcategory}</div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {p.stockQty}
                          </div>
                          <div className="text-[11px] text-slate-400 dark:text-slate-500">{p.unit}</div>
                        </td>
                        <td className="px-4 py-3">
                          <StatusText
                            tone={isOut ? 'danger' : isLow ? 'warning' : 'success'}
                            label={isOut ? 'Out of Stock' : isLow ? 'Low Stock' : 'In Stock'}
                          />
                          {pendingEntityIds.has(p.id) && (
                            <div className="text-[11px] font-medium text-amber-700 dark:text-amber-400 mt-0.5">
                              Pending sync
                            </div>
                          )}
                        </td>
                        {canViewCosts && (
                          <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                            {formatCurrency(p.purchaseCost, currency)}
                          </td>
                        )}
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums font-medium text-slate-900 dark:text-slate-100">
                          {formatCurrency(p.sellingPrice, currency)}
                        </td>
                        {canViewCosts && (
                          <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                            {margin.toFixed(1)}%
                          </td>
                        )}
                        <td className="px-4 py-3 text-right space-x-3 text-xs whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onSelectProduct(p.id)}
                            className="font-medium text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            View
                          </button>
                          {canManage && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingProduct(p);
                                setFormOpen(true);
                              }}
                              className="font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                            >
                              Edit
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
              {paginated.map((p) => {
                const isOut = p.stockQty <= 0;
                const isLow = p.stockQty > 0 && p.stockQty <= p.reorderLevel;
                return (
                  <div key={p.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => onSelectProduct(p.id)}
                        className="flex items-center gap-3 text-left min-w-0 flex-1"
                      >
                        <SignedImage
                          storagePath={p.imageStoragePath}
                          alt={p.name}
                          entityType="products"
                          className="w-10 h-10 rounded-md object-cover shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="font-medium text-sm text-slate-900 dark:text-slate-100 truncate">
                            {p.name}
                          </div>
                          <div className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                            {p.sku} · {p.categoryName || 'Uncategorized'}
                          </div>
                        </div>
                      </button>
                      <div className="text-right shrink-0">
                        <StatusText
                          tone={isOut ? 'danger' : isLow ? 'warning' : 'success'}
                          label={isOut ? 'Out' : isLow ? 'Low' : 'In Stock'}
                        />
                        {pendingEntityIds.has(p.id) && (
                          <div className="text-[11px] font-medium text-amber-700 dark:text-amber-400 mt-0.5">
                            Pending sync
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-xs pt-1">
                      <div className="flex items-center gap-4 tabular-nums">
                        <span className="text-slate-500 dark:text-slate-400">
                          Stock: <strong className="font-mono text-slate-900 dark:text-slate-100">{p.stockQty}</strong>
                        </span>
                        <span className="text-slate-500 dark:text-slate-400">
                          Price: <strong className="font-mono text-slate-900 dark:text-slate-100">{formatCurrency(p.sellingPrice, currency)}</strong>
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => onSelectProduct(p.id)}
                          className="font-medium text-blue-600 dark:text-blue-400"
                        >
                          View
                        </button>
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingProduct(p);
                              setFormOpen(true);
                            }}
                            className="font-medium text-slate-600 dark:text-slate-400"
                          >
                            Edit
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        <PaginationBar
          page={currentPage}
          totalPages={totalPages}
          totalItems={filteredProducts.length}
          pageSize={PAGE_SIZE}
          onPageChange={setPage}
          itemLabel="products"
        />
      </div>

      <ProductFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        editingProduct={editingProduct}
        categories={categories}
        suppliers={suppliers}
        onSaved={(id) => onSelectProduct(id)}
      />

      <ProductCsvImportModal
        open={csvImportOpen}
        onClose={() => setCsvImportOpen(false)}
        categories={categories}
        suppliers={suppliers}
        existingProducts={products}
      />
    </div>
  );
}
