import type { Id, Result, Settings } from '@/domain/types';
import { fail, ok } from '@/domain/types';
import { newId } from '@/lib/id';
import { getDb } from './db-context';

export type SettingsValues = Omit<Settings, 'id' | 'profileId' | 'createdAt' | 'updatedAt' | 'rev' | 'deletedAt'>;

export const DEFAULT_SETTINGS: SettingsValues = {
  brandName: 'Danatela Cake',
  currency: 'RUB',
  locale: 'ru-RU',
  theme: 'system',
  defaultMarkupBp: 22_000, // 220 %
  laborRatePerHourCents: 60_000, // 600 ₽/час
  deductOnConfirm: true,
  laborScalesWithWeight: true,
  backupReminderDays: 14,
  constructorBaseUrl: '',
};

export async function getSettings(profileId: Id): Promise<Settings> {
  const db = getDb();
  const existing = await db.settings.where('profileId').equals(profileId).first();
  if (existing) return existing;

  const now = Date.now();
  const created: Settings = {
    id: newId(),
    profileId,
    ...DEFAULT_SETTINGS,
    createdAt: now,
    updatedAt: now,
    rev: 1,
    deletedAt: null,
  };
  await db.settings.add(created);
  return created;
}

export async function updateSettings(profileId: Id, patch: Partial<SettingsValues>): Promise<Result<Settings>> {
  const db = getDb();
  const current = await getSettings(profileId);
  const next: Settings = {
    ...current,
    ...patch,
    updatedAt: Date.now(),
    rev: current.rev + 1,
  };

  if (next.brandName.trim().length === 0) return fail('VALIDATION', 'Укажите название бренда');
  if (!Number.isInteger(next.defaultMarkupBp) || next.defaultMarkupBp < 0) {
    return fail('VALIDATION', 'Некорректная наценка');
  }
  if (!Number.isInteger(next.laborRatePerHourCents) || next.laborRatePerHourCents < 0) {
    return fail('VALIDATION', 'Некорректная ставка труда');
  }
  if (!Number.isInteger(next.backupReminderDays) || next.backupReminderDays < 1) {
    return fail('VALIDATION', 'Напоминание о бэкапе: не меньше 1 дня');
  }

  await db.settings.put(next);
  return ok(next);
}
