import React, { useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, Upload } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  downloadProductsCsvTemplate,
  validateProductCsv,
  type ProductCsvValidationResult,
} from '../../lib/csvImport';
import { formatCurrency } from '../../lib/formatters';
import { importProductsFromCsvBatch } from '../../lib/inventoryService';
import type { Category, Product, Supplier } from '../../types/mentory';
import { Modal } from '../ui/Modal';
import { useToast } from '../ui/Toast';

interface ProductCsvImportModalProps {
  open: boolean;
  onClose: () => void;
  categories: Category[];
  suppliers: Supplier[];
  existingProducts: Product[];
}

export function ProductCsvImportModal({
  open,
  onClose,
  categories,
  suppliers,
  existingProducts,
}: ProductCsvImportModalProps) {
  const { organization, settings, userProfile, warehouses } = useAuth();
  const { notify } = useToast();
  const currency = settings?.currency || 'TZS';

  const [fileName, setFileName] = useState('');
  const [csvText, setCsvText] = useState('');
  const [importing, setImporting] = useState(false);

  const defaultWarehouseId =
    settings?.defaultWarehouseId || warehouses.find((w) => w.isDefault)?.id || warehouses[0]?.id || '';

  const validation: ProductCsvValidationResult | null = useMemo(() => {
    if (!csvText.trim()) return null;
    return validateProductCsv({
      csvText,
      categories,
      warehouses,
      suppliers,
      existingProducts,
      defaultWarehouseId,
    });
  }, [csvText, categories, warehouses, suppliers, existingProducts, defaultWarehouseId]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      notify('CSV file must be 5 MB or smaller.', 'error');
      return;
    }
    const text = await file.text();
    setFileName(file.name);
    setCsvText(text);
    e.target.value = '';
  };

  const handleCommitImport = async () => {
    if (!organization || !settings || !userProfile || !validation || validation.validRows.length === 0) {
      return;
    }
    setImporting(true);
    try {
      const res = await importProductsFromCsvBatch({
        organizationId: organization.id,
        settings,
        actorUid: userProfile.uid,
        actorName: userProfile.displayName,
        rows: validation.validRows,
      });
      notify(
        `Imported ${res.importedCount} spare part(s) with opening stock movements and audit trail.`,
        'success',
      );
      setFileName('');
      setCsvText('');
      onClose();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'CSV import failed.', 'error');
    } finally {
      setImporting(false);
    }
  };

  const resetAndClose = () => {
    if (importing) return;
    setFileName('');
    setCsvText('');
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={resetAndClose}
      title="Import Spare Parts from CSV"
      subtitle="Validate SKUs, categories, pricing, and opening stock before writing atomic inventory records."
      maxWidthClass="max-w-4xl"
    >
      <div className="space-y-5">
        <div className="bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 rounded-md p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              1. Download Template & Prepare Spare-Parts Rows
            </div>
            <p>
              Leave <span className="font-mono">SKU</span> blank to auto-generate sequential MENTORY codes using your SKU rules. Category & Warehouse can match either Name or Code.
            </p>
          </div>
          <button
            type="button"
            onClick={() => downloadProductsCsvTemplate(categories, warehouses)}
            className="ui-btn-secondary"
          >
            <Download className="w-3.5 h-3.5" />
            Download CSV Template
          </button>
        </div>

        <label className="block border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-lg p-6 text-center cursor-pointer hover:border-blue-600 dark:hover:border-blue-500 hover:bg-blue-50/20 dark:hover:bg-blue-950/20 transition-colors">
          <input type="file" accept=".csv,text/csv" onChange={handleFileChange} className="hidden" />
          <FileSpreadsheet className="w-7 h-7 text-slate-400 dark:text-slate-500 mx-auto" />
          <div className="mt-2 text-sm font-medium text-slate-800 dark:text-slate-200">
            {fileName ? `Selected file: ${fileName}` : 'Click to select a .csv spare-parts file'}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            UTF-8 CSV up to 5 MB · Duplicate SKUs and invalid numbers are flagged before import
          </div>
        </label>

        {validation && (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <div className="ui-card p-3">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Total Rows Parsed</div>
                <div className="text-base font-bold font-mono text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                  {validation.totalDataRows}
                </div>
              </div>
              <div className="bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 rounded-lg p-3">
                <div className="text-[11px] text-emerald-800 dark:text-emerald-300">Valid & Ready to Import</div>
                <div className="text-base font-bold font-mono text-emerald-800 dark:text-emerald-300 tabular-nums mt-0.5">
                  {validation.validRows.length}
                </div>
              </div>
              <div
                className={`border rounded-lg p-3 ${
                  validation.errors.length > 0
                    ? 'bg-red-50/60 dark:bg-red-950/30 border-red-200 dark:border-red-900/60 text-red-800 dark:text-red-300'
                    : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                <div className="text-[11px]">Validation Errors</div>
                <div className="text-base font-bold font-mono tabular-nums mt-0.5">
                  {validation.errors.length}
                </div>
              </div>
            </div>

            {validation.errors.length > 0 && (
              <div className="border border-red-200 dark:border-red-900/60 bg-red-50/50 dark:bg-red-950/25 rounded-md overflow-hidden">
                <div className="px-3.5 py-2 bg-red-100/70 dark:bg-red-950/60 border-b border-red-200 dark:border-red-900/60 flex items-center gap-2 text-xs font-semibold text-red-900 dark:text-red-200">
                  <AlertCircle className="w-3.5 h-3.5" />
                  Rows with Errors (skipped unless fixed)
                </div>
                <div className="max-h-40 overflow-y-auto divide-y divide-red-100 dark:divide-red-900/40 text-xs">
                  {validation.errors.map((err, idx) => (
                    <div key={`${err.rowNumber}-${idx}`} className="px-3.5 py-2 flex items-start gap-3">
                      <span className="font-mono text-red-700 dark:text-red-400 shrink-0">
                        Row {err.rowNumber}
                      </span>
                      <span className="font-medium text-slate-900 dark:text-slate-100 shrink-0 max-w-[180px] truncate">
                        {err.namePreview}
                      </span>
                      <span className="text-red-800 dark:text-red-300">{err.error}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {validation.validRows.length > 0 && (
              <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
                <div className="px-3.5 py-2 bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    Preview Valid Spare Parts ({validation.validRows.length})
                  </span>
                  {validation.validRows.length > 25 && (
                    <span className="font-normal text-slate-500 dark:text-slate-400">
                      Showing first 25 rows
                    </span>
                  )}
                </div>
                <div className="max-h-56 overflow-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                      <tr>
                        <th className="px-3 py-2">Row</th>
                        <th className="px-3 py-2">Part Name</th>
                        <th className="px-3 py-2">SKU</th>
                        <th className="px-3 py-2">Category</th>
                        <th className="px-3 py-2 text-right">Stock</th>
                        <th className="px-3 py-2 text-right">Cost</th>
                        <th className="px-3 py-2 text-right">Selling</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {validation.validRows.slice(0, 25).map((r) => (
                        <tr key={r.rowNumber}>
                          <td className="px-3 py-1.5 font-mono text-slate-500 dark:text-slate-400">
                            {r.rowNumber}
                          </td>
                          <td className="px-3 py-1.5 font-medium text-slate-900 dark:text-slate-100">
                            {r.name}
                          </td>
                          <td className="px-3 py-1.5 font-mono text-slate-600 dark:text-slate-400">
                            {r.sku || 'Auto-SKU'}
                          </td>
                          <td className="px-3 py-1.5 text-slate-700 dark:text-slate-300">
                            {r.categoryCode}
                          </td>
                          <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                            {r.openingStockQty}
                          </td>
                          <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {formatCurrency(r.purchaseCost, currency)}
                          </td>
                          <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                            {formatCurrency(r.sellingPrice, currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            disabled={importing}
            onClick={resetAndClose}
            className="ui-btn-secondary"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={importing || !validation || validation.validRows.length === 0}
            onClick={() => void handleCommitImport()}
            className="ui-btn-primary"
          >
            <Upload className="w-3.5 h-3.5" />
            {importing
              ? 'Importing Spare Parts...'
              : `Import ${validation?.validRows.length || 0} Valid Part(s)`}
          </button>
        </div>
      </div>
    </Modal>
  );
}
