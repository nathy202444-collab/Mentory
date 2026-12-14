import React, { useEffect, useRef } from 'react';
import JsBarcode from 'jsbarcode';
import { jsPDF } from 'jspdf';
import { Layers, Printer, Download } from 'lucide-react';

interface BarcodeDisplayProps {
  value: string;
  productName: string;
  sku: string;
  format?: 'CODE128' | 'CODE39' | 'EAN13_INTERNAL';
  priceLabel?: string;
  onOpenBatchPrint?: () => void;
}

export function BarcodeDisplay({
  value,
  productName,
  sku,
  format = 'CODE128',
  priceLabel,
  onOpenBatchPrint,
}: BarcodeDisplayProps) {
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (!svgRef.current || !value.trim()) return;
    try {
      const jsFormat = format === 'CODE39' ? 'CODE39' : 'CODE128';
      JsBarcode(svgRef.current, value.trim(), {
        format: jsFormat,
        lineColor: '#0f172a',
        width: 1.7,
        height: 46,
        displayValue: true,
        fontSize: 12,
        font: 'JetBrains Mono, monospace',
        margin: 6,
      });
    } catch {
      try {
        JsBarcode(svgRef.current, value.trim(), {
          format: 'CODE128',
          lineColor: '#0f172a',
          width: 1.7,
          height: 46,
          displayValue: true,
          fontSize: 12,
          margin: 6,
        });
      } catch {
        // Ignore invalid empty input
      }
    }
  }, [value, format]);

  const handlePrintLabel = () => {
    window.print();
  };

  const handleDownloadLabelPdf = () => {
    const cleanVal = value.trim();
    if (!cleanVal) return;
    const canvas = document.createElement('canvas');
    try {
      JsBarcode(canvas, cleanVal, {
        format: format === 'CODE39' ? 'CODE39' : 'CODE128',
        lineColor: '#0f172a',
        width: 2,
        height: 48,
        displayValue: true,
        fontSize: 14,
        margin: 4,
      });
    } catch {
      JsBarcode(canvas, cleanVal, {
        format: 'CODE128',
        lineColor: '#0f172a',
        width: 2,
        height: 48,
        displayValue: true,
        fontSize: 14,
        margin: 4,
      });
    }

    const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: [60, 40] });
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    pdf.text(productName.slice(0, 34), 4, 6);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(6.5);
    pdf.text(`SKU: ${sku}${priceLabel ? ` · ${priceLabel}` : ''}`, 4, 10);
    pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 4, 12, 52, 23);
    pdf.save(`label-${sku}.pdf`);
  };

  if (!value.trim()) {
    return (
      <div className="p-4 border border-dashed border-slate-300 dark:border-slate-700 rounded-md text-xs text-slate-500 dark:text-slate-400">
        No barcode value assigned yet.
      </div>
    );
  }

  return (
    <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-medium text-slate-900 dark:text-slate-100">Internal Spare-Part Label</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Internal MENTORY tracking barcode (not GS1-registered).
          </p>
        </div>
        <div className="flex items-center gap-1.5 no-print">
          <button
            type="button"
            onClick={handleDownloadLabelPdf}
            className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            PDF
          </button>
          <button
            type="button"
            onClick={handlePrintLabel}
            className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            Print
          </button>
          {onOpenBatchPrint && (
            <button
              type="button"
              onClick={onOpenBatchPrint}
              className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-900/60 rounded-md hover:bg-blue-100 dark:hover:bg-blue-950 transition-colors whitespace-nowrap shrink-0"
            >
              <Layers className="w-3.5 h-3.5" />
              Batch Print
            </button>
          )}
        </div>
      </div>

      <div className="border border-slate-200 rounded-md p-3 bg-white inline-flex flex-col items-start">
        <span className="text-xs font-semibold text-slate-900 truncate max-w-[260px]">
          {productName}
        </span>
        <span className="text-[11px] font-mono text-slate-500">
          SKU: {sku} {priceLabel ? `· ${priceLabel}` : ''}
        </span>
        <svg ref={svgRef} className="mt-1 max-w-full" />
      </div>
    </div>
  );
}
