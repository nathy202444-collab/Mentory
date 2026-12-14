import { exportRowsToCsv } from './formatters';
import type { Category, Product, Supplier, Warehouse } from '../types/mentory';

export function parseCsvText(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') {
        i += 1;
      }
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) {
      rows.push(row);
    }
  }

  return rows;
}

export interface ValidatedProductCsvRow {
  rowNumber: number;
  name: string;
  brand?: string;
  categoryId: string;
  categoryName: string;
  categoryCode: string;
  subcategory?: string;
  mpn?: string;
  sku?: string;
  productCode?: string;
  barcode?: string;
  unit: string;
  purchaseCost: number;
  sellingPrice: number;
  wholesalePrice?: number;
  openingStockQty: number;
  reorderLevel: number;
  warehouseId: string;
  warehouseLabel: string;
  binLocation?: string;
  description?: string;
  preferredSupplierId?: string;
  preferredSupplierName?: string;
}

export interface CsvRowValidationError {
  rowNumber: number;
  namePreview: string;
  error: string;
}

export interface ProductCsvValidationResult {
  totalDataRows: number;
  validRows: ValidatedProductCsvRow[];
  errors: CsvRowValidationError[];
}

function normalizeHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, '');
}

const HEADER_ALIASES: Record<string, string[]> = {
  name: ['name', 'partname', 'productname', 'title'],
  brand: ['brand', 'manufacturer', 'make'],
  category: ['category', 'categorycode', 'categoryname'],
  subcategory: ['subcategory', 'subcat'],
  sku: ['sku', 'partsku'],
  productCode: ['productcode', 'code', 'internalcode'],
  mpn: ['mpn', 'oemnumber', 'partnumber'],
  barcode: ['barcode', 'ean', 'upc'],
  unit: ['unit', 'uom'],
  purchaseCost: ['purchasecost', 'cost', 'unitcost', 'buyingprice'],
  sellingPrice: ['sellingprice', 'price', 'retailprice', 'unitprice'],
  wholesalePrice: ['wholesaleprice', 'tradeprice'],
  openingStockQty: ['openingstock', 'openingstockqty', 'stock', 'stockqty', 'quantity', 'qty'],
  reorderLevel: ['reorderlevel', 'minstock', 'reorderpoint'],
  warehouse: ['warehouse', 'warehousecode', 'warehousename'],
  binLocation: ['binlocation', 'bin', 'rack', 'shelf'],
  supplier: ['preferredsupplier', 'supplier', 'suppliername'],
  description: ['description', 'notes'],
};

function parseNonNegativeNumber(raw: string): number | null {
  if (!raw) return 0;
  const cleaned = raw.replace(/,/g, '').trim();
  if (!cleaned) return 0;
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

export function validateProductCsv(params: {
  csvText: string;
  categories: Category[];
  warehouses: Warehouse[];
  suppliers: Supplier[];
  existingProducts: Product[];
  defaultWarehouseId: string;
}): ProductCsvValidationResult {
  const matrix = parseCsvText(params.csvText);
  if (matrix.length < 2) {
    return {
      totalDataRows: 0,
      validRows: [],
      errors: [
        {
          rowNumber: 1,
          namePreview: 'File',
          error: 'CSV file must contain a header row and at least one product data row.',
        },
      ],
    };
  }

  const rawHeaders = matrix[0].map(normalizeHeader);
  const colIndex = new Map<string, number>();
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    const idx = rawHeaders.findIndex((h) => aliases.includes(h));
    if (idx !== -1) colIndex.set(field, idx);
  }

  if (!colIndex.has('name')) {
    return {
      totalDataRows: matrix.length - 1,
      validRows: [],
      errors: [
        {
          rowNumber: 1,
          namePreview: 'Headers',
          error: 'Missing required "Name" (or "Part Name") column header.',
        },
      ],
    };
  }

  const existingSkus = new Set(
    params.existingProducts.map((p) => p.sku.trim().toUpperCase()).filter(Boolean),
  );
  const existingCodes = new Set(
    params.existingProducts.map((p) => p.productCode.trim().toUpperCase()).filter(Boolean),
  );
  const seenSkusInCsv = new Set<string>();
  const seenCodesInCsv = new Set<string>();

  const defaultWh =
    params.warehouses.find((w) => w.id === params.defaultWarehouseId) ||
    params.warehouses.find((w) => w.isDefault) ||
    params.warehouses[0];

  const validRows: ValidatedProductCsvRow[] = [];
  const errors: CsvRowValidationError[] = [];

  for (let i = 1; i < matrix.length; i += 1) {
    const row = matrix[i];
    const rowNum = i + 1;
    const get = (field: string): string => {
      const idx = colIndex.get(field);
      return idx !== undefined ? (row[idx] || '').trim() : '';
    };

    const name = get('name');
    if (!name) {
      errors.push({ rowNumber: rowNum, namePreview: '(empty)', error: 'Part name is required.' });
      continue;
    }

    const catRaw = get('category');
    const matchedCat = catRaw
      ? params.categories.find(
          (c) =>
            c.code.toLowerCase() === catRaw.toLowerCase() ||
            c.name.toLowerCase() === catRaw.toLowerCase() ||
            c.id === catRaw,
        )
      : params.categories[0];

    if (!matchedCat) {
      errors.push({
        rowNumber: rowNum,
        namePreview: name,
        error: `Unknown category "${catRaw}". Use an existing category name or code.`,
      });
      continue;
    }

    const skuRaw = get('sku').toUpperCase();
    const codeRaw = get('productCode').toUpperCase();

    if (skuRaw) {
      if (existingSkus.has(skuRaw) || seenSkusInCsv.has(skuRaw)) {
        errors.push({
          rowNumber: rowNum,
          namePreview: name,
          error: `Duplicate SKU "${skuRaw}" already exists in catalogue or earlier row.`,
        });
        continue;
      }
      seenSkusInCsv.add(skuRaw);
    }

    if (codeRaw) {
      if (existingCodes.has(codeRaw) || seenCodesInCsv.has(codeRaw)) {
        errors.push({
          rowNumber: rowNum,
          namePreview: name,
          error: `Duplicate Product Code "${codeRaw}" already exists in catalogue or earlier row.`,
        });
        continue;
      }
      seenCodesInCsv.add(codeRaw);
    }

    const purchaseCost = parseNonNegativeNumber(get('purchaseCost'));
    const sellingPrice = parseNonNegativeNumber(get('sellingPrice'));
    const wholesaleRaw = get('wholesalePrice');
    const wholesalePrice = wholesaleRaw ? parseNonNegativeNumber(wholesaleRaw) : undefined;
    const openingStockQty = parseNonNegativeNumber(get('openingStockQty'));
    const reorderLevel = parseNonNegativeNumber(get('reorderLevel') || '5');

    if (
      purchaseCost === null ||
      sellingPrice === null ||
      wholesalePrice === null ||
      openingStockQty === null ||
      reorderLevel === null
    ) {
      errors.push({
        rowNumber: rowNum,
        namePreview: name,
        error: 'Cost, price, opening stock, and reorder level must be non-negative numbers.',
      });
      continue;
    }

    const whRaw = get('warehouse');
    const matchedWh = whRaw
      ? params.warehouses.find(
          (w) =>
            w.code.toLowerCase() === whRaw.toLowerCase() ||
            w.name.toLowerCase() === whRaw.toLowerCase() ||
            w.id === whRaw,
        )
      : defaultWh;

    if (!matchedWh) {
      errors.push({
        rowNumber: rowNum,
        namePreview: name,
        error: `Unknown warehouse "${whRaw}".`,
      });
      continue;
    }

    const supRaw = get('supplier');
    const matchedSup = supRaw
      ? params.suppliers.find(
          (s) => s.name.toLowerCase() === supRaw.toLowerCase() || s.id === supRaw,
        )
      : undefined;

    validRows.push({
      rowNumber: rowNum,
      name,
      brand: get('brand') || undefined,
      categoryId: matchedCat.id,
      categoryName: matchedCat.name,
      categoryCode: matchedCat.code,
      subcategory: get('subcategory') || undefined,
      mpn: get('mpn') || undefined,
      sku: skuRaw || undefined,
      productCode: codeRaw || undefined,
      barcode: get('barcode') || undefined,
      unit: get('unit') || 'pcs',
      purchaseCost,
      sellingPrice,
      wholesalePrice,
      openingStockQty: Math.round(openingStockQty),
      reorderLevel: Math.round(reorderLevel),
      warehouseId: matchedWh.id,
      warehouseLabel: `${matchedWh.code} — ${matchedWh.name}`,
      binLocation: get('binLocation') || undefined,
      description: get('description') || undefined,
      preferredSupplierId: matchedSup?.id,
      preferredSupplierName: matchedSup?.name,
    });
  }

  return {
    totalDataRows: matrix.length - 1,
    validRows,
    errors,
  };
}

export function downloadProductsCsvTemplate(
  categories: Category[],
  warehouses: Warehouse[],
): void {
  const sampleCat = categories[0]?.code || 'BRK';
  const sampleWh = warehouses.find((w) => w.isDefault)?.code || warehouses[0]?.code || 'MAIN';
  exportRowsToCsv(
    'mentory-spare-parts-template.csv',
    [
      'Name',
      'Category',
      'Subcategory',
      'Brand',
      'SKU',
      'MPN',
      'Barcode',
      'Unit',
      'Purchase Cost',
      'Selling Price',
      'Wholesale Price',
      'Opening Stock',
      'Reorder Level',
      'Warehouse',
      'Bin Location',
      'Description',
    ],
    [
      [
        'Front Ceramic Brake Pad Set - Corolla',
        sampleCat,
        'Brake Pads',
        'Aisin',
        '',
        '04465-02220',
        '',
        'set',
        42000,
        68000,
        60000,
        24,
        6,
        sampleWh,
        'A-04-02',
        'Fits Toyota Corolla 2014-2020 front axle',
      ],
    ],
  );
}
