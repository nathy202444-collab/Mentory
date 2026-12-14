import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, RefreshCw, Search } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useTheme } from '../../context/ThemeContext';
import { fetchAdminActivity, type AdminActivityResponse } from '../../lib/adminClient';
import { formatDateTime, formatNumber } from '../../lib/formatters';

type MonitoringSection = 'products' | 'inventory' | 'purchases' | 'sales' | 'reports';

export function AdminMonitoringPages({ section }: { section: MonitoringSection }) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';

  const [data, setData] = useState<AdminActivityResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [orgFilter, setOrgFilter] = useState('all');
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminActivity({
        type: section === 'reports' ? 'all' : section,
        organizationId: orgFilter,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load monitoring data.');
    } finally {
      setLoading(false);
    }
  }, [section, orgFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const titles: Record<MonitoringSection, { title: string; subtitle: string }> = {
    products: {
      title: 'Global Spare-Parts Catalog (Read-Only)',
      subtitle: 'Monitor registered products, SKUs, stock quantities, and pricing across organizations.',
    },
    inventory: {
      title: 'Global Inventory Movements (Read-Only)',
      subtitle: 'Audit stock increases, deductions, purchase receipts, sales, and transfers platform-wide.',
    },
    purchases: {
      title: 'Global Purchasing Activity (Read-Only)',
      subtitle: 'Monitor supplier purchase orders and receiving volume across tenant organizations.',
    },
    sales: {
      title: 'Global Sales & Invoicing (Read-Only)',
      subtitle: 'Monitor customer invoices, payment status, and sales totals across all workspaces.',
    },
    reports: {
      title: 'Cross-Organization Platform Reports',
      subtitle: 'Aggregate inventory valuation, sales totals, and purchase order volume by organization.',
    },
  };

  const q = search.trim().toLowerCase();

  const filteredProducts = useMemo(() => {
    if (!data) return [];
    return data.products.filter(
      (p) =>
        !q ||
        String(p.name || '').toLowerCase().includes(q) ||
        String(p.sku || '').toLowerCase().includes(q) ||
        String(p.brand || '').toLowerCase().includes(q),
    );
  }, [data, q]);

  const filteredMovements = useMemo(() => {
    if (!data) return [];
    return data.movements.filter(
      (m) =>
        !q ||
        String(m.productName || '').toLowerCase().includes(q) ||
        String(m.sku || '').toLowerCase().includes(q) ||
        String(m.movementType || '').toLowerCase().includes(q) ||
        String(m.referenceNumber || '').toLowerCase().includes(q),
    );
  }, [data, q]);

  const filteredPurchases = useMemo(() => {
    if (!data) return [];
    return data.purchaseOrders.filter(
      (po) =>
        !q ||
        String(po.orderNumber || '').toLowerCase().includes(q) ||
        String(po.supplierName || '').toLowerCase().includes(q) ||
        String(po.status || '').toLowerCase().includes(q),
    );
  }, [data, q]);

  const filteredInvoices = useMemo(() => {
    if (!data) return [];
    return data.invoices.filter(
      (inv) =>
        !q ||
        String(inv.invoiceNumber || '').toLowerCase().includes(q) ||
        String(inv.customerName || '').toLowerCase().includes(q) ||
        String(inv.paymentStatus || '').toLowerCase().includes(q),
    );
  }, [data, q]);

  const orgReportRows = useMemo(() => {
    if (!data) return [];
    return data.organizations.map((o) => {
      const orgProds = data.products.filter((p) => p.organizationId === o.id);
      const orgPos = data.purchaseOrders.filter((p) => p.organizationId === o.id);
      const orgInvs = data.invoices.filter((i) => i.organizationId === o.id);
      const stockValue = orgProds.reduce(
        (s, p) => s + (Number(p.stockQty) || 0) * (Number(p.purchaseCost) || 0),
        0,
      );
      const purchaseTotal = orgPos.reduce((s, p) => s + (Number(p.totalAmount) || 0), 0);
      const salesTotal = orgInvs.reduce((s, i) => s + (Number(i.totalAmount) || 0), 0);
      return {
        id: o.id,
        name: o.name,
        products: orgProds.length,
        stockValue,
        purchaseTotal,
        salesTotal,
        invoices: orgInvs.length,
      };
    });
  }, [data]);

  const exportCsv = () => {
    if (!data) return;
    let headers: string[] = [];
    let rows: Array<Array<string | number>> = [];

    if (section === 'products') {
      headers = ['Organization', 'SKU', 'Product', 'Category', 'Stock', 'Cost', 'Selling Price', 'Status'];
      rows = filteredProducts.map((p) => [
        data.orgNames[String(p.organizationId)] || String(p.organizationId),
        String(p.sku || ''),
        String(p.name || ''),
        String(p.categoryName || p.categoryId || ''),
        Number(p.stockQty || 0),
        Number(p.purchaseCost || 0),
        Number(p.sellingPrice || 0),
        String(p.status || 'active'),
      ]);
    } else if (section === 'inventory') {
      headers = ['Organization', 'Product', 'Type', 'Delta', 'Balance After', 'Reference', 'Actor', 'Date'];
      rows = filteredMovements.map((m) => [
        data.orgNames[String(m.organizationId)] || String(m.organizationId),
        String(m.productName || m.productId || ''),
        String(m.movementType || ''),
        Number(m.quantityDelta || 0),
        Number(m.balanceAfter || 0),
        String(m.referenceNumber || ''),
        String(m.actorName || m.actorUid || ''),
        formatDateTime(m.createdAt),
      ]);
    } else if (section === 'purchases') {
      headers = ['Organization', 'PO Number', 'Supplier', 'Status', 'Total Amount', 'Date'];
      rows = filteredPurchases.map((po) => [
        data.orgNames[String(po.organizationId)] || String(po.organizationId),
        String(po.orderNumber || ''),
        String(po.supplierName || po.supplierId || ''),
        String(po.status || ''),
        Number(po.totalAmount || 0),
        formatDateTime(po.createdAt),
      ]);
    } else if (section === 'sales') {
      headers = ['Organization', 'Invoice Number', 'Customer', 'Payment Status', 'Paid', 'Total', 'Date'];
      rows = filteredInvoices.map((inv) => [
        data.orgNames[String(inv.organizationId)] || String(inv.organizationId),
        String(inv.invoiceNumber || ''),
        String(inv.customerName || ''),
        String(inv.paymentStatus || ''),
        Number(inv.paidAmount || 0),
        Number(inv.totalAmount || 0),
        formatDateTime(inv.createdAt),
      ]);
    } else {
      headers = ['Organization', 'Products', 'Stock Valuation', 'Purchase Volume', 'Sales Volume', 'Invoices'];
      rows = orgReportRows.map((r) => [
        r.name,
        r.products,
        r.stockValue,
        r.purchaseTotal,
        r.salesTotal,
        r.invoices,
      ]);
    }

    const csv = [headers, ...rows]
      .map((line) => line.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mentory-admin-${section}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const gridStroke = isDark ? '#1E293B' : '#E2E8F0';
  const tickColor = isDark ? '#94A3B8' : '#475569';
  const tooltipStyle = {
    backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
    borderColor: isDark ? '#334155' : '#E2E8F0',
    color: isDark ? '#F1F5F9' : '#0F172A',
    borderRadius: '8px',
    fontSize: '12px',
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            {titles[section].title}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {titles[section].subtitle}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={exportCsv} className="ui-btn-secondary h-8">
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button type="button" onClick={() => void load()} className="ui-btn-secondary h-8">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="ui-card p-3.5 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter records..."
            className="ui-input-sm pl-9"
          />
        </div>
        <select
          value={orgFilter}
          onChange={(e) => setOrgFilter(e.target.value)}
          className="ui-select-sm"
        >
          <option value="all">All Organizations</option>
          {(data?.organizations || []).map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-md">
          {error}
        </div>
      )}

      {section === 'products' && (
        <div className="ui-card overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400 uppercase">
                <th className="py-2.5 px-4">Organization</th>
                <th className="py-2.5 px-4">Product</th>
                <th className="py-2.5 px-4">SKU</th>
                <th className="py-2.5 px-4">Stock Qty</th>
                <th className="py-2.5 px-4">Purchase Cost</th>
                <th className="py-2.5 px-4">Selling Price</th>
                <th className="py-2.5 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredProducts.slice(0, 150).map((p) => (
                <tr key={String(p.id)} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
                  <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">
                    {data?.orgNames[String(p.organizationId)] || String(p.organizationId)}
                  </td>
                  <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">
                    {String(p.name || '')}
                  </td>
                  <td className="py-2.5 px-4 font-mono text-slate-600 dark:text-slate-400">
                    {String(p.sku || '')}
                  </td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {Number(p.stockQty || 0)}
                  </td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {formatNumber(Number(p.purchaseCost || 0))}
                  </td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {formatNumber(Number(p.sellingPrice || 0))}
                  </td>
                  <td className="py-2.5 px-4 capitalize text-slate-700 dark:text-slate-300">
                    {String(p.status || 'active')}
                  </td>
                </tr>
              ))}
              {filteredProducts.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500 dark:text-slate-400">
                    No spare parts found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {section === 'inventory' && (
        <div className="ui-card overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400 uppercase">
                <th className="py-2.5 px-4">Organization</th>
                <th className="py-2.5 px-4">Product</th>
                <th className="py-2.5 px-4">Movement Type</th>
                <th className="py-2.5 px-4">Delta</th>
                <th className="py-2.5 px-4">Balance After</th>
                <th className="py-2.5 px-4">Actor</th>
                <th className="py-2.5 px-4">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredMovements.slice(0, 150).map((m) => (
                <tr key={String(m.id)} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
                  <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">
                    {data?.orgNames[String(m.organizationId)] || String(m.organizationId)}
                  </td>
                  <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">
                    {String(m.productName || m.productId || '')}
                  </td>
                  <td className="py-2.5 px-4 font-mono text-slate-700 dark:text-slate-300">
                    {String(m.movementType || '')}
                  </td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {Number(m.quantityDelta || 0)}
                  </td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {Number(m.balanceAfter || 0)}
                  </td>
                  <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">
                    {String(m.actorName || m.actorUid || '')}
                  </td>
                  <td className="py-2.5 px-4 text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                    {formatDateTime(m.createdAt)}
                  </td>
                </tr>
              ))}
              {filteredMovements.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500 dark:text-slate-400">
                    No inventory movements recorded.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {section === 'purchases' && (
        <div className="ui-card overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400 uppercase">
                <th className="py-2.5 px-4">Organization</th>
                <th className="py-2.5 px-4">PO Number</th>
                <th className="py-2.5 px-4">Supplier</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4">Total Amount</th>
                <th className="py-2.5 px-4">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredPurchases.slice(0, 150).map((po) => (
                <tr key={String(po.id)} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
                  <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">
                    {data?.orgNames[String(po.organizationId)] || String(po.organizationId)}
                  </td>
                  <td className="py-2.5 px-4 font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {String(po.orderNumber || '')}
                  </td>
                  <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">
                    {String(po.supplierName || po.supplierId || '')}
                  </td>
                  <td className="py-2.5 px-4 capitalize text-slate-700 dark:text-slate-300">
                    {String(po.status || '').replace('_', ' ')}
                  </td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {formatNumber(Number(po.totalAmount || 0))}
                  </td>
                  <td className="py-2.5 px-4 text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                    {formatDateTime(po.createdAt)}
                  </td>
                </tr>
              ))}
              {filteredPurchases.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500 dark:text-slate-400">
                    No purchase orders recorded.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {section === 'sales' && (
        <div className="ui-card overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400 uppercase">
                <th className="py-2.5 px-4">Organization</th>
                <th className="py-2.5 px-4">Invoice Number</th>
                <th className="py-2.5 px-4">Customer</th>
                <th className="py-2.5 px-4">Payment Status</th>
                <th className="py-2.5 px-4">Paid</th>
                <th className="py-2.5 px-4">Total</th>
                <th className="py-2.5 px-4">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredInvoices.slice(0, 150).map((inv) => (
                <tr key={String(inv.id)} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
                  <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">
                    {data?.orgNames[String(inv.organizationId)] || String(inv.organizationId)}
                  </td>
                  <td className="py-2.5 px-4 font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {String(inv.invoiceNumber || '')}
                  </td>
                  <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">
                    {String(inv.customerName || '')}
                  </td>
                  <td className="py-2.5 px-4 capitalize text-slate-700 dark:text-slate-300">
                    {String(inv.paymentStatus || '').replace('_', ' ')}
                  </td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {formatNumber(Number(inv.paidAmount || 0))}
                  </td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {formatNumber(Number(inv.totalAmount || 0))}
                  </td>
                  <td className="py-2.5 px-4 text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                    {formatDateTime(inv.createdAt)}
                  </td>
                </tr>
              ))}
              {filteredInvoices.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500 dark:text-slate-400">
                    No invoices recorded.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {section === 'reports' && (
        <div className="space-y-6">
          <div className="ui-card p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Sales &amp; Stock Valuation by Organization
            </h2>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={orgReportRows}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: tickColor }} />
                  <YAxis tick={{ fontSize: 11, fill: tickColor }} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Bar dataKey="salesTotal" name="Sales Volume" fill="#2563EB" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="stockValue" name="Stock Valuation" fill="#0D9488" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="ui-card overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400 uppercase">
                  <th className="py-2.5 px-4">Organization</th>
                  <th className="py-2.5 px-4">Catalog Items</th>
                  <th className="py-2.5 px-4">Stock Cost Valuation</th>
                  <th className="py-2.5 px-4">Purchase Order Volume</th>
                  <th className="py-2.5 px-4">Sales Invoice Volume</th>
                  <th className="py-2.5 px-4">Total Invoices</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {orgReportRows.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
                    <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-slate-100">
                      {r.name}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {r.products}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {formatNumber(r.stockValue)}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {formatNumber(r.purchaseTotal)}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {formatNumber(r.salesTotal)}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {r.invoices}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
