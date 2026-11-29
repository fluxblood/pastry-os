import { CheckCircle2, Info, TriangleAlert } from 'lucide-react';
import { useUiStore } from '@/store/ui.store';
import { cn } from './primitives';

export function ToastHost() {
  const toasts = useUiStore((state) => state.toasts);
  const dismiss = useUiStore((state) => state.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--nav-h)+var(--safe-bottom)+10px)] z-[80] flex flex-col-reverse items-center gap-2 px-4">
      {toasts.map((toast) => (
        <button
          key={toast.id}
          type="button"
          onClick={() => dismiss(toast.id)}
          className={cn(
            'glass-strong pointer-events-auto flex w-full max-w-[420px] animate-fade-in items-center gap-2.5 rounded-lg px-3.5 py-3 text-left',
            'text-[14px] font-medium text-ink',
          )}
        >
          {toast.tone === 'success' ? (
            <CheckCircle2 size={18} className="shrink-0 text-[color:var(--ok)]" />
          ) : toast.tone === 'error' ? (
            <TriangleAlert size={18} className="shrink-0 text-[color:var(--danger)]" />
          ) : (
            <Info size={18} className="shrink-0 text-ink-soft" />
          )}
          <span className="leading-snug">{toast.message}</span>
        </button>
      ))}
    </div>
  );
}
