import type { OrganizationSettings } from '../types/mentory';

export function formatCurrency(amount: number | undefined | null, currency = 'TZS'): string {
  const value = typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      minimumFractionDigits: currency === 'TZS' ? 0 : 2,
      maximumFractionDigits: currency === 'TZS' ? 0 : 2,
    }).format(value);
  } catch {
    return `${currency} ${value.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  }
}

export function formatNumber(value: number | undefined | null): string {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  return n.toLocaleString('en-US');
}

export function toDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return value;
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (typeof value === 'object' && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate();
  }
  if (typeof value === 'object' && 'seconds' in value && typeof (value as { seconds: number }).seconds === 'number') {
    return new Date((value as { seconds: number }).seconds * 1000);
  }
  if (typeof value === 'object' && '_seconds' in value && typeof (value as { _seconds: number })._seconds === 'number') {
    return new Date((value as { _seconds: number })._seconds * 1000);
  }
  return null;
}

export function formatDate(
  value: unknown,
  dateFormat: OrganizationSettings['dateFormat'] = 'DD/MM/YYYY',
  timezone = 'Africa/Dar_es_Salaam',
  includeTime = false,
): string {
  const date = toDate(value);
  if (!date) return '—';

  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: includeTime ? '2-digit' : undefined,
      minute: includeTime ? '2-digit' : undefined,
      hour12: false,
    }).formatToParts(date);

    const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    const dd = map.day || '01';
    const mm = map.month || '01';
    const yyyy = map.year || '2026';

    let formattedDate = `${dd}/${mm}/${yyyy}`;
    if (dateFormat === 'MM/DD/YYYY') {
      formattedDate = `${mm}/${dd}/${yyyy}`;
    } else if (dateFormat === 'YYYY-MM-DD') {
      formattedDate = `${yyyy}-${mm}-${dd}`;
    }

    if (includeTime && map.hour && map.minute) {
      return `${formattedDate} ${map.hour}:${map.minute}`;
    }
    return formattedDate;
  } catch {
    return date.toISOString().slice(0, includeTime ? 16 : 10);
  }
}

export function formatDateTime(
  value: unknown,
  dateFormat: OrganizationSettings['dateFormat'] = 'DD/MM/YYYY',
  timezone = 'Africa/Dar_es_Salaam',
): string {
  return formatDate(value, dateFormat, timezone, true);
}

export function calculateMarginPercent(cost: number, sellingPrice: number): number {
  if (!Number.isFinite(sellingPrice) || sellingPrice <= 0) return 0;
  return ((sellingPrice - cost) / sellingPrice) * 100;
}

export function formatProductCode(
  prefix: string,
  separator: string,
  categoryCode: string,
  seqNumber: number,
  padding = 6,
): string {
  const cleanPrefix = (prefix || 'PRT').trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'PRT';
  const cleanCat = (categoryCode || 'GEN').trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'GEN';
  const sep = separator ?? '-';
  const numStr = String(Math.max(1, seqNumber)).padStart(Math.max(3, padding), '0');
  return `${cleanPrefix}${sep}${cleanCat}${sep}${numStr}`;
}

export function exportRowsToCsv(filename: string, headers: string[], rows: Array<Array<string | number>>): void {
  const escapeCell = (cell: string | number): string => {
    const raw = String(cell ?? '');
    if (raw.includes(',') || raw.includes('"') || raw.includes('\n')) {
      return `"${raw.replace(/"/g, '""')}"`;
    }
    return raw;
  };
  const csv = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
