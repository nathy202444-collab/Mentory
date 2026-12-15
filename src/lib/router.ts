import { useCallback, useEffect, useState } from 'react';
import type { AdminNavModuleId } from '../types/mentory';

export type AppRoute =
  | { kind: 'workspace' }
  | { kind: 'login' }
  | { kind: 'signup' }
  | { kind: 'forgot_password' }
  | { kind: 'verify_email' }
  | { kind: 'profile' }
  | { kind: 'admin'; section: AdminNavModuleId; userUid?: string };

const ADMIN_SECTION_PATHS: Record<AdminNavModuleId, string> = {
  overview: '/admin',
  users: '/admin/users',
  organizations: '/admin/organizations',
  products: '/admin/products',
  inventory: '/admin/inventory',
  purchases: '/admin/purchases',
  sales: '/admin/sales',
  reports: '/admin/reports',
  'audit-logs': '/admin/audit-logs',
  backup: '/admin/backup',
  settings: '/admin/settings',
};

export function adminSectionToPath(section: AdminNavModuleId, userUid?: string): string {
  if (section === 'users' && userUid) {
    return `/admin/users/${encodeURIComponent(userUid)}`;
  }
  return ADMIN_SECTION_PATHS[section] || '/admin';
}

export function parsePathname(pathname: string): AppRoute {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/login' || clean === '/signin') return { kind: 'login' };
  if (clean === '/signup' || clean === '/register') return { kind: 'signup' };
  if (clean === '/forgot-password') return { kind: 'forgot_password' };
  if (clean === '/verify-email') return { kind: 'verify_email' };
  if (clean === '/profile' || clean === '/account') return { kind: 'profile' };

  if (clean === '/admin') return { kind: 'admin', section: 'overview' };
  if (clean === '/admin/users') return { kind: 'admin', section: 'users' };
  if (clean.startsWith('/admin/users/')) {
    const uid = decodeURIComponent(clean.slice('/admin/users/'.length));
    return { kind: 'admin', section: 'users', userUid: uid || undefined };
  }
  if (clean === '/admin/organizations') return { kind: 'admin', section: 'organizations' };
  if (clean === '/admin/products') return { kind: 'admin', section: 'products' };
  if (clean === '/admin/inventory') return { kind: 'admin', section: 'inventory' };
  if (clean === '/admin/purchases') return { kind: 'admin', section: 'purchases' };
  if (clean === '/admin/sales') return { kind: 'admin', section: 'sales' };
  if (clean === '/admin/reports') return { kind: 'admin', section: 'reports' };
  if (clean === '/admin/audit-logs') return { kind: 'admin', section: 'audit-logs' };
  if (clean === '/admin/backup') return { kind: 'admin', section: 'backup' };
  if (clean === '/admin/settings') return { kind: 'admin', section: 'settings' };
  if (clean.startsWith('/admin/')) return { kind: 'admin', section: 'overview' };

  return { kind: 'workspace' };
}

export function navigateTo(path: string, replace = false): void {
  if (typeof window === 'undefined') return;
  const target = path.startsWith('/') ? path : `/${path}`;
  if (window.location.pathname === target) return;
  if (replace) {
    window.history.replaceState({}, '', target);
  } else {
    window.history.pushState({}, '', target);
  }
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function useAppRoute(): {
  pathname: string;
  route: AppRoute;
  navigate: (path: string, replace?: boolean) => void;
} {
  const [pathname, setPathname] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/',
  );

  useEffect(() => {
    const handlePop = () => {
      setPathname(window.location.pathname);
    };
    window.addEventListener('popstate', handlePop);
    return () => window.removeEventListener('popstate', handlePop);
  }, []);

  const navigate = useCallback((path: string, replace = false) => {
    navigateTo(path, replace);
  }, []);

  return {
    pathname,
    route: parsePathname(pathname),
    navigate,
  };
}
