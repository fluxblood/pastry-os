import type { ReactNode } from 'react';
import { Hammer } from 'lucide-react';
import { GlassCard, Section } from '@/ui';

/** Честный экран «раздел в работе»: без кнопок-обманок и фиктивных данных. */
export function ComingSoon({
  stage,
  title,
  description,
  bullets,
}: {
  stage: number;
  title: string;
  description: string;
  bullets: string[];
}) {
  return (
    <div className="flex flex-col gap-5 px-4 pb-4 pt-2">
      <header className="flex flex-col gap-1 px-1">
        <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.02em] text-ink">{title}</h1>
        <p className="text-[13px] text-ink-soft">{description}</p>
      </header>

      <GlassCard className="flex flex-col gap-3">
        <div className="flex items-center gap-2 text-ink-soft">
          <Hammer size={17} className="text-[color:var(--accent-ink)]" />
          <span className="text-[13.5px]">Готовится на этапе {stage}</span>
        </div>
        <ul className="flex flex-col gap-1.5">
          {bullets.map((item) => (
            <li key={item} className="flex items-start gap-2 text-[13.5px] leading-snug text-ink-soft">
              <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-[color:var(--accent-strong)]" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </GlassCard>

      <Section title="Что уже работает">
        <GlassCard soft>
          <ul className="flex flex-col gap-1.5 text-[13.5px] leading-snug text-ink-soft">
            <li>· Профили с PIN и изоляцией данных</li>
            <li>· Локальная база (IndexedDB) с версионированием схемы</li>
            <li>· Дизайн-система, темы, офлайн-режим PWA</li>
          </ul>
        </GlassCard>
      </Section>
    </div>
  );
}

export function PlaceholderList({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-2">{children}</div>;
}
