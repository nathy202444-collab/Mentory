import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, FileText, Filter, Printer, Shield } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  calculateMarginPercent,
  exportRowsToCsv,
  formatCurrency,
  formatDate,
  formatNumber,
  toDate,
} from '../../lib/formatters';
import {
  computeInvoiceBalanceDue,
  computeInvoiceReturnedTotal,
} from '../../lib/inventoryService';
import { generateAnalyticsReportPdf } from '../../lib/pdfDocuments';
import type {
  AuditLog,
  Category,
  Customer,
  CustomerPayment,
  InventoryMovement,
  Invoice,
  Product,
  PurchaseOrder,
  PurchaseReceipt,
  SalesReturn,
  Supplier,
  SupplierBill,
  SupplierPayment,
} from '../../types/mentory';
import { useToast } from '../ui/Toast';

export type ReportSectionTab =
  | 'inventory'
  | 'sales'
  | 'purchasing'
  | 'valuation'
  | 'gross_profit'
  | 'audit_logs';

interface ReportsAnalyticsViewProps {
  products: Product[];
  categories: Category[];
  suppliers: Supplier[];
  customers: Customer[];
  purchaseOrders: PurchaseOrder[];
  purchaseReceipts: PurchaseReceipt[];
  supplierBills: SupplierBill[];
  supplierPayments: SupplierPayment[];
  invoices: Invoice[];
  customerPayments: CustomerPayment[];
  salesReturns: SalesReturn[];
  movements: InventoryMovement[];
  auditLogs: AuditLog[];
  initialTab?: ReportSectionTab;
}

type DateRangePreset = 'all' | 'month' | '30d' | 'quarter' | 'custom';

export function ReportsAnalyticsView({
  products,
  categories,
  suppliers,
  customers,
  purchaseOrders,
  purchaseReceipts,
  supplierBills,
  invoices,
  salesReturns,
  movements,
  auditLogs,
  initialTab,
}: ReportsAnalyticsViewProps) {
  const { organization, settings, warehouses, can } = useAuth();
  const { notify } = useToast();
  const currency = settings?.currency || 'TZS';

  const canViewFinancials = can('view_financial_reports');
  const canViewSales = can('manage_sales') || canViewFinancials;
  const canViewPurchasing = can('manage_purchases') || canViewFinancials;
  const canViewAuditLogs = can('view_audit_logs');

  const availableTabs = useMemo(() => {
    const list: Array<{ id: ReportSectionTab; label: string }> = [
      { id: 'inventory', label: 'Inventory Analytics' },
    ];
    if (canViewSales) list.push({ id: 'sales', label: 'Sales Analytics' });
    if (canViewPurchasing) list.push({ id: 'purchasing', label: 'Purchasing Analytics' });
    list.push({ id: 'valuation', label: 'Stock Valuation' });
    if (canViewFinancials) list.push({ id: 'gross_profit', label: 'Estimated Gross Profit' });
    if (canViewAuditLogs) list.push({ id: 'audit_logs', label: 'Audit Logs' });
    return list;
  }, [canViewSales, canViewPurchasing, canViewFinancials, canViewAuditLogs]);

  const [activeTab, setActiveTab] = useState<ReportSectionTab>(() => {
    if (initialTab && availableTabs.some((t) => t.id === initialTab)) {
      return initialTab;
    }
    return 'inventory';
  });

  React.useEffect(() => {
    if (initialTab && availableTabs.some((t) => t.id === initialTab)) {
      setActiveTab(initialTab);
    }
  }, [initialTab, availableTabs]);

  React.useEffect(() => {
    if (!availableTabs.some((t) => t.id === activeTab)) {
      setActiveTab(availableTabs[0]?.id || 'inventory');
    }
  }, [availableTabs, activeTab]);

  // Global Report Filters
  const [datePreset, setDatePreset] = useState<DateRangePreset>('all');
  const [customFrom, setCustomFrom] = useState(() => {
    const d = new Date();
    d.setDate(1);
    return d.toISOString().slice(0, 10);
  });
  const [customTo, setCustomTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [categoryFilter, setCategoryFilter] = useState('');
  const [warehouseFilter, setWarehouseFilter] = useState('');

  // Audit log specific filters
  const [auditSearch, setAuditSearch] = useState('');
  const [auditActionFilter, setAuditActionFilter] = useState('all');
  const [auditEntityFilter, setAuditEntityFilter] = useState('all');
  const [auditActorFilter, setAuditActorFilter] = useState('all');

  const [pdfExporting, setPdfExporting] = useState(false);

  const dateBounds = useMemo(() => {
    if (datePreset === 'all') return null;
    const now = new Date();
    const start = new Date(now);
    const end = new Date(now);
    end.setHours(23, 59, 59, 999);

    if (datePreset === 'month') {
      start.setDate(1);
      start.setHours(0, 0, 0, 0);
    } else if (datePreset === '30d') {
      start.setDate(start.getDate() - 30);
      start.setHours(0, 0, 0, 0);
    } else if (datePreset === 'quarter') {
      const qMonth = Math.floor(start.getMonth() / 3) * 3;
      start.setMonth(qMonth, 1);
      start.setHours(0, 0, 0, 0);
    } else if (datePreset === 'custom') {
      const s = new Date(customFrom);
      const e = new Date(customTo);
      if (!Number.isNaN(s.getTime())) start.setTime(s.setHours(0, 0, 0, 0));
      if (!Number.isNaN(e.getTime())) end.setTime(e.setHours(23, 59, 59, 999));
    }
    return { start, end };
  }, [datePreset, customFrom, customTo]);

  const isWithinDateBounds = React.useCallback(
    (rawDate: unknown) => {
      if (!dateBounds) return true;
      const d = toDate(rawDate);
      if (!d) return false;
      return d >= dateBounds.start && d <= dateBounds.end;
    },
    [dateBounds],
  );

  const activeProducts = useMemo(() => {
    return products.filter((p) => {
      if (p.status === 'archived') return false;
      if (categoryFilter && p.categoryId !== categoryFilter) return false;
      return true;
    });
  }, [products, categoryFilter]);

  const getQtyForScope = React.useCallback(
    (p: Product) => {
      if (!warehouseFilter) return Number(p.stockQty || 0);
      if (p.warehouseStocks && typeof p.warehouseStocks[warehouseFilter] === 'number') {
        return Number(p.warehouseStocks[warehouseFilter]);
      }
      return p.defaultWarehouseId === warehouseFilter ? Number(p.stockQty || 0) : 0;
    },
    [warehouseFilter],
  );

  const productCostMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of products) {
      map.set(p.id, Number(p.purchaseCost || 0));
    }
    return map;
  }, [products]);

  const filteredInvoices = useMemo(
    () => invoices.filter((inv) => isWithinDateBounds(inv.createdAt)),
    [invoices, isWithinDateBounds],
  );

  const filteredReturns = useMemo(
    () => salesReturns.filter((r) => isWithinDateBounds(r.createdAt)),
    [salesReturns, isWithinDateBounds],
  );

  const filteredPOs = useMemo(
    () => purchaseOrders.filter((po) => po.status !== 'cancelled' && isWithinDateBounds(po.createdAt)),
    [purchaseOrders, isWithinDateBounds],
  );

  const filteredReceipts = useMemo(
    () => purchaseReceipts.filter((grn) => isWithinDateBounds(grn.createdAt)),
    [purchaseReceipts, isWithinDateBounds],
  );

  // 1. Inventory Analytics Computations
  const inventoryAnalytics = useMemo(() => {
    const totalSkus = activeProducts.length;
    const totalUnits = activeProducts.reduce((s, p) => s + getQtyForScope(p), 0);
    const lowStock = activeProducts.filter((p) => {
      const q = getQtyForScope(p);
      return q > 0 && q <= Number(p.reorderLevel || 0);
    }).length;
    const outOfStock = activeProducts.filter((p) => getQtyForScope(p) <= 0).length;

    const categoryMap = new Map<
      string,
      { category: string; units: number; costValue: number; retailValue: number }
    >();
    for (const p of activeProducts) {
      const q = getQtyForScope(p);
      const catName = p.categoryName || 'Uncategorized';
      const curr = categoryMap.get(catName) || {
        category: catName,
        units: 0,
        costValue: 0,
        retailValue: 0,
      };
      curr.units += q;
      curr.costValue += q * Number(p.purchaseCost || 0);
      curr.retailValue += q * Number(p.sellingPrice || 0);
      categoryMap.set(catName, curr);
    }
    const categoryChart = Array.from(categoryMap.values())
      .sort((a, b) => (canViewFinancials ? b.costValue - a.costValue : b.units - a.units))
      .slice(0, 10);

    const warehouseChart = warehouses
      .filter((w) => !warehouseFilter || w.id === warehouseFilter)
      .map((wh) => {
        let units = 0;
        let costValue = 0;
        for (const p of activeProducts) {
          const q =
            p.warehouseStocks && typeof p.warehouseStocks[wh.id] === 'number'
              ? Number(p.warehouseStocks[wh.id])
              : p.defaultWarehouseId === wh.id
                ? Number(p.stockQty || 0)
                : 0;
          units += q;
          costValue += q * Number(p.purchaseCost || 0);
        }
        return {
          warehouse: wh.code || wh.name,
          units,
          costValue,
        };
      });

    // Slow-moving / non-selling parts in period
    const soldQtyByProduct = new Map<string, number>();
    for (const inv of filteredInvoices) {
      for (const item of inv.items || []) {
        const netQty = Math.max(0, Number(item.quantity || 0) - Number(item.returnedQuantity || 0));
        soldQtyByProduct.set(
          item.productId,
          (soldQtyByProduct.get(item.productId) || 0) + netQty,
        );
      }
    }

    const lastMoveMsByProduct = new Map<string, number>();
    for (const m of movements) {
      const ms = toDate(m.createdAt)?.getTime() || 0;
      const prev = lastMoveMsByProduct.get(m.productId) || 0;
      if (ms > prev) lastMoveMsByProduct.set(m.productId, ms);
    }

    const nowMs = Date.now();
    const slowMovingRows = activeProducts
      .filter((p) => getQtyForScope(p) > 0 && (soldQtyByProduct.get(p.id) || 0) === 0)
      .map((p) => {
        const qty = getQtyForScope(p);
        const lastMs = lastMoveMsByProduct.get(p.id) || toDate(p.createdAt)?.getTime() || nowMs;
        const daysIdle = Math.max(0, Math.floor((nowMs - lastMs) / 86400000));
        return {
          product: p,
          qty,
          daysIdle,
          tiedCostValue: qty * Number(p.purchaseCost || 0),
        };
      })
      .sort((a, b) => b.daysIdle - a.daysIdle || b.tiedCostValue - a.tiedCostValue);

    return {
      totalSkus,
      totalUnits,
      lowStock,
      outOfStock,
      categoryChart,
      warehouseChart,
      slowMovingRows,
    };
  }, [activeProducts, getQtyForScope, canViewFinancials, warehouses, warehouseFilter, filteredInvoices, movements]);

  // 2. Sales Analytics Computations
  const salesAnalytics = useMemo(() => {
    const grossInvoiced = filteredInvoices.reduce((s, i) => s + Number(i.totalAmount || 0), 0);
    const creditedReturns = filteredInvoices.reduce(
      (s, i) => s + computeInvoiceReturnedTotal(i),
      0,
    );
    const netSales = Math.max(0, grossInvoiced - creditedReturns);
    const collected = filteredInvoices.reduce((s, i) => s + Number(i.paidAmount || 0), 0);
    const receivables = filteredInvoices.reduce((s, i) => s + computeInvoiceBalanceDue(i), 0);
    const collectionRate = netSales > 0 ? Math.min(100, (collected / netSales) * 100) : 0;

    const trendMap = new Map<string, { date: string; netSales: number; returns: number }>();
    for (const inv of filteredInvoices) {
      const d = toDate(inv.createdAt);
      if (!d) continue;
      const key = d.toISOString().slice(0, 10);
      const curr = trendMap.get(key) || { date: key, netSales: 0, returns: 0 };
      const ret = computeInvoiceReturnedTotal(inv);
      curr.netSales += Math.max(0, Number(inv.totalAmount || 0) - ret);
      curr.returns += ret;
      trendMap.set(key, curr);
    }
    const trendSeries = Array.from(trendMap.values()).sort((a, b) => a.date.localeCompare(b.date));

    const customerTypeMap = new Map(customers.map((c) => [c.id, c.customerType]));
    const byType = new Map<
      string,
      { type: string; invoiceCount: number; netSales: number; balanceDue: number }
    >();
    for (const inv of filteredInvoices) {
      const cType = (inv.customerId && customerTypeMap.get(inv.customerId)) || 'walk_in';
      const label = cType.replace('_', ' ');
      const curr = byType.get(label) || {
        type: label,
        invoiceCount: 0,
        netSales: 0,
        balanceDue: 0,
      };
      curr.invoiceCount += 1;
      curr.netSales += Math.max(0, Number(inv.totalAmount || 0) - computeInvoiceReturnedTotal(inv));
      curr.balanceDue += computeInvoiceBalanceDue(inv);
      byType.set(label, curr);
    }

    const partMap = new Map<string, { sku: string; name: string; netQty: number; netRevenue: number }>();
    for (const inv of filteredInvoices) {
      for (const item of inv.items || []) {
        const origQty = Math.max(1, Number(item.quantity || 1));
        const netQty = Math.max(0, Number(item.quantity || 0) - Number(item.returnedQuantity || 0));
        if (netQty <= 0) continue;
        const netRev = (netQty / origQty) * Number(item.lineTotal || 0);
        const curr = partMap.get(item.productId) || {
          sku: item.sku || '',
          name: item.productName || item.productId,
          netQty: 0,
          netRevenue: 0,
        };
        curr.netQty += netQty;
        curr.netRevenue += netRev;
        partMap.set(item.productId, curr);
      }
    }
    const topParts = Array.from(partMap.values())
      .sort((a, b) => b.netRevenue - a.netRevenue)
      .slice(0, 20);

    return {
      grossInvoiced,
      creditedReturns,
      netSales,
      collected,
      receivables,
      collectionRate,
      trendSeries,
      customerTypes: Array.from(byType.values()).sort((a, b) => b.netSales - a.netSales),
      topParts,
      returnsCount: filteredReturns.length,
    };
  }, [filteredInvoices, filteredReturns, customers]);

  // 3. Purchasing Analytics Computations
  const purchasingAnalytics = useMemo(() => {
    const totalPoSpend = filteredPOs.reduce((s, p) => s + Number(p.totalAmount || 0), 0);
    const totalOrderedUnits = filteredPOs.reduce(
      (s, po) => s + (po.items || []).reduce((ls, it) => ls + Number(it.quantity || 0), 0),
      0,
    );
    const totalReceivedUnits = filteredPOs.reduce(
      (s, po) =>
        s + (po.items || []).reduce((ls, it) => ls + Number(it.receivedQuantity || 0), 0),
      0,
    );
    const fulfillmentRate =
      totalOrderedUnits > 0 ? Math.min(100, (totalReceivedUnits / totalOrderedUnits) * 100) : 0;

    const unpaidPayables = supplierBills.reduce(
      (s, b) => s + Math.max(0, Number(b.totalAmount || 0) - Number(b.paidAmount || 0)),
      0,
    );

    const spendByDay = new Map<string, { date: string; ordered: number; receivedValue: number }>();
    for (const po of filteredPOs) {
      const d = toDate(po.createdAt);
      if (!d) continue;
      const key = d.toISOString().slice(0, 10);
      const curr = spendByDay.get(key) || { date: key, ordered: 0, receivedValue: 0 };
      curr.ordered += Number(po.totalAmount || 0);
      spendByDay.set(key, curr);
    }
    for (const grn of filteredReceipts) {
      const d = toDate(grn.createdAt);
      if (!d) continue;
      const key = d.toISOString().slice(0, 10);
      const curr = spendByDay.get(key) || { date: key, ordered: 0, receivedValue: 0 };
      curr.receivedValue += (grn.items || []).reduce((s, it) => s + Number(it.lineTotal || 0), 0);
      spendByDay.set(key, curr);
    }

    const supplierStats = new Map<
      string,
      {
        supplierId: string;
        supplierName: string;
        poCount: number;
        orderedUnits: number;
        receivedUnits: number;
        totalSpend: number;
        unpaidBills: number;
        leadDays?: number;
      }
    >();

    const supMeta = new Map(suppliers.map((s) => [s.id, s]));
    for (const po of filteredPOs) {
      const sObj = supMeta.get(po.supplierId);
      const curr = supplierStats.get(po.supplierId) || {
        supplierId: po.supplierId,
        supplierName: po.supplierName || sObj?.name || po.supplierId,
        poCount: 0,
        orderedUnits: 0,
        receivedUnits: 0,
        totalSpend: 0,
        unpaidBills: 0,
        leadDays: sObj?.deliveryLeadDays,
      };
      curr.poCount += 1;
      curr.totalSpend += Number(po.totalAmount || 0);
      curr.orderedUnits += (po.items || []).reduce((s, it) => s + Number(it.quantity || 0), 0);
      curr.receivedUnits += (po.items || []).reduce(
        (s, it) => s + Number(it.receivedQuantity || 0),
        0,
      );
      supplierStats.set(po.supplierId, curr);
    }

    for (const bill of supplierBills) {
      const due = Math.max(0, Number(bill.totalAmount || 0) - Number(bill.paidAmount || 0));
      if (due <= 0) continue;
      const sObj = supMeta.get(bill.supplierId);
      const curr = supplierStats.get(bill.supplierId) || {
        supplierId: bill.supplierId,
        supplierName: sObj?.name || bill.supplierId,
        poCount: 0,
        orderedUnits: 0,
        receivedUnits: 0,
        totalSpend: 0,
        unpaidBills: 0,
        leadDays: sObj?.deliveryLeadDays,
      };
      curr.unpaidBills += due;
      supplierStats.set(bill.supplierId, curr);
    }

    return {
      orderCount: filteredPOs.length,
      receiptCount: filteredReceipts.length,
      totalPoSpend,
      fulfillmentRate,
      unpaidPayables,
      trendSeries: Array.from(spendByDay.values()).sort((a, b) => a.date.localeCompare(b.date)),
      supplierRows: Array.from(supplierStats.values()).sort((a, b) => b.totalSpend - a.totalSpend),
    };
  }, [filteredPOs, filteredReceipts, supplierBills, suppliers]);

  // 4. Stock Valuation Computations
  const valuationData = useMemo(() => {
    const rows = activeProducts
      .map((p) => {
        const qty = getQtyForScope(p);
        const unitCost = Number(p.purchaseCost || 0);
        const unitRetail = Number(p.sellingPrice || 0);
        const costValue = qty * unitCost;
        const retailValue = qty * unitRetail;
        const potentialProfit = retailValue - costValue;
        const marginPct = calculateMarginPercent(unitCost, unitRetail);
        return {
          product: p,
          qty,
          unitCost,
          costValue,
          unitRetail,
          retailValue,
          potentialProfit,
          marginPct,
        };
      })
      .sort((a, b) => (canViewFinancials ? b.costValue - a.costValue : b.retailValue - a.retailValue));

    const totalUnits = rows.reduce((s, r) => s + r.qty, 0);
    const totalCostValue = rows.reduce((s, r) => s + r.costValue, 0);
    const totalRetailValue = rows.reduce((s, r) => s + r.retailValue, 0);
    const totalPotentialProfit = totalRetailValue - totalCostValue;
    const avgMarginPct =
      totalRetailValue > 0 ? ((totalRetailValue - totalCostValue) / totalRetailValue) * 100 : 0;

    return {
      rows,
      totalUnits,
      totalCostValue,
      totalRetailValue,
      totalPotentialProfit,
      avgMarginPct,
    };
  }, [activeProducts, getQtyForScope, canViewFinancials]);

  // 5. Estimated Gross Profit Computations (adjusting COGS for returned quantities!)
  const grossProfitData = useMemo(() => {
    if (!canViewFinancials) {
      return {
        netRevenue: 0,
        netCogs: 0,
        grossProfit: 0,
        marginPct: 0,
        invoiceRows: [],
        chartSeries: [],
      };
    }

    const invoiceRows = filteredInvoices.map((inv) => {
      const returnedTotal = computeInvoiceReturnedTotal(inv);
      const netRevenue = Math.max(0, Number(inv.totalAmount || 0) - returnedTotal);
      let netCogs = 0;
      for (const item of inv.items || []) {
        const netQty = Math.max(0, Number(item.quantity || 0) - Number(item.returnedQuantity || 0));
        const unitCost = Number(item.unitCost ?? productCostMap.get(item.productId) ?? 0);
        netCogs += netQty * unitCost;
      }
      netCogs = Math.round(netCogs * 100) / 100;
      const grossProfit = Math.round((netRevenue - netCogs) * 100) / 100;
      const marginPct = netRevenue > 0 ? (grossProfit / netRevenue) * 100 : 0;
      return {
        invoice: inv,
        netRevenue,
        returnedTotal,
        netCogs,
        grossProfit,
        marginPct,
      };
    });

    const netRevenue = invoiceRows.reduce((s, r) => s + r.netRevenue, 0);
    const netCogs = invoiceRows.reduce((s, r) => s + r.netCogs, 0);
    const grossProfit = netRevenue - netCogs;
    const marginPct = netRevenue > 0 ? (grossProfit / netRevenue) * 100 : 0;

    const byDay = new Map<string, { date: string; netRevenue: number; netCogs: number; grossProfit: number }>();
    for (const r of invoiceRows) {
      const d = toDate(r.invoice.createdAt);
      if (!d) continue;
      const key = d.toISOString().slice(0, 10);
      const curr = byDay.get(key) || { date: key, netRevenue: 0, netCogs: 0, grossProfit: 0 };
      curr.netRevenue += r.netRevenue;
      curr.netCogs += r.netCogs;
      curr.grossProfit += r.grossProfit;
      byDay.set(key, curr);
    }

    return {
      netRevenue,
      netCogs,
      grossProfit,
      marginPct,
      invoiceRows,
      chartSeries: Array.from(byDay.values()).sort((a, b) => a.date.localeCompare(b.date)),
    };
  }, [filteredInvoices, productCostMap, canViewFinancials]);

  // 6. Audit Logs Filtering
  const auditOptions = useMemo(() => {
    const actions = Array.from(new Set(auditLogs.map((l) => l.action))).sort();
    const entities = Array.from(new Set(auditLogs.map((l) => l.entityType))).sort();
    const actors = Array.from(
      new Set(auditLogs.map((l) => l.actorName || l.actorUid).filter(Boolean)),
    ).sort();
    return { actions, entities, actors };
  }, [auditLogs]);

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((log) => {
      if (!isWithinDateBounds(log.createdAt)) return false;
      if (auditActionFilter !== 'all' && log.action !== auditActionFilter) return false;
      if (auditEntityFilter !== 'all' && log.entityType !== auditEntityFilter) return false;
      const actor = log.actorName || log.actorUid;
      if (auditActorFilter !== 'all' && actor !== auditActorFilter) return false;
      if (!q) return true;
      return (
        log.summary.toLowerCase().includes(q) ||
        log.action.toLowerCase().includes(q) ||
        log.entityId.toLowerCase().includes(q) ||
        actor.toLowerCase().includes(q)
      );
    });
  }, [auditLogs, isWithinDateBounds, auditActionFilter, auditEntityFilter, auditActorFilter, auditSearch]);

  const activeScopeSubtitle = useMemo(() => {
    const wh = warehouses.find((w) => w.id === warehouseFilter);
    const cat = categories.find((c) => c.id === categoryFilter);
    const parts = [
      datePreset === 'all'
        ? 'Period: All Time'
        : datePreset === 'custom'
          ? `Period: ${customFrom} to ${customTo}`
          : `Period: ${datePreset.toUpperCase()}`,
      cat ? `Category: ${cat.name}` : 'All Categories',
      wh ? `Warehouse: ${wh.code}` : 'All Warehouses',
    ];
    return parts.join(' · ');
  }, [datePreset, customFrom, customTo, categoryFilter, warehouseFilter, categories, warehouses]);

  const handleExportCsv = () => {
    if (activeTab === 'inventory') {
      exportRowsToCsv(
        'mentory-inventory-analytics.csv',
        canViewFinancials
          ? ['SKU', 'Part Name', 'Category', 'On Hand', 'Reorder Level', 'Days Without Sale', 'Tied Cost Value']
          : ['SKU', 'Part Name', 'Category', 'On Hand', 'Reorder Level', 'Days Without Sale'],
        inventoryAnalytics.slowMovingRows.map((r) =>
          canViewFinancials
            ? [
                r.product.sku,
                r.product.name,
                r.product.categoryName || '',
                r.qty,
                r.product.reorderLevel,
                r.daysIdle,
                r.tiedCostValue,
              ]
            : [
                r.product.sku,
                r.product.name,
                r.product.categoryName || '',
                r.qty,
                r.product.reorderLevel,
                r.daysIdle,
              ],
        ),
      );
    } else if (activeTab === 'sales') {
      exportRowsToCsv(
        'mentory-sales-analytics.csv',
        ['SKU', 'Part Name', 'Net Units Sold', 'Net Sales Revenue'],
        salesAnalytics.topParts.map((p) => [p.sku, p.name, p.netQty, Math.round(p.netRevenue * 100) / 100]),
      );
    } else if (activeTab === 'purchasing') {
      exportRowsToCsv(
        'mentory-purchasing-analytics.csv',
        canViewFinancials
          ? ['Supplier', 'Orders', 'Ordered Units', 'Received Units', 'Fulfillment %', 'Total PO Spend', 'Unpaid Bills']
          : ['Supplier', 'Orders', 'Ordered Units', 'Received Units', 'Fulfillment %', 'Total PO Spend'],
        purchasingAnalytics.supplierRows.map((s) => {
          const pct = s.orderedUnits > 0 ? ((s.receivedUnits / s.orderedUnits) * 100).toFixed(1) : '0.0';
          return canViewFinancials
            ? [s.supplierName, s.poCount, s.orderedUnits, s.receivedUnits, `${pct}%`, s.totalSpend, s.unpaidBills]
            : [s.supplierName, s.poCount, s.orderedUnits, s.receivedUnits, `${pct}%`, s.totalSpend];
        }),
      );
    } else if (activeTab === 'valuation') {
      exportRowsToCsv(
        'mentory-stock-valuation.csv',
        canViewFinancials
          ? ['SKU', 'Product Code', 'Name', 'Category', 'Qty', 'Unit Cost', 'Cost Value', 'Selling Price', 'Retail Value', 'Potential Profit', 'Margin %']
          : ['SKU', 'Product Code', 'Name', 'Category', 'Qty', 'Selling Price', 'Retail Value'],
        valuationData.rows.map((r) =>
          canViewFinancials
            ? [
                r.product.sku,
                r.product.productCode,
                r.product.name,
                r.product.categoryName || '',
                r.qty,
                r.unitCost,
                r.costValue,
                r.unitRetail,
                r.retailValue,
                r.potentialProfit,
                r.marginPct.toFixed(1),
              ]
            : [
                r.product.sku,
                r.product.productCode,
                r.product.name,
                r.product.categoryName || '',
                r.qty,
                r.unitRetail,
                r.retailValue,
              ],
        ),
      );
    } else if (activeTab === 'gross_profit') {
      exportRowsToCsv(
        'mentory-estimated-gross-profit.csv',
        ['Invoice #', 'Customer', 'Date', 'Net Sales', 'Returned', 'Net COGS', 'Est. Gross Profit', 'Margin %'],
        grossProfitData.invoiceRows.map((r) => [
          r.invoice.invoiceNumber,
          r.invoice.customerName,
          formatDate(r.invoice.createdAt, settings?.dateFormat, settings?.timezone),
          r.netRevenue,
          r.returnedTotal,
          r.netCogs,
          r.grossProfit,
          r.marginPct.toFixed(1),
        ]),
      );
    } else if (activeTab === 'audit_logs') {
      exportRowsToCsv(
        'mentory-audit-logs.csv',
        ['Timestamp', 'Actor', 'Action', 'Entity Type', 'Entity ID', 'Summary'],
        filteredAuditLogs.map((l) => [
          formatDate(l.createdAt, settings?.dateFormat, settings?.timezone, true),
          l.actorName || l.actorUid,
          l.action,
          l.entityType,
          l.entityId,
          l.summary,
        ]),
      );
    }
    notify('Report exported to CSV.', 'success');
  };

  const handleExportPdf = async () => {
    setPdfExporting(true);
    try {
      const todayStr = formatDate(new Date(), settings?.dateFormat, settings?.timezone);
      if (activeTab === 'inventory') {
        await generateAnalyticsReportPdf({
          organization,
          payload: {
            title: 'INVENTORY ANALYTICS & SLOW-MOVING STOCK',
            subtitle: activeScopeSubtitle,
            generatedDate: todayStr,
            kpis: [
              { label: 'Active SKUs', value: formatNumber(inventoryAnalytics.totalSkus) },
              { label: 'Total Units On Hand', value: formatNumber(inventoryAnalytics.totalUnits) },
              {
                label: 'Low / Out of Stock',
                value: `${inventoryAnalytics.lowStock} / ${inventoryAnalytics.outOfStock}`,
              },
              {
                label: 'Slow-Moving SKUs',
                value: formatNumber(inventoryAnalytics.slowMovingRows.length),
              },
            ],
            columns: canViewFinancials
              ? [
                  { header: 'SKU', widthPercent: 18 },
                  { header: 'Spare Part', widthPercent: 32 },
                  { header: 'Category', widthPercent: 18 },
                  { header: 'On Hand', widthPercent: 9, align: 'right' },
                  { header: 'Idle Days', widthPercent: 9, align: 'right' },
                  { header: 'Tied Cost', widthPercent: 14, align: 'right' },
                ]
              : [
                  { header: 'SKU', widthPercent: 20 },
                  { header: 'Spare Part', widthPercent: 40 },
                  { header: 'Category', widthPercent: 20 },
                  { header: 'On Hand', widthPercent: 10, align: 'right' },
                  { header: 'Idle Days', widthPercent: 10, align: 'right' },
                ],
            rows: inventoryAnalytics.slowMovingRows.slice(0, 120).map((r) =>
              canViewFinancials
                ? [
                    r.product.sku,
                    r.product.name,
                    r.product.categoryName || '—',
                    r.qty,
                    r.daysIdle,
                    formatCurrency(r.tiedCostValue, currency),
                  ]
                : [r.product.sku, r.product.name, r.product.categoryName || '—', r.qty, r.daysIdle],
            ),
            filename: 'mentory-inventory-analytics',
          },
        });
      } else if (activeTab === 'sales') {
        await generateAnalyticsReportPdf({
          organization,
          payload: {
            title: 'SALES ANALYTICS REPORT',
            subtitle: activeScopeSubtitle,
            generatedDate: todayStr,
            kpis: [
              { label: 'Gross Invoiced', value: formatCurrency(salesAnalytics.grossInvoiced, currency) },
              { label: 'Credited Returns', value: formatCurrency(salesAnalytics.creditedReturns, currency) },
              { label: 'Net Sales', value: formatCurrency(salesAnalytics.netSales, currency) },
              { label: 'Collection Rate', value: `${salesAnalytics.collectionRate.toFixed(1)}%` },
            ],
            columns: [
              { header: 'SKU', widthPercent: 22 },
              { header: 'Spare Part', widthPercent: 44 },
              { header: 'Net Units Sold', widthPercent: 14, align: 'right' },
              { header: 'Net Sales Revenue', widthPercent: 20, align: 'right' },
            ],
            rows: salesAnalytics.topParts.map((p) => [
              p.sku || '—',
              p.name,
              p.netQty,
              formatCurrency(p.netRevenue, currency),
            ]),
            filename: 'mentory-sales-analytics',
          },
        });
      } else if (activeTab === 'purchasing') {
        await generateAnalyticsReportPdf({
          organization,
          payload: {
            title: 'PURCHASING & SUPPLIER ANALYTICS',
            subtitle: activeScopeSubtitle,
            generatedDate: todayStr,
            kpis: [
              { label: 'Purchase Orders', value: formatNumber(purchasingAnalytics.orderCount) },
              { label: 'Total PO Spend', value: formatCurrency(purchasingAnalytics.totalPoSpend, currency) },
              { label: 'Unit Fulfillment', value: `${purchasingAnalytics.fulfillmentRate.toFixed(1)}%` },
              {
                label: canViewFinancials ? 'Unpaid Bills' : 'GRN Receipts',
                value: canViewFinancials
                  ? formatCurrency(purchasingAnalytics.unpaidPayables, currency)
                  : formatNumber(purchasingAnalytics.receiptCount),
              },
            ],
            columns: [
              { header: 'Supplier', widthPercent: 32 },
              { header: 'Orders', widthPercent: 10, align: 'right' },
              { header: 'Ordered', widthPercent: 12, align: 'right' },
              { header: 'Received', widthPercent: 12, align: 'right' },
              { header: 'Total Spend', widthPercent: 17, align: 'right' },
              { header: canViewFinancials ? 'Unpaid Bills' : 'Lead Days', widthPercent: 17, align: 'right' },
            ],
            rows: purchasingAnalytics.supplierRows.map((s) => [
              s.supplierName,
              s.poCount,
              s.orderedUnits,
              s.receivedUnits,
              formatCurrency(s.totalSpend, currency),
              canViewFinancials ? formatCurrency(s.unpaidBills, currency) : `${s.leadDays ?? '—'}d`,
            ]),
            filename: 'mentory-purchasing-analytics',
          },
        });
      } else if (activeTab === 'valuation') {
        await generateAnalyticsReportPdf({
          organization,
          payload: {
            title: 'INVENTORY STOCK VALUATION REPORT',
            subtitle: activeScopeSubtitle,
            generatedDate: todayStr,
            kpis: canViewFinancials
              ? [
                  { label: 'Total Cost Value', value: formatCurrency(valuationData.totalCostValue, currency) },
                  { label: 'Total Retail Value', value: formatCurrency(valuationData.totalRetailValue, currency) },
                  {
                    label: 'Potential Gross Profit',
                    value: formatCurrency(valuationData.totalPotentialProfit, currency),
                  },
                  { label: 'Avg Retail Margin', value: `${valuationData.avgMarginPct.toFixed(1)}%` },
                ]
              : [
                  { label: 'Active SKUs', value: formatNumber(valuationData.rows.length) },
                  { label: 'Total Units', value: formatNumber(valuationData.totalUnits) },
                  { label: 'Total Retail Value', value: formatCurrency(valuationData.totalRetailValue, currency) },
                ],
            columns: canViewFinancials
              ? [
                  { header: 'SKU', widthPercent: 15 },
                  { header: 'Spare Part', widthPercent: 27 },
                  { header: 'Category', widthPercent: 14 },
                  { header: 'Qty', widthPercent: 7, align: 'right' },
                  { header: 'Cost Value', widthPercent: 13, align: 'right' },
                  { header: 'Retail Value', widthPercent: 13, align: 'right' },
                  { header: 'Margin', widthPercent: 11, align: 'right' },
                ]
              : [
                  { header: 'SKU', widthPercent: 18 },
                  { header: 'Spare Part', widthPercent: 34 },
                  { header: 'Category', widthPercent: 18 },
                  { header: 'Qty', widthPercent: 10, align: 'right' },
                  { header: 'Retail Value', widthPercent: 20, align: 'right' },
                ],
            rows: valuationData.rows.map((r) =>
              canViewFinancials
                ? [
                    r.product.sku,
                    r.product.name,
                    r.product.categoryName || '—',
                    r.qty,
                    formatCurrency(r.costValue, currency),
                    formatCurrency(r.retailValue, currency),
                    `${r.marginPct.toFixed(1)}%`,
                  ]
                : [
                    r.product.sku,
                    r.product.name,
                    r.product.categoryName || '—',
                    r.qty,
                    formatCurrency(r.retailValue, currency),
                  ],
            ),
            filename: 'mentory-stock-valuation',
          },
        });
      } else if (activeTab === 'gross_profit' && canViewFinancials) {
        await generateAnalyticsReportPdf({
          organization,
          payload: {
            title: 'ESTIMATED GROSS PROFIT REPORT',
            subtitle: activeScopeSubtitle,
            generatedDate: todayStr,
            kpis: [
              { label: 'Net Sales (ex-returns)', value: formatCurrency(grossProfitData.netRevenue, currency) },
              { label: 'Net COGS', value: formatCurrency(grossProfitData.netCogs, currency) },
              { label: 'Est. Gross Profit', value: formatCurrency(grossProfitData.grossProfit, currency) },
              { label: 'Gross Margin', value: `${grossProfitData.marginPct.toFixed(1)}%` },
            ],
            columns: [
              { header: 'Invoice #', widthPercent: 15 },
              { header: 'Customer', widthPercent: 24 },
              { header: 'Date', widthPercent: 13 },
              { header: 'Net Revenue', widthPercent: 13, align: 'right' },
              { header: 'Net COGS', widthPercent: 13, align: 'right' },
              { header: 'Est. Profit', widthPercent: 13, align: 'right' },
              { header: 'Margin', widthPercent: 9, align: 'right' },
            ],
            rows: grossProfitData.invoiceRows.map((r) => [
              r.invoice.invoiceNumber,
              r.invoice.customerName,
              formatDate(r.invoice.createdAt, settings?.dateFormat, settings?.timezone),
              formatCurrency(r.netRevenue, currency),
              formatCurrency(r.netCogs, currency),
              formatCurrency(r.grossProfit, currency),
              `${r.marginPct.toFixed(1)}%`,
            ]),
            filename: 'mentory-estimated-gross-profit',
          },
        });
      } else if (activeTab === 'audit_logs' && canViewAuditLogs) {
        await generateAnalyticsReportPdf({
          organization,
          payload: {
            title: 'WORKSPACE AUDIT TRAIL REPORT',
            subtitle: activeScopeSubtitle,
            generatedDate: todayStr,
            kpis: [
              { label: 'Matching Log Entries', value: formatNumber(filteredAuditLogs.length) },
              { label: 'Unique Actions', value: formatNumber(auditOptions.actions.length) },
              { label: 'Active Actors', value: formatNumber(auditOptions.actors.length) },
            ],
            columns: [
              { header: 'Timestamp', widthPercent: 17 },
              { header: 'Actor', widthPercent: 16 },
              { header: 'Action', widthPercent: 21 },
              { header: 'Entity', widthPercent: 12 },
              { header: 'Summary', widthPercent: 34 },
            ],
            rows: filteredAuditLogs.slice(0, 150).map((l) => [
              formatDate(l.createdAt, settings?.dateFormat, settings?.timezone, true),
              l.actorName || l.actorUid,
              l.action,
              l.entityType,
              l.summary,
            ]),
            filename: 'mentory-audit-logs',
          },
        });
      }
      notify('PDF report downloaded with your Supabase business logo.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to generate PDF report.', 'error');
    } finally {
      setPdfExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Reports, Analytics & Audit Logs</h1>
          <p className="text-sm text-slate-500">
            Real-time inventory analytics, sales & purchasing performance, stock valuation, gross profit, and compliance logs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            disabled={pdfExporting}
            onClick={() => void handleExportPdf()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <FileText className="w-3.5 h-3.5" />
            {pdfExporting ? 'Generating PDF...' : 'Download PDF Report'}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            Print
          </button>
        </div>
      </div>

      {/* Tabs + Global Multi-Criteria Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-3 no-print">
        <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-md w-fit max-w-full overflow-x-auto">
          {availableTabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                activeTab === t.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-xs">
          <span className="inline-flex items-center gap-1 font-medium text-slate-600 mr-1">
            <Filter className="w-3.5 h-3.5 text-slate-400" />
            Filters:
          </span>

          <select
            value={datePreset}
            onChange={(e) => setDatePreset(e.target.value as DateRangePreset)}
            className="px-2.5 py-1.5 border border-slate-200 rounded-md bg-white"
          >
            <option value="all">All Time</option>
            <option value="month">This Month</option>
            <option value="30d">Last 30 Days</option>
            <option value="quarter">This Quarter</option>
            <option value="custom">Custom Range</option>
          </select>

          {datePreset === 'custom' && (
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="px-2 py-1 border border-slate-200 rounded-md bg-white font-mono"
              />
              <span className="text-slate-400">to</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="px-2 py-1 border border-slate-200 rounded-md bg-white font-mono"
              />
            </div>
          )}

          {(activeTab === 'inventory' || activeTab === 'valuation') && (
            <>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-md bg-white"
              >
                <option value="">All Categories</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>

              <select
                value={warehouseFilter}
                onChange={(e) => setWarehouseFilter(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-md bg-white"
              >
                <option value="">All Warehouses</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {w.name}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>
      </div>

      {/* TAB 1: INVENTORY ANALYTICS */}
      {activeTab === 'inventory' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Active Spare Parts (SKUs)</div>
              <div className="text-lg font-bold font-mono text-slate-900 mt-1 tabular-nums">
                {formatNumber(inventoryAnalytics.totalSkus)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {formatNumber(inventoryAnalytics.totalUnits)} total units in scope
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Reorder Threshold Health</div>
              <div className="text-lg font-bold font-mono text-amber-700 mt-1 tabular-nums">
                {inventoryAnalytics.lowStock} Low ·{' '}
                <span className="text-red-700">{inventoryAnalytics.outOfStock} Out</span>
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Parts requiring restock attention
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Slow-Moving SKUs (0 Sales)</div>
              <div className="text-lg font-bold font-mono text-slate-900 mt-1 tabular-nums">
                {formatNumber(inventoryAnalytics.slowMovingRows.length)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                In stock with zero sales in period
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">
                {canViewFinancials ? 'Total Stock Cost Value' : 'Active Warehouses'}
              </div>
              <div className="text-lg font-bold font-mono text-slate-900 mt-1 tabular-nums">
                {canViewFinancials
                  ? formatCurrency(valuationData.totalCostValue, currency)
                  : formatNumber(warehouses.filter((w) => w.isActive).length)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {canViewFinancials
                  ? `Retail value: ${formatCurrency(valuationData.totalRetailValue, currency)}`
                  : 'Stocking locations tracked'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">
                {canViewFinancials ? 'Stock Cost Value by Category' : 'Stock Units by Category'}
              </h2>
              {inventoryAnalytics.categoryChart.length === 0 ? (
                <div className="h-64 flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-200 rounded">
                  No category inventory data available.
                </div>
              ) : (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={inventoryAnalytics.categoryChart}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="category" tick={{ fontSize: 10, fill: '#64748B' }} />
                      <YAxis tick={{ fontSize: 10, fill: '#64748B' }} />
                      <Tooltip />
                      <Bar
                        dataKey={canViewFinancials ? 'costValue' : 'units'}
                        name={canViewFinancials ? `Cost Value (${currency})` : 'Units'}
                        fill="#1D4ED8"
                        radius={[3, 3, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">
                Warehouse Stock Distribution
              </h2>
              {inventoryAnalytics.warehouseChart.length === 0 ? (
                <div className="h-64 flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-200 rounded">
                  No warehouse distribution data available.
                </div>
              ) : (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={inventoryAnalytics.warehouseChart}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="warehouse" tick={{ fontSize: 11, fill: '#64748B' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                      <Tooltip />
                      <Bar dataKey="units" name="Units On Hand" fill="#0F172A" radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Slow-Moving / Zero-Sale Spare Parts
                </h2>
                <p className="text-xs text-slate-500">
                  Parts holding positive stock with zero net invoiced sales during the selected period.
                </p>
              </div>
              <span className="text-xs font-mono text-slate-500 tabular-nums">
                {inventoryAnalytics.slowMovingRows.length} part(s)
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="px-4 py-2.5">SKU</th>
                    <th className="px-4 py-2.5">Spare Part</th>
                    <th className="px-4 py-2.5">Category</th>
                    <th className="px-4 py-2.5 text-right">On Hand</th>
                    <th className="px-4 py-2.5 text-right">Days Idle</th>
                    {canViewFinancials && <th className="px-4 py-2.5 text-right">Tied Cost Value</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {inventoryAnalytics.slowMovingRows.length === 0 ? (
                    <tr>
                      <td colSpan={canViewFinancials ? 6 : 5} className="px-6 py-8 text-center text-slate-500">
                        All stocked spare parts recorded sales in this period.
                      </td>
                    </tr>
                  ) : (
                    inventoryAnalytics.slowMovingRows.slice(0, 50).map((row) => (
                      <tr key={row.product.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-mono text-slate-700">{row.product.sku}</td>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{row.product.name}</td>
                        <td className="px-4 py-2.5 text-slate-600">{row.product.categoryName || '—'}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">{row.qty}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-amber-700">
                          {row.daysIdle}d
                        </td>
                        {canViewFinancials && (
                          <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">
                            {formatCurrency(row.tiedCostValue, currency)}
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: SALES ANALYTICS */}
      {activeTab === 'sales' && canViewSales && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Net Sales (ex-returns)</div>
              <div className="text-lg font-bold font-mono text-slate-900 mt-1 tabular-nums">
                {formatCurrency(salesAnalytics.netSales, currency)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Gross: {formatCurrency(salesAnalytics.grossInvoiced, currency)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Credited Sales Returns</div>
              <div className="text-lg font-bold font-mono text-red-700 mt-1 tabular-nums">
                {formatCurrency(salesAnalytics.creditedReturns, currency)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {salesAnalytics.returnsCount} credit note(s)
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Collected Cash / Payments</div>
              <div className="text-lg font-bold font-mono text-emerald-700 mt-1 tabular-nums">
                {formatCurrency(salesAnalytics.collected, currency)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Collection rate: {salesAnalytics.collectionRate.toFixed(1)}%
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Open Receivables</div>
              <div className="text-lg font-bold font-mono text-amber-700 mt-1 tabular-nums">
                {formatCurrency(salesAnalytics.receivables, currency)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {filteredInvoices.length} invoice(s) in range
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">
                Net Sales vs Credited Returns Trend
              </h2>
              {salesAnalytics.trendSeries.length === 0 ? (
                <div className="h-64 flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-200 rounded">
                  No sales invoices recorded in this period.
                </div>
              ) : (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={salesAnalytics.trendSeries}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748B' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                      <Tooltip />
                      <Legend />
                      <Bar dataKey="netSales" name="Net Sales" fill="#1D4ED8" radius={[3, 3, 0, 0]} />
                      <Bar dataKey="returns" name="Returns" fill="#DC2626" radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-slate-900">Revenue by Customer Segment</h2>
              </div>
              <div className="divide-y divide-slate-100">
                {salesAnalytics.customerTypes.length === 0 ? (
                  <div className="p-6 text-xs text-slate-500 text-center">No customer sales yet.</div>
                ) : (
                  salesAnalytics.customerTypes.map((seg) => (
                    <div key={seg.type} className="px-5 py-3 flex items-center justify-between text-xs">
                      <div>
                        <div className="font-semibold text-slate-900 capitalize">{seg.type}</div>
                        <div className="text-slate-500">{seg.invoiceCount} invoice(s)</div>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <div className="font-semibold text-slate-900">
                          {formatCurrency(seg.netSales, currency)}
                        </div>
                        <div className="text-[11px] text-amber-700">
                          Due: {formatCurrency(seg.balanceDue, currency)}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">Top-Selling Spare Parts</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="px-4 py-2.5">SKU</th>
                    <th className="px-4 py-2.5">Spare Part</th>
                    <th className="px-4 py-2.5 text-right">Net Units Sold</th>
                    <th className="px-4 py-2.5 text-right">Net Revenue</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {salesAnalytics.topParts.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-6 py-8 text-center text-slate-500">
                        No part sales recorded in this period.
                      </td>
                    </tr>
                  ) : (
                    salesAnalytics.topParts.map((part) => (
                      <tr key={part.sku || part.name} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-mono text-slate-700">{part.sku || '—'}</td>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{part.name}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">{part.netQty}</td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">
                          {formatCurrency(part.netRevenue, currency)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: PURCHASING ANALYTICS */}
      {activeTab === 'purchasing' && canViewPurchasing && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Purchase Orders</div>
              <div className="text-lg font-bold font-mono text-slate-900 mt-1 tabular-nums">
                {formatNumber(purchasingAnalytics.orderCount)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {purchasingAnalytics.receiptCount} GRN receipt(s)
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Total PO Spend</div>
              <div className="text-lg font-bold font-mono text-slate-900 mt-1 tabular-nums">
                {formatCurrency(purchasingAnalytics.totalPoSpend, currency)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Order Fulfillment Rate</div>
              <div className="text-lg font-bold font-mono text-emerald-700 mt-1 tabular-nums">
                {purchasingAnalytics.fulfillmentRate.toFixed(1)}%
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Received vs ordered units
              </div>
            </div>
            {canViewFinancials && (
              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <div className="text-xs text-slate-500">Unpaid Supplier Bills</div>
                <div className="text-lg font-bold font-mono text-amber-700 mt-1 tabular-nums">
                  {formatCurrency(purchasingAnalytics.unpaidPayables, currency)}
                </div>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Purchasing Spend vs Goods Received Value
            </h2>
            {purchasingAnalytics.trendSeries.length === 0 ? (
              <div className="h-64 flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-200 rounded">
                No purchase orders or goods receipts in this period.
              </div>
            ) : (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={purchasingAnalytics.trendSeries}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748B' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="ordered" name="PO Ordered" fill="#0F172A" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="receivedValue" name="GRN Received" fill="#1D4ED8" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">
                Supplier Spend & Fulfillment Summary
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="px-4 py-2.5">Supplier</th>
                    <th className="px-4 py-2.5 text-right">POs</th>
                    <th className="px-4 py-2.5 text-right">Ordered</th>
                    <th className="px-4 py-2.5 text-right">Received</th>
                    <th className="px-4 py-2.5 text-right">Fulfillment</th>
                    <th className="px-4 py-2.5 text-right">Total Spend</th>
                    {canViewFinancials && <th className="px-4 py-2.5 text-right">Unpaid Bills</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {purchasingAnalytics.supplierRows.length === 0 ? (
                    <tr>
                      <td colSpan={canViewFinancials ? 7 : 6} className="px-6 py-8 text-center text-slate-500">
                        No supplier purchasing records yet.
                      </td>
                    </tr>
                  ) : (
                    purchasingAnalytics.supplierRows.map((row) => {
                      const pct =
                        row.orderedUnits > 0 ? (row.receivedUnits / row.orderedUnits) * 100 : 0;
                      return (
                        <tr key={row.supplierId} className="hover:bg-slate-50">
                          <td className="px-4 py-2.5 font-medium text-slate-900">{row.supplierName}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">{row.poCount}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">{row.orderedUnits}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">{row.receivedUnits}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">{pct.toFixed(1)}%</td>
                          <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">
                            {formatCurrency(row.totalSpend, currency)}
                          </td>
                          {canViewFinancials && (
                            <td className="px-4 py-2.5 text-right font-mono text-amber-700 tabular-nums">
                              {formatCurrency(row.unpaidBills, currency)}
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: STOCK VALUATION */}
      {activeTab === 'valuation' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Total Units in Scope</div>
              <div className="text-lg font-bold font-mono text-slate-900 mt-1 tabular-nums">
                {formatNumber(valuationData.totalUnits)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Across {valuationData.rows.length} SKU(s)
              </div>
            </div>
            {canViewFinancials && (
              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <div className="text-xs text-slate-500">Inventory Asset Value (Cost)</div>
                <div className="text-lg font-bold font-mono text-slate-900 mt-1 tabular-nums">
                  {formatCurrency(valuationData.totalCostValue, currency)}
                </div>
              </div>
            )}
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Potential Retail Value</div>
              <div className="text-lg font-bold font-mono text-blue-700 mt-1 tabular-nums">
                {formatCurrency(valuationData.totalRetailValue, currency)}
              </div>
            </div>
            {canViewFinancials && (
              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <div className="text-xs text-slate-500">Potential Gross Profit</div>
                <div className="text-lg font-bold font-mono text-emerald-700 mt-1 tabular-nums">
                  {formatCurrency(valuationData.totalPotentialProfit, currency)}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Avg retail margin: {valuationData.avgMarginPct.toFixed(1)}%
                </div>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="px-4 py-2.5">SKU</th>
                    <th className="px-4 py-2.5">Spare Part</th>
                    <th className="px-4 py-2.5">Category</th>
                    <th className="px-4 py-2.5 text-right">Qty</th>
                    {canViewFinancials && <th className="px-4 py-2.5 text-right">Unit Cost</th>}
                    {canViewFinancials && <th className="px-4 py-2.5 text-right">Cost Value</th>}
                    <th className="px-4 py-2.5 text-right">Selling Price</th>
                    <th className="px-4 py-2.5 text-right">Retail Value</th>
                    {canViewFinancials && <th className="px-4 py-2.5 text-right">Margin %</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {valuationData.rows.length === 0 ? (
                    <tr>
                      <td colSpan={canViewFinancials ? 9 : 6} className="px-6 py-8 text-center text-slate-500">
                        No spare parts match your filter criteria.
                      </td>
                    </tr>
                  ) : (
                    valuationData.rows.map((r) => (
                      <tr key={r.product.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-mono text-slate-700">{r.product.sku}</td>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{r.product.name}</td>
                        <td className="px-4 py-2.5 text-slate-600">{r.product.categoryName || '—'}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">{r.qty}</td>
                        {canViewFinancials && (
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                            {formatCurrency(r.unitCost, currency)}
                          </td>
                        )}
                        {canViewFinancials && (
                          <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">
                            {formatCurrency(r.costValue, currency)}
                          </td>
                        )}
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatCurrency(r.unitRetail, currency)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold text-blue-700 tabular-nums">
                          {formatCurrency(r.retailValue, currency)}
                        </td>
                        {canViewFinancials && (
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                            {r.marginPct.toFixed(1)}%
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: ESTIMATED GROSS PROFIT */}
      {activeTab === 'gross_profit' && canViewFinancials && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Net Sales Revenue</div>
              <div className="text-lg font-bold font-mono text-slate-900 mt-1 tabular-nums">
                {formatCurrency(grossProfitData.netRevenue, currency)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                After deducting credited returns
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Net COGS (Cost Basis)</div>
              <div className="text-lg font-bold font-mono text-slate-700 mt-1 tabular-nums">
                {formatCurrency(grossProfitData.netCogs, currency)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Adjusted for returned quantities
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Estimated Gross Profit</div>
              <div
                className={`text-lg font-bold font-mono mt-1 tabular-nums ${
                  grossProfitData.grossProfit >= 0 ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {formatCurrency(grossProfitData.grossProfit, currency)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Estimated Gross Margin</div>
              <div className="text-lg font-bold font-mono text-blue-700 mt-1 tabular-nums">
                {grossProfitData.marginPct.toFixed(1)}%
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Net Revenue vs Net COGS & Estimated Gross Profit
            </h2>
            {grossProfitData.chartSeries.length === 0 ? (
              <div className="h-64 flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-200 rounded">
                No sales invoices recorded in this period.
              </div>
            ) : (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={grossProfitData.chartSeries}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748B' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="netRevenue" name="Net Revenue" fill="#1D4ED8" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="netCogs" name="Net COGS" fill="#64748B" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="grossProfit" name="Est. Gross Profit" fill="#059669" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="px-4 py-2.5">Invoice #</th>
                    <th className="px-4 py-2.5">Customer</th>
                    <th className="px-4 py-2.5">Date</th>
                    <th className="px-4 py-2.5 text-right">Net Revenue</th>
                    <th className="px-4 py-2.5 text-right">Net COGS</th>
                    <th className="px-4 py-2.5 text-right">Est. Gross Profit</th>
                    <th className="px-4 py-2.5 text-right">Margin %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {grossProfitData.invoiceRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-6 py-8 text-center text-slate-500">
                        No invoices recorded in the selected date range.
                      </td>
                    </tr>
                  ) : (
                    grossProfitData.invoiceRows.map((row) => (
                      <tr key={row.invoice.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">
                          {row.invoice.invoiceNumber}
                        </td>
                        <td className="px-4 py-2.5 text-slate-800">{row.invoice.customerName}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-500 tabular-nums">
                          {formatDate(row.invoice.createdAt, settings?.dateFormat, settings?.timezone)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatCurrency(row.netRevenue, currency)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-600 tabular-nums">
                          {formatCurrency(row.netCogs, currency)}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right font-mono font-semibold tabular-nums ${
                            row.grossProfit >= 0 ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {formatCurrency(row.grossProfit, currency)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {row.marginPct.toFixed(1)}%
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 6: AUDIT LOGS */}
      {activeTab === 'audit_logs' && canViewAuditLogs && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-wrap items-center gap-2 no-print">
            <Shield className="w-4 h-4 text-slate-400 mr-1" />
            <input
              type="search"
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Search summary, entity ID, actor..."
              className="flex-1 min-w-[200px] px-3 py-1.5 text-xs border border-slate-200 rounded-md"
            />
            <select
              value={auditActionFilter}
              onChange={(e) => setAuditActionFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
            >
              <option value="all">All Actions</option>
              {auditOptions.actions.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
            <select
              value={auditEntityFilter}
              onChange={(e) => setAuditEntityFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
            >
              <option value="all">All Entities</option>
              {auditOptions.entities.map((ent) => (
                <option key={ent} value={ent}>
                  {ent}
                </option>
              ))}
            </select>
            <select
              value={auditActorFilter}
              onChange={(e) => setAuditActorFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
            >
              <option value="all">All Actors</option>
              {auditOptions.actors.map((act) => (
                <option key={act} value={act}>
                  {act}
                </option>
              ))}
            </select>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="px-4 py-2.5">Timestamp</th>
                    <th className="px-4 py-2.5">Actor</th>
                    <th className="px-4 py-2.5">Action</th>
                    <th className="px-4 py-2.5">Entity</th>
                    <th className="px-4 py-2.5">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredAuditLogs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-6 py-8 text-center text-slate-500">
                        No audit trail entries match the active filters.
                      </td>
                    </tr>
                  ) : (
                    filteredAuditLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-mono text-slate-500 whitespace-nowrap tabular-nums">
                          {formatDate(log.createdAt, settings?.dateFormat, settings?.timezone, true)}
                        </td>
                        <td className="px-4 py-2.5 font-medium text-slate-800 whitespace-nowrap">
                          {log.actorName || log.actorUid}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                          {log.action}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-500 whitespace-nowrap">
                          {log.entityType}
                        </td>
                        <td className="px-4 py-2.5 text-slate-700">{log.summary}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
