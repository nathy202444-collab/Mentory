import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  CreditCard,
  Download,
  FilePlus2,
  PackageCheck,
  Plus,
  Printer,
  Receipt,
  ScanBarcode,
  Send,
  ShoppingCart,
  Tags,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { exportRowsToCsv, formatCurrency, formatDate, toDate } from '../lib/formatters';
import {
  createOrUpdatePurchaseOrderOfflineAware,
  createSupplierBillOfflineAware,
  receivePurchaseOrderOfflineAware,
  recordSupplierPaymentOfflineAware,
  updatePurchaseOrderStatusOfflineAware,
} from '../lib/offlineOperations';
import { generateBusinessDocumentPdf } from '../lib/pdfDocuments';
import type {
  NavModuleId,
  Product,
  PurchaseOrder,
  PurchaseReceipt,
  Supplier,
  SupplierBill,
  SupplierPayment,
  SupplierProduct,
} from '../types/mentory';
import type { LabelBatchItem } from '../components/ui/BarcodeLabelSheetModal';
import { BarcodeScannerModal } from '../components/ui/BarcodeScannerModal';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { Modal, triggerModalPrint } from '../components/ui/Modal';
import { SignedImage } from '../components/ui/SignedImage';
import { useToast } from '../components/ui/Toast';
import {
  EmptyState,
  KpiStatCard,
  PageHeader,
  PaginationBar,
  SearchInput,
  StatusText,
} from '../components/ui/UiPrimitives';

const PAGE_SIZE = 15;

export interface ReorderDraftRequest {
  supplierId?: string;
  items: Array<{ productId: string; quantity: number }>;
  nonce: number;
}

interface PurchasesPageProps {
  suppliers: Supplier[];
  products: Product[];
  supplierProducts: SupplierProduct[];
  purchaseOrders: PurchaseOrder[];
  purchaseReceipts: PurchaseReceipt[];
  supplierBills: SupplierBill[];
  supplierPayments: SupplierPayment[];
  reorderRequest?: ReorderDraftRequest | null;
  onClearReorderRequest?: () => void;
  onOpenLabelSheet: (items: LabelBatchItem[]) => void;
  onNavigate: (module: NavModuleId) => void;
}

interface PoDraftLine {
  productId: string;
  quantity: string;
  unitCost: string;
  discount: string;
}

interface ReceiveDraftLine {
  productId: string;
  productName: string;
  sku: string;
  orderedQty: number;
  alreadyReceived: number;
  remainingQty: number;
  receiveQty: string;
  unitCost: string;
}

export function PurchasesPage({
  suppliers,
  products,
  supplierProducts,
  purchaseOrders,
  purchaseReceipts,
  supplierBills,
  supplierPayments,
  reorderRequest,
  onClearReorderRequest,
  onOpenLabelSheet,
  onNavigate,
}: PurchasesPageProps) {
  const { organization, settings, userProfile, warehouses, can } = useAuth();
  const { notify } = useToast();
  const currency = settings?.currency || 'TZS';

  const canManagePurchases = can('manage_purchases');
  const canManageBills = can('view_financial_reports');

  const [tab, setTab] = useState<'orders' | 'receipts' | 'bills' | 'payments'>('orders');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [supplierFilter, setSupplierFilter] = useState<string>('');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [page, setPage] = useState(1);

  // PO Create / Edit modal state
  const [poModalOpen, setPoModalOpen] = useState(false);
  const [editingPo, setEditingPo] = useState<PurchaseOrder | null>(null);
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poOrderDate, setPoOrderDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [poExpectedDate, setPoExpectedDate] = useState('');
  const [poPaymentTerms, setPoPaymentTerms] = useState('Net 30');
  const [poNotes, setPoNotes] = useState('');
  const [poLines, setPoLines] = useState<PoDraftLine[]>([]);
  const [poScannerOpen, setPoScannerOpen] = useState(false);
  const [poSaving, setPoSaving] = useState(false);
  const [cancelPoTarget, setCancelPoTarget] = useState<PurchaseOrder | null>(null);
  const [cancellingPo, setCancellingPo] = useState(false);

  // Receive Goods (GRN) modal state
  const [receiveModalOpen, setReceiveModalOpen] = useState(false);
  const [receivingPo, setReceivingPo] = useState<PurchaseOrder | null>(null);
  const [receiveWarehouseId, setReceiveWarehouseId] = useState('');
  const [receiveLines, setReceiveLines] = useState<ReceiveDraftLine[]>([]);
  const [receiveNotes, setReceiveNotes] = useState('');
  const [autoCreateBill, setAutoCreateBill] = useState(true);
  const [billDueDate, setBillDueDate] = useState('');
  const [receivingSaving, setReceivingSaving] = useState(false);

  // Create Supplier Bill modal state
  const [billModalOpen, setBillModalOpen] = useState(false);
  const [billSupplierId, setBillSupplierId] = useState('');
  const [billPoId, setBillPoId] = useState('');
  const [billNumberInput, setBillNumberInput] = useState('');
  const [billAmountInput, setBillAmountInput] = useState('');
  const [billDueInput, setBillDueInput] = useState('');
  const [billSaving, setBillSaving] = useState(false);

  // Record Payment modal state
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [payingBill, setPayingBill] = useState<SupplierBill | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState(settings?.paymentMethods?.[0] || 'Bank transfer');
  const [payReference, setPayReference] = useState('');
  const [paySaving, setPaySaving] = useState(false);

  // Print preview modal state (PO or GRN)
  const [previewDoc, setPreviewDoc] = useState<
    { type: 'po'; po: PurchaseOrder } | { type: 'grn'; receipt: PurchaseReceipt } | null
  >(null);

  const activeSuppliers = useMemo(
    () => suppliers.filter((s) => s.status === 'active').sort((a, b) => a.name.localeCompare(b.name)),
    [suppliers],
  );

  const activeProducts = useMemo(
    () => products.filter((p) => p.status !== 'archived').sort((a, b) => a.name.localeCompare(b.name)),
    [products],
  );

  const defaultWarehouseId = useMemo(
    () =>
      settings?.defaultWarehouseId ||
      warehouses.find((w) => w.isDefault)?.id ||
      warehouses[0]?.id ||
      '',
    [settings?.defaultWarehouseId, warehouses],
  );

  const getNegotiatedCost = (supplierId: string, productId: string): number => {
    const link = supplierProducts.find(
      (sp) => sp.supplierId === supplierId && sp.productId === productId,
    );
    if (link) return Number(link.lastCost || 0);
    const prod = products.find((p) => p.id === productId);
    return Number(prod?.purchaseCost || 0);
  };

  const applySupplierDefaults = (supplierId: string) => {
    const sup = suppliers.find((s) => s.id === supplierId);
    if (!sup) return;
    setPoPaymentTerms(sup.paymentTerms || 'Net 30');
    const leadDays = Number(sup.deliveryLeadDays ?? 3);
    const expected = new Date();
    expected.setDate(expected.getDate() + Math.max(0, leadDays));
    setPoExpectedDate(expected.toISOString().slice(0, 10));
  };

  const openCreatePoModal = (prefillSupplierId?: string, prefillItems?: Array<{ productId: string; quantity: number }>) => {
    const supId = prefillSupplierId || activeSuppliers[0]?.id || '';
    setEditingPo(null);
    setPoSupplierId(supId);
    setPoOrderDate(new Date().toISOString().slice(0, 10));
    setPoNotes('');
    applySupplierDefaults(supId);

    if (prefillItems && prefillItems.length > 0) {
      setPoLines(
        prefillItems.map((it) => ({
          productId: it.productId,
          quantity: String(Math.max(1, it.quantity)),
          unitCost: String(getNegotiatedCost(supId, it.productId)),
          discount: '0',
        })),
      );
    } else if (activeProducts.length > 0) {
      const firstId = activeProducts[0].id;
      setPoLines([
        {
          productId: firstId,
          quantity: '1',
          unitCost: String(getNegotiatedCost(supId, firstId)),
          discount: '0',
        },
      ]);
    } else {
      setPoLines([]);
    }
    setPoModalOpen(true);
  };

  const openEditPoModal = (po: PurchaseOrder) => {
    setEditingPo(po);
    setPoSupplierId(po.supplierId);
    setPoOrderDate(po.orderDate || new Date().toISOString().slice(0, 10));
    setPoExpectedDate(po.expectedDeliveryDate || '');
    setPoPaymentTerms(po.paymentTerms || 'Net 30');
    setPoNotes(po.notes || '');
    setPoLines(
      (po.items || []).map((it) => ({
        productId: it.productId,
        quantity: String(it.quantity),
        unitCost: String(it.unitCost),
        discount: String(it.discount || 0),
      })),
    );
    setPoModalOpen(true);
  };

  useEffect(() => {
    if (reorderRequest && reorderRequest.items.length > 0 && canManagePurchases) {
      setTab('orders');
      openCreatePoModal(reorderRequest.supplierId, reorderRequest.items);
      onClearReorderRequest?.();
    }
  }, [reorderRequest?.nonce]);

  useEffect(() => {
    setPage(1);
  }, [tab, searchQuery, statusFilter, supplierFilter, dateFrom, dateTo]);

  const handlePoSupplierChange = (nextSupId: string) => {
    setPoSupplierId(nextSupId);
    applySupplierDefaults(nextSupId);
    setPoLines((prev) =>
      prev.map((line) => ({
        ...line,
        unitCost: String(getNegotiatedCost(nextSupId, line.productId)),
      })),
    );
  };

  const poCalculations = useMemo(() => {
    const taxRate = settings?.taxEnabled ? Number(settings.defaultTaxRate || 0) : 0;
    let subtotal = 0;
    let discountTotal = 0;
    let taxTotal = 0;

    const computedLines = poLines.map((line) => {
      const prod = products.find((p) => p.id === line.productId);
      const qty = Math.max(0, Number(line.quantity) || 0);
      const cost = Math.max(0, Number(line.unitCost) || 0);
      const disc = Math.max(0, Number(line.discount) || 0);
      const rawLine = qty * cost;
      const netBeforeTax = Math.max(0, rawLine - disc);
      const taxAmount = (netBeforeTax * taxRate) / 100;
      const lineTotal = netBeforeTax + taxAmount;

      subtotal += rawLine;
      discountTotal += Math.min(rawLine, disc);
      taxTotal += taxAmount;

      return {
        productId: line.productId,
        productName: prod?.name || line.productId,
        sku: prod?.sku || '',
        quantity: qty,
        unitCost: cost,
        discount: Math.min(rawLine, disc),
        taxAmount,
        lineTotal,
      };
    });

    const totalAmount = Math.max(0, subtotal - discountTotal + taxTotal);
    return { computedLines, subtotal, discountTotal, taxTotal, totalAmount };
  }, [poLines, products, settings?.taxEnabled, settings?.defaultTaxRate]);

  const handleSavePo = async (targetStatus: 'draft' | 'sent') => {
    if (!organization || !settings || !userProfile || !canManagePurchases) return;
    if (!poSupplierId) {
      notify('Please select a supplier.', 'error');
      return;
    }
    const validItems = poCalculations.computedLines.filter((l) => l.productId && l.quantity > 0);
    if (validItems.length === 0) {
      notify('Add at least one spare part with quantity > 0.', 'error');
      return;
    }

    const sup = suppliers.find((s) => s.id === poSupplierId);
    setPoSaving(true);
    try {
      const res = await createOrUpdatePurchaseOrderOfflineAware({
        organizationId: organization.id,
        settings,
        existingOrder: editingPo
          ? {
              id: editingPo.id,
              orderNumber: editingPo.orderNumber,
              status: editingPo.status,
            }
          : undefined,
        supplierId: poSupplierId,
        supplierName: sup?.name || poSupplierId,
        status: targetStatus,
        orderDate: poOrderDate,
        expectedDeliveryDate: poExpectedDate,
        paymentTerms: poPaymentTerms,
        notes: poNotes,
        items: validItems,
        subtotal: poCalculations.subtotal,
        discountTotal: poCalculations.discountTotal,
        taxTotal: poCalculations.taxTotal,
        totalAmount: poCalculations.totalAmount,
        actorUid: userProfile.uid,
        actorName: userProfile.displayName,
      });
      notify(
        res.queued
          ? 'Purchase Order saved offline (queued for sync).'
          : targetStatus === 'sent'
            ? 'Purchase Order saved and marked Ordered (Sent). Stock will update once goods are received.'
            : 'Purchase Order draft saved.',
        'success',
      );
      setPoModalOpen(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save purchase order.', 'error');
    } finally {
      setPoSaving(false);
    }
  };

  const handleConfirmCancelPo = async () => {
    if (!cancelPoTarget || !organization || !userProfile) return;
    setCancellingPo(true);
    try {
      const res = await updatePurchaseOrderStatusOfflineAware({
        organizationId: organization.id,
        purchaseOrderId: cancelPoTarget.id,
        orderNumber: cancelPoTarget.orderNumber,
        status: 'cancelled',
        actorUid: userProfile.uid,
        actorName: userProfile.displayName,
      });
      notify(
        res.queued
          ? `${cancelPoTarget.orderNumber} cancelled offline (queued).`
          : `${cancelPoTarget.orderNumber} cancelled.`,
        'info',
      );
      setCancelPoTarget(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to cancel purchase order.', 'error');
    } finally {
      setCancellingPo(false);
    }
  };

  const handlePoBarcodeAdd = (code: string) => {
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
    setPoLines((prev) => {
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
          unitCost: String(getNegotiatedCost(poSupplierId, match.id)),
          discount: '0',
        },
      ];
    });
    notify(`Added ${match.name} (${match.sku}) to Purchase Order.`, 'success');
  };

  const openReceiveModal = (po: PurchaseOrder) => {
    setReceivingPo(po);
    setReceiveWarehouseId(defaultWarehouseId);
    setReceiveNotes('');
    setAutoCreateBill(canManageBills);
    const due = new Date();
    due.setDate(due.getDate() + 30);
    setBillDueDate(due.toISOString().slice(0, 10));

    setReceiveLines(
      (po.items || []).map((it) => {
        const ordered = Number(it.quantity || 0);
        const already = Number(it.receivedQuantity || 0);
        const remaining = Math.max(0, ordered - already);
        return {
          productId: it.productId,
          productName: it.productName || it.productId,
          sku: it.sku || '',
          orderedQty: ordered,
          alreadyReceived: already,
          remainingQty: remaining,
          receiveQty: String(remaining),
          unitCost: String(it.unitCost ?? 0),
        };
      }),
    );
    setReceiveModalOpen(true);
  };

  const handleConfirmReceive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !settings || !userProfile || !receivingPo) return;

    const linesToReceive = receiveLines
      .map((l) => ({
        productId: l.productId,
        receiveQuantity: Math.max(0, Number(l.receiveQty) || 0),
        unitCost: Math.max(0, Number(l.unitCost) || 0),
      }))
      .filter((l) => l.receiveQuantity > 0);

    if (linesToReceive.length === 0) {
      notify('Enter a positive quantity to receive on at least one item.', 'error');
      return;
    }

    setReceivingSaving(true);
    try {
      const result = await receivePurchaseOrderOfflineAware({
        organizationId: organization.id,
        settings,
        purchaseOrderId: receivingPo.id,
        warehouseId: receiveWarehouseId,
        lines: linesToReceive,
        notes: receiveNotes,
        autoCreateBill: canManageBills && autoCreateBill,
        canManageBills,
        billDueDate,
        actorUid: userProfile.uid,
        actorName: userProfile.displayName,
      });
      notify(
        result.queued
          ? `Posted ${result.receiptNumber} offline. Local stock updated (${formatCurrency(result.totalReceivedValue, currency)}) & queued for sync.`
          : `Posted ${result.receiptNumber}. Stock updated in warehouse (${formatCurrency(result.totalReceivedValue, currency)}).`,
        'success',
      );
      setReceiveModalOpen(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to receive goods.', 'error');
    } finally {
      setReceivingSaving(false);
    }
  };

  const openCreateBillModal = (po?: PurchaseOrder) => {
    setBillSupplierId(po?.supplierId || activeSuppliers[0]?.id || '');
    setBillPoId(po?.id || '');
    setBillNumberInput('');
    setBillAmountInput(po ? String(po.totalAmount || 0) : '');
    const due = new Date();
    due.setDate(due.getDate() + 30);
    setBillDueInput(due.toISOString().slice(0, 10));
    setBillModalOpen(true);
  };

  const handleSaveBill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !userProfile || !canManageBills) return;
    setBillSaving(true);
    try {
      const res = await createSupplierBillOfflineAware({
        organizationId: organization.id,
        supplierId: billSupplierId,
        purchaseOrderId: billPoId || undefined,
        billNumber: billNumberInput,
        totalAmount: Number(billAmountInput),
        dueDate: billDueInput,
        actorUid: userProfile.uid,
        actorName: userProfile.displayName,
      });
      notify(
        res.queued
          ? 'Supplier bill saved offline (queued for sync).'
          : 'Supplier bill recorded.',
        'success',
      );
      setBillModalOpen(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create bill.', 'error');
    } finally {
      setBillSaving(false);
    }
  };

  const openPayBillModal = (bill: SupplierBill) => {
    const remaining = Math.max(0, Number(bill.totalAmount) - Number(bill.paidAmount || 0));
    setPayingBill(bill);
    setPayAmount(String(remaining));
    setPayMethod(settings?.paymentMethods?.[0] || 'Bank transfer');
    setPayReference('');
    setPaymentModalOpen(true);
  };

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !userProfile || !payingBill || !canManageBills) return;
    setPaySaving(true);
    try {
      const res = await recordSupplierPaymentOfflineAware({
        organizationId: organization.id,
        billId: payingBill.id,
        amount: Number(payAmount),
        method: payMethod,
        reference: payReference,
        actorUid: userProfile.uid,
        actorName: userProfile.displayName,
      });
      notify(
        res.queued
          ? 'Supplier payment saved offline (queued for sync).'
          : 'Supplier payment recorded.',
        'success',
      );
      setPaymentModalOpen(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to record payment.', 'error');
    } finally {
      setPaySaving(false);
    }
  };

  const downloadDocumentPdf = async () => {
    if (!previewDoc) return;
    try {
      if (previewDoc.type === 'po') {
        const po = previewDoc.po;
        const sup = suppliers.find((s) => s.id === po.supplierId);
        await generateBusinessDocumentPdf({
          organization,
          settings,
          payload: {
            documentTitle: 'PURCHASE ORDER',
            documentNumber: po.orderNumber,
            documentDate:
              po.orderDate || formatDate(po.createdAt, settings?.dateFormat, settings?.timezone),
            partyLabel: 'Supplier',
            partyName: sup?.name || po.supplierName || po.supplierId,
            partyDetails: [sup?.phone, sup?.email, sup?.address].filter(Boolean).join(' · '),
            metaLabel: 'Status / Terms',
            metaValue: `${po.status.replace('_', ' ').toUpperCase()} · ${po.paymentTerms || 'Standard'}`,
            rows: (po.items || []).map((it) => ({
              sku: it.sku,
              description: it.productName || it.productId,
              qty: it.quantity,
              unitAmount: it.unitCost,
              discount: it.discount,
              lineTotal: it.lineTotal,
            })),
            summaryRows: [
              { label: 'Subtotal', value: formatCurrency(po.subtotal, currency) },
              ...(po.discountTotal > 0
                ? [{ label: 'Discount', value: `-${formatCurrency(po.discountTotal, currency)}` }]
                : []),
              ...(po.taxTotal > 0
                ? [{ label: settings?.taxLabel || 'Tax', value: formatCurrency(po.taxTotal, currency) }]
                : []),
              { label: 'Order Total', value: formatCurrency(po.totalAmount, currency), bold: true },
            ],
            notes: po.notes,
            filename: po.orderNumber,
          },
        });
      } else {
        const grn = previewDoc.receipt;
        const sup = suppliers.find((s) => s.id === grn.supplierId);
        const wh = warehouses.find((w) => w.id === grn.warehouseId);
        const docTotal = (grn.items || []).reduce((s, it) => s + Number(it.lineTotal || 0), 0);
        await generateBusinessDocumentPdf({
          organization,
          settings,
          payload: {
            documentTitle: 'GOODS RECEIVED NOTE',
            documentNumber: grn.receiptNumber,
            documentDate: formatDate(grn.createdAt, settings?.dateFormat, settings?.timezone, true),
            partyLabel: 'Supplier',
            partyName: sup?.name || grn.supplierId,
            partyDetails: [sup?.phone, sup?.email].filter(Boolean).join(' · '),
            metaLabel: 'Destination Warehouse',
            metaValue: wh ? `${wh.name} (${wh.code})` : grn.warehouseId,
            rows: (grn.items || []).map((it) => ({
              sku: it.sku,
              description: it.productName || it.productId,
              qty: it.receivedQuantity,
              unitAmount: it.unitCost,
              lineTotal: it.lineTotal,
            })),
            summaryRows: [
              { label: 'Total Received Value', value: formatCurrency(docTotal, currency), bold: true },
            ],
            notes: grn.notes,
            filename: grn.receiptNumber,
          },
        });
      }
      notify('PDF document generated with business logo.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to generate PDF.', 'error');
    }
  };

  // Filtered datasets
  const kpis = useMemo(() => {
    const openPos = purchaseOrders.filter(
      (p) => p.status === 'draft' || p.status === 'sent' || p.status === 'partially_received',
    );
    const totalCommitted = purchaseOrders
      .filter((p) => p.status !== 'cancelled')
      .reduce((s, p) => s + Number(p.totalAmount || 0), 0);
    const outstandingBills = supplierBills.reduce(
      (s, b) => s + Math.max(0, Number(b.totalAmount || 0) - Number(b.paidAmount || 0)),
      0,
    );
    return {
      openCount: openPos.length,
      totalCommitted,
      grnCount: purchaseReceipts.length,
      outstandingBills,
    };
  }, [purchaseOrders, purchaseReceipts, supplierBills]);

  const matchesDateRange = React.useCallback(
    (rawDate: unknown) => {
      if (!dateFrom && !dateTo) return true;
      const ms = toDate(rawDate)?.getTime() ?? null;
      if (ms === null) return false;
      if (dateFrom && ms < new Date(dateFrom).setHours(0, 0, 0, 0)) return false;
      if (dateTo && ms > new Date(dateTo).setHours(23, 59, 59, 999)) return false;
      return true;
    },
    [dateFrom, dateTo],
  );

  const filteredPos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return purchaseOrders
      .filter((po) => {
        if (statusFilter !== 'all' && po.status !== statusFilter) return false;
        if (supplierFilter && po.supplierId !== supplierFilter) return false;
        if (!matchesDateRange(po.createdAt || po.orderDate)) return false;
        if (!q) return true;
        return (
          po.orderNumber.toLowerCase().includes(q) ||
          (po.supplierName || '').toLowerCase().includes(q) ||
          (po.items || []).some(
            (it) =>
              (it.productName || '').toLowerCase().includes(q) ||
              (it.sku || '').toLowerCase().includes(q),
          )
        );
      })
      .sort((a, b) => b.orderNumber.localeCompare(a.orderNumber));
  }, [purchaseOrders, statusFilter, supplierFilter, matchesDateRange, searchQuery]);

  const filteredReceipts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return purchaseReceipts
      .filter((grn) => {
        if (supplierFilter && grn.supplierId !== supplierFilter) return false;
        if (!matchesDateRange(grn.createdAt)) return false;
        if (!q) return true;
        const sup = suppliers.find((s) => s.id === grn.supplierId);
        const po = purchaseOrders.find((p) => p.id === grn.purchaseOrderId);
        return (
          grn.receiptNumber.toLowerCase().includes(q) ||
          (sup?.name || '').toLowerCase().includes(q) ||
          (po?.orderNumber || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.receiptNumber.localeCompare(a.receiptNumber));
  }, [purchaseReceipts, suppliers, purchaseOrders, supplierFilter, matchesDateRange, searchQuery]);

  const filteredBills = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return supplierBills
      .filter((b) => {
        if (statusFilter !== 'all' && b.status !== statusFilter) return false;
        if (supplierFilter && b.supplierId !== supplierFilter) return false;
        if (!matchesDateRange(b.createdAt)) return false;
        if (!q) return true;
        const sup = suppliers.find((s) => s.id === b.supplierId);
        return (
          b.billNumber.toLowerCase().includes(q) || (sup?.name || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.billNumber.localeCompare(a.billNumber));
  }, [supplierBills, suppliers, statusFilter, supplierFilter, matchesDateRange, searchQuery]);

  const filteredPayments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return supplierPayments
      .filter((p) => {
        if (supplierFilter && p.supplierId !== supplierFilter) return false;
        if (!matchesDateRange(p.createdAt)) return false;
        if (!q) return true;
        const sup = suppliers.find((s) => s.id === p.supplierId);
        return (
          p.paymentNumber.toLowerCase().includes(q) ||
          (p.reference || '').toLowerCase().includes(q) ||
          (sup?.name || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.paymentNumber.localeCompare(a.paymentNumber));
  }, [supplierPayments, suppliers, supplierFilter, matchesDateRange, searchQuery]);

  const posTotalPages = Math.max(1, Math.ceil(filteredPos.length / PAGE_SIZE));
  const receiptsTotalPages = Math.max(1, Math.ceil(filteredReceipts.length / PAGE_SIZE));
  const billsTotalPages = Math.max(1, Math.ceil(filteredBills.length / PAGE_SIZE));
  const paymentsTotalPages = Math.max(1, Math.ceil(filteredPayments.length / PAGE_SIZE));

  const paginatedPos = useMemo(
    () => filteredPos.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [filteredPos, page],
  );
  const paginatedReceipts = useMemo(
    () => filteredReceipts.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [filteredReceipts, page],
  );
  const paginatedBills = useMemo(
    () => filteredBills.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [filteredBills, page],
  );
  const paginatedPayments = useMemo(
    () => filteredPayments.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [filteredPayments, page],
  );

  const selectedSupplier = suppliers.find((s) => s.id === poSupplierId);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Purchases, Receiving & Payables"
        description="Create supplier purchase orders, post partial or complete goods receipts, and track supplier bills & payments."
        actions={
          <>
            <button
              type="button"
              onClick={() => onNavigate('suppliers')}
              className="ui-btn-secondary"
            >
              Suppliers ({suppliers.length})
            </button>
            {canManageBills && (
              <button
                type="button"
                onClick={() => openCreateBillModal()}
                disabled={activeSuppliers.length === 0}
                className="ui-btn-secondary"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                Record Bill
              </button>
            )}
            {canManagePurchases && (
              <button
                type="button"
                onClick={() => openCreatePoModal()}
                disabled={activeSuppliers.length === 0 || activeProducts.length === 0}
                className="ui-btn-primary"
              >
                <Plus className="w-3.5 h-3.5" />
                New Purchase Order
              </button>
            )}
          </>
        }
      />

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiStatCard
          label="Open Purchase Orders"
          value={kpis.openCount}
          subtext="Draft, Sent & Partially Received"
          icon={ShoppingCart}
          onClick={() => setTab('orders')}
        />
        <KpiStatCard
          label="Total PO Value"
          value={formatCurrency(kpis.totalCommitted, currency)}
          subtext="Active & completed orders"
          icon={Receipt}
        />
        <KpiStatCard
          label="Goods Received (GRNs)"
          value={kpis.grnCount}
          subtext="Traceable stock-in receipts"
          icon={PackageCheck}
          onClick={() => setTab('receipts')}
        />
        <KpiStatCard
          label={canManageBills ? 'Unpaid Supplier Bills' : 'Active Suppliers'}
          value={
            canManageBills
              ? formatCurrency(kpis.outstandingBills, currency)
              : activeSuppliers.length
          }
          subtext={canManageBills ? 'Outstanding accounts payable' : 'Ready for purchasing'}
          icon={CreditCard}
          tone={canManageBills && kpis.outstandingBills > 0 ? 'warning' : 'neutral'}
          onClick={() => canManageBills && setTab('bills')}
        />
      </div>

      {/* Tabs + Filters */}
      <div className="ui-card p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-md">
          {(
            [
              ['orders', `Purchase Orders (${purchaseOrders.length})`],
              ['receipts', `Goods Received (${purchaseReceipts.length})`],
              ...(canManageBills
                ? [
                    ['bills', `Supplier Bills (${supplierBills.length})`] as const,
                    ['payments', `Payments (${supplierPayments.length})`] as const,
                  ]
                : []),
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
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 flex-1 justify-end">
          <SearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search number, supplier, SKU..."
            className="flex-1 min-w-[180px] max-w-xs"
          />
          <select
            value={supplierFilter}
            onChange={(e) => setSupplierFilter(e.target.value)}
            className="ui-select-sm"
          >
            <option value="">All Suppliers</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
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
          {tab === 'orders' && (
            <>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="ui-select-sm"
              >
                <option value="all">All Statuses</option>
                <option value="draft">Draft</option>
                <option value="sent">Sent (Ordered)</option>
                <option value="partially_received">Partially Received</option>
                <option value="received">Received</option>
                <option value="cancelled">Cancelled</option>
              </select>
              <button
                type="button"
                onClick={() =>
                  exportRowsToCsv(
                    'mentory-purchase-orders.csv',
                    ['Order #', 'Supplier', 'Order Date', 'Status', 'Total'],
                    filteredPos.map((po) => [
                      po.orderNumber,
                      po.supplierName || po.supplierId,
                      po.orderDate || formatDate(po.createdAt, settings?.dateFormat, settings?.timezone),
                      po.status,
                      po.totalAmount,
                    ]),
                  )
                }
                className="ui-btn-secondary h-8 px-2.5 text-xs"
              >
                <Download className="w-3.5 h-3.5" />
                CSV
              </button>
            </>
          )}
          {tab === 'bills' && (
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="ui-select-sm"
            >
              <option value="all">All Bills</option>
              <option value="unpaid">Unpaid</option>
              <option value="partially_paid">Partially Paid</option>
              <option value="paid">Paid</option>
            </select>
          )}
          {tab === 'payments' && canManageBills && (
            <button
              type="button"
              onClick={() =>
                exportRowsToCsv(
                  'mentory-supplier-payments.csv',
                  ['Payment #', 'Supplier', 'Bill ID', 'Method', 'Reference', 'Amount', 'Date'],
                  filteredPayments.map((p) => [
                    p.paymentNumber,
                    suppliers.find((s) => s.id === p.supplierId)?.name || p.supplierId,
                    p.billId || '',
                    p.method,
                    p.reference || '',
                    p.amount,
                    formatDate(p.createdAt, settings?.dateFormat, settings?.timezone),
                  ]),
                )
              }
              className="ui-btn-secondary h-8 px-2.5 text-xs"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
          )}
        </div>
      </div>

      {/* Purchase Orders Tab */}
      {tab === 'orders' && (
        <div className="ui-card overflow-hidden">
          <div className="px-5 py-2.5 bg-slate-50/70 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
            <span>
              Purchase orders never increase stock until a Goods Received Note (GRN) is posted.
            </span>
            {activeSuppliers.length === 0 && (
              <button
                type="button"
                onClick={() => onNavigate('suppliers')}
                className="font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                Add your first supplier →
              </button>
            )}
          </div>
          {filteredPos.length === 0 ? (
            <EmptyState
              icon={ShoppingCart}
              title="No purchase orders match your filters"
              description="Create a purchase order for an active supplier to order parts and track incoming deliveries."
              action={
                canManagePurchases && activeSuppliers.length > 0 && activeProducts.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => openCreatePoModal()}
                    className="ui-btn-primary"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    New Purchase Order
                  </button>
                ) : undefined
              }
            />
          ) : (
            <>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-semibold">
                    <tr>
                      <th className="px-4 py-3">Order #</th>
                      <th className="px-4 py-3">Supplier</th>
                      <th className="px-4 py-3">Order Date</th>
                      <th className="px-4 py-3">Received Progress</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Total</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {paginatedPos.map((po) => {
                      const orderedUnits = (po.items || []).reduce(
                        (s, it) => s + Number(it.quantity || 0),
                        0,
                      );
                      const receivedUnits = (po.items || []).reduce(
                        (s, it) => s + Number(it.receivedQuantity || 0),
                        0,
                      );
                      const canReceive =
                        canManagePurchases &&
                        (po.status === 'sent' || po.status === 'partially_received');

                      return (
                        <tr key={po.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                          <td className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {po.orderNumber}
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-medium text-slate-900 dark:text-slate-100">
                              {po.supplierName || po.supplierId}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {(po.items || []).length} line(s) · {po.paymentTerms || 'Standard'}
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                            {po.orderDate ||
                              formatDate(po.createdAt, settings?.dateFormat, settings?.timezone)}
                          </td>
                          <td className="px-4 py-3 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {receivedUnits} / {orderedUnits} units
                          </td>
                          <td className="px-4 py-3 capitalize">
                            <StatusText
                              tone={
                                po.status === 'received'
                                  ? 'success'
                                  : po.status === 'partially_received'
                                    ? 'info'
                                    : po.status === 'cancelled'
                                      ? 'danger'
                                      : po.status === 'sent'
                                        ? 'warning'
                                        : 'muted'
                              }
                              label={po.status.replace('_', ' ')}
                            />
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                            {formatCurrency(po.totalAmount, currency)}
                          </td>
                          <td className="px-4 py-3 text-right space-x-2.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setPreviewDoc({ type: 'po', po })}
                              className="text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 font-medium"
                            >
                              View / Print
                            </button>
                            {canManagePurchases && po.status === 'draft' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openEditPoModal(po)}
                                  className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void updatePurchaseOrderStatusOfflineAware({
                                      organizationId: organization!.id,
                                      purchaseOrderId: po.id,
                                      orderNumber: po.orderNumber,
                                      status: 'sent',
                                      actorUid: userProfile!.uid,
                                      actorName: userProfile!.displayName,
                                    })
                                      .then((res) =>
                                        notify(
                                          res.queued
                                            ? `${po.orderNumber} marked Ordered (Sent) offline.`
                                            : `${po.orderNumber} marked Ordered (Sent).`,
                                          'success',
                                        ),
                                      )
                                      .catch((err) =>
                                        notify(
                                          err instanceof Error ? err.message : 'Failed to update purchase order.',
                                          'error',
                                        ),
                                      )
                                  }
                                  className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 hover:underline font-medium"
                                >
                                  <Send className="w-3 h-3" />
                                  Mark Sent
                                </button>
                              </>
                            )}
                            {canReceive && (
                              <button
                                type="button"
                                onClick={() => openReceiveModal(po)}
                                className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline font-semibold"
                              >
                                <PackageCheck className="w-3.5 h-3.5" />
                                Receive Goods
                              </button>
                            )}
                            {canManageBills &&
                              (po.status === 'partially_received' || po.status === 'received') && (
                                <button
                                  type="button"
                                  onClick={() => openCreateBillModal(po)}
                                  className="text-slate-700 dark:text-slate-300 hover:underline font-medium"
                                >
                                  Create Bill
                                </button>
                              )}
                            {canManagePurchases &&
                              (po.status === 'draft' || po.status === 'sent') &&
                              receivedUnits === 0 && (
                                <button
                                  type="button"
                                  onClick={() => setCancelPoTarget(po)}
                                  className="text-red-600 dark:text-red-400 hover:underline"
                                >
                                  Cancel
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
                {paginatedPos.map((po) => {
                  const orderedUnits = (po.items || []).reduce(
                    (s, it) => s + Number(it.quantity || 0),
                    0,
                  );
                  const receivedUnits = (po.items || []).reduce(
                    (s, it) => s + Number(it.receivedQuantity || 0),
                    0,
                  );
                  const canReceive =
                    canManagePurchases &&
                    (po.status === 'sent' || po.status === 'partially_received');
                  return (
                    <div key={po.id} className="p-4 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-mono font-semibold text-sm text-slate-900 dark:text-slate-100">
                            {po.orderNumber}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {po.supplierName || po.supplierId}
                          </div>
                        </div>
                        <StatusText
                          tone={
                            po.status === 'received'
                              ? 'success'
                              : po.status === 'partially_received'
                                ? 'info'
                                : po.status === 'cancelled'
                                  ? 'danger'
                                  : po.status === 'sent'
                                    ? 'warning'
                                    : 'muted'
                          }
                          label={po.status.replace('_', ' ')}
                        />
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          {receivedUnits}/{orderedUnits} units
                        </span>
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                          {formatCurrency(po.totalAmount, currency)}
                        </span>
                      </div>
                      <div className="flex flex-wrap justify-end gap-3 text-xs pt-1">
                        <button
                          type="button"
                          onClick={() => setPreviewDoc({ type: 'po', po })}
                          className="text-slate-600 dark:text-slate-400 font-medium"
                        >
                          View / Print
                        </button>
                        {canReceive && (
                          <button
                            type="button"
                            onClick={() => openReceiveModal(po)}
                            className="text-blue-600 dark:text-blue-400 font-semibold"
                          >
                            Receive Goods
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <PaginationBar
                page={page}
                totalPages={posTotalPages}
                totalItems={filteredPos.length}
                pageSize={PAGE_SIZE}
                onPageChange={setPage}
                itemLabel="orders"
              />
            </>
          )}
        </div>
      )}

      {/* Goods Received (GRNs) Tab */}
      {tab === 'receipts' && (
        <div className="ui-card overflow-hidden">
          {filteredReceipts.length === 0 ? (
            <EmptyState
              icon={PackageCheck}
              title="No goods received notes posted"
              description="Mark a purchase order as Sent and receive items into a warehouse to generate a traceable GRN."
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-semibold">
                    <tr>
                      <th className="px-4 py-3">GRN #</th>
                      <th className="px-4 py-3">PO #</th>
                      <th className="px-4 py-3">Supplier</th>
                      <th className="px-4 py-3">Warehouse</th>
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3 text-right">Units Received</th>
                      <th className="px-4 py-3 text-right">Received Value</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {paginatedReceipts.map((grn) => {
                      const po = purchaseOrders.find((p) => p.id === grn.purchaseOrderId);
                      const sup = suppliers.find((s) => s.id === grn.supplierId);
                      const wh = warehouses.find((w) => w.id === grn.warehouseId);
                      const totalUnits = (grn.items || []).reduce(
                        (s, it) => s + Number(it.receivedQuantity || 0),
                        0,
                      );
                      const totalVal = (grn.items || []).reduce(
                        (s, it) => s + Number(it.lineTotal || 0),
                        0,
                      );
                      return (
                        <tr key={grn.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                          <td className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {grn.receiptNumber}
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-300">
                            {po?.orderNumber || grn.purchaseOrderId}
                          </td>
                          <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100">
                            {sup?.name || grn.supplierId}
                          </td>
                          <td className="px-4 py-3 text-slate-600 dark:text-slate-400">
                            {wh ? `${wh.name} (${wh.code})` : grn.warehouseId}
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                            {formatDate(
                              grn.createdAt || grn.receivedAt,
                              settings?.dateFormat,
                              settings?.timezone,
                              true,
                            )}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                            {totalUnits}
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                            {formatCurrency(totalVal, currency)}
                          </td>
                          <td className="px-4 py-3 text-right space-x-3 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setPreviewDoc({ type: 'grn', receipt: grn })}
                              className="text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 font-medium"
                            >
                              View / Print
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onOpenLabelSheet(
                                  (grn.items || []).map((it) => ({
                                    productId: it.productId,
                                    quantity: Math.max(1, Number(it.receivedQuantity || 1)),
                                  })),
                                )
                              }
                              className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline font-medium"
                            >
                              <Tags className="w-3.5 h-3.5" />
                              Print Labels
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                page={page}
                totalPages={receiptsTotalPages}
                totalItems={filteredReceipts.length}
                pageSize={PAGE_SIZE}
                onPageChange={setPage}
                itemLabel="receipts"
              />
            </>
          )}
        </div>
      )}

      {/* Supplier Bills Tab */}
      {tab === 'bills' && canManageBills && (
        <div className="ui-card overflow-hidden">
          {filteredBills.length === 0 ? (
            <EmptyState
              icon={FilePlus2}
              title="No supplier bills recorded"
              description="Bills are created automatically on goods receipt (when enabled) or manually from Record Bill."
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-semibold">
                    <tr>
                      <th className="px-4 py-3">Bill #</th>
                      <th className="px-4 py-3">Supplier</th>
                      <th className="px-4 py-3">PO Reference</th>
                      <th className="px-4 py-3">Due Date</th>
                      <th className="px-4 py-3 text-right">Total</th>
                      <th className="px-4 py-3 text-right">Paid</th>
                      <th className="px-4 py-3 text-right">Balance Due</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {paginatedBills.map((b) => {
                      const sup = suppliers.find((s) => s.id === b.supplierId);
                      const po = purchaseOrders.find((p) => p.id === b.purchaseOrderId);
                      const balance = Math.max(0, Number(b.totalAmount) - Number(b.paidAmount || 0));
                      return (
                        <tr key={b.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                          <td className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {b.billNumber}
                          </td>
                          <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100">
                            {sup?.name || b.supplierId}
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-400">
                            {po?.orderNumber || b.purchaseOrderId || '—'}
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                            {b.dueDate || '—'}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                            {formatCurrency(b.totalAmount, currency)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                            {formatCurrency(b.paidAmount, currency)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                            {formatCurrency(balance, currency)}
                          </td>
                          <td className="px-4 py-3 capitalize">
                            <StatusText
                              tone={
                                b.status === 'paid'
                                  ? 'success'
                                  : b.status === 'partially_paid'
                                    ? 'info'
                                    : 'danger'
                              }
                              label={b.status.replace('_', ' ')}
                            />
                          </td>
                          <td className="px-4 py-3 text-right">
                            {balance > 0.001 && (
                              <button
                                type="button"
                                onClick={() => openPayBillModal(b)}
                                className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline font-semibold"
                              >
                                <CreditCard className="w-3.5 h-3.5" />
                                Record Payment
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
                totalPages={billsTotalPages}
                totalItems={filteredBills.length}
                pageSize={PAGE_SIZE}
                onPageChange={setPage}
                itemLabel="bills"
              />
            </>
          )}
        </div>
      )}

      {/* Supplier Payments Tab */}
      {tab === 'payments' && canManageBills && (
        <div className="ui-card overflow-hidden">
          {filteredPayments.length === 0 ? (
            <EmptyState
              icon={CreditCard}
              title="No supplier payments recorded"
              description="Pay an unpaid supplier bill to record a settlement transaction and reduce accounts payable."
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-semibold">
                    <tr>
                      <th className="px-4 py-3">Payment #</th>
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3">Supplier</th>
                      <th className="px-4 py-3">Bill #</th>
                      <th className="px-4 py-3">Method</th>
                      <th className="px-4 py-3">Reference</th>
                      <th className="px-4 py-3 text-right">Amount Paid</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {paginatedPayments.map((p) => {
                      const sup = suppliers.find((s) => s.id === p.supplierId);
                      const bill = supplierBills.find((b) => b.id === p.billId);
                      return (
                        <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                          <td className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {p.paymentNumber}
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                            {formatDate(p.createdAt, settings?.dateFormat, settings?.timezone, true)}
                          </td>
                          <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100">
                            {sup?.name || p.supplierId}
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-400">
                            {bill?.billNumber || p.billId || '—'}
                          </td>
                          <td className="px-4 py-3 text-slate-700 dark:text-slate-300">{p.method}</td>
                          <td className="px-4 py-3 font-mono text-slate-500 dark:text-slate-400">
                            {p.reference || '—'}
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                            {formatCurrency(p.amount, currency)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                page={page}
                totalPages={paymentsTotalPages}
                totalItems={filteredPayments.length}
                pageSize={PAGE_SIZE}
                onPageChange={setPage}
                itemLabel="payments"
              />
            </>
          )}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(cancelPoTarget)}
        onClose={() => setCancelPoTarget(null)}
        onConfirm={handleConfirmCancelPo}
        loading={cancellingPo}
        variant="danger"
        title="Cancel Purchase Order"
        description={
          cancelPoTarget
            ? `Cancel purchase order ${cancelPoTarget.orderNumber} for ${cancelPoTarget.supplierName || cancelPoTarget.supplierId}?`
            : ''
        }
        detailNote="Cancelled purchase orders cannot receive stock or be reopened."
        confirmLabel="Cancel Order"
      />

      {/* Create / Edit Purchase Order Modal */}
      <Modal
        open={poModalOpen}
        onClose={() => setPoModalOpen(false)}
        title={editingPo ? `Edit Purchase Order ${editingPo.orderNumber}` : 'Create Purchase Order'}
        subtitle="Stock levels remain unchanged until goods are physically received via a GRN."
        maxWidthClass="max-w-4xl"
      >
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Supplier *
              </label>
              <select
                value={poSupplierId}
                onChange={(e) => handlePoSupplierChange(e.target.value)}
                className="ui-select w-full"
              >
                <option value="">Select supplier...</option>
                {activeSuppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} {s.city ? `(${s.city})` : ''}
                  </option>
                ))}
              </select>
              {selectedSupplier && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  Lead time: {selectedSupplier.deliveryLeadDays ?? 3} days · Reliability:{' '}
                  {selectedSupplier.reliabilityRating ?? 4}/5 · {selectedSupplier.phone || 'No phone'}
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Order Date
              </label>
              <input
                type="date"
                value={poOrderDate}
                onChange={(e) => setPoOrderDate(e.target.value)}
                className="ui-input"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Expected Delivery
              </label>
              <input
                type="date"
                value={poExpectedDate}
                onChange={(e) => setPoExpectedDate(e.target.value)}
                className="ui-input"
              />
            </div>
          </div>

          <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Order Line Items ({poLines.length})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPoScannerOpen(true)}
                  className="ui-btn-secondary h-7 px-2.5 text-xs"
                >
                  <ScanBarcode className="w-3.5 h-3.5" />
                  Scan Part
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!activeProducts.length) return;
                    const first = activeProducts[0];
                    setPoLines((prev) => [
                      ...prev,
                      {
                        productId: first.id,
                        quantity: '1',
                        unitCost: String(getNegotiatedCost(poSupplierId, first.id)),
                        discount: '0',
                      },
                    ]);
                  }}
                  className="inline-flex items-center gap-1 h-7 px-2.5 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 rounded hover:bg-blue-100 dark:hover:bg-blue-900/50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Line
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50/70 dark:bg-slate-900/40 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                  <tr>
                    <th className="px-3 py-2">Spare Part</th>
                    <th className="px-3 py-2 w-24 text-right">Qty</th>
                    <th className="px-3 py-2 w-32 text-right">Unit Cost ({currency})</th>
                    <th className="px-3 py-2 w-28 text-right">Discount</th>
                    <th className="px-3 py-2 w-32 text-right">Line Total</th>
                    <th className="px-2 py-2 w-8" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {poLines.map((line, idx) => {
                    const computed = poCalculations.computedLines[idx];
                    return (
                      <tr key={idx}>
                        <td className="px-3 py-2">
                          <select
                            value={line.productId}
                            onChange={(e) => {
                              const pid = e.target.value;
                              const cost = getNegotiatedCost(poSupplierId, pid);
                              setPoLines((prev) =>
                                prev.map((it, i) =>
                                  i === idx ? { ...it, productId: pid, unitCost: String(cost) } : it,
                                ),
                              );
                            }}
                            className="ui-select-sm w-full"
                          >
                            {activeProducts.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} ({p.sku}) · Stock: {p.stockQty}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="number"
                            min="1"
                            step="1"
                            value={line.quantity}
                            onChange={(e) =>
                              setPoLines((prev) =>
                                prev.map((it, i) =>
                                  i === idx ? { ...it, quantity: e.target.value } : it,
                                ),
                              )
                            }
                            className="ui-input-sm font-mono text-right"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={line.unitCost}
                            onChange={(e) =>
                              setPoLines((prev) =>
                                prev.map((it, i) =>
                                  i === idx ? { ...it, unitCost: e.target.value } : it,
                                ),
                              )
                            }
                            className="ui-input-sm font-mono text-right"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={line.discount}
                            onChange={(e) =>
                              setPoLines((prev) =>
                                prev.map((it, i) =>
                                  i === idx ? { ...it, discount: e.target.value } : it,
                                ),
                              )
                            }
                            className="ui-input-sm font-mono text-right"
                          />
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                          {formatCurrency(computed?.lineTotal || 0, currency)}
                        </td>
                        <td className="px-2 py-2 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              setPoLines((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                            aria-label="Remove item"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Payment Terms
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={poPaymentTerms}
                  onChange={(e) => setPoPaymentTerms(e.target.value)}
                  className="ui-input-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Order Notes / Delivery Instructions
                </label>
                <textarea
                  rows={2}
                  maxLength={1500}
                  value={poNotes}
                  onChange={(e) => setPoNotes(e.target.value)}
                  className="ui-input-sm h-auto py-2"
                />
              </div>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg p-4 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">Subtotal</span>
                <span className="font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                  {formatCurrency(poCalculations.subtotal, currency)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">Discounts</span>
                <span className="font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                  -{formatCurrency(poCalculations.discountTotal, currency)}
                </span>
              </div>
              {settings?.taxEnabled && (
                <div className="flex justify-between">
                  <span className="text-slate-600 dark:text-slate-400">
                    {settings.taxLabel} ({settings.defaultTaxRate}%)
                  </span>
                  <span className="font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                    {formatCurrency(poCalculations.taxTotal, currency)}
                  </span>
                </div>
              )}
              <div className="flex justify-between border-t border-slate-200 dark:border-slate-700 pt-2 text-sm font-bold text-slate-900 dark:text-slate-100">
                <span>Order Total</span>
                <span className="font-mono tabular-nums">
                  {formatCurrency(poCalculations.totalAmount, currency)}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setPoModalOpen(false)}
              className="ui-btn-secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={poSaving}
              onClick={() => void handleSavePo('draft')}
              className="ui-btn-secondary"
            >
              Save as Draft
            </button>
            <button
              type="button"
              disabled={poSaving}
              onClick={() => void handleSavePo('sent')}
              className="ui-btn-primary"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {poSaving ? 'Saving...' : 'Save & Mark Ordered (Sent)'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Receive Goods (GRN) Modal */}
      <Modal
        open={receiveModalOpen}
        onClose={() => setReceiveModalOpen(false)}
        title={`Receive Goods — ${receivingPo?.orderNumber || ''}`}
        subtitle="Creates a Goods Received Note (GRN), posts atomic warehouse stock movements, and updates PO status."
        maxWidthClass="max-w-3xl"
      >
        <form onSubmit={handleConfirmReceive} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Receiving Warehouse *
              </label>
              <select
                required
                value={receiveWarehouseId}
                onChange={(e) => setReceiveWarehouseId(e.target.value)}
                className="ui-select w-full"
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
            <div className="flex items-end gap-2">
              <button
                type="button"
                onClick={() =>
                  setReceiveLines((prev) =>
                    prev.map((l) => ({ ...l, receiveQty: String(l.remainingQty) })),
                  )
                }
                className="inline-flex items-center h-9 px-3 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 rounded-md hover:bg-blue-100 dark:hover:bg-blue-900/50"
              >
                Fill All Remaining
              </button>
              <button
                type="button"
                onClick={() =>
                  setReceiveLines((prev) => prev.map((l) => ({ ...l, receiveQty: '0' })))
                }
                className="ui-btn-secondary"
              >
                Clear Quantities
              </button>
            </div>
          </div>

          <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-semibold">
                <tr>
                  <th className="px-3 py-2.5">Spare Part</th>
                  <th className="px-3 py-2.5 text-right">Ordered</th>
                  <th className="px-3 py-2.5 text-right">Received</th>
                  <th className="px-3 py-2.5 text-right">Remaining</th>
                  <th className="px-3 py-2.5 text-right w-28">Receive Now</th>
                  <th className="px-3 py-2.5 text-right w-32">Unit Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {receiveLines.map((line, idx) => (
                  <tr key={line.productId}>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {line.productName}
                      </div>
                      <div className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                        {line.sku}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {line.orderedQty}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {line.alreadyReceived}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                      {line.remainingQty}
                    </td>
                    <td className="px-3 py-2.5">
                      <input
                        type="number"
                        min="0"
                        max={line.remainingQty}
                        step="1"
                        disabled={line.remainingQty === 0}
                        value={line.receiveQty}
                        onChange={(e) =>
                          setReceiveLines((prev) =>
                            prev.map((it, i) =>
                              i === idx ? { ...it, receiveQty: e.target.value } : it,
                            ),
                          )
                        }
                        className="ui-input-sm font-mono text-right"
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        disabled={line.remainingQty === 0}
                        value={line.unitCost}
                        onChange={(e) =>
                          setReceiveLines((prev) =>
                            prev.map((it, i) =>
                              i === idx ? { ...it, unitCost: e.target.value } : it,
                            ),
                          )
                        }
                        className="ui-input-sm font-mono text-right"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {canManageBills && (
            <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-md p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={autoCreateBill}
                  onChange={(e) => setAutoCreateBill(e.target.checked)}
                />
                Automatically generate Supplier Bill for this received value
              </label>
              {autoCreateBill && (
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-slate-600 dark:text-slate-400">Due Date</span>
                  <input
                    type="date"
                    value={billDueDate}
                    onChange={(e) => setBillDueDate(e.target.value)}
                    className="ui-input-sm w-auto"
                  />
                </div>
              )}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Receiving Notes / Waybill Reference
            </label>
            <textarea
              rows={2}
              maxLength={1000}
              value={receiveNotes}
              onChange={(e) => setReceiveNotes(e.target.value)}
              placeholder="Delivery note #, inspection status, partial shipment note..."
              className="ui-input-sm h-auto py-2"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setReceiveModalOpen(false)}
              className="ui-btn-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={receivingSaving}
              className="ui-btn-primary"
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              {receivingSaving ? 'Posting GRN...' : 'Confirm & Post Goods Receipt'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Create Supplier Bill Modal */}
      <Modal
        open={billModalOpen}
        onClose={() => setBillModalOpen(false)}
        title="Record Supplier Bill"
        subtitle="Track supplier payables linked to a purchase order or direct supplier invoice."
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSaveBill} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Supplier *
            </label>
            <select
              required
              value={billSupplierId}
              onChange={(e) => setBillSupplierId(e.target.value)}
              className="ui-select w-full"
            >
              <option value="">Select supplier...</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Linked Purchase Order (optional)
            </label>
            <select
              value={billPoId}
              onChange={(e) => {
                const nextPoId = e.target.value;
                setBillPoId(nextPoId);
                const po = purchaseOrders.find((p) => p.id === nextPoId);
                if (po && !billAmountInput) {
                  setBillAmountInput(String(po.totalAmount));
                }
              }}
              className="ui-select w-full"
            >
              <option value="">Standalone Supplier Invoice</option>
              {purchaseOrders
                .filter((p) => !billSupplierId || p.supplierId === billSupplierId)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.orderNumber} — {formatCurrency(p.totalAmount, currency)}
                  </option>
                ))}
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Bill / Invoice Number (leave blank to auto-number)
              </label>
              <input
                type="text"
                maxLength={80}
                value={billNumberInput}
                onChange={(e) => setBillNumberInput(e.target.value)}
                placeholder="BL-000001 or SUP-INV-..."
                className="ui-input font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Bill Amount ({currency}) *
              </label>
              <input
                type="number"
                required
                min="0.01"
                step="any"
                value={billAmountInput}
                onChange={(e) => setBillAmountInput(e.target.value)}
                className="ui-input font-mono"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Due Date
            </label>
            <input
              type="date"
              value={billDueInput}
              onChange={(e) => setBillDueInput(e.target.value)}
              className="ui-input"
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setBillModalOpen(false)}
              className="ui-btn-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={billSaving}
              className="ui-btn-primary"
            >
              {billSaving ? 'Saving...' : 'Save Supplier Bill'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Record Supplier Payment Modal */}
      <Modal
        open={paymentModalOpen}
        onClose={() => setPaymentModalOpen(false)}
        title={`Record Payment — ${payingBill?.billNumber || ''}`}
        subtitle="Updates bill status and supplier outstanding balance atomically."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleConfirmPayment} className="space-y-4">
          {payingBill && (
            <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-md p-3 text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">Total Bill</span>
                <span className="font-mono font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                  {formatCurrency(payingBill.totalAmount, currency)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">Already Paid</span>
                <span className="font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {formatCurrency(payingBill.paidAmount, currency)}
                </span>
              </div>
              <div className="flex justify-between font-semibold border-t border-slate-200 dark:border-slate-700 pt-1 text-slate-900 dark:text-slate-100">
                <span>Remaining Balance</span>
                <span className="font-mono text-amber-600 dark:text-amber-400 tabular-nums">
                  {formatCurrency(
                    Math.max(0, payingBill.totalAmount - (payingBill.paidAmount || 0)),
                    currency,
                  )}
                </span>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Payment Amount ({currency}) *
            </label>
            <input
              type="number"
              required
              min="0.01"
              step="any"
              value={payAmount}
              onChange={(e) => setPayAmount(e.target.value)}
              className="ui-input font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Payment Method *
            </label>
            <select
              value={payMethod}
              onChange={(e) => setPayMethod(e.target.value)}
              className="ui-select w-full"
            >
              {(settings?.paymentMethods || ['Cash', 'Bank transfer', 'Mobile money', 'Other']).map(
                (m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ),
              )}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Transaction Reference / Receipt #
            </label>
            <input
              type="text"
              maxLength={120}
              value={payReference}
              onChange={(e) => setPayReference(e.target.value)}
              placeholder="e.g. CRDB-TXN-89412 or M-Pesa ref"
              className="ui-input font-mono"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setPaymentModalOpen(false)}
              className="ui-btn-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={paySaving}
              className="ui-btn-primary"
            >
              {paySaving ? 'Recording...' : 'Record Payment'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Printable PO / GRN Document Modal — white-paper preserved for print accuracy */}
      <Modal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        title={
          previewDoc?.type === 'po'
            ? `Purchase Order ${previewDoc.po.orderNumber}`
            : `Goods Received Note ${previewDoc?.receipt.receiptNumber || ''}`
        }
        maxWidthClass="max-w-3xl"
        printable
        footer={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void downloadDocumentPdf()}
              className="ui-btn-secondary"
            >
              <Download className="w-3.5 h-3.5" />
              Download PDF
            </button>
            <button
              type="button"
              onClick={() => triggerModalPrint()}
              className="ui-btn-primary"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Document
            </button>
          </div>
        }
      >
        {previewDoc && (
          <div className="bg-white text-slate-900 border border-slate-200 rounded-md p-6 space-y-6">
            <div className="flex items-start justify-between gap-6 border-b border-slate-200 pb-5">
              <div className="flex items-start gap-4">
                <SignedImage
                  storagePath={organization?.logoStoragePath}
                  alt={organization?.name || 'Business Logo'}
                  entityType="business"
                  className="w-14 h-14 rounded object-contain bg-white border border-slate-200"
                />
                <div>
                  <h3 className="text-base font-bold text-slate-900">{organization?.name}</h3>
                  <p className="text-xs text-slate-600">
                    {[organization?.address, organization?.city, organization?.country]
                      .filter(Boolean)
                      .join(', ')}
                  </p>
                  <p className="text-xs font-mono text-slate-500">
                    {[organization?.phone, organization?.email].filter(Boolean).join(' · ')}
                  </p>
                </div>
              </div>
              <div className="text-right">
                <div className="text-sm font-bold text-blue-700">
                  {previewDoc.type === 'po' ? 'PURCHASE ORDER' : 'GOODS RECEIVED NOTE'}
                </div>
                <div className="text-xs font-mono font-semibold text-slate-900 mt-0.5">
                  {previewDoc.type === 'po'
                    ? previewDoc.po.orderNumber
                    : previewDoc.receipt.receiptNumber}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {previewDoc.type === 'po'
                    ? previewDoc.po.orderDate ||
                      formatDate(previewDoc.po.createdAt, settings?.dateFormat, settings?.timezone)
                    : formatDate(
                        previewDoc.receipt.createdAt,
                        settings?.dateFormat,
                        settings?.timezone,
                        true,
                      )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 text-xs">
              <div>
                <div className="text-slate-500 font-medium">Supplier</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {suppliers.find(
                    (s) =>
                      s.id ===
                      (previewDoc.type === 'po'
                        ? previewDoc.po.supplierId
                        : previewDoc.receipt.supplierId),
                  )?.name ||
                    (previewDoc.type === 'po'
                      ? previewDoc.po.supplierName
                      : previewDoc.receipt.supplierId)}
                </div>
              </div>
              <div className="text-right">
                {previewDoc.type === 'po' ? (
                  <>
                    <div className="text-slate-500 font-medium">Status / Terms</div>
                    <div className="font-medium text-slate-900 mt-0.5 capitalize">
                      {previewDoc.po.status.replace('_', ' ')} ·{' '}
                      {previewDoc.po.paymentTerms || 'Standard'}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="text-slate-500 font-medium">Destination Warehouse</div>
                    <div className="font-medium text-slate-900 mt-0.5">
                      {warehouses.find((w) => w.id === previewDoc.receipt.warehouseId)?.name ||
                        previewDoc.receipt.warehouseId}
                    </div>
                  </>
                )}
              </div>
            </div>

            <table className="w-full text-xs text-left border border-slate-200 rounded-md overflow-hidden">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="px-3 py-2">SKU</th>
                  <th className="px-3 py-2">Part Name</th>
                  <th className="px-3 py-2 text-right">
                    {previewDoc.type === 'po' ? 'Ordered Qty' : 'Received Qty'}
                  </th>
                  <th className="px-3 py-2 text-right">Unit Cost</th>
                  <th className="px-3 py-2 text-right">Line Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(previewDoc.type === 'po'
                  ? previewDoc.po.items
                  : previewDoc.receipt.items
                ).map((it, idx) => (
                  <tr key={idx}>
                    <td className="px-3 py-2 font-mono text-slate-600">{it.sku || '—'}</td>
                    <td className="px-3 py-2 font-medium text-slate-900">
                      {it.productName || it.productId}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {previewDoc.type === 'po'
                        ? (it as PurchaseOrder['items'][number]).quantity
                        : (it as PurchaseReceipt['items'][number]).receivedQuantity}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {formatCurrency(it.unitCost, currency)}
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
                {(previewDoc.type === 'po' ? previewDoc.po.notes : previewDoc.receipt.notes) ||
                  'Powered by MENTORY'}
              </div>
              <div className="text-right space-y-1">
                <div className="text-sm font-bold text-slate-900 font-mono tabular-nums">
                  Total:{' '}
                  {formatCurrency(
                    previewDoc.type === 'po'
                      ? previewDoc.po.totalAmount
                      : previewDoc.receipt.items.reduce(
                          (s, it) => s + Number(it.lineTotal || 0),
                          0,
                        ),
                    currency,
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </Modal>

      <BarcodeScannerModal
        open={poScannerOpen}
        onClose={() => setPoScannerOpen(false)}
        onCodeDetected={handlePoBarcodeAdd}
      />
    </div>
  );
}
