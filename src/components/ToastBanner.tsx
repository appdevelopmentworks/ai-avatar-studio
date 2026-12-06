'use client';

import { AlertTriangle, CheckCircle2, Info, RefreshCw, X } from 'lucide-react';
import { useUiStore } from '../store/useUiStore';

interface ToastBannerProps {
  onRetry?: () => void;
}

export function ToastBanner({ onRetry }: ToastBannerProps) {
  const toasts = useUiStore((state) => state.toasts);
  const dismissToast = useUiStore((state) => state.dismissToast);

  if (toasts.length === 0) {
    return null;
  }

  return (
    <div className="pointer-events-none fixed top-14 right-4 left-4 z-50 flex flex-col items-center gap-2">
      {toasts.map((toast) => {
        const tone =
          toast.kind === 'error'
            ? 'border-rose-500/60 bg-rose-950/95 text-rose-100'
            : toast.kind === 'success'
              ? 'border-emerald-500/60 bg-emerald-950/95 text-emerald-100'
              : 'border-sky-500/60 bg-slate-900/95 text-slate-100';

        return (
          <div
            key={toast.id}
            className={`pointer-events-auto flex w-full max-w-xl items-start gap-3 rounded-xl border px-4 py-3 shadow-2xl backdrop-blur ${tone}`}
          >
            {toast.kind === 'error' ? (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            ) : toast.kind === 'success' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            ) : (
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
            )}

            <div className="min-w-0 flex-1 text-xs">
              <p className="font-semibold">{toast.title}</p>
              {toast.description && (
                <p className="mt-0.5 break-words opacity-90">{toast.description}</p>
              )}
              {toast.endpointUrl && (
                <p className="mt-1 truncate font-mono text-[11px] opacity-75">
                  URL: {toast.endpointUrl}
                </p>
              )}
            </div>

            {toast.canRetry && onRetry && (
              <button
                type="button"
                onClick={() => {
                  dismissToast(toast.id);
                  onRetry();
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white/15 px-2.5 py-1 text-xs font-medium transition hover:bg-white/25"
              >
                <RefreshCw className="h-3 w-3" />
                再試行
              </button>
            )}

            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              className="rounded p-0.5 opacity-70 transition hover:opacity-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
