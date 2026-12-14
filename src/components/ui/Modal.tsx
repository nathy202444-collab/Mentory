import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  printable?: boolean;
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-2xl',
  children,
  footer,
  printable = false,
}: ModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  if (!open) return null;

  const modalNode = (
    <div
      className={`fixed inset-0 z-50 overflow-y-auto bg-slate-950/55 dark:bg-slate-950/75 backdrop-blur-[2px] animate-ui-fade ${
        printable ? 'print-modal-portal' : ''
      }`}
      role="dialog"
      aria-modal="true"
    >
      <div
        className={`flex min-h-full items-center justify-center p-4 ${
          printable ? 'print-modal-shell' : ''
        }`}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div
          className={`w-full ${maxWidthClass} bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-xl overflow-hidden flex flex-col max-h-[90vh] animate-ui-modal ${
            printable ? 'print-modal-panel' : ''
          }`}
        >
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4 no-print">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h2>
              {subtitle && (
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-200 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
              aria-label="Close modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div
            className={`px-5 py-4 overflow-y-auto flex-1 ${
              printable ? 'bg-white text-slate-900' : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {children}
          </div>

          {footer && (
            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80 flex items-center justify-end gap-2 no-print">
              {footer}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  if (printable && typeof document !== 'undefined') {
    return createPortal(modalNode, document.body);
  }

  return modalNode;
}

export function triggerModalPrint() {
  if (typeof document === 'undefined') return;
  document.body.classList.add('printing-modal');
  const cleanup = () => {
    document.body.classList.remove('printing-modal');
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
  window.setTimeout(cleanup, 1200);
}
