import { mulRatioCents } from '@/domain/money';
import type { Cents, Id, MilliQty, PaymentMethod, PriceHistory, Product, Purchase, PurchaseItem, Result } from '@/domain/types';
import { fail, ok } from '@/domain/types';
import { buildEntity, listScoped, touchEntity } from '@/db/repositories/base';
import { newIdempotencyKey } from '@/lib/id';
import { emitDataChanged } from '@/lib/events';
import { getDb } from './db-context';
import { applyMovementTx } from './inventory.service';
import { logChange, withIdempotency } from './operations';

/**
 * Закупки: приход товара, пересчёт скользящей средней себестоимости,
 * история цен, обратные движения при отмене.
 */

export interface PurchaseLineInput {
  productId: Id;
  qtyMilli: MilliQty;
  /** Цена за 1000 базовых единиц, копейки. */
  pricePer1000Cents: Cents;
  /** Доля техпотерь при приёмке, % (списывается отдельным движением). */
  lossPercent?: number;
}

export interface PurchaseInput {
  supplierId: Id | null;
  purchasedAt: number;
  paymentMethod: PaymentMethod;
  paidCents: Cents;
  note?: string;
  lines: PurchaseLineInput[];
}

export interface PurchaseWithItems {
  purchase: Purchase;
  items: PurchaseItem[];
}

function monthKey(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}${`${date.getMonth() + 1}`.padStart(2, '0')}`;
}

async function nextPurchaseNumber(profileId: Id, purchasedAt: number): Promise<string> {
  const db = getDb();
  const purchases = await listScoped(db.purchases, profileId);
  const prefix = `P-${monthKey(purchasedAt)}`;
  const count = purchases.filter((purchase) => purchase.number.startsWith(prefix)).length + 1;
  return `${prefix}-${`${count}`.padStart(2, '0')}`;
}

export async function createPurchase(
  profileId: Id,
  input: PurchaseInput,
  idempotencyKey?: string,
): Promise<Result<Purchase>> {
  const db = getDb();
  const key = idempotencyKey ?? newIdempotencyKey('purchase', profileId);

  if (input.lines.length === 0) return fail('VALIDATION', 'Добавьте хотя бы один продукт');
  if (input.lines.some((line) => line.qtyMilli <= 0)) return fail('VALIDATION', 'Количество должно быть больше нуля');
  if (input.lines.some((line) => line.pricePer1000Cents < 0)) return fail('VALIDATION', 'Цена не может быть отрицательной');

  return withIdempotency(
    db,
    {
      profileId,
      key,
      type: 'purchase.create',
      tables: [db.purchases, db.purchaseItems, db.products, db.inventoryMovements, db.priceHistory],
      replay: async (refId) => {
        const purchase = await db.purchases.get(refId);
        if (!purchase) return fail('NOT_FOUND', 'Закупка не найдена');
        return ok(purchase);
      },
    },
    async () => {
      const recordCounts = new Map<Id, number>();
      let totalCents = 0;
      for (const line of input.lines) {
        const lineTotal = mulRatioCents(line.pricePer1000Cents, line.qtyMilli, 1_000_000);
        totalCents += lineTotal;
        recordCounts.set(line.productId, (recordCounts.get(line.productId) ?? 0) + 1);
      }

      const paidCents = Math.min(Math.max(0, input.paidCents), totalCents);
      const purchase = buildEntity<Purchase>(profileId, {
        supplierId: input.supplierId,
        number: await nextPurchaseNumber(profileId, input.purchasedAt),
        purchasedAt: input.purchasedAt,
        totalCents,
        paidCents,
        paymentMethod: input.paymentMethod,
        note: input.note?.trim() ?? '',
        status: 'received',
      }) as Purchase;

      await db.purchases.add(purchase);

      for (const [index, line] of input.lines.entries()) {
        const product = await db.products.get(line.productId);
        if (!product) return fail('NOT_FOUND', 'Продукт из закупки не найден');
        if (product.profileId !== profileId) return fail('PROFILE_MISMATCH', 'Продукт принадлежит другому профилю');

        const lossPercent = Math.min(Math.max(line.lossPercent ?? 0, 0), 90);
        const lossQty = Math.round((line.qtyMilli * lossPercent) / 100);
        const usableQty = line.qtyMilli - lossQty;
        if (usableQty <= 0) return fail('VALIDATION', 'Техпотери не могут быть 100 %');

        const lineTotalCents = mulRatioCents(line.pricePer1000Cents, line.qtyMilli, 1_000_000);

        const item = buildEntity<PurchaseItem>(profileId, {
          purchaseId: purchase.id,
          productId: product.id,
          qtyMilli: line.qtyMilli,
          packCount: product.packSizeMilli > 0 ? line.qtyMilli / product.packSizeMilli : null,
          pricePer1000Cents: line.pricePer1000Cents,
          totalCents: lineTotalCents,
          lossPercent,
        }) as PurchaseItem;
        await db.purchaseItems.add(item);

        const movement = await applyMovementTx(profileId, {
          productId: product.id,
          type: 'purchase_in',
          qtyDeltaMilli: line.qtyMilli,
          refType: 'purchase',
          refId: purchase.id,
          idempotencyKey: `${key}:in:${product.id}:${index}`,
          unitCostPer1000Cents: line.pricePer1000Cents,
          note: `Закупка ${purchase.number}`,
        });
        if (!movement.ok) return movement;

        if (lossQty > 0) {
          const loss = await applyMovementTx(profileId, {
            productId: product.id,
            type: 'write_off',
            qtyDeltaMilli: -lossQty,
            refType: 'purchase',
            refId: purchase.id,
            idempotencyKey: `${key}:loss:${product.id}:${index}`,
            unitCostPer1000Cents: line.pricePer1000Cents,
            note: `Техпотери при приёмке ${lossPercent}%`,
          });
          if (!loss.ok) return loss;
        }

        const fresh = await db.products.get(product.id);
        if (!fresh) return fail('NOT_FOUND', 'Продукт исчез во время закупки');

        const previousAvg = product.avgCostPer1000Cents;
        // средняя считается по полезному количеству: потери увеличивают цену грамма
        const nextAvg = movingAverage(product.qtyMilli, previousAvg, usableQty, line.pricePer1000Cents);

        const updated: Product = {
          ...fresh,
          avgCostPer1000Cents: nextAvg,
          lastPurchasePricePer1000Cents: line.pricePer1000Cents,
          updatedAt: Date.now(),
          rev: fresh.rev + 1,
        };
        await db.products.put(updated);

        if (nextAvg !== previousAvg && previousAvg > 0) {
          const history = buildEntity<PriceHistory>(profileId, {
            entityType: 'product',
            entityId: product.id,
            oldPer1000Cents: previousAvg,
            newPer1000Cents: nextAvg,
            reason: 'purchase',
            refId: purchase.id,
            changedAt: Date.now(),
          }) as PriceHistory;
          await db.priceHistory.add(history);
        }

        await logChange(db, profileId, 'products', product.id, 'update', updated.rev);
      }

      emitDataChanged();
      return ok({ value: purchase, refId: purchase.id });
    },
  );
}

/** Скользящая средняя: (остаток × старая средняя + приход × цена) / новый остаток. */
export function movingAverage(
  qtyBefore: MilliQty,
  avgBeforeCents: Cents,
  qtyIn: MilliQty,
  pricePer1000Cents: Cents,
): Cents {
  const qtyAfter = qtyBefore + qtyIn;
  if (qtyAfter <= 0) return pricePer1000Cents;
  if (qtyBefore <= 0) return pricePer1000Cents;
  const numerator = BigInt(Math.trunc(qtyBefore)) * BigInt(Math.trunc(avgBeforeCents)) + BigInt(Math.trunc(qtyIn)) * BigInt(Math.trunc(pricePer1000Cents));
  const denominator = BigInt(Math.trunc(qtyAfter));
  const q = numerator / denominator;
  const r = numerator % denominator;
  return Number(r * 2n >= denominator ? q + 1n : q);
}

export async function cancelPurchase(
  profileId: Id,
  purchaseId: Id,
  idempotencyKey?: string,
): Promise<Result<Purchase>> {
  const db = getDb();
  const key = idempotencyKey ?? newIdempotencyKey('purchase-cancel', profileId);

  return withIdempotency(
    db,
    {
      profileId,
      key,
      type: 'purchase.cancel',
      tables: [db.purchases, db.purchaseItems, db.products, db.inventoryMovements],
      replay: async (refId) => {
        const purchase = await db.purchases.get(refId);
        if (!purchase) return fail('NOT_FOUND', 'Закупка не найдена');
        return ok(purchase);
      },
    },
    async () => {
      const purchase = await db.purchases.get(purchaseId);
      if (!purchase || purchase.profileId !== profileId) return fail('NOT_FOUND', 'Закупка не найдена');
      if (purchase.status === 'cancelled') return fail('IMMUTABLE', 'Закупка уже отменена');

      const items = await db.purchaseItems.where('[profileId+purchaseId]').equals([profileId, purchaseId]).toArray();

      for (const [index, item] of items.entries()) {
        const lossQty = Math.round((item.qtyMilli * item.lossPercent) / 100);
        const usableQty = item.qtyMilli - lossQty;

        const result = await applyMovementTx(profileId, {
          productId: item.productId,
          type: 'adjust_out',
          qtyDeltaMilli: -usableQty,
          refType: 'purchase',
          refId: purchaseId,
          idempotencyKey: `${key}:out:${item.productId}:${index}`,
          unitCostPer1000Cents: item.pricePer1000Cents,
          note: `Отмена закупки ${purchase.number}`,
        });
        if (!result.ok) {
          return fail('INSUFFICIENT_STOCK', `Нельзя отменить: «${productLabel(items, item.productId)}» уже израсходован`, result.details);
        }
      }

      const updated = touchEntity(purchase, { status: 'cancelled' });
      await db.purchases.put(updated);
      emitDataChanged();
      return ok({ value: updated, refId: updated.id });
    },
  );
}

function productLabel(_items: PurchaseItem[], productId: Id): string {
  return productId.slice(0, 8);
}

export async function listPurchases(
  profileId: Id,
  filter?: { from?: number; to?: number; supplierId?: Id },
): Promise<Purchase[]> {
  const rows = await listScoped(getDb().purchases, profileId);
  return rows
    .filter((purchase) => {
      if (filter?.from !== undefined && purchase.purchasedAt < filter.from) return false;
      if (filter?.to !== undefined && purchase.purchasedAt > filter.to) return false;
      if (filter?.supplierId && purchase.supplierId !== filter.supplierId) return false;
      return true;
    })
    .sort((a, b) => b.purchasedAt - a.purchasedAt);
}

export async function getPurchase(profileId: Id, purchaseId: Id): Promise<Result<PurchaseWithItems>> {
  const db = getDb();
  const purchase = await db.purchases.get(purchaseId);
  if (!purchase || purchase.deletedAt !== null) return fail('NOT_FOUND', 'Закупка не найдена');
  if (purchase.profileId !== profileId) return fail('PROFILE_MISMATCH', 'Закупка принадлежит другому профилю');
  const items = await db.purchaseItems.where('[profileId+purchaseId]').equals([profileId, purchaseId]).toArray();
  return ok({ purchase, items });
}
