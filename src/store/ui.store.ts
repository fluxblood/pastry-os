import { create } from 'zustand';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ToastTone = 'info' | 'success' | 'error';

export interface ToastItem {
  id: string;
  message: string;
  tone: ToastTone;
}

interface UiState {
  theme: ThemePreference;
  resolvedTheme: 'light' | 'dark';
  toasts: ToastItem[];
  setTheme: (theme: ThemePreference) => void;
  notify: (message: string, tone?: ToastTone) => void;
  dismissToast: (id: string) => void;
}

const THEME_KEY = 'pastryos.theme';

function systemTheme(): 'light' | 'dark' {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyTheme(theme: ThemePreference): 'light' | 'dark' {
  const resolved = theme === 'system' ? systemTheme() : theme;
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = resolved;
    document.documentElement.style.colorScheme = resolved;
  }
  try {
    if (typeof localStorage !== 'undefined') {
      if (theme === 'system') localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, theme);
    }
  } catch {
    // приватный режим Safari — настройка просто не сохранится
  }
  return resolved;
}

export const useUiStore = create<UiState>((set, get) => ({
  theme: 'system',
  resolvedTheme: 'light',
  toasts: [],
  setTheme: (theme) => {
    const resolved = applyTheme(theme);
    set({ theme, resolvedTheme: resolved });
  },
  notify: (message, tone = 'info') => {
    const id = `toast-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    set({ toasts: [...get().toasts, { id, message, tone }] });
    if (typeof setTimeout === 'function') {
      setTimeout(() => {
        set({ toasts: get().toasts.filter((toast) => toast.id !== id) });
      }, 3800);
    }
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((toast) => toast.id !== id) }),
}));

/** Применяет тему при старте и следит за системной темой. */
export function initTheme(): void {
  const store = useUiStore.getState();
  const resolved = applyTheme(store.theme);
  store.setTheme(store.theme);
  useUiStore.setState({ resolvedTheme: resolved });

  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const listener = () => {
    if (useUiStore.getState().theme !== 'system') return;
    const next = applyTheme('system');
    useUiStore.setState({ resolvedTheme: next });
  };
  media.addEventListener?.('change', listener);
}
