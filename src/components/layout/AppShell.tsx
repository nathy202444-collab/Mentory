import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Bell,
  Building2,
  CheckCheck,
  ChevronDown,
  ClipboardList,
  FileText,
  FolderTree,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Receipt,
  ScanBarcode,
  Search,
  Settings,
  ShieldCheck,
  Truck,
  User,
  Users,
  Warehouse,
  X,
} from 'lucide-react';
import { doc, updateDoc } from 'firebase/firestore';
import { useAuth } from '../../context/AuthContext';
import { ROLE_LABELS } from '../../lib/automotiveSeeds';
import { db } from '../../lib/firebase';
import { formatDate } from '../../lib/formatters';
import { loadPreference, savePreference } from '../../lib/offlineDb';
import { useAppRoute } from '../../lib/router';
import type {
  Category,
  Invoice,
  NavModuleId,
  Product,
  Supplier,
  SupplierBill,
} from '../../types/mentory';
import { PWAInstallButton } from '../ui/PWAInstallButton';
import { SignedImage } from '../ui/SignedImage';
import { ThemeToggle } from '../ui/ThemeToggle';
import { NotificationsCenterModal } from './NotificationsCenterModal';
import { SyncStatusIndicator } from './SyncStatusIndicator';

interface AppShellProps {
  activeModule: NavModuleId;
  onNavigate: (module: NavModuleId) => void;
  products: Product[];
  categories: Category[];
  suppliers: Supplier[];
  invoices?: Invoice[];
  supplierBills?: SupplierBill[];
  onSelectProduct: (productId: string) => void;
  onQuickAction: (
    action:
      | 'new_product'
      | 'new_category'
      | 'new_supplier'
      | 'stock_adjustment'
      | 'new_invoice'
      | 'scan_barcode',
  ) => void;
  children: React.ReactNode;
}

type NavGroupId = 'overview' | 'catalog' | 'operations' | 'insights';

const NAV_GROUPS: Array<{ id: NavGroupId; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'catalog', label: 'Catalog & Stock' },
  { id: 'operations', label: 'Trade & Operations' },
  { id: 'insights', label: 'Insights & System' },
];

const NAV_ITEMS: Array<{
  id: NavModuleId;
  group: NavGroupId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dashboard', group: 'overview', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'products', group: 'catalog', label: 'Products', icon: Package },
  { id: 'categories', group: 'catalog', label: 'Categories', icon: FolderTree },
  { id: 'inventory', group: 'catalog', label: 'Inventory', icon: Warehouse },
  { id: 'purchases', group: 'operations', label: 'Purchases', icon: ClipboardList },
  { id: 'suppliers', group: 'operations', label: 'Suppliers', icon: Truck },
  { id: 'sales', group: 'operations', label: 'Sales', icon: Receipt },
  { id: 'customers', group: 'operations', label: 'Customers', icon: Users },
  { id: 'reports', group: 'insights', label: 'Reports', icon: BarChart3 },
  { id: 'documents', group: 'insights', label: 'Documents', icon: FileText },
  { id: 'settings', group: 'insights', label: 'Settings', icon: Settings },
];

export function MentoryLogoMark({ className = 'w-7 h-7' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="32" height="32" rx="7" fill="#2563EB" />
      <path
        d="M8 22V10L16 15.5L24 10V22"
        stroke="#FFFFFF"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M16 15.5V23"
        stroke="#93C5FD"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function AppShell({
  activeModule,
  onNavigate,
  products,
  categories,
  suppliers,
  invoices = [],
  supplierBills = [],
  onSelectProduct,
  onQuickAction,
  children,
}: AppShellProps) {
  const { organization, userProfile, settings, notifications, isPlatformAdmin, logout, can } =
    useAuth();
  const { navigate } = useAppRoute();

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('mentory_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [globalQuery, setGlobalQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [quickMenuOpen, setQuickMenuOpen] = useState(false);
  const [notifMenuOpen, setNotifMenuOpen] = useState(false);
  const [notifCenterOpen, setNotifCenterOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const searchRef = useRef<HTMLDivElement>(null);
  const quickRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    void loadPreference<boolean>('mentory_sidebar_collapsed').then((saved) => {
      if (active && typeof saved === 'boolean') {
        setCollapsed(saved);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('mentory_sidebar_collapsed', String(collapsed));
    } catch {
      // Ignore storage failures
    }
    void savePreference('mentory_sidebar_collapsed', collapsed);
  }, [collapsed]);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (searchRef.current && !searchRef.current.contains(target)) setSearchFocused(false);
      if (quickRef.current && !quickRef.current.contains(target)) setQuickMenuOpen(false);
      if (notifRef.current && !notifRef.current.contains(target)) setNotifMenuOpen(false);
      if (profileRef.current && !profileRef.current.contains(target)) setProfileMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const visibleNavItems = useMemo(() => {
    return NAV_ITEMS.filter((item) => {
      if (item.id === 'purchases' || item.id === 'suppliers') {
        return can('manage_purchases') || can('manage_suppliers') || can('view_financial_reports');
      }
      if (item.id === 'sales' || item.id === 'customers') {
        return can('manage_sales') || can('manage_customers') || can('view_financial_reports');
      }
      if (item.id === 'inventory') {
        return can('adjust_stock') || can('manage_products') || can('manage_purchases');
      }
      return true;
    });
  }, [can]);

  const activeNavMeta = useMemo(
    () => NAV_ITEMS.find((item) => item.id === activeModule) || NAV_ITEMS[0],
    [activeModule],
  );

  const unreadNotifications = useMemo(
    () => notifications.filter((n) => !n.isRead),
    [notifications],
  );

  const canBrowseSuppliers =
    can('manage_suppliers') || can('manage_purchases') || can('view_financial_reports');

  const searchResults = useMemo(() => {
    const q = globalQuery.trim().toLowerCase();
    if (!q) return { products: [], categories: [], suppliers: [] };
    return {
      products: products
        .filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            p.sku.toLowerCase().includes(q) ||
            p.productCode.toLowerCase().includes(q) ||
            (p.mpn && p.mpn.toLowerCase().includes(q)) ||
            (p.barcode && p.barcode.toLowerCase().includes(q)) ||
            (p.brand && p.brand.toLowerCase().includes(q)),
        )
        .slice(0, 5),
      categories: categories
        .filter((c) => c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q))
        .slice(0, 3),
      suppliers: canBrowseSuppliers
        ? suppliers
            .filter(
              (s) =>
                s.name.toLowerCase().includes(q) ||
                (s.contactPerson && s.contactPerson.toLowerCase().includes(q)),
            )
            .slice(0, 3)
        : [],
    };
  }, [globalQuery, products, categories, suppliers, canBrowseSuppliers]);

  const markNotificationRead = async (notifId: string) => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    try {
      await updateDoc(doc(db, 'notifications', notifId), { isRead: true });
    } catch {
      // Ignore transient permission/offline state
    }
  };

  const markAllRead = async () => {
    await Promise.all(unreadNotifications.map((n) => markNotificationRead(n.id)));
  };

  const hasSearchResults =
    searchResults.products.length > 0 ||
    searchResults.categories.length > 0 ||
    searchResults.suppliers.length > 0;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/50 backdrop-blur-[1px] lg:hidden no-print"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Left Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col transition-all duration-150 shrink-0 no-print ${
          collapsed ? 'w-16' : 'w-60'
        } ${mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
      >
        {/* Sidebar Brand Header */}
        <div className="h-14 px-3.5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
          <button
            type="button"
            onClick={() => {
              onNavigate('dashboard');
              setMobileOpen(false);
            }}
            className="flex items-center gap-2.5 min-w-0 text-left"
          >
            <MentoryLogoMark className="w-7 h-7 shrink-0" />
            {!collapsed && (
              <span className="font-display font-bold text-[15px] tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
                MENTORY
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="hidden lg:inline-flex p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="lg:hidden p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-white"
            aria-label="Close navigation"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Grouped Navigation Links */}
        <nav className="flex-1 overflow-y-auto py-3 px-2.5 space-y-4">
          {NAV_GROUPS.map((group) => {
            const items = visibleNavItems.filter((item) => item.group === group.id);
            if (items.length === 0) return null;

            return (
              <div key={group.id} className="space-y-0.5">
                {!collapsed && (
                  <div className="px-2.5 pb-1 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                    {group.label}
                  </div>
                )}
                {items.map((item) => {
                  const Icon = item.icon;
                  const active = activeModule === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onNavigate(item.id);
                        setMobileOpen(false);
                      }}
                      title={collapsed ? item.label : undefined}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100/70 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          active
                            ? 'text-blue-600 dark:text-blue-400'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        {/* Sidebar Footer Summary */}
        {!collapsed && userProfile && (
          <div className="p-3 border-t border-slate-200 dark:border-slate-800 text-xs">
            <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
              {userProfile.displayName}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
              {ROLE_LABELS[userProfile.role] || userProfile.role}
            </div>
          </div>
        )}
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Navigation Bar */}
        <header className="sticky top-0 z-20 h-14 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm border-b border-slate-200 dark:border-slate-800 px-4 lg:px-6 flex items-center justify-between gap-4 no-print">
          {/* Left: Mobile menu + Organization & Active Module Breadcrumb */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2.5 min-w-0">
              {organization?.logoStoragePath ? (
                <SignedImage
                  storagePath={organization.logoStoragePath}
                  alt={organization.name}
                  entityType="business"
                  className="w-7 h-7 rounded object-contain bg-white"
                />
              ) : (
                <div className="w-7 h-7 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0">
                  <Building2 className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                </div>
              )}
              <div className="flex items-center gap-1.5 min-w-0 text-xs sm:text-sm">
                <span className="font-semibold text-slate-900 dark:text-slate-100 truncate max-w-[130px] sm:max-w-[200px]">
                  {organization?.name || 'MENTORY Workspace'}
                </span>
                <span className="text-slate-300 dark:text-slate-600 hidden sm:inline">/</span>
                <span className="text-slate-500 dark:text-slate-400 font-medium hidden sm:inline truncate">
                  {activeNavMeta.label}
                </span>
              </div>
            </div>
          </div>

          {/* Center: Global Search */}
          <div ref={searchRef} className="relative flex-1 max-w-md hidden md:block">
            <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={globalQuery}
              onFocus={() => setSearchFocused(true)}
              onChange={(e) => {
                setGlobalQuery(e.target.value);
                setSearchFocused(true);
              }}
              placeholder="Search spare parts, SKU, MPN, barcode, suppliers..."
              className="w-full h-9 pl-8.5 pr-3 text-xs bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-blue-600 dark:focus:border-blue-500 focus:ring-2 focus:ring-blue-600/15 transition-colors"
            />

            {searchFocused && globalQuery.trim().length > 0 && (
              <div className="absolute left-0 right-0 mt-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-lg overflow-hidden z-40 max-h-96 overflow-y-auto animate-ui-fade">
                {!hasSearchResults ? (
                  <div className="p-4 text-xs text-slate-500 dark:text-slate-400">
                    No matching products, categories, or suppliers for &ldquo;{globalQuery}&rdquo;.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {searchResults.products.length > 0 && (
                      <div className="p-2">
                        <div className="px-2 py-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          Products
                        </div>
                        {searchResults.products.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => {
                              onSelectProduct(p.id);
                              setSearchFocused(false);
                              setGlobalQuery('');
                            }}
                            className="w-full text-left px-2 py-1.5 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                                {p.name}
                              </div>
                              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                                {p.sku} · {p.productCode}
                              </div>
                            </div>
                            <span className="text-xs font-mono text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                              Qty: {p.stockQty}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                    {searchResults.categories.length > 0 && (
                      <div className="p-2">
                        <div className="px-2 py-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          Categories
                        </div>
                        {searchResults.categories.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => {
                              onNavigate('categories');
                              setSearchFocused(false);
                              setGlobalQuery('');
                            }}
                            className="w-full text-left px-2 py-1.5 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between text-xs"
                          >
                            <span className="font-medium text-slate-900 dark:text-slate-100">
                              {c.name}
                            </span>
                            <span className="font-mono text-slate-500 dark:text-slate-400">
                              {c.code}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                    {searchResults.suppliers.length > 0 && (
                      <div className="p-2">
                        <div className="px-2 py-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          Suppliers
                        </div>
                        {searchResults.suppliers.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => {
                              onNavigate('suppliers');
                              setSearchFocused(false);
                              setGlobalQuery('');
                            }}
                            className="w-full text-left px-2 py-1.5 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between text-xs"
                          >
                            <span className="font-medium text-slate-900 dark:text-slate-100">
                              {s.name}
                            </span>
                            <span className="text-slate-500 dark:text-slate-400">
                              {s.city || s.phone || 'Supplier'}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right: Quick Action, Theme, Notifications, User Profile */}
          <div className="flex items-center gap-2 shrink-0">
            {/* Quick Action */}
            <div ref={quickRef} className="relative">
              <button
                type="button"
                onClick={() => setQuickMenuOpen((v) => !v)}
                className="ui-btn-primary h-8 px-2.5 sm:px-3"
              >
                <Plus className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Quick Action</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </button>

              {quickMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-52 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-lg py-1 z-40 animate-ui-fade">
                  {can('manage_products') && (
                    <button
                      type="button"
                      onClick={() => {
                        setQuickMenuOpen(false);
                        onQuickAction('new_product');
                      }}
                      className="w-full text-left px-3 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                    >
                      <Package className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
                      Register Spare Part
                    </button>
                  )}
                  {can('manage_categories') && (
                    <button
                      type="button"
                      onClick={() => {
                        setQuickMenuOpen(false);
                        onQuickAction('new_category');
                      }}
                      className="w-full text-left px-3 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                    >
                      <FolderTree className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
                      New Category
                    </button>
                  )}
                  {can('manage_suppliers') && (
                    <button
                      type="button"
                      onClick={() => {
                        setQuickMenuOpen(false);
                        onQuickAction('new_supplier');
                      }}
                      className="w-full text-left px-3 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                    >
                      <Truck className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
                      New Supplier
                    </button>
                  )}
                  {can('manage_sales') && (
                    <button
                      type="button"
                      onClick={() => {
                        setQuickMenuOpen(false);
                        onQuickAction('new_invoice');
                      }}
                      className="w-full text-left px-3 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                    >
                      <Receipt className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
                      New Invoice / Sale
                    </button>
                  )}
                  {can('adjust_stock') && (
                    <button
                      type="button"
                      onClick={() => {
                        setQuickMenuOpen(false);
                        onQuickAction('stock_adjustment');
                      }}
                      className="w-full text-left px-3 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                    >
                      <Warehouse className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
                      Record Stock Movement
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setQuickMenuOpen(false);
                      onQuickAction('scan_barcode');
                    }}
                    className="w-full text-left px-3 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2 border-t border-slate-100 dark:border-slate-800 mt-1 pt-2"
                  >
                    <ScanBarcode className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
                    Scan / Lookup Barcode
                  </button>
                </div>
              )}
            </div>

            <SyncStatusIndicator />
            <PWAInstallButton compact />
            <ThemeToggle />

            {/* Notifications */}
            <div ref={notifRef} className="relative">
              <button
                type="button"
                onClick={() => setNotifMenuOpen((v) => !v)}
                className="relative inline-flex items-center justify-center w-8 h-8 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md transition-colors"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadNotifications.length > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 bg-red-600 text-white text-[10px] font-semibold rounded-full flex items-center justify-center tabular-nums">
                    {unreadNotifications.length > 9 ? '9+' : unreadNotifications.length}
                  </span>
                )}
              </button>

              {notifMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-80 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-lg z-40 overflow-hidden animate-ui-fade">
                  <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Alerts & Notifications
                    </span>
                    {unreadNotifications.length > 0 && (
                      <button
                        type="button"
                        onClick={markAllRead}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        <CheckCheck className="w-3 h-3" />
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {notifications.length === 0 ? (
                      <div className="p-4 text-xs text-slate-500 dark:text-slate-400">
                        No alerts yet. Low-stock and operational alerts appear here automatically.
                      </div>
                    ) : (
                      notifications.slice(0, 12).map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            void markNotificationRead(n.id);
                            if (
                              (n.type === 'low_stock' || n.type === 'out_of_stock') &&
                              n.entityId &&
                              products.some((p) => p.id === n.entityId)
                            ) {
                              onSelectProduct(n.entityId);
                            } else if (
                              n.type === 'purchase_received' ||
                              n.title.toLowerCase().includes('bill')
                            ) {
                              onNavigate('purchases');
                            } else if (n.title.toLowerCase().includes('invoice')) {
                              onNavigate('sales');
                            } else if (n.entityId && products.some((p) => p.id === n.entityId)) {
                              onSelectProduct(n.entityId);
                            }
                            setNotifMenuOpen(false);
                          }}
                          className={`w-full text-left px-3.5 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/80 transition-colors ${
                            n.isRead
                              ? 'bg-white dark:bg-slate-900'
                              : 'bg-blue-50/40 dark:bg-blue-950/20'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                              {n.title}
                            </span>
                            <span className="text-[10px] text-slate-400 dark:text-slate-500 shrink-0 tabular-nums">
                              {formatDate(n.createdAt, settings?.dateFormat, settings?.timezone)}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 line-clamp-2">
                            {n.message}
                          </p>
                        </button>
                      ))
                    )}
                  </div>
                  <div className="px-3.5 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => {
                        setNotifMenuOpen(false);
                        setNotifCenterOpen(true);
                      }}
                      className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline w-full text-center"
                    >
                      View All & Filter Notifications ({notifications.length})
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* User Account Menu */}
            <div ref={profileRef} className="relative">
              <button
                type="button"
                onClick={() => setProfileMenuOpen((v) => !v)}
                className="flex items-center gap-2 pl-1.5 pr-2 py-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <SignedImage
                  storagePath={userProfile?.avatarStoragePath || userProfile?.oauthPhotoURL}
                  alt={userProfile?.displayName || 'User'}
                  entityType="users"
                  className="w-7 h-7 rounded-full object-cover"
                />
                <div className="hidden sm:block text-left max-w-[130px]">
                  <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                    {userProfile?.displayName || 'User'}
                  </div>
                </div>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
              </button>

              {profileMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-60 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-lg py-1 z-40 animate-ui-fade">
                  <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {userProfile?.displayName}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {userProfile?.email}
                    </div>
                    <div className="text-[11px] text-blue-600 dark:text-blue-400 font-medium mt-1">
                      {userProfile ? ROLE_LABELS[userProfile.role] : ''}
                    </div>
                  </div>
                  {isPlatformAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        navigate('/admin');
                      }}
                      className="w-full text-left px-3.5 py-2 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50/70 dark:bg-blue-950/40 hover:bg-blue-100/70 dark:hover:bg-blue-950/70 flex items-center gap-2 border-b border-slate-100 dark:border-slate-800"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Admin Control Center
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      navigate('/profile');
                    }}
                    className="w-full text-left px-3.5 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                  >
                    <User className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
                    My Account Profile
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      onNavigate('settings');
                    }}
                    className="w-full text-left px-3.5 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                  >
                    <Settings className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
                    Business Settings
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      void logout();
                    }}
                    className="w-full text-left px-3.5 py-2 text-xs text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center gap-2 border-t border-slate-100 dark:border-slate-800 mt-1 pt-2"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Workspace Content */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1480px] w-full mx-auto">{children}</main>
      </div>

      <NotificationsCenterModal
        open={notifCenterOpen}
        onClose={() => setNotifCenterOpen(false)}
        products={products}
        invoices={invoices}
        supplierBills={supplierBills}
        onSelectProduct={onSelectProduct}
        onNavigate={onNavigate}
      />
    </div>
  );
}
