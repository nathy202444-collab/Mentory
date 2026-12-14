import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  ClipboardList,
  Layers,
  Package,
  Receipt,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '../context/AuthContext';
import { formatCurrency, formatDate, formatNumber, toDate } from '../lib/formatters';
import { computeInvoiceBalanceDue, computeInvoiceReturnedTotal } from '../lib/inventoryService';
import type {
  Category,
  Customer,
  InventoryMovement,
  Invoice,
  NavModuleId,
  Product,
  PurchaseOrder,
  Supplier,
  SupplierBill,
} from '../types/mentory';
import {
  EmptyState,
  KpiStatCard,
  PageHeader,
  useChartTheme,
} from '../components/ui/UiPrimitives';

type DatePreset = 'today' | 'week' | 'month' | 'year' | 'custom';

interface DashboardPageProps {
  products: Product[];
  categories: Category[];
  suppliers: Supplier[];
  customers: Customer[];
  purchaseOrders: PurchaseOrder[];
  supplierBills: SupplierBill[];
  invoices: Invoice[];
  movements: InventoryMovement[];
  onNavigate: (module: NavModuleId) => void;
  onSelectProduct: (productId: string) => void;
}

export function DashboardPage({
  products,
  categories,
  suppliers,
  customers,
  purchaseOrders,
  supplierBills,
  invoices,
  movements,
  onNavigate,
  onSelectProduct,
}: DashboardPageProps) {
  const { settings, can } = useAuth();
  const chartTheme = useChartTheme();
  const currency = settings?.currency || 'TZS';
  const canViewFinancials = can('view_financial_reports');
  const canViewSales = can('manage_sales') || can('manage_customers');
  const canViewPurchases = can('manage_purchases');
  const canViewInventory = can('adjust_stock') || can('manage_products');

  const [preset, setPreset] = useState<DatePreset>('month');
  const [customStart, setCustomStart] = useState(() => {
    const d = new Date();
    d.setDate(1);
    return d.toISOString().slice(0, 10);
  });
  const [customEnd, setCustomEnd] = useState(() => new Date().toISOString().slice(0, 10));

  const dateBounds = useMemo(() => {
    const now = new Date();
    const start = new Date(now);
    const end = new Date(now);
    end.setHours(23, 59, 59, 999);

    if (preset === 'today') {
      start.setHours(0, 0, 0, 0);
    } else if (preset === 'week') {
      const day = start.getDay();
      start.setDate(start.getDate() - (day === 0 ? 6 : day - 1));
      start.setHours(0, 0, 0, 0);
    } else if (preset === 'month') {
      start.setDate(1);
      start.setHours(0, 0, 0, 0);
    } else if (preset === 'year') {
      start.setMonth(0, 1);
      start.setHours(0, 0, 0, 0);
    } else if (preset === 'custom') {
      const s = new Date(customStart);
      const e = new Date(customEnd);
      if (!Number.isNaN(s.getTime())) start.setTime(s.setHours(0, 0, 0, 0));
      if (!Number.isNaN(e.getTime())) end.setTime(e.setHours(23, 59, 59, 999));
    }
    return { start, end };
  }, [preset, customStart, customEnd]);

  const metrics = useMemo(() => {
    const activeProducts = products.filter((p) => p.status !== 'archived');
    const totalStockValue = activeProducts.reduce(
      (sum, p) => sum + Number(p.stockQty || 0) * Number(p.purchaseCost || 0),
      0,
    );
    const totalRetailValue = activeProducts.reduce(
      (sum, p) => sum + Number(p.stockQty || 0) * Number(p.sellingPrice || 0),
      0,
    );
    const totalUnitsOnHand = activeProducts.reduce(
      (sum, p) => sum + Number(p.stockQty || 0),
      0,
    );
    const lowStockList = activeProducts.filter(
      (p) => p.stockQty > 0 && p.stockQty <= p.reorderLevel,
    );
    const outOfStockList = activeProducts.filter((p) => p.stockQty <= 0);

    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

    const netInvoiceAmount = (inv: Invoice) =>
      Math.max(0, Number(inv.totalAmount || 0) - computeInvoiceReturnedTotal(inv));

    const salesToday = invoices
      .filter((inv) => {
        const d = toDate(inv.createdAt);
        return d ? d.getTime() >= todayStart : false;
      })
      .reduce((sum, inv) => sum + netInvoiceAmount(inv), 0);

    const salesThisMonth = invoices
      .filter((inv) => {
        const d = toDate(inv.createdAt);
        return d ? d.getTime() >= monthStart : false;
      })
      .reduce((sum, inv) => sum + netInvoiceAmount(inv), 0);

    const purchaseValueThisMonth = purchaseOrders
      .filter((po) => {
        if (po.status === 'cancelled') return false;
        const d = toDate(po.createdAt);
        return d ? d.getTime() >= monthStart : false;
      })
      .reduce((sum, po) => sum + Number(po.totalAmount || 0), 0);

    const pendingPOs = purchaseOrders.filter(
      (po) => po.status === 'draft' || po.status === 'sent' || po.status === 'partially_received',
    ).length;

    const outstandingCustomerPayments = invoices.reduce(
      (sum, inv) => sum + computeInvoiceBalanceDue(inv),
      0,
    );

    const outstandingSupplierPayments = supplierBills.reduce(
      (sum, b) => sum + Math.max(0, Number(b.totalAmount || 0) - Number(b.paidAmount || 0)),
      0,
    );

    return {
      totalProducts: activeProducts.length,
      totalUnitsOnHand,
      totalCategories: categories.filter((c) => c.isActive).length,
      totalSuppliers: suppliers.filter((s) => s.status === 'active').length,
      totalCustomers: customers.length,
      totalStockValue,
      totalRetailValue,
      salesToday,
      salesThisMonth,
      purchaseValueThisMonth,
      lowStockList,
      outOfStockList,
      pendingPOs,
      outstandingCustomerPayments,
      outstandingSupplierPayments,
    };
  }, [products, categories, suppliers, customers, purchaseOrders, supplierBills, invoices]);

  const chartSeries = useMemo(() => {
    const byDay = new Map<string, { date: string; sales: number; purchases: number }>();

    const inRange = (d: Date | null) =>
      Boolean(d && d >= dateBounds.start && d <= dateBounds.end);

    if (canViewSales) {
      for (const inv of invoices) {
        const d = toDate(inv.createdAt);
        if (!inRange(d) || !d) continue;
        const key = d.toISOString().slice(0, 10);
        const entry = byDay.get(key) || { date: key, sales: 0, purchases: 0 };
        entry.sales += Math.max(0, Number(inv.totalAmount || 0) - computeInvoiceReturnedTotal(inv));
        byDay.set(key, entry);
      }
    }

    if (canViewPurchases) {
      for (const po of purchaseOrders) {
        if (po.status === 'cancelled') continue;
        const d = toDate(po.createdAt);
        if (!inRange(d) || !d) continue;
        const key = d.toISOString().slice(0, 10);
        const entry = byDay.get(key) || { date: key, sales: 0, purchases: 0 };
        entry.purchases += Number(po.totalAmount || 0);
        byDay.set(key, entry);
      }
    }

    return Array.from(byDay.values()).sort((a, b) => a.date.localeCompare(b.date));
  }, [invoices, purchaseOrders, dateBounds, canViewSales, canViewPurchases]);

  const topSellingProducts = useMemo(() => {
    if (!canViewSales) return [];
    const counts = new Map<string, { name: string; qty: number; revenue: number }>();
    for (const inv of invoices) {
      const d = toDate(inv.createdAt);
      if (!d || d < dateBounds.start || d > dateBounds.end) continue;
      for (const item of inv.items || []) {
        const pid = String(item.productId || '');
        const name = String(item.productName || pid);
        const qty = Math.max(0, Number(item.quantity || 0) - Number(item.returnedQuantity || 0));
        const origQty = Math.max(1, Number(item.quantity || 1));
        const rev = (qty / origQty) * Number(item.lineTotal || 0);
        if (!pid || qty <= 0) continue;
        const curr = counts.get(pid) || { name, qty: 0, revenue: 0 };
        curr.qty += qty;
        curr.revenue += rev;
        counts.set(pid, curr);
      }
    }
    return Array.from(counts.entries())
      .map(([id, data]) => ({ id, ...data }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5);
  }, [invoices, dateBounds, canViewSales]);

  const alertProducts = useMemo(
    () =>
      [...metrics.outOfStockList, ...metrics.lowStockList]
        .sort((a, b) => a.stockQty - b.stockQty)
        .slice(0, 8),
    [metrics.outOfStockList, metrics.lowStockList],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Business Overview"
        description="Live inventory valuation, stock health, purchasing, and net sales metrics."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-0.5 bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 p-0.5 rounded-md">
              {(
                [
                  ['today', 'Today'],
                  ['week', 'This Week'],
                  ['month', 'This Month'],
                  ['year', 'This Year'],
                  ['custom', 'Custom'],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setPreset(val)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    preset === val
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {preset === 'custom' && (
              <div className="flex items-center gap-1.5 text-xs">
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="ui-input-sm w-auto font-mono"
                />
                <span className="text-slate-400 dark:text-slate-500">to</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="ui-input-sm w-auto font-mono"
                />
              </div>
            )}
          </div>
        }
      />

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        <KpiStatCard
          label={canViewFinancials ? 'Total Stock Value (Cost)' : 'Inventory On Hand'}
          value={
            canViewFinancials
              ? formatCurrency(metrics.totalStockValue, currency)
              : `${formatNumber(metrics.totalUnitsOnHand)} units`
          }
          subtext={`${formatNumber(metrics.totalProducts)} active parts`}
          icon={Package}
          onClick={() => onNavigate('products')}
        />

        {canViewSales ? (
          <KpiStatCard
            label="Net Sales This Month"
            value={formatCurrency(metrics.salesThisMonth, currency)}
            subtext={`Today: ${formatCurrency(metrics.salesToday, currency)}`}
            icon={Receipt}
            tone="primary"
            onClick={() => onNavigate('sales')}
          />
        ) : (
          <KpiStatCard
            label="Retail Catalogue Value"
            value={formatCurrency(metrics.totalRetailValue, currency)}
            subtext={`${formatNumber(metrics.totalUnitsOnHand)} total units`}
            icon={Receipt}
            onClick={() => onNavigate('products')}
          />
        )}

        {canViewPurchases ? (
          <KpiStatCard
            label="Purchases This Month"
            value={formatCurrency(metrics.purchaseValueThisMonth, currency)}
            subtext={`${metrics.pendingPOs} pending orders`}
            icon={ClipboardList}
            onClick={() => onNavigate('purchases')}
          />
        ) : (
          <KpiStatCard
            label="Registered Customers"
            value={formatNumber(metrics.totalCustomers)}
            subtext="Active buyer accounts"
            icon={ClipboardList}
            onClick={() => onNavigate('customers')}
          />
        )}

        <KpiStatCard
          label="Low / Out of Stock"
          value={
            <span className="font-mono">
              <span className="text-amber-600 dark:text-amber-400">{metrics.lowStockList.length}</span>
              <span className="text-slate-400 dark:text-slate-600 mx-1">/</span>
              <span className="text-red-600 dark:text-red-400">{metrics.outOfStockList.length}</span>
            </span>
          }
          subtext="Reorder threshold alerts"
          icon={AlertTriangle}
          onClick={() => onNavigate(canViewInventory ? 'inventory' : 'products')}
        />

        <KpiStatCard
          label="Directory Entities"
          value={
            <span className="text-sm font-mono font-semibold text-slate-900 dark:text-slate-100">
              {metrics.totalCategories} cat · {metrics.totalSuppliers} sup
            </span>
          }
          subtext={
            canViewSales
              ? `${formatNumber(metrics.totalCustomers)} customers`
              : 'Active catalog scope'
          }
          icon={Layers}
          onClick={() => onNavigate('categories')}
        />
      </div>

      {/* Receivables / Payables Strip */}
      {(canViewSales || canViewFinancials) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {canViewSales && (
            <div className="ui-card px-5 py-3.5 flex items-center justify-between gap-4">
              <div>
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Outstanding Customer Payments
                </div>
                <div className="text-base font-bold font-mono text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                  {formatCurrency(metrics.outstandingCustomerPayments, currency)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('sales')}
                className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1 shrink-0"
              >
                View Sales <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {canViewFinancials && (
            <div className="ui-card px-5 py-3.5 flex items-center justify-between gap-4">
              <div>
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Outstanding Supplier Payments
                </div>
                <div className="text-base font-bold font-mono text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                  {formatCurrency(metrics.outstandingSupplierPayments, currency)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('purchases')}
                className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1 shrink-0"
              >
                View Purchases <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Charts + Alerts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 ui-card p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {canViewSales && canViewPurchases
                  ? 'Net Sales & Purchase Trends'
                  : canViewSales
                    ? 'Net Sales Trend'
                    : 'Purchase Order Trend'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Calculated from confirmed transactions (net of returns) in the selected period.
              </p>
            </div>
            <TrendingUp className="w-4 h-4 text-slate-400 dark:text-slate-500" />
          </div>

          {chartSeries.length === 0 ? (
            <div className="border border-dashed border-slate-200 dark:border-slate-800 rounded-md">
              <EmptyState
                icon={TrendingUp}
                title="No sales or purchase transactions in this period"
                description="As purchase orders and sales invoices are recorded, real revenue and purchasing trends will populate here automatically."
              />
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.gridStroke} />
                  <XAxis
                    dataKey="date"
                    tick={{ fontSize: 11, fill: chartTheme.axisTickColor }}
                    axisLine={{ stroke: chartTheme.gridStroke }}
                    tickLine={{ stroke: chartTheme.gridStroke }}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: chartTheme.axisTickColor }}
                    axisLine={{ stroke: chartTheme.gridStroke }}
                    tickLine={{ stroke: chartTheme.gridStroke }}
                  />
                  <Tooltip
                    contentStyle={chartTheme.tooltipStyle}
                    labelStyle={chartTheme.tooltipLabelStyle}
                    itemStyle={chartTheme.tooltipItemStyle}
                  />
                  {canViewSales && (
                    <Bar
                      dataKey="sales"
                      name="Sales"
                      fill={chartTheme.primaryBar}
                      radius={[4, 4, 0, 0]}
                    />
                  )}
                  {canViewPurchases && (
                    <Bar
                      dataKey="purchases"
                      name="Purchases"
                      fill={chartTheme.secondaryBar}
                      radius={[4, 4, 0, 0]}
                    />
                  )}
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Low Stock Alerts */}
        <div className="ui-card overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              Low & Out-of-Stock Alerts
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('inventory')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              Manage
            </button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 flex-1 overflow-y-auto max-h-72">
            {alertProducts.length === 0 ? (
              <EmptyState
                icon={Package}
                title={
                  products.length === 0 ? 'No products registered yet' : 'Healthy inventory levels'
                }
                description={
                  products.length === 0
                    ? 'Register spare parts to monitor reorder thresholds.'
                    : 'All active spare parts are above their reorder thresholds.'
                }
              />
            ) : (
              alertProducts.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelectProduct(p.id)}
                  className="w-full text-left px-5 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/60 flex items-center justify-between gap-3 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                      {p.name}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {p.sku}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div
                      className={`text-xs font-mono font-semibold tabular-nums ${
                        p.stockQty <= 0
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {p.stockQty} / {p.reorderLevel}
                    </div>
                    <div className="text-[10px] text-slate-400 dark:text-slate-500">
                      {p.stockQty <= 0 ? 'Out of stock' : 'Reorder'}
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Bottom Row: Recent Inventory Activities + Top Selling Products */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Recent Inventory Activities */}
        <div className="lg:col-span-2 ui-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Recent Inventory Activities
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('inventory')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              Full Ledger
            </button>
          </div>
          {movements.length === 0 ? (
            <EmptyState
              icon={Activity}
              title="No stock movements logged yet"
              description="Register a product with opening stock or record an inventory adjustment."
            />
          ) : (
            <>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-semibold">
                    <tr>
                      <th className="px-4 py-2.5">Product</th>
                      <th className="px-4 py-2.5">Type</th>
                      <th className="px-4 py-2.5 text-right">Qty</th>
                      <th className="px-4 py-2.5">By</th>
                      <th className="px-4 py-2.5">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {movements.slice(0, 8).map((m) => (
                      <tr key={m.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                          {m.productName || m.sku || m.productId}
                        </td>
                        <td className="px-4 py-2.5 capitalize text-slate-600 dark:text-slate-400">
                          {m.movementType.replace(/_/g, ' ')}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right font-mono font-semibold tabular-nums ${
                            m.quantityDelta > 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : m.quantityDelta < 0
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600 dark:text-slate-400">
                          {m.actorName || 'User'}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          {formatDate(m.createdAt, settings?.dateFormat, settings?.timezone)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile card view */}
              <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                {movements.slice(0, 8).map((m) => (
                  <div key={m.id} className="p-4 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                        {m.productName || m.sku || m.productId}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 capitalize">
                        {m.movementType.replace(/_/g, ' ')} · {m.actorName || 'User'}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div
                        className={`font-mono font-semibold tabular-nums ${
                          m.quantityDelta > 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : m.quantityDelta < 0
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta}
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 dark:text-slate-500 tabular-nums">
                        {formatDate(m.createdAt, settings?.dateFormat, settings?.timezone)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Top Selling Products */}
        <div className="ui-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Top-Selling Products
            </h2>
            <Package className="w-4 h-4 text-slate-400 dark:text-slate-500" />
          </div>
          {topSellingProducts.length === 0 ? (
            <EmptyState
              icon={Package}
              title="No invoiced sales yet"
              description="No invoiced sales were recorded in this date range."
            />
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {topSellingProducts.map((tp) => (
                <div
                  key={tp.id}
                  className="px-5 py-3 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {tp.name}
                    </div>
                    <div className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      {tp.qty} units sold
                    </div>
                  </div>
                  <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums shrink-0">
                    {formatCurrency(tp.revenue, currency)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
