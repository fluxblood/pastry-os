import { useCallback, useEffect, useRef, useState } from 'react';
import { onDataChanged } from '@/lib/events';

export interface AsyncState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

/**
 * Универсальный запрос данных через сервис с автоматическим перезапросом
 * при изменении данных (emitDataChanged) и при смене зависимостей.
 */
export function useAsyncQuery<T>(
  loader: () => Promise<T>,
  deps: ReadonlyArray<unknown> = [],
  opts?: { enabled?: boolean },
): AsyncState<T> {
  const enabled = opts?.enabled ?? true;
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [nonce, setNonce] = useState(0);
  const alive = useRef(true);

  const reload = useCallback(() => setNonce((value) => value + 1), []);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    setLoading(true);
    loader()
      .then((result) => {
        if (!alive.current) return;
        setData(result);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (!alive.current) return;
        setError(cause instanceof Error ? cause.message : 'Не удалось загрузить данные');
      })
      .finally(() => {
        if (!alive.current) return;
        setLoading(false);
      });
    // loader намеренно не в зависимостях: запрос перезапускается по deps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, nonce, ...deps]);

  useEffect(() => {
    if (!enabled) return;
    return onDataChanged(() => setNonce((value) => value + 1));
  }, [enabled]);

  return { data, error, loading, reload };
}
