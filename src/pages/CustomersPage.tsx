import React, { useEffect, useMemo, useState } from 'react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  Building2,
  Download,
  Edit2,
  FileText,
  Plus,
  Receipt,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { exportRowsToCsv, formatCurrency, formatDate } from '../lib/formatters';
import {
  computeInvoiceBalanceDue,
  makeEntityId,
  writeAuditLog,
} from '../lib/inventoryService';
import type {
  Customer,
  CustomerPayment,
  Invoice,
  Quotation,
  SalesOrder,
} from '../types/mentory';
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

interface CustomersPageProps {
  customers: Customer[];
  quotations: Quotation[];
  salesOrders: SalesOrder[];
  invoices: Invoice[];
  customerPayments: CustomerPayment[];
  externalCreateTrigger?: number;
  onStartSaleForCustomer: (mode: 'quotation' | 'invoice', customer: Customer) => void;
}

const PAGE_SIZE = 15;

export function CustomersPage({
  customers,
  quotations,
  salesOrders,
  invoices,
  customerPayments,
  externalCreateTrigger = 0,
  onStartSaleForCustomer,
}: CustomersPageProps) {
  const { organization, settings, userProfile, can } = useAuth();
  const { notify } = useToast();
  const canManage = can('manage_customers');
  const canSell = can('manage_sales');
  const currency = settings?.currency || 'TZS';

  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | Customer['customerType']>('all');
  const [page, setPage] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [ledgerTab, setLedgerTab] = useState<'invoices' | 'orders' | 'payments'>('invoices');

  const [name, setName] = useState('');
  const [customerType, setCustomerType] = useState<Customer['customerType']>('registered');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [taxId, setTaxId] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const openModal = (cust?: Customer) => {
    if (cust) {
      setEditing(cust);
      setName(cust.name);
      setCustomerType(cust.customerType);
      setPhone(cust.phone || '');
      setEmail(cust.email || '');
      setAddress(cust.address || '');
      setTaxId(cust.taxId || '');
      setNotes(cust.notes || '');
    } else {
      setEditing(null);
      setName('');
      setCustomerType('registered');
      setPhone('');
      setEmail('');
      setAddress('');
      setTaxId('');
      setNotes('');
    }
    setModalOpen(true);
  };

  useEffect(() => {
    if (externalCreateTrigger > 0 && canManage) {
      openModal();
    }
  }, [externalCreateTrigger, canManage]);

  const kpis = useMemo(() => {
    const tradeCount = customers.filter(
      (c) => c.customerType === 'workshop' || c.customerType === 'fleet',
    ).length;
    const totalSales = customers.reduce((s, c) => s + Number(c.totalPurchases || 0), 0);
    const totalReceivables = customers.reduce(
      (s, c) => s + Number(c.outstandingBalance || 0),
      0,
    );
    return {
      totalCustomers: customers.length,
      tradeCount,
      totalSales,
      totalReceivables,
    };
  }, [customers]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return customers
      .filter((c) => {
        if (typeFilter !== 'all' && c.customerType !== typeFilter) return false;
        if (!q) return true;
        return (
          c.name.toLowerCase().includes(q) ||
          (c.phone && c.phone.toLowerCase().includes(q)) ||
          (c.email && c.email.toLowerCase().includes(q)) ||
          (c.taxId && c.taxId.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [customers, searchQuery, typeFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const paginated = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const selectedCustomerLedger = useMemo(() => {
    if (!selectedCustomer) {
      return { invoices: [], quotations: [], orders: [], payments: [] };
    }
    const cid = selectedCustomer.id;
    return {
      invoices: invoices.filter((i) => i.customerId === cid),
      quotations: quotations.filter((q) => q.customerId === cid),
      orders: salesOrders.filter((so) => so.customerId === cid),
      payments: customerPayments.filter((p) => p.customerId === cid),
    };
  }, [selectedCustomer, invoices, quotations, salesOrders, customerPayments]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !userProfile || !canManage || !name.trim()) return;
    setSaving(true);
    const id = editing?.id || makeEntityId('cus');
    try {
      const payload = {
        name: name.trim().slice(0, 160),
        customerType,
        phone: phone.trim().slice(0, 40),
        email: email.trim().slice(0, 160),
        address: address.trim().slice(0, 300),
        taxId: taxId.trim().slice(0, 80),
        notes: notes.trim().slice(0, 1500),
        updatedAt: serverTimestamp(),
      };
      if (editing) {
        await updateDoc(doc(db, 'customers', editing.id), payload);
        await writeAuditLog({
          organizationId: organization.id,
          action: 'CUSTOMER_UPDATED',
          entityType: 'customer',
          entityId: editing.id,
          summary: `Updated customer "${payload.name}" (${customerType}).`,
          actorUid: userProfile.uid,
          actorName: userProfile.displayName,
        });
        notify('Customer profile updated.', 'success');
      } else {
        await setDoc(doc(db, 'customers', id), {
          ...payload,
          id,
          organizationId: organization.id,
          totalPurchases: 0,
          outstandingBalance: 0,
          createdBy: userProfile.uid,
          createdAt: serverTimestamp(),
        });
        await writeAuditLog({
          organizationId: organization.id,
          action: 'CUSTOMER_CREATED',
          entityType: 'customer',
          entityId: id,
          summary: `Registered customer "${payload.name}" (${customerType}).`,
          actorUid: userProfile.uid,
          actorName: userProfile.displayName,
        });
        notify('Customer registered.', 'success');
      }
      setModalOpen(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `customers/${id}`);
    } finally {
      setSaving(false);
    }
  };

  const handleExportCsv = () => {
    exportRowsToCsv(
      `mentory-customers-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Name', 'Type', 'Phone', 'Email', 'Address', 'TIN', 'Total Purchases', 'Balance Due'],
      filtered.map((c) => [
        c.name,
        c.customerType,
        c.phone || '',
        c.email || '',
        c.address || '',
        c.taxId || '',
        Number(c.totalPurchases || 0),
        Number(c.outstandingBalance || 0),
      ]),
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Customers & Trade Accounts"
        description="Manage garages, fleet buyers, retail accounts, purchase history, and receivable balances."
        actions={
          <>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filtered.length === 0}
              className="ui-btn-secondary"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
            {canManage && (
              <button type="button" onClick={() => openModal()} className="ui-btn-primary">
                <Plus className="w-3.5 h-3.5" />
                New Customer
              </button>
            )}
          </>
        }
      />

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiStatCard label="Registered Customers" value={kpis.totalCustomers} icon={Users} />
        <KpiStatCard label="Workshops & Fleet Accounts" value={kpis.tradeCount} icon={Building2} />
        <KpiStatCard
          label="Lifetime Customer Volume"
          value={formatCurrency(kpis.totalSales, currency)}
          icon={Receipt}
        />
        <KpiStatCard
          label="Outstanding Receivables"
          value={formatCurrency(kpis.totalReceivables, currency)}
          tone={kpis.totalReceivables > 0 ? 'warning' : 'neutral'}
          icon={Wallet}
        />
      </div>

      {/* Filters */}
      <div className="ui-card p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <SearchInput
          value={searchQuery}
          onChange={(val) => {
            setSearchQuery(val);
            setPage(1);
          }}
          placeholder="Search customers by name, phone, email, or TIN..."
          className="flex-1 max-w-sm"
        />
        <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-md overflow-x-auto">
          {(
            [
              ['all', 'All'],
              ['registered', 'Registered'],
              ['workshop', 'Workshops'],
              ['fleet', 'Fleet'],
              ['walk_in', 'Walk-In'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => {
                setTypeFilter(val);
                setPage(1);
              }}
              className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                typeFilter === val
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Customer Directory Table & Mobile Cards */}
      <div className="ui-card overflow-hidden">
        {paginated.length === 0 ? (
          <EmptyState
            icon={Users}
            title={customers.length === 0 ? 'No customers registered yet' : 'No matching customers'}
            description={
              customers.length === 0
                ? 'Add a workshop, fleet, or retail customer to track billing and account balances.'
                : 'No customers match your current search or account type filter.'
            }
            action={
              customers.length === 0 && canManage ? (
                <button type="button" onClick={() => openModal()} className="ui-btn-primary">
                  <Plus className="w-3.5 h-3.5" />
                  New Customer
                </button>
              ) : undefined
            }
          />
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3">Customer</th>
                    <th className="px-5 py-3">Type</th>
                    <th className="px-5 py-3">Contact</th>
                    <th className="px-5 py-3 text-right">Total Purchases</th>
                    <th className="px-5 py-3 text-right">Balance Due</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {paginated.map((c) => {
                    const invCount = invoices.filter((i) => i.customerId === c.id).length;
                    return (
                      <tr
                        key={c.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="px-5 py-3">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedCustomer(c);
                              setLedgerTab('invoices');
                            }}
                            className="font-medium text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 text-left"
                          >
                            {c.name}
                          </button>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {c.address || 'No address'}
                            {invCount > 0 ? ` · ${invCount} invoice${invCount === 1 ? '' : 's'}` : ''}
                          </div>
                        </td>
                        <td className="px-5 py-3 text-xs capitalize text-slate-600 dark:text-slate-400">
                          {c.customerType.replace('_', ' ')}
                        </td>
                        <td className="px-5 py-3 text-xs">
                          <div className="font-mono text-slate-800 dark:text-slate-200">
                            {c.phone || '—'}
                          </div>
                          <div className="text-slate-500 dark:text-slate-400">
                            {c.email || c.taxId || ''}
                          </div>
                        </td>
                        <td className="px-5 py-3 text-right font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100">
                          {formatCurrency(c.totalPurchases ?? 0, currency)}
                        </td>
                        <td
                          className={`px-5 py-3 text-right font-mono text-xs tabular-nums font-medium ${
                            (c.outstandingBalance ?? 0) > 0
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {formatCurrency(c.outstandingBalance ?? 0, currency)}
                        </td>
                        <td className="px-5 py-3 text-right whitespace-nowrap space-x-3 text-xs">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedCustomer(c);
                              setLedgerTab('invoices');
                            }}
                            className="font-medium text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            Ledger
                          </button>
                          {canSell && (
                            <button
                              type="button"
                              onClick={() => onStartSaleForCustomer('invoice', c)}
                              className="font-medium text-slate-700 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400"
                            >
                              Bill
                            </button>
                          )}
                          {canManage && (
                            <button
                              type="button"
                              onClick={() => openModal(c)}
                              className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                            >
                              <Edit2 className="w-3 h-3" />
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

            <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
              {paginated.map((c) => (
                <div key={c.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCustomer(c);
                          setLedgerTab('invoices');
                        }}
                        className="font-medium text-sm text-slate-900 dark:text-slate-100 text-left truncate block"
                      >
                        {c.name}
                      </button>
                      <div className="text-xs text-slate-500 dark:text-slate-400 capitalize">
                        {c.customerType.replace('_', ' ')} · {c.phone || c.email || 'No contact'}
                      </div>
                    </div>
                    <span
                      className={`font-mono text-xs font-semibold tabular-nums shrink-0 ${
                        (c.outstandingBalance ?? 0) > 0
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {formatCurrency(c.outstandingBalance ?? 0, currency)} due
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs pt-1">
                    <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      Vol: {formatCurrency(c.totalPurchases ?? 0, currency)}
                    </span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCustomer(c);
                          setLedgerTab('invoices');
                        }}
                        className="font-medium text-blue-600 dark:text-blue-400"
                      >
                        Ledger
                      </button>
                      {canSell && (
                        <button
                          type="button"
                          onClick={() => onStartSaleForCustomer('invoice', c)}
                          className="font-medium text-slate-700 dark:text-slate-300"
                        >
                          Bill
                        </button>
                      )}
                      {canManage && (
                        <button
                          type="button"
                          onClick={() => openModal(c)}
                          className="font-medium text-slate-600 dark:text-slate-400"
                        >
                          Edit
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        <PaginationBar
          page={currentPage}
          totalPages={totalPages}
          totalItems={filtered.length}
          pageSize={PAGE_SIZE}
          onPageChange={setPage}
          itemLabel="customers"
        />
      </div>

      {/* Customer Account Ledger Modal */}
      <Modal
        open={Boolean(selectedCustomer)}
        onClose={() => setSelectedCustomer(null)}
        title={selectedCustomer ? `${selectedCustomer.name} — Account Ledger` : 'Customer Ledger'}
        subtitle={
          selectedCustomer
            ? `${selectedCustomer.customerType.replace('_', ' ')} · ${selectedCustomer.phone || 'No phone'}${selectedCustomer.taxId ? ` · TIN ${selectedCustomer.taxId}` : ''}`
            : undefined
        }
        maxWidthClass="max-w-4xl"
        footer={
          selectedCustomer && canSell ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const cust = selectedCustomer;
                  setSelectedCustomer(null);
                  onStartSaleForCustomer('quotation', cust);
                }}
                className="ui-btn-secondary"
              >
                <FileText className="w-3.5 h-3.5" />
                New Quotation
              </button>
              <button
                type="button"
                onClick={() => {
                  const cust = selectedCustomer;
                  setSelectedCustomer(null);
                  onStartSaleForCustomer('invoice', cust);
                }}
                className="ui-btn-primary"
              >
                <Receipt className="w-3.5 h-3.5" />
                New Invoice
              </button>
            </div>
          ) : undefined
        }
      >
        {selectedCustomer && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 rounded-lg p-3 text-xs">
              <div>
                <div className="text-slate-500 dark:text-slate-400">Total Lifetime Purchases</div>
                <div className="font-mono font-bold text-slate-900 dark:text-slate-100 text-sm mt-0.5 tabular-nums">
                  {formatCurrency(selectedCustomer.totalPurchases ?? 0, currency)}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Current Balance Due</div>
                <div className="font-mono font-bold text-amber-600 dark:text-amber-400 text-sm mt-0.5 tabular-nums">
                  {formatCurrency(selectedCustomer.outstandingBalance ?? 0, currency)}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Contact & Address</div>
                <div className="text-slate-800 dark:text-slate-200 mt-0.5 truncate">
                  {selectedCustomer.email || selectedCustomer.address || '—'}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-md w-fit overflow-x-auto">
              {(
                [
                  ['invoices', `Invoices (${selectedCustomerLedger.invoices.length})`],
                  [
                    'orders',
                    `Quotes & Orders (${selectedCustomerLedger.quotations.length + selectedCustomerLedger.orders.length})`,
                  ],
                  ['payments', `Payment Receipts (${selectedCustomerLedger.payments.length})`],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setLedgerTab(id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                    ledgerTab === id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {ledgerTab === 'invoices' && (
              <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-semibold">
                    <tr>
                      <th className="px-4 py-2.5">Invoice #</th>
                      <th className="px-4 py-2.5">Date</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5 text-right">Total</th>
                      <th className="px-4 py-2.5 text-right">Paid</th>
                      <th className="px-4 py-2.5 text-right">Due</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {selectedCustomerLedger.invoices.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                          No invoices issued for this customer yet.
                        </td>
                      </tr>
                    ) : (
                      selectedCustomerLedger.invoices.map((inv) => (
                        <tr key={inv.id}>
                          <td className="px-4 py-2.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {inv.invoiceNumber}
                          </td>
                          <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400 tabular-nums">
                            {formatDate(inv.createdAt, settings?.dateFormat, settings?.timezone)}
                          </td>
                          <td className="px-4 py-2.5">
                            <StatusText
                              tone={
                                inv.paymentStatus === 'paid'
                                  ? 'success'
                                  : inv.paymentStatus === 'partially_paid'
                                    ? 'warning'
                                    : 'muted'
                              }
                              label={inv.paymentStatus.replace('_', ' ')}
                            />
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                            {formatCurrency(inv.totalAmount, currency)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                            {formatCurrency(inv.paidAmount, currency)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums font-medium text-amber-600 dark:text-amber-400">
                            {formatCurrency(computeInvoiceBalanceDue(inv), currency)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {ledgerTab === 'orders' && (
              <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-semibold">
                    <tr>
                      <th className="px-4 py-2.5">Document #</th>
                      <th className="px-4 py-2.5">Type</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {selectedCustomerLedger.quotations.length === 0 &&
                    selectedCustomerLedger.orders.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                          No quotations or sales orders recorded for this customer yet.
                        </td>
                      </tr>
                    ) : (
                      <>
                        {selectedCustomerLedger.quotations.map((q) => (
                          <tr key={q.id}>
                            <td className="px-4 py-2.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
                              {q.quoteNumber}
                            </td>
                            <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">
                              Quotation
                            </td>
                            <td className="px-4 py-2.5 capitalize text-slate-700 dark:text-slate-300">
                              {q.status}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                              {formatCurrency(q.totalAmount, currency)}
                            </td>
                          </tr>
                        ))}
                        {selectedCustomerLedger.orders.map((so) => (
                          <tr key={so.id}>
                            <td className="px-4 py-2.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
                              {so.orderNumber}
                            </td>
                            <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">
                              Sales Order
                            </td>
                            <td className="px-4 py-2.5 capitalize text-slate-700 dark:text-slate-300">
                              {so.status}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                              {formatCurrency(so.totalAmount, currency)}
                            </td>
                          </tr>
                        ))}
                      </>
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {ledgerTab === 'payments' && (
              <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-semibold">
                    <tr>
                      <th className="px-4 py-2.5">Receipt #</th>
                      <th className="px-4 py-2.5">Date</th>
                      <th className="px-4 py-2.5">Method</th>
                      <th className="px-4 py-2.5">Reference</th>
                      <th className="px-4 py-2.5 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {selectedCustomerLedger.payments.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                          No customer payment receipts recorded yet.
                        </td>
                      </tr>
                    ) : (
                      selectedCustomerLedger.payments.map((pay) => (
                        <tr key={pay.id}>
                          <td className="px-4 py-2.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {pay.receiptNumber}
                          </td>
                          <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400 tabular-nums">
                            {formatDate(pay.createdAt, settings?.dateFormat, settings?.timezone, true)}
                          </td>
                          <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">
                            {pay.method}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-slate-500 dark:text-slate-400">
                            {pay.reference || '—'}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                            {formatCurrency(pay.amount, currency)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Customer Create / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit Customer: ${editing.name}` : 'New Customer'}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Name *
              </label>
              <input
                type="text"
                required
                maxLength={160}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="ui-input"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Type
              </label>
              <select
                value={customerType}
                onChange={(e) => setCustomerType(e.target.value as Customer['customerType'])}
                className="ui-select w-full"
              >
                <option value="registered">Registered Retail</option>
                <option value="workshop">Auto Workshop / Garage</option>
                <option value="fleet">Corporate Fleet</option>
                <option value="walk_in">Walk-in Customer</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Phone
              </label>
              <input
                type="text"
                maxLength={40}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="ui-input"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Email
              </label>
              <input
                type="email"
                maxLength={160}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="ui-input"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                TIN / Tax ID
              </label>
              <input
                type="text"
                maxLength={80}
                value={taxId}
                onChange={(e) => setTaxId(e.target.value)}
                className="ui-input font-mono"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Address
              </label>
              <input
                type="text"
                maxLength={300}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="ui-input"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Notes
              </label>
              <textarea
                rows={2}
                maxLength={1500}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button type="button" onClick={() => setModalOpen(false)} className="ui-btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="ui-btn-primary">
              <UserCheck className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : 'Save Customer'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
