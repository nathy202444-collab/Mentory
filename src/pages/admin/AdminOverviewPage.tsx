import React, { useEffect, useState } from 'react';
import {
  Activity,
  Building2,
  CheckCircle2,
  ClipboardList,
  Package,
  Receipt,
  RefreshCw,
  ShieldAlert,
  Truck,
  Users,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useTheme } from '../../context/ThemeContext';
import { fetchAdminOverview, type AdminOverviewResponse } from '../../lib/adminClient';
import { formatDateTime, formatNumber } from '../../lib/formatters';
import { useAppRoute } from '../../lib/router';

export function AdminOverviewPage() {
  const { navigate } = useAppRoute();
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';
  const [data, setData] = useState<AdminOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminOverview();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load platform overview.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (loading && !data) {
    return (
      <div className="ui-card p-8 text-sm text-slate-600 dark:text-slate-400">
        Loading platform overview metrics...
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900/60 rounded-lg p-6 space-y-3">
        <div className="text-sm font-semibold text-red-900 dark:text-red-300">
          Unable to load Admin Overview
        </div>
        <p className="text-xs text-red-700 dark:text-red-400">{error}</p>
        <button type="button" onClick={() => void load()} className="ui-btn-primary h-8">
          <RefreshCw className="w-3.5 h-3.5" />
          Retry
        </button>
      </div>
    );
  }

  if (!data) return null;
  const { kpis } = data;

  const gridStroke = isDark ? '#1E293B' : '#E2E8F0';
  const tickColor = isDark ? '#94A3B8' : '#64748B';
  const categoryTickColor = isDark ? '#CBD5E1' : '#334155';
  const tooltipStyle = {
    backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
    borderColor: isDark ? '#334155' : '#E2E8F0',
    color: isDark ? '#F1F5F9' : '#0F172A',
    borderRadius: '8px',
    fontSize: '12px',
  };

  const userCards = [
    {
      label: 'Total Users',
      value: kpis.totalUsers,
      sub: `${kpis.activeUsers} active`,
      icon: Users,
    },
    {
      label: 'Suspended Users',
      value: kpis.suspendedUsers,
      sub: `${kpis.pendingDeletionUsers} pending deletion`,
      icon: ShieldAlert,
    },
    {
      label: 'Verified Emails',
      value: kpis.verifiedUsers,
      sub: `${kpis.unverifiedUsers} unverified`,
      icon: CheckCircle2,
    },
    {
      label: 'New Users (Today / 7d / 30d)',
      value: `${kpis.newUsersToday} / ${kpis.newUsersWeek} / ${kpis.newUsersMonth}`,
      sub: 'Real registration counts',
      icon: Activity,
    },
  ];

  const businessCards = [
    {
      label: 'Organizations',
      value: kpis.totalOrganizations,
      sub: `${kpis.activeOrganizations} active · ${kpis.suspendedOrganizations} suspended`,
      icon: Building2,
    },
    {
      label: 'Spare Parts Catalog',
      value: kpis.totalProducts,
      sub: `${kpis.totalInventoryMovements} stock movements`,
      icon: Package,
    },
    {
      label: 'Suppliers & Purchases',
      value: `${kpis.totalSuppliers} / ${kpis.totalPurchaseOrders}`,
      sub: 'Suppliers / Purchase Orders',
      icon: Truck,
    },
    {
      label: 'Customers & Invoices',
      value: `${kpis.totalCustomers} / ${kpis.totalInvoices}`,
      sub: 'Customers / Sales Invoices',
      icon: Receipt,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            Platform Overview
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Real-time user identity metrics, authentication distribution, and multi-organization
            operational volume.
          </p>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void load()}
          className="ui-btn-secondary h-8"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Metrics
        </button>
      </div>

      {/* User KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {userCards.map((c) => {
          const Icon = c.icon;
          return (
            <div key={c.label} className="ui-card p-4 space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>{c.label}</span>
                <Icon className="w-4 h-4 text-slate-400 dark:text-slate-500" />
              </div>
              <div className="text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {c.value}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">{c.sub}</div>
            </div>
          );
        })}
      </div>

      {/* Business & Platform KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {businessCards.map((c) => {
          const Icon = c.icon;
          return (
            <div key={c.label} className="ui-card p-4 space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>{c.label}</span>
                <Icon className="w-4 h-4 text-slate-400 dark:text-slate-500" />
              </div>
              <div className="text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {c.value}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">{c.sub}</div>
            </div>
          );
        })}
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 ui-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                14-Day Registrations &amp; Platform Activity
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Daily user signups vs stock &amp; invoice events
              </p>
            </div>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.timeSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: tickColor }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: tickColor }} />
                <Tooltip contentStyle={tooltipStyle} />
                <Area
                  type="monotone"
                  dataKey="registrations"
                  name="Registrations"
                  stroke="#3B82F6"
                  fill={isDark ? '#1E3A8A' : '#DBEAFE'}
                  fillOpacity={isDark ? 0.45 : 0.8}
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="activity"
                  name="Business Activity"
                  stroke="#14B8A6"
                  fill={isDark ? '#134E4A' : '#CCFBF1'}
                  fillOpacity={isDark ? 0.45 : 0.8}
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="ui-card p-5 space-y-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Auth Provider Distribution
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Email/Password, Google, Apple, and Multi-Provider users
            </p>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.providerBreakdown} layout="vertical" margin={{ left: 20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: tickColor }} />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={105}
                  tick={{ fontSize: 11, fill: categoryTickColor }}
                />
                <Tooltip contentStyle={tooltipStyle} />
                <Bar dataKey="count" name="Users" fill="#2563EB" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Recent Users & Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="ui-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Recent User Registrations
            </h2>
            <button
              type="button"
              onClick={() => navigate('/admin/users')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              Manage All Users →
            </button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.recentUsers.length === 0 ? (
              <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
                No user profiles recorded yet.
              </div>
            ) : (
              data.recentUsers.map((u) => (
                <button
                  key={u.uid}
                  type="button"
                  onClick={() => navigate(`/admin/users/${encodeURIComponent(u.uid)}`)}
                  className="w-full text-left px-5 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 flex items-center justify-between gap-3 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {u.displayName}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {u.email}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {u.authProviders.join(', ')}
                    </span>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span
                      className={`text-[11px] font-medium capitalize ${
                        u.status === 'active'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {u.status}
                    </span>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        <div className="ui-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Recent Platform Events
            </h2>
            <button
              type="button"
              onClick={() => navigate('/admin/audit-logs')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              Full Audit Log →
            </button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-96 overflow-y-auto">
            {data.recentAuditLogs.length === 0 ? (
              <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
                No platform audit entries recorded yet.
              </div>
            ) : (
              data.recentAuditLogs.map((log) => (
                <div key={log.id} className="px-5 py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 font-mono">
                      {log.action}
                    </span>
                    <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                      {formatDateTime(log.createdAt)}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{log.summary}</p>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    By {log.actorEmail || log.actorName || log.actorUid}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Aggregate Volume Summary */}
      <div className="ui-card p-5 flex flex-wrap items-center justify-between gap-4 text-xs">
        <div className="flex items-center gap-2 text-slate-600 dark:text-slate-400">
          <ClipboardList className="w-4 h-4 text-slate-400 dark:text-slate-500" />
          <span>Aggregate Sales Volume Across Organizations:</span>
          <strong className="text-slate-900 dark:text-slate-100 font-mono tabular-nums">
            {formatNumber(kpis.salesTotalValue)}
          </strong>
        </div>
        <div className="flex items-center gap-2 text-slate-600 dark:text-slate-400">
          <span>Aggregate Purchase Orders Volume:</span>
          <strong className="text-slate-900 dark:text-slate-100 font-mono tabular-nums">
            {formatNumber(kpis.purchaseTotalValue)}
          </strong>
        </div>
      </div>
    </div>
  );
}
