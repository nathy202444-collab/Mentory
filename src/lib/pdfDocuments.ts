import { jsPDF } from 'jspdf';
import { formatCurrency } from './formatters';
import {
  extractLocalMediaId,
  getPendingMedia,
  isLocalMediaUri,
  loadCachedImageBlob,
} from './offlineDb';
import { resolveSignedUrls } from './storageClient';
import type { Organization, OrganizationSettings } from '../types/mentory';

export interface PdfLineRow {
  sku?: string;
  description: string;
  qty: number;
  unitAmount: number;
  discount?: number;
  lineTotal: number;
}

export interface PdfSummaryRow {
  label: string;
  value: string;
  bold?: boolean;
}

export interface BusinessDocumentPdfPayload {
  documentTitle: string;
  documentNumber: string;
  documentDate: string;
  partyLabel: string;
  partyName: string;
  partyDetails?: string;
  metaLabel?: string;
  metaValue?: string;
  rows: PdfLineRow[];
  summaryRows: PdfSummaryRow[];
  notes?: string;
  filename?: string;
}

async function loadLogoPngDataUrl(
  storagePath?: string,
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  if (!storagePath) return null;
  try {
    let blob: Blob | null = null;

    if (isLocalMediaUri(storagePath)) {
      const rec = await getPendingMedia(extractLocalMediaId(storagePath));
      blob = rec?.blob || null;
    } else if (typeof navigator !== 'undefined' && !navigator.onLine) {
      blob = await loadCachedImageBlob(storagePath);
    } else {
      const signed = await resolveSignedUrls([storagePath]);
      const url = signed[storagePath];
      if (url) {
        const response = await fetch(url).catch(() => null);
        if (response?.ok) {
          blob = await response.blob();
        }
      }
      if (!blob) {
        blob = await loadCachedImageBlob(storagePath);
      }
    }

    if (!blob) return null;
    const objectUrl = URL.createObjectURL(blob);

    try {
      const dims = await new Promise<{ dataUrl: string; width: number; height: number } | null>(
        (resolve) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = img.naturalWidth || 128;
            canvas.height = img.naturalHeight || 128;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              resolve(null);
              return;
            }
            ctx.drawImage(img, 0, 0);
            resolve({
              dataUrl: canvas.toDataURL('image/png'),
              width: canvas.width,
              height: canvas.height,
            });
          };
          img.onerror = () => resolve(null);
          img.src = objectUrl;
        },
      );
      return dims;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return null;
  }
}

export async function generateBusinessDocumentPdf(params: {
  organization: Organization | null;
  settings: OrganizationSettings | null;
  payload: BusinessDocumentPdfPayload;
}): Promise<void> {
  const { organization, settings, payload } = params;
  const currency = settings?.currency || 'TZS';

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const left = 15;
  const right = 195;
  let y = 16;

  // Attempt to load the organization's Supabase Storage logo via signed URL
  const logo = await loadLogoPngDataUrl(organization?.logoStoragePath);
  let textStartX = left;

  if (logo) {
    const maxW = 18;
    const maxH = 18;
    const scale = Math.min(maxW / logo.width, maxH / logo.height);
    const drawW = Math.max(6, logo.width * scale);
    const drawH = Math.max(6, logo.height * scale);
    pdf.addImage(logo.dataUrl, 'PNG', left, y - 3, drawW, drawH);
    textStartX = left + drawW + 4;
  }

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(14);
  pdf.setTextColor(15, 23, 42);
  pdf.text(organization?.name || 'MENTORY', textStartX, y + 1);

  pdf.setFontSize(12);
  pdf.setTextColor(29, 78, 216);
  pdf.text(payload.documentTitle, right, y + 1, { align: 'right' });

  y += 6;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);
  pdf.setTextColor(71, 85, 105);

  const addressLine = [organization?.address, organization?.city, organization?.country]
    .filter(Boolean)
    .join(', ');
  if (addressLine) {
    pdf.text(addressLine.slice(0, 72), textStartX, y + 1);
  }

  pdf.setFont('helvetica', 'bold');
  pdf.setTextColor(15, 23, 42);
  pdf.text(payload.documentNumber, right, y + 1, { align: 'right' });

  y += 5;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8);
  pdf.setTextColor(100, 116, 139);
  const contactLine = [
    organization?.phone,
    organization?.email,
    organization?.taxId ? `TIN: ${organization.taxId}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (contactLine) {
    pdf.text(contactLine.slice(0, 75), textStartX, y + 1);
  }
  pdf.text(payload.documentDate, right, y + 1, { align: 'right' });

  y += 7;
  pdf.setDrawColor(226, 232, 240);
  pdf.line(left, y, right, y);
  y += 7;

  // Party & Metadata Header
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.5);
  pdf.setTextColor(100, 116, 139);
  pdf.text(payload.partyLabel, left, y);
  if (payload.metaLabel) {
    pdf.text(payload.metaLabel, right, y, { align: 'right' });
  }

  y += 4.5;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10);
  pdf.setTextColor(15, 23, 42);
  pdf.text(payload.partyName.slice(0, 56), left, y);
  if (payload.metaValue) {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9);
    pdf.text(payload.metaValue.slice(0, 48), right, y, { align: 'right' });
  }

  if (payload.partyDetails) {
    y += 4.5;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.5);
    pdf.setTextColor(71, 85, 105);
    pdf.text(payload.partyDetails.slice(0, 82), left, y);
  }

  y += 9;

  // Line Items Table
  if (payload.rows.length > 0) {
    pdf.setFillColor(248, 250, 252);
    pdf.rect(left, y - 4, right - left, 7, 'F');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.setTextColor(51, 65, 85);

    pdf.text('SKU', left + 2, y);
    pdf.text('Description', left + 36, y);
    pdf.text('Qty', 136, y, { align: 'right' });
    pdf.text('Unit Price', 165, y, { align: 'right' });
    pdf.text('Line Total', right - 2, y, { align: 'right' });

    y += 7;
    pdf.setFont('helvetica', 'normal');
    pdf.setTextColor(15, 23, 42);

    for (const row of payload.rows) {
      pdf.text((row.sku || '—').slice(0, 16), left + 2, y);
      pdf.text(row.description.slice(0, 45), left + 36, y);
      pdf.text(String(row.qty), 136, y, { align: 'right' });
      pdf.text(formatCurrency(row.unitAmount, currency), 165, y, { align: 'right' });
      pdf.text(formatCurrency(row.lineTotal, currency), right - 2, y, { align: 'right' });
      y += 6;
      if (y > 260) {
        pdf.addPage();
        y = 20;
      }
    }

    y += 3;
    pdf.setDrawColor(226, 232, 240);
    pdf.line(left, y, right, y);
    y += 7;
  }

  // Summary Totals
  for (const sRow of payload.summaryRows) {
    pdf.setFont('helvetica', sRow.bold ? 'bold' : 'normal');
    pdf.setFontSize(sRow.bold ? 10.5 : 9);
    pdf.setTextColor(sRow.bold ? 15 : 71, sRow.bold ? 23 : 85, sRow.bold ? 42 : 105);
    pdf.text(sRow.label, 145, y);
    pdf.text(sRow.value, right - 2, y, { align: 'right' });
    y += sRow.bold ? 6.5 : 5;
  }

  if (payload.notes) {
    y += 5;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.setTextColor(71, 85, 105);
    pdf.text('Notes:', left, y);
    y += 4.5;
    pdf.setFont('helvetica', 'normal');
    const wrapped = pdf.splitTextToSize(payload.notes, right - left);
    pdf.text(wrapped, left, y);
  }

  pdf.setFontSize(7.5);
  pdf.setTextColor(148, 163, 184);
  pdf.text(`Generated by MENTORY · ${organization?.name || ''}`, left, 286);

  pdf.save(`${payload.filename || payload.documentNumber}.pdf`);
}

export interface ReportPdfColumn {
  header: string;
  align?: 'left' | 'right';
  widthPercent: number;
}

export interface AnalyticsReportPdfPayload {
  title: string;
  subtitle: string;
  generatedDate: string;
  kpis: Array<{ label: string; value: string }>;
  columns: ReportPdfColumn[];
  rows: Array<Array<string | number>>;
  orientation?: 'portrait' | 'landscape';
  filename: string;
}

export async function generateAnalyticsReportPdf(params: {
  organization: Organization | null;
  payload: AnalyticsReportPdfPayload;
}): Promise<void> {
  const { organization, payload } = params;
  const orientation = payload.orientation || 'landscape';
  const pdf = new jsPDF({ orientation, unit: 'mm', format: 'a4' });
  const pageWidth = orientation === 'landscape' ? 297 : 210;
  const pageHeight = orientation === 'landscape' ? 210 : 297;
  const left = 14;
  const right = pageWidth - 14;
  const usableWidth = right - left;
  let y = 14;

  const logo = await loadLogoPngDataUrl(organization?.logoStoragePath);
  let textStartX = left;

  if (logo) {
    const scale = Math.min(15 / logo.width, 15 / logo.height);
    const drawW = Math.max(6, logo.width * scale);
    const drawH = Math.max(6, logo.height * scale);
    pdf.addImage(logo.dataUrl, 'PNG', left, y - 2, drawW, drawH);
    textStartX = left + drawW + 4;
  }

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(13);
  pdf.setTextColor(15, 23, 42);
  pdf.text(organization?.name || 'MENTORY', textStartX, y + 2);

  pdf.setFontSize(12);
  pdf.setTextColor(29, 78, 216);
  pdf.text(payload.title, right, y + 2, { align: 'right' });

  y += 6.5;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);
  pdf.setTextColor(71, 85, 105);
  pdf.text(payload.subtitle.slice(0, 110), textStartX, y);
  pdf.text(`Generated: ${payload.generatedDate}`, right, y, { align: 'right' });

  y += 5;
  pdf.setDrawColor(226, 232, 240);
  pdf.line(left, y, right, y);
  y += 6;

  // KPI strip
  if (payload.kpis.length > 0) {
    const boxGap = 3;
    const count = Math.min(4, payload.kpis.length);
    const boxW = (usableWidth - boxGap * (count - 1)) / count;
    payload.kpis.slice(0, 4).forEach((kpi, idx) => {
      const bx = left + idx * (boxW + boxGap);
      pdf.setFillColor(248, 250, 252);
      pdf.setDrawColor(226, 232, 240);
      pdf.rect(bx, y, boxW, 13, 'FD');
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.5);
      pdf.setTextColor(100, 116, 139);
      pdf.text(kpi.label.slice(0, 32), bx + 2.5, y + 4.5);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(9.5);
      pdf.setTextColor(15, 23, 42);
      pdf.text(kpi.value.slice(0, 28), bx + 2.5, y + 10);
    });
    y += 18;
  }

  // Compute column X positions
  const totalWeight = payload.columns.reduce((s, c) => s + c.widthPercent, 0) || 100;
  let cursor = left;
  const colPositions = payload.columns.map((col) => {
    const w = (col.widthPercent / totalWeight) * usableWidth;
    const pos = {
      x: col.align === 'right' ? cursor + w - 2 : cursor + 2,
      maxChars: Math.max(8, Math.floor(w * 0.45)),
      align: col.align || 'left',
    };
    cursor += w;
    return pos;
  });

  const drawTableHeader = () => {
    pdf.setFillColor(241, 245, 249);
    pdf.rect(left, y - 4, usableWidth, 7, 'F');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    pdf.setTextColor(51, 65, 85);
    payload.columns.forEach((col, idx) => {
      const p = colPositions[idx];
      pdf.text(col.header.slice(0, p.maxChars), p.x, y, { align: p.align });
    });
    y += 6.5;
  };

  drawTableHeader();
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.8);
  pdf.setTextColor(15, 23, 42);

  if (payload.rows.length === 0) {
    pdf.setTextColor(100, 116, 139);
    pdf.text('No records found matching the selected filters.', left + 2, y + 2);
  } else {
    for (const row of payload.rows) {
      if (y > pageHeight - 18) {
        pdf.addPage();
        y = 16;
        drawTableHeader();
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(7.8);
        pdf.setTextColor(15, 23, 42);
      }
      row.forEach((cell, idx) => {
        const p = colPositions[idx];
        if (!p) return;
        const text = String(cell ?? '—').slice(0, p.maxChars);
        pdf.text(text, p.x, y, { align: p.align });
      });
      y += 5.3;
    }
  }

  const pageCount = pdf.getNumberOfPages();
  for (let p = 1; p <= pageCount; p += 1) {
    pdf.setPage(p);
    pdf.setFontSize(7.5);
    pdf.setTextColor(148, 163, 184);
    pdf.text(
      `MENTORY Business Report · ${organization?.name || ''} · Page ${p} of ${pageCount}`,
      left,
      pageHeight - 8,
    );
  }

  pdf.save(`${payload.filename}.pdf`);
}

