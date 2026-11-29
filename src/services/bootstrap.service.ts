import { openDatabase, SCHEMA_VERSION } from '@/db/db';

/**
 * Точка входа в данные для оболочки приложения.
 * UI не знает про Dexie: открытие базы делегируется сервису.
 */
export async function openLocalDatabase(): Promise<void> {
  await openDatabase();
}

export function schemaVersion(): number {
  return SCHEMA_VERSION;
}

export const APP_VERSION = '0.1.0';
