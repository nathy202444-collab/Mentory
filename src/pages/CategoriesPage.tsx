import React, { useMemo, useState } from 'react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { Edit2, FolderPlus, RotateCcw, Tags } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { PRELOADED_AUTOMOTIVE_CATEGORIES } from '../lib/automotiveSeeds';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { makeEntityId, writeAuditLog } from '../lib/inventoryService';
import { VALID_CATEGORY_CODE_REGEX, type Category, type Product } from '../types/mentory';
import { ImageUploader } from '../components/ui/ImageUploader';
import { Modal } from '../components/ui/Modal';
import { SignedImage } from '../components/ui/SignedImage';
import { useToast } from '../components/ui/Toast';
import { EmptyState, PageHeader, SearchInput, StatusText } from '../components/ui/UiPrimitives';

interface CategoriesPageProps {
  categories: Category[];
  products: Product[];
  onFilterProductsByCategory: (categoryId: string) => void;
  externalCreateTrigger?: number;
}

export function CategoriesPage({
  categories,
  products,
  onFilterProductsByCategory,
  externalCreateTrigger = 0,
}: CategoriesPageProps) {
  const { organization, userProfile, can } = useAuth();
  const { notify } = useToast();
  const canEdit = can('manage_categories');

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [draftId, setDraftId] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [subcategoriesInput, setSubcategoriesInput] = useState('');
  const [imageStoragePath, setImageStoragePath] = useState('');
  const [imageAssetId, setImageAssetId] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);

  React.useEffect(() => {
    if (externalCreateTrigger > 0 && canEdit) {
      openCreateModal();
    }
  }, [externalCreateTrigger, canEdit]);

  const productCountByCategory = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of products) {
      if (p.status !== 'archived') {
        map[p.categoryId] = (map[p.categoryId] || 0) + 1;
      }
    }
    return map;
  }, [products]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return categories
      .filter((c) => {
        if (statusFilter === 'active' && !c.isActive) return false;
        if (statusFilter === 'inactive' && c.isActive) return false;
        if (!q) return true;
        return (
          c.name.toLowerCase().includes(q) ||
          c.code.toLowerCase().includes(q) ||
          (c.subcategories || []).some((sub) => sub.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [categories, searchQuery, statusFilter]);

  function openCreateModal() {
    setEditingCategory(null);
    setDraftId(makeEntityId('cat'));
    setName('');
    setCode('');
    setDescription('');
    setSubcategoriesInput('');
    setImageStoragePath('');
    setImageAssetId('');
    setIsActive(true);
    setModalOpen(true);
  }

  function openEditModal(cat: Category) {
    setEditingCategory(cat);
    setDraftId(cat.id);
    setName(cat.name);
    setCode(cat.code);
    setDescription(cat.description || '');
    setSubcategoriesInput((cat.subcategories || []).join(', '));
    setImageStoragePath(cat.imageStoragePath || '');
    setImageAssetId(cat.imageAssetId || '');
    setIsActive(cat.isActive);
    setModalOpen(true);
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !userProfile || !canEdit) return;

    const cleanName = name.trim();
    const cleanCode = code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (!cleanName || !VALID_CATEGORY_CODE_REGEX.test(cleanCode)) {
      notify('Category name and an alphanumeric code prefix (e.g. ENG, BRK) are required.', 'error');
      return;
    }

    const codeClash = categories.find(
      (c) => c.code.toUpperCase() === cleanCode && c.id !== editingCategory?.id,
    );
    if (codeClash) {
      notify(`Category code "${cleanCode}" is already used by "${codeClash.name}".`, 'error');
      return;
    }

    const subcategories = subcategoriesInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 50);

    setSaving(true);
    try {
      if (editingCategory) {
        await updateDoc(doc(db, 'categories', editingCategory.id), {
          name: cleanName,
          code: cleanCode,
          description: description.trim(),
          subcategories,
          imageStoragePath,
          imageAssetId,
          isActive,
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          organizationId: organization.id,
          action: 'CATEGORY_UPDATED',
          entityType: 'category',
          entityId: editingCategory.id,
          summary: `Updated category "${cleanName}" (${cleanCode}).`,
          actorUid: userProfile.uid,
          actorName: userProfile.displayName,
        });
        notify('Category updated.', 'success');
      } else {
        await setDoc(doc(db, 'categories', draftId), {
          id: draftId,
          organizationId: organization.id,
          name: cleanName,
          code: cleanCode,
          description: description.trim(),
          subcategories,
          imageStoragePath,
          imageAssetId,
          productCount: 0,
          isActive,
          createdBy: userProfile.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          organizationId: organization.id,
          action: 'CATEGORY_CREATED',
          entityType: 'category',
          entityId: draftId,
          summary: `Created category "${cleanName}" (${cleanCode}).`,
          actorUid: userProfile.uid,
          actorName: userProfile.displayName,
        });
        notify('Category created.', 'success');
      }
      setModalOpen(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `categories/${draftId}`);
    } finally {
      setSaving(false);
    }
  };

  const restoreMissingDefaults = async () => {
    if (!organization || !userProfile || !canEdit) return;
    const existingCodes = new Set(categories.map((c) => c.code.toUpperCase()));
    const missing = PRELOADED_AUTOMOTIVE_CATEGORIES.filter((s) => !existingCodes.has(s.code));
    if (missing.length === 0) {
      notify('All 12 default automotive categories are already present.', 'info');
      return;
    }
    try {
      await Promise.all(
        missing.map((seed) => {
          const catId = makeEntityId('cat');
          return setDoc(doc(db, 'categories', catId), {
            id: catId,
            organizationId: organization.id,
            name: seed.name,
            code: seed.code,
            description: seed.description,
            subcategories: seed.subcategories,
            productCount: 0,
            isActive: true,
            createdBy: userProfile.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }),
      );
      notify(`Restored ${missing.length} default automotive categories.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to restore defaults', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Product Categories"
        description="Automotive spare-part groups, subcategory hierarchies, and SKU code prefixes."
        actions={
          canEdit ? (
            <>
              <button
                type="button"
                onClick={() => void restoreMissingDefaults()}
                className="ui-btn-secondary"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Sync Default Categories
              </button>
              <button
                type="button"
                onClick={openCreateModal}
                className="ui-btn-primary"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                New Category
              </button>
            </>
          ) : undefined
        }
      />

      {/* Filters Bar */}
      <div className="ui-card p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <SearchInput
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Search categories, prefixes, or subcategories..."
          className="flex-1 max-w-sm"
        />

        <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-md">
          {(['all', 'active', 'inactive'] as const).map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => setStatusFilter(status)}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors capitalize ${
                statusFilter === status
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {status}
            </button>
          ))}
        </div>
      </div>

      {/* Categories Table & Mobile Cards */}
      <div className="ui-card overflow-hidden">
        {filtered.length === 0 ? (
          <EmptyState
            icon={Tags}
            title="No categories found"
            description="No categories match your current search or filter."
          />
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3">Category</th>
                    <th className="px-5 py-3">Prefix Code</th>
                    <th className="px-5 py-3">Subcategories</th>
                    <th className="px-5 py-3 text-right">Products</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filtered.map((cat) => {
                    const count = productCountByCategory[cat.id] ?? 0;
                    return (
                      <tr key={cat.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-5 py-3">
                          <div className="flex items-center gap-3">
                            <SignedImage
                              storagePath={cat.imageStoragePath}
                              alt={cat.name}
                              entityType="categories"
                              className="w-10 h-10 rounded-md object-cover shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="font-medium text-slate-900 dark:text-slate-100">
                                {cat.name}
                              </div>
                              {cat.description && (
                                <div className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-xs">
                                  {cat.description}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-5 py-3 font-mono text-xs font-semibold text-slate-800 dark:text-slate-200">
                          {cat.code}
                        </td>
                        <td className="px-5 py-3 text-xs text-slate-600 dark:text-slate-400">
                          {cat.subcategories && cat.subcategories.length > 0
                            ? cat.subcategories.join(' · ')
                            : '—'}
                        </td>
                        <td className="px-5 py-3 text-right font-mono text-xs tabular-nums">
                          <button
                            type="button"
                            onClick={() => onFilterProductsByCategory(cat.id)}
                            className="font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            {count}
                          </button>
                        </td>
                        <td className="px-5 py-3">
                          <StatusText
                            tone={cat.isActive ? 'success' : 'muted'}
                            label={cat.isActive ? 'Active' : 'Inactive'}
                          />
                        </td>
                        <td className="px-5 py-3 text-right">
                          {canEdit ? (
                            <button
                              type="button"
                              onClick={() => openEditModal(cat)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                              Edit
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400 dark:text-slate-500">View only</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.map((cat) => {
                const count = productCountByCategory[cat.id] ?? 0;
                return (
                  <div key={cat.id} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <SignedImage
                          storagePath={cat.imageStoragePath}
                          alt={cat.name}
                          entityType="categories"
                          className="w-10 h-10 rounded-md object-cover shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="font-medium text-sm text-slate-900 dark:text-slate-100 truncate">
                            {cat.name}
                          </div>
                          <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                            Code: {cat.code}
                          </div>
                        </div>
                      </div>
                      <StatusText
                        tone={cat.isActive ? 'success' : 'muted'}
                        label={cat.isActive ? 'Active' : 'Inactive'}
                      />
                    </div>
                    <div className="flex items-center justify-between text-xs pt-1">
                      <button
                        type="button"
                        onClick={() => onFilterProductsByCategory(cat.id)}
                        className="font-mono font-semibold text-blue-600 dark:text-blue-400 hover:underline tabular-nums"
                      >
                        {count} product{count === 1 ? '' : 's'}
                      </button>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => openEditModal(cat)}
                          className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-300"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                          Edit
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Category Create/Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingCategory ? `Edit Category: ${editingCategory.name}` : 'New Automotive Category'}
        subtitle="Category codes are used as prefixes when automatically generating product codes."
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSave} className="space-y-4">
          {organization && (
            <ImageUploader
              organizationId={organization.id}
              entityType="categories"
              entityId={draftId}
              currentStoragePath={imageStoragePath || undefined}
              currentAssetId={imageAssetId || undefined}
              label="Category Image"
              onUploaded={async ({ storagePath, assetId }) => {
                setImageStoragePath(storagePath);
                setImageAssetId(assetId);
                if (editingCategory) {
                  await updateDoc(doc(db, 'categories', editingCategory.id), {
                    imageStoragePath: storagePath,
                    imageAssetId: assetId,
                    updatedAt: serverTimestamp(),
                  });
                }
              }}
              onDeleted={async () => {
                setImageStoragePath('');
                setImageAssetId('');
                if (editingCategory) {
                  await updateDoc(doc(db, 'categories', editingCategory.id), {
                    imageStoragePath: '',
                    imageAssetId: '',
                    updatedAt: serverTimestamp(),
                  });
                }
              }}
            />
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Category Name *
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Exhaust System"
                className="ui-input"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Code Prefix *
              </label>
              <input
                type="text"
                required
                maxLength={16}
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))}
                placeholder="EXH"
                className="ui-input font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Description
            </label>
            <textarea
              rows={2}
              maxLength={500}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Subcategories (comma-separated)
            </label>
            <input
              type="text"
              value={subcategoriesInput}
              onChange={(e) => setSubcategoriesInput(e.target.value)}
              placeholder="e.g. Mufflers, Catalytic converters, Gaskets"
              className="ui-input"
            />
          </div>

          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-600"
            />
            Category is active
          </label>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="ui-btn-secondary"
            >
              Cancel
            </button>
            <button type="submit" disabled={saving} className="ui-btn-primary">
              {saving ? 'Saving...' : editingCategory ? 'Save Changes' : 'Create Category'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
