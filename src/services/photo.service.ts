import type { Id, Media, OrderPhoto, PhotoKind, Result } from '@/domain/types';
import { fail, ok } from '@/domain/types';
import { buildEntity } from '@/db/repositories/base';
import { emitDataChanged } from '@/lib/events';
import { getDb } from './db-context';

/**
 * PhotoService: фото заказов (референс и результат).
 * Оригинал сжимается до 2048 px, превью — 480 px; EXIF (в т.ч. геолокация) не сохраняется,
 * потому что изображение перерисовывается через canvas.
 */

export const MAX_INPUT_BYTES = 12 * 1024 * 1024;
const MAX_SIDE = 2048;
const THUMB_SIDE = 480;

export interface PhotoEntry {
  photo: OrderPhoto;
  url: string;
  thumbUrl: string;
  width: number;
  height: number;
}

interface CompressedImage {
  blob: Blob;
  thumb: Blob;
  width: number;
  height: number;
}

async function decodeImage(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; cleanup: () => void }> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      cleanup: () => bitmap.close(),
    };
  }

  const url = URL.createObjectURL(file);
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error('Не удалось прочитать изображение'));
    image.src = url;
  });
  return {
    source: image,
    width: image.naturalWidth,
    height: image.naturalHeight,
    cleanup: () => URL.revokeObjectURL(url),
  };
}

function drawTo(blobSource: CanvasImageSource, width: number, height: number, maxSide: number): Promise<Blob> {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const context = canvas.getContext('2d');
  if (!context) return Promise.reject(new Error('Canvas недоступен'));

  context.drawImage(blobSource, 0, 0, targetWidth, targetHeight);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Не удалось сжать изображение'))),
      'image/jpeg',
      0.82,
    );
  });
}

export async function compressImage(file: File): Promise<Result<CompressedImage>> {
  if (!file.type.startsWith('image/')) return fail('VALIDATION', 'Это не изображение');
  if (file.size > MAX_INPUT_BYTES) return fail('PHOTO_TOO_LARGE', 'Фото больше 12 МБ — уменьшите его');

  try {
    const decoded = await decodeImage(file);
    try {
      const blob = await drawTo(decoded.source, decoded.width, decoded.height, MAX_SIDE);
      const thumb = await drawTo(decoded.source, decoded.width, decoded.height, THUMB_SIDE);
      const scale = Math.min(1, MAX_SIDE / Math.max(decoded.width, decoded.height));
      return ok({
        blob,
        thumb,
        width: Math.round(decoded.width * scale),
        height: Math.round(decoded.height * scale),
      });
    } finally {
      decoded.cleanup();
    }
  } catch (error) {
    return fail('INTERNAL', 'Не удалось обработать фотографию', error);
  }
}

export async function addPhoto(
  profileId: Id,
  orderId: Id,
  file: File,
  kind: PhotoKind,
  caption = '',
): Promise<Result<OrderPhoto>> {
  const db = getDb();
  const order = await db.orders.get(orderId);
  if (!order || order.profileId !== profileId) return fail('NOT_FOUND', 'Заказ не найден');

  const compressed = await compressImage(file);
  if (!compressed.ok) return compressed;

  const now = Date.now();
  const thumbId = `${now}-thumb-${Math.random().toString(16).slice(2, 8)}`;
  const thumb: Media = {
    id: thumbId,
    profileId,
    blob: compressed.data.thumb,
    mime: 'image/jpeg',
    width: 0,
    height: 0,
    sizeBytes: compressed.data.thumb.size,
    thumbBlobId: null,
    createdAt: now,
    deletedAt: null,
  };

  const original = buildEntity<Media>(profileId, {
    blob: compressed.data.blob,
    mime: 'image/jpeg',
    width: compressed.data.width,
    height: compressed.data.height,
    sizeBytes: compressed.data.blob.size,
    thumbBlobId: thumbId,
  }) as Media;

  const photo = buildEntity<OrderPhoto>(profileId, {
    orderId,
    mediaId: original.id,
    kind,
    caption: caption.trim(),
  }) as OrderPhoto;

  await db.transaction('rw', [db.media, db.orderPhotos], async () => {
    await db.media.add(thumb);
    await db.media.add(original);
    await db.orderPhotos.add(photo);
  });

  emitDataChanged();
  return ok(photo);
}

export async function listPhotos(profileId: Id, orderId: Id): Promise<PhotoEntry[]> {
  const db = getDb();
  const photos = await db.orderPhotos.where('[profileId+orderId]').equals([profileId, orderId]).toArray();
  const entries: PhotoEntry[] = [];

  for (const photo of photos.sort((a, b) => a.createdAt - b.createdAt)) {
    const media = await db.media.get(photo.mediaId);
    if (!media) continue;
    const thumb = media.thumbBlobId ? await db.media.get(media.thumbBlobId) : null;

    entries.push({
      photo,
      url: URL.createObjectURL(media.blob),
      thumbUrl: URL.createObjectURL((thumb ?? media).blob),
      width: media.width,
      height: media.height,
    });
  }

  return entries;
}

export function releasePhotos(entries: PhotoEntry[]): void {
  for (const entry of entries) {
    URL.revokeObjectURL(entry.url);
    URL.revokeObjectURL(entry.thumbUrl);
  }
}

export async function removePhoto(profileId: Id, photoId: Id): Promise<Result<void>> {
  const db = getDb();
  const photo = await db.orderPhotos.get(photoId);
  if (!photo || photo.profileId !== profileId) return fail('NOT_FOUND', 'Фотография не найдена');

  const media = await db.media.get(photo.mediaId);
  const thumbId = media?.thumbBlobId ?? null;

  await db.transaction('rw', [db.media, db.orderPhotos], async () => {
    await db.orderPhotos.delete(photoId);
    await db.media.delete(photo.mediaId);
    if (thumbId) await db.media.delete(thumbId);
  });

  emitDataChanged();
  return ok(undefined);
}

/** Томатная уборка: удаляет медиа без ссылок (после сбоев или прямых удалений). */
export async function vacuumMedia(profileId: Id): Promise<Result<{ removed: number; bytesFreed: number }>> {
  const db = getDb();
  const [media, photos] = await Promise.all([
    db.media.where('profileId').equals(profileId).toArray(),
    db.orderPhotos.where('profileId').equals(profileId).toArray(),
  ]);

  const referenced = new Set<Id>();
  for (const photo of photos) {
    referenced.add(photo.mediaId);
    const item = media.find((entry) => entry.id === photo.mediaId);
    if (item?.thumbBlobId) referenced.add(item.thumbBlobId);
  }

  const orphans = media.filter((entry) => !referenced.has(entry.id));
  let bytesFreed = 0;
  for (const orphan of orphans) bytesFreed += orphan.sizeBytes;

  if (orphans.length > 0) {
    await db.media.bulkDelete(orphans.map((entry) => entry.id));
    emitDataChanged();
  }

  return ok({ removed: orphans.length, bytesFreed });
}
