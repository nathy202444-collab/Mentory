import React, { useMemo, useState } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  Archive,
  ArrowLeft,
  Car,
  Edit2,
  History,
  Layers,
  Package,
  RotateCcw,
  SlidersHorizontal,
  Truck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { db } from '../lib/firebase';
import { calculateMarginPercent, formatCurrency, formatDate } from '../lib/formatters';
import { writeAuditLog } from '../lib/inventoryService';
import type {
  InventoryMovement,
  Invoice,
  Product,
  PurchaseOrder,
  Supplier,
  SupplierProduct,
} from '../types/mentory';
import type { LabelBatchItem } from '../components/ui/BarcodeLabelSheetModal';
import { BarcodeDisplay } from '../components/ui/BarcodeDisplay';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { SignedImage } from '../components/ui/SignedImage';
import { useToast } from '../components/ui/Toast';
import { EmptyState, KpiStatCard, StatusText } from '../components/ui/UiPrimitives';

type DetailTab =
  | 'overview'
  | 'specifications'
  | 'compatibility'
  | 'stock'
  | 'suppliers'
  | 'purchases'
  | 'sales'
  | 'movements';

interface ProductDetailPageProps {
  product: Product;
  suppliers: Supplier[];
  supplierProducts: SupplierProduct[];
  movements: InventoryMovement[];
  purchaseOrders: PurchaseOrder[];
  invoices: Invoice[];
  onBack: () => void;
  onEdit: (product: Product) => void;
  onAdjustStock: (product: Product) => void;
  onOpenLabelSheet?: (items: LabelBatchItem[]) => void;
}

export function ProductDetailPage({
  product,
  suppliers,
  supplierProducts,
  movements,
  purchaseOrders,
  invoices,
  onBack,
  onEdit,
  onAdjustStock,
  onOpenLabelSheet,
}: ProductDetailPageProps) {
  const { organization, settings, warehouses, userProfile, can } = useAuth();
  const { notify } = useToast();
  const [tab, setTab] = useState<DetailTab>('overview');
  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false);
  const [archiving, setArchiving] = useState(false);

  const currency = settings?.currency || 'TZS';
  const canManage = can('manage_products');
  const canAdjust = can('adjust_stock');
  const canViewCosts = can('view_financial_reports') || can('manage_products') || can('manage_purchases');
  const canViewPurchases = can('manage_purchases') || can('view_financial_reports') || can('manage_products');

  const margin = calculateMarginPercent(product.purchaseCost, product.sellingPrice);
  const availableQty = Math.max(0, (product.stockQty || 0) - (product.reservedQty || 0));

  const productMovements = useMemo(
    () => movements.filter((m) => m.productId === product.id),
    [movements, product.id],
  );

  const linkedSuppliers = useMemo(
    () =>
      supplierProducts
        .filter((sp) => sp.productId === product.id)
        .map((sp) => ({
          link: sp,
          supplier: suppliers.find((s) => s.id === sp.supplierId),
        })),
    [supplierProducts, suppliers, product.id],
  );

  const productPurchases = useMemo(
    () =>
      purchaseOrders.filter((po) =>
        (po.items || []).some((it) => it.productId === product.id),
      ),
    [purchaseOrders, product.id],
  );

  const productSales = useMemo(
    () =>
      invoices.filter((inv) =>
        (inv.items || []).some((it) => it.productId === product.id),
      ),
    [invoices, product.id],
  );

  const toggleArchive = async () => {
    if (!organization || !userProfile || !canManage) return;
    const nextStatus = product.status === 'archived' ? 'active' : 'archived';
    setArchiving(true);
    try {
      await updateDoc(doc(db, 'products', product.id), {
        status: nextStatus,
        updatedBy: userProfile.uid,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        organizationId: organization.id,
        action: nextStatus === 'archived' ? 'PRODUCT_ARCHIVED' : 'PRODUCT_RESTORED',
        entityType: 'product',
        entityId: product.id,
        summary: `${nextStatus === 'archived' ? 'Archived' : 'Restored'} product "${product.name}" (${product.sku}).`,
        actorUid: userProfile.uid,
        actorName: userProfile.displayName,
      });
      notify(`Product ${nextStatus}.`, 'info');
      setArchiveConfirmOpen(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update status', 'error');
    } finally {
      setArchiving(false);
    }
  };

  const tabs: Array<{ id: DetailTab; label: string }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'specifications', label: 'Specifications' },
    { id: 'compatibility', label: 'Vehicle Compatibility' },
    { id: 'stock', label: 'Stock Information' },
    ...(canViewPurchases ? [{ id: 'suppliers' as const, label: 'Suppliers' }] : []),
    ...(canViewPurchases ? [{ id: 'purchases' as const, label: 'Purchase History' }] : []),
    { id: 'sales', label: 'Sales History' },
    { id: 'movements', label: 'Movement History' },
  ];

  const stockTone: 'danger' | 'warning' | 'success' =
    product.stockQty <= 0
      ? 'danger'
      : product.stockQty <= product.reorderLevel
        ? 'warning'
        : 'success';

  const stockStateLabel =
    product.stockQty <= 0
      ? 'Out of Stock'
      : product.stockQty <= product.reorderLevel
        ? 'Low Stock'
        : 'In Stock';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={onBack}
            className="w-9 h-9 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md mt-0.5 transition-colors shrink-0"
            aria-label="Back to Products"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <SignedImage
            storagePath={product.imageStoragePath}
            alt={product.name}
            entityType="products"
            className="w-14 h-14 rounded-lg object-cover shrink-0"
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                {product.name}
              </h1>
              {product.status === 'archived' && (
                <StatusText tone="muted" label="Archived" />
              )}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap items-center gap-2 font-mono">
              <span>SKU: {product.sku}</span>
              <span>·</span>
              <span>Code: {product.productCode}</span>
              {product.mpn && (
                <>
                  <span>·</span>
                  <span>MPN: {product.mpn}</span>
                </>
              )}
              <span>·</span>
              <span className="font-sans">{product.categoryName || 'Uncategorized'}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canAdjust && (
            <button
              type="button"
              onClick={() => onAdjustStock(product)}
              className="ui-btn-secondary"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Adjust / Transfer Stock
            </button>
          )}
          {canManage && (
            <>
              <button
                type="button"
                onClick={() => onEdit(product)}
                className="ui-btn-primary"
              >
                <Edit2 className="w-3.5 h-3.5" />
                Edit Product
              </button>
              <button
                type="button"
                onClick={() => setArchiveConfirmOpen(true)}
                className="ui-btn-secondary"
              >
                {product.status === 'archived' ? (
                  <>
                    <RotateCcw className="w-3.5 h-3.5" />
                    Restore
                  </>
                ) : (
                  <>
                    <Archive className="w-3.5 h-3.5" />
                    Archive
                  </>
                )}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-slate-200 dark:border-slate-800 no-print">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              tab === item.id
                ? 'border-blue-600 dark:border-blue-500 text-blue-600 dark:text-blue-400'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {tab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 no-print">
              <KpiStatCard
                label="Available Stock"
                value={`${availableQty} ${product.unit}`}
                tone={stockTone}
                subtext={<StatusText tone={stockTone} label={stockStateLabel} />}
              />
              {canViewCosts && (
                <KpiStatCard
                  label="Purchase Cost"
                  value={formatCurrency(product.purchaseCost, currency)}
                />
              )}
              <KpiStatCard
                label="Selling Price"
                value={formatCurrency(product.sellingPrice, currency)}
                tone="primary"
              />
              {canViewCosts ? (
                <KpiStatCard
                  label="Gross Margin"
                  value={`${margin.toFixed(1)}%`}
                  subtext={
                    product.wholesalePrice !== undefined
                      ? `Wholesale: ${formatCurrency(product.wholesalePrice, currency)}`
                      : undefined
                  }
                />
              ) : (
                product.wholesalePrice !== undefined && (
                  <KpiStatCard
                    label="Wholesale Price"
                    value={formatCurrency(product.wholesalePrice, currency)}
                  />
                )
              )}
            </div>

            <div className="ui-card p-5 space-y-3 no-print">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Part Summary
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {product.description || 'No description recorded for this spare part.'}
              </p>
              <dl className="grid grid-cols-2 sm:grid-cols-3 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Brand</dt>
                  <dd className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                    {product.brand || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Category / Subcategory</dt>
                  <dd className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                    {product.categoryName || '—'}
                    {product.subcategory ? ` / ${product.subcategory}` : ''}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Preferred Supplier</dt>
                  <dd className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                    {product.preferredSupplierName || 'Unassigned'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Reorder Level</dt>
                  <dd className="font-mono text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                    {product.reorderLevel}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Shelf / Bin Location</dt>
                  <dd className="text-slate-900 dark:text-slate-100 mt-0.5">
                    {product.binLocation || '—'}
                  </dd>
                </div>
                {canViewCosts && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Stock Valuation</dt>
                    <dd className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                      {formatCurrency(product.stockQty * product.purchaseCost, currency)}
                    </dd>
                  </div>
                )}
              </dl>
            </div>
          </div>

          <div className="space-y-4">
            <div className="ui-card p-4 flex items-center justify-center no-print">
              <SignedImage
                storagePath={product.imageStoragePath}
                alt={product.name}
                entityType="products"
                className="w-full max-w-[260px] aspect-[4/3] rounded-md object-contain"
              />
            </div>

            <BarcodeDisplay
              value={product.barcode || product.productCode}
              productName={product.name}
              sku={product.sku}
              format={settings?.barcodeFormat || 'CODE128'}
              priceLabel={formatCurrency(product.sellingPrice, currency)}
              onOpenBatchPrint={
                onOpenLabelSheet
                  ? () =>
                      onOpenLabelSheet([
                        {
                          productId: product.id,
                          quantity: Math.max(1, Math.min(20, product.stockQty || 1)),
                        },
                      ])
                  : undefined
              }
            />
          </div>
        </div>
      )}

      {tab === 'specifications' && (
        <div className="ui-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Technical Specifications
            </h2>
          </div>
          {!product.specifications || product.specifications.length === 0 ? (
            <EmptyState
              icon={Layers}
              title="No technical specifications recorded"
              description="Edit this product to add dimensions, voltage, material, or OEM specification pairs."
            />
          ) : (
            <table className="w-full text-sm text-left">
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {product.specifications.map((s, idx) => (
                  <tr key={idx}>
                    <th className="px-5 py-3 w-1/3 bg-slate-50 dark:bg-slate-900/60 font-medium text-slate-700 dark:text-slate-300">
                      {s.label}
                    </th>
                    <td className="px-5 py-3 text-slate-900 dark:text-slate-100">{s.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'compatibility' && (
        <div className="ui-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Compatible Vehicles ({product.compatibilities?.length || 0})
            </h2>
          </div>
          {!product.compatibilities || product.compatibilities.length === 0 ? (
            <EmptyState
              icon={Car}
              title="No vehicle fitment data recorded"
              description="Edit this product to link compatible vehicle makes, models, production years, and engines."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3">Manufacturer</th>
                    <th className="px-5 py-3">Model</th>
                    <th className="px-5 py-3">Year Range</th>
                    <th className="px-5 py-3">Engine</th>
                    <th className="px-5 py-3">Fitment Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {product.compatibilities.map((c, idx) => (
                    <tr key={idx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-5 py-3 font-medium text-slate-900 dark:text-slate-100">
                        {c.make || '—'}
                      </td>
                      <td className="px-5 py-3 text-slate-800 dark:text-slate-200">
                        {c.model || '—'}
                      </td>
                      <td className="px-5 py-3 font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums">
                        {c.yearFrom || '?'} – {c.yearTo || 'Present'}
                      </td>
                      <td className="px-5 py-3 text-slate-700 dark:text-slate-300">
                        {c.engine || '—'}
                      </td>
                      <td className="px-5 py-3 text-xs text-slate-500 dark:text-slate-400">
                        {c.notes || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'stock' && (
        <div className="space-y-6">
          <div className="ui-card overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Stock by Warehouse
              </h2>
              <span className="text-xs font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                Total: {product.stockQty} · Reserved: {product.reservedQty} · Available: {availableQty}
              </span>
            </div>
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                <tr>
                  <th className="px-5 py-3">Warehouse</th>
                  <th className="px-5 py-3">Code</th>
                  <th className="px-5 py-3 text-right">Quantity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {warehouses.map((w) => {
                  const whQty =
                    product.warehouseStocks && w.id in product.warehouseStocks
                      ? product.warehouseStocks[w.id]
                      : w.isDefault
                        ? product.stockQty
                        : 0;
                  return (
                    <tr key={w.id}>
                      <td className="px-5 py-3 font-medium text-slate-900 dark:text-slate-100">
                        {w.name}
                        {w.isDefault && (
                          <span className="ml-2 text-xs font-normal text-blue-600 dark:text-blue-400">
                            · Default
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                        {w.code}
                      </td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                        {whQty}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {canViewCosts && product.costHistory && product.costHistory.length > 0 && (
            <div className="ui-card overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Historical Purchase Costs
                </h2>
              </div>
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-semibold">
                  <tr>
                    <th className="px-5 py-2.5">Date</th>
                    <th className="px-5 py-2.5">Supplier / Source</th>
                    <th className="px-5 py-2.5">Reference</th>
                    <th className="px-5 py-2.5 text-right">Unit Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {product.costHistory.map((h, i) => (
                    <tr key={i}>
                      <td className="px-5 py-2.5 font-mono text-slate-600 dark:text-slate-400">
                        {h.recordedAt}
                      </td>
                      <td className="px-5 py-2.5 text-slate-800 dark:text-slate-200">
                        {h.supplierName || '—'}
                      </td>
                      <td className="px-5 py-2.5 text-slate-500 dark:text-slate-400">
                        {h.reference || '—'}
                      </td>
                      <td className="px-5 py-2.5 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                        {formatCurrency(h.cost, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'suppliers' && canViewPurchases && (
        <div className="ui-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Linked Suppliers
            </h2>
          </div>
          {linkedSuppliers.length === 0 && !product.preferredSupplierName ? (
            <EmptyState
              icon={Truck}
              title="No suppliers linked yet"
              description="Link this product inside the Suppliers module or assign a preferred supplier in product settings."
            />
          ) : (
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                <tr>
                  <th className="px-5 py-3">Supplier</th>
                  <th className="px-5 py-3">Supplier Part Code</th>
                  <th className="px-5 py-3 text-right">Last Cost</th>
                  <th className="px-5 py-3 text-right">Lead Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {linkedSuppliers.map(({ link, supplier }) => (
                  <tr key={link.id}>
                    <td className="px-5 py-3 font-medium text-slate-900 dark:text-slate-100">
                      {supplier?.name || link.supplierId}
                      {(link.isPreferred || supplier?.id === product.preferredSupplierId) && (
                        <span className="ml-2 text-xs text-blue-600 dark:text-blue-400 font-normal">
                          · Preferred
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                      {link.supplierSku || '—'}
                    </td>
                    <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {formatCurrency(link.lastCost, currency)}
                    </td>
                    <td className="px-5 py-3 text-right font-mono tabular-nums text-xs text-slate-600 dark:text-slate-400">
                      {link.leadTimeDays ?? supplier?.deliveryLeadDays ?? 0} days
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'purchases' && canViewPurchases && (
        <div className="ui-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Purchase History
            </h2>
          </div>
          {productPurchases.length === 0 ? (
            <EmptyState
              icon={Package}
              title="No purchase orders recorded"
              description="Purchase orders containing this spare part will appear here once created."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-semibold">
                  <tr>
                    <th className="px-5 py-3">PO Number</th>
                    <th className="px-5 py-3">Supplier</th>
                    <th className="px-5 py-3">Date</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Order Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {productPurchases.map((po) => (
                    <tr key={po.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-5 py-3 font-mono font-medium text-slate-900 dark:text-slate-100">
                        {po.orderNumber}
                      </td>
                      <td className="px-5 py-3 text-slate-700 dark:text-slate-300">
                        {po.supplierName || po.supplierId}
                      </td>
                      <td className="px-5 py-3 text-slate-600 dark:text-slate-400 tabular-nums">
                        {formatDate(po.createdAt, settings?.dateFormat, settings?.timezone)}
                      </td>
                      <td className="px-5 py-3">
                        <StatusText
                          tone={
                            po.status === 'received'
                              ? 'success'
                              : po.status === 'cancelled'
                                ? 'danger'
                                : po.status === 'partially_received'
                                  ? 'warning'
                                  : 'info'
                          }
                          label={po.status.replace(/_/g, ' ')}
                        />
                      </td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {formatCurrency(po.totalAmount, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'sales' && (
        <div className="ui-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Sales History
            </h2>
          </div>
          {productSales.length === 0 ? (
            <EmptyState
              icon={Package}
              title="No sales invoices recorded"
              description="Invoices including this spare part will appear here once finalized."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-semibold">
                  <tr>
                    <th className="px-5 py-3">Invoice</th>
                    <th className="px-5 py-3">Customer</th>
                    <th className="px-5 py-3">Date</th>
                    <th className="px-5 py-3">Payment Status</th>
                    <th className="px-5 py-3 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {productSales.map((inv) => (
                    <tr key={inv.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-5 py-3 font-mono font-medium text-slate-900 dark:text-slate-100">
                        {inv.invoiceNumber}
                      </td>
                      <td className="px-5 py-3 text-slate-700 dark:text-slate-300">
                        {inv.customerName}
                      </td>
                      <td className="px-5 py-3 text-slate-600 dark:text-slate-400 tabular-nums">
                        {formatDate(inv.createdAt, settings?.dateFormat, settings?.timezone)}
                      </td>
                      <td className="px-5 py-3">
                        <StatusText
                          tone={
                            inv.paymentStatus === 'paid'
                              ? 'success'
                              : inv.paymentStatus === 'partially_paid'
                                ? 'warning'
                                : 'muted'
                          }
                          label={inv.paymentStatus.replace(/_/g, ' ')}
                        />
                      </td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {formatCurrency(inv.totalAmount, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'movements' && (
        <div className="ui-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Inventory Movement Ledger ({productMovements.length})
            </h2>
          </div>
          {productMovements.length === 0 ? (
            <EmptyState
              icon={History}
              title="No stock movements logged"
              description="Adjustments, receipts, transfers, and sales affecting this product are logged atomically here."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-semibold">
                  <tr>
                    <th className="px-5 py-3">Date & Time</th>
                    <th className="px-5 py-3">Type</th>
                    <th className="px-5 py-3 text-right">Delta</th>
                    <th className="px-5 py-3 text-right">Balance After</th>
                    <th className="px-5 py-3">Reference</th>
                    <th className="px-5 py-3">User</th>
                    <th className="px-5 py-3">Reason / Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {productMovements.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-5 py-3 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                        {formatDate(m.createdAt, settings?.dateFormat, settings?.timezone, true)}
                      </td>
                      <td className="px-5 py-3 capitalize font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {m.movementType.replace(/_/g, ' ')}
                      </td>
                      <td
                        className={`px-5 py-3 text-right font-mono font-semibold tabular-nums ${
                          m.quantityDelta > 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : m.quantityDelta < 0
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta}
                      </td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                        {m.balanceAfter}
                      </td>
                      <td className="px-5 py-3 font-mono text-slate-600 dark:text-slate-400">
                        {m.referenceNumber || m.referenceType || '—'}
                      </td>
                      <td className="px-5 py-3 text-slate-700 dark:text-slate-300">
                        {m.actorName || m.actorUid}
                      </td>
                      <td className="px-5 py-3 text-slate-600 dark:text-slate-400">
                        {m.reason || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={archiveConfirmOpen}
        onClose={() => setArchiveConfirmOpen(false)}
        onConfirm={toggleArchive}
        loading={archiving}
        variant={product.status === 'archived' ? 'primary' : 'warning'}
        title={product.status === 'archived' ? 'Restore Spare Part' : 'Archive Spare Part'}
        description={
          product.status === 'archived'
            ? `Restore "${product.name}" (${product.sku}) back into active catalogue and sales workflows?`
            : `Archive "${product.name}" (${product.sku})? Archived parts remain in historical ledgers and reports but are hidden from active sales and purchasing.`
        }
        confirmLabel={product.status === 'archived' ? 'Restore Part' : 'Archive Part'}
      />
    </div>
  );
}
