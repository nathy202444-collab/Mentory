import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  CreditCard,
  Download,
  FileCheck2,
  FileText,
  Plus,
  Printer,
  Receipt,
  RotateCcw,
  ScanBarcode,
  Search,
  Send,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useOfflineSync } from '../context/OfflineSyncContext';
import { exportRowsToCsv, formatCurrency, formatDate, toDate } from '../lib/formatters';
import {
  computeInvoiceBalanceDue,
  computeInvoiceReturnedTotal,
} from '../lib/inventoryService';
import {
  createOrUpdateQuotationOfflineAware,
  createOrUpdateSalesOrderOfflineAware,
  createSalesInvoiceOfflineAware,
  processSalesReturnOfflineAware,
  recordCustomerPaymentOfflineAware,
  updateQuotationStatusOfflineAware,
  updateSalesOrderStatusOfflineAware,
} from '../lib/offlineOperations';
import { generateBusinessDocumentPdf } from '../lib/pdfDocuments';
import type {
  Customer,
  CustomerPayment,
  Invoice,
  NavModuleId,
  Product,
  Quotation,
  SalesOrder,
  SalesReturn,
} from '../types/mentory';
import { BarcodeScannerModal } from '../components/ui/BarcodeScannerModal';
import { Modal, triggerModalPrint } from '../components/ui/Modal';
import { SignedImage } from '../components/ui/SignedImage';
import { useToast } from '../components/ui/Toast';

export interface SalesDraftRequest {
  mode: 'quotation' | 'invoice';
  customer?: Customer;
  nonce: number;
}

interface SalesPageProps {
  customers: Customer[];
  products: Product[];
  quotations: Quotation[];
  salesOrders: SalesOrder[];
  invoices: Invoice[];
  customerPayments: CustomerPayment[];
  salesReturns: SalesReturn[];
  draftRequest?: SalesDraftRequest | null;
  onClearDraftRequest?: () => void;
  onNavigate: (module: NavModuleId) => void;
}

type SalesTab = 'invoices' | 'quotations' | 'orders' | 'receipts' | 'returns';
type BuilderDocType = 'quotation' | 'sales_order' | 'invoice';
type PriceTierMode = 'retail' | 'wholesale' | 'customer_tier';

interface SalesDraftLine {
  productId: string;
  quantity: string;
  unitPrice: string;
  discount: string;
}

interface ReturnDraftLine {
  productId: string;
  productName: string;
  sku: string;
  soldQty: number;
  alreadyReturned: number;
  maxReturnable: number;
  returnQty: string;
  restock: boolean;
  reason: string;
  unitPrice: number;
  lineTotal: number;
}

type PreviewDocState =
  | { type: 'quotation'; doc: Quotation }
  | { type: 'sales_order'; doc: SalesOrder }
  | { type: 'invoice'; doc: Invoice }
  | { type: 'receipt'; doc: CustomerPayment }
  | { type: 'sales_return'; doc: SalesReturn }
  | null;

function getProductWarehouseQty(product: Product | undefined, warehouseId: string): number {
  if (!product) return 0;
  const whStocks = product.warehouseStocks || {};
  const hasMap = Object.keys(whStocks).length > 0;
  if (!hasMap) {
    if (!product.defaultWarehouseId || product.defaultWarehouseId === warehouseId) {
      return Number(product.stockQty || 0);
    }
    return 0;
  }
  return Number(whStocks[warehouseId] ?? 0);
}

export function SalesPage({
  customers,
  products,
  quotations,
  salesOrders,
  invoices,
  customerPayments,
  salesReturns,
  draftRequest,
  onClearDraftRequest,
  onNavigate,
}: SalesPageProps) {
  const { organization, settings, userProfile, warehouses, can } = useAuth();
  const { pendingEntityIds } = useOfflineSync();
  const { notify } = useToast();
  const currency = settings?.currency || 'TZS';

  const canManageSales = can('manage_sales');
  const canManageCustomers = can('manage_customers');

  const [tab, setTab] = useState<SalesTab>('invoices');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [customerTypeFilter, setCustomerTypeFilter] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');

  // Unified Builder Modal state (Quotation, Sales Order, Invoice)
  const [builderOpen, setBuilderOpen] = useState(false);
  const [builderDocType, setBuilderDocType] = useState<BuilderDocType>('invoice');
  const [editingQuotation, setEditingQuotation] = useState<Quotation | null>(null);
  const [editingSalesOrder, setEditingSalesOrder] = useState<SalesOrder | null>(null);
  const [sourceQuotationId, setSourceQuotationId] = useState<string | undefined>(undefined);
  const [sourceSalesOrderId, setSourceSalesOrderId] = useState<string | undefined>(undefined);

  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [customerNameInput, setCustomerNameInput] = useState('Walk-in Customer');
  const [priceTierMode, setPriceTierMode] = useState<PriceTierMode>('retail');
  const [fulfillmentWarehouseId, setFulfillmentWarehouseId] = useState('');
  const [builderLines, setBuilderLines] = useState<SalesDraftLine[]>([]);
  const [builderNotes, setBuilderNotes] = useState('');
  const [paymentMode, setPaymentMode] = useState<'full' | 'partial' | 'unpaid'>('full');
  const [initialPaymentInput, setInitialPaymentInput] = useState('0');
  const [paymentMethodInput, setPaymentMethodInput] = useState(
    settings?.paymentMethods?.[0] || 'Cash',
  );
  const [paymentReferenceInput, setPaymentReferenceInput] = useState('');
  const [builderScannerOpen, setBuilderScannerOpen] = useState(false);
  const [builderSaving, setBuilderSaving] = useState(false);

  // Record Customer Payment Modal state
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [payingInvoice, setPayingInvoice] = useState<Invoice | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState(settings?.paymentMethods?.[0] || 'Cash');
  const [payReference, setPayReference] = useState('');
  const [paySaving, setPaySaving] = useState(false);

  // Sales Return Modal state
  const [returnModalOpen, setReturnModalOpen] = useState(false);
  const [returningInvoice, setReturningInvoice] = useState<Invoice | null>(null);
  const [returnWarehouseId, setReturnWarehouseId] = useState('');
  const [returnLines, setReturnLines] = useState<ReturnDraftLine[]>([]);
  const [returnSaving, setReturnSaving] = useState(false);

  // Print / PDF Preview Modal state
  const [previewDoc, setPreviewDoc] = useState<PreviewDocState>(null);
  const [pdfGenerating, setPdfGenerating] = useState(false);

  const activeProducts = useMemo(
    () => products.filter((p) => p.status !== 'archived').sort((a, b) => a.name.localeCompare(b.name)),
    [products],
  );

  const sortedCustomers = useMemo(
    () => [...customers].sort((a, b) => a.name.localeCompare(b.name)),
    [customers],
  );

  const defaultWarehouseId = useMemo(
    () =>
      settings?.defaultWarehouseId ||
      warehouses.find((w) => w.isDefault)?.id ||
      warehouses[0]?.id ||
      '',
    [settings?.defaultWarehouseId, warehouses],
  );

  const resolveUnitPrice = (
    product: Product | undefined,
    mode: PriceTierMode,
    customerId: string,
  ): number => {
    if (!product) return 0;
    if (mode === 'wholesale') {
      return Number(product.wholesalePrice ?? product.sellingPrice ?? 0);
    }
    if (mode === 'customer_tier') {
      const cust = customers.find((c) => c.id === customerId);
      const tierList = product.customerPricing || [];
      if (cust && tierList.length > 0) {
        const matched = tierList.find(
          (t) =>
            t.tierName.toLowerCase().includes(cust.customerType.toLowerCase()) ||
            (cust.customerType === 'workshop' && t.tierName.toLowerCase().includes('workshop')) ||
            (cust.customerType === 'fleet' && t.tierName.toLowerCase().includes('fleet')),
        );
        if (matched) return Number(matched.price || 0);
      }
      if (cust && (cust.customerType === 'workshop' || cust.customerType === 'fleet')) {
        return Number(product.wholesalePrice ?? product.sellingPrice ?? 0);
      }
    }
    return Number(product.sellingPrice ?? 0);
  };

  const openBuilderModal = (options: {
    docType: BuilderDocType;
    customer?: Customer;
    editQuotation?: Quotation;
    editSalesOrder?: SalesOrder;
    fromQuotation?: Quotation;
    fromSalesOrder?: SalesOrder;
  }) => {
    setBuilderDocType(options.docType);
    setEditingQuotation(options.editQuotation || null);
    setEditingSalesOrder(options.editSalesOrder || null);
    setSourceQuotationId(options.fromQuotation?.id);
    setSourceSalesOrderId(options.fromSalesOrder?.id);

    const src =
      options.editQuotation ||
      options.editSalesOrder ||
      options.fromQuotation ||
      options.fromSalesOrder;

    const custId = src?.customerId || options.customer?.id || '';
    const cust = customers.find((c) => c.id === custId) || options.customer;
    setSelectedCustomerId(cust?.id || '');
    setCustomerNameInput(
      src?.customerName || cust?.name || 'Walk-in Customer',
    );

    const tierDefault: PriceTierMode =
      cust && (cust.customerType === 'workshop' || cust.customerType === 'fleet')
        ? 'customer_tier'
        : 'retail';
    setPriceTierMode(tierDefault);
    setFulfillmentWarehouseId(defaultWarehouseId);
    setBuilderNotes(
      options.editQuotation?.notes || options.fromQuotation?.notes || '',
    );
    setPaymentMode('full');
    setPaymentMethodInput(settings?.paymentMethods?.[0] || 'Cash');
    setPaymentReferenceInput('');

    if (src && src.items && src.items.length > 0) {
      setBuilderLines(
        src.items.map((it) => ({
          productId: it.productId,
          quantity: String(it.quantity),
          unitPrice: String(it.unitPrice),
          discount: String(it.discount || 0),
        })),
      );
    } else if (activeProducts.length > 0) {
      const firstProd = activeProducts[0];
      setBuilderLines([
        {
          productId: firstProd.id,
          quantity: '1',
          unitPrice: String(resolveUnitPrice(firstProd, tierDefault, cust?.id || '')),
          discount: '0',
        },
      ]);
    } else {
      setBuilderLines([]);
    }

    setBuilderOpen(true);
  };

  useEffect(() => {
    if (draftRequest && canManageSales) {
      setTab(draftRequest.mode === 'quotation' ? 'quotations' : 'invoices');
      openBuilderModal({
        docType: draftRequest.mode,
        customer: draftRequest.customer,
      });
      onClearDraftRequest?.();
    }
  }, [draftRequest?.nonce]);

  const handleCustomerSelect = (nextCustomerId: string) => {
    setSelectedCustomerId(nextCustomerId);
    if (!nextCustomerId) {
      setCustomerNameInput('Walk-in Customer');
      return;
    }
    const cust = customers.find((c) => c.id === nextCustomerId);
    if (cust) {
      setCustomerNameInput(cust.name);
      const suggestedTier: PriceTierMode =
        cust.customerType === 'workshop' || cust.customerType === 'fleet'
          ? 'customer_tier'
          : 'retail';
      setPriceTierMode(suggestedTier);
      setBuilderLines((prev) =>
        prev.map((line) => {
          const prod = products.find((p) => p.id === line.productId);
          return {
            ...line,
            unitPrice: String(resolveUnitPrice(prod, suggestedTier, cust.id)),
          };
        }),
      );
    }
  };

  const handlePriceTierChange = (nextMode: PriceTierMode) => {
    setPriceTierMode(nextMode);
    setBuilderLines((prev) =>
      prev.map((line) => {
        const prod = products.find((p) => p.id === line.productId);
        return {
          ...line,
          unitPrice: String(resolveUnitPrice(prod, nextMode, selectedCustomerId)),
        };
      }),
    );
  };

  const builderCalculations = useMemo(() => {
    const taxRate = settings?.taxEnabled ? Number(settings.defaultTaxRate || 0) : 0;
    let subtotal = 0;
    let discountTotal = 0;
    let taxTotal = 0;

    const computedLines = builderLines.map((line) => {
      const prod = products.find((p) => p.id === line.productId);
      const qty = Math.max(0, Math.round(Number(line.quantity) || 0));
      const unitPrice = Math.max(0, Number(line.unitPrice) || 0);
      const rawDiscount = Math.max(0, Number(line.discount) || 0);
      const rawLine = qty * unitPrice;
      const clampedDiscount = Math.min(rawLine, rawDiscount);
      const netBeforeTax = Math.max(0, rawLine - clampedDiscount);
      const taxAmount = (netBeforeTax * taxRate) / 100;

      subtotal += rawLine;
      discountTotal += clampedDiscount;
      taxTotal += taxAmount;

      const availableWhQty = getProductWarehouseQty(prod, fulfillmentWarehouseId);

      return {
        productId: line.productId,
        productName: prod?.name || line.productId,
        sku: prod?.sku || '',
        quantity: qty,
        unitPrice,
        unitCost: Number(prod?.purchaseCost || 0),
        discount: clampedDiscount,
        taxAmount: Math.round(taxAmount * 100) / 100,
        lineTotal: Math.round(netBeforeTax * 100) / 100,
        availableWhQty,
      };
    });

    const netSubtotal = Math.max(0, subtotal - discountTotal);
    const totalAmount = Math.round((netSubtotal + taxTotal) * 100) / 100;

    return {
      computedLines,
      subtotal: Math.round(subtotal * 100) / 100,
      discountTotal: Math.round(discountTotal * 100) / 100,
      taxTotal: Math.round(taxTotal * 100) / 100,
      totalAmount,
    };
  }, [builderLines, products, fulfillmentWarehouseId, settings?.taxEnabled, settings?.defaultTaxRate]);

  useEffect(() => {
    if (builderDocType !== 'invoice') return;
    if (paymentMode === 'full') {
      setInitialPaymentInput(String(builderCalculations.totalAmount));
    } else if (paymentMode === 'unpaid') {
      setInitialPaymentInput('0');
    }
  }, [builderDocType, paymentMode, builderCalculations.totalAmount]);

  const handleBuilderAddLine = () => {
    const usedIds = new Set(builderLines.map((l) => l.productId));
    const nextProd = activeProducts.find((p) => !usedIds.has(p.id)) || activeProducts[0];
    if (!nextProd) return;
    if (usedIds.has(nextProd.id)) {
      setBuilderLines((prev) =>
        prev.map((l) =>
          l.productId === nextProd.id
            ? { ...l, quantity: String((Number(l.quantity) || 0) + 1) }
            : l,
        ),
      );
      notify(`Incremented quantity for ${nextProd.name} (${nextProd.sku}).`, 'info');
      return;
    }
    setBuilderLines((prev) => [
      ...prev,
      {
        productId: nextProd.id,
        quantity: '1',
        unitPrice: String(resolveUnitPrice(nextProd, priceTierMode, selectedCustomerId)),
        discount: '0',
      },
    ]);
  };

  const handleBuilderBarcodeAdd = (code: string) => {
    const clean = code.trim().toLowerCase();
    const match = activeProducts.find(
      (p) =>
        (p.barcode && p.barcode.toLowerCase() === clean) ||
        p.sku.toLowerCase() === clean ||
        p.productCode.toLowerCase() === clean ||
        (p.mpn && p.mpn.toLowerCase() === clean),
    );
    if (!match) {
      notify(`No active spare part found for code "${code}".`, 'error');
      return;
    }

    setBuilderLines((prev) => {
      const idx = prev.findIndex((l) => l.productId === match.id);
      if (idx >= 0) {
        return prev.map((l, i) =>
          i === idx ? { ...l, quantity: String((Number(l.quantity) || 0) + 1) } : l,
        );
      }
      return [
        ...prev,
        {
          productId: match.id,
          quantity: '1',
          unitPrice: String(resolveUnitPrice(match, priceTierMode, selectedCustomerId)),
          discount: '0',
        },
      ];
    });
    notify(`Added ${match.name} (${match.sku}) to document.`, 'success');
  };

  const handleSaveBuilder = async (targetStatus: 'draft' | 'sent' | 'confirmed' | 'issue_invoice') => {
    if (!organization || !settings || !userProfile || !canManageSales) return;
    if (!customerNameInput.trim()) {
      notify('Enter a customer name or select a customer.', 'error');
      return;
    }

    const validLines = builderCalculations.computedLines.filter((l) => l.productId && l.quantity > 0);
    if (validLines.length === 0) {
      notify('Add at least one spare part with quantity greater than zero.', 'error');
      return;
    }

    // Check duplicate product lines to prevent ambiguous return/stock mapping
    const seenIds = new Set<string>();
    for (const line of validLines) {
      if (seenIds.has(line.productId)) {
        notify(`Duplicate spare part "${line.productName}". Combine quantities on a single line.`, 'error');
        return;
      }
      seenIds.add(line.productId);
    }

    setBuilderSaving(true);
    try {
      if (builderDocType === 'quotation') {
        const res = await createOrUpdateQuotationOfflineAware({
          organizationId: organization.id,
          settings,
          existingQuotation: editingQuotation
            ? { id: editingQuotation.id, quoteNumber: editingQuotation.quoteNumber }
            : undefined,
          customerId: selectedCustomerId || undefined,
          customerName: customerNameInput,
          status: targetStatus === 'sent' ? 'sent' : 'draft',
          notes: builderNotes,
          items: validLines,
          subtotal: builderCalculations.subtotal,
          discountTotal: builderCalculations.discountTotal,
          taxTotal: builderCalculations.taxTotal,
          totalAmount: builderCalculations.totalAmount,
          actorUid: userProfile.uid,
          actorName: userProfile.displayName,
        });
        notify(
          `Quotation ${res.quoteNumber} ${res.queued ? 'saved locally (queued for sync)' : `saved (${targetStatus === 'sent' ? 'Sent' : 'Draft'})`}. Stock unchanged.`,
          'success',
        );
        setTab('quotations');
        setBuilderOpen(false);
      } else if (builderDocType === 'sales_order') {
        const res = await createOrUpdateSalesOrderOfflineAware({
          organizationId: organization.id,
          settings,
          existingOrder: editingSalesOrder
            ? { id: editingSalesOrder.id, orderNumber: editingSalesOrder.orderNumber }
            : undefined,
          quotationId: sourceQuotationId,
          customerId: selectedCustomerId || undefined,
          customerName: customerNameInput,
          status: targetStatus === 'confirmed' ? 'confirmed' : 'draft',
          items: validLines,
          subtotal: builderCalculations.subtotal,
          discountTotal: builderCalculations.discountTotal,
          taxTotal: builderCalculations.taxTotal,
          totalAmount: builderCalculations.totalAmount,
          actorUid: userProfile.uid,
          actorName: userProfile.displayName,
        });
        notify(
          `Sales Order ${res.orderNumber} ${res.queued ? 'saved locally (queued for sync)' : targetStatus === 'confirmed' ? 'confirmed' : 'saved as draft'}. Stock will deduct only when invoiced.`,
          'success',
        );
        setTab('orders');
        setBuilderOpen(false);
      } else {
        if (!fulfillmentWarehouseId) {
          notify('Select a fulfillment warehouse.', 'error');
          setBuilderSaving(false);
          return;
        }
        const paidNow =
          paymentMode === 'full'
            ? builderCalculations.totalAmount
            : paymentMode === 'unpaid'
              ? 0
              : Math.max(0, Number(initialPaymentInput) || 0);

        if (paidNow > builderCalculations.totalAmount + 0.001) {
          notify('Initial payment cannot exceed invoice total.', 'error');
          setBuilderSaving(false);
          return;
        }

        const res = await createSalesInvoiceOfflineAware({
          organizationId: organization.id,
          settings,
          warehouseId: fulfillmentWarehouseId,
          salesOrderId: sourceSalesOrderId,
          quotationId: sourceQuotationId,
          customerId: selectedCustomerId || undefined,
          customerName: customerNameInput,
          items: validLines,
          subtotal: builderCalculations.subtotal,
          discountTotal: builderCalculations.discountTotal,
          taxTotal: builderCalculations.taxTotal,
          totalAmount: builderCalculations.totalAmount,
          initialPaymentAmount: paidNow,
          paymentMethod: paymentMethodInput,
          paymentReference: paymentReferenceInput,
          notes: builderNotes,
          actorUid: userProfile.uid,
          actorName: userProfile.displayName,
        });
        notify(
          res.queued
            ? `Invoice ${res.invoiceNumber}${res.receiptNumber ? ` & Receipt ${res.receiptNumber}` : ''} saved offline. Local stock updated & queued for sync.`
            : res.receiptNumber
              ? `Invoice ${res.invoiceNumber} & Receipt ${res.receiptNumber} issued. Stock deducted.`
              : `Invoice ${res.invoiceNumber} issued on credit. Stock deducted.`,
          'success',
        );
        setTab('invoices');
        setBuilderOpen(false);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save sales document.', 'error');
    } finally {
      setBuilderSaving(false);
    }
  };

  const openPaymentModal = (inv: Invoice) => {
    const due = computeInvoiceBalanceDue(inv);
    setPayingInvoice(inv);
    setPayAmount(String(due));
    setPayMethod(settings?.paymentMethods?.[0] || 'Cash');
    setPayReference('');
    setPaymentModalOpen(true);
  };

  const handleConfirmCustomerPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !settings || !userProfile || !payingInvoice || !canManageSales) return;
    setPaySaving(true);
    try {
      const res = await recordCustomerPaymentOfflineAware({
        organizationId: organization.id,
        settings,
        invoiceId: payingInvoice.id,
        amount: Number(payAmount),
        method: payMethod,
        reference: payReference,
        actorUid: userProfile.uid,
        actorName: userProfile.displayName,
      });
      notify(
        res.queued
          ? `Payment receipt ${res.receiptNumber} saved offline (queued for sync).`
          : `Payment receipt ${res.receiptNumber} recorded.`,
        'success',
      );
      setPaymentModalOpen(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to record customer payment.', 'error');
    } finally {
      setPaySaving(false);
    }
  };

  const openReturnModal = (inv: Invoice) => {
    setReturningInvoice(inv);
    setReturnWarehouseId(defaultWarehouseId);
    setReturnLines(
      (inv.items || []).map((it) => {
        const sold = Number(it.quantity || 0);
        const already = Number(it.returnedQuantity || 0);
        const maxRet = Math.max(0, sold - already);
        return {
          productId: it.productId,
          productName: it.productName || it.productId,
          sku: it.sku || '',
          soldQty: sold,
          alreadyReturned: already,
          maxReturnable: maxRet,
          returnQty: '0',
          restock: true,
          reason: '',
          unitPrice: Number(it.unitPrice || 0),
          lineTotal: Number(it.lineTotal || 0),
        };
      }),
    );
    setReturnModalOpen(true);
  };

  const returnEstimatedRefund = useMemo(() => {
    if (!returningInvoice) return 0;
    const preTaxNet = Math.max(
      0,
      Number(returningInvoice.subtotal || 0) - Number(returningInvoice.discountTotal || 0),
    );
    const taxRatio = preTaxNet > 0 ? Number(returningInvoice.taxTotal || 0) / preTaxNet : 0;

    let refund = 0;
    for (const line of returnLines) {
      const qty = Math.min(line.maxReturnable, Math.max(0, Math.round(Number(line.returnQty) || 0)));
      if (qty <= 0 || line.soldQty <= 0) continue;
      const netShare = (qty / line.soldQty) * line.lineTotal;
      refund += Math.round(netShare * (1 + taxRatio) * 100) / 100;
    }
    return Math.min(Number(returningInvoice.totalAmount || 0), Math.round(refund * 100) / 100);
  }, [returningInvoice, returnLines]);

  const handleConfirmSalesReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !settings || !userProfile || !returningInvoice || !canManageSales) return;
    const linesToReturn = returnLines
      .map((l) => ({
        productId: l.productId,
        returnQuantity: Math.max(0, Math.round(Number(l.returnQty) || 0)),
        restock: l.restock,
        reason: l.reason,
      }))
      .filter((l) => l.returnQuantity > 0);

    if (linesToReturn.length === 0) {
      notify('Enter a return quantity greater than 0 on at least one item.', 'error');
      return;
    }

    setReturnSaving(true);
    try {
      const res = await processSalesReturnOfflineAware({
        organizationId: organization.id,
        settings,
        invoiceId: returningInvoice.id,
        warehouseId: returnWarehouseId,
        lines: linesToReturn,
        actorUid: userProfile.uid,
        actorName: userProfile.displayName,
      });
      notify(
        res.queued
          ? `Credit Note ${res.returnNumber} saved offline (${formatCurrency(res.totalRefund, currency)}) & queued for sync.`
          : `Credit Note ${res.returnNumber} processed (${formatCurrency(res.totalRefund, currency)}).`,
        'success',
      );
      setReturnModalOpen(false);
      setTab('returns');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to process sales return.', 'error');
    } finally {
      setReturnSaving(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!previewDoc) return;
    setPdfGenerating(true);
    try {
      if (previewDoc.type === 'quotation') {
        const q = previewDoc.doc;
        const cust = customers.find((c) => c.id === q.customerId);
        await generateBusinessDocumentPdf({
          organization,
          settings,
          payload: {
            documentTitle: 'PRICE QUOTATION',
            documentNumber: q.quoteNumber,
            documentDate: formatDate(q.createdAt, settings?.dateFormat, settings?.timezone),
            partyLabel: 'Quotation For',
            partyName: q.customerName,
            partyDetails: [cust?.phone, cust?.email, cust?.address].filter(Boolean).join(' · '),
            metaLabel: 'Status',
            metaValue: q.status.toUpperCase(),
            rows: (q.items || []).map((it) => ({
              sku: it.sku,
              description: it.productName || it.productId,
              qty: it.quantity,
              unitAmount: it.unitPrice,
              discount: it.discount,
              lineTotal: it.lineTotal,
            })),
            summaryRows: [
              { label: 'Subtotal', value: formatCurrency(q.subtotal, currency) },
              ...(q.discountTotal > 0
                ? [{ label: 'Discount', value: `-${formatCurrency(q.discountTotal, currency)}` }]
                : []),
              ...(q.taxTotal > 0
                ? [{ label: settings?.taxLabel || 'Tax', value: formatCurrency(q.taxTotal, currency) }]
                : []),
              { label: 'Quoted Total', value: formatCurrency(q.totalAmount, currency), bold: true },
            ],
            notes: q.notes,
            filename: q.quoteNumber,
          },
        });
      } else if (previewDoc.type === 'sales_order') {
        const so = previewDoc.doc;
        const cust = customers.find((c) => c.id === so.customerId);
        await generateBusinessDocumentPdf({
          organization,
          settings,
          payload: {
            documentTitle: 'SALES ORDER',
            documentNumber: so.orderNumber,
            documentDate: formatDate(so.createdAt, settings?.dateFormat, settings?.timezone),
            partyLabel: 'Ordered By',
            partyName: so.customerName,
            partyDetails: [cust?.phone, cust?.email, cust?.address].filter(Boolean).join(' · '),
            metaLabel: 'Order Status',
            metaValue: so.status.toUpperCase(),
            rows: (so.items || []).map((it) => ({
              sku: it.sku,
              description: it.productName || it.productId,
              qty: it.quantity,
              unitAmount: it.unitPrice,
              discount: it.discount,
              lineTotal: it.lineTotal,
            })),
            summaryRows: [
              { label: 'Subtotal', value: formatCurrency(so.subtotal, currency) },
              ...(so.discountTotal > 0
                ? [{ label: 'Discount', value: `-${formatCurrency(so.discountTotal, currency)}` }]
                : []),
              ...(so.taxTotal > 0
                ? [{ label: settings?.taxLabel || 'Tax', value: formatCurrency(so.taxTotal, currency) }]
                : []),
              { label: 'Order Total', value: formatCurrency(so.totalAmount, currency), bold: true },
            ],
            filename: so.orderNumber,
          },
        });
      } else if (previewDoc.type === 'invoice') {
        const inv = previewDoc.doc;
        const cust = customers.find((c) => c.id === inv.customerId);
        const returnedTotal = computeInvoiceReturnedTotal(inv);
        const balanceDue = computeInvoiceBalanceDue(inv);
        await generateBusinessDocumentPdf({
          organization,
          settings,
          payload: {
            documentTitle: 'TAX INVOICE',
            documentNumber: inv.invoiceNumber,
            documentDate: formatDate(inv.createdAt, settings?.dateFormat, settings?.timezone, true),
            partyLabel: 'Bill To',
            partyName: inv.customerName,
            partyDetails: [
              cust?.phone,
              cust?.email,
              cust?.taxId ? `TIN: ${cust.taxId}` : '',
            ]
              .filter(Boolean)
              .join(' · '),
            metaLabel: 'Payment Status',
            metaValue: `${inv.paymentStatus.replace('_', ' ').toUpperCase()} · ${inv.salespersonName || ''}`,
            rows: (inv.items || []).map((it) => ({
              sku: it.sku,
              description: it.productName || it.productId,
              qty: it.quantity,
              unitAmount: it.unitPrice,
              discount: it.discount,
              lineTotal: it.lineTotal,
            })),
            summaryRows: [
              { label: 'Subtotal', value: formatCurrency(inv.subtotal, currency) },
              ...(inv.discountTotal > 0
                ? [{ label: 'Discount', value: `-${formatCurrency(inv.discountTotal, currency)}` }]
                : []),
              ...(inv.taxTotal > 0
                ? [{ label: settings?.taxLabel || 'Tax', value: formatCurrency(inv.taxTotal, currency) }]
                : []),
              { label: 'Invoice Total', value: formatCurrency(inv.totalAmount, currency), bold: true },
              ...(returnedTotal > 0
                ? [{ label: 'Credited Returns', value: `-${formatCurrency(returnedTotal, currency)}` }]
                : []),
              { label: 'Amount Paid', value: formatCurrency(inv.paidAmount, currency) },
              { label: 'Balance Due', value: formatCurrency(balanceDue, currency), bold: true },
            ],
            notes: inv.notes,
            filename: inv.invoiceNumber,
          },
        });
      } else if (previewDoc.type === 'receipt') {
        const pay = previewDoc.doc;
        const inv = invoices.find((i) => i.id === pay.invoiceId);
        const cust = customers.find((c) => c.id === (pay.customerId || inv?.customerId));
        await generateBusinessDocumentPdf({
          organization,
          settings,
          payload: {
            documentTitle: 'PAYMENT RECEIPT',
            documentNumber: pay.receiptNumber,
            documentDate: formatDate(pay.createdAt, settings?.dateFormat, settings?.timezone, true),
            partyLabel: 'Received From',
            partyName: cust?.name || inv?.customerName || 'Customer',
            partyDetails: [cust?.phone, cust?.email].filter(Boolean).join(' · '),
            metaLabel: 'Payment Method',
            metaValue: `${pay.method}${pay.reference ? ` · Ref: ${pay.reference}` : ''}`,
            rows: inv
              ? [
                  {
                    sku: inv.invoiceNumber,
                    description: `Settlement toward Invoice ${inv.invoiceNumber}`,
                    qty: 1,
                    unitAmount: pay.amount,
                    lineTotal: pay.amount,
                  },
                ]
              : [],
            summaryRows: [
              ...(inv
                ? [
                    { label: 'Invoice Total', value: formatCurrency(inv.totalAmount, currency) },
                    { label: 'Remaining Balance', value: formatCurrency(computeInvoiceBalanceDue(inv), currency) },
                  ]
                : []),
              { label: 'Amount Received', value: formatCurrency(pay.amount, currency), bold: true },
            ],
            notes: `Official payment receipt for ${inv?.invoiceNumber || pay.invoiceId}.`,
            filename: pay.receiptNumber,
          },
        });
      } else if (previewDoc.type === 'sales_return') {
        const ret = previewDoc.doc;
        const inv = invoices.find((i) => i.id === ret.invoiceId);
        const cust = customers.find((c) => c.id === (ret.customerId || inv?.customerId));
        await generateBusinessDocumentPdf({
          organization,
          settings,
          payload: {
            documentTitle: 'SALES RETURN / CREDIT NOTE',
            documentNumber: ret.returnNumber,
            documentDate: formatDate(ret.createdAt, settings?.dateFormat, settings?.timezone, true),
            partyLabel: 'Customer',
            partyName: cust?.name || inv?.customerName || 'Customer',
            partyDetails: [cust?.phone, cust?.email].filter(Boolean).join(' · '),
            metaLabel: 'Original Invoice',
            metaValue: inv?.invoiceNumber || ret.invoiceId,
            rows: (ret.items || []).map((it) => ({
              sku: it.sku,
              description: `${it.productName || it.productId}${it.restock ? ' (Restocked)' : ' (Damaged/No Restock)'}`,
              qty: it.quantity,
              unitAmount: it.unitPrice,
              lineTotal: it.lineTotal,
            })),
            summaryRows: [
              { label: 'Total Credit / Refund', value: formatCurrency(ret.totalRefund, currency), bold: true },
            ],
            notes: (ret.items || [])
              .map((it) => (it.reason ? `${it.sku || it.productName}: ${it.reason}` : ''))
              .filter(Boolean)
              .join(' | '),
            filename: ret.returnNumber,
          },
        });
      }
      notify('PDF document generated with business letterhead.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to generate PDF.', 'error');
    } finally {
      setPdfGenerating(false);
    }
  };

  // KPIs
  const kpis = useMemo(() => {
    const netInvoicedSales = invoices.reduce((sum, inv) => {
      const returned = computeInvoiceReturnedTotal(inv);
      return sum + Math.max(0, Number(inv.totalAmount || 0) - returned);
    }, 0);
    const collectedPayments = invoices.reduce(
      (sum, inv) => sum + Number(inv.paidAmount || 0),
      0,
    );
    const outstandingReceivables = invoices.reduce(
      (sum, inv) => sum + computeInvoiceBalanceDue(inv),
      0,
    );
    const openPipelineCount =
      quotations.filter((q) => q.status === 'draft' || q.status === 'sent').length +
      salesOrders.filter((so) => so.status === 'draft' || so.status === 'confirmed').length;

    return {
      netInvoicedSales,
      collectedPayments,
      outstandingReceivables,
      openPipelineCount,
    };
  }, [invoices, quotations, salesOrders]);

  // Filtered Lists
  const customerTypeLookup = useMemo(
    () => new Map(customers.map((c) => [c.id, c.customerType])),
    [customers],
  );

  const matchesSalesFilters = React.useCallback(
    (createdAt: unknown, customerId?: string) => {
      if (customerTypeFilter !== 'all') {
        const cType = (customerId && customerTypeLookup.get(customerId)) || 'walk_in';
        if (cType !== customerTypeFilter) return false;
      }
      if (dateFrom || dateTo) {
        const ms = toDate(createdAt)?.getTime() ?? null;
        if (ms === null) return false;
        if (dateFrom && ms < new Date(dateFrom).setHours(0, 0, 0, 0)) return false;
        if (dateTo && ms > new Date(dateTo).setHours(23, 59, 59, 999)) return false;
      }
      return true;
    },
    [customerTypeFilter, customerTypeLookup, dateFrom, dateTo],
  );

  const filteredInvoices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return invoices
      .filter((inv) => {
        if (statusFilter !== 'all' && inv.paymentStatus !== statusFilter) return false;
        if (!matchesSalesFilters(inv.createdAt, inv.customerId)) return false;
        if (!q) return true;
        return (
          inv.invoiceNumber.toLowerCase().includes(q) ||
          inv.customerName.toLowerCase().includes(q) ||
          (inv.items || []).some(
            (it) =>
              (it.productName || '').toLowerCase().includes(q) ||
              (it.sku || '').toLowerCase().includes(q),
          )
        );
      })
      .sort((a, b) => b.invoiceNumber.localeCompare(a.invoiceNumber));
  }, [invoices, statusFilter, matchesSalesFilters, searchQuery]);

  const filteredQuotations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return quotations
      .filter((qtn) => {
        if (statusFilter !== 'all' && qtn.status !== statusFilter) return false;
        if (!matchesSalesFilters(qtn.createdAt, qtn.customerId)) return false;
        if (!q) return true;
        return (
          qtn.quoteNumber.toLowerCase().includes(q) ||
          qtn.customerName.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.quoteNumber.localeCompare(a.quoteNumber));
  }, [quotations, statusFilter, matchesSalesFilters, searchQuery]);

  const filteredSalesOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return salesOrders
      .filter((so) => {
        if (statusFilter !== 'all' && so.status !== statusFilter) return false;
        if (!matchesSalesFilters(so.createdAt, so.customerId)) return false;
        if (!q) return true;
        return (
          so.orderNumber.toLowerCase().includes(q) ||
          so.customerName.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.orderNumber.localeCompare(a.orderNumber));
  }, [salesOrders, statusFilter, matchesSalesFilters, searchQuery]);

  const filteredReceipts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return customerPayments
      .filter((pay) => {
        if (!matchesSalesFilters(pay.createdAt, pay.customerId)) return false;
        if (!q) return true;
        const inv = invoices.find((i) => i.id === pay.invoiceId);
        const cust = customers.find((c) => c.id === pay.customerId);
        return (
          pay.receiptNumber.toLowerCase().includes(q) ||
          (inv?.invoiceNumber || '').toLowerCase().includes(q) ||
          (cust?.name || inv?.customerName || '').toLowerCase().includes(q) ||
          (pay.reference || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.receiptNumber.localeCompare(a.receiptNumber));
  }, [customerPayments, invoices, customers, matchesSalesFilters, searchQuery]);

  const filteredReturns = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return salesReturns
      .filter((ret) => {
        if (!matchesSalesFilters(ret.createdAt, ret.customerId)) return false;
        if (!q) return true;
        const inv = invoices.find((i) => i.id === ret.invoiceId);
        const cust = customers.find((c) => c.id === ret.customerId);
        return (
          ret.returnNumber.toLowerCase().includes(q) ||
          (inv?.invoiceNumber || '').toLowerCase().includes(q) ||
          (cust?.name || inv?.customerName || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.returnNumber.localeCompare(a.returnNumber));
  }, [salesReturns, invoices, customers, matchesSalesFilters, searchQuery]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Sales, Quotations, Invoices & Returns
          </h1>
          <p className="text-sm text-slate-500">
            Issue quotations and sales orders, deduct stock atomically on invoicing, record customer receipts, and process returns.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManageCustomers && (
            <button
              type="button"
              onClick={() => onNavigate('customers')}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Customers ({customers.length})
            </button>
          )}
          {canManageSales && (
            <>
              <button
                type="button"
                onClick={() => openBuilderModal({ docType: 'quotation' })}
                disabled={activeProducts.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <FileText className="w-3.5 h-3.5" />
                New Quotation
              </button>
              <button
                type="button"
                onClick={() => openBuilderModal({ docType: 'sales_order' })}
                disabled={activeProducts.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <ClipboardList className="w-3.5 h-3.5" />
                New Sales Order
              </button>
              <button
                type="button"
                onClick={() => openBuilderModal({ docType: 'invoice' })}
                disabled={activeProducts.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                New Invoice / Sale
              </button>
            </>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Net Invoiced Sales</div>
          <div className="text-lg font-bold font-mono text-slate-900 mt-1 tabular-nums">
            {formatCurrency(kpis.netInvoicedSales, currency)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {invoices.length} invoice(s) net of returns
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Collected Payments</div>
          <div className="text-lg font-bold font-mono text-emerald-700 mt-1 tabular-nums">
            {formatCurrency(kpis.collectedPayments, currency)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {customerPayments.length} customer receipt(s)
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Outstanding Receivables</div>
          <div className="text-lg font-bold font-mono text-amber-700 mt-1 tabular-nums">
            {formatCurrency(kpis.outstandingReceivables, currency)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Open customer invoice balances
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Open Quotes & Orders</div>
          <div className="text-lg font-bold font-mono text-slate-900 mt-1 tabular-nums">
            {kpis.openPipelineCount}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Ready to convert without duplicate deduction
          </div>
        </div>
      </div>

      {/* Tabs + Filters */}
      <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-md">
          {(
            [
              ['invoices', `Invoices (${invoices.length})`],
              ['quotations', `Quotations (${quotations.length})`],
              ['orders', `Sales Orders (${salesOrders.length})`],
              ['receipts', `Receipts (${customerPayments.length})`],
              ['returns', `Sales Returns (${salesReturns.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setTab(id);
                setStatusFilter('all');
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                tab === id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 flex-1 justify-end">
          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search doc #, customer, SKU..."
              className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-200 rounded-md"
            />
          </div>

          <select
            value={customerTypeFilter}
            onChange={(e) => setCustomerTypeFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
          >
            <option value="all">All Segments</option>
            <option value="workshop">Workshop</option>
            <option value="fleet">Fleet</option>
            <option value="registered">Registered</option>
            <option value="walk_in">Walk-in</option>
          </select>

          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            aria-label="From date"
            className="px-2 py-1 text-xs border border-slate-200 rounded-md bg-white font-mono"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            aria-label="To date"
            className="px-2 py-1 text-xs border border-slate-200 rounded-md bg-white font-mono"
          />

          {tab === 'invoices' && (
            <>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
              >
                <option value="all">All Statuses</option>
                <option value="paid">Paid</option>
                <option value="partially_paid">Partially Paid</option>
                <option value="unpaid">Unpaid</option>
                <option value="refunded">Refunded</option>
              </select>
              <button
                type="button"
                onClick={() =>
                  exportRowsToCsv(
                    'mentory-sales-invoices.csv',
                    [
                      'Invoice #',
                      'Customer',
                      'Subtotal',
                      'Discount',
                      'Tax',
                      'Total',
                      'Returned',
                      'Paid',
                      'Balance Due',
                      'Status',
                      'Date',
                    ],
                    filteredInvoices.map((inv) => [
                      inv.invoiceNumber,
                      inv.customerName,
                      inv.subtotal,
                      inv.discountTotal,
                      inv.taxTotal,
                      inv.totalAmount,
                      computeInvoiceReturnedTotal(inv),
                      inv.paidAmount,
                      computeInvoiceBalanceDue(inv),
                      inv.paymentStatus,
                      formatDate(inv.createdAt, settings?.dateFormat, settings?.timezone),
                    ]),
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
              >
                <Download className="w-3.5 h-3.5" />
                CSV
              </button>
            </>
          )}

          {tab === 'quotations' && (
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
            >
              <option value="all">All Statuses</option>
              <option value="draft">Draft</option>
              <option value="sent">Sent</option>
              <option value="converted">Converted</option>
              <option value="expired">Expired</option>
            </select>
          )}

          {tab === 'orders' && (
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
            >
              <option value="all">All Statuses</option>
              <option value="draft">Draft</option>
              <option value="confirmed">Confirmed</option>
              <option value="invoiced">Invoiced</option>
              <option value="cancelled">Cancelled</option>
            </select>
          )}

          {tab === 'receipts' && (
            <button
              type="button"
              onClick={() =>
                exportRowsToCsv(
                  'mentory-customer-receipts.csv',
                  ['Receipt #', 'Invoice #', 'Customer', 'Method', 'Reference', 'Amount', 'Date'],
                  filteredReceipts.map((r) => {
                    const inv = invoices.find((i) => i.id === r.invoiceId);
                    const cust = customers.find((c) => c.id === r.customerId);
                    return [
                      r.receiptNumber,
                      inv?.invoiceNumber || r.invoiceId,
                      cust?.name || inv?.customerName || 'Walk-in',
                      r.method,
                      r.reference || '',
                      r.amount,
                      formatDate(r.createdAt, settings?.dateFormat, settings?.timezone),
                    ];
                  }),
                )
              }
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
          )}
        </div>
      </div>

      {/* Invoices Tab */}
      {tab === 'invoices' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3 bg-slate-50/70 border-b border-slate-200 flex items-center justify-between text-xs text-slate-600">
            <span>
              Completed invoices deduct warehouse stock exactly once and write traceable sale movements.
            </span>
            <span className="font-mono">{filteredInvoices.length} invoice(s)</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="px-4 py-3">Invoice #</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Payment Status</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3 text-right">Paid</th>
                  <th className="px-4 py-3 text-right">Balance Due</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredInvoices.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-6 py-10 text-center text-slate-500">
                      No invoices match your filters. Issue a new invoice or convert a sales order.
                    </td>
                  </tr>
                ) : (
                  filteredInvoices.map((inv) => {
                    const returnedTotal = computeInvoiceReturnedTotal(inv);
                    const balanceDue = computeInvoiceBalanceDue(inv);
                    const hasReturnableItems = (inv.items || []).some(
                      (it) => Number(it.quantity || 0) - Number(it.returnedQuantity || 0) > 0,
                    );

                    return (
                      <tr key={inv.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-mono font-semibold text-slate-900">
                          <div>{inv.invoiceNumber}</div>
                          {pendingEntityIds.has(inv.id) && (
                            <div className="font-sans text-[11px] font-medium text-amber-700 dark:text-amber-400">
                              Pending sync
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">{inv.customerName}</div>
                          <div className="text-[11px] text-slate-500">
                            {(inv.items || []).length} line(s)
                            {returnedTotal > 0
                              ? ` · Returned ${formatCurrency(returnedTotal, currency)}`
                              : ''}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-500 tabular-nums">
                          {formatDate(inv.createdAt, settings?.dateFormat, settings?.timezone, true)}
                        </td>
                        <td className="px-4 py-3 capitalize font-medium">
                          <span
                            className={
                              inv.paymentStatus === 'paid'
                                ? 'text-emerald-700'
                                : inv.paymentStatus === 'partially_paid'
                                  ? 'text-blue-700'
                                  : inv.paymentStatus === 'refunded'
                                    ? 'text-slate-500'
                                    : 'text-amber-700'
                            }
                          >
                            {inv.paymentStatus.replace('_', ' ')}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">
                          {formatCurrency(inv.totalAmount, currency)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-emerald-700 tabular-nums">
                          {formatCurrency(inv.paidAmount, currency)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-amber-700 tabular-nums">
                          {formatCurrency(balanceDue, currency)}
                        </td>
                        <td className="px-4 py-3 text-right space-x-2.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setPreviewDoc({ type: 'invoice', doc: inv })}
                            className="text-slate-700 hover:text-slate-900 font-medium"
                          >
                            View / PDF
                          </button>
                          {canManageSales && balanceDue > 0.001 && inv.paymentStatus !== 'refunded' && (
                            <button
                              type="button"
                              onClick={() => openPaymentModal(inv)}
                              className="inline-flex items-center gap-1 text-blue-700 hover:underline font-semibold"
                            >
                              <CreditCard className="w-3.5 h-3.5" />
                              Receive Payment
                            </button>
                          )}
                          {canManageSales && hasReturnableItems && (
                            <button
                              type="button"
                              onClick={() => openReturnModal(inv)}
                              className="inline-flex items-center gap-1 text-amber-700 hover:underline font-medium"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Return
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Quotations Tab */}
      {tab === 'quotations' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3 bg-slate-50/70 border-b border-slate-200 text-xs text-slate-600">
            Quotations never deduct stock. Convert accepted quotes into Sales Orders or directly into Invoices.
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="px-4 py-3">Quote #</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Quoted Total</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredQuotations.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-10 text-center text-slate-500">
                      No quotations match your filters.
                    </td>
                  </tr>
                ) : (
                  filteredQuotations.map((qtn) => {
                    const convertible = qtn.status === 'draft' || qtn.status === 'sent';
                    return (
                      <tr key={qtn.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-mono font-semibold text-slate-900">
                          {qtn.quoteNumber}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">{qtn.customerName}</div>
                          <div className="text-[11px] text-slate-500">
                            {(qtn.items || []).length} line item(s)
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-500 tabular-nums">
                          {formatDate(qtn.createdAt, settings?.dateFormat, settings?.timezone)}
                        </td>
                        <td className="px-4 py-3 capitalize font-medium">
                          <span
                            className={
                              qtn.status === 'converted'
                                ? 'text-emerald-700'
                                : qtn.status === 'sent'
                                  ? 'text-blue-700'
                                  : qtn.status === 'expired'
                                    ? 'text-red-700'
                                    : 'text-slate-600'
                            }
                          >
                            {qtn.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">
                          {formatCurrency(qtn.totalAmount, currency)}
                        </td>
                        <td className="px-4 py-3 text-right space-x-2.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setPreviewDoc({ type: 'quotation', doc: qtn })}
                            className="text-slate-700 hover:text-slate-900 font-medium"
                          >
                            View / PDF
                          </button>
                          {canManageSales && convertible && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  openBuilderModal({ docType: 'quotation', editQuotation: qtn })
                                }
                                className="text-blue-700 hover:underline font-medium"
                              >
                                Edit
                              </button>
                              {qtn.status === 'draft' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void updateQuotationStatusOfflineAware({
                                      organizationId: organization!.id,
                                      quotationId: qtn.id,
                                      quoteNumber: qtn.quoteNumber,
                                      status: 'sent',
                                      actorUid: userProfile!.uid,
                                      actorName: userProfile!.displayName,
                                    })
                                      .then((res) =>
                                        notify(
                                          res.queued
                                            ? `${qtn.quoteNumber} marked Sent offline (queued).`
                                            : `${qtn.quoteNumber} marked Sent.`,
                                          'success',
                                        ),
                                      )
                                      .catch((err) =>
                                        notify(
                                          err instanceof Error ? err.message : 'Failed to update quotation.',
                                          'error',
                                        ),
                                      )
                                  }
                                  className="inline-flex items-center gap-1 text-slate-700 hover:underline font-medium"
                                >
                                  <Send className="w-3 h-3" />
                                  Mark Sent
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  openBuilderModal({ docType: 'sales_order', fromQuotation: qtn })
                                }
                                className="text-indigo-700 hover:underline font-medium"
                              >
                                To Sales Order
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  openBuilderModal({ docType: 'invoice', fromQuotation: qtn })
                                }
                                className="inline-flex items-center gap-1 text-emerald-700 hover:underline font-semibold"
                              >
                                <FileCheck2 className="w-3.5 h-3.5" />
                                Convert to Invoice
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Sales Orders Tab */}
      {tab === 'orders' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3 bg-slate-50/70 border-b border-slate-200 text-xs text-slate-600">
            Sales orders reserve pipeline commitments and convert into invoices cleanly without double-deducting stock.
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="px-4 py-3">Order #</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Order Total</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSalesOrders.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-10 text-center text-slate-500">
                      No sales orders match your filters.
                    </td>
                  </tr>
                ) : (
                  filteredSalesOrders.map((so) => {
                    const convertible = so.status === 'draft' || so.status === 'confirmed';
                    return (
                      <tr key={so.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-mono font-semibold text-slate-900">
                          {so.orderNumber}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">{so.customerName}</div>
                          <div className="text-[11px] text-slate-500">
                            {(so.items || []).length} line item(s)
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-500 tabular-nums">
                          {formatDate(so.createdAt, settings?.dateFormat, settings?.timezone)}
                        </td>
                        <td className="px-4 py-3 capitalize font-medium">
                          <span
                            className={
                              so.status === 'invoiced'
                                ? 'text-emerald-700'
                                : so.status === 'confirmed'
                                  ? 'text-blue-700'
                                  : so.status === 'cancelled'
                                    ? 'text-red-700'
                                    : 'text-slate-600'
                            }
                          >
                            {so.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">
                          {formatCurrency(so.totalAmount, currency)}
                        </td>
                        <td className="px-4 py-3 text-right space-x-2.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setPreviewDoc({ type: 'sales_order', doc: so })}
                            className="text-slate-700 hover:text-slate-900 font-medium"
                          >
                            View / PDF
                          </button>
                          {canManageSales && convertible && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  openBuilderModal({ docType: 'sales_order', editSalesOrder: so })
                                }
                                className="text-blue-700 hover:underline font-medium"
                              >
                                Edit
                              </button>
                              {so.status === 'draft' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void updateSalesOrderStatusOfflineAware({
                                      organizationId: organization!.id,
                                      salesOrderId: so.id,
                                      orderNumber: so.orderNumber,
                                      status: 'confirmed',
                                      actorUid: userProfile!.uid,
                                      actorName: userProfile!.displayName,
                                    })
                                      .then((res) =>
                                        notify(
                                          res.queued
                                            ? `${so.orderNumber} confirmed offline (queued).`
                                            : `${so.orderNumber} confirmed.`,
                                          'success',
                                        ),
                                      )
                                      .catch((err) =>
                                        notify(
                                          err instanceof Error ? err.message : 'Failed to confirm sales order.',
                                          'error',
                                        ),
                                      )
                                  }
                                  className="inline-flex items-center gap-1 text-slate-700 hover:underline font-medium"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  Confirm
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  openBuilderModal({ docType: 'invoice', fromSalesOrder: so })
                                }
                                className="inline-flex items-center gap-1 text-emerald-700 hover:underline font-semibold"
                              >
                                <Receipt className="w-3.5 h-3.5" />
                                Convert to Invoice
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void updateSalesOrderStatusOfflineAware({
                                    organizationId: organization!.id,
                                    salesOrderId: so.id,
                                    orderNumber: so.orderNumber,
                                    status: 'cancelled',
                                    actorUid: userProfile!.uid,
                                    actorName: userProfile!.displayName,
                                  })
                                    .then((res) =>
                                      notify(
                                        res.queued
                                          ? `${so.orderNumber} cancelled offline (queued).`
                                          : `${so.orderNumber} cancelled.`,
                                        'info',
                                      ),
                                    )
                                    .catch((err) =>
                                      notify(
                                        err instanceof Error ? err.message : 'Failed to cancel sales order.',
                                        'error',
                                      ),
                                    )
                                }
                                className="text-red-700 hover:underline"
                              >
                                Cancel
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Payment Receipts Tab */}
      {tab === 'receipts' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="px-4 py-3">Receipt #</th>
                  <th className="px-4 py-3">Invoice #</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Method & Reference</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3 text-right">Amount Received</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredReceipts.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-10 text-center text-slate-500">
                      No payment receipts recorded yet.
                    </td>
                  </tr>
                ) : (
                  filteredReceipts.map((pay) => {
                    const inv = invoices.find((i) => i.id === pay.invoiceId);
                    const cust = customers.find((c) => c.id === pay.customerId);
                    return (
                      <tr key={pay.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-mono font-semibold text-slate-900">
                          {pay.receiptNumber}
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-700">
                          {inv?.invoiceNumber || pay.invoiceId}
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-900">
                          {cust?.name || inv?.customerName || 'Walk-in Customer'}
                        </td>
                        <td className="px-4 py-3 text-slate-600">
                          {pay.method}
                          {pay.reference ? ` · ${pay.reference}` : ''}
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-500 tabular-nums">
                          {formatDate(pay.createdAt, settings?.dateFormat, settings?.timezone, true)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-emerald-700 tabular-nums">
                          {formatCurrency(pay.amount, currency)}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setPreviewDoc({ type: 'receipt', doc: pay })}
                            className="text-blue-700 hover:underline font-medium"
                          >
                            View / Print Receipt
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Sales Returns / Credit Notes Tab */}
      {tab === 'returns' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="px-4 py-3">Credit Note #</th>
                  <th className="px-4 py-3">Original Invoice</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Returned Parts</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3 text-right">Credit Amount</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredReturns.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-10 text-center text-slate-500">
                      No sales returns processed yet. Click Return on any issued invoice to issue a credit note.
                    </td>
                  </tr>
                ) : (
                  filteredReturns.map((ret) => {
                    const inv = invoices.find((i) => i.id === ret.invoiceId);
                    const cust = customers.find((c) => c.id === ret.customerId);
                    const restockedCount = (ret.items || []).filter((it) => it.restock).length;
                    return (
                      <tr key={ret.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-mono font-semibold text-slate-900">
                          {ret.returnNumber}
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-700">
                          {inv?.invoiceNumber || ret.invoiceId}
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-900">
                          {cust?.name || inv?.customerName || 'Walk-in Customer'}
                        </td>
                        <td className="px-4 py-3 text-slate-600">
                          {(ret.items || []).length} line(s) · {restockedCount} restocked
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-500 tabular-nums">
                          {formatDate(ret.createdAt, settings?.dateFormat, settings?.timezone, true)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-amber-700 tabular-nums">
                          {formatCurrency(ret.totalRefund, currency)}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setPreviewDoc({ type: 'sales_return', doc: ret })}
                            className="text-blue-700 hover:underline font-medium"
                          >
                            View / PDF
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Unified Quotation / Sales Order / Invoice Builder Modal */}
      <Modal
        open={builderOpen}
        onClose={() => setBuilderOpen(false)}
        title={
          editingQuotation
            ? `Edit Quotation ${editingQuotation.quoteNumber}`
            : editingSalesOrder
              ? `Edit Sales Order ${editingSalesOrder.orderNumber}`
              : builderDocType === 'quotation'
                ? 'Create Price Quotation'
                : builderDocType === 'sales_order'
                  ? 'Create Sales Order'
                  : 'Issue Sales Invoice'
        }
        subtitle={
          builderDocType === 'invoice'
            ? 'Atomically deducts warehouse stock once and updates customer balances & payment receipts.'
            : 'Quotes and sales orders keep inventory unchanged until converted into a completed invoice.'
        }
        maxWidthClass="max-w-4xl"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Registered Customer
              </label>
              <select
                value={selectedCustomerId}
                onChange={(e) => handleCustomerSelect(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
              >
                <option value="">Walk-in / Counter Sale</option>
                {sortedCustomers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.customerType.replace('_', ' ')})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Customer Name on Document *
              </label>
              <input
                type="text"
                required
                maxLength={160}
                value={customerNameInput}
                onChange={(e) => setCustomerNameInput(e.target.value)}
                placeholder="Customer or workshop name"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Pricing Tier
              </label>
              <select
                value={priceTierMode}
                onChange={(e) => handlePriceTierChange(e.target.value as PriceTierMode)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
              >
                <option value="retail">Retail Selling Price</option>
                <option value="wholesale">Wholesale Price</option>
                <option value="customer_tier">Customer Type Tier</option>
              </select>
            </div>

            {builderDocType === 'invoice' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Fulfillment Warehouse *
                </label>
                <select
                  value={fulfillmentWarehouseId}
                  onChange={(e) => setFulfillmentWarehouseId(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                >
                  {warehouses
                    .filter((w) => w.isActive)
                    .map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({w.code})
                      </option>
                    ))}
                </select>
              </div>
            )}
          </div>

          {/* Line Items */}
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">
                Spare Parts ({builderLines.length})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setBuilderScannerOpen(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
                >
                  <ScanBarcode className="w-3.5 h-3.5" />
                  Scan Barcode
                </button>
                <button
                  type="button"
                  onClick={handleBuilderAddLine}
                  disabled={activeProducts.length === 0}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Part
                </button>
              </div>
            </div>

            <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
              {builderLines.map((line, index) => {
                const comp = builderCalculations.computedLines[index];
                const lowStockWarning =
                  builderDocType === 'invoice' &&
                  !settings?.allowNegativeStock &&
                  comp &&
                  comp.quantity > comp.availableWhQty;

                return (
                  <div key={index} className="p-3 grid grid-cols-12 gap-2 items-center text-xs">
                    <div className="col-span-12 sm:col-span-5">
                      <select
                        value={line.productId}
                        onChange={(e) => {
                          const nextId = e.target.value;
                          const prod = products.find((p) => p.id === nextId);
                          setBuilderLines((prev) =>
                            prev.map((l, i) =>
                              i === index
                                ? {
                                    ...l,
                                    productId: nextId,
                                    unitPrice: String(
                                      resolveUnitPrice(prod, priceTierMode, selectedCustomerId),
                                    ),
                                  }
                                : l,
                            ),
                          );
                        }}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white text-xs"
                      >
                        {activeProducts.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.sku} — {p.name}
                          </option>
                        ))}
                      </select>
                      {builderDocType === 'invoice' && comp && (
                        <div
                          className={`text-[10px] mt-0.5 font-mono ${
                            lowStockWarning ? 'text-red-700 font-semibold' : 'text-slate-500'
                          }`}
                        >
                          Warehouse Stock: {comp.availableWhQty}
                          {lowStockWarning ? ' (Exceeds stock)' : ''}
                        </div>
                      )}
                    </div>

                    <div className="col-span-4 sm:col-span-2">
                      <label className="block text-[10px] text-slate-400">Qty</label>
                      <input
                        type="number"
                        min="1"
                        step="1"
                        value={line.quantity}
                        onChange={(e) =>
                          setBuilderLines((prev) =>
                            prev.map((l, i) =>
                              i === index ? { ...l, quantity: e.target.value } : l,
                            ),
                          )
                        }
                        className="w-full px-2 py-1.5 font-mono border border-slate-300 rounded"
                      />
                    </div>

                    <div className="col-span-4 sm:col-span-2">
                      <label className="block text-[10px] text-slate-400">Unit Price</label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={line.unitPrice}
                        onChange={(e) =>
                          setBuilderLines((prev) =>
                            prev.map((l, i) =>
                              i === index ? { ...l, unitPrice: e.target.value } : l,
                            ),
                          )
                        }
                        className="w-full px-2 py-1.5 font-mono border border-slate-300 rounded"
                      />
                    </div>

                    <div className="col-span-3 sm:col-span-2">
                      <label className="block text-[10px] text-slate-400">Discount</label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={line.discount}
                        onChange={(e) =>
                          setBuilderLines((prev) =>
                            prev.map((l, i) =>
                              i === index ? { ...l, discount: e.target.value } : l,
                            ),
                          )
                        }
                        className="w-full px-2 py-1.5 font-mono border border-slate-300 rounded"
                      />
                    </div>

                    <div className="col-span-1 text-right pt-3">
                      <button
                        type="button"
                        onClick={() =>
                          setBuilderLines((prev) => prev.filter((_, i) => i !== index))
                        }
                        disabled={builderLines.length <= 1}
                        className="p-1 text-slate-400 hover:text-red-700 disabled:opacity-30"
                        title="Remove line"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Checkout / Notes + Totals */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
            <div className="space-y-3">
              {builderDocType === 'invoice' && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-3">
                  <div className="text-xs font-semibold text-slate-800">
                    Payment Collection
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        ['full', 'Full Payment'],
                        ['partial', 'Partial'],
                        ['unpaid', 'Credit / Unpaid'],
                      ] as const
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setPaymentMode(mode)}
                        className={`px-2 py-1.5 text-[11px] font-medium rounded border ${
                          paymentMode === mode
                            ? 'bg-blue-700 text-white border-blue-700'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {paymentMode !== 'unpaid' && (
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Amount Paid ({currency})
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          disabled={paymentMode === 'full'}
                          value={initialPaymentInput}
                          onChange={(e) => setInitialPaymentInput(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white disabled:bg-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Payment Method
                        </label>
                        <select
                          value={paymentMethodInput}
                          onChange={(e) => setPaymentMethodInput(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                        >
                          {(
                            settings?.paymentMethods || [
                              'Cash',
                              'Mobile money',
                              'Bank transfer',
                              'Card',
                              'Other',
                            ]
                          ).map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="col-span-2">
                        <input
                          type="text"
                          maxLength={120}
                          value={paymentReferenceInput}
                          onChange={(e) => setPaymentReferenceInput(e.target.value)}
                          placeholder="Payment reference / M-Pesa code (optional)"
                          className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {builderDocType !== 'sales_order' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Document Notes / Terms
                  </label>
                  <textarea
                    rows={2}
                    maxLength={1500}
                    value={builderNotes}
                    onChange={(e) => setBuilderNotes(e.target.value)}
                    placeholder="Vehicle registration, warranty terms, or delivery remarks..."
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                  />
                </div>
              )}
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs space-y-1.5">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">
                  {formatCurrency(builderCalculations.subtotal, currency)}
                </span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Discount</span>
                <span className="font-mono tabular-nums">
                  -{formatCurrency(builderCalculations.discountTotal, currency)}
                </span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>
                  {settings?.taxEnabled
                    ? `${settings.taxLabel} (${settings.defaultTaxRate}%)`
                    : 'Tax (Disabled)'}
                </span>
                <span className="font-mono tabular-nums">
                  {formatCurrency(builderCalculations.taxTotal, currency)}
                </span>
              </div>
              <div className="flex justify-between text-sm font-bold text-slate-900 border-t border-slate-200 pt-2">
                <span>Grand Total</span>
                <span className="font-mono tabular-nums">
                  {formatCurrency(builderCalculations.totalAmount, currency)}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setBuilderOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
            >
              Cancel
            </button>

            {builderDocType === 'quotation' && (
              <>
                <button
                  type="button"
                  disabled={builderSaving}
                  onClick={() => void handleSaveBuilder('draft')}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50"
                >
                  Save Draft
                </button>
                <button
                  type="button"
                  disabled={builderSaving}
                  onClick={() => void handleSaveBuilder('sent')}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50"
                >
                  {builderSaving ? 'Saving...' : 'Save & Mark Sent'}
                </button>
              </>
            )}

            {builderDocType === 'sales_order' && (
              <>
                <button
                  type="button"
                  disabled={builderSaving}
                  onClick={() => void handleSaveBuilder('draft')}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50"
                >
                  Save Draft
                </button>
                <button
                  type="button"
                  disabled={builderSaving}
                  onClick={() => void handleSaveBuilder('confirmed')}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50"
                >
                  {builderSaving ? 'Saving...' : 'Confirm Sales Order'}
                </button>
              </>
            )}

            {builderDocType === 'invoice' && (
              <button
                type="button"
                disabled={builderSaving}
                onClick={() => void handleSaveBuilder('issue_invoice')}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50"
              >
                {builderSaving ? 'Issuing Invoice...' : 'Issue Invoice & Deduct Stock'}
              </button>
            )}
          </div>
        </div>
      </Modal>

      {/* Record Customer Payment Modal */}
      <Modal
        open={paymentModalOpen}
        onClose={() => setPaymentModalOpen(false)}
        title={`Record Payment — ${payingInvoice?.invoiceNumber || ''}`}
        subtitle="Generates an official payment receipt and updates invoice & customer balances."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleConfirmCustomerPayment} className="space-y-4">
          {payingInvoice && (
            <div className="bg-slate-50 border border-slate-200 rounded-md p-3 text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-slate-600">Customer</span>
                <span className="font-medium text-slate-900">{payingInvoice.customerName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Invoice Total</span>
                <span className="font-mono">
                  {formatCurrency(payingInvoice.totalAmount, currency)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Already Paid</span>
                <span className="font-mono text-emerald-700">
                  {formatCurrency(payingInvoice.paidAmount, currency)}
                </span>
              </div>
              <div className="flex justify-between font-semibold border-t border-slate-200 pt-1">
                <span>Remaining Balance</span>
                <span className="font-mono text-amber-700">
                  {formatCurrency(computeInvoiceBalanceDue(payingInvoice), currency)}
                </span>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Payment Amount ({currency}) *
            </label>
            <input
              type="number"
              required
              min="0.01"
              step="any"
              value={payAmount}
              onChange={(e) => setPayAmount(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Payment Method *
            </label>
            <select
              value={payMethod}
              onChange={(e) => setPayMethod(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              {(settings?.paymentMethods || ['Cash', 'Mobile money', 'Bank transfer', 'Card', 'Other']).map(
                (m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ),
              )}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Reference / Receipt Code
            </label>
            <input
              type="text"
              maxLength={120}
              value={payReference}
              onChange={(e) => setPayReference(e.target.value)}
              placeholder="e.g. M-Pesa TXN, Bank slip #, Cheque #"
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setPaymentModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={paySaving}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50"
            >
              {paySaving ? 'Recording...' : 'Record Payment & Issue Receipt'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Process Sales Return Modal */}
      <Modal
        open={returnModalOpen}
        onClose={() => setReturnModalOpen(false)}
        title={`Process Sales Return — ${returningInvoice?.invoiceNumber || ''}`}
        subtitle="Creates a Credit Note, adjusts customer balances, and restocks returned parts if marked reusable."
        maxWidthClass="max-w-3xl"
      >
        <form onSubmit={handleConfirmSalesReturn} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Restock Destination Warehouse *
              </label>
              <select
                value={returnWarehouseId}
                onChange={(e) => setReturnWarehouseId(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
              >
                {warehouses
                  .filter((w) => w.isActive)
                  .map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({w.code})
                    </option>
                  ))}
              </select>
            </div>
            <div className="bg-amber-50 border border-amber-200 rounded-md px-3 py-2 flex items-center justify-between text-xs">
              <span className="text-amber-900 font-medium">Estimated Credit / Refund</span>
              <span className="font-mono font-bold text-amber-900 tabular-nums">
                {formatCurrency(returnEstimatedRefund, currency)}
              </span>
            </div>
          </div>

          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="px-3 py-2.5">Spare Part</th>
                  <th className="px-3 py-2.5 text-right">Returnable</th>
                  <th className="px-3 py-2.5 text-right">Return Qty</th>
                  <th className="px-3 py-2.5 text-center">Restock</th>
                  <th className="px-3 py-2.5">Return Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {returnLines.map((line, idx) => (
                  <tr key={line.productId}>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-slate-900">{line.productName}</div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {line.sku} · Sold {line.soldQty}, Returned {line.alreadyReturned}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      {line.maxReturnable}
                    </td>
                    <td className="px-3 py-2.5 text-right w-24">
                      <input
                        type="number"
                        min="0"
                        max={line.maxReturnable}
                        step="1"
                        disabled={line.maxReturnable <= 0}
                        value={line.returnQty}
                        onChange={(e) =>
                          setReturnLines((prev) =>
                            prev.map((l, i) =>
                              i === idx ? { ...l, returnQty: e.target.value } : l,
                            ),
                          )
                        }
                        className="w-20 px-2 py-1 text-right font-mono border border-slate-300 rounded disabled:bg-slate-100"
                      />
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <input
                        type="checkbox"
                        checked={line.restock}
                        disabled={line.maxReturnable <= 0}
                        onChange={(e) =>
                          setReturnLines((prev) =>
                            prev.map((l, i) =>
                              i === idx ? { ...l, restock: e.target.checked } : l,
                            ),
                          )
                        }
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      <input
                        type="text"
                        maxLength={200}
                        disabled={line.maxReturnable <= 0}
                        value={line.reason}
                        onChange={(e) =>
                          setReturnLines((prev) =>
                            prev.map((l, i) =>
                              i === idx ? { ...l, reason: e.target.value } : l,
                            ),
                          )
                        }
                        placeholder="Wrong fitment / defective..."
                        className="w-full px-2 py-1 text-xs border border-slate-300 rounded disabled:bg-slate-100"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setReturnModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={returnSaving}
              className="px-4 py-2 text-xs font-medium text-white bg-amber-700 hover:bg-amber-800 rounded-md disabled:opacity-50"
            >
              {returnSaving ? 'Processing Return...' : 'Issue Credit Note'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Print & PDF Preview Modal (All 5 Sales Documents with Supabase Business Logo) */}
      <Modal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        title={
          previewDoc?.type === 'quotation'
            ? `Quotation ${previewDoc.doc.quoteNumber}`
            : previewDoc?.type === 'sales_order'
              ? `Sales Order ${previewDoc.doc.orderNumber}`
              : previewDoc?.type === 'invoice'
                ? `Invoice ${previewDoc.doc.invoiceNumber}`
                : previewDoc?.type === 'receipt'
                  ? `Payment Receipt ${previewDoc.doc.receiptNumber}`
                  : previewDoc?.type === 'sales_return'
                    ? `Credit Note ${previewDoc.doc.returnNumber}`
                    : ''
        }
        maxWidthClass="max-w-3xl"
        printable
        footer={
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pdfGenerating}
              onClick={() => void handleDownloadPdf()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              {pdfGenerating ? 'Generating PDF...' : 'Download PDF'}
            </button>
            <button
              type="button"
              onClick={() => triggerModalPrint()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Document
            </button>
          </div>
        }
      >
        {previewDoc && (
          <div className="space-y-6">
            {/* Business Letterhead with Supabase Storage Logo */}
            <div className="flex items-start justify-between gap-6 border-b border-slate-200 pb-5">
              <div className="flex items-start gap-4">
                <SignedImage
                  storagePath={organization?.logoStoragePath}
                  alt={organization?.name || 'Business Logo'}
                  entityType="business"
                  className="w-14 h-14 rounded object-contain"
                />
                <div>
                  <h3 className="text-base font-bold text-slate-900">{organization?.name}</h3>
                  <p className="text-xs text-slate-600">
                    {[organization?.address, organization?.city, organization?.country]
                      .filter(Boolean)
                      .join(', ')}
                  </p>
                  <p className="text-xs font-mono text-slate-500">
                    {[
                      organization?.phone,
                      organization?.email,
                      organization?.taxId ? `TIN: ${organization.taxId}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
              </div>

              <div className="text-right">
                <div className="text-sm font-bold text-blue-700">
                  {previewDoc.type === 'quotation'
                    ? 'PRICE QUOTATION'
                    : previewDoc.type === 'sales_order'
                      ? 'SALES ORDER'
                      : previewDoc.type === 'invoice'
                        ? 'TAX INVOICE'
                        : previewDoc.type === 'receipt'
                          ? 'PAYMENT RECEIPT'
                          : 'SALES RETURN / CREDIT NOTE'}
                </div>
                <div className="text-xs font-mono font-semibold text-slate-900 mt-0.5">
                  {previewDoc.type === 'quotation'
                    ? previewDoc.doc.quoteNumber
                    : previewDoc.type === 'sales_order'
                      ? previewDoc.doc.orderNumber
                      : previewDoc.type === 'invoice'
                        ? previewDoc.doc.invoiceNumber
                        : previewDoc.type === 'receipt'
                          ? previewDoc.doc.receiptNumber
                          : previewDoc.doc.returnNumber}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {formatDate(
                    previewDoc.doc.createdAt,
                    settings?.dateFormat,
                    settings?.timezone,
                    true,
                  )}
                </div>
              </div>
            </div>

            {/* Party & Document Details */}
            {previewDoc.type === 'receipt' ? (
              (() => {
                const pay = previewDoc.doc;
                const inv = invoices.find((i) => i.id === pay.invoiceId);
                const cust = customers.find((c) => c.id === (pay.customerId || inv?.customerId));
                return (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-4 text-xs">
                      <div>
                        <div className="text-slate-500 font-medium">Received From</div>
                        <div className="font-semibold text-slate-900 mt-0.5">
                          {cust?.name || inv?.customerName || 'Customer'}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-slate-500 font-medium">Method & Reference</div>
                        <div className="font-medium text-slate-900 mt-0.5">
                          {pay.method}
                          {pay.reference ? ` · ${pay.reference}` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="bg-slate-50 border border-slate-200 rounded-md p-4 flex items-center justify-between">
                      <div className="text-xs">
                        <div className="text-slate-500">Applied Against Invoice</div>
                        <div className="font-mono font-semibold text-slate-900 mt-0.5">
                          {inv?.invoiceNumber || pay.invoiceId}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-xs text-slate-500">Amount Received</div>
                        <div className="text-lg font-bold font-mono text-emerald-700 tabular-nums">
                          {formatCurrency(pay.amount, currency)}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()
            ) : previewDoc.type === 'sales_return' ? (
              (() => {
                const ret = previewDoc.doc;
                const inv = invoices.find((i) => i.id === ret.invoiceId);
                const cust = customers.find((c) => c.id === (ret.customerId || inv?.customerId));
                return (
                  <>
                    <div className="grid grid-cols-2 gap-4 text-xs">
                      <div>
                        <div className="text-slate-500 font-medium">Customer</div>
                        <div className="font-semibold text-slate-900 mt-0.5">
                          {cust?.name || inv?.customerName || 'Customer'}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-slate-500 font-medium">Original Invoice</div>
                        <div className="font-mono font-semibold text-slate-900 mt-0.5">
                          {inv?.invoiceNumber || ret.invoiceId}
                        </div>
                      </div>
                    </div>

                    <table className="w-full text-xs text-left border border-slate-200 rounded-md overflow-hidden">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                        <tr>
                          <th className="px-3 py-2">SKU</th>
                          <th className="px-3 py-2">Spare Part</th>
                          <th className="px-3 py-2 text-right">Qty</th>
                          <th className="px-3 py-2">Restocked</th>
                          <th className="px-3 py-2 text-right">Credit Line</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(ret.items || []).map((it, idx) => (
                          <tr key={idx}>
                            <td className="px-3 py-2 font-mono text-slate-600">{it.sku || '—'}</td>
                            <td className="px-3 py-2">
                              <div className="font-medium text-slate-900">
                                {it.productName || it.productId}
                              </div>
                              {it.reason && (
                                <div className="text-[11px] text-slate-500">{it.reason}</div>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {it.quantity}
                            </td>
                            <td className="px-3 py-2">{it.restock ? 'Yes' : 'No'}</td>
                            <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                              {formatCurrency(it.lineTotal, currency)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    <div className="text-right text-sm font-bold font-mono text-slate-900 tabular-nums">
                      Total Credit / Refund: {formatCurrency(ret.totalRefund, currency)}
                    </div>
                  </>
                );
              })()
            ) : (
              (() => {
                const docObj = previewDoc.doc;
                const cust = customers.find((c) => c.id === docObj.customerId);
                return (
                  <>
                    <div className="grid grid-cols-2 gap-4 text-xs">
                      <div>
                        <div className="text-slate-500 font-medium">Customer</div>
                        <div className="font-semibold text-slate-900 mt-0.5">
                          {docObj.customerName}
                        </div>
                        {cust && (
                          <div className="text-slate-500 mt-0.5">
                            {[cust.phone, cust.email].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </div>
                      <div className="text-right">
                        <div className="text-slate-500 font-medium">Status</div>
                        <div className="font-semibold text-slate-900 mt-0.5 capitalize">
                          {previewDoc.type === 'invoice'
                            ? (docObj as Invoice).paymentStatus.replace('_', ' ')
                            : (docObj as Quotation | SalesOrder).status}
                        </div>
                      </div>
                    </div>

                    <table className="w-full text-xs text-left border border-slate-200 rounded-md overflow-hidden">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                        <tr>
                          <th className="px-3 py-2">SKU</th>
                          <th className="px-3 py-2">Spare Part</th>
                          <th className="px-3 py-2 text-right">Qty</th>
                          <th className="px-3 py-2 text-right">Unit Price</th>
                          <th className="px-3 py-2 text-right">Line Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(docObj.items || []).map((it, idx) => (
                          <tr key={idx}>
                            <td className="px-3 py-2 font-mono text-slate-600">{it.sku || '—'}</td>
                            <td className="px-3 py-2 font-medium text-slate-900">
                              {it.productName || it.productId}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {it.quantity}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {formatCurrency(it.unitPrice, currency)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                              {formatCurrency(it.lineTotal, currency)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    <div className="flex justify-between items-start text-xs pt-2">
                      <div className="text-slate-500 max-w-sm">
                        {('notes' in docObj && docObj.notes) || 'Powered by MENTORY'}
                      </div>
                      <div className="text-right space-y-1 min-w-[200px]">
                        <div className="flex justify-between text-slate-600">
                          <span>Subtotal</span>
                          <span className="font-mono tabular-nums">
                            {formatCurrency(docObj.subtotal, currency)}
                          </span>
                        </div>
                        {docObj.discountTotal > 0 && (
                          <div className="flex justify-between text-slate-600">
                            <span>Discount</span>
                            <span className="font-mono tabular-nums">
                              -{formatCurrency(docObj.discountTotal, currency)}
                            </span>
                          </div>
                        )}
                        {docObj.taxTotal > 0 && (
                          <div className="flex justify-between text-slate-600">
                            <span>{settings?.taxLabel || 'Tax'}</span>
                            <span className="font-mono tabular-nums">
                              {formatCurrency(docObj.taxTotal, currency)}
                            </span>
                          </div>
                        )}
                        <div className="flex justify-between text-sm font-bold text-slate-900 border-t border-slate-200 pt-1">
                          <span>Total</span>
                          <span className="font-mono tabular-nums">
                            {formatCurrency(docObj.totalAmount, currency)}
                          </span>
                        </div>
                        {previewDoc.type === 'invoice' && (
                          <>
                            <div className="flex justify-between text-emerald-700">
                              <span>Paid</span>
                              <span className="font-mono tabular-nums">
                                {formatCurrency((docObj as Invoice).paidAmount, currency)}
                              </span>
                            </div>
                            <div className="flex justify-between font-semibold text-amber-700">
                              <span>Balance Due</span>
                              <span className="font-mono tabular-nums">
                                {formatCurrency(
                                  computeInvoiceBalanceDue(docObj as Invoice),
                                  currency,
                                )}
                              </span>
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  </>
                );
              })()
            )}
          </div>
        )}
      </Modal>

      <BarcodeScannerModal
        open={builderScannerOpen}
        onClose={() => setBuilderScannerOpen(false)}
        onCodeDetected={handleBuilderBarcodeAdd}
      />
    </div>
  );
}
