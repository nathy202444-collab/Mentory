import React, { useMemo, useState } from 'react';
import { Download, FileText, Printer } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { formatDate } from '../lib/formatters';
import { generateBusinessDocumentPdf } from '../lib/pdfDocuments';
import type {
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
  Supplier,
  SupplierBill,
  SupplierPayment,
} from '../types/mentory';
import { ReportsAnalyticsView, type ReportSectionTab } from '../components/reports/ReportsAnalyticsView';
import { SignedImage } from '../components/ui/SignedImage';
import { useToast } from '../components/ui/Toast';

interface ModuleWorkspacePageProps {
  module: Extract<NavModuleId, 'reports' | 'documents'>;
  products: Product[];
  categories: Category[];
  suppliers: Supplier[];
  customers?: Customer[];
  purchaseOrders: PurchaseOrder[];
  purchaseReceipts?: PurchaseReceipt[];
  supplierBills?: SupplierBill[];
  supplierPayments?: SupplierPayment[];
  quotations?: Quotation[];
  salesOrders?: SalesOrder[];
  invoices: Invoice[];
  customerPayments?: CustomerPayment[];
  salesReturns?: SalesReturn[];
  movements: InventoryMovement[];
  auditLogs?: AuditLog[];
  initialReportTab?: ReportSectionTab;
  onNavigate: (module: NavModuleId) => void;
}

export function ModuleWorkspacePage({
  module,
  products,
  categories,
  suppliers,
  customers = [],
  purchaseOrders,
  purchaseReceipts = [],
  supplierBills = [],
  supplierPayments = [],
  quotations = [],
  salesOrders = [],
  invoices,
  customerPayments = [],
  salesReturns = [],
  movements,
  auditLogs = [],
  initialReportTab,
  onNavigate,
}: ModuleWorkspacePageProps) {
  const { organization, settings } = useAuth();
  const { notify } = useToast();

  const [selectedTemplate, setSelectedTemplate] = useState<
    'invoice' | 'quotation' | 'sales_order' | 'receipt' | 'sales_return' | 'purchase_order' | 'grn'
  >('invoice');
  const [pdfGenerating, setPdfGenerating] = useState(false);

  const activeProducts = useMemo(
    () => products.filter((p) => p.status !== 'archived'),
    [products],
  );

  if (module === 'reports') {
    return (
      <ReportsAnalyticsView
        products={products}
        categories={categories}
        suppliers={suppliers}
        customers={customers}
        purchaseOrders={purchaseOrders}
        purchaseReceipts={purchaseReceipts}
        supplierBills={supplierBills}
        supplierPayments={supplierPayments}
        invoices={invoices}
        customerPayments={customerPayments}
        salesReturns={salesReturns}
        movements={movements}
        auditLogs={auditLogs}
        initialTab={initialReportTab}
      />
    );
  }

  // Documents module: preview print-ready MENTORY business letterhead & PDF export across all 7 doc types
  const docTitleMap = {
    invoice: 'TAX INVOICE',
    quotation: 'PRICE QUOTATION',
    sales_order: 'SALES ORDER',
    receipt: 'PAYMENT RECEIPT',
    sales_return: 'SALES RETURN / CREDIT NOTE',
    purchase_order: 'PURCHASE ORDER',
    grn: 'GOODS RECEIVED NOTE',
  };
  const prefixMap = {
    invoice: settings?.documentPrefixes?.invoice || 'INV',
    quotation: settings?.documentPrefixes?.quotation || 'QTN',
    sales_order: settings?.documentPrefixes?.salesOrder || 'SO',
    receipt: settings?.documentPrefixes?.receipt || 'RCT',
    sales_return: settings?.documentPrefixes?.creditNote || 'CN',
    purchase_order: settings?.documentPrefixes?.purchaseOrder || 'PO',
    grn: settings?.documentPrefixes?.goodsReceived || 'GRN',
  };

  const handleDownloadTemplatePdf = async () => {
    setPdfGenerating(true);
    try {
      await generateBusinessDocumentPdf({
        organization,
        settings,
        payload: {
          documentTitle: docTitleMap[selectedTemplate],
          documentNumber: `${prefixMap[selectedTemplate]}-TEMPLATE`,
          documentDate: formatDate(new Date(), settings?.dateFormat, settings?.timezone),
          partyLabel: selectedTemplate === 'purchase_order' || selectedTemplate === 'grn' ? 'Supplier' : 'Customer',
          partyName: 'Sample Automotive Partner',
          rows: activeProducts.slice(0, 3).map((p) => ({
            sku: p.sku,
            description: p.name,
            qty: 1,
            unitAmount: p.sellingPrice,
            lineTotal: p.sellingPrice,
          })),
          summaryRows: [
            {
              label: 'Template Status',
              value: settings?.taxEnabled
                ? `${settings.defaultTaxRate}% ${settings.taxLabel} Active`
                : 'Tax Disabled',
              bold: true,
            },
          ],
          notes: 'Official MENTORY business letterhead template using your Supabase-stored logo.',
          filename: `${prefixMap[selectedTemplate]}-TEMPLATE`,
        },
      });
      notify('Sample PDF generated with your business logo.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to generate sample PDF.', 'error');
    } finally {
      setPdfGenerating(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Business Documents & Templates</h1>
          <p className="text-sm text-slate-500">
            Print-ready MENTORY templates featuring your Supabase-stored business logo and sequential document numbering.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={pdfGenerating}
            onClick={() => void handleDownloadTemplatePdf()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            {pdfGenerating ? 'Generating...' : 'Download Sample PDF'}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            Print Letterhead
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-md w-fit no-print">
        {(
          [
            ['invoice', 'Invoice'],
            ['quotation', 'Quotation'],
            ['sales_order', 'Sales Order'],
            ['receipt', 'Payment Receipt'],
            ['sales_return', 'Credit Note'],
            ['purchase_order', 'Purchase Order'],
            ['grn', 'Goods Received Note'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSelectedTemplate(id)}
            className={`px-3 py-1.5 text-xs font-medium rounded ${
              selectedTemplate === id
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-8 max-w-3xl space-y-6">
        <div className="flex items-start justify-between gap-6 border-b border-slate-200 pb-6">
          <div className="flex items-start gap-4">
            <SignedImage
              storagePath={organization?.logoStoragePath}
              alt={organization?.name || 'Business Logo'}
              entityType="business"
              className="w-16 h-16 rounded object-contain"
            />
            <div>
              <h2 className="text-lg font-bold text-slate-900">{organization?.name}</h2>
              <p className="text-xs text-slate-600 mt-0.5">
                {[organization?.address, organization?.city, organization?.country]
                  .filter(Boolean)
                  .join(', ')}
              </p>
              <p className="text-xs text-slate-500 font-mono mt-0.5">
                {[organization?.phone, organization?.email, organization?.taxId ? `TIN: ${organization.taxId}` : '']
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
          </div>

          <div className="text-right">
            <div className="text-base font-bold text-blue-700 tracking-wide">
              {docTitleMap[selectedTemplate]}
            </div>
            <div className="text-xs font-mono text-slate-700 mt-1">
              {prefixMap[selectedTemplate]}-000001
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              {formatDate(new Date(), settings?.dateFormat, settings?.timezone)}
            </div>
          </div>
        </div>

        <div className="border border-dashed border-slate-300 rounded-md p-6 text-center space-y-2 text-xs text-slate-500">
          <FileText className="w-6 h-6 text-slate-400 mx-auto" />
          <p className="font-medium text-slate-700">
            Template Letterhead Active — Powered by MENTORY
          </p>
          <p>
            Active issued documents: {invoices.length} Invoice(s), {quotations.length} Quotation(s),{' '}
            {salesOrders.length} Sales Order(s), {customerPayments.length} Receipt(s),{' '}
            {salesReturns.length} Credit Note(s), {purchaseOrders.length} Purchase Order(s), and{' '}
            {purchaseReceipts.length} GRN(s). Tax:{' '}
            {settings?.taxEnabled ? `${settings.defaultTaxRate}% ${settings.taxLabel}` : 'Disabled'}.
          </p>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-5 max-w-3xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
        <div className="text-xs text-slate-600">
          <span className="font-semibold text-slate-900">
            Print or export PDFs for any issued transaction
          </span>{' '}
          directly from Sales or Purchases with your Supabase business logo embedded.
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('sales')}
            className="px-3.5 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 whitespace-nowrap"
          >
            Open Sales Documents
          </button>
          <button
            type="button"
            onClick={() => onNavigate('purchases')}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
          >
            Open Purchases Documents
          </button>
        </div>
      </div>
    </div>
  );
}
