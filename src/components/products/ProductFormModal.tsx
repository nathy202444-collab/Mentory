import React, { useEffect, useMemo, useState } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { UNIT_OF_MEASURE_OPTIONS } from '../../lib/automotiveSeeds';
import { db } from '../../lib/firebase';
import { calculateMarginPercent } from '../../lib/formatters';
import {
  createProductRecord,
  generateUniqueProductCode,
  makeEntityId,
  updateProductDetails,
} from '../../lib/inventoryService';
import type {
  Category,
  Product,
  ProductSpecification,
  Supplier,
  VehicleCompatibility,
} from '../../types/mentory';
import { ImageUploader } from '../ui/ImageUploader';
import { Modal } from '../ui/Modal';
import { useToast } from '../ui/Toast';

interface ProductFormModalProps {
  open: boolean;
  onClose: () => void;
  editingProduct: Product | null;
  categories: Category[];
  suppliers: Supplier[];
  onSaved: (productId: string) => void;
}

function extractReadableError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : fallback;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.error === 'string') {
      return parsed.path ? `${parsed.error} (${parsed.path})` : parsed.error;
    }
  } catch {
    // Not JSON
  }
  return raw || fallback;
}

export function ProductFormModal({
  open,
  onClose,
  editingProduct,
  categories,
  suppliers,
  onSaved,
}: ProductFormModalProps) {
  const { organization, settings, userProfile, warehouses } = useAuth();
  const { notify } = useToast();

  const [draftId, setDraftId] = useState(() => makeEntityId('prd'));
  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [subcategory, setSubcategory] = useState('');
  const [mpn, setMpn] = useState('');
  const [sku, setSku] = useState('');
  const [productCode, setProductCode] = useState('');
  const [barcode, setBarcode] = useState('');
  const [lastAutoCode, setLastAutoCode] = useState('');
  const [unit, setUnit] = useState('Piece (pcs)');
  const [description, setDescription] = useState('');

  const [purchaseCost, setPurchaseCost] = useState('0');
  const [sellingPrice, setSellingPrice] = useState('0');
  const [wholesalePrice, setWholesalePrice] = useState('');

  const [openingStock, setOpeningStock] = useState('0');
  const [reorderLevel, setReorderLevel] = useState('5');
  const [warehouseId, setWarehouseId] = useState('');
  const [binLocation, setBinLocation] = useState('');
  const [preferredSupplierId, setPreferredSupplierId] = useState('');

  const [imageStoragePath, setImageStoragePath] = useState('');
  const [imageAssetId, setImageAssetId] = useState('');

  const [specifications, setSpecifications] = useState<ProductSpecification[]>([]);
  const [compatibilities, setCompatibilities] = useState<VehicleCompatibility[]>([]);

  const [generatingCode, setGeneratingCode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeCategories = useMemo(
    () => categories.filter((c) => c.isActive || c.id === editingProduct?.categoryId),
    [categories, editingProduct],
  );

  const activeWarehouses = useMemo(
    () => warehouses.filter((w) => w.isActive || w.id === editingProduct?.defaultWarehouseId),
    [warehouses, editingProduct],
  );

  const selectedCategory = useMemo(
    () => categories.find((c) => c.id === categoryId) || null,
    [categories, categoryId],
  );

  const resolvedDefaultWarehouseId = useMemo(() => {
    const pool = activeWarehouses.length > 0 ? activeWarehouses : warehouses;
    if (pool.length === 0) return '';
    return (
      pool.find((w) => w.id === settings?.defaultWarehouseId)?.id ||
      pool.find((w) => w.isDefault)?.id ||
      pool[0]?.id ||
      ''
    );
  }, [activeWarehouses, warehouses, settings?.defaultWarehouseId]);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setLastAutoCode('');

    if (editingProduct) {
      setDraftId(editingProduct.id);
      setName(editingProduct.name);
      setBrand(editingProduct.brand || '');
      setCategoryId(editingProduct.categoryId);
      setSubcategory(editingProduct.subcategory || '');
      setMpn(editingProduct.mpn || '');
      setSku(editingProduct.sku);
      setProductCode(editingProduct.productCode);
      setBarcode(editingProduct.barcode || editingProduct.productCode);
      setUnit(editingProduct.unit || 'Piece (pcs)');
      setDescription(editingProduct.description || '');
      setPurchaseCost(String(editingProduct.purchaseCost));
      setSellingPrice(String(editingProduct.sellingPrice));
      setWholesalePrice(
        editingProduct.wholesalePrice !== undefined ? String(editingProduct.wholesalePrice) : '',
      );
      setOpeningStock(String(editingProduct.stockQty));
      setReorderLevel(String(editingProduct.reorderLevel));
      setWarehouseId(editingProduct.defaultWarehouseId || resolvedDefaultWarehouseId);
      setBinLocation(editingProduct.binLocation || '');
      setPreferredSupplierId(editingProduct.preferredSupplierId || '');
      setImageStoragePath(editingProduct.imageStoragePath || '');
      setImageAssetId(editingProduct.imageAssetId || '');
      setSpecifications(editingProduct.specifications || []);
      setCompatibilities(editingProduct.compatibilities || []);
    } else {
      const firstCat = activeCategories[0];
      setDraftId(makeEntityId('prd'));
      setName('');
      setBrand('');
      setCategoryId(firstCat?.id || '');
      setSubcategory('');
      setMpn('');
      setSku('');
      setProductCode('');
      setBarcode('');
      setUnit('Piece (pcs)');
      setDescription('');
      setPurchaseCost('0');
      setSellingPrice('0');
      setWholesalePrice('');
      setOpeningStock('0');
      setReorderLevel('5');
      setWarehouseId(resolvedDefaultWarehouseId);
      setBinLocation('');
      setPreferredSupplierId('');
      setImageStoragePath('');
      setImageAssetId('');
      setSpecifications([]);
      setCompatibilities([]);
    }
  }, [open, editingProduct]);

  useEffect(() => {
    if (!open || editingProduct) return;
    if (!categoryId && activeCategories[0]?.id) {
      setCategoryId(activeCategories[0].id);
    }
    if (!warehouseId && resolvedDefaultWarehouseId) {
      setWarehouseId(resolvedDefaultWarehouseId);
    }
  }, [open, editingProduct, categoryId, activeCategories, warehouseId, resolvedDefaultWarehouseId]);

  const handleGenerateCode = async () => {
    if (!organization) {
      setErrorMsg('Organization workspace is still loading. Please try again.');
      return;
    }
    setGeneratingCode(true);
    setErrorMsg(null);
    try {
      const catCode = selectedCategory?.code || 'GEN';
      const nextCode = await generateUniqueProductCode(organization.id, settings, catCode);
      setProductCode(nextCode);
      if (!sku.trim() || sku.trim().toUpperCase() === lastAutoCode) {
        setSku(nextCode);
      }
      if (!barcode.trim() || barcode.trim().toUpperCase() === lastAutoCode) {
        setBarcode(nextCode);
      }
      setLastAutoCode(nextCode);
    } catch (err) {
      const msg = extractReadableError(err, 'Failed to generate product code');
      setErrorMsg(msg);
      notify(msg, 'error');
    } finally {
      setGeneratingCode(false);
    }
  };

  const marginPercent = useMemo(() => {
    const cost = Number(purchaseCost) || 0;
    const sell = Number(sellingPrice) || 0;
    return calculateMarginPercent(cost, sell);
  }, [purchaseCost, sellingPrice]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !userProfile) {
      setErrorMsg('Your user session or workspace is still loading. Please wait a moment and retry.');
      return;
    }

    if (!name.trim()) {
      setErrorMsg('Product name is required.');
      return;
    }
    if (!categoryId || !selectedCategory) {
      setErrorMsg('Please select an active category. Create a category first if none exist.');
      return;
    }

    const rawCost = Number(purchaseCost);
    const rawSell = Number(sellingPrice);
    const rawReorder = Number(reorderLevel);
    const rawOpening = Number(openingStock);
    const rawWholesale = wholesalePrice.trim() ? Number(wholesalePrice) : undefined;

    if (!Number.isFinite(rawCost) || rawCost < 0) {
      setErrorMsg('Purchase cost must be a non-negative number.');
      return;
    }
    if (!Number.isFinite(rawSell) || rawSell < 0) {
      setErrorMsg('Selling price must be a non-negative number.');
      return;
    }
    if (rawWholesale !== undefined && (!Number.isFinite(rawWholesale) || rawWholesale < 0)) {
      setErrorMsg('Wholesale price must be a non-negative number.');
      return;
    }
    if (!Number.isFinite(rawReorder) || rawReorder < 0) {
      setErrorMsg('Reorder level must be a non-negative number.');
      return;
    }
    if (!editingProduct && (!Number.isFinite(rawOpening) || rawOpening < 0)) {
      setErrorMsg('Opening stock quantity must be a non-negative number.');
      return;
    }

    const effectiveWarehouseId = warehouseId || resolvedDefaultWarehouseId;
    if (!editingProduct && rawOpening > 0 && !effectiveWarehouseId) {
      setErrorMsg('Please select a default warehouse to record opening stock.');
      return;
    }

    const costNum = Math.max(0, rawCost);
    const sellNum = Math.max(0, rawSell);
    const wholesaleNum = rawWholesale !== undefined ? Math.max(0, rawWholesale) : undefined;
    const reorderNum = Math.max(0, rawReorder);
    const openingNum = Math.max(0, rawOpening);

    setSaving(true);
    setErrorMsg(null);
    try {
      let finalCode = productCode.trim().toUpperCase();
      if (!finalCode) {
        finalCode = await generateUniqueProductCode(
          organization.id,
          settings,
          selectedCategory.code || 'GEN',
        );
        setProductCode(finalCode);
      }
      const finalSku = (sku.trim() || finalCode).toUpperCase();
      const finalBarcode = (barcode.trim() || finalCode).toUpperCase();
      if (!sku.trim()) setSku(finalSku);
      if (!barcode.trim()) setBarcode(finalBarcode);

      const chosenSupplier = suppliers.find((s) => s.id === preferredSupplierId);
      const cleanSpecs = specifications
        .filter((s) => s.label.trim() && s.value.trim())
        .slice(0, 40)
        .map((s) => ({
          label: s.label.trim().slice(0, 100),
          value: s.value.trim().slice(0, 200),
        }));
      const cleanCompat = compatibilities
        .filter((c) => c.make.trim() || c.model.trim())
        .slice(0, 50)
        .map((c) => ({
          make: c.make.trim().slice(0, 80),
          model: c.model.trim().slice(0, 80),
          yearFrom: (c.yearFrom || '').trim().slice(0, 20),
          yearTo: (c.yearTo || '').trim().slice(0, 20),
          engine: (c.engine || '').trim().slice(0, 80),
          notes: (c.notes || '').trim().slice(0, 200),
        }));

      if (editingProduct) {
        const nextCostHistory = [...(editingProduct.costHistory || [])];
        if (costNum !== editingProduct.purchaseCost) {
          nextCostHistory.unshift({
            cost: costNum,
            supplierName: chosenSupplier?.name || '',
            recordedAt: new Date().toISOString().slice(0, 10),
            reference: 'Manual cost update',
          });
        }

        await updateProductDetails({
          productId: editingProduct.id,
          organizationId: organization.id,
          actorUid: userProfile.uid,
          actorName: userProfile.displayName,
          updates: {
            name: name.trim().slice(0, 200),
            brand: brand.trim().slice(0, 120),
            categoryId,
            categoryName: selectedCategory.name || '',
            subcategory: subcategory.trim().slice(0, 120),
            mpn: mpn.trim().slice(0, 100),
            sku: finalSku,
            productCode: finalCode,
            barcode: finalBarcode,
            description: description.trim().slice(0, 2000),
            specifications: cleanSpecs,
            unit: unit.trim() || 'Piece (pcs)',
            compatibilities: cleanCompat,
            purchaseCost: costNum,
            sellingPrice: sellNum,
            wholesalePrice: wholesaleNum !== undefined ? wholesaleNum : null,
            costHistory: nextCostHistory.slice(0, 50),
            reorderLevel: reorderNum,
            preferredSupplierId: chosenSupplier?.id || '',
            preferredSupplierName: chosenSupplier?.name || '',
            defaultWarehouseId: effectiveWarehouseId,
            binLocation: binLocation.trim().slice(0, 80),
            imageStoragePath,
            imageAssetId,
          },
        });
        notify('Spare part updated.', 'success');
        onSaved(editingProduct.id);
      } else {
        const createdId = await createProductRecord({
          preAllocatedId: draftId,
          openingStockQty: openingNum,
          warehouseId: effectiveWarehouseId,
          actorUid: userProfile.uid,
          actorName: userProfile.displayName,
          product: {
            organizationId: organization.id,
            name: name.trim().slice(0, 200),
            brand: brand.trim().slice(0, 120),
            categoryId,
            categoryName: selectedCategory.name || '',
            subcategory: subcategory.trim().slice(0, 120),
            mpn: mpn.trim().slice(0, 100),
            sku: finalSku,
            productCode: finalCode,
            barcode: finalBarcode,
            description: description.trim().slice(0, 2000),
            specifications: cleanSpecs,
            unit: unit.trim() || 'Piece (pcs)',
            compatibilities: cleanCompat,
            purchaseCost: costNum,
            sellingPrice: sellNum,
            ...(wholesaleNum !== undefined ? { wholesalePrice: wholesaleNum } : {}),
            costHistory: [
              {
                cost: costNum,
                supplierName: chosenSupplier?.name || 'Opening cost',
                recordedAt: new Date().toISOString().slice(0, 10),
                reference: 'Initial registration',
              },
            ],
            stockQty: 0,
            reservedQty: 0,
            reorderLevel: reorderNum,
            preferredSupplierId: chosenSupplier?.id || '',
            preferredSupplierName: chosenSupplier?.name || '',
            defaultWarehouseId: effectiveWarehouseId,
            binLocation: binLocation.trim().slice(0, 80),
            imageStoragePath,
            imageAssetId,
            status: 'active',
            createdBy: userProfile.uid,
          },
        });
        notify('Spare part registered.', 'success');
        onSaved(createdId);
      }
      onClose();
    } catch (err) {
      setErrorMsg(extractReadableError(err, 'Failed to save product.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editingProduct ? `Edit Spare Part: ${editingProduct.name}` : 'Register Automotive Spare Part'}
      subtitle="Unique SKUs and product codes are enforced. Stock levels are controlled strictly through inventory movements."
      maxWidthClass="max-w-4xl"
    >
      <form onSubmit={handleSubmit} className="space-y-6">
        {organization && (
          <ImageUploader
            organizationId={organization.id}
            entityType="products"
            entityId={draftId}
            currentStoragePath={imageStoragePath || undefined}
            currentAssetId={imageAssetId || undefined}
            label="Product Image"
            onUploaded={async ({ storagePath, assetId }) => {
              setImageStoragePath(storagePath);
              setImageAssetId(assetId);
              if (editingProduct) {
                await updateDoc(doc(db, 'products', editingProduct.id), {
                  imageStoragePath: storagePath,
                  imageAssetId: assetId,
                  updatedAt: serverTimestamp(),
                });
              }
            }}
            onDeleted={async () => {
              setImageStoragePath('');
              setImageAssetId('');
              if (editingProduct) {
                await updateDoc(doc(db, 'products', editingProduct.id), {
                  imageStoragePath: '',
                  imageAssetId: '',
                  updatedAt: serverTimestamp(),
                });
              }
            }}
          />
        )}

        {/* General Information */}
        <div className="space-y-4">
          <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800 pb-1.5">
            General Information & Identification
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Product Name *
              </label>
              <input
                type="text"
                required
                maxLength={200}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Front Ceramic Brake Pad Set"
                className="ui-input"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Brand
              </label>
              <input
                type="text"
                maxLength={120}
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                placeholder="e.g. Denso, Bosch, Brembo"
                className="ui-input"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Category *
              </label>
              <select
                required
                value={categoryId}
                onChange={(e) => {
                  setCategoryId(e.target.value);
                  setSubcategory('');
                }}
                className="ui-select w-full"
              >
                <option value="">
                  {activeCategories.length === 0 ? 'No active categories available' : 'Select category...'}
                </option>
                {activeCategories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name} ({cat.code})
                  </option>
                ))}
              </select>
              {activeCategories.length === 0 && (
                <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1">
                  Create an active category in Categories before registering a part.
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Subcategory
              </label>
              <select
                value={subcategory}
                onChange={(e) => setSubcategory(e.target.value)}
                className="ui-select w-full"
              >
                <option value="">None / General</option>
                {(selectedCategory?.subcategories || []).map((sub) => (
                  <option key={sub} value={sub}>
                    {sub}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Unit of Measurement *
              </label>
              <select
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                className="ui-select w-full"
              >
                {UNIT_OF_MEASURE_OPTIONS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Product Code (Auto-Generated)
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  maxLength={80}
                  value={productCode}
                  onChange={(e) => setProductCode(e.target.value.toUpperCase())}
                  placeholder="Auto on save or click Generate"
                  className="ui-input flex-1 min-w-0 font-mono"
                />
                <button
                  type="button"
                  disabled={generatingCode}
                  onClick={() => void handleGenerateCode()}
                  title="Generate sequential unique code"
                  className="ui-btn-secondary !px-2.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${generatingCode ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Internal SKU
              </label>
              <input
                type="text"
                maxLength={80}
                value={sku}
                onChange={(e) => setSku(e.target.value.toUpperCase())}
                placeholder="Auto-matches Product Code if blank"
                className="ui-input font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Manufacturer Part No. (MPN)
              </label>
              <input
                type="text"
                maxLength={100}
                value={mpn}
                onChange={(e) => setMpn(e.target.value)}
                placeholder="e.g. 04465-0K380"
                className="ui-input font-mono"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Internal Barcode Value
              </label>
              <input
                type="text"
                maxLength={80}
                value={barcode}
                onChange={(e) => setBarcode(e.target.value.toUpperCase())}
                placeholder="Defaults to generated Product Code"
                className="ui-input font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Preferred Supplier
              </label>
              <select
                value={preferredSupplierId}
                onChange={(e) => setPreferredSupplierId(e.target.value)}
                className="ui-select w-full"
              >
                <option value="">None assigned</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Description
            </label>
            <textarea
              rows={2}
              maxLength={2000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>
        </div>

        {/* Pricing & Inventory */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800 pb-1.5">
              Pricing ({settings?.currency || 'TZS'})
            </h3>
            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Purchase Cost *
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  value={purchaseCost}
                  onChange={(e) => setPurchaseCost(e.target.value)}
                  className="ui-input font-mono !px-2.5"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Selling Price *
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  value={sellingPrice}
                  onChange={(e) => setSellingPrice(e.target.value)}
                  className="ui-input font-mono !px-2.5"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Wholesale Price
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={wholesalePrice}
                  onChange={(e) => setWholesalePrice(e.target.value)}
                  placeholder="Optional"
                  className="ui-input font-mono !px-2.5"
                />
              </div>
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 flex justify-between">
              <span>Estimated Gross Margin:</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {marginPercent.toFixed(1)}%
              </span>
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800 pb-1.5">
              Inventory & Location
            </h3>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {editingProduct ? 'Current Stock (Read-only)' : 'Opening Stock Qty'}
                </label>
                <input
                  type="number"
                  min="0"
                  disabled={Boolean(editingProduct)}
                  value={openingStock}
                  onChange={(e) => setOpeningStock(e.target.value)}
                  className="ui-input font-mono !px-2.5"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Reorder Level *
                </label>
                <input
                  type="number"
                  min="0"
                  required
                  value={reorderLevel}
                  onChange={(e) => setReorderLevel(e.target.value)}
                  className="ui-input font-mono !px-2.5"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Default Warehouse
                </label>
                <select
                  value={warehouseId}
                  onChange={(e) => setWarehouseId(e.target.value)}
                  className="ui-select w-full !px-2.5"
                >
                  {(activeWarehouses.length > 0 ? activeWarehouses : warehouses).length === 0 ? (
                    <option value="">No warehouse configured</option>
                  ) : (
                    (activeWarehouses.length > 0 ? activeWarehouses : warehouses).map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({w.code})
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Shelf / Bin Location
                </label>
                <input
                  type="text"
                  maxLength={80}
                  value={binLocation}
                  onChange={(e) => setBinLocation(e.target.value)}
                  placeholder="e.g. Aisle B · Rack 4"
                  className="ui-input !px-2.5"
                />
              </div>
            </div>
            {editingProduct && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Stock quantities cannot be modified silently here. Use Inventory Movements or Purchases to adjust stock.
              </p>
            )}
          </div>
        </div>

        {/* Vehicle Compatibility */}
        <div className="space-y-3">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-1.5">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Vehicle Compatibility ({compatibilities.length})
            </h3>
            <button
              type="button"
              onClick={() =>
                setCompatibilities((prev) => [
                  ...prev,
                  { make: '', model: '', yearFrom: '', yearTo: '', engine: '', notes: '' },
                ])
              }
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Compatible Vehicle
            </button>
          </div>

          {compatibilities.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No vehicles linked yet. Click &quot;Add Compatible Vehicle&quot; to specify makes, models, years, and engine codes.
            </p>
          ) : (
            <div className="space-y-2">
              {compatibilities.map((row, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-2 sm:grid-cols-6 gap-2 p-2.5 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 rounded-md items-center"
                >
                  <input
                    type="text"
                    placeholder="Make (Toyota)"
                    value={row.make}
                    onChange={(e) => {
                      const next = [...compatibilities];
                      next[idx] = { ...row, make: e.target.value };
                      setCompatibilities(next);
                    }}
                    className="ui-input-sm"
                  />
                  <input
                    type="text"
                    placeholder="Model (Hilux)"
                    value={row.model}
                    onChange={(e) => {
                      const next = [...compatibilities];
                      next[idx] = { ...row, model: e.target.value };
                      setCompatibilities(next);
                    }}
                    className="ui-input-sm"
                  />
                  <input
                    type="text"
                    placeholder="Year From (2015)"
                    value={row.yearFrom}
                    onChange={(e) => {
                      const next = [...compatibilities];
                      next[idx] = { ...row, yearFrom: e.target.value };
                      setCompatibilities(next);
                    }}
                    className="ui-input-sm font-mono"
                  />
                  <input
                    type="text"
                    placeholder="Year To (2023)"
                    value={row.yearTo}
                    onChange={(e) => {
                      const next = [...compatibilities];
                      next[idx] = { ...row, yearTo: e.target.value };
                      setCompatibilities(next);
                    }}
                    className="ui-input-sm font-mono"
                  />
                  <input
                    type="text"
                    placeholder="Engine (2.8L 1GD)"
                    value={row.engine}
                    onChange={(e) => {
                      const next = [...compatibilities];
                      next[idx] = { ...row, engine: e.target.value };
                      setCompatibilities(next);
                    }}
                    className="ui-input-sm"
                  />
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      placeholder="Fitment notes"
                      value={row.notes || ''}
                      onChange={(e) => {
                        const next = [...compatibilities];
                        next[idx] = { ...row, notes: e.target.value };
                        setCompatibilities(next);
                      }}
                      className="ui-input-sm flex-1 min-w-0"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setCompatibilities((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="p-1.5 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded shrink-0"
                      aria-label="Remove compatibility"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Specifications */}
        <div className="space-y-3">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-1.5">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Technical Specifications ({specifications.length})
            </h3>
            <button
              type="button"
              onClick={() =>
                setSpecifications((prev) => [...prev, { label: '', value: '' }])
              }
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Specification
            </button>
          </div>
          {specifications.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {specifications.map((spec, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    type="text"
                    placeholder="Property (e.g. Position)"
                    value={spec.label}
                    onChange={(e) => {
                      const next = [...specifications];
                      next[idx] = { ...spec, label: e.target.value };
                      setSpecifications(next);
                    }}
                    className="ui-input-sm w-1/2"
                  />
                  <input
                    type="text"
                    placeholder="Value (e.g. Front Axle)"
                    value={spec.value}
                    onChange={(e) => {
                      const next = [...specifications];
                      next[idx] = { ...spec, value: e.target.value };
                      setSpecifications(next);
                    }}
                    className="ui-input-sm w-1/2"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setSpecifications((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="p-1.5 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded shrink-0"
                    aria-label="Remove specification"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {errorMsg && (
          <div className="p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-md">
            {errorMsg}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
          <button type="button" onClick={onClose} className="ui-btn-secondary">
            Cancel
          </button>
          <button type="submit" disabled={saving} className="ui-btn-primary">
            {saving
              ? 'Saving...'
              : editingProduct
                ? 'Save Changes'
                : 'Register Spare Part'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
