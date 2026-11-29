import type { Table } from 'dexie';
import type { Id, Result } from '@/domain/types';
import { fail } from '@/domain/types';
import type { PastryDb } from '@/db/db';

/**
 * Идемпотентность операций.
 *
 * Каждая мутация получает ключ (domain:profile:uuid). Запись в `operations` и сама
 * операция выполняются в ОДНОЙ транзакции: либо есть и операция, и её отметка,
 * либо нет ничего. Повтор с тем же ключом не удваивает списание.
 */

export interface OperationOutcome<T> {
  value: T;
  refId: Id | null;
}

export interface IdempotentContext<T> {
  profileId: Id;
  key: string;
  type: string;
  /** Дополнительные таблицы транзакции (operations и changeLog добавляются сами). */
  tables: Table[];
  /** Как вернуть результат первой операции при повторе (по сохранённому refId). */
  replay?: (refId: Id) => Promise<Result<T>>;
}

export async function withIdempotency<T>(
  db: PastryDb,
  ctx: IdempotentContext<T>,
  body: () => Promise<Result<OperationOutcome<T>>>,
): Promise<Result<T>> {
  if (!ctx.key) return fail('VALIDATION', 'Не передан ключ идемпотентности');

  try {
    return await db.transaction('rw', [db.operations, db.changeLog, ...ctx.tables], async () => {
      const existing = await db.operations.get(ctx.key);

      if (existing) {
        if (existing.status === 'done') {
          if (existing.resultRef && ctx.replay) return ctx.replay(existing.resultRef);
          return fail<T>('IDEMPOTENT_REPLAY', 'Операция уже выполнена');
        }
        if (existing.status === 'pending') {
          return fail<T>('IDEMPOTENT_REPLAY', 'Операция уже выполняется');
        }
        // failed — разрешаем повтор
        await db.operations.delete(ctx.key);
      }

      await db.operations.put({
        key: ctx.key,
        profileId: ctx.profileId,
        type: ctx.type,
        status: 'pending',
        resultRef: null,
        createdAt: Date.now(),
        finishedAt: null,
      });

      const outcome = await body();

      if (!outcome.ok) {
        await db.operations.put({
          key: ctx.key,
          profileId: ctx.profileId,
          type: ctx.type,
          status: 'failed',
          resultRef: null,
          createdAt: existing?.createdAt ?? Date.now(),
          finishedAt: Date.now(),
        });
        return outcome;
      }

      await db.operations.put({
        key: ctx.key,
        profileId: ctx.profileId,
        type: ctx.type,
        status: 'done',
        resultRef: outcome.data.refId,
        createdAt: existing?.createdAt ?? Date.now(),
        finishedAt: Date.now(),
      });

      return { ok: true as const, data: outcome.data.value };
    });
  } catch (error) {
    if (error instanceof Error && /unique|constraint/i.test(error.message + String((error as { name?: string }).name))) {
      return fail('IDEMPOTENT_REPLAY', 'Операция уже выполнена', error);
    }
    return fail('INTERNAL', 'Не удалось выполнить операцию', error);
  }
}

/** Запись в журнал изменений — задел под будущую синхронизацию. */
export async function logChange(
  db: PastryDb,
  profileId: Id,
  table: string,
  rowId: Id,
  op: 'create' | 'update' | 'delete',
  rev: number,
): Promise<void> {
  await db.changeLog.add({
    id: `${table}:${rowId}:${rev}:${Math.random().toString(16).slice(2, 10)}`,
    profileId,
    table,
    rowId,
    op,
    rev,
    at: Date.now(),
  });
}
