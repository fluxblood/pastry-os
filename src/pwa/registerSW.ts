import { registerSW } from 'virtual:pwa-register';
import { useUiStore } from '@/store/ui.store';

/**
 * Регистрация service worker.
 * В dev SW не включаем: HMR важнее кеша.
 * Обновление применяется по кнопке (prompt), данные в IndexedDB не теряются.
 */
export function registerServiceWorker(): void {
  if (import.meta.env.DEV) return;

  try {
    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        useUiStore.getState().notify('Доступна новая версия', 'info');
        setTimeout(() => {
          void updateSW(true);
        }, 1200);
      },
      onOfflineReady() {
        useUiStore.getState().notify('Приложение готово к работе офлайн', 'success');
      },
      onRegisteredSW(_url, registration) {
        if (!registration) return;
        // проверяем обновления раз в час, пока приложение открыто
        setInterval(() => void registration.update(), 3_600_000);
      },
    });
  } catch {
    // SW не критичен для работы приложения
  }
}
