import type { BackupMetadata, BackupSnapshot, Id, Media, Result, UserProfile } from '@/domain/types';
import { BACKUP_FORMAT, fail, ok } from '@/domain/types';
import { PROFILE_TABLES, SCHEMA_VERSION } from '@/db/db';
import { buildEntity } from '@/db/repositories/base';
import { fromBase64, sha256Hex, toBase64, decryptText, encryptText, type EncryptedPayload } from '@/lib/crypto';
import { newId } from '@/lib/id';
import { emitDataChanged } from '@/lib/events';
import { APP_VERSION } from './bootstrap.service';
import { getDb } from './db-context';

/**
 * BackupService: экспорт и импорт всех данных профиля в один JSON-файл.
 *
 * Формат `pastryos.backup.v1`:
 *   { format, createdAt, schemaVersion, appVersion, profile, counts, checksum, tables, media }
 * Контрольная сумма SHA-256 считается по канонизированным таблицам и фотографиям.
 * Импорт всегда в одной транзакции: при ошибке данные остаются нетронутыми.
 */

export interface BackupMediaEntry {
  id: Id;
  thumbBlobId: Id | null;
  mime: string;
  width: number;
  height: number;
  sizeBytes: number;
  createdAt: number;
  deletedAt: number | null;
  dataBase64: string;
}

export interface BackupPayload {
  format: typeof BACKUP_FORMAT;
  createdAt: number;
  schemaVersion: number;
  appVersion: string;
  profile: { name: string; role: UserProfile['role']; color: string; emoji: string };
  counts: Record<string, number>;
  checksum: string;
  tables: Record<string, Array<Record<string, unknown>>>;
  media: BackupMediaEntry[];
}

export type BackupFile =
  | { format: typeof BACKUP_FORMAT; encrypted: false; data: BackupPayload }
  | { format: typeof BACKUP_FORMAT; encrypted: true; payload: EncryptedPayload };

export interface ValidationResult {
  payload: BackupPayload;
  warnings: string[];
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  return toBase64(new Uint8Array(buffer));
}

function base64ToBlob(data: string, mime: string): Blob {
  const bytes = fromBase64(data);
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return new Blob([copy], { type: mime });
}

function canonicalJson(tables: Record<string, Array<Record<string, unknown>>>, media: BackupMediaEntry[]): string {
  const sortedTables: Record<string, Array<Record<string, unknown>>> = {};
  for (const key of Object.keys(tables).sort()) {
    const rows = [...(tables[key] ?? [])];
    rows.sort((a, b) => String(a.id ?? '').localeCompare(String(b.id ?? '')));
    sortedTables[key] = rows;
  }
  const sortedMedia = [...media].sort((a, b) => a.id.localeCompare(b.id));
  return JSON.stringify({ tables: sortedTables, media: sortedMedia });
}

export async function checksumOf(tables: Record<string, Array<Record<string, unknown>>>, media: BackupMediaEntry[]): Promise<string> {
  return sha256Hex(canonicalJson(tables, media));
}

export interface ExportOptions {
  includePhotos?: boolean;
  password?: string;
}

export interface ExportResult {
  json: string;
  fileName: string;
  payload: BackupPayload;
}

export async function createBackup(profileId: Id, options: ExportOptions = {}): Promise<Result<ExportResult>> {
  const db = getDb();
  const profile = await db.profiles.get(profileId);
  if (!profile) return fail('NOT_FOUND', 'Профиль не найден');

  const tables: Record<string, Array<Record<string, unknown>>> = {};
  const counts: Record<string, number> = {};

  for (const tableName of PROFILE_TABLES) {
    const rows = await db.table(tableName).where('profileId').equals(profileId).toArray();
    tables[tableName] = rows as Array<Record<string, unknown>>;
    counts[tableName] = rows.length;
  }

  const media: BackupMediaEntry[] = [];
  if (options.includePhotos !== false) {
    const mediaRows = await db.media.where('profileId').equals(profileId).toArray();
    for (const row of mediaRows) {
      media.push({
        id: row.id,
        thumbBlobId: row.thumbBlobId,
        mime: row.mime,
        width: row.width,
        height: row.height,
        sizeBytes: row.sizeBytes,
        createdAt: row.createdAt,
        deletedAt: row.deletedAt,
        dataBase64: await blobToBase64(row.blob),
      });
    }
  }

  const checksum = await checksumOf(tables, media);
  const payload: BackupPayload = {
    format: BACKUP_FORMAT,
    createdAt: Date.now(),
    schemaVersion: SCHEMA_VERSION,
    appVersion: APP_VERSION,
    profile: { name: profile.name, role: profile.role, color: profile.color, emoji: profile.emoji },
    counts,
    checksum,
    tables,
    media,
  };

  let json: string;
  if (options.password) {
    const encrypted = await encryptText(JSON.stringify(payload), options.password);
    const file: BackupFile = { format: BACKUP_FORMAT, encrypted: true, payload: encrypted };
    json = JSON.stringify(file);
  } else {
    const file: BackupFile = { format: BACKUP_FORMAT, encrypted: false, data: payload };
    json = JSON.stringify(file);
  }

  const sizeBytes = new Blob([json]).size;
  const fileName = `pastry-os-${profile.name.replace(/\s+/g, '-').toLowerCase()}-${new Date().toISOString().slice(0, 10)}.json`;

  const meta = buildEntity<BackupMetadata>(profileId, {
    format: BACKUP_FORMAT,
    schemaVersion: SCHEMA_VERSION,
    sizeBytes,
    checksum,
    countsJson: JSON.stringify(counts),
    fileName,
    kind: 'manual',
  }) as BackupMetadata;
  await db.backupMetadata.add(meta);
  emitDataChanged();

  return ok({ json, fileName, payload });
}

export async function validateBackup(json: string, password?: string): Promise<Result<ValidationResult>> {
  let parsed: BackupFile;
  try {
    parsed = JSON.parse(json) as BackupFile;
  } catch {
    return fail('BACKUP_CORRUPTED', 'Файл не является корректным JSON');
  }

  if (parsed?.format !== BACKUP_FORMAT) return fail('BACKUP_CORRUPTED', 'Неизвестный формат резервной копии');

  let payload: BackupPayload;
  if (parsed.encrypted) {
    if (!password) return fail('BACKUP_CORRUPTED', 'Файл зашифрован — нужен пароль');
    try {
      payload = JSON.parse(await decryptText(parsed.payload, password)) as BackupPayload;
    } catch {
      return fail('BACKUP_CORRUPTED', 'Пароль не подошёл или файл повреждён');
    }
  } else {
    payload = parsed.data;
  }

  if (!payload || typeof payload !== 'object' || !payload.tables) {
    return fail('BACKUP_CORRUPTED', 'В файле нет данных профиля');
  }
  if (payload.schemaVersion > SCHEMA_VERSION) {
    return fail(
      'BACKUP_VERSION_MISMATCH',
      `Копия сделана в более новой версии (схема ${payload.schemaVersion}, поддерживается ${SCHEMA_VERSION})`,
    );
  }

  const warnings: string[] = [];
  const media = Array.isArray(payload.media) ? payload.media : [];
  const actual = await checksumOf(payload.tables, media);
  if (payload.checksum && actual !== payload.checksum) {
    return fail('BACKUP_CORRUPTED', 'Контрольная сумма не совпала — файл изменён', { expected: payload.checksum, actual });
  }
  if (!payload.checksum) warnings.push('В копии нет контрольной суммы');
  if (payload.schemaVersion < SCHEMA_VERSION) {
    warnings.push(`Копия из версии схемы ${payload.schemaVersion}: данные будут дополнены до ${SCHEMA_VERSION}`);
  }

  for (const [table, count] of Object.entries(payload.counts ?? {})) {
    const rows = payload.tables[table];
    if (!Array.isArray(rows)) {
      warnings.push(`Таблица ${table} отсутствует в копии`);
      continue;
    }
    if (rows.length !== count) warnings.push(`Таблица ${table}: ожидалось ${count}, найдено ${rows.length}`);
  }

  return ok({ payload, warnings });
}

export interface ImportOptions {
  mode: 'newProfile' | 'replaceCurrent';
  /** Профиль, в который восстанавливаем при mode = replaceCurrent. */
  profileId?: Id;
  password?: string;
}

export interface ImportResult {
  profileId: Id;
  counts: Record<string, number>;
  warnings: string[];
}

export async function importBackup(json: string, options: ImportOptions): Promise<Result<ImportResult>> {
  const validated = await validateBackup(json, options.password);
  if (!validated.ok) return validated;
  const { payload, warnings } = validated.data;

  const db = getDb();
  const targetProfileId = options.mode === 'newProfile' ? newId() : options.profileId;
  if (!targetProfileId) return fail('VALIDATION', 'Не указан профиль для восстановления');

  const targetProfile = await db.profiles.get(targetProfileId);
  if (options.mode === 'replaceCurrent' && !targetProfile) return fail('NOT_FOUND', 'Профиль не найден');

  // имя: при совпадении добавляем суффикс, чтобы не нарушить уникальный индекс
  const existingNames = new Set((await db.profiles.toArray()).map((profile) => profile.name.toLowerCase()));
  let name = payload.profile?.name?.trim() || 'Восстановленный профиль';
  if (options.mode === 'newProfile' && existingNames.has(name.toLowerCase())) name = `${name} (копия)`;

  const tables = PROFILE_TABLES.map((tableName) => db.table(tableName));

  try {
    return await db.transaction('rw', [...tables, db.profiles, db.media, db.backupMetadata], async () => {
      if (options.mode === 'replaceCurrent') {
        for (const table of tables) {
          const keys = await table.where('profileId').equals(targetProfileId).primaryKeys();
          if (keys.length > 0) await table.bulkDelete(keys);
        }
        const mediaKeys = await db.media.where('profileId').equals(targetProfileId).primaryKeys();
        if (mediaKeys.length > 0) await db.media.bulkDelete(mediaKeys);
      }

      const now = Date.now();
      const profileRow: UserProfile = {
        id: targetProfileId,
        name,
        role: payload.profile?.role ?? 'owner',
        pinHash: null,
        pinSalt: null,
        color: payload.profile?.color ?? '#e8b4b8',
        emoji: payload.profile?.emoji ?? '🎂',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };

      if (options.mode === 'replaceCurrent' && targetProfile) {
        await db.profiles.put({
          ...targetProfile,
          role: profileRow.role,
          color: profileRow.color,
          emoji: profileRow.emoji,
          updatedAt: now,
        });
      } else {
        await db.profiles.add(profileRow);
      }

      const counts: Record<string, number> = {};

      // При восстановлении в НОВЫЙ профиль пересоздаём идентификаторы:
      // иначе bulkPut перезаписал бы записи исходного профиля (тот же primary key).
      const remapIds = options.mode === 'newProfile';
      const idMap = new Map<string, string>();
      if (remapIds) {
        for (const rows of Object.values(payload.tables)) {
          for (const row of rows) {
            if (typeof row.id === 'string') idMap.set(row.id, newId());
          }
        }
        for (const entry of payload.media) idMap.set(entry.id, newId());
      }

      const mapRow = (row: Record<string, unknown>): Record<string, unknown> => {
        const next: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(row)) {
          next[key] = remapIds && typeof value === 'string' && idMap.has(value) ? idMap.get(value) : value;
        }
        next.profileId = targetProfileId;
        return next;
      };

      for (const [tableName, rows] of Object.entries(payload.tables)) {
        if (!PROFILE_TABLES.includes(tableName as (typeof PROFILE_TABLES)[number])) continue;
        if (!Array.isArray(rows) || rows.length === 0) {
          counts[tableName] = 0;
          continue;
        }

        const scoped = rows.map((row) => {
          const mapped = mapRow(row);
          // ключ идемпотентности уникален в базе — пересоздаём, иначе конфликт между профилями
          if (tableName === 'operations' && remapIds) {
            mapped.key = `${String(row.type ?? 'op')}:${targetProfileId}:${newId()}`;
          }
          return mapped;
        });

        await db.table(tableName).bulkPut(scoped);
        counts[tableName] = scoped.length;
      }

      if (payload.media.length > 0) {
        const mediaRows: Media[] = payload.media.map((entry) => ({
          id: idMap.get(entry.id) ?? entry.id,
          profileId: targetProfileId,
          blob: base64ToBlob(entry.dataBase64, entry.mime),
          mime: entry.mime,
          width: entry.width,
          height: entry.height,
          sizeBytes: entry.sizeBytes,
          thumbBlobId: entry.thumbBlobId ? (idMap.get(entry.thumbBlobId) ?? entry.thumbBlobId) : null,
          createdAt: entry.createdAt,
          deletedAt: entry.deletedAt,
        }));
        await db.media.bulkPut(mediaRows);
      }

      await db.backupMetadata.add({
        id: newId(),
        profileId: targetProfileId,
        createdAt: now,
        updatedAt: now,
        rev: 1,
        deletedAt: null,
        format: BACKUP_FORMAT,
        schemaVersion: payload.schemaVersion,
        sizeBytes: new Blob([json]).size,
        checksum: payload.checksum,
        countsJson: JSON.stringify(counts),
        fileName: 'импорт',
        kind: 'manual',
      } as BackupMetadata);

      emitDataChanged();
      return ok({ profileId: targetProfileId, counts, warnings });
    });
  } catch (error) {
    return fail('BACKUP_RESTORE_FAILED', 'Не удалось восстановить данные, изменения отменены', error);
  }
}

/* ------------------------------ авто-снимки ----------------------------- */

/**
 * Снимок перед обновлением приложения: если версия приложения изменилась,
 * сохраняем копию данных в `backupSnapshots` (данные не удаляются и не меняются).
 */
export async function ensureSafetySnapshot(profileId: Id): Promise<Result<{ created: boolean; snapshotId: Id | null }>> {
  const db = getDb();
  const meta = await db.meta.get('schema');
  const previousVersion = meta?.appVersion ?? '';

  if (previousVersion === APP_VERSION) return ok({ created: false, snapshotId: null });

  const backup = await createBackup(profileId, { includePhotos: true });
  if (!backup.ok) return fail(backup.code, backup.message);

  const snapshot: BackupSnapshot = {
    id: newId(),
    profileId,
    createdAt: Date.now(),
    appVersion: previousVersion || 'unknown',
    schemaVersion: SCHEMA_VERSION,
    payload: backup.data.json,
    sizeBytes: new Blob([backup.data.json]).size,
  };

  await db.backupSnapshots.add(snapshot);
  await db.meta.put({
    key: 'schema',
    schemaVersion: SCHEMA_VERSION,
    appVersion: APP_VERSION,
    installedAt: meta?.installedAt ?? Date.now(),
  });

  return ok({ created: true, snapshotId: snapshot.id });
}

export async function listSnapshots(profileId: Id): Promise<BackupSnapshot[]> {
  const rows = await getDb().backupSnapshots.where('profileId').equals(profileId).toArray();
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}

export async function restoreSnapshot(profileId: Id, snapshotId: Id): Promise<Result<ImportResult>> {
  const snapshot = await getDb().backupSnapshots.get(snapshotId);
  if (!snapshot || snapshot.profileId !== profileId) return fail('NOT_FOUND', 'Снимок не найден');
  return importBackup(snapshot.payload, { mode: 'replaceCurrent', profileId });
}

export async function listBackups(profileId: Id): Promise<BackupMetadata[]> {
  const rows = await getDb().backupMetadata.where('profileId').equals(profileId).toArray();
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}

export async function pruneSnapshots(profileId: Id, keep = 3): Promise<Result<{ removed: number }>> {
  const snapshots = await listSnapshots(profileId);
  const extra = snapshots.slice(keep);
  if (extra.length > 0) {
    await getDb().backupSnapshots.bulkDelete(extra.map((snapshot) => snapshot.id));
    emitDataChanged();
  }
  return ok({ removed: extra.length });
}

export async function lastBackupAgeDays(profileId: Id): Promise<number | null> {
  const backups = await listBackups(profileId);
  if (backups.length === 0) return null;
  const newest = backups[0];
  if (!newest) return null;
  return Math.floor((Date.now() - newest.createdAt) / 86_400_000);
}
