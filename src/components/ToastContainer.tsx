import React from 'react';
import {AlertTriangle, CheckCircle2, Info, X, XCircle} from 'lucide-react';
import type {ToastMessage} from '../../shared/types';

interface ToastContainerProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export const ToastContainer: React.FC<ToastContainerProps> = ({toasts, onDismiss}) => {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-label="Notifications"
      className="fixed z-50 bottom-[68px] left-3 right-3 sm:left-auto sm:bottom-5 sm:right-5 flex flex-col gap-2 sm:w-[340px] pointer-events-none"
    >
      {toasts.map((t, idx) => {
        const isLatest = idx === toasts.length - 1;
        const style =
          t.variant === 'success'
            ? 'border-emerald-500/45 bg-[#081C15]/95 text-emerald-100'
            : t.variant === 'warning'
              ? 'border-amber-500/45 bg-[#1F1507]/95 text-amber-100'
              : t.variant === 'error'
                ? 'border-red-500/45 bg-[#230B10]/95 text-red-100'
                : 'border-blue-500/45 bg-[#0B172A]/95 text-slate-100';

        const Icon =
          t.variant === 'success'
            ? CheckCircle2
            : t.variant === 'warning'
              ? AlertTriangle
              : t.variant === 'error'
                ? XCircle
                : Info;

        const iconColor =
          t.variant === 'success'
            ? 'text-emerald-400'
            : t.variant === 'warning'
              ? 'text-amber-400'
              : t.variant === 'error'
                ? 'text-red-400'
                : 'text-blue-400';

        return (
          <div
            key={t.id}
            role="status"
            data-testid="app-toast"
            className={`pointer-events-auto rounded-xl border backdrop-blur-md shadow-2xl px-3.5 py-2.5 items-start gap-2.5 ${
              isLatest ? 'flex' : 'hidden sm:flex'
            } ${style}`}
          >
            <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${iconColor}`} />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold leading-snug">{t.title}</div>
              {t.description && (
                <div className="text-[11px] opacity-85 mt-0.5 leading-snug">{t.description}</div>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              aria-label={`Dismiss notification: ${t.title}`}
              className="shrink-0 w-7 h-7 rounded-md flex items-center justify-center opacity-70 hover:opacity-100 hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
