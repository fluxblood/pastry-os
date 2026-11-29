import { db, type PastryDb } from '@/db/db';

/**
 * Контекст базы для сервисов: в приложении — единственный синглтон,
 * в тестах — отдельная база (fake-indexeddb), чтобы тесты не пересекались.
 */
let activeDb: PastryDb = db;

export function getDb(): PastryDb {
  return activeDb;
}

export function setActiveDb(next: PastryDb): void {
  activeDb = next;
}

export function resetActiveDb(): void {
  activeDb = db;
}
