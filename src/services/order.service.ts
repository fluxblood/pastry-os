import { mulRatioCents } from '@/domain/money';
import { normalizeWeightMilli } from '@/domain/quantity';
import type {
  CalendarDay,
  Cents,
  DeficitReport,
  Id,
  MilliQty,
  Order,
  OrderChannel,
  OrderItem,
  OrderMaterial,
  OrderStatus,
  Payment,
  Product,
  Result,
  Settings,
} from '@/domain/types';
import { fail, ok } from '@/domain/types';
import { appendHistory, assertTransition, isLocked, ORDER_STATUS_LABELS } from '@/domain/order-machine';
import { explodeRecipe, type ExplodeResult } from '@/domain/recipe-graph';
import { buildEntity, listScoped, touchEntity } from '@/db/repositories/base';
import { newIdempotencyKey } from '@/lib/id';
import { emitDataChanged } from '@/lib/events';
import { fromDateKey, toDateKey } from '@/lib/date';
import { getDb } from './db-context';
import { loadRecipeGraph } from './costing.service';
import { applyMovementTx } from './inventory.service';
import { checkAvailability } from './inventory.service';
import { calcConstructorPrice, getCake } from './cake.service';
import { getSettings } from './settings.service';
import { recalcClientStats } from './client.service';
import { logChange, withIdempotency } from './operations';

/**
 * OrderService: единственный путь создания и изменения заказа.
 * Материалы списываются только через InventoryService, изменения веса проводятся
 * дельтой, отмена возвращает только неиспользованное.
 */

export interface DesignSelection {
  fillingIds?: Id[];
  decorationIds?: Id[];
  inscription?: string;
  tiers?: number;
}

export interface OrderItemDraft {
  cakeId?: Id | null;
  recipeId?: Id | null;
  weightMilli: MilliQty;
  qty?: number;
  /** Ручная цена за штуку; если не задана — считается автоматически. */
  unitPriceCents?: Cents | null;
  design?: DesignSelection;
}

export interface OrderDraft {
  clientId?: Id | null;
  deliverAt: number;
  channel?: OrderChannel;
  note?: string;
  discountCents?: Cents;
  prepaymentCents?: Cents;
  items: OrderItemDraft[];
  /** Подтверждение пользователя при дефиците продуктов. */
  confirmDeficit?: boolean;
}

export interface PreparedItem {
  itemType: 'cake' | 'custom';
  cakeId: Id | null;
  recipeId: Id;
  recipeName: string;
  weightMilli: MilliQty;
  qty: number;
  unitPriceCents: Cents;
  costCents: Cents;
  laborCents: Cents;
  designJson: string;
  snapshotJson: string;
  requirements: Array<{ productId: Id; qtyMilli: MilliQty }>;
  scale: number;
}

export interface OrderPreview {
  items: PreparedItem[];
  requirements: Array<{ productId: Id; name: string; qtyMilli: MilliQty; availableMilli: MilliQty; unit: Product['baseUnit'] }>;
  deficit: DeficitReport;
  weightMilli: MilliQty;
  priceCents: Cents;
  discountCents: Cents;
  costCents: Cents;
  laborCents: Cents;
  prepaymentCents: Cents;
  dueCents: Cents;
  marginBp: number;
}

interface PreparedOrder {
  preview: OrderPreview;
  settings: Settings;
}

function laborCentsFor(recipeLaborMinutes: number, scale: number, settings: Settings, scalesWithWeight: boolean): Cents {
  const effectiveScale = scalesWithWeight ? scale : 1;
  return mulRatioCents(settings.laborRatePerHourCents, Math.round(recipeLaborMinutes * 60 * effectiveScale), 3600);
}

/** Готовит расчёт заказа без записи в базу: состав, дефицит, себестоимость, цена. */
export async function prepareOrder(profileId: Id, draft: OrderDraft): Promise<Result<PreparedOrder>> {
  if (!draft.items || draft.items.length === 0) return fail('VALIDATION', 'Добавьте хотя бы один торт');

  const settings = await getSettings(profileId);
  const graph = await loadRecipeGraph(profileId);

  const items: PreparedItem[] = [];
  const requirements = new Map<Id, MilliQty>();
  let priceCents = 0;
  let costCents = 0;
  let laborCents = 0;
  let weightMilli = 0;

  for (const draftItem of draft.items) {
    const qty = Math.max(1, Math.round(draftItem.qty ?? 1));
    let recipeId = draftItem.recipeId ?? null;
    let weight = draftItem.weightMilli;
    let computedPrice: Cents | null = null;

    if (draftItem.cakeId) {
      const cakeResult = await getCake(profileId, draftItem.cakeId);
      if (!cakeResult.ok) return fail(cakeResult.code, cakeResult.message);
      const cake = cakeResult.data;
      recipeId = cake.recipeId;

      const priceResult = await calcConstructorPrice(profileId, {
        cakeId: cake.id,
        weightMilli: draftItem.weightMilli,
        fillingIds: draftItem.design?.fillingIds,
        decorationIds: draftItem.design?.decorationIds,
        tiers: draftItem.design?.tiers,
      });
      if (!priceResult.ok) return fail(priceResult.code, priceResult.message);
      computedPrice = priceResult.data.priceCents;
      weight = priceResult.data.weightMilli;
    } else if (recipeId) {
      const recipe = graph.recipes.get(recipeId);
      if (!recipe) return fail('NOT_FOUND', 'Рецепт не найден');
      weight = normalizeWeightMilli(weight, {
        minMilli: 1_000,
        stepMilli: 1_000,
        maxMilli: 0,
      });
    } else {
      return fail('VALIDATION', 'В позиции заказа нет торта или рецепта');
    }

    const recipe = graph.recipes.get(recipeId);
    if (!recipe) return fail('NOT_FOUND', 'Рецепт не найден');
    if (recipe.isArchived) return fail('IMMUTABLE', `Рецепт «${recipe.name}» в архиве`);

    const explosion = explodeRecipe(recipeId, graph, { targetWeightMilli: weight });
    if (!explosion.ok) return fail(explosion.code, explosion.message);

    const materialsCents = explosion.data.leaves.reduce((sum, leaf) => sum + leaf.costCents, 0);
    const itemLabor = laborCentsFor(recipe.laborMinutes, explosion.data.scale, settings, settings.laborScalesWithWeight);
    const unitCost = materialsCents + itemLabor;

    const price = draftItem.unitPriceCents ?? computedPrice ?? unitCost + mulRatioCents(unitCost, settings.defaultMarkupBp, 10_000);

    const itemRequirements = explosion.data.leaves.map((leaf) => ({ productId: leaf.productId, qtyMilli: leaf.qtyMilli * qty }));
    for (const requirement of itemRequirements) {
      requirements.set(requirement.productId, (requirements.get(requirement.productId) ?? 0) + requirement.qtyMilli);
    }

    priceCents += price * qty;
    costCents += unitCost * qty;
    laborCents += itemLabor * qty;
    weightMilli += weight * qty;

    items.push({
      itemType: draftItem.cakeId ? 'cake' : 'custom',
      cakeId: draftItem.cakeId ?? null,
      recipeId,
      recipeName: recipe.name,
      weightMilli: weight,
      qty,
      unitPriceCents: price,
      costCents: unitCost * qty,
      laborCents: itemLabor * qty,
      designJson: JSON.stringify({ v: 1, ...(draftItem.design ?? {}) }),
      snapshotJson: JSON.stringify({
        v: 1,
        scale: explosion.data.scale,
        weightMilli: weight,
        materialsCents,
        laborCents: itemLabor,
        unitCost,
        unitPrice: price,
        leaves: explosion.data.leaves.map((leaf) => ({
          productId: leaf.productId,
          name: leaf.name,
          qtyMilli: leaf.qtyMilli,
          unit: leaf.unit,
          costCents: leaf.costCents,
        })),
        createdAt: Date.now(),
      }),
      requirements: itemRequirements,
      scale: explosion.data.scale,
    });
  }

  const availability = await checkAvailability(
    profileId,
    [...requirements.entries()].map(([productId, qtyMilli]) => ({ productId, qtyMilli })),
  );
  if (!availability.ok) return fail(availability.code, availability.message);

  const requirementLines = [...requirements.entries()].map(([productId, qtyMilli]) => {
    const product = graph.products.get(productId);
    return {
      productId,
      name: product?.name ?? 'продукт',
      qtyMilli,
      availableMilli: (product?.qtyMilli ?? 0) - (product?.reservedMilli ?? 0),
      unit: product?.baseUnit ?? 'g',
    };
  });

  const discountCents = Math.max(0, Math.min(draft.discountCents ?? 0, priceCents));
  const total = priceCents - discountCents;
  const prepayment = Math.max(0, Math.min(draft.prepaymentCents ?? 0, total));

  return ok({
    settings,
    preview: {
      items,
      requirements: requirementLines,
      deficit: availability.data,
      weightMilli,
      priceCents: total,
      discountCents,
      costCents,
      laborCents,
      prepaymentCents: prepayment,
      dueCents: total - prepayment,
      marginBp: total > 0 ? mulRatioCents(total - costCents, 10_000, total) : 0,
    },
  });
}

async function nextOrderNumber(profileId: Id, at: number): Promise<string> {
  const db = getDb();
  const orders = await listScoped(db.orders, profileId);
  const date = new Date(at);
  const prefix = `O-${date.getFullYear()}${`${date.getMonth() + 1}`.padStart(2, '0')}`;
  const count = orders.filter((order) => order.number.startsWith(prefix)).length + 1;
  return `${prefix}-${`${count}`.padStart(2, '0')}`;
}

export async function createOrder(profileId: Id, draft: OrderDraft, idempotencyKey?: string): Promise<Result<Order>> {
  const db = getDb();
  const key = idempotencyKey ?? newIdempotencyKey('order', profileId);

  const prepared = await prepareOrder(profileId, draft);
  if (!prepared.ok) return prepared;

  const { preview, settings } = prepared.data;
  if (!preview.deficit.sufficient && draft.confirmDeficit !== true) {
    return fail('INSUFFICIENT_STOCK', 'Не хватает продуктов для заказа', {
      deficit: preview.deficit,
      requirements: preview.requirements,
    });
  }

  return withIdempotency(
    db,
    {
      profileId,
      key,
      type: 'order.create',
      tables: [db.orders, db.orderItems, db.orderMaterials, db.products, db.inventoryMovements, db.payments, db.clients],
      replay: async (refId) => {
        const order = await db.orders.get(refId);
        if (!order) return fail('NOT_FOUND', 'Заказ не найден');
        return ok(order);
      },
    },
    async () => {
      const now = Date.now();
      const order = buildEntity<Order>(profileId, {
        clientId: draft.clientId ?? null,
        number: await nextOrderNumber(profileId, draft.deliverAt),
        status: 'confirmed',
        channel: draft.channel ?? 'manual',
        weightMilli: preview.weightMilli,
        priceCents: preview.priceCents,
        discountCents: preview.discountCents,
        costCents: preview.costCents,
        laborCents: preview.laborCents,
        packagingCents: 0,
        paidCents: preview.prepaymentCents,
        dueCents: preview.dueCents,
        marginBp: preview.marginBp,
        deliverAt: draft.deliverAt,
        completedAt: null,
        cancelledAt: null,
        cancelReason: '',
        note: draft.note?.trim() ?? '',
        costSnapshot: JSON.stringify({
          v: 1,
          at: now,
          priceCents: preview.priceCents,
          costCents: preview.costCents,
          laborCents: preview.laborCents,
          marginBp: preview.marginBp,
          markupBp: settings.defaultMarkupBp,
          laborRatePerHourCents: settings.laborRatePerHourCents,
        }),
        statusHistory: appendHistory('[]', { from: null, to: 'confirmed', at: now, note: draft.note }),
        idempotencyKey: key,
      }) as Order;

      await db.orders.add(order);

      for (const item of preview.items) {
        const entity = buildEntity<OrderItem>(profileId, {
          orderId: order.id,
          itemType: item.itemType,
          cakeId: item.cakeId,
          recipeId: item.recipeId,
          weightMilli: item.weightMilli,
          qty: item.qty,
          unitPriceCents: item.unitPriceCents,
          costCents: item.costCents,
          designJson: item.designJson,
          snapshotJson: item.snapshotJson,
        }) as OrderItem;
        await db.orderItems.add(entity);
      }

      for (const requirement of preview.requirements) {
        const material = buildEntity<OrderMaterial>(profileId, {
          orderId: order.id,
          productId: requirement.productId,
          plannedMilli: requirement.qtyMilli,
          consumedMilli: 0,
          returnedMilli: 0,
          costPer1000Cents: graphRate(preview.items, requirement.productId),
        }) as OrderMaterial;
        await db.orderMaterials.add(material);
      }

      for (const requirement of preview.requirements) {
        if (requirement.qtyMilli <= 0) continue;

        if (settings.deductOnConfirm) {
          const movement = await applyMovementTx(profileId, {
            productId: requirement.productId,
            type: 'order_out',
            qtyDeltaMilli: -requirement.qtyMilli,
            refType: 'order',
            refId: order.id,
            idempotencyKey: `${key}:out:${requirement.productId}`,
            note: `Заказ ${order.number}`,
            allowNegative: draft.confirmDeficit === true,
          });
          if (!movement.ok) return movement;
        } else {
          const product = await db.products.get(requirement.productId);
          if (!product) return fail('NOT_FOUND', 'Продукт не найден');
          await db.products.put(touchEntity(product, { reservedMilli: product.reservedMilli + requirement.qtyMilli }));
        }
      }

      if (preview.prepaymentCents > 0) {
        const payment = buildEntity<Payment>(profileId, {
          orderId: order.id,
          amountCents: preview.prepaymentCents,
          kind: 'prepayment',
          method: 'cash',
          paidAt: now,
          note: 'Предоплата при создании заказа',
          idempotencyKey: `${key}:prepay`,
        }) as Payment;
        await db.payments.add(payment);
      }

      if (order.clientId) await recalcClientStats(profileId, order.clientId);
      await logChange(db, profileId, 'orders', order.id, 'create', order.rev);
      emitDataChanged();
      return ok({ value: order, refId: order.id });
    },
  );
}

function graphRate(items: PreparedItem[], productId: Id): Cents {
  for (const item of items) {
    const snapshot = item.snapshotJson;
    try {
      const parsed = JSON.parse(snapshot) as { leaves?: Array<{ productId: Id; costCents: number; qtyMilli: number }> };
      const leaf = parsed.leaves?.find((entry) => entry.productId === productId);
      if (leaf && leaf.qtyMilli > 0) return Math.round((leaf.costCents * 1_000_000) / leaf.qtyMilli);
    } catch {
      continue;
    }
  }
  return 0;
}

export async function getOrder(profileId: Id, orderId: Id): Promise<Result<Order>> {
  const order = await getDb().orders.get(orderId);
  if (!order || order.deletedAt !== null) return fail('NOT_FOUND', 'Заказ не найден');
  if (order.profileId !== profileId) return fail('PROFILE_MISMATCH', 'Заказ принадлежит другому профилю');
  return ok(order);
}

export interface OrderDetail {
  order: Order;
  items: OrderItem[];
  materials: OrderMaterial[];
  payments: Payment[];
}

export async function getOrderDetail(profileId: Id, orderId: Id): Promise<Result<OrderDetail>> {
  const db = getDb();
  const found = await getOrder(profileId, orderId);
  if (!found.ok) return found;

  const [items, materials, payments] = await Promise.all([
    db.orderItems.where('[profileId+orderId]').equals([profileId, orderId]).toArray(),
    db.orderMaterials.where('[profileId+orderId]').equals([profileId, orderId]).toArray(),
    db.payments.where('[profileId+orderId]').equals([profileId, orderId]).toArray(),
  ]);

  return ok({ order: found.data, items, materials, payments });
}

export async function listOrders(
  profileId: Id,
  filter?: { status?: OrderStatus[]; from?: number; to?: number; clientId?: Id; query?: string },
): Promise<Order[]> {
  const rows = await listScoped(getDb().orders, profileId);
  const term = filter?.query?.trim().toLowerCase() ?? '';

  return rows
    .filter((order) => {
      if (filter?.status && !filter.status.includes(order.status)) return false;
      if (filter?.from !== undefined && order.deliverAt < filter.from) return false;
      if (filter?.to !== undefined && order.deliverAt > filter.to) return false;
      if (filter?.clientId && order.clientId !== filter.clientId) return false;
      if (term && !order.number.toLowerCase().includes(term) && !order.note.toLowerCase().includes(term)) return false;
      return true;
    })
    .sort((a, b) => a.deliverAt - b.deliverAt);
}

export async function calendar(profileId: Id, from: number, to: number): Promise<Result<CalendarDay[]>> {
  const orders = await listOrders(profileId, { from, to });
  const map = new Map<string, CalendarDay['orders']>();

  for (const order of orders) {
    const key = toDateKey(order.deliverAt);
    const list = map.get(key) ?? [];
    list.push({
      id: order.id,
      number: order.number,
      clientName: '',
      status: order.status,
      weightMilli: order.weightMilli,
      priceCents: order.priceCents,
      deliverAt: order.deliverAt,
    });
    map.set(key, list);
  }

  const days: CalendarDay[] = [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, dayOrders]) => ({
      date,
      orders: dayOrders.sort((a, b) => a.deliverAt - b.deliverAt),
      totalCents: dayOrders.reduce((sum, order) => sum + order.priceCents, 0),
    }));

  void fromDateKey;
  return ok(days);
}

/** Изменение веса позиции: списывается только разница. */
export async function changeItemWeight(
  profileId: Id,
  orderId: Id,
  itemId: Id,
  weightMilli: MilliQty,
  idempotencyKey?: string,
): Promise<Result<Order>> {
  const db = getDb();
  const key = idempotencyKey ?? newIdempotencyKey('order-weight', profileId);

  const detail = await getOrderDetail(profileId, orderId);
  if (!detail.ok) return detail;
  if (isLocked(detail.data.order.status)) return fail('ORDER_LOCKED', 'Заказ уже закрыт или отменён');
  if (!['draft', 'confirmed'].includes(detail.data.order.status)) {
    return fail('ORDER_LOCKED', 'Вес можно менять только до начала производства');
  }

  const targetItem = detail.data.items.find((item) => item.id === itemId);
  if (!targetItem) return fail('NOT_FOUND', 'Позиция заказа не найдена');

  const draft = draftFromDetail(detail.data, itemId, weightMilli);
  const prepared = await prepareOrder(profileId, draft);
  if (!prepared.ok) return prepared;

  const { preview } = prepared.data;
  if (!preview.deficit.sufficient && preview.deficit.lines.some((line) => line.shortageMilli > 0)) {
    return fail('INSUFFICIENT_STOCK', 'Не хватает продуктов для нового веса', { deficit: preview.deficit });
  }

  const oldPlanned = new Map(detail.data.materials.map((material) => [material.productId, material.plannedMilli]));
  const newPlanned = new Map(preview.requirements.map((requirement) => [requirement.productId, requirement.qtyMilli]));
  const settings = await getSettings(profileId);

  // потреблённое нельзя «отменить»: новый план не может быть меньше уже израсходованного
  for (const material of detail.data.materials) {
    const next = newPlanned.get(material.productId) ?? 0;
    if (next < material.consumedMilli) {
      return fail('INSUFFICIENT_STOCK', 'Новый вес меньше уже израсходованных материалов');
    }
  }

  return withIdempotency(
    db,
    {
      profileId,
      key,
      type: 'order.changeWeight',
      tables: [db.orders, db.orderItems, db.orderMaterials, db.products, db.inventoryMovements],
      replay: async (refId) => {
        const order = await db.orders.get(refId);
        if (!order) return fail('NOT_FOUND', 'Заказ не найден');
        return ok(order);
      },
    },
    async () => {
      const orderResult = await getOrder(profileId, orderId);
      if (!orderResult.ok) return orderResult;
      const order = orderResult.data;

      // позиции
      const items = await db.orderItems.where('[profileId+orderId]').equals([profileId, orderId]).toArray();
      for (const [index, preparedItem] of preview.items.entries()) {
        const existing = items[index];
        if (!existing) continue;
        const isTarget = existing.id === itemId;
        await db.orderItems.put(
          touchEntity(existing, {
            weightMilli: preparedItem.weightMilli,
            qty: preparedItem.qty,
            unitPriceCents: preparedItem.unitPriceCents,
            costCents: preparedItem.costCents,
            designJson: isTarget ? preparedItem.designJson : existing.designJson,
            snapshotJson: preparedItem.snapshotJson,
          }),
        );
      }

      // материалы: обновляем план и проводим дельту
      const materials = await db.orderMaterials.where('[profileId+orderId]').equals([profileId, orderId]).toArray();
      for (const material of materials) {
        const next = newPlanned.get(material.productId) ?? 0;
        const delta = next - material.plannedMilli;

        if (delta !== 0) {
          if (settings.deductOnConfirm) {
            const movement = await applyMovementTx(profileId, {
              productId: material.productId,
              type: delta > 0 ? 'order_out' : 'order_return',
              qtyDeltaMilli: -delta,
              refType: 'order',
              refId: orderId,
              idempotencyKey: `${key}:delta:${material.productId}`,
              note: `Изменение веса заказа ${order.number}`,
              allowNegative: delta < 0,
            });
            if (!movement.ok) return movement;
          } else {
            // склад ещё не списан — правим резерв, а не остаток
            const product = await db.products.get(material.productId);
            if (product) {
              await db.products.put(
                touchEntity(product, { reservedMilli: Math.max(0, product.reservedMilli + delta) }),
              );
            }
          }
        }

        await db.orderMaterials.put(touchEntity(material, { plannedMilli: next }));
      }

      // новые продукты, которых не было в старом плане
      for (const [productId, qtyMilli] of newPlanned) {
        if (oldPlanned.has(productId)) continue;
        const material = buildEntity<OrderMaterial>(profileId, {
          orderId,
          productId,
          plannedMilli: qtyMilli,
          consumedMilli: 0,
          returnedMilli: 0,
          costPer1000Cents: graphRate(preview.items, productId),
        }) as OrderMaterial;
        await db.orderMaterials.add(material);

        if (settings.deductOnConfirm) {
          const movement = await applyMovementTx(profileId, {
            productId,
            type: 'order_out',
            qtyDeltaMilli: -qtyMilli,
            refType: 'order',
            refId: orderId,
            idempotencyKey: `${key}:add:${productId}`,
            note: `Изменение веса заказа ${order.number}`,
          });
          if (!movement.ok) return movement;
        } else {
          const product = await db.products.get(productId);
          if (product) {
            await db.products.put(touchEntity(product, { reservedMilli: product.reservedMilli + qtyMilli }));
          }
        }
      }

      const updated = touchEntity(order, {
        weightMilli: preview.weightMilli,
        priceCents: preview.priceCents,
        discountCents: preview.discountCents,
        costCents: preview.costCents,
        laborCents: preview.laborCents,
        dueCents: preview.priceCents - order.paidCents,
        marginBp: preview.marginBp,
      });
      await db.orders.put(updated);
      await logChange(db, profileId, 'orders', orderId, 'update', updated.rev);
      emitDataChanged();
      return ok({ value: updated, refId: updated.id });
    },
  );
}

function draftFromDetail(detail: OrderDetail, itemId: Id, weightMilli: MilliQty): OrderDraft {
  return {
    clientId: detail.order.clientId,
    deliverAt: detail.order.deliverAt,
    channel: detail.order.channel,
    note: detail.order.note,
    discountCents: detail.order.discountCents,
    prepaymentCents: 0,
    items: detail.items.map((item) => {
      const design = safeJson<DesignSelection>(item.designJson) ?? {};
      return {
        cakeId: item.cakeId,
        recipeId: item.recipeId,
        weightMilli: item.id === itemId ? weightMilli : item.weightMilli,
        qty: item.qty,
        // цена пересчитывается под новый вес, а не переносится со старого
        unitPriceCents: null,
        design,
      };
    }),
  };
}

function safeJson<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function changeStatus(
  profileId: Id,
  orderId: Id,
  next: OrderStatus,
  idempotencyKey?: string,
  note?: string,
): Promise<Result<Order>> {
  const db = getDb();
  const key = idempotencyKey ?? newIdempotencyKey('order-status', profileId);

  const detail = await getOrderDetail(profileId, orderId);
  if (!detail.ok) return detail;
  const order = detail.data.order;
  const transition = assertTransition(order.status, next);
  if (!transition.ok) return fail(transition.code, transition.message, transition.details);
  if (next === 'cancelled') return cancelOrder(profileId, orderId, { reason: note ?? 'Отмена', idempotencyKey: key });

  // настройки читаем ДО транзакции: внутри неё нельзя открывать посторонние таблицы
  const settings = await getSettings(profileId);

  return withIdempotency(
    db,
    {
      profileId,
      key,
      type: `order.status.${next}`,
      tables: [db.orders, db.orderMaterials, db.products, db.inventoryMovements, db.clients],
      replay: async (refId) => {
        const fresh = await db.orders.get(refId);
        if (!fresh) return fail('NOT_FOUND', 'Заказ не найден');
        return ok(fresh);
      },
    },
    async () => {
      const now = Date.now();

      // при старте производства, если списание отложено, списываем материалы
      if (next === 'in_progress' && !settings.deductOnConfirm) {
        const materials = await db.orderMaterials.where('[profileId+orderId]').equals([profileId, orderId]).toArray();
        for (const material of materials) {
          const product = await db.products.get(material.productId);
          if (product && product.reservedMilli > 0) {
            await db.products.put(touchEntity(product, { reservedMilli: Math.max(0, product.reservedMilli - material.plannedMilli) }));
          }
          const movement = await applyMovementTx(profileId, {
            productId: material.productId,
            type: 'order_out',
            qtyDeltaMilli: -material.plannedMilli,
            refType: 'order',
            refId: orderId,
            idempotencyKey: `${key}:out:${material.productId}`,
            note: `Старт производства ${order.number}`,
            allowNegative: true,
          });
          if (!movement.ok) return movement;
        }
      }

      // к моменту «готов» материалы считаются израсходованными
      if (next === 'ready') {
        const materials = await db.orderMaterials.where('[profileId+orderId]').equals([profileId, orderId]).toArray();
        for (const material of materials) {
          await db.orderMaterials.put(touchEntity(material, { consumedMilli: material.plannedMilli }));
        }
      }

      const patch: Partial<Order> = {
        status: next,
        statusHistory: appendHistory(order.statusHistory, { from: order.status, to: next, at: now, note }),
      };
      if (next === 'delivered' || next === 'completed') patch.completedAt = now;

      const updated = touchEntity(order, patch);
      await db.orders.put(updated);

      if ((next === 'delivered' || next === 'completed') && updated.clientId) {
        await recalcClientStats(profileId, updated.clientId);
      }

      await logChange(db, profileId, 'orders', orderId, 'update', updated.rev);
      emitDataChanged();
      return ok({ value: updated, refId: updated.id });
    },
  );
}

export interface CancelOptions {
  reason: string;
  idempotencyKey?: string;
}

/** Отмена заказа: возвращаются только неиспользованные материалы. */
export async function cancelOrder(profileId: Id, orderId: Id, options: CancelOptions): Promise<Result<Order>> {
  const db = getDb();
  const key = options.idempotencyKey ?? newIdempotencyKey('order-cancel', profileId);

  const detail = await getOrderDetail(profileId, orderId);
  if (!detail.ok) return detail;
  const order = detail.data.order;
  if (order.status === 'cancelled') return fail('IMMUTABLE', 'Заказ уже отменён');
  if (isLocked(order.status)) return fail('ORDER_LOCKED', 'Заказ уже закрыт');

  const settings = await getSettings(profileId);

  return withIdempotency(
    db,
    {
      profileId,
      key,
      type: 'order.cancel',
      tables: [db.orders, db.orderMaterials, db.products, db.inventoryMovements],
      replay: async (refId) => {
        const fresh = await db.orders.get(refId);
        if (!fresh) return fail('NOT_FOUND', 'Заказ не найден');
        return ok(fresh);
      },
    },
    async () => {
      const materials = await db.orderMaterials.where('[profileId+orderId]').equals([profileId, orderId]).toArray();

      for (const material of materials) {
        const returnable = material.plannedMilli - material.consumedMilli;
        if (returnable <= 0) continue;

        if (settings.deductOnConfirm || order.status === 'in_progress') {
          const movement = await applyMovementTx(profileId, {
            productId: material.productId,
            type: 'order_return',
            qtyDeltaMilli: returnable,
            refType: 'order',
            refId: orderId,
            idempotencyKey: `${key}:return:${material.productId}`,
            note: `Возврат по отмене ${order.number}`,
          });
          if (!movement.ok) return movement;
        } else {
          const product = await db.products.get(material.productId);
          if (product) {
            await db.products.put(
              touchEntity(product, { reservedMilli: Math.max(0, product.reservedMilli - material.plannedMilli) }),
            );
          }
        }

        await db.orderMaterials.put(touchEntity(material, { returnedMilli: material.returnedMilli + returnable }));
      }

      const now = Date.now();
      const updated = touchEntity(order, {
        status: 'cancelled',
        cancelledAt: now,
        cancelReason: options.reason,
        dueCents: 0,
        statusHistory: appendHistory(order.statusHistory, {
          from: order.status,
          to: 'cancelled',
          at: now,
          note: options.reason,
        }),
      });
      await db.orders.put(updated);
      await logChange(db, profileId, 'orders', orderId, 'update', updated.rev);
      emitDataChanged();
      return ok({ value: updated, refId: updated.id });
    },
  );
}

export async function updateDelivery(
  profileId: Id,
  orderId: Id,
  deliverAt: number,
  idempotencyKey?: string,
): Promise<Result<Order>> {
  const db = getDb();
  const found = await getOrder(profileId, orderId);
  if (!found.ok) return found;
  if (isLocked(found.data.status)) return fail('ORDER_LOCKED', 'Заказ уже закрыт');

  const key = idempotencyKey ?? newIdempotencyKey('order-delivery', profileId);
  return withIdempotency(
    db,
    {
      profileId,
      key,
      type: 'order.updateDelivery',
      tables: [db.orders],
      replay: async (refId) => {
        const fresh = await db.orders.get(refId);
        if (!fresh) return fail('NOT_FOUND', 'Заказ не найден');
        return ok(fresh);
      },
    },
    async () => {
      const current = await getOrder(profileId, orderId);
      if (!current.ok) return current;
      const updated = touchEntity(current.data, { deliverAt });
      await db.orders.put(updated);
      emitDataChanged();
      return ok({ value: updated, refId: updated.id });
    },
  );
}

/** Состояние заказа словами — для тостов и карточек. */
export function statusLabel(status: OrderStatus): string {
  return ORDER_STATUS_LABELS[status];
}

export type { ExplodeResult };
