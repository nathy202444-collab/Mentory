import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Info, RefreshCw, Save, ShieldCheck, Wrench } from 'lucide-react';
import { DEFAULT_PLATFORM_SETTINGS } from '../../context/AuthContext';
import {
  fetchAdminSettings,
  saveAdminSettings,
  type AdminSettingsResponse,
} from '../../lib/adminClient';
import { useToast } from '../../components/ui/Toast';
import type { PlatformSettings } from '../../types/mentory';

export function AdminSettingsPage() {
  const { notify } = useToast();

  const [form, setForm] = useState<PlatformSettings>(DEFAULT_PLATFORM_SETTINGS);
  const [integrations, setIntegrations] = useState<AdminSettingsResponse['integrations'] | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchAdminSettings();
      setForm({ ...DEFAULT_PLATFORM_SETTINGS, ...res.settings });
      setIntegrations(res.integrations);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load platform settings.', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await saveAdminSettings(form);
      notify('Platform settings saved and logged.', 'success');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            Platform Settings
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Configure registration policies, authentication methods, maintenance mode, and inspect
            service health.
          </p>
        </div>
        <button type="button" onClick={() => void load()} className="ui-btn-secondary h-8">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Integration Health Summary (Non-Secret) */}
      {integrations && (
        <div className="ui-card p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            Platform Infrastructure &amp; Storage Status
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 rounded-md">
              <div className="text-slate-500 dark:text-slate-400">Firebase Project</div>
              <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-1">
                {integrations.firebaseProjectId}
              </div>
            </div>
            <div className="p-3 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 rounded-md">
              <div className="text-slate-500 dark:text-slate-400">Firestore Database</div>
              <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-1">
                {integrations.firestoreDatabaseId}
              </div>
            </div>
            <div className="p-3 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 rounded-md">
              <div className="text-slate-500 dark:text-slate-400">
                Supabase Storage ({integrations.supabase.bucketName})
              </div>
              <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100 mt-1">
                <CheckCircle2
                  className={`w-3.5 h-3.5 ${
                    integrations.supabase.bucketReady
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                />
                <span>
                  {integrations.supabase.bucketReady
                    ? 'Private Bucket Ready'
                    : integrations.supabase.configured
                      ? 'Configured (Check Bucket)'
                      : 'Env Vars Pending'}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Editable Global Platform Settings */}
      <form onSubmit={handleSave} className="ui-card p-6 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Platform Display Name
            </label>
            <input
              type="text"
              required
              maxLength={80}
              value={form.platformName}
              onChange={(e) => setForm((f) => ({ ...f, platformName: e.target.value }))}
              className="ui-input text-xs"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Default Currency
              </label>
              <input
                type="text"
                maxLength={12}
                value={form.defaultCurrency || 'TZS'}
                onChange={(e) => setForm((f) => ({ ...f, defaultCurrency: e.target.value }))}
                className="ui-input text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Session Timeout (min)
              </label>
              <input
                type="number"
                min={15}
                max={10080}
                value={form.sessionTimeoutMinutes || 1440}
                onChange={(e) =>
                  setForm((f) => ({ ...f, sessionTimeoutMinutes: Number(e.target.value) || 1440 }))
                }
                className="ui-input text-xs font-mono tabular-nums"
              />
            </div>
          </div>
        </div>

        <div className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-4 text-xs text-slate-700 dark:text-slate-300">
          <div className="font-semibold text-slate-900 dark:text-slate-100">
            Authentication &amp; Onboarding Policies
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex items-center gap-2 p-3 border border-slate-200 dark:border-slate-800 rounded-md cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40">
              <input
                type="checkbox"
                checked={form.allowRegistration}
                onChange={(e) => setForm((f) => ({ ...f, allowRegistration: e.target.checked }))}
                className="rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-600"
              />
              <span>Allow Public Email Registration</span>
            </label>

            <label className="flex items-center gap-2 p-3 border border-slate-200 dark:border-slate-800 rounded-md cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40">
              <input
                type="checkbox"
                checked={form.requireEmailVerification}
                onChange={(e) =>
                  setForm((f) => ({ ...f, requireEmailVerification: e.target.checked }))
                }
                className="rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-600"
              />
              <span>Require Email Verification Before Access</span>
            </label>

            <label className="flex items-center gap-2 p-3 border border-slate-200 dark:border-slate-800 rounded-md cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40">
              <input
                type="checkbox"
                checked={form.allowGoogleAuth}
                onChange={(e) => setForm((f) => ({ ...f, allowGoogleAuth: e.target.checked }))}
                className="rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-600"
              />
              <span>Allow Continue with Google</span>
            </label>

            <label className="flex items-center gap-2 p-3 border border-slate-200 dark:border-slate-800 rounded-md cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40">
              <input
                type="checkbox"
                checked={form.allowAppleAuth}
                onChange={(e) => setForm((f) => ({ ...f, allowAppleAuth: e.target.checked }))}
                className="rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-600"
              />
              <span>Allow Continue with Apple</span>
            </label>

            <label className="flex items-center gap-2 p-3 border border-slate-200 dark:border-slate-800 rounded-md cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40">
              <input
                type="checkbox"
                checked={form.allowSelfServeOrgCreation}
                onChange={(e) =>
                  setForm((f) => ({ ...f, allowSelfServeOrgCreation: e.target.checked }))
                }
                className="rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-600"
              />
              <span>Allow Self-Service Organization Creation</span>
            </label>

            <label className="flex items-center gap-2 p-3 border border-slate-200 dark:border-slate-800 rounded-md cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40">
              <input
                type="checkbox"
                checked={form.requireStrongPasswords !== false}
                onChange={(e) =>
                  setForm((f) => ({ ...f, requireStrongPasswords: e.target.checked }))
                }
                className="rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-600"
              />
              <span>Enforce Strong Password Rules</span>
            </label>
          </div>
        </div>

        {/* Maintenance Mode */}
        <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-3 text-xs">
          <label className="flex items-center gap-2 font-semibold text-amber-800 dark:text-amber-300 cursor-pointer">
            <input
              type="checkbox"
              checked={form.maintenanceMode}
              onChange={(e) => setForm((f) => ({ ...f, maintenanceMode: e.target.checked }))}
              className="rounded border-slate-300 dark:border-slate-700 text-amber-600 focus:ring-amber-600"
            />
            <Wrench className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            Enable Platform Maintenance Mode (Admins remain able to sign in)
          </label>
          <input
            type="text"
            maxLength={300}
            value={form.maintenanceMessage || ''}
            onChange={(e) => setForm((f) => ({ ...f, maintenanceMessage: e.target.value }))}
            placeholder="Message shown to users during maintenance"
            className="ui-input text-xs"
          />
        </div>

        <div className="flex justify-end pt-2 border-t border-slate-200 dark:border-slate-800">
          <button type="submit" disabled={saving} className="ui-btn-primary">
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving Settings...' : 'Save Platform Settings'}
          </button>
        </div>
      </form>

      {/* Firebase Authentication Provider Checklist */}
      <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-2.5 text-xs text-slate-700 dark:text-slate-300">
        <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
          <Info className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          Firebase Console Sign-In Provider Checklist
        </div>
        <ul className="list-disc pl-5 space-y-1 leading-relaxed">
          <li>
            <strong className="text-slate-900 dark:text-slate-100">Email/Password:</strong> Enable in
            Firebase Console → Authentication → Sign-in method → Email/Password.
          </li>
          <li>
            <strong className="text-slate-900 dark:text-slate-100">Google Sign-In:</strong> Verify
            Authorized Domains includes this app&apos;s domain in Firebase Console.
          </li>
          <li>
            <strong className="text-slate-900 dark:text-slate-100">Apple Sign-In:</strong> Enable
            Apple provider in Firebase Console, register your Apple Services ID, Team ID, Key ID,
            and Private Key, and add the Firebase OAuth handler URL as the Return URL.
          </li>
        </ul>
      </div>
    </div>
  );
}
