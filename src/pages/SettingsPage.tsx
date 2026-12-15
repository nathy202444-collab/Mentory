import React, { useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Archive,
  Building2,
  Check,
  Database,
  FileDigit,
  HardDrive,
  Plus,
  Shield,
  Sliders,
  Trash2,
  UserPlus,
  Users,
  Warehouse as WarehouseIcon,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ROLE_LABELS } from '../lib/automotiveSeeds';
import { db, handleFirestoreError, isOfflineLikeError, OperationType } from '../lib/firebase';
import { formatDate, formatProductCode, toDate } from '../lib/formatters';
import { makeEntityId, writeAuditLog } from '../lib/inventoryService';
import { fetchStorageStatus, type StorageStatusResponse } from '../lib/storageClient';
import type {
  AuditLog,
  Invitation,
  OrganizationSettings,
  UserProfile,
  UserRole,
  Warehouse,
} from '../types/mentory';
import { ImageUploader } from '../components/ui/ImageUploader';
import { Modal } from '../components/ui/Modal';
import { SignedImage } from '../components/ui/SignedImage';
import { useToast } from '../components/ui/Toast';
import { LocalBackupRecoveryView } from '../components/backup/LocalBackupRecoveryView';

type SettingsTab =
  | 'profile'
  | 'regional'
  | 'sku'
  | 'documents'
  | 'warehouses'
  | 'team'
  | 'storage'
  | 'backup';

export function SettingsPage({ onOpenAuditLogs }: { onOpenAuditLogs?: () => void } = {}) {
  const { organization, settings, userProfile, warehouses, can, refreshWorkspaceData } = useAuth();
  const { notify } = useToast();

  const [tab, setTab] = useState<SettingsTab>('profile');
  const isOwner = can('manage_settings');

  // Business Profile state
  const [orgName, setOrgName] = useState(organization?.name || '');
  const [legalName, setLegalName] = useState(organization?.legalName || '');
  const [taxId, setTaxId] = useState(organization?.taxId || '');
  const [orgEmail, setOrgEmail] = useState(organization?.email || '');
  const [orgPhone, setOrgPhone] = useState(organization?.phone || '');
  const [orgAddress, setOrgAddress] = useState(organization?.address || '');
  const [orgCity, setOrgCity] = useState(organization?.city || '');
  const [orgCountry, setOrgCountry] = useState(organization?.country || '');

  // My Profile state
  const [myDisplayName, setMyDisplayName] = useState(userProfile?.displayName || '');
  const [myPhone, setMyPhone] = useState(userProfile?.phone || '');

  // Settings state
  const [currency, setCurrency] = useState(settings?.currency || 'TZS');
  const [timezone, setTimezone] = useState(settings?.timezone || 'Africa/Dar_es_Salaam');
  const [dateFormat, setDateFormat] = useState<OrganizationSettings['dateFormat']>(
    settings?.dateFormat || 'DD/MM/YYYY',
  );
  const [taxEnabled, setTaxEnabled] = useState(Boolean(settings?.taxEnabled));
  const [taxLabel, setTaxLabel] = useState(settings?.taxLabel || 'VAT');
  const [defaultTaxRate, setDefaultTaxRate] = useState(String(settings?.defaultTaxRate ?? 0));

  const [skuPrefix, setSkuPrefix] = useState(settings?.skuPrefix || 'PRT');
  const [skuSeparator, setSkuSeparator] = useState(settings?.skuSeparator ?? '-');
  const [skuPadding, setSkuPadding] = useState(String(settings?.skuPadding ?? 6));
  const [barcodeFormat, setBarcodeFormat] = useState<NonNullable<OrganizationSettings['barcodeFormat']>>(
    settings?.barcodeFormat || 'CODE128',
  );
  const [allowNegativeStock, setAllowNegativeStock] = useState(Boolean(settings?.allowNegativeStock));

  const [docPrefixes, setDocPrefixes] = useState({
    quotation: settings?.documentPrefixes?.quotation || 'QTN',
    salesOrder: settings?.documentPrefixes?.salesOrder || 'SO',
    invoice: settings?.documentPrefixes?.invoice || 'INV',
    receipt: settings?.documentPrefixes?.receipt || 'RCT',
    purchaseOrder: settings?.documentPrefixes?.purchaseOrder || 'PO',
    goodsReceived: settings?.documentPrefixes?.goodsReceived || 'GRN',
    creditNote: settings?.documentPrefixes?.creditNote || 'CN',
  });
  const [paymentMethodsText, setPaymentMethodsText] = useState(
    (settings?.paymentMethods || ['Cash', 'Bank transfer', 'Mobile money', 'Other']).join(', '),
  );
  const [notifyLowStock, setNotifyLowStock] = useState(settings?.notifyLowStock ?? true);
  const [notifyPurchaseReceipts, setNotifyPurchaseReceipts] = useState(
    settings?.notifyPurchaseReceipts ?? true,
  );
  const [notifyUnpaidInvoices, setNotifyUnpaidInvoices] = useState(
    settings?.notifyUnpaidInvoices ?? true,
  );

  const [saving, setSaving] = useState(false);

  // Warehouses modal
  const [whModalOpen, setWhModalOpen] = useState(false);
  const [editingWh, setEditingWh] = useState<Warehouse | null>(null);
  const [whName, setWhName] = useState('');
  const [whCode, setWhCode] = useState('');
  const [whDesc, setWhDesc] = useState('');
  const [whAddr, setWhAddr] = useState('');
  const [whActive, setWhActive] = useState(true);

  // Team & Audit state
  const [teamMembers, setTeamMembers] = useState<UserProfile[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [storageStatus, setStorageStatus] = useState<StorageStatusResponse | null>(null);
  const [storageLoading, setStorageLoading] = useState(false);

  // Invite modal
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<Exclude<UserRole, 'owner' | 'user'>>('inventory_staff');

  useEffect(() => {
    if (!organization) return;
    setOrgName(organization.name || '');
    setLegalName(organization.legalName || '');
    setTaxId(organization.taxId || '');
    setOrgEmail(organization.email || '');
    setOrgPhone(organization.phone || '');
    setOrgAddress(organization.address || '');
    setOrgCity(organization.city || '');
    setOrgCountry(organization.country || '');
  }, [organization]);

  useEffect(() => {
    if (!userProfile) return;
    setMyDisplayName(userProfile.displayName || '');
    setMyPhone(userProfile.phone || '');
  }, [userProfile]);

  useEffect(() => {
    if (!settings) return;
    setCurrency(settings.currency || 'TZS');
    setTimezone(settings.timezone || 'Africa/Dar_es_Salaam');
    setDateFormat(settings.dateFormat || 'DD/MM/YYYY');
    setTaxEnabled(Boolean(settings.taxEnabled));
    setTaxLabel(settings.taxLabel || 'VAT');
    setDefaultTaxRate(String(settings.defaultTaxRate ?? 0));
    setSkuPrefix(settings.skuPrefix || 'PRT');
    setSkuSeparator(settings.skuSeparator ?? '-');
    setSkuPadding(String(settings.skuPadding ?? 6));
    setBarcodeFormat(settings.barcodeFormat || 'CODE128');
    setAllowNegativeStock(Boolean(settings.allowNegativeStock));
    setNotifyLowStock(settings.notifyLowStock ?? true);
    setNotifyPurchaseReceipts(settings.notifyPurchaseReceipts ?? true);
    setNotifyUnpaidInvoices(settings.notifyUnpaidInvoices ?? true);
    if (settings.documentPrefixes) {
      setDocPrefixes(settings.documentPrefixes);
    }
    if (settings.paymentMethods) {
      setPaymentMethodsText(settings.paymentMethods.join(', '));
    }
  }, [settings]);

  const loadTeamData = async () => {
    if (!organization || !can('view_audit_logs') || !navigator.onLine) return;
    try {
      const [usersSnap, invitesSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'users'),
            where('organizationId', '==', organization.id),
            limit(50),
          ),
        ),
        getDocs(
          query(
            collection(db, 'invitations'),
            where('organizationId', '==', organization.id),
            limit(50),
          ),
        ),
      ]);
      setTeamMembers(usersSnap.docs.map((d) => d.data() as UserProfile));
      setInvitations(invitesSnap.docs.map((d) => d.data() as Invitation));
    } catch (err) {
      if (!isOfflineLikeError(err)) {
        handleFirestoreError(err, OperationType.LIST, 'users');
      }
    }
  };

  const loadStorageAndAudit = async () => {
    if (!organization) return;
    if (!navigator.onLine) {
      setStorageStatus(null);
      return;
    }
    setStorageLoading(true);
    try {
      const status = await fetchStorageStatus();
      setStorageStatus(status);
    } catch {
      setStorageStatus(null);
    } finally {
      setStorageLoading(false);
    }

    if (can('view_audit_logs')) {
      try {
        const logsSnap = await getDocs(
          query(
            collection(db, 'auditLogs'),
            where('organizationId', '==', organization.id),
            limit(200),
          ),
        );
        const sortedLogs = logsSnap.docs
          .map((d) => d.data() as AuditLog)
          .sort((a, b) => (toDate(b.createdAt)?.getTime() || 0) - (toDate(a.createdAt)?.getTime() || 0))
          .slice(0, 50);
        setAuditLogs(sortedLogs);
      } catch {
        // Ignore if restricted
      }
    }
  };

  useEffect(() => {
    if (tab === 'team') {
      void loadTeamData();
    } else if (tab === 'storage') {
      void loadStorageAndAudit();
    }
  }, [tab, organization?.id]);

  if (!organization || !settings || !userProfile) {
    return null;
  }

  const saveBusinessProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    if (!navigator.onLine) {
      notify('Connect to the internet to update business profile settings.', 'error');
      return;
    }
    setSaving(true);
    try {
      await updateDoc(doc(db, 'organizations', organization.id), {
        name: orgName.trim(),
        legalName: legalName.trim(),
        taxId: taxId.trim(),
        email: orgEmail.trim(),
        phone: orgPhone.trim(),
        address: orgAddress.trim(),
        city: orgCity.trim(),
        country: orgCountry.trim(),
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        organizationId: organization.id,
        action: 'BUSINESS_PROFILE_UPDATED',
        entityType: 'organization',
        entityId: organization.id,
        summary: `Updated business profile for "${orgName.trim()}".`,
        actorUid: userProfile.uid,
        actorName: userProfile.displayName,
      });
      notify('Business profile saved.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save business profile', 'error');
    } finally {
      setSaving(false);
    }
  };

  const saveMyProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!myDisplayName.trim()) {
      notify('Display name is required.', 'error');
      return;
    }
    if (!navigator.onLine) {
      notify('Connect to the internet to update your account profile.', 'error');
      return;
    }
    setSaving(true);
    try {
      await updateDoc(doc(db, 'users', userProfile.uid), {
        displayName: myDisplayName.trim(),
        phone: myPhone.trim(),
        updatedAt: serverTimestamp(),
      });
      notify('Your profile details were updated.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update profile', 'error');
    } finally {
      setSaving(false);
    }
  };

  const saveSettingsSection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    if (!navigator.onLine) {
      notify('Connect to the internet to update organization configuration.', 'error');
      return;
    }
    const rate = Number(defaultTaxRate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      notify('Tax rate must be between 0 and 100.', 'error');
      return;
    }
    const paddingNum = Math.min(10, Math.max(3, Number(skuPadding) || 6));
    const paymentMethods = paymentMethodsText
      .split(',')
      .map((m) => m.trim())
      .filter(Boolean)
      .slice(0, 20);

    setSaving(true);
    try {
      await updateDoc(doc(db, 'organizationSettings', organization.id), {
        currency: currency.trim().toUpperCase(),
        timezone: timezone.trim(),
        dateFormat,
        taxEnabled,
        taxLabel: taxLabel.trim() || 'VAT',
        defaultTaxRate: rate,
        skuPrefix: skuPrefix.trim().toUpperCase() || 'PRT',
        skuSeparator,
        skuPadding: paddingNum,
        barcodeFormat,
        allowNegativeStock,
        documentPrefixes: docPrefixes,
        paymentMethods: paymentMethods.length ? paymentMethods : ['Cash'],
        notifyLowStock,
        notifyPurchaseReceipts,
        notifyUnpaidInvoices,
        updatedBy: userProfile.uid,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        organizationId: organization.id,
        action: 'SETTINGS_UPDATED',
        entityType: 'organizationSettings',
        entityId: organization.id,
        summary: `Updated organization settings (currency ${currency}, tax ${taxEnabled ? `${rate}%` : 'off'}, SKU prefix ${skuPrefix}).`,
        actorUid: userProfile.uid,
        actorName: userProfile.displayName,
      });
      notify('Configuration saved.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save settings', 'error');
    } finally {
      setSaving(false);
    }
  };

  const openWarehouseModal = (wh?: Warehouse) => {
    if (wh) {
      setEditingWh(wh);
      setWhName(wh.name);
      setWhCode(wh.code);
      setWhDesc(wh.description || '');
      setWhAddr(wh.address || '');
      setWhActive(wh.isActive);
    } else {
      setEditingWh(null);
      setWhName('');
      setWhCode('');
      setWhDesc('');
      setWhAddr('');
      setWhActive(true);
    }
    setWhModalOpen(true);
  };

  const saveWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!whName.trim() || !whCode.trim()) return;
    if (!navigator.onLine) {
      notify('Connect to the internet to create or edit warehouses.', 'error');
      return;
    }
    setSaving(true);
    try {
      if (editingWh) {
        await updateDoc(doc(db, 'warehouses', editingWh.id), {
          name: whName.trim(),
          code: whCode.trim().toUpperCase().slice(0, 20),
          description: whDesc.trim(),
          address: whAddr.trim(),
          isActive: whActive,
          updatedAt: serverTimestamp(),
        });
        notify('Warehouse updated.', 'success');
      } else {
        const whId = makeEntityId('wh');
        await setDoc(doc(db, 'warehouses', whId), {
          id: whId,
          organizationId: organization.id,
          name: whName.trim(),
          code: whCode.trim().toUpperCase().slice(0, 20),
          description: whDesc.trim(),
          address: whAddr.trim(),
          isDefault: warehouses.length === 0,
          isActive: whActive,
          createdBy: userProfile.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        notify('Warehouse created.', 'success');
      }
      setWhModalOpen(false);
      await refreshWorkspaceData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save warehouse', 'error');
    } finally {
      setSaving(false);
    }
  };

  const setDefaultWarehouse = async (whId: string) => {
    if (!isOwner) return;
    if (!navigator.onLine) {
      notify('Connect to the internet to change the default warehouse.', 'error');
      return;
    }
    try {
      await Promise.all([
        ...warehouses.map((w) =>
          updateDoc(doc(db, 'warehouses', w.id), {
            isDefault: w.id === whId,
            updatedAt: serverTimestamp(),
          }),
        ),
        updateDoc(doc(db, 'organizationSettings', organization.id), {
          defaultWarehouseId: whId,
          updatedBy: userProfile.uid,
          updatedAt: serverTimestamp(),
        }),
      ]);
      await refreshWorkspaceData();
      notify('Default warehouse updated.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to set default warehouse', 'error');
    }
  };

  const sendInvitation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    if (!navigator.onLine) {
      notify('Connect to the internet to send team invitations.', 'error');
      return;
    }
    const cleanEmail = inviteEmail.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      notify('Enter a valid email address.', 'error');
      return;
    }
    setSaving(true);
    try {
      const invId = makeEntityId('inv');
      await setDoc(doc(db, 'invitations', invId), {
        id: invId,
        organizationId: organization.id,
        email: cleanEmail,
        displayName: inviteName.trim() || cleanEmail.split('@')[0],
        role: inviteRole,
        status: 'pending',
        invitedBy: userProfile.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        organizationId: organization.id,
        action: 'USER_INVITED',
        entityType: 'invitation',
        entityId: invId,
        summary: `Invited ${cleanEmail} as ${ROLE_LABELS[inviteRole]}.`,
        actorUid: userProfile.uid,
        actorName: userProfile.displayName,
      });
      setInviteOpen(false);
      setInviteEmail('');
      setInviteName('');
      await loadTeamData();
      notify(`Invitation recorded for ${cleanEmail}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create invitation', 'error');
    } finally {
      setSaving(false);
    }
  };

  const updateMemberRole = async (member: UserProfile, newRole: Exclude<UserRole, 'owner' | 'user'>) => {
    if (!isOwner || member.role === 'owner' || member.uid === userProfile.uid) return;
    if (!navigator.onLine) {
      notify('Connect to the internet to change team roles.', 'error');
      return;
    }
    try {
      await updateDoc(doc(db, 'users', member.uid), {
        role: newRole,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        organizationId: organization.id,
        action: 'USER_ROLE_CHANGED',
        entityType: 'user',
        entityId: member.uid,
        summary: `Changed ${member.email} role from ${member.role} to ${newRole}.`,
        actorUid: userProfile.uid,
        actorName: userProfile.displayName,
      });
      await loadTeamData();
      notify('Team member role updated.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update role', 'error');
    }
  };

  const toggleMemberStatus = async (member: UserProfile) => {
    if (!isOwner || member.role === 'owner' || member.uid === userProfile.uid) return;
    if (!navigator.onLine) {
      notify('Connect to the internet to change team member status.', 'error');
      return;
    }
    const nextStatus = member.status === 'active' ? 'suspended' : 'active';
    try {
      await updateDoc(doc(db, 'users', member.uid), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        organizationId: organization.id,
        action: 'USER_STATUS_CHANGED',
        entityType: 'user',
        entityId: member.uid,
        summary: `Set ${member.email} status to ${nextStatus}.`,
        actorUid: userProfile.uid,
        actorName: userProfile.displayName,
      });
      await loadTeamData();
      notify(`User ${nextStatus}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update status', 'error');
    }
  };

  const tabs: Array<{ id: SettingsTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'profile', label: 'Business & Profile', icon: Building2 },
    { id: 'regional', label: 'Currency & Tax', icon: Sliders },
    { id: 'sku', label: 'SKU & Barcodes', icon: FileDigit },
    { id: 'documents', label: 'Documents & Alerts', icon: FileDigit },
    { id: 'warehouses', label: 'Warehouses', icon: WarehouseIcon },
    { id: 'team', label: 'Users & Roles', icon: Users },
    { id: 'storage', label: 'Storage & Audit Log', icon: HardDrive },
    ...(isOwner ? [{ id: 'backup' as SettingsTab, label: 'Local Backup & Recovery', icon: Archive }] : []),
  ];

  const codePreview = formatProductCode(
    skuPrefix,
    skuSeparator,
    'ENG',
    1,
    Number(skuPadding) || 6,
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Settings</h1>
          <p className="text-sm text-slate-500">
            Configure your business profile, regional defaults, SKU rules, warehouses, team roles, and Supabase image storage.
          </p>
        </div>
      </div>

      {/* Horizontal Settings Tabs */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-slate-200 pb-px">
        {tabs.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'border-blue-700 text-blue-700'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {tab === 'profile' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Business Profile */}
          <form
            onSubmit={saveBusinessProfile}
            className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-6 space-y-5"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Business Profile</h2>
                <p className="text-xs text-slate-500">
                  Displayed on quotations, invoices, purchase orders, and receipts.
                </p>
              </div>
              {!isOwner && (
                <span className="text-xs text-slate-500">Read-only (Owner only)</span>
              )}
            </div>

            <ImageUploader
              organizationId={organization.id}
              entityType="business"
              entityId={organization.id}
              currentStoragePath={organization.logoStoragePath}
              currentAssetId={organization.logoAssetId}
              label="Business Logo"
              disabled={!isOwner}
              onUploaded={async ({ storagePath, assetId }) => {
                await updateDoc(doc(db, 'organizations', organization.id), {
                  logoStoragePath: storagePath,
                  logoAssetId: assetId,
                  updatedAt: serverTimestamp(),
                });
                notify('Business logo uploaded to Supabase Storage.', 'success');
              }}
              onDeleted={async () => {
                await updateDoc(doc(db, 'organizations', organization.id), {
                  logoStoragePath: '',
                  logoAssetId: '',
                  updatedAt: serverTimestamp(),
                });
                notify('Business logo removed.', 'success');
              }}
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Business Name *
                </label>
                <input
                  type="text"
                  required
                  disabled={!isOwner}
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Registered Legal Name
                </label>
                <input
                  type="text"
                  disabled={!isOwner}
                  value={legalName}
                  onChange={(e) => setLegalName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  TIN / Tax Registration ID
                </label>
                <input
                  type="text"
                  disabled={!isOwner}
                  value={taxId}
                  onChange={(e) => setTaxId(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Business Email
                </label>
                <input
                  type="email"
                  disabled={!isOwner}
                  value={orgEmail}
                  onChange={(e) => setOrgEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Phone Number
                </label>
                <input
                  type="text"
                  disabled={!isOwner}
                  value={orgPhone}
                  onChange={(e) => setOrgPhone(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
                <input
                  type="text"
                  disabled={!isOwner}
                  value={orgCity}
                  onChange={(e) => setOrgCity(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Country</label>
                <input
                  type="text"
                  disabled={!isOwner}
                  value={orgCountry}
                  onChange={(e) => setOrgCountry(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Street Address
                </label>
                <input
                  type="text"
                  disabled={!isOwner}
                  value={orgAddress}
                  onChange={(e) => setOrgAddress(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md disabled:bg-slate-50"
                />
              </div>
            </div>

            {isOwner && (
              <div className="pt-2 flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50"
                >
                  <Check className="w-4 h-4" />
                  Save Business Profile
                </button>
              </div>
            )}
          </form>

          {/* Personal User Profile & Avatar */}
          <form
            onSubmit={saveMyProfile}
            className="bg-white border border-slate-200 rounded-lg p-6 space-y-5 h-fit"
          >
            <div className="border-b border-slate-100 pb-3">
              <h2 className="text-base font-semibold text-slate-900">Your Profile</h2>
              <p className="text-xs text-slate-500">
                {userProfile.email} · {ROLE_LABELS[userProfile.role]}
              </p>
            </div>

            <ImageUploader
              organizationId={organization.id}
              entityType="users"
              entityId={userProfile.uid}
              currentStoragePath={userProfile.avatarStoragePath}
              currentAssetId={userProfile.avatarAssetId}
              label="Profile Picture"
              onUploaded={async ({ storagePath, assetId }) => {
                await updateDoc(doc(db, 'users', userProfile.uid), {
                  avatarStoragePath: storagePath,
                  avatarAssetId: assetId,
                  updatedAt: serverTimestamp(),
                });
                notify('Profile picture updated.', 'success');
              }}
              onDeleted={async () => {
                await updateDoc(doc(db, 'users', userProfile.uid), {
                  avatarStoragePath: '',
                  avatarAssetId: '',
                  updatedAt: serverTimestamp(),
                });
                notify('Profile picture removed.', 'success');
              }}
            />

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Display Name *
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={myDisplayName}
                onChange={(e) => setMyDisplayName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Phone Number
              </label>
              <input
                type="text"
                maxLength={40}
                value={myPhone}
                onChange={(e) => setMyPhone(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>

            <button
              type="submit"
              disabled={saving}
              className="w-full px-4 py-2 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md disabled:opacity-50"
            >
              Update My Profile
            </button>
          </form>
        </div>
      )}

      {(tab === 'regional' || tab === 'sku' || tab === 'documents') && (
        <form
          onSubmit={saveSettingsSection}
          className="bg-white border border-slate-200 rounded-lg p-6 space-y-6 max-w-3xl"
        >
          {tab === 'regional' && (
            <>
              <div className="border-b border-slate-100 pb-3">
                <h2 className="text-base font-semibold text-slate-900">
                  Currency, Timezone & Tax Configuration
                </h2>
                <p className="text-xs text-slate-500">
                  Defaulted to Tanzanian Shillings (TZS) and Africa/Dar_es_Salaam. Tax rate is fully configurable.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Currency</label>
                  <select
                    disabled={!isOwner}
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white disabled:bg-slate-50"
                  >
                    <option value="TZS">TZS — Tanzanian Shilling</option>
                    <option value="KES">KES — Kenyan Shilling</option>
                    <option value="UGX">UGX — Ugandan Shilling</option>
                    <option value="USD">USD — US Dollar</option>
                    <option value="EUR">EUR — Euro</option>
                    <option value="GBP">GBP — British Pound</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Timezone</label>
                  <input
                    type="text"
                    disabled={!isOwner}
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md disabled:bg-slate-50"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Date Format
                  </label>
                  <select
                    disabled={!isOwner}
                    value={dateFormat}
                    onChange={(e) =>
                      setDateFormat(e.target.value as OrganizationSettings['dateFormat'])
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white disabled:bg-slate-50"
                  >
                    <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                    <option value="MM/DD/YYYY">MM/DD/YYYY</option>
                    <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                  </select>
                </div>
              </div>

              <div className="border-t border-slate-100 pt-4 space-y-4">
                <label className="flex items-center gap-2.5 text-sm font-medium text-slate-800">
                  <input
                    type="checkbox"
                    disabled={!isOwner}
                    checked={taxEnabled}
                    onChange={(e) => setTaxEnabled(e.target.checked)}
                    className="rounded border-slate-300 text-blue-700"
                  />
                  Enable Tax Calculation on Purchases & Sales
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Tax Label (e.g. VAT, GST)
                    </label>
                    <input
                      type="text"
                      disabled={!isOwner || !taxEnabled}
                      value={taxLabel}
                      onChange={(e) => setTaxLabel(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md disabled:bg-slate-50"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Default Tax Rate (%)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="100"
                      disabled={!isOwner || !taxEnabled}
                      value={defaultTaxRate}
                      onChange={(e) => setDefaultTaxRate(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md disabled:bg-slate-50"
                    />
                  </div>
                </div>
              </div>
            </>
          )}

          {tab === 'sku' && (
            <>
              <div className="border-b border-slate-100 pb-3">
                <h2 className="text-base font-semibold text-slate-900">
                  Product Code, Barcode & Stock Policy
                </h2>
                <p className="text-xs text-slate-500">
                  Configure how MENTORY automatically generates unique spare-part codes and handles stock controls.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Global Code Prefix
                  </label>
                  <input
                    type="text"
                    maxLength={16}
                    disabled={!isOwner}
                    value={skuPrefix}
                    onChange={(e) => setSkuPrefix(e.target.value.toUpperCase())}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md disabled:bg-slate-50"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Separator</label>
                  <select
                    disabled={!isOwner}
                    value={skuSeparator}
                    onChange={(e) => setSkuSeparator(e.target.value as '-' | '/' | '')}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md bg-white disabled:bg-slate-50"
                  >
                    <option value="-">Hyphen (-)</option>
                    <option value="/">Slash (/)</option>
                    <option value="">None</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Sequence Digits
                  </label>
                  <input
                    type="number"
                    min="3"
                    max="10"
                    disabled={!isOwner}
                    value={skuPadding}
                    onChange={(e) => setSkuPadding(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md disabled:bg-slate-50"
                  />
                </div>
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-md flex items-center justify-between text-xs">
                <span className="text-slate-600">Preview for Engine Parts (ENG):</span>
                <span className="font-mono font-semibold text-slate-900">{codePreview}</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Internal Barcode Symbology
                  </label>
                  <select
                    disabled={!isOwner}
                    value={barcodeFormat}
                    onChange={(e) =>
                      setBarcodeFormat(
                        e.target.value as NonNullable<OrganizationSettings['barcodeFormat']>,
                      )
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white disabled:bg-slate-50"
                  >
                    <option value="CODE128">Code 128 (Recommended alphanumeric)</option>
                    <option value="CODE39">Code 39</option>
                    <option value="EAN13_INTERNAL">Internal Numeric</option>
                  </select>
                </div>

                <div className="flex items-end pb-2">
                  <label className="flex items-center gap-2.5 text-sm text-slate-800">
                    <input
                      type="checkbox"
                      disabled={!isOwner}
                      checked={allowNegativeStock}
                      onChange={(e) => setAllowNegativeStock(e.target.checked)}
                      className="rounded border-slate-300 text-blue-700"
                    />
                    Allow negative stock quantities (Admin override)
                  </label>
                </div>
              </div>
            </>
          )}

          {tab === 'documents' && (
            <>
              <div className="border-b border-slate-100 pb-3">
                <h2 className="text-base font-semibold text-slate-900">
                  Document Numbering, Payment Methods & Notifications
                </h2>
                <p className="text-xs text-slate-500">
                  Sequential document prefixes, accepted payment recording options, and alert triggers.
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {(
                  [
                    ['quotation', 'Quotation Prefix'],
                    ['salesOrder', 'Sales Order Prefix'],
                    ['invoice', 'Invoice Prefix'],
                    ['receipt', 'Receipt Prefix'],
                    ['purchaseOrder', 'Purchase Order Prefix'],
                    ['goodsReceived', 'GRN Prefix'],
                    ['creditNote', 'Credit Note Prefix'],
                  ] as const
                ).map(([key, label]) => (
                  <div key={key}>
                    <label className="block text-xs font-medium text-slate-700 mb-1">{label}</label>
                    <input
                      type="text"
                      maxLength={12}
                      disabled={!isOwner}
                      value={docPrefixes[key]}
                      onChange={(e) =>
                        setDocPrefixes((prev) => ({
                          ...prev,
                          [key]: e.target.value.toUpperCase(),
                        }))
                      }
                      className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-md disabled:bg-slate-50"
                    />
                  </div>
                ))}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Configured Payment Methods (comma-separated)
                </label>
                <input
                  type="text"
                  disabled={!isOwner}
                  value={paymentMethodsText}
                  onChange={(e) => setPaymentMethodsText(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md disabled:bg-slate-50"
                />
              </div>

              <div className="border-t border-slate-100 pt-4 space-y-2.5">
                <p className="text-xs font-semibold text-slate-800">Notification Preferences</p>
                <label className="flex items-center gap-2.5 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    disabled={!isOwner}
                    checked={notifyLowStock}
                    onChange={(e) => setNotifyLowStock(e.target.checked)}
                  />
                  Generate alerts when stock reaches or drops below reorder level
                </label>
                <label className="flex items-center gap-2.5 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    disabled={!isOwner}
                    checked={notifyPurchaseReceipts}
                    onChange={(e) => setNotifyPurchaseReceipts(e.target.checked)}
                  />
                  Notify when goods-received notes are posted
                </label>
                <label className="flex items-center gap-2.5 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    disabled={!isOwner}
                    checked={notifyUnpaidInvoices}
                    onChange={(e) => setNotifyUnpaidInvoices(e.target.checked)}
                  />
                  Flag overdue customer and supplier balances
                </label>
              </div>
            </>
          )}

          {isOwner && (
            <div className="pt-2 flex justify-end border-t border-slate-100">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50"
              >
                <Check className="w-4 h-4" />
                Save Settings
              </button>
            </div>
          )}
        </form>
      )}

      {tab === 'warehouses' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Warehouses & Stock Locations</h2>
              <p className="text-xs text-slate-500">
                Configure primary and branch storage warehouses for multi-location stock tracking.
              </p>
            </div>
            {can('manage_org') && (
              <button
                type="button"
                onClick={() => openWarehouseModal()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Warehouse
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-6 py-3">Code</th>
                  <th className="px-6 py-3">Warehouse Name</th>
                  <th className="px-6 py-3">Address</th>
                  <th className="px-6 py-3">Status</th>
                  <th className="px-6 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {warehouses.map((wh) => (
                  <tr key={wh.id} className="hover:bg-slate-50/70">
                    <td className="px-6 py-3 font-mono text-xs font-semibold text-slate-900">
                      {wh.code}
                    </td>
                    <td className="px-6 py-3">
                      <div className="font-medium text-slate-900">
                        {wh.name}
                        {wh.isDefault && (
                          <span className="ml-2 text-xs font-normal text-blue-700">· Default</span>
                        )}
                      </div>
                      {wh.description && (
                        <div className="text-xs text-slate-500">{wh.description}</div>
                      )}
                    </td>
                    <td className="px-6 py-3 text-xs text-slate-600">{wh.address || '—'}</td>
                    <td className="px-6 py-3 text-xs">
                      <span className={wh.isActive ? 'text-emerald-700 font-medium' : 'text-slate-400'}>
                        {wh.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="px-6 py-3 text-right space-x-3">
                      {isOwner && !wh.isDefault && (
                        <button
                          type="button"
                          onClick={() => void setDefaultWarehouse(wh.id)}
                          className="text-xs font-medium text-blue-700 hover:text-blue-900"
                        >
                          Set Default
                        </button>
                      )}
                      {can('manage_org') && (
                        <button
                          type="button"
                          onClick={() => openWarehouseModal(wh)}
                          className="text-xs font-medium text-slate-600 hover:text-slate-900"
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
        </div>
      )}

      {tab === 'team' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Team Members & RBAC Roles</h2>
                <p className="text-xs text-slate-500">
                  Roles enforce server-side and Firestore security boundaries. Users cannot change their own roles.
                </p>
              </div>
              {isOwner && (
                <button
                  type="button"
                  onClick={() => setInviteOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap shrink-0"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Invite Staff Member
                </button>
              )}
            </div>

            {!can('view_audit_logs') ? (
              <div className="p-6 text-sm text-slate-500">
                Team directory and role management are restricted to Owners and Managers.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <tr>
                      <th className="px-6 py-3">User</th>
                      <th className="px-6 py-3">Email</th>
                      <th className="px-6 py-3">Role</th>
                      <th className="px-6 py-3">Status</th>
                      <th className="px-6 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {teamMembers.map((m) => (
                      <tr key={m.uid}>
                        <td className="px-6 py-3">
                          <div className="flex items-center gap-2.5">
                            <SignedImage
                              storagePath={m.avatarStoragePath}
                              alt={m.displayName}
                              entityType="users"
                              className="w-8 h-8 rounded-full object-cover"
                            />
                            <span className="font-medium text-slate-900">{m.displayName}</span>
                          </div>
                        </td>
                        <td className="px-6 py-3 text-xs font-mono text-slate-600">{m.email}</td>
                        <td className="px-6 py-3 text-xs">
                          {isOwner && m.role !== 'owner' && m.uid !== userProfile.uid ? (
                            <select
                              value={m.role}
                              onChange={(e) =>
                                void updateMemberRole(
                                  m,
                                  e.target.value as Exclude<UserRole, 'owner' | 'user'>,
                                )
                              }
                              className="px-2 py-1 border border-slate-300 rounded bg-white text-xs"
                            >
                              <option value="manager">Manager</option>
                              <option value="inventory_staff">Inventory Staff</option>
                              <option value="sales_staff">Sales Staff</option>
                            </select>
                          ) : (
                            <span className="font-medium text-slate-800">
                              {ROLE_LABELS[m.role] || m.role}
                            </span>
                          )}
                        </td>
                        <td className="px-6 py-3 text-xs">
                          <span
                            className={
                              m.status === 'active'
                                ? 'text-emerald-700 font-medium'
                                : 'text-red-700 font-medium'
                            }
                          >
                            {m.status === 'active' ? 'Active' : 'Suspended'}
                          </span>
                        </td>
                        <td className="px-6 py-3 text-right text-xs">
                          {isOwner && m.role !== 'owner' && m.uid !== userProfile.uid ? (
                            <button
                              type="button"
                              onClick={() => void toggleMemberStatus(m)}
                              className="font-medium text-slate-600 hover:text-slate-900"
                            >
                              {m.status === 'active' ? 'Suspend' : 'Reactivate'}
                            </button>
                          ) : (
                            <span className="text-slate-400">Protected</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {can('view_audit_logs') && invitations.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-6 py-3.5 border-b border-slate-200">
                <h3 className="text-sm font-semibold text-slate-900">Invitations</h3>
              </div>
              <div className="divide-y divide-slate-100">
                {invitations.map((inv) => (
                  <div
                    key={inv.id}
                    className="px-6 py-3 flex items-center justify-between gap-4 text-xs"
                  >
                    <div>
                      <span className="font-mono font-medium text-slate-900">{inv.email}</span>
                      <span className="text-slate-400 mx-2">·</span>
                      <span className="text-slate-600">{ROLE_LABELS[inv.role]}</span>
                      <span className="text-slate-400 mx-2">·</span>
                      <span
                        className={
                          inv.status === 'pending'
                            ? 'text-amber-700 font-medium'
                            : inv.status === 'accepted'
                              ? 'text-emerald-700'
                              : 'text-slate-500'
                        }
                      >
                        {inv.status}
                      </span>
                    </div>
                    {isOwner && (
                      <button
                        type="button"
                        onClick={async () => {
                          await deleteDoc(doc(db, 'invitations', inv.id));
                          await loadTeamData();
                          notify('Invitation deleted.', 'info');
                        }}
                        className="text-red-600 hover:text-red-800"
                        aria-label="Delete invitation"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'storage' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Supabase Storage Configuration (`mentory-assets`)
                </h2>
                <p className="text-xs text-slate-500">
                  All product, category, supplier, business logo, and user avatar images are stored privately in Supabase Storage and served via short-lived signed URLs.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadStorageAndAudit()}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Re-check Status
              </button>
            </div>

            {storageLoading ? (
              <div className="text-xs text-slate-500">Checking backend storage status...</div>
            ) : storageStatus ? (
              <div
                className={`p-4 rounded-md border text-xs space-y-1.5 ${
                  storageStatus.configured && storageStatus.bucketReady
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                <div className="font-semibold flex items-center gap-2">
                  <Database className="w-4 h-4" />
                  Bucket: <span className="font-mono">{storageStatus.bucketName}</span> ·{' '}
                  {storageStatus.configured && storageStatus.bucketReady
                    ? 'Connected & Private Bucket Ready'
                    : 'Manual Secret Setup Required'}
                </div>
                <p>{storageStatus.message}</p>
                {!storageStatus.configured && (
                  <p className="pt-1 text-[11px]">
                    Add <span className="font-mono font-semibold">SUPABASE_URL</span> and{' '}
                    <span className="font-mono font-semibold">SUPABASE_SERVICE_ROLE_KEY</span> in your server environment secrets (never expose the service-role key to client code).
                  </p>
                )}
              </div>
            ) : (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded text-xs text-slate-600">
                Could not retrieve storage status.
              </div>
            )}
          </div>

          {can('view_audit_logs') && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Shield className="w-4 h-4 text-slate-500" />
                  <h2 className="text-base font-semibold text-slate-900">Recent Audit Log</h2>
                </div>
                {onOpenAuditLogs && (
                  <button
                    type="button"
                    onClick={onOpenAuditLogs}
                    className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                  >
                    Open Full Audit Log Explorer →
                  </button>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                    <tr>
                      <th className="px-6 py-2.5">Timestamp</th>
                      <th className="px-6 py-2.5">Actor</th>
                      <th className="px-6 py-2.5">Action</th>
                      <th className="px-6 py-2.5">Summary</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {auditLogs.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-6 py-6 text-slate-500 text-center">
                          No audit log entries recorded yet.
                        </td>
                      </tr>
                    ) : (
                      auditLogs.map((log) => (
                        <tr key={log.id} className="hover:bg-slate-50">
                          <td className="px-6 py-2.5 font-mono text-slate-500 whitespace-nowrap tabular-nums">
                            {formatDate(log.createdAt, settings.dateFormat, settings.timezone, true)}
                          </td>
                          <td className="px-6 py-2.5 font-medium text-slate-800 whitespace-nowrap">
                            {log.actorName || log.actorUid}
                          </td>
                          <td className="px-6 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                            {log.action}
                          </td>
                          <td className="px-6 py-2.5 text-slate-600">{log.summary}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'backup' && <LocalBackupRecoveryView compactHeader />}

      {/* Warehouse Modal */}
      <Modal
        open={whModalOpen}
        onClose={() => setWhModalOpen(false)}
        title={editingWh ? 'Edit Warehouse' : 'New Warehouse'}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={saveWarehouse} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Warehouse Name *
            </label>
            <input
              type="text"
              required
              maxLength={120}
              value={whName}
              onChange={(e) => setWhName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Warehouse Code *
            </label>
            <input
              type="text"
              required
              maxLength={20}
              value={whCode}
              onChange={(e) => setWhCode(e.target.value.toUpperCase())}
              placeholder="e.g. BR-02"
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Description</label>
            <input
              type="text"
              maxLength={400}
              value={whDesc}
              onChange={(e) => setWhDesc(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Address</label>
            <input
              type="text"
              maxLength={300}
              value={whAddr}
              onChange={(e) => setWhAddr(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={whActive}
              onChange={(e) => setWhActive(e.target.checked)}
            />
            Warehouse is active
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setWhModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
            >
              {saving ? 'Saving...' : 'Save Warehouse'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Invite Team Member Modal */}
      <Modal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title="Invite Staff Member"
        subtitle="The invited user can sign in with Google using this email to join your workspace with the assigned role."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={sendInvitation} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Google Email *</label>
            <input
              type="email"
              required
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="staff@company.co.tz"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
            <input
              type="text"
              maxLength={120}
              value={inviteName}
              onChange={(e) => setInviteName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Assigned Role *</label>
            <select
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as Exclude<UserRole, 'owner' | 'user'>)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="manager">Manager</option>
              <option value="inventory_staff">Inventory Staff</option>
              <option value="sales_staff">Sales Staff</option>
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setInviteOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
            >
              {saving ? 'Creating...' : 'Create Invitation'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
