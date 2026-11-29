import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Страховка от белого экрана: любая ошибка рендера показывает понятное сообщение
 * и кнопку перезагрузки. Данные в IndexedDB при этом не страдают.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Pastry OS: ошибка интерфейса', error, info.componentStack);
  }

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-[520px] flex-col justify-center gap-4 px-5 py-10">
        <div className="glass-strong rounded-lg p-5">
          <h1 className="text-[20px] font-semibold text-ink">Что-то сломалось в интерфейсе</h1>
          <p className="mt-2 text-[13.5px] leading-relaxed text-ink-soft">
            Данные в локальной базе не пострадали — они хранятся отдельно от интерфейса.
            Перезагрузите приложение. Если ошибка повторяется, сделайте резервную копию
            и напишите разработчику.
          </p>
          <pre className="mt-3 max-h-32 overflow-auto rounded-md bg-[color:var(--bg-sunken)] p-2 text-[11.5px] leading-snug text-ink-soft">
            {error.message}
          </pre>
          <div className="mt-4 flex flex-col gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="tab-press h-11 w-full rounded-md bg-[var(--accent-strong)] text-[15px] font-semibold text-[color:var(--accent-ink)]"
            >
              Перезагрузить
            </button>
            <button
              type="button"
              onClick={() => {
                this.setState({ error: null });
                window.location.hash = '#/settings';
              }}
              className="tab-press h-11 w-full rounded-md border border-[color:var(--stroke-strong)] text-[15px] font-medium text-ink"
            >
              Открыть настройки и бэкап
            </button>
          </div>
        </div>
      </div>
    );
  }
}
