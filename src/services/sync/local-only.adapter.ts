import type { ChangeLogEntry, Id, Result } from '@/domain/types';
import { ok } from '@/domain/types';
import { getDb } from '../db-context';

/**
 * Порт синхронизации.
 *
 * В v1 приложение полностью локальное: `localOnlyAdapter` ничего не передаёт,
 * но фиксирует изменения в `ChangeLog`. Чтобы добавить облако позже, достаточно
 * реализовать этот интерфейс и включить адаптер в настройках — сервисы домена
 * не меняются, потому что пишут изменения только через `logChange`.
 */

export interface ChangeSetRow {
  table: string;
  rowId: Id;
  op: 'create' | 'update' | 'delete';
  rev: number;
  at: number;
}

export interface PushResult {
  pushed: number;
  /** Курсор, с которого продолжать в следующий раз. */
  cursor: number;
}

export interface SyncAdapter {
  readonly kind: 'local' | 'remote';
  readonly available: boolean;
  push(profileId: Id, rows: ChangeSetRow[]): Promise<Result<PushResult>>;
  pull(profileId: Id, since: number): Promise<Result<ChangeSetRow[]>>;
}

/** Адаптер по умолчанию: данные не покидают устройство. */
export function createLocalOnlyAdapter(): SyncAdapter {
  return {
    kind: 'local',
    available: false,
    async push(_profileId, rows) {
      return ok({ pushed: rows.length, cursor: rows.length > 0 ? (rows[rows.length - 1]?.at ?? 0) : Date.now() });
    },
    async pull() {
      return ok([]);
    },
  };
}

let activeAdapter: SyncAdapter = createLocalOnlyAdapter();

export function getSyncAdapter(): SyncAdapter {
  return activeAdapter;
}

/** Точка расширения: сюда подставляется облачный адаптер, когда он появится. */
export function setSyncAdapter(adapter: SyncAdapter): void {
  activeAdapter = adapter;
}

/** Очередь изменений профиля — то, что будущий адаптер отправит на сервер. */
export async function pendingChanges(profileId: Id, limit = 500): Promise<ChangeSetRow[]> {
  const db = getDb();
  const rows = await db.changeLog.where('profileId').equals(profileId).toArray();
  return rows
    .sort((a, b) => a.at - b.at)
    .slice(-limit)
    .map((entry: ChangeLogEntry) => ({
      table: entry.table,
      rowId: entry.rowId,
      op: entry.op,
      rev: entry.rev,
      at: entry.at,
    }));
}
