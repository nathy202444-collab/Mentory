import React from 'react';
import { AlertTriangle, CheckCircle2, Info, ShieldAlert } from 'lucide-react';
import { Modal } from './Modal';

export type ConfirmDialogVariant = 'danger' | 'warning' | 'primary';

interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: ConfirmDialogVariant;
  loading?: boolean;
  detailNote?: string;
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'danger',
  loading = false,
  detailNote,
}: ConfirmDialogProps) {
  const Icon =
    variant === 'danger'
      ? ShieldAlert
      : variant === 'warning'
        ? AlertTriangle
        : variant === 'primary'
          ? CheckCircle2
          : Info;

  const iconWrapClass =
    variant === 'danger'
      ? 'bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 border-red-200 dark:border-red-900/60'
      : variant === 'warning'
        ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 border-amber-200 dark:border-amber-900/60'
        : 'bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-900/60';

  const confirmBtnClass =
    variant === 'danger'
      ? 'bg-red-600 hover:bg-red-700 text-white focus-visible:ring-red-600/40'
      : variant === 'warning'
        ? 'bg-amber-600 hover:bg-amber-700 text-white focus-visible:ring-amber-600/40'
        : 'bg-blue-600 hover:bg-blue-700 text-white focus-visible:ring-blue-600/40';

  return (
    <Modal open={open} onClose={loading ? () => undefined : onClose} title={title} maxWidthClass="max-w-md">
      <div className="space-y-4">
        <div className="flex items-start gap-3.5">
          <div className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${iconWrapClass}`}>
            <Icon className="w-4 h-4" />
          </div>
          <div className="space-y-1.5 min-w-0">
            <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">{description}</p>
            {detailNote && (
              <p className="text-xs text-slate-500 dark:text-slate-400">{detailNote}</p>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
          <button
            type="button"
            disabled={loading}
            onClick={onClose}
            className="h-9 px-3.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void onConfirm()}
            className={`h-9 px-3.5 text-xs font-medium rounded-md transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 ${confirmBtnClass}`}
          >
            {loading ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}
