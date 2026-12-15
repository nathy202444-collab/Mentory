import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Archive,
  ArrowLeft,
  BarChart3,
  Building2,
  ChevronDown,
  ClipboardList,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Receipt,
  Search,
  Settings,
  User as UserIcon,
  Users,
  Warehouse,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { adminSectionToPath, useAppRoute } from '../../lib/router';
import type { AdminNavModuleId } from '../../types/mentory';
import { MentoryLogoMark } from '../layout/AppShell';
import { PWAInstallButton } from '../ui/PWAInstallButton';
import { SignedImage } from '../ui/SignedImage';
import { ThemeToggle } from '../ui/ThemeToggle';

type AdminGroupId = 'platform' | 'directory' | 'monitoring' | 'governance';

const ADMIN_GROUPS: Array<{ id: AdminGroupId; label: string }> = [
  { id: 'platform', label: 'Platform' },
  { id: 'directory', label: 'Directory' },
  { id: 'monitoring', label: 'Cross-Tenant Data' },
  { id: 'governance', label: 'Governance & System' },
];

const ADMIN_NAV_ITEMS: Array<{
  id: AdminNavModuleId;
  group: AdminGroupId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'overview', group: 'platform', label: 'Overview', icon: LayoutDashboard },
  { id: 'users', group: 'directory', label: 'Users', icon: Users },
  { id: 'organizations', group: 'directory', label: 'Organizations', icon: Building2 },
  { id: 'products', group: 'monitoring', label: 'Products', icon: Package },
  { id: 'inventory', group: 'monitoring', label: 'Inventory Overview', icon: Warehouse },
  { id: 'purchases', group: 'monitoring', label: 'Purchases', icon: ClipboardList },
  { id: 'sales', group: 'monitoring', label: 'Sales', icon: Receipt },
  { id: 'reports', group: 'monitoring', label: 'Reports', icon: BarChart3 },
  { id: 'audit-logs', group: 'governance', label: 'Audit Logs', icon: Activity },
  { id: 'backup', group: 'governance', label: 'Local Backup & Recovery', icon: Archive },
  { id: 'settings', group: 'governance', label: 'Platform Settings', icon: Settings },
];

interface AdminLayoutProps {
  activeSection: AdminNavModuleId;
  breadcrumbExtra?: string;
  onQuickSearch?: (query: string) => void;
  children: React.ReactNode;
}

export function AdminLayout({
  activeSection,
  breadcrumbExtra,
  onQuickSearch,
  children,
}: AdminLayoutProps) {
  const { userProfile, firebaseUser, logout } = useAuth();
  const { navigate } = useAppRoute();

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('mentory_admin_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('mentory_admin_sidebar_collapsed', String(collapsed));
    } catch {
      // Ignore storage failures
    }
  }, [collapsed]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const activeNav = ADMIN_NAV_ITEMS.find((i) => i.id === activeSection) || ADMIN_NAV_ITEMS[0];

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchInput.trim();
    if (!q) return;
    if (onQuickSearch) {
      onQuickSearch(q);
    } else {
      navigate('/admin/users');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/50 backdrop-blur-[1px] lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Admin Left Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col transition-all duration-150 shrink-0 ${
          collapsed ? 'w-16' : 'w-64'
        } ${mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
      >
        <div className="h-14 px-3.5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
          <button
            type="button"
            onClick={() => {
              navigate('/admin');
              setMobileOpen(false);
            }}
            className="flex items-center gap-2.5 min-w-0 text-left"
          >
            <MentoryLogoMark className="w-7 h-7 shrink-0" />
            {!collapsed && (
              <div className="min-w-0">
                <div className="font-display font-bold text-sm tracking-tight text-slate-900 dark:text-white leading-none">
                  MENTORY
                </div>
                <div className="text-[10px] font-medium text-blue-600 dark:text-blue-400 mt-0.5 tracking-wide uppercase">
                  Admin Center
                </div>
              </div>
            )}
          </button>

          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="hidden lg:inline-flex p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="lg:hidden p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-white"
            aria-label="Close admin sidebar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto py-3 px-2.5 space-y-4">
          {ADMIN_GROUPS.map((group) => {
            const items = ADMIN_NAV_ITEMS.filter((i) => i.group === group.id);
            return (
              <div key={group.id} className="space-y-0.5">
                {!collapsed && (
                  <div className="px-2.5 pb-1 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                    {group.label}
                  </div>
                )}
                {items.map((item) => {
                  const Icon = item.icon;
                  const active = activeSection === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        navigate(adminSectionToPath(item.id));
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

        <div className="p-2.5 border-t border-slate-200 dark:border-slate-800 space-y-1">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            title="Return to Business Workspace"
          >
            <ArrowLeft className="w-4 h-4 shrink-0 text-slate-400 dark:text-slate-500" />
            {!collapsed && <span>Back to Workspace</span>}
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 h-14 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm border-b border-slate-200 dark:border-slate-800 px-4 lg:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Open admin navigation"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2 text-xs sm:text-sm min-w-0">
              <span className="text-xs font-semibold text-blue-600 dark:text-blue-400 shrink-0">
                Platform Admin
              </span>
              <span className="text-slate-300 dark:text-slate-600">/</span>
              <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                {activeNav.label}
              </span>
              {breadcrumbExtra && (
                <>
                  <span className="text-slate-300 dark:text-slate-600">/</span>
                  <span className="text-slate-500 dark:text-slate-400 truncate">
                    {breadcrumbExtra}
                  </span>
                </>
              )}
            </div>
          </div>

          <form onSubmit={handleSearchSubmit} className="hidden md:block flex-1 max-w-sm">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search users by name, email, or UID..."
                className="w-full h-9 pl-8.5 pr-3 text-xs bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-blue-600 dark:focus:border-blue-500 focus:ring-2 focus:ring-blue-600/15 transition-colors"
              />
            </div>
          </form>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton compact />
            <ThemeToggle />

            <div ref={menuRef} className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                className="flex items-center gap-2 px-2 py-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <SignedImage
                  storagePath={userProfile?.avatarStoragePath || userProfile?.oauthPhotoURL}
                  alt={userProfile?.displayName || firebaseUser?.email || 'Admin'}
                  entityType="users"
                  className="w-7 h-7 rounded-full object-cover"
                />
                <div className="hidden sm:block text-left max-w-[140px]">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {userProfile?.displayName || firebaseUser?.displayName || 'Admin'}
                  </div>
                </div>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
              </button>

              {menuOpen && (
                <div className="absolute right-0 mt-1.5 w-56 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-lg py-1 z-40 animate-ui-fade">
                  <div className="px-3.5 py-2 border-b border-slate-100 dark:border-slate-800">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {userProfile?.displayName || 'Platform Administrator'}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {firebaseUser?.email}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      navigate('/profile');
                    }}
                    className="w-full text-left px-3.5 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                  >
                    <UserIcon className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
                    My Account Profile
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      navigate('/');
                    }}
                    className="w-full text-left px-3.5 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                  >
                    <ArrowLeft className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
                    Business Workspace
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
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

        <main className="flex-1 p-4 lg:p-6 max-w-[1480px] w-full mx-auto space-y-4">
          {!isOnline && (
            <div className="px-4 py-2.5 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-lg text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
              <WifiOff className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
              <span>
                Offline Mode — Admin Control Center queries and administrative changes require an
                active internet connection.
              </span>
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
