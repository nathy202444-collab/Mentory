import React, { useCallback, useEffect, useState } from 'react';
import { Download, RefreshCw, Search } from 'lucide-react';
import { fetchAdminAuditLogs, type AdminAuditLogsResponse } from '../../lib/adminClient';
import { formatDateTime } from '../../lib/formatters';

export function AdminAuditLogsPage() {
  const [data, setData] = useState<AdminAuditLogsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [scope, setScope] = useState('all');
  const [orgFilter, setOrgFilter] = useState('all');
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminAuditLogs({
        scope,
        organizationId: orgFilter,
        search,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load audit logs.');
    } finally {
      setLoading(false);
    }
  }, [scope, orgFilter, search]);

  useEffect(() => {
    void load();
  }, [load]);

  const exportCsv = () => {
    if (!data) return;
    const headers = [
      'Timestamp',
      'Scope',
      'Action',
      'Organization',
      'Target',
      'Actor',
      'Summary',
      'Previous State',
      'New State',
      'Reason',
    ];
    const rows = data.items.map((l) => [
      formatDateTime(l.createdAt),
      l.logScope,
      l.action,
      l.organizationName || 'Platform',
      `${l.targetType}:${l.targetId}`,
      l.actorEmail || l.actorName || l.actorUid,
      l.summary,
      l.previousState || '',
      l.newState || '',
      l.reason || '',
    ]);
    const csv = [headers, ...rows]
      .map((line) => line.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mentory-platform-audit-logs.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            Immutable Audit Logs
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Append-only authentication, administrative, and workspace operational audit trail.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button type="button" onClick={exportCsv} className="ui-btn-secondary h-8">
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button type="button" onClick={() => void load()} className="ui-btn-secondary h-8">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      <div className="ui-card p-3.5 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search action, summary, actor email, target ID..."
            className="ui-input-sm pl-9"
          />
        </div>

        <select
          value={scope}
          onChange={(e) => setScope(e.target.value)}
          className="ui-select-sm"
        >
          <option value="all">All Log Scopes</option>
          <option value="platform">Platform &amp; Auth Events</option>
          <option value="organization">Workspace Inventory/Sales Events</option>
        </select>

        <select
          value={orgFilter}
          onChange={(e) => setOrgFilter(e.target.value)}
          className="ui-select-sm"
        >
          <option value="all">All Organizations</option>
          {(data?.organizations || []).map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-md">
          {error}
        </div>
      )}

      <div className="ui-card overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400 uppercase">
              <th className="py-2.5 px-4">Timestamp</th>
              <th className="py-2.5 px-4">Scope</th>
              <th className="py-2.5 px-4">Action</th>
              <th className="py-2.5 px-4">Organization</th>
              <th className="py-2.5 px-4">Actor</th>
              <th className="py-2.5 px-4">Summary &amp; State Diff</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {(data?.items || []).map((log) => (
              <tr
                key={log.id}
                className="hover:bg-slate-50 dark:hover:bg-slate-800/50 align-top transition-colors"
              >
                <td className="py-2.5 px-4 text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                  {formatDateTime(log.createdAt)}
                </td>
                <td className="py-2.5 px-4">
                  <span
                    className={`text-[11px] font-medium capitalize ${
                      log.logScope === 'platform'
                        ? 'text-slate-900 dark:text-slate-100'
                        : 'text-blue-600 dark:text-blue-400'
                    }`}
                  >
                    {log.logScope}
                  </span>
                </td>
                <td className="py-2.5 px-4 font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                  {log.action}
                </td>
                <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">
                  {log.organizationName || 'Platform'}
                </td>
                <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">
                  {log.actorEmail || log.actorName || log.actorUid}
                </td>
                <td className="py-2.5 px-4 space-y-1">
                  <div className="text-slate-900 dark:text-slate-100">{log.summary}</div>
                  {(log.previousState || log.newState || log.reason) && (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                      {log.previousState ? `prev=[${log.previousState}] ` : ''}
                      {log.newState ? `next=[${log.newState}] ` : ''}
                      {log.reason ? `reason="${log.reason}"` : ''}
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {(data?.items || []).length === 0 && (
              <tr>
                <td colSpan={6} className="py-8 text-center text-slate-500 dark:text-slate-400">
                  No audit log records match the current filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
