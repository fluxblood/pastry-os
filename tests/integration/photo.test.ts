import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PastryDb } from '@/db/db';
import { setActiveDb } from '@/services/db-context';
import * as photo from '@/services/photo.service';
import type { Id } from '@/domain/types';

let testDb: PastryDb;
const profileId: Id = 'profile-photo';

beforeEach(async () => {
  testDb = new PastryDb(`ph-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  setActiveDb(testDb);
  await testDb.open();
});

afterEach(async () => {
  await testDb.delete();
});

describe('фотографии: защита от некорректного ввода', () => {
  it('отклоняет файл, который не является изображением', async () => {
    const file = new File(['просто текст'], 'note.txt', { type: 'text/plain' });
    const result = await photo.compressImage(file);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('VALIDATION');
  });

  it('отклоняет слишком большой файл до обработки', async () => {
    const big = new Uint8Array(photo.MAX_INPUT_BYTES + 1024);
    const file = new File([big], 'huge.jpg', { type: 'image/jpeg' });
    const result = await photo.compressImage(file);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('PHOTO_TOO_LARGE');
  });

  it('не добавляет фото к несуществующему заказу', async () => {
    const file = new File(['x'], 'photo.jpg', { type: 'image/jpeg' });
    const result = await photo.addPhoto(profileId, 'нет-такого-заказа', file, 'result');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('NOT_FOUND');
  });

  it('возвращает пустой список для заказа без фотографий', async () => {
    const entries = await photo.listPhotos(profileId, 'нет-заказа');
    expect(entries).toEqual([]);
  });

  it('удаление несуществующего фото даёт NOT_FOUND', async () => {
    const result = await photo.removePhoto(profileId, 'нет-фото');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('NOT_FOUND');
  });

  it('убирает медиа без ссылок из фотографий заказов', async () => {
    await testDb.media.add({
      id: 'orphan-media',
      profileId,
      blob: new Blob(['data'], { type: 'image/jpeg' }),
      mime: 'image/jpeg',
      width: 10,
      height: 10,
      sizeBytes: 4,
      thumbBlobId: null,
      createdAt: Date.now(),
      deletedAt: null,
    });

    const result = await photo.vacuumMedia(profileId);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.removed).toBe(1);
    expect(result.data.bytesFreed).toBe(4);
    expect(await testDb.media.count()).toBe(0);
  });
});
