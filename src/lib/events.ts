/**
 * Шина изменений данных: сервисы сообщают «данные обновились»,
 * экраны перезапрашивают проекции. Прямых подписок на Dexie в UI нет.
 */

type Listener = () => void;

const listeners = new Set<Listener>();

export function emitDataChanged(): void {
  for (const listener of listeners) listener();
}

export function onDataChanged(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
