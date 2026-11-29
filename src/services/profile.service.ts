import type { Table } from 'dexie';
import { PROFILE_TABLES } from '@/db/db';
import type { Id, ProfileRole, Result, UserProfile } from '@/domain/types';
import { fail, ok } from '@/domain/types';
import { hashPin, verifyPin } from '@/lib/crypto';
import { newId } from '@/lib/id';
import { getDb } from './db-context';

export const PROFILE_COLORS = ['#e8b4b8', '#d8c3a5', '#a8b5a2', '#b8c4d9', '#cfbfd9'] as const;
export const PROFILE_EMOJIS = ['🎂', '🧁', '🍰', '🍮', '🎀'] as const;

export interface CreateProfileInput {
  name: string;
  role?: ProfileRole;
  color?: string;
  emoji?: string;
  pin?: string;
}

export async function listProfiles(): Promise<UserProfile[]> {
  const all = await getDb().profiles.toArray();
  return all
    .filter((profile) => profile.deletedAt === null)
    .sort((a, b) => a.createdAt - b.createdAt);
}

export async function getProfile(id: Id): Promise<Result<UserProfile>> {
  const profile = await getDb().profiles.get(id);
  if (!profile || profile.deletedAt !== null) return fail('NOT_FOUND', 'Профиль не найден');
  return ok(profile);
}

/** Гарантирует наличие хотя бы одного профиля (первый запуск). */
export async function ensureProfile(): Promise<UserProfile> {
  const profiles = await listProfiles();
  const first = profiles[0];
  if (first) return first;
  const created = await createProfile({ name: 'Кондитер', role: 'owner' });
  if (!created.ok) throw new Error(created.message);
  return created.data;
}

export async function createProfile(input: CreateProfileInput): Promise<Result<UserProfile>> {
  const db = getDb();
  const name = input.name.trim();
  if (name.length === 0) return fail('VALIDATION', 'Укажите имя профиля');
  if (name.length > 40) return fail('VALIDATION', 'Имя профиля слишком длинное');

  const existing = await listProfiles();
  if (existing.some((profile) => profile.name.toLowerCase() === name.toLowerCase())) {
    return fail('DUPLICATE', 'Профиль с таким именем уже есть');
  }

  const now = Date.now();
  let pinHash: string | null = null;
  let pinSalt: string | null = null;
  if (input.pin) {
    if (!/^\d{4}$/.test(input.pin)) return fail('VALIDATION', 'PIN — четыре цифры');
    const hashed = await hashPin(input.pin);
    pinHash = hashed.hash;
    pinSalt = hashed.salt;
  }

  const profile: UserProfile = {
    id: newId(),
    name,
    role: input.role ?? 'owner',
    pinHash,
    pinSalt,
    color: input.color ?? PROFILE_COLORS[existing.length % PROFILE_COLORS.length] ?? PROFILE_COLORS[0],
    emoji: input.emoji ?? PROFILE_EMOJIS[existing.length % PROFILE_EMOJIS.length] ?? PROFILE_EMOJIS[0],
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };

  await db.profiles.add(profile);
  return ok(profile);
}

export async function updateProfile(id: Id, patch: Partial<Pick<UserProfile, 'name' | 'color' | 'emoji' | 'role'>>): Promise<Result<UserProfile>> {
  const db = getDb();
  const existing = await getProfile(id);
  if (!existing.ok) return existing;
  const now = Date.now();
  const next: UserProfile = {
    ...existing.data,
    ...patch,
    name: patch.name?.trim() ?? existing.data.name,
    updatedAt: now,
  };
  if (next.name.length === 0) return fail('VALIDATION', 'Укажите имя профиля');
  await db.profiles.put(next);
  return ok(next);
}

export async function setPin(id: Id, pin: string): Promise<Result<void>> {
  if (!/^\d{4}$/.test(pin)) return fail('VALIDATION', 'PIN — четыре цифры');
  const db = getDb();
  const existing = await getProfile(id);
  if (!existing.ok) return fail<void>(existing.code, existing.message);
  const hashed = await hashPin(pin);
  await db.profiles.put({
    ...existing.data,
    pinHash: hashed.hash,
    pinSalt: hashed.salt,
    updatedAt: Date.now(),
  });
  return ok(undefined);
}

export async function clearPin(id: Id): Promise<Result<void>> {
  const db = getDb();
  const existing = await getProfile(id);
  if (!existing.ok) return fail<void>(existing.code, existing.message);
  await db.profiles.put({ ...existing.data, pinHash: null, pinSalt: null, updatedAt: Date.now() });
  return ok(undefined);
}

export async function verifyProfilePin(id: Id, pin: string): Promise<Result<boolean>> {
  const existing = await getProfile(id);
  if (!existing.ok) return fail(existing.code, existing.message);
  const { pinHash, pinSalt } = existing.data;
  if (!pinHash || !pinSalt) return ok(true);
  const valid = await verifyPin(pin, pinHash, pinSalt);
  return valid ? ok(true) : fail('PIN_INVALID', 'Неверный PIN');
}

export function requiresPin(profile: UserProfile): boolean {
  return Boolean(profile.pinHash && profile.pinSalt);
}

/** Сколько записей профиля лежит в каждой таблице — для предупреждений об удалении и бэкапов. */
export async function profileDataCounts(profileId: Id): Promise<Record<string, number>> {
  const db = getDb();
  const counts: Record<string, number> = {};
  for (const tableName of PROFILE_TABLES) {
    const table = db.table(tableName) as unknown as Table<{ profileId: string }, string>;
    counts[tableName] = await table.where('profileId').equals(profileId).count();
  }
  return counts;
}

export async function hasAnyData(profileId: Id): Promise<boolean> {
  const counts = await profileDataCounts(profileId);
  return Object.entries(counts).some(([table, count]) => count > 0 && table !== 'settings');
}

/**
 * Удаление профиля.
 * soft — только пометка deletedAt (данные можно восстановить в течение 30 дней).
 * hard — каскадное удаление всех строк профиля в одной транзакции.
 */
export async function deleteProfile(id: Id, opts: { hard: boolean }): Promise<Result<void>> {
  const db = getDb();
  const existing = await getProfile(id);
  if (!existing.ok) return fail<void>(existing.code, existing.message);

  if (!opts.hard) {
    await db.profiles.put({ ...existing.data, deletedAt: Date.now(), updatedAt: Date.now() });
    return ok(undefined);
  }

  const tables = PROFILE_TABLES.map(
    (tableName) => db.table(tableName) as unknown as Table<{ profileId: string }, string>,
  );

  try {
    await db.transaction('rw', [...tables, db.profiles], async () => {
      for (const table of tables) {
        const keys = await table.where('profileId').equals(id).primaryKeys();
        await table.bulkDelete(keys);
      }
      await db.profiles.delete(id);
    });
    return ok(undefined);
  } catch (error) {
    return fail('INTERNAL', 'Не удалось удалить профиль', error);
  }
}
