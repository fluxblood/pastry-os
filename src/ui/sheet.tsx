import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { cn } from './primitives';

/** Нижний шит — основной способ ввода на телефоне. */
export function Sheet({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'auto',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'auto' | 'tall';
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end" role="dialog" aria-modal="true" aria-label={title}>
      <button
        type="button"
        aria-label="Закрыть"
        onClick={onClose}
        className="absolute inset-0 animate-fade-in bg-black/25 backdrop-blur-[2px]"
      />
      <div
        className={cn(
          'glass-strong relative animate-sheet-up rounded-t-[26px] px-4 pb-[calc(var(--safe-bottom)+16px)] pt-3',
          size === 'tall' ? 'max-h-[88dvh]' : 'max-h-[80dvh]',
        )}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-pill bg-[color:var(--stroke-strong)]" />
        <header className="mb-3 flex items-start justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <h2 className="text-[17px] font-semibold text-ink">{title}</h2>
            {description ? <p className="text-[13px] text-ink-soft">{description}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="tab-press -mr-1 flex h-9 w-9 items-center justify-center rounded-pill text-ink-soft"
          >
            <X size={18} />
          </button>
        </header>
        <div className="max-h-[calc(88dvh-140px)] overflow-y-auto overscroll-contain">{children}</div>
        {footer ? <div className="mt-4 flex gap-2">{footer}</div> : null}
      </div>
    </div>
  );
}

/** Диалог подтверждения — для необратимых действий. */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Подтвердить',
  cancelLabel = 'Отмена',
  danger,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-6" role="dialog" aria-modal="true">
      <button type="button" aria-label="Закрыть" onClick={onCancel} className="absolute inset-0 bg-black/30 backdrop-blur-[2px]" />
      <div className="glass-strong relative w-full max-w-[360px] animate-sheet-up rounded-xl p-5">
        <h2 className="text-[17px] font-semibold text-ink">{title}</h2>
        <p className="mt-2 text-[14px] leading-relaxed text-ink-soft">{message}</p>
        <div className="mt-5 flex gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="tab-press h-11 flex-1 rounded-md border border-[color:var(--stroke-strong)] text-[15px] font-medium text-ink"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={cn(
              'tab-press h-11 flex-1 rounded-md text-[15px] font-semibold text-white',
              danger ? 'bg-[color:var(--danger)]' : 'bg-[color:var(--accent-strong)] text-[color:var(--accent-ink)]',
            )}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
