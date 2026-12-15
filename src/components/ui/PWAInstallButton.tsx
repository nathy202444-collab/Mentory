import React, { useState } from 'react';
import { Download, Monitor } from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';
import { Modal } from './Modal';
import { useToast } from './Toast';

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstalled, isEmbeddedFrame, canPromptInstall, promptInstall } = usePWAInstall();
  const { notify } = useToast();
  const [helpModalOpen, setHelpModalOpen] = useState(false);
  const [installing, setInstalling] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (installing) return;
    if (canPromptInstall) {
      setInstalling(true);
      try {
        const outcome = await promptInstall();
        if (outcome === 'accepted') {
          notify('MENTORY is being installed as a desktop app.', 'success');
          return;
        }
        if (outcome === 'dismissed') {
          notify('Installation cancelled. You can install MENTORY anytime from this button.', 'info');
          return;
        }
      } finally {
        setInstalling(false);
      }
    }
    setHelpModalOpen(true);
  };

  return (
    <>
      <button
        type="button"
        disabled={installing}
        onClick={() => void handleClick()}
        title={
          canPromptInstall
            ? 'Install MENTORY directly onto your Desktop or device'
            : 'Install MENTORY as a desktop or mobile app'
        }
        className={`inline-flex items-center justify-center gap-1.5 h-8 px-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap disabled:opacity-60 ${
          canPromptInstall
            ? 'border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950'
            : 'border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
        }`}
      >
        <Download className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
        <span className={compact ? 'hidden md:inline' : 'hidden sm:inline'}>
          {installing ? 'Installing...' : 'Install App'}
        </span>
      </button>

      <Modal
        open={helpModalOpen}
        onClose={() => setHelpModalOpen(false)}
        title="Install MENTORY Desktop App"
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          <div className="flex items-start gap-3 p-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg">
            <Monitor className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                Desktop Installation (Windows Chrome &amp; Edge)
              </div>
              <p className="mt-1">
                Install MENTORY directly from your browser to launch it in its own window from your
                Desktop and Start Menu, even when offline.
              </p>
            </div>
          </div>

          {isEmbeddedFrame && (
            <div className="p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-lg text-amber-900 dark:text-amber-200">
              <div className="font-semibold">Opened Inside Preview Frame</div>
              <p className="mt-1">
                Web browsers do not show native app installation prompts inside embedded frames. Open{' '}
                <span className="font-mono font-medium">https://mentory.mechora.it.com</span> (or
                open this page in its own browser tab) in Chrome or Edge, then click{' '}
                <strong>Install App</strong>.
              </p>
            </div>
          )}

          <div className="space-y-2">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              How to install from your browser:
            </div>
            <ol className="list-decimal pl-4 space-y-1.5">
              <li>
                Look for the <strong>Install</strong> icon on the right side of the browser address
                bar.
              </li>
              <li>
                Or open the browser menu (<strong>⋮</strong> in Chrome or <strong>⋯</strong> in
                Edge) → <strong>Cast, save, and share</strong> / <strong>Apps</strong> →{' '}
                <strong>Install MENTORY</strong>.
              </li>
              <li>
                On Safari (iPhone/iPad), tap <strong>Share</strong> →{' '}
                <strong>Add to Home Screen</strong>.
              </li>
            </ol>
          </div>

          <div className="flex justify-end pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setHelpModalOpen(false)}
              className="ui-btn-primary"
            >
              Got it
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
