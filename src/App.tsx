import { lazy, Suspense, useEffect } from 'react';
import { isTabRoute, useRoute } from '@/lib/router';
import { useSessionStore } from '@/store/session.store';
import { initTheme } from '@/store/ui.store';
import { BottomNav, ToastHost } from '@/ui';
import { ProfilesGate } from '@/features/profiles/ProfilesGate';
import { DashboardScreen } from '@/features/dashboard/DashboardScreen';
import { SettingsScreen } from '@/features/settings/SettingsScreen';
import { InventoryScreen } from '@/features/inventory/InventoryScreen';
import { RecipesScreen } from '@/features/recipes/RecipesScreen';
import { RecipeEditorScreen } from '@/features/recipes/RecipeEditorScreen';
import { OrdersScreen } from '@/features/orders/OrdersScreen';
import { OrderDetailScreen } from '@/features/orders/OrderDetailScreen';
import { CalendarScreen } from '@/features/calendar/CalendarScreen';
import { ClientsScreen } from '@/features/clients/ClientsScreen';
import { ShowcaseScreen } from '@/features/showcase/ShowcaseScreen';
import { ensureSafetySnapshot } from '@/services/backup.service';

// Графики тянут Recharts — грузим экран финансов отдельным чанком
const LazyFinanceScreen = lazy(async () => {
  const module = await import('@/features/finance/FinanceScreen');
  return { default: module.FinanceScreen };
});

export function App() {
  const route = useRoute();
  const ready = useSessionStore((state) => state.ready);
  const profile = useSessionStore((state) => state.profile);
  const settings = useSessionStore((state) => state.settings);
  const locked = useSessionStore((state) => state.locked);
  const init = useSessionStore((state) => state.init);

  useEffect(() => {
    initTheme();
    void init();
  }, [init]);

  const profileId = useSessionStore((state) => state.profile?.id);
  useEffect(() => {
    // страховочный снимок при смене версии приложения (или первого запуска)
    if (!profileId) return;
    void ensureSafetySnapshot(profileId).catch(() => undefined);
  }, [profileId]);

  if (!ready) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-3">
        <div className="flex h-14 w-14 items-center justify-center rounded-xl bg-[color:color-mix(in_srgb,var(--accent)_40%,transparent)] text-[26px]">
          🎂
        </div>
        <p className="text-[14px] text-ink-soft">Загружаем Pastry OS…</p>
      </div>
    );
  }

  // Витрина работает без профиля: каталог приходит кодом в ссылке
  if (route.name === 'showcase') {
    return (
      <>
        <ShowcaseScreen />
        <ToastHost />
      </>
    );
  }

  if (!profile || !settings || locked) {
    return (
      <>
        <ProfilesGate />
        <ToastHost />
      </>
    );
  }

  const showNav = isTabRoute(route.name);

  return (
    <div className="mx-auto flex min-h-[100dvh] w-full max-w-[560px] flex-col">
      <main className={showNav ? 'flex-1 pb-[calc(var(--nav-h)+var(--safe-bottom)+16px)]' : 'flex-1 pb-6'}>
        {renderRoute()}
      </main>
      {showNav ? <BottomNav active={route.name} /> : null}
      <ToastHost />
    </div>
  );

  function renderRoute() {
    switch (route.name) {
      case 'dashboard':
        return <DashboardScreen />;
      case 'settings':
        return <SettingsScreen />;
      case 'calendar':
        return <CalendarScreen />;
      case 'inventory':
        return <InventoryScreen />;
      case 'recipes':
        return route.segments[1] ? <RecipeEditorScreen recipeId={route.segments[1]} /> : <RecipesScreen />;
      case 'finance':
        return (
          <Suspense
            fallback={
              <div className="px-4 pt-6">
                <div className="glass-strong h-28 animate-pulse rounded-lg" />
              </div>
            }
          >
            <LazyFinanceScreen />
          </Suspense>
        );
      case 'orders':
        return route.segments[1] ? <OrderDetailScreen orderId={route.segments[1]} /> : <OrdersScreen />;
      case 'clients':
        return <ClientsScreen />;
      case 'showcase':
        return <ShowcaseScreen />;
      default:
        return (
          <div className="flex min-h-[60dvh] flex-col items-center justify-center gap-2 px-6 text-center">
            <p className="text-[17px] font-semibold text-ink">Страница не найдена</p>
            <p className="text-[13px] text-ink-soft">Проверьте ссылку или вернитесь на главную.</p>
            <button type="button" onClick={() => { window.location.hash = '#/'; }} className="text-[14px] font-medium text-[color:var(--accent-ink)]">
              На главную
            </button>
          </div>
        );
    }
  }
}
