import type { Table } from 'dexie';
import type { EntityMeta, Id, Result } from '@/domain/types';
import { fail, ok } from '@/domain/types';
import { newId } from '@/lib/id';

/**
 * Базовые операции репозиториев.
 * Ключевое правило: profileId передаётся первым аргументом и всегда применяется
 * как фильтр — «забыть» скоуп невозможно по сигнатуре.
 */

export function scopedRows<T extends { profileId: Id }>(table: Table<T, string>, profileId: Id) {
  return table.where('profileId').equals(profileId);
}

export async function listScoped<T extends { profileId: Id; deletedAt?: number | null }>(
  table: Table<T, string>,
  profileId: Id,
  filter?: (row: T) => boolean,
): Promise<T[]> {
  const rows = await scopedRows(table, profileId).toArray();
  const alive = rows.filter((row) => !isDeleted(row));
  return filter ? alive.filter(filter) : alive;
}

export function isDeleted(row: { deletedAt?: number | null }): boolean {
  return typeof row.deletedAt === 'number';
}

export async function getScoped<T extends { id: Id; profileId: Id; deletedAt?: number | null }>(
  table: Table<T, string>,
  profileId: Id,
  id: Id,
): Promise<Result<T>> {
  const row = await table.get(id);
  if (!row || isDeleted(row)) return fail<T>('NOT_FOUND', 'Запись не найдена');
  if (row.profileId !== profileId) return fail<T>('PROFILE_MISMATCH', 'Запись принадлежит другому профилю');
  return ok(row);
}

/** Черновик сущности: всё, кроме служебных метаданных. */
export type EntityDraft<T> = Omit<T, keyof EntityMeta>;

/** Создаёт сущность с корректными метаданными текущего профиля. */
export function buildEntity<T extends object>(profileId: Id, data: EntityDraft<T>): T & EntityMeta {
  const now = Date.now();
  return {
    ...data,
    id: newId(),
    profileId,
    createdAt: now,
    updatedAt: now,
    rev: 1,
    deletedAt: null,
  } as T & EntityMeta;
}

/** Обновляет сущность, повышая rev и updatedAt. */
export function touchEntity<T extends EntityMeta>(row: T, patch: Partial<T>): T {
  return { ...row, ...patch, updatedAt: Date.now(), rev: row.rev + 1 };
}

/** Мягкое удаление (tombstone) — данные остаются для восстановления/синхронизации. */
export function tombstone<T extends EntityMeta>(row: T): T {
  return { ...row, deletedAt: Date.now(), updatedAt: Date.now(), rev: row.rev + 1 };
}
