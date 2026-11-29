import type { Id, IntegrityIssue, IntegrityReport, MilliQty, Result } from '@/domain/types';
import { ok } from '@/domain/types';
import { mulRatioCents } from '@/domain/money';
import { getDb } from './db-context';

/**
 * IntegrityService: проверка и починка локальной базы.
 * Остаток продукта — кеш; истина — журнал движений. Здесь они сверяются.
 */

export async function checkIntegrity(profileId: Id): Promise<Result<IntegrityReport>> {
  const db = getDb();
  const checkedAt = Date.now();
  const issues: IntegrityIssue[] = [];

  const [products, movements, recipes, recipeItems, orders, orderItems, orderMaterials, photos, media] = await Promise.all([
    db.products.where('profileId').equals(profileId).toArray(),
    db.inventoryMovements.where('profileId').equals(profileId).toArray(),
    db.recipes.where('profileId').equals(profileId).toArray(),
    db.recipeItems.where('profileId').equals(profileId).toArray(),
    db.orders.where('profileId').equals(profileId).toArray(),
    db.orderItems.where('profileId').equals(profileId).toArray(),
    db.orderMaterials.where('profileId').equals(profileId).toArray(),
    db.orderPhotos.where('profileId').equals(profileId).toArray(),
    db.media.where('profileId').equals(profileId).toArray(),
  ]);

  // 1. Кеш остатка против журнала
  const sums = new Map<Id, MilliQty>();
  for (const movement of movements) {
    sums.set(movement.productId, (sums.get(movement.productId) ?? 0) + movement.qtyDeltaMilli);
  }

  for (const product of products) {
    const expected = sums.get(product.id) ?? 0;
    if (product.qtyMilli !== expected) {
      issues.push({
        kind: 'stock_mismatch',
        severity: 'error',
        table: 'products',
        refId: product.id,
        message: `«${product.name}»: остаток ${product.qtyMilli} не совпадает с журналом ${expected}`,
      });
    }
  }

  // 2. Движения без продукта
  const productIds = new Set(products.map((product) => product.id));
  for (const movement of movements) {
    if (!productIds.has(movement.productId)) {
      issues.push({
        kind: 'orphan_movement',
        severity: 'error',
        table: 'inventoryMovements',
        refId: movement.id,
        message: 'Движение ссылается на удалённый продукт',
      });
    }
  }

  // 3. Состав рецептов
  const recipeIds = new Set(recipes.map((recipe) => recipe.id));
  for (const item of recipeItems) {
    if (!recipeIds.has(item.recipeId)) {
      issues.push({
        kind: 'orphan_recipe_item',
        severity: 'error',
        table: 'recipeItems',
        refId: item.id,
        message: 'Строка состава ссылается на удалённый рецепт',
      });
    }
    const exists = item.itemType === 'product' ? productIds.has(item.refId) : recipeIds.has(item.refId);
    if (!exists) {
      issues.push({
        kind: 'broken_reference',
        severity: 'error',
        table: 'recipeItems',
        refId: item.id,
        message: 'В составе есть несуществующий компонент',
      });
    }
  }

  // 4. Заказы
  const orderIds = new Set(orders.map((order) => order.id));
  for (const item of orderItems) {
    if (!orderIds.has(item.orderId)) {
      issues.push({ kind: 'orphan_order_item', severity: 'error', table: 'orderItems', refId: item.id, message: 'Позиция без заказа' });
    }
  }
  for (const material of orderMaterials) {
    if (!orderIds.has(material.orderId)) {
      issues.push({ kind: 'orphan_material', severity: 'error', table: 'orderMaterials', refId: material.id, message: 'Материал без заказа' });
    }
    if (!productIds.has(material.productId)) {
      issues.push({
        kind: 'broken_reference',
        severity: 'warn',
        table: 'orderMaterials',
        refId: material.id,
        message: 'Материал ссылается на удалённый продукт',
      });
    }
    if (material.consumedMilli > material.plannedMilli) {
      issues.push({
        kind: 'consumed_over_plan',
        severity: 'warn',
        table: 'orderMaterials',
        refId: material.id,
        message: 'Израсходовано больше, чем запланировано',
      });
    }
  }

  // 5. Фото и медиа
  const mediaIds = new Set(media.map((entry) => entry.id));
  for (const photo of photos) {
    if (!mediaIds.has(photo.mediaId)) {
      issues.push({ kind: 'photo_without_media', severity: 'error', table: 'orderPhotos', refId: photo.id, message: 'Фото без файла' });
    }
  }
  const referencedMedia = new Set<Id>();
  for (const photo of photos) {
    referencedMedia.add(photo.mediaId);
    const entry = media.find((item) => item.id === photo.mediaId);
    if (entry?.thumbBlobId) referencedMedia.add(entry.thumbBlobId);
  }
  for (const entry of media) {
    if (!referencedMedia.has(entry.id)) {
      issues.push({ kind: 'orphan_media', severity: 'warn', table: 'media', refId: entry.id, message: 'Файл нигде не используется' });
    }
  }

  return ok({ ok: issues.filter((issue) => issue.severity === 'error').length === 0, checkedAt, issues });
}

/** Пересчитывает кеш остатков из журнала движений. */
export async function repairStock(profileId: Id): Promise<Result<{ fixed: number }>> {
  const db = getDb();
  const [products, movements] = await Promise.all([
    db.products.where('profileId').equals(profileId).toArray(),
    db.inventoryMovements.where('profileId').equals(profileId).toArray(),
  ]);

  const sums = new Map<Id, MilliQty>();
  for (const movement of movements) {
    sums.set(movement.productId, (sums.get(movement.productId) ?? 0) + movement.qtyDeltaMilli);
  }

  let fixed = 0;
  await db.transaction('rw', [db.products], async () => {
    for (const product of products) {
      const expected = sums.get(product.id) ?? 0;
      if (product.qtyMilli === expected) continue;
      await db.products.put({ ...product, qtyMilli: expected, updatedAt: Date.now(), rev: product.rev + 1 });
      fixed += 1;
    }
  });

  return ok({ fixed });
}

/** Стоимость склада по средней цене — для сверки с отчётами. */
export async function stockValueFromMovements(profileId: Id): Promise<Result<number>> {
  const db = getDb();
  const products = await db.products.where('profileId').equals(profileId).toArray();
  return ok(
    products.reduce((sum, product) => sum + mulRatioCents(product.avgCostPer1000Cents, product.qtyMilli, 1_000_000), 0),
  );
}
