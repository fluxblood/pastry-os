import { mulRatioCents } from '@/domain/money';
import type {
  Cents,
  DeficitLine,
  DeficitReport,
  Id,
  InventoryMovement,
  MilliQty,
  MovementType,
  Product,
  RefType,
  Result,
  WriteOffReason,
} from '@/domain/types';
import { fail, ok } from '@/domain/types';
import { buildEntity, touchEntity } from '@/db/repositories/base';
import { newIdempotencyKey } from '@/lib/id';
import { getDb } from './db-context';
import { logChange, withIdempotency } from './operations';

/**
 * InventoryService — единственный писатель склада.
 * Остаток продукта — кеш журнала движений; любое движение проверяет
 * qtyBefore + delta === qtyAfter и пишется вместе с обновлением кеша.
 */

export interface MovementDraft {
  productId: Id;
  type: MovementType;
  qtyDeltaMilli: MilliQty;
  refType: RefType;
  refId: Id | null;
  idempotencyKey: string;
  /** Себестоимость на момент движения (по умолчанию — средняя по продукту). */
  unitCostPer1000Cents?: Cents;
  allowNegative?: boolean;
  note?: string;
}

/** Низкоуровневое движение. Вызывать только внутри уже открытой транзакции. */
export async function applyMovementTx(profileId: Id, draft: MovementDraft): Promise<Result<InventoryMovement>> {
  const db = getDb();
  const product = await db.products.get(draft.productId);
  if (!product) return fail('NOT_FOUND', 'Продукт не найден');
  if (product.profileId !== profileId) return fail('PROFILE_MISMATCH', 'Продукт принадлежит другому профилю');
  if (product.deletedAt !== null) return fail('NOT_FOUND', 'Продукт удалён');

  if (draft.qtyDeltaMilli === 0) return fail('VALIDATION', 'Изменение количества не может быть нулевым');

  const qtyBefore = product.qtyMilli;
  const qtyAfter = qtyBefore + draft.qtyDeltaMilli;
  if (qtyAfter < 0 && draft.allowNegative !== true) {
    return fail('INSUFFICIENT_STOCK', `Недостаточно «${product.name}» на складе`, {
      productId: product.id,
      name: product.name,
      availableMilli: qtyBefore,
      requestedMilli: Math.abs(draft.qtyDeltaMilli),
    });
  }

  const rate = draft.unitCostPer1000Cents ?? product.avgCostPer1000Cents;
  const movement = buildEntity<InventoryMovement>(profileId, {
    productId: product.id,
    type: draft.type,
    qtyDeltaMilli: draft.qtyDeltaMilli,
    qtyBefore,
    qtyAfter,
    unitCostPer1000Cents: rate,
    valueCents: mulRatioCents(rate, draft.qtyDeltaMilli, 1_000_000),
    refType: draft.refType,
    refId: draft.refId,
    idempotencyKey: draft.idempotencyKey,
    note: draft.note ?? '',
  });

  try {
    await db.inventoryMovements.add(movement);
  } catch (error) {
    if (error instanceof Error && /constraint|unique/i.test(error.name + error.message)) {
      return fail('IDEMPOTENT_REPLAY', 'Это движение уже проведено', error);
    }
    throw error;
  }

  const updated = touchEntity(product, { qtyMilli: qtyAfter });
  await db.products.put(updated);
  await logChange(db, profileId, 'products', product.id, 'update', updated.rev);

  return ok(movement);
}

async function findMovement(profileId: Id, id: Id): Promise<Result<InventoryMovement>> {
  const movement = await getDb().inventoryMovements.get(id);
  if (!movement) return fail('NOT_FOUND', 'Движение не найдено');
  if (movement.profileId !== profileId) return fail('PROFILE_MISMATCH', 'Движение принадлежит другому профилю');
  return ok(movement);
}

export interface WriteOffInput {
  productId: Id;
  qtyMilli: MilliQty;
  reason: WriteOffReason;
  note?: string;
}

export async function writeOff(profileId: Id, input: WriteOffInput, idempotencyKey?: string): Promise<Result<InventoryMovement>> {
  if (input.qtyMilli <= 0) return fail('VALIDATION', 'Количество должно быть больше нуля');
  const db = getDb();
  const key = idempotencyKey ?? newIdempotencyKey('write-off', profileId);

  return withIdempotency(
    db,
    {
      profileId,
      key,
      type: 'inventory.writeOff',
      tables: [db.products, db.inventoryMovements],
      replay: (refId) => findMovement(profileId, refId),
    },
    async () => {
      const result = await applyMovementTx(profileId, {
        productId: input.productId,
        type: 'write_off',
        qtyDeltaMilli: -input.qtyMilli,
        refType: 'manual',
        refId: null,
        idempotencyKey: key,
        note: `Списание: ${input.reason}${input.note ? ` — ${input.note}` : ''}`,
      });
      if (!result.ok) return result;
      return ok({ value: result.data, refId: result.data.id });
    },
  );
}

export interface AdjustInput {
  productId: Id;
  newQtyMilli: MilliQty;
  reason: string;
}

/** Корректировка остатка до фактического значения (инвентаризация). */
export async function adjust(profileId: Id, input: AdjustInput, idempotencyKey?: string): Promise<Result<InventoryMovement>> {
  if (input.newQtyMilli < 0) return fail('VALIDATION', 'Остаток не может быть отрицательным');
  const db = getDb();
  const key = idempotencyKey ?? newIdempotencyKey('adjust', profileId);

  return withIdempotency(
    db,
    {
      profileId,
      key,
      type: 'inventory.adjust',
      tables: [db.products, db.inventoryMovements],
      replay: (refId) => findMovement(profileId, refId),
    },
    async () => {
      const product = await db.products.get(input.productId);
      if (!product) return fail('NOT_FOUND', 'Продукт не найден');
      if (product.profileId !== profileId) return fail('PROFILE_MISMATCH', 'Продукт принадлежит другому профилю');

      const delta = input.newQtyMilli - product.qtyMilli;
      if (delta === 0) return fail('VALIDATION', 'Остаток уже равен указанному');

      const result = await applyMovementTx(profileId, {
        productId: input.productId,
        type: delta > 0 ? 'adjust_in' : 'adjust_out',
        qtyDeltaMilli: delta,
        refType: 'manual',
        refId: null,
        idempotencyKey: key,
        allowNegative: delta < 0,
        note: input.reason,
      });
      if (!result.ok) return result;
      return ok({ value: result.data, refId: result.data.id });
    },
  );
}

export interface AvailabilityRequest {
  productId: Id;
  qtyMilli: MilliQty;
}

/**
 * Проверка наличия: сколько нужно, сколько доступно (остаток минус резерв),
 * каков дефицит и во сколько он обойдётся по средней цене.
 */
export async function checkAvailability(profileId: Id, requirements: AvailabilityRequest[]): Promise<Result<DeficitReport>> {
  const db = getDb();
  const ids = [...new Set(requirements.map((item) => item.productId))];
  const products = await db.products.bulkGet(ids);

  const byId = new Map<Id, Product>();
  for (const product of products) {
    if (product && product.profileId === profileId) byId.set(product.id, product);
  }

  const aggregated = new Map<Id, MilliQty>();
  for (const item of requirements) {
    aggregated.set(item.productId, (aggregated.get(item.productId) ?? 0) + item.qtyMilli);
  }

  const lines: DeficitLine[] = [];
  let totalShortageCostCents = 0;

  for (const [productId, needMilli] of aggregated) {
    const product = byId.get(productId);
    if (!product) return fail('NOT_FOUND', 'В расчёте есть неизвестный продукт');

    const availableMilli = product.qtyMilli - product.reservedMilli;
    if (needMilli <= availableMilli) continue;

    const shortageMilli = needMilli - availableMilli;
    const shortageCostCents = mulRatioCents(product.avgCostPer1000Cents, shortageMilli, 1_000_000);
    totalShortageCostCents += shortageCostCents;

    lines.push({
      productId,
      name: product.name,
      needMilli,
      availableMilli,
      shortageMilli,
      unit: product.baseUnit,
      shortageCostCents,
      suggestedSupplierId: product.supplierId,
    });
  }

  lines.sort((a, b) => b.shortageCostCents - a.shortageCostCents);

  return ok({ sufficient: lines.length === 0, lines, totalShortageCostCents });
}

export interface MovementFilter {
  productId?: Id;
  type?: MovementType;
  from?: number;
  to?: number;
  limit?: number;
}

export async function listMovements(profileId: Id, filter: MovementFilter = {}): Promise<InventoryMovement[]> {
  const db = getDb();
  const rows = filter.productId
    ? await db.inventoryMovements.where('[profileId+productId+createdAt]').between([profileId, filter.productId, 0], [profileId, filter.productId, Number.MAX_SAFE_INTEGER]).toArray()
    : await db.inventoryMovements.where('profileId').equals(profileId).toArray();

  const filtered = rows.filter((movement) => {
    if (movement.deletedAt !== null) return false;
    if (filter.type && movement.type !== filter.type) return false;
    if (filter.from !== undefined && movement.createdAt < filter.from) return false;
    if (filter.to !== undefined && movement.createdAt > filter.to) return false;
    return true;
  });

  filtered.sort((a, b) => b.createdAt - a.createdAt);
  return filter.limit ? filtered.slice(0, filter.limit) : filtered;
}

export interface StockValue {
  costCents: Cents;
  itemsBelowPar: number;
  totalPositions: number;
}

export async function stockValue(profileId: Id): Promise<StockValue> {
  const db = getDb();
  const products = await db.products.where('profileId').equals(profileId).toArray();
  const alive = products.filter((product) => product.deletedAt === null && !product.isArchived);

  return {
    costCents: alive.reduce((sum, product) => sum + mulRatioCents(product.avgCostPer1000Cents, product.qtyMilli, 1_000_000), 0),
    itemsBelowPar: alive.filter((product) => product.minQtyMilli > 0 && product.qtyMilli < product.minQtyMilli).length,
    totalPositions: alive.length,
  };
}
