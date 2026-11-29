import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PastryDb } from '@/db/db';
import { setActiveDb } from '@/services/db-context';
import * as catalog from '@/services/catalog.service';
import * as inventory from '@/services/inventory.service';
import * as recipes from '@/services/recipe.service';
import * as orders from '@/services/order.service';
import { updateSettings } from '@/services/settings.service';
import type { Id, Product, Recipe } from '@/domain/types';

/**
 * Режим «списывать при старте производства» (settings.deductOnConfirm = false):
 * заказ создаёт резерв, склад списывается позже, отмена резерв снимает.
 */

let testDb: PastryDb;
let profileId: Id;
let cheese: Product;
let recipe: Recipe;

const KG = 1_000_000;
const G = 1000;

beforeEach(async () => {
  testDb = new PastryDb(`res-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  setActiveDb(testDb);
  await testDb.open();
  profileId = 'profile-reserve';

  const configured = await updateSettings(profileId, {
    defaultMarkupBp: 10_000,
    laborRatePerHourCents: 0,
    deductOnConfirm: false, // ← резерв вместо мгновенного списания
  });
  if (!configured.ok) throw new Error(configured.message);

  const product = await catalog.createProduct(profileId, {
    name: 'Сливочный сыр',
    categoryId: null,
    supplierId: null,
    kind: 'raw',
    baseUnit: 'g',
    initialPricePer1000Cents: 60_000,
  });
  if (!product.ok) throw new Error(product.message);
  cheese = product.data;

  const stocked = await inventory.adjust(profileId, { productId: cheese.id, newQtyMilli: 3 * 1000 * G, reason: 'Старт' });
  if (!stocked.ok) throw new Error(stocked.message);

  const created = await recipes.createRecipe(profileId, { name: 'Торт', kind: 'cake', baseUnit: 'g', outputWeight: 1000 });
  if (!created.ok) throw new Error(created.message);
  recipe = created.data;

  const item = await recipes.addItem(profileId, recipe.id, {
    itemType: 'product',
    refId: cheese.id,
    qty: 1000,
    unit: 'g',
  });
  if (!item.ok) throw new Error(item.message);
});

afterEach(async () => {
  await testDb.delete();
});

async function productState(): Promise<Product> {
  const fresh = await catalog.getProduct(profileId, cheese.id);
  if (!fresh.ok) throw new Error(fresh.message);
  return fresh.data;
}

describe('резерв склада вместо списания', () => {
  it('создание заказа резервирует продукты, но не списывает их', async () => {
    const created = await orders.createOrder(profileId, {
      deliverAt: Date.now() + 86_400_000,
      items: [{ recipeId: recipe.id, weightMilli: 2 * KG }],
    });

    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const state = await productState();
    expect(state.qtyMilli).toBe(3 * 1000 * G); // остаток не изменился
    expect(state.reservedMilli).toBe(2 * 1000 * G); // но 2 кг в резерве

    expect(await inventory.listMovements(profileId, { type: 'order_out' })).toHaveLength(0);
  });

  it('резерв уменьшает доступное количество для следующего заказа', async () => {
    const first = await orders.createOrder(profileId, {
      deliverAt: Date.now() + 86_400_000,
      items: [{ recipeId: recipe.id, weightMilli: 2 * KG }],
    });
    expect(first.ok).toBe(true);

    // доступно 3 кг − 2 кг в резерве = 1 кг, заказ на 2,5 кг не проходит
    const second = await orders.createOrder(profileId, {
      deliverAt: Date.now() + 2 * 86_400_000,
      items: [{ recipeId: recipe.id, weightMilli: 2.5 * KG }],
    });

    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.code).toBe('INSUFFICIENT_STOCK');

    const details = second.details as { deficit: { lines: Array<{ name: string; availableMilli: number }> } };
    expect(details.deficit.lines[0]?.availableMilli).toBe(1 * 1000 * G);
  });

  it('старт производства списывает материалы и снимает резерв', async () => {
    const created = await orders.createOrder(profileId, {
      deliverAt: Date.now() + 86_400_000,
      items: [{ recipeId: recipe.id, weightMilli: 2 * KG }],
    });
    if (!created.ok) throw new Error(created.message);

    const started = await orders.changeStatus(profileId, created.data.id, 'in_progress');
    expect(started.ok).toBe(true);

    const state = await productState();
    expect(state.qtyMilli).toBe(1 * 1000 * G); // 3 кг − 2 кг
    expect(state.reservedMilli).toBe(0); // резерв снят

    const out = await inventory.listMovements(profileId, { type: 'order_out' });
    expect(out).toHaveLength(1);
    expect(out[0]?.qtyDeltaMilli).toBe(-2 * 1000 * G);
  });

  it('отмена заказа в резерве не создаёт движений и снимает резерв', async () => {
    const created = await orders.createOrder(profileId, {
      deliverAt: Date.now() + 86_400_000,
      items: [{ recipeId: recipe.id, weightMilli: 1 * KG }],
    });
    if (!created.ok) throw new Error(created.message);

    const cancelled = await orders.cancelOrder(profileId, created.data.id, { reason: 'Передумал' });
    expect(cancelled.ok).toBe(true);

    const state = await productState();
    expect(state.qtyMilli).toBe(3 * 1000 * G);
    expect(state.reservedMilli).toBe(0);

    expect(await inventory.listMovements(profileId, { type: 'order_return' })).toHaveLength(0);
    expect(await inventory.listMovements(profileId, { type: 'order_out' })).toHaveLength(0);
  });

  it('изменение веса в резерве пересчитывает резерв без движений', async () => {
    const created = await orders.createOrder(profileId, {
      deliverAt: Date.now() + 86_400_000,
      items: [{ recipeId: recipe.id, weightMilli: 1 * KG }],
    });
    if (!created.ok) throw new Error(created.message);

    const detail = await orders.getOrderDetail(profileId, created.data.id);
    if (!detail.ok) throw new Error(detail.message);
    const itemId = detail.data.items[0]?.id ?? '';

    const changed = await orders.changeItemWeight(profileId, created.data.id, itemId, 2 * KG);
    expect(changed.ok).toBe(true);

    const state = await productState();
    // склад не тронут, резерв вырос вместе с весом
    expect(state.qtyMilli).toBe(3 * 1000 * G);
    expect(state.reservedMilli).toBe(2 * 1000 * G);
    expect(await inventory.listMovements(profileId, { type: 'order_out' })).toHaveLength(0);
  });
});

describe('перенос даты выдачи', () => {
  it('меняет дату и запрещает перенос для закрытого заказа', async () => {
    const created = await orders.createOrder(profileId, {
      deliverAt: Date.now() + 86_400_000,
      items: [{ recipeId: recipe.id, weightMilli: 1 * KG }],
    });
    if (!created.ok) throw new Error(created.message);

    const newDate = Date.now() + 5 * 86_400_000;
    const moved = await orders.updateDelivery(profileId, created.data.id, newDate);
    expect(moved.ok).toBe(true);
    if (moved.ok) expect(moved.data.deliverAt).toBe(newDate);

    for (const status of ['in_progress', 'ready', 'delivered', 'completed'] as const) {
      await orders.changeStatus(profileId, created.data.id, status);
    }

    const blocked = await orders.updateDelivery(profileId, created.data.id, newDate + 86_400_000);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.code).toBe('ORDER_LOCKED');
  });
});

describe('отмена через смену статуса', () => {
  it('changeStatus(cancelled) работает как отмена с возвратом', async () => {
    await updateSettings(profileId, { deductOnConfirm: true });

    const created = await orders.createOrder(profileId, {
      deliverAt: Date.now() + 86_400_000,
      items: [{ recipeId: recipe.id, weightMilli: 1 * KG }],
    });
    if (!created.ok) throw new Error(created.message);

    const stateAfterOrder = await productState();
    expect(stateAfterOrder.qtyMilli).toBe(2 * 1000 * G);

    const cancelled = await orders.changeStatus(profileId, created.data.id, 'cancelled', undefined, 'Клиент не приехал');
    expect(cancelled.ok).toBe(true);
    if (cancelled.ok) {
      expect(cancelled.data.status).toBe('cancelled');
      expect(cancelled.data.cancelReason).toBe('Клиент не приехал');
    }

    const state = await productState();
    expect(state.qtyMilli).toBe(3 * 1000 * G);
  });
});
