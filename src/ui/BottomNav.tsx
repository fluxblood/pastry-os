import { Boxes, CalendarDays, ChefHat, Home, Wallet } from 'lucide-react';
import { navigate, type RouteName } from '@/lib/router';
import { cn } from './primitives';

const TABS: Array<{ name: RouteName; label: string; icon: typeof Home; path: string }> = [
  { name: 'dashboard', label: 'Главная', icon: Home, path: '/' },
  { name: 'calendar', label: 'Календарь', icon: CalendarDays, path: '/calendar' },
  { name: 'inventory', label: 'Склад', icon: Boxes, path: '/inventory' },
  { name: 'recipes', label: 'Рецепты', icon: ChefHat, path: '/recipes' },
  { name: 'finance', label: 'Финансы', icon: Wallet, path: '/finance' },
];

export function BottomNav({ active }: { active: RouteName }) {
  return (
    <nav
      className="glass-nav fixed inset-x-0 bottom-0 z-40 safe-bottom"
      aria-label="Основная навигация"
    >
      <div className="mx-auto flex max-w-[560px] items-stretch justify-between px-2 pt-1.5">
        {TABS.map((tab) => {
          const isActive = tab.name === active;
          const Icon = tab.icon;
          return (
            <button
              key={tab.name}
              type="button"
              onClick={() => navigate(tab.path)}
              aria-current={isActive ? 'page' : undefined}
              className={cn(
                'tab-press relative flex min-h-[52px] flex-1 flex-col items-center justify-center gap-1 rounded-md px-1',
                isActive ? 'text-[color:var(--accent-ink)]' : 'text-ink-soft',
              )}
            >
              <span
                className={cn(
                  'flex h-8 w-12 items-center justify-center rounded-pill transition-all duration-300 ease-spring',
                  isActive && 'bg-[color:color-mix(in_srgb,var(--accent)_38%,transparent)]',
                )}
              >
                <Icon size={20} strokeWidth={isActive ? 2.4 : 1.9} />
              </span>
              <span className={cn('text-[10.5px] leading-none', isActive ? 'font-semibold' : 'font-medium')}>
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
