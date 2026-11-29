import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/globals.css';
import { App } from './App';
import { openLocalDatabase } from './services/bootstrap.service';
import { registerServiceWorker } from './pwa/registerSW';
import { initTheme } from './store/ui.store';
import { ErrorBoundary } from './ui';

async function bootstrap(): Promise<void> {
  initTheme();

  try {
    await openLocalDatabase();
  } catch (error) {
    const root = document.getElementById('root');
    if (root) {
      root.innerHTML =
        '<div style="padding:24px;font-family:-apple-system,sans-serif;line-height:1.5">' +
        '<h1 style="font-size:20px">Не удалось открыть локальную базу</h1>' +
        '<p style="color:#6f6862">Проверьте, что в браузере разрешено хранилище (IndexedDB) и не включён приватный режим.</p>' +
        `<pre style="white-space:pre-wrap;font-size:12px;color:#9a938c">${String(error)}</pre>` +
        '</div>';
    }
    return;
  }

  const container = document.getElementById('root');
  if (!container) throw new Error('Не найден корневой элемент');

  createRoot(container).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );

  // Просим браузер не вытеснять данные при нехватке места (iOS/Safari поддерживают частично).
  try {
    await navigator.storage?.persist?.();
  } catch {
    // не критично
  }

  registerServiceWorker();
}

void bootstrap();
