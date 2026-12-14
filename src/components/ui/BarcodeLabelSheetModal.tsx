import React, { useEffect, useMemo, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import { jsPDF } from 'jspdf';
import { Download, Plus, Printer, Trash2 } from 'lucide-react';
import { formatCurrency } from '../../lib/formatters';
import type { OrganizationSettings, Product } from '../../types/mentory';
import { Modal, triggerModalPrint } from './Modal';
import { useToast } from './Toast';

export interface LabelBatchItem {
  productId: string;
  quantity: number;
}

interface BarcodeLabelSheetModalProps {
  open: boolean;
  onClose: () => void;
  products: Product[];
  settings: OrganizationSettings | null;
  organizationName?: string;
  initialItems?: LabelBatchItem[];
}

function LabelBarcodeSvg({
  value,
  format,
}: {
  value: string;
  format: 'CODE128' | 'CODE39' | 'EAN13_INTERNAL';
}) {
  const ref = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (!ref.current || !value.trim()) return;
    const jsFormat = format === 'CODE39' ? 'CODE39' : 'CODE128';
    try {
      JsBarcode(ref.current, value.trim(), {
        format: jsFormat,
        lineColor: '#0f172a',
        width: 1.5,
        height: 36,
        displayValue: true,
        fontSize: 10,
        font: 'JetBrains Mono, monospace',
        margin: 2,
      });
    } catch {
      try {
        JsBarcode(ref.current, value.trim(), {
          format: 'CODE128',
          lineColor: '#0f172a',
          width: 1.5,
          height: 36,
          displayValue: true,
          fontSize: 10,
          margin: 2,
        });
      } catch {
        // Ignore invalid input
      }
    }
  }, [value, format]);

  return <svg ref={ref} className="w-full max-w-[200px] h-auto" />;
}

export function BarcodeLabelSheetModal({
  open,
  onClose,
  products,
  settings,
  organizationName = 'MENTORY',
  initialItems,
}: BarcodeLabelSheetModalProps) {
  const { notify } = useToast();
  const currency = settings?.currency || 'TZS';
  const barcodeFormat = settings?.barcodeFormat || 'CODE128';

  const activeProducts = useMemo(
    () => products.filter((p) => p.status !== 'archived'),
    [products],
  );

  const [selectedItems, setSelectedItems] = useState<LabelBatchItem[]>([]);
  const [addProductId, setAddProductId] = useState('');
  const [showPrice, setShowPrice] = useState(true);
  const [showBin, setShowBin] = useState(true);
  const [labelSize, setLabelSize] = useState<'standard' | 'compact'>('standard');
  const [generatingPdf, setGeneratingPdf] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (initialItems && initialItems.length > 0) {
      setSelectedItems(
        initialItems.map((it) => ({
          productId: it.productId,
          quantity: Math.max(1, Math.min(100, Number(it.quantity) || 1)),
        })),
      );
    } else if (activeProducts.length > 0) {
      setSelectedItems([{ productId: activeProducts[0].id, quantity: 4 }]);
    } else {
      setSelectedItems([]);
    }
    setAddProductId(activeProducts[0]?.id || '');
  }, [open, initialItems]);

  const expandedLabels = useMemo(() => {
    const out: Array<{ key: string; product: Product }> = [];
    for (const entry of selectedItems) {
      const product = products.find((p) => p.id === entry.productId);
      if (!product) continue;
      const qty = Math.max(1, Math.min(100, Number(entry.quantity) || 1));
      for (let i = 0; i < qty; i += 1) {
        out.push({ key: `${product.id}_${i}`, product });
      }
    }
    return out.slice(0, 200);
  }, [selectedItems, products]);

  const addProductRow = () => {
    if (!addProductId) return;
    setSelectedItems((prev) => {
      const existing = prev.find((p) => p.productId === addProductId);
      if (existing) {
        return prev.map((p) =>
          p.productId === addProductId ? { ...p, quantity: Math.min(100, p.quantity + 1) } : p,
        );
      }
      return [...prev, { productId: addProductId, quantity: 2 }];
    });
  };

  const handleDownloadPdf = () => {
    if (expandedLabels.length === 0) {
      notify('Add at least one spare part to generate barcode labels.', 'error');
      return;
    }
    setGeneratingPdf(true);
    try {
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const cols = labelSize === 'compact' ? 3 : 2;
      const marginX = 12;
      const marginY = 14;
      const gapX = 6;
      const gapY = 6;
      const pageWidth = 210;
      const pageHeight = 297;
      const labelW = (pageWidth - marginX * 2 - gapX * (cols - 1)) / cols;
      const labelH = labelSize === 'compact' ? 34 : 44;
      const rowsPerPage = Math.floor((pageHeight - marginY * 2 + gapY) / (labelH + gapY));
      const perPage = cols * rowsPerPage;

      expandedLabels.forEach((entry, idx) => {
        if (idx > 0 && idx % perPage === 0) {
          pdf.addPage();
        }
        const pageIdx = idx % perPage;
        const col = pageIdx % cols;
        const row = Math.floor(pageIdx / cols);
        const x = marginX + col * (labelW + gapX);
        const y = marginY + row * (labelH + gapY);

        pdf.setDrawColor(203, 213, 225);
        pdf.roundedRect(x, y, labelW, labelH, 1.5, 1.5);

        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(labelSize === 'compact' ? 7 : 8.5);
        pdf.setTextColor(15, 23, 42);
        const title = entry.product.name.slice(0, labelSize === 'compact' ? 28 : 40);
        pdf.text(title, x + 3, y + 5.5);

        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(labelSize === 'compact' ? 6 : 7);
        pdf.setTextColor(71, 85, 105);
        const metaParts = [`SKU: ${entry.product.sku}`];
        if (showBin && entry.product.binLocation) {
          metaParts.push(`Bin: ${entry.product.binLocation}`);
        }
        if (showPrice) {
          metaParts.push(formatCurrency(entry.product.sellingPrice, currency));
        }
        pdf.text(metaParts.join(' · ').slice(0, 48), x + 3, y + 9.5);

        const codeVal = (entry.product.barcode || entry.product.productCode || entry.product.sku).trim();
        const canvas = document.createElement('canvas');
        try {
          JsBarcode(canvas, codeVal, {
            format: barcodeFormat === 'CODE39' ? 'CODE39' : 'CODE128',
            lineColor: '#0f172a',
            width: 2,
            height: 44,
            displayValue: true,
            fontSize: 13,
            margin: 2,
          });
        } catch {
          JsBarcode(canvas, codeVal, {
            format: 'CODE128',
            lineColor: '#0f172a',
            width: 2,
            height: 44,
            displayValue: true,
            fontSize: 13,
            margin: 2,
          });
        }

        const imgData = canvas.toDataURL('image/png');
        const barcodeH = labelSize === 'compact' ? 17 : 23;
        const barcodeY = y + labelH - barcodeH - 3.5;
        pdf.addImage(imgData, 'PNG', x + 3, barcodeY, labelW - 6, barcodeH);

        pdf.setFontSize(5.5);
        pdf.setTextColor(148, 163, 184);
        pdf.text(organizationName.slice(0, 26), x + labelW - 3, y + labelH - 1.2, {
          align: 'right',
        });
      });

      pdf.save(`mentory-barcode-labels-${new Date().toISOString().slice(0, 10)}.pdf`);
      notify(`Generated PDF with ${expandedLabels.length} barcode label(s).`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to generate barcode PDF.', 'error');
    } finally {
      setGeneratingPdf(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Batch Barcode Label Printing"
      subtitle="Configure label quantities, preview barcodes, print directly, or export a print-ready PDF sheet."
      maxWidthClass="max-w-4xl"
      printable
    >
      <div className="space-y-5">
        {/* Controls (hidden on print) */}
        <div className="no-print space-y-4 border border-slate-200 rounded-lg p-4 bg-slate-50">
          <div className="flex flex-col sm:flex-row gap-2">
            <select
              value={addProductId}
              onChange={(e) => setAddProductId(e.target.value)}
              className="flex-1 h-9 px-3 text-xs border border-slate-300 rounded-md bg-white text-slate-900"
            >
              {activeProducts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.sku})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={addProductRow}
              disabled={!addProductId}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Part to Print Queue
            </button>
          </div>

          {selectedItems.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-md divide-y divide-slate-100 max-h-48 overflow-y-auto">
              {selectedItems.map((entry) => {
                const product = products.find((p) => p.id === entry.productId);
                if (!product) return null;
                return (
                  <div
                    key={entry.productId}
                    className="px-3 py-2 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">{product.name}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        SKU: {product.sku} · Barcode: {product.barcode || product.productCode}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <label className="text-[11px] text-slate-500">Copies</label>
                      <input
                        type="number"
                        min="1"
                        max="100"
                        value={entry.quantity}
                        onChange={(e) =>
                          setSelectedItems((prev) =>
                            prev.map((it) =>
                              it.productId === entry.productId
                                ? { ...it, quantity: Math.max(1, Math.min(100, Number(e.target.value) || 1)) }
                                : it,
                            ),
                          )
                        }
                        className="w-16 h-7 px-2 text-xs font-mono border border-slate-300 rounded text-right bg-white text-slate-900 tabular-nums"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedItems((prev) =>
                            prev.filter((it) => it.productId !== entry.productId),
                          )
                        }
                        className="p-1 text-slate-400 hover:text-red-700"
                        aria-label="Remove product label"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={showPrice}
                  onChange={(e) => setShowPrice(e.target.checked)}
                />
                Show Selling Price
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={showBin}
                  onChange={(e) => setShowBin(e.target.checked)}
                />
                Show Bin Location
              </label>
              <select
                value={labelSize}
                onChange={(e) => setLabelSize(e.target.value as 'standard' | 'compact')}
                className="h-8 px-2.5 text-xs border border-slate-300 rounded bg-white text-slate-900"
              >
                <option value="standard">2-Column Standard Labels</option>
                <option value="compact">3-Column Compact Shelf Labels</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={generatingPdf || expandedLabels.length === 0}
                className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                {generatingPdf ? 'Building PDF...' : 'Download PDF Sheet'}
              </button>
              <button
                type="button"
                onClick={() => triggerModalPrint()}
                disabled={expandedLabels.length === 0}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md disabled:opacity-50"
              >
                <Printer className="w-3.5 h-3.5" />
                Print ({expandedLabels.length})
              </button>
            </div>
          </div>
        </div>

        {/* Printable Label Grid */}
        {expandedLabels.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 border border-dashed border-slate-300 rounded-lg">
            Add spare parts above to preview printable barcode labels.
          </div>
        ) : (
          <div
            className={`grid gap-3 ${
              labelSize === 'compact' ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-1 sm:grid-cols-2'
            }`}
          >
            {expandedLabels.map(({ key, product }) => (
              <div
                key={key}
                className="label-card-print border border-slate-300 rounded-md p-3 bg-white flex flex-col justify-between"
              >
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold text-slate-900 truncate">
                    {product.name}
                  </div>
                  <div className="text-[11px] font-mono text-slate-600 truncate">
                    SKU: {product.sku}
                    {showBin && product.binLocation ? ` · Bin: ${product.binLocation}` : ''}
                    {showPrice ? ` · ${formatCurrency(product.sellingPrice, currency)}` : ''}
                  </div>
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <LabelBarcodeSvg
                    value={product.barcode || product.productCode || product.sku}
                    format={barcodeFormat}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
