import { forwardRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';

export function cn(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ');
}

/* --------------------------------- карточки -------------------------------- */

export function GlassCard({
  children,
  className,
  soft,
  onClick,
}: {
  children: ReactNode;
  className?: string;
  soft?: boolean;
  onClick?: () => void;
}) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      onClick={onClick}
      className={cn(
        soft ? 'glass' : 'glass-strong',
        'rounded-lg p-4 text-left',
        onClick && 'tab-press w-full',
        className,
      )}
    >
      {children}
    </Tag>
  );
}

export function Section({
  title,
  action,
  children,
  className,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('flex flex-col gap-3', className)}>
      <header className="flex items-baseline justify-between gap-3 px-1">
        <h2 className="text-[13px] font-semibold uppercase tracking-[0.08em] text-ink-soft">{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}

/* ---------------------------------- кнопки --------------------------------- */

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
type ButtonSize = 'md' | 'lg' | 'sm';

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'bg-gradient-to-b from-[color-mix(in_srgb,var(--accent)_92%,white)] to-[var(--accent-strong)] text-[color:var(--accent-ink)] shadow-[0_10px_24px_rgba(207,135,144,0.35)] border border-white/30',
  secondary: 'glass text-ink',
  ghost: 'text-ink-soft hover:text-ink',
  danger: 'bg-[color-mix(in_srgb,var(--danger)_18%,transparent)] text-[color:var(--danger)] border border-[color:var(--danger)]/30',
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: 'h-9 px-3 text-[13px] rounded-md',
  md: 'h-11 px-4 text-[15px] rounded-md',
  lg: 'h-[52px] px-5 text-[16px] rounded-lg',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  loading?: boolean;
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', fullWidth, loading, icon, className, children, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        'tab-press inline-flex items-center justify-center gap-2 font-semibold',
        'transition-[transform,opacity] duration-150',
        'disabled:opacity-50 disabled:pointer-events-none',
        BUTTON_VARIANTS[variant],
        BUTTON_SIZES[size],
        fullWidth && 'w-full',
        className,
      )}
      {...rest}
    >
      {loading ? <Spinner /> : icon}
      {children}
    </button>
  );
});

export function IconButton({
  children,
  label,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      aria-label={label}
      className={cn(
        'tab-press inline-flex h-11 w-11 items-center justify-center rounded-pill glass text-ink',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      className={cn('inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent', className)}
      aria-hidden
    />
  );
}

/* ---------------------------------- поля ----------------------------------- */

export function Field({
  label,
  hint,
  error,
  children,
  className,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn('flex flex-col gap-1.5', className)}>
      <span className="px-1 text-[13px] font-medium text-ink-soft">{label}</span>
      {children}
      {error ? (
        <span className="px-1 text-[12px] text-[color:var(--danger)]">{error}</span>
      ) : hint ? (
        <span className="px-1 text-[12px] text-ink-dim">{hint}</span>
      ) : null}
    </label>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...rest },
  ref,
) {
  return (
    <input
      ref={ref}
      className={cn(
        'h-11 w-full rounded-md border border-[color:var(--stroke-strong)] bg-[color:var(--bg-solid)] px-3',
        'text-[15px] placeholder:text-ink-dim',
        'focus:border-[color:var(--accent-strong)] focus:outline-none',
        className,
      )}
      {...rest}
    />
  );
});

export const TextArea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function TextArea(
  { className, ...rest },
  ref,
) {
  return (
    <textarea
      ref={ref}
      className={cn(
        'min-h-[88px] w-full rounded-md border border-[color:var(--stroke-strong)] bg-[color:var(--bg-solid)] p-3',
        'text-[15px] placeholder:text-ink-dim',
        'focus:border-[color:var(--accent-strong)] focus:outline-none',
        className,
      )}
      {...rest}
    />
  );
});

export function Switch({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  hint?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-1">
      <span className="flex flex-col">
        <span className="text-[15px] text-ink">{label}</span>
        {hint ? <span className="text-[12px] text-ink-dim">{hint}</span> : null}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={cn(
          'flex h-[30px] w-[52px] shrink-0 items-center rounded-pill border px-[3px] transition-colors duration-200',
          checked ? 'justify-end border-transparent bg-[var(--accent-strong)]' : 'justify-start border-[color:var(--stroke-strong)] bg-[color:var(--bg-sunken)]',
        )}
      >
        <span className="h-6 w-6 rounded-full bg-white shadow transition-transform duration-200 ease-spring" />
      </button>
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  className,
}: {
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div className={cn('glass flex gap-1 rounded-pill p-1', className)} role="tablist">
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(option.value)}
            className={cn(
              'h-9 flex-1 rounded-pill px-3 text-[13px] font-medium transition-all duration-200',
              active ? 'bg-[color:var(--bg-solid)] text-ink shadow-soft' : 'text-ink-soft',
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function Chip({
  children,
  tone = 'neutral',
  className,
}: {
  children: ReactNode;
  tone?: 'neutral' | 'accent' | 'ok' | 'warn' | 'danger';
  className?: string;
}) {
  const tones: Record<string, string> = {
    neutral: 'bg-[color:var(--bg-sunken)] text-ink-soft',
    accent: 'bg-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] text-[color:var(--accent-ink)]',
    ok: 'bg-[color:color-mix(in_srgb,var(--ok)_22%,transparent)] text-[color:var(--ok)]',
    warn: 'bg-[color:color-mix(in_srgb,var(--warn)_22%,transparent)] text-[color:var(--warn)]',
    danger: 'bg-[color:color-mix(in_srgb,var(--danger)_20%,transparent)] text-[color:var(--danger)]',
  };
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-pill px-2.5 py-1 text-[12px] font-medium', tones[tone], className)}>
      {children}
    </span>
  );
}

/* ------------------------------- состояния --------------------------------- */

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-[color:var(--stroke-strong)] px-6 py-10 text-center">
      {icon ? <div className="text-ink-dim">{icon}</div> : null}
      <p className="text-[15px] font-medium text-ink">{title}</p>
      {description ? <p className="max-w-[38ch] text-[13px] leading-relaxed text-ink-soft">{description}</p> : null}
      {action}
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  right,
}: {
  title: string;
  subtitle?: string;
  right?: ReactNode;
}) {
  return (
    <header className="flex items-start justify-between gap-3 px-1 pb-1">
      <div className="flex flex-col gap-0.5">
        <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.02em] text-ink">{title}</h1>
        {subtitle ? <p className="text-[13px] text-ink-soft">{subtitle}</p> : null}
      </div>
      {right}
    </header>
  );
}

export function Metric({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'neutral' | 'ok' | 'warn' | 'danger';
}) {
  const toneClass =
    tone === 'ok'
      ? 'text-[color:var(--ok)]'
      : tone === 'warn'
        ? 'text-[color:var(--warn)]'
        : tone === 'danger'
          ? 'text-[color:var(--danger)]'
          : 'text-ink';
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[12px] uppercase tracking-[0.06em] text-ink-dim">{label}</span>
      <span className={cn('text-[22px] font-semibold tabular-nums tracking-[-0.01em]', toneClass)}>{value}</span>
      {hint ? <span className="text-[12px] text-ink-soft">{hint}</span> : null}
    </div>
  );
}

export function Row({
  left,
  right,
  onClick,
}: {
  left: ReactNode;
  right?: ReactNode;
  onClick?: () => void;
}) {
  const content = (
    <>
      <span className="min-w-0 flex-1 text-left">{left}</span>
      {right ? <span className="shrink-0 text-ink-soft">{right}</span> : null}
    </>
  );
  if (!onClick) return <div className="flex min-h-11 items-center gap-3 py-1.5">{content}</div>;
  return (
    <button type="button" onClick={onClick} className="tab-press flex min-h-11 w-full items-center gap-3 py-1.5">
      {content}
    </button>
  );
}
