import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Edit2,
  Link2,
  Mail,
  MapPin,
  Phone,
  Plus,
  Star,
  Trash2,
  Truck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { formatCurrency, formatDate } from '../lib/formatters';
import { makeEntityId } from '../lib/inventoryService';
import {
  linkSupplierProductOfflineAware,
  patchEntityImageOfflineAware,
  saveSupplierOfflineAware,
  unlinkSupplierProductOfflineAware,
} from '../lib/offlineOperations';
import type { Product, PurchaseOrder, Supplier, SupplierProduct } from '../types/mentory';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { ImageUploader } from '../components/ui/ImageUploader';
import { Modal } from '../components/ui/Modal';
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

interface SuppliersPageProps {
  suppliers: Supplier[];
  products: Product[];
  supplierProducts: SupplierProduct[];
  purchaseOrders: PurchaseOrder[];
  externalCreateTrigger?: number;
}

const PAGE_SIZE = 15;

export function SuppliersPage({
  suppliers,
  products,
  supplierProducts,
  purchaseOrders,
  externalCreateTrigger = 0,
}: SuppliersPageProps) {
  const { organization, settings, userProfile, can } = useAuth();
  const { notify } = useToast();
  const canManage = can('manage_suppliers');
  const currency = settings?.currency || 'TZS';

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [page, setPage] = useState(1);
  const [selectedSupplierId, setSelectedSupplierId] = useState<string | null>(null);

  // Create / Edit Supplier Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [draftId, setDraftId] = useState('');
  const [name, setName] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [country, setCountry] = useState('Tanzania');
  const [taxId, setTaxId] = useState('');
  const [paymentTerms, setPaymentTerms] = useState('Net 30');
  const [deliveryLeadDays, setDeliveryLeadDays] = useState('3');
  const [reliabilityRating, setReliabilityRating] = useState('4');
  const [qualityObservations, setQualityObservations] = useState('');
  const [notes, setNotes] = useState('');
  const [logoStoragePath, setLogoStoragePath] = useState('');
  const [logoAssetId, setLogoAssetId] = useState('');
  const [status, setStatus] = useState<'active' | 'inactive'>('active');
  const [saving, setSaving] = useState(false);

  // Link Product Modal
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkProductId, setLinkProductId] = useState('');
  const [linkSupplierSku, setLinkSupplierSku] = useState('');
  const [linkLastCost, setLinkLastCost] = useState('0');
  const [linkLeadDays, setLinkLeadDays] = useState('3');
  const [linkPreferred, setLinkPreferred] = useState(false);

  // Confirm unlink product
  const [unlinkTarget, setUnlinkTarget] = useState<{ id: string; label: string } | null>(null);
  const [unlinking, setUnlinking] = useState(false);

  React.useEffect(() => {
    if (externalCreateTrigger > 0 && canManage) {
      openCreateModal();
    }
  }, [externalCreateTrigger, canManage]);

  const filteredSuppliers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return suppliers
      .filter((s) => {
        if (statusFilter !== 'all' && s.status !== statusFilter) return false;
        if (!q) return true;
        return (
          s.name.toLowerCase().includes(q) ||
          (s.contactPerson && s.contactPerson.toLowerCase().includes(q)) ||
          (s.city && s.city.toLowerCase().includes(q)) ||
          (s.phone && s.phone.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [suppliers, searchQuery, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredSuppliers.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const paginatedSuppliers = filteredSuppliers.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );

  const selectedSupplier = useMemo(
    () => suppliers.find((s) => s.id === selectedSupplierId) || null,
    [suppliers, selectedSupplierId],
  );

  function openCreateModal() {
    setEditingSupplier(null);
    setDraftId(makeEntityId('sup'));
    setName('');
    setContactPerson('');
    setPhone('');
    setEmail('');
    setAddress('');
    setCity('');
    setCountry('Tanzania');
    setTaxId('');
    setPaymentTerms('Net 30');
    setDeliveryLeadDays('3');
    setReliabilityRating('4');
    setQualityObservations('');
    setNotes('');
    setLogoStoragePath('');
    setLogoAssetId('');
    setStatus('active');
    setModalOpen(true);
  }

  function openEditModal(sup: Supplier) {
    setEditingSupplier(sup);
    setDraftId(sup.id);
    setName(sup.name);
    setContactPerson(sup.contactPerson || '');
    setPhone(sup.phone || '');
    setEmail(sup.email || '');
    setAddress(sup.address || '');
    setCity(sup.city || '');
    setCountry(sup.country || '');
    setTaxId(sup.taxId || '');
    setPaymentTerms(sup.paymentTerms || 'Net 30');
    setDeliveryLeadDays(String(sup.deliveryLeadDays ?? 3));
    setReliabilityRating(String(sup.reliabilityRating ?? 4));
    setQualityObservations(sup.qualityObservations || '');
    setNotes(sup.notes || '');
    setLogoStoragePath(sup.logoStoragePath || '');
    setLogoAssetId(sup.logoAssetId || '');
    setStatus(sup.status);
    setModalOpen(true);
  }

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !userProfile || !canManage) return;
    if (!name.trim()) {
      notify('Supplier name is required.', 'error');
      return;
    }

    setSaving(true);
    try {
      const targetId = editingSupplier ? editingSupplier.id : draftId;
      const res = await saveSupplierOfflineAware({
        organizationId: organization.id,
        supplierId: targetId,
        isEdit: Boolean(editingSupplier),
        data: {
          name: name.trim().slice(0, 160),
          contactPerson: contactPerson.trim().slice(0, 120),
          phone: phone.trim().slice(0, 40),
          email: email.trim().slice(0, 160),
          address: address.trim().slice(0, 300),
          city: city.trim().slice(0, 100),
          country: country.trim().slice(0, 100),
          taxId: taxId.trim().slice(0, 80),
          paymentTerms: paymentTerms.trim().slice(0, 120),
          deliveryLeadDays: Math.max(0, Number(deliveryLeadDays) || 0),
          reliabilityRating: Math.min(5, Math.max(1, Number(reliabilityRating) || 4)),
          qualityObservations: qualityObservations.trim().slice(0, 1000),
          notes: notes.trim().slice(0, 1500),
          logoStoragePath,
          logoAssetId,
          status,
        },
        actorUid: userProfile.uid,
        actorName: userProfile.displayName,
      });
      notify(
        res.queued
          ? `Supplier ${editingSupplier ? 'updated' : 'saved'} locally. Will sync when online.`
          : editingSupplier
            ? 'Supplier updated.'
            : 'Supplier registered.',
        res.queued ? 'info' : 'success',
      );
      setModalOpen(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save supplier', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleLinkProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !userProfile || !selectedSupplier || !linkProductId || !canManage) return;
    const cost = Math.max(0, Number(linkLastCost) || 0);
    const linkId = `${selectedSupplier.id}_${linkProductId}`.slice(0, 128);
    setSaving(true);
    try {
      const res = await linkSupplierProductOfflineAware({
        organizationId: organization.id,
        linkId,
        supplierId: selectedSupplier.id,
        supplierName: selectedSupplier.name,
        productId: linkProductId,
        supplierSku: linkSupplierSku.trim().slice(0, 80),
        lastCost: cost,
        leadTimeDays: Math.max(0, Number(linkLeadDays) || 0),
        isPreferred: linkPreferred,
        actorUid: userProfile.uid,
        actorName: userProfile.displayName,
      });
      setLinkModalOpen(false);
      setLinkProductId('');
      setLinkSupplierSku('');
      notify(
        res.queued
          ? 'Product linked locally. Will sync when online.'
          : 'Product linked to supplier.',
        res.queued ? 'info' : 'success',
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to link product', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmUnlink = async () => {
    if (!unlinkTarget || !organization || !userProfile) return;
    setUnlinking(true);
    try {
      const res = await unlinkSupplierProductOfflineAware({
        organizationId: organization.id,
        linkId: unlinkTarget.id,
        actorUid: userProfile.uid,
        actorName: userProfile.displayName,
      });
      notify(
        res.queued ? 'Supplier link removed locally. Will sync when online.' : 'Supplier link removed.',
        'info',
      );
      setUnlinkTarget(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to unlink spare part.', 'error');
    } finally {
      setUnlinking(false);
    }
  };

  if (selectedSupplier) {
    const linked = supplierProducts.filter((sp) => sp.supplierId === selectedSupplier.id);
    const supplierOrders = purchaseOrders.filter((po) => po.supplierId === selectedSupplier.id);

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSelectedSupplierId(null)}
              className="w-9 h-9 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md transition-colors shrink-0"
              aria-label="Back to Suppliers"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <SignedImage
              storagePath={selectedSupplier.logoStoragePath}
              alt={selectedSupplier.name}
              entityType="suppliers"
              className="w-12 h-12 rounded-lg object-cover shrink-0"
            />
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                  {selectedSupplier.name}
                </h1>
                <StatusText
                  tone={selectedSupplier.status === 'active' ? 'success' : 'muted'}
                  label={selectedSupplier.status === 'active' ? 'Active' : 'Inactive'}
                />
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {selectedSupplier.city || 'Location unset'} · {selectedSupplier.paymentTerms || 'Standard terms'}
              </p>
            </div>
          </div>

          {canManage && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setLinkModalOpen(true)}
                className="ui-btn-secondary"
              >
                <Link2 className="w-3.5 h-3.5" />
                Link Spare Part
              </button>
              <button
                type="button"
                onClick={() => openEditModal(selectedSupplier)}
                className="ui-btn-primary"
              >
                <Edit2 className="w-3.5 h-3.5" />
                Edit Supplier
              </button>
            </div>
          )}
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiStatCard
            label="Total Purchase Value"
            value={formatCurrency(selectedSupplier.totalPurchaseValue ?? 0, currency)}
          />
          <KpiStatCard
            label="Outstanding Payable"
            value={formatCurrency(selectedSupplier.outstandingBalance ?? 0, currency)}
            tone={(selectedSupplier.outstandingBalance ?? 0) > 0 ? 'warning' : 'neutral'}
          />
          <KpiStatCard
            label="Typical Lead Time"
            value={`${selectedSupplier.deliveryLeadDays ?? 0} days`}
          />
          <KpiStatCard
            label="Reliability Rating"
            value={
              <span className="inline-flex items-center gap-1.5">
                {selectedSupplier.reliabilityRating ?? 4} / 5
                <Star className="w-4 h-4 text-amber-500 fill-amber-500" />
              </span>
            }
          />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Contact & Quality Profile */}
          <div className="ui-card p-5 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 border-b border-slate-100 dark:border-slate-800 pb-2">
              Supplier Profile & Quality Notes
            </h2>
            <dl className="space-y-2.5 text-xs">
              <div className="flex items-start gap-2">
                <Truck className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 mt-0.5 shrink-0" />
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Contact Person</dt>
                  <dd className="font-medium text-slate-900 dark:text-slate-100">
                    {selectedSupplier.contactPerson || '—'}
                  </dd>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <Phone className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 mt-0.5 shrink-0" />
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Phone</dt>
                  <dd className="font-mono text-slate-900 dark:text-slate-100">
                    {selectedSupplier.phone || '—'}
                  </dd>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <Mail className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 mt-0.5 shrink-0" />
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Email</dt>
                  <dd className="text-slate-900 dark:text-slate-100">
                    {selectedSupplier.email || '—'}
                  </dd>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <MapPin className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 mt-0.5 shrink-0" />
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Address</dt>
                  <dd className="text-slate-900 dark:text-slate-100">
                    {[selectedSupplier.address, selectedSupplier.city, selectedSupplier.country]
                      .filter(Boolean)
                      .join(', ') || '—'}
                  </dd>
                </div>
              </div>
              {selectedSupplier.taxId && (
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Tax / TIN ID</dt>
                  <dd className="font-mono text-slate-900 dark:text-slate-100">
                    {selectedSupplier.taxId}
                  </dd>
                </div>
              )}
            </dl>

            <div className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-2 text-xs">
              <div>
                <div className="font-medium text-slate-700 dark:text-slate-300">
                  Quality & Reliability Observations
                </div>
                <p className="text-slate-600 dark:text-slate-400 mt-0.5">
                  {selectedSupplier.qualityObservations || 'No quality observations logged yet.'}
                </p>
              </div>
              {selectedSupplier.notes && (
                <div>
                  <div className="font-medium text-slate-700 dark:text-slate-300">
                    Internal Notes
                  </div>
                  <p className="text-slate-600 dark:text-slate-400 mt-0.5">
                    {selectedSupplier.notes}
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Supplied Products & Recent Purchase Orders */}
          <div className="lg:col-span-2 space-y-6">
            <div className="ui-card overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Supplied Spare Parts ({linked.length})
                </h2>
              </div>
              {linked.length === 0 ? (
                <EmptyState
                  icon={Link2}
                  title="No spare parts linked yet"
                  description="Link spare parts to track vendor SKU codes, last purchase cost, and lead times."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-semibold">
                      <tr>
                        <th className="px-4 py-2.5">Product</th>
                        <th className="px-4 py-2.5">Supplier SKU</th>
                        <th className="px-4 py-2.5 text-right">Last Cost</th>
                        <th className="px-4 py-2.5 text-right">Lead Time</th>
                        <th className="px-4 py-2.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {linked.map((sp) => {
                        const prod = products.find((p) => p.id === sp.productId);
                        const label = prod ? `${prod.name} (${prod.sku})` : sp.productId;
                        return (
                          <tr key={sp.id}>
                            <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                              {label}
                              {sp.isPreferred && (
                                <span className="ml-2 text-blue-600 dark:text-blue-400 font-normal">
                                  · Preferred
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-400">
                              {sp.supplierSku || '—'}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                              {formatCurrency(sp.lastCost, currency)}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                              {sp.leadTimeDays ?? selectedSupplier.deliveryLeadDays ?? 0}d
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              {canManage && (
                                <button
                                  type="button"
                                  onClick={() => setUnlinkTarget({ id: sp.id, label })}
                                  className="p-1 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded"
                                  aria-label={`Unlink ${label}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5 inline" />
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="ui-card overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Recent Purchase Orders ({supplierOrders.length})
                </h2>
              </div>
              {supplierOrders.length === 0 ? (
                <EmptyState
                  icon={Truck}
                  title="No purchase orders recorded"
                  description="Purchase orders placed with this supplier will appear here."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-semibold">
                      <tr>
                        <th className="px-4 py-2.5">PO Number</th>
                        <th className="px-4 py-2.5">Date</th>
                        <th className="px-4 py-2.5">Status</th>
                        <th className="px-4 py-2.5 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {supplierOrders.slice(0, 10).map((po) => (
                        <tr key={po.id}>
                          <td className="px-4 py-2.5 font-mono font-medium text-slate-900 dark:text-slate-100">
                            {po.orderNumber}
                          </td>
                          <td className="px-4 py-2.5 text-slate-600 dark:text-slate-400 tabular-nums">
                            {formatDate(po.createdAt, settings?.dateFormat, settings?.timezone)}
                          </td>
                          <td className="px-4 py-2.5">
                            <StatusText
                              tone={
                                po.status === 'received'
                                  ? 'success'
                                  : po.status === 'cancelled'
                                    ? 'danger'
                                    : po.status === 'partially_received'
                                      ? 'warning'
                                      : 'info'
                              }
                              label={po.status.replace(/_/g, ' ')}
                            />
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                            {formatCurrency(po.totalAmount, currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Link Product Modal */}
        <Modal
          open={linkModalOpen}
          onClose={() => setLinkModalOpen(false)}
          title={`Link Spare Part to ${selectedSupplier.name}`}
          maxWidthClass="max-w-md"
        >
          <form onSubmit={handleLinkProduct} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Select Product *
              </label>
              <select
                required
                value={linkProductId}
                onChange={(e) => {
                  const id = e.target.value;
                  setLinkProductId(id);
                  const prod = products.find((p) => p.id === id);
                  if (prod) setLinkLastCost(String(prod.purchaseCost));
                }}
                className="ui-select w-full"
              >
                <option value="">Choose a spare part...</option>
                {products
                  .filter((p) => p.status === 'active')
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.sku})
                    </option>
                  ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Supplier Part Code
                </label>
                <input
                  type="text"
                  value={linkSupplierSku}
                  onChange={(e) => setLinkSupplierSku(e.target.value)}
                  className="ui-input font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Unit Cost ({currency}) *
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  value={linkLastCost}
                  onChange={(e) => setLinkLastCost(e.target.value)}
                  className="ui-input font-mono"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Lead Time (Days)
              </label>
              <input
                type="number"
                min="0"
                value={linkLeadDays}
                onChange={(e) => setLinkLeadDays(e.target.value)}
                className="ui-input font-mono"
              />
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={linkPreferred}
                onChange={(e) => setLinkPreferred(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-600"
              />
              Set as preferred supplier for this product
            </label>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setLinkModalOpen(false)}
                className="ui-btn-secondary"
              >
                Cancel
              </button>
              <button type="submit" disabled={saving} className="ui-btn-primary">
                {saving ? 'Linking...' : 'Link Product'}
              </button>
            </div>
          </form>
        </Modal>

        <ConfirmDialog
          open={Boolean(unlinkTarget)}
          onClose={() => setUnlinkTarget(null)}
          onConfirm={handleConfirmUnlink}
          loading={unlinking}
          variant="danger"
          title="Remove Supplier Part Link"
          description={
            unlinkTarget
              ? `Remove the link between ${selectedSupplier.name} and ${unlinkTarget.label}?`
              : ''
          }
          confirmLabel="Remove Link"
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Suppliers"
        description="Manage automotive spare-parts wholesalers, manufacturers, delivery performance, and payables."
        actions={
          canManage ? (
            <button type="button" onClick={openCreateModal} className="ui-btn-primary">
              <Plus className="w-3.5 h-3.5" />
              New Supplier
            </button>
          ) : undefined
        }
      />

      {/* Filter Bar */}
      <div className="ui-card p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <SearchInput
          value={searchQuery}
          onChange={(val) => {
            setSearchQuery(val);
            setPage(1);
          }}
          placeholder="Search suppliers by name, contact, city, or phone..."
          className="flex-1 max-w-sm"
        />

        <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-md">
          {(['all', 'active', 'inactive'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => {
                setStatusFilter(st);
                setPage(1);
              }}
              className={`px-3 py-1 text-xs font-medium rounded capitalize transition-colors ${
                statusFilter === st
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {/* Suppliers Table & Mobile Cards */}
      <div className="ui-card overflow-hidden">
        {paginatedSuppliers.length === 0 ? (
          <EmptyState
            icon={Truck}
            title={suppliers.length === 0 ? 'No suppliers registered yet' : 'No matching suppliers'}
            description={
              suppliers.length === 0
                ? 'Add your first spare-parts vendor to track costs, purchase orders, and payables.'
                : 'No suppliers match your current search or status filter.'
            }
            action={
              suppliers.length === 0 && canManage ? (
                <button type="button" onClick={openCreateModal} className="ui-btn-primary">
                  <Plus className="w-3.5 h-3.5" />
                  New Supplier
                </button>
              ) : undefined
            }
          />
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3">Supplier</th>
                    <th className="px-5 py-3">Contact</th>
                    <th className="px-5 py-3">Location</th>
                    <th className="px-5 py-3">Terms & Lead</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Purchases</th>
                    <th className="px-5 py-3 text-right">Payable</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {paginatedSuppliers.map((sup) => (
                    <tr
                      key={sup.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="px-5 py-3">
                        <button
                          type="button"
                          onClick={() => setSelectedSupplierId(sup.id)}
                          className="flex items-center gap-3 text-left group"
                        >
                          <SignedImage
                            storagePath={sup.logoStoragePath}
                            alt={sup.name}
                            entityType="suppliers"
                            className="w-9 h-9 rounded-md object-cover shrink-0"
                          />
                          <div>
                            <div className="font-medium text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400">
                              {sup.name}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              Rating: {sup.reliabilityRating ?? 4}/5
                            </div>
                          </div>
                        </button>
                      </td>
                      <td className="px-5 py-3 text-xs">
                        <div className="text-slate-900 dark:text-slate-100 font-medium">
                          {sup.contactPerson || '—'}
                        </div>
                        <div className="text-slate-500 dark:text-slate-400 font-mono">
                          {sup.phone || sup.email || '—'}
                        </div>
                      </td>
                      <td className="px-5 py-3 text-xs text-slate-600 dark:text-slate-400">
                        {[sup.city, sup.country].filter(Boolean).join(', ') || '—'}
                      </td>
                      <td className="px-5 py-3 text-xs text-slate-600 dark:text-slate-400">
                        <div>{sup.paymentTerms || 'Net 30'}</div>
                        <div className="text-slate-400 dark:text-slate-500">
                          {sup.deliveryLeadDays ?? 0} days lead
                        </div>
                      </td>
                      <td className="px-5 py-3">
                        <StatusText
                          tone={sup.status === 'active' ? 'success' : 'muted'}
                          label={sup.status === 'active' ? 'Active' : 'Inactive'}
                        />
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100">
                        {formatCurrency(sup.totalPurchaseValue ?? 0, currency)}
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-xs tabular-nums text-amber-600 dark:text-amber-400 font-medium">
                        {formatCurrency(sup.outstandingBalance ?? 0, currency)}
                      </td>
                      <td className="px-5 py-3 text-right space-x-3 text-xs whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setSelectedSupplierId(sup.id)}
                          className="font-medium text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          Profile
                        </button>
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => openEditModal(sup)}
                            className="font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                          >
                            Edit
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
              {paginatedSuppliers.map((sup) => (
                <div key={sup.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setSelectedSupplierId(sup.id)}
                      className="flex items-center gap-3 text-left min-w-0 flex-1"
                    >
                      <SignedImage
                        storagePath={sup.logoStoragePath}
                        alt={sup.name}
                        entityType="suppliers"
                        className="w-9 h-9 rounded-md object-cover shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="font-medium text-sm text-slate-900 dark:text-slate-100 truncate">
                          {sup.name}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {[sup.contactPerson, sup.phone || sup.city].filter(Boolean).join(' · ') || 'No contact info'}
                        </div>
                      </div>
                    </button>
                    <StatusText
                      tone={sup.status === 'active' ? 'success' : 'muted'}
                      label={sup.status === 'active' ? 'Active' : 'Inactive'}
                    />
                  </div>
                  <div className="flex items-center justify-between text-xs pt-1">
                    <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                      Payable:{' '}
                      <strong className="font-mono text-amber-600 dark:text-amber-400">
                        {formatCurrency(sup.outstandingBalance ?? 0, currency)}
                      </strong>
                    </span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setSelectedSupplierId(sup.id)}
                        className="font-medium text-blue-600 dark:text-blue-400"
                      >
                        Profile
                      </button>
                      {canManage && (
                        <button
                          type="button"
                          onClick={() => openEditModal(sup)}
                          className="font-medium text-slate-600 dark:text-slate-400"
                        >
                          Edit
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        <PaginationBar
          page={currentPage}
          totalPages={totalPages}
          totalItems={filteredSuppliers.length}
          pageSize={PAGE_SIZE}
          onPageChange={setPage}
          itemLabel="suppliers"
        />
      </div>

      {/* Create / Edit Supplier Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingSupplier ? `Edit Supplier: ${editingSupplier.name}` : 'Register Supplier'}
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleSaveSupplier} className="space-y-4">
          {organization && (
            <ImageUploader
              organizationId={organization.id}
              entityType="suppliers"
              entityId={draftId}
              currentStoragePath={logoStoragePath || undefined}
              currentAssetId={logoAssetId || undefined}
              label="Supplier Logo"
              onUploaded={async ({ storagePath, assetId }) => {
                setLogoStoragePath(storagePath);
                setLogoAssetId(assetId);
                if (editingSupplier && organization && userProfile) {
                  await patchEntityImageOfflineAware({
                    organizationId: organization.id,
                    collectionName: 'suppliers',
                    entityId: editingSupplier.id,
                    storagePath,
                    assetId,
                    actorUid: userProfile.uid,
                    actorName: userProfile.displayName,
                  });
                }
              }}
              onDeleted={async () => {
                setLogoStoragePath('');
                setLogoAssetId('');
                if (editingSupplier && organization && userProfile) {
                  await patchEntityImageOfflineAware({
                    organizationId: organization.id,
                    collectionName: 'suppliers',
                    entityId: editingSupplier.id,
                    storagePath: '',
                    assetId: '',
                    actorUid: userProfile.uid,
                    actorName: userProfile.displayName,
                  });
                }
              }}
            />
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Supplier / Business Name *
              </label>
              <input
                type="text"
                required
                maxLength={160}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="ui-input"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Contact Person
              </label>
              <input
                type="text"
                maxLength={120}
                value={contactPerson}
                onChange={(e) => setContactPerson(e.target.value)}
                className="ui-input"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Phone
              </label>
              <input
                type="text"
                maxLength={40}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="ui-input"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Email
              </label>
              <input
                type="email"
                maxLength={160}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="ui-input"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                City
              </label>
              <input
                type="text"
                maxLength={100}
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="ui-input"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Country
              </label>
              <input
                type="text"
                maxLength={100}
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className="ui-input"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Physical Address
              </label>
              <input
                type="text"
                maxLength={300}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="ui-input"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Tax / TIN ID (Optional)
              </label>
              <input
                type="text"
                maxLength={80}
                value={taxId}
                onChange={(e) => setTaxId(e.target.value)}
                className="ui-input font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Payment Terms
              </label>
              <input
                type="text"
                maxLength={120}
                value={paymentTerms}
                onChange={(e) => setPaymentTerms(e.target.value)}
                className="ui-input"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Typical Delivery Time (Days)
              </label>
              <input
                type="number"
                min="0"
                value={deliveryLeadDays}
                onChange={(e) => setDeliveryLeadDays(e.target.value)}
                className="ui-input font-mono"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Reliability (1-5)
                </label>
                <select
                  value={reliabilityRating}
                  onChange={(e) => setReliabilityRating(e.target.value)}
                  className="ui-select w-full"
                >
                  <option value="5">5 — Excellent</option>
                  <option value="4">4 — Reliable</option>
                  <option value="3">3 — Average</option>
                  <option value="2">2 — Delays</option>
                  <option value="1">1 — Poor</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Status
                </label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as 'active' | 'inactive')}
                  className="ui-select w-full"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Product Quality & Reliability Observations
            </label>
            <textarea
              rows={2}
              maxLength={1000}
              value={qualityObservations}
              onChange={(e) => setQualityObservations(e.target.value)}
              placeholder="e.g. Genuine OEM packaging, consistent brake pad tolerances..."
              className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Notes
            </label>
            <textarea
              rows={2}
              maxLength={1500}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="ui-btn-secondary"
            >
              Cancel
            </button>
            <button type="submit" disabled={saving} className="ui-btn-primary">
              {saving ? 'Saving...' : editingSupplier ? 'Save Changes' : 'Register Supplier'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
