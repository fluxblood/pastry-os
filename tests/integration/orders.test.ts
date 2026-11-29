import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PastryDb } from '@/db/db';
import { setActiveDb } from '@/services/db-context';
import * as catalog from '@/services/catalog.service';
import * as inventory from '@/services/inventory.service';
import * as recipes from '@/services/recipe.service';
import * as orders from '@/services/order.service';
import * as clients from '@/services/client.service';
import { updateSettings } from '@/services/settings.service';
import type { Id, Product, Recipe } from '@/domain/types';

let testDb: PastryDb;
let profileId: Id;
let cakeRecipe: Recipe;
let products: Record<string, Product>;

const KG = 1_000_000;
const G = 1000;

beforeEach(async () => {
  testDb = new PastryDb(`ord-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  setActiveDb(testDb);
  await testDb.open();
  profileId = 'profile-orders';

  // Настройки: наценка 220 %, труд 600 ₽/час (труд в тесте отключим через laborMinutes = 0)
  const configured = await updateSettings(profileId, {
    defaultMarkupBp: 22_000,
    laborRatePerHourCents: 60_000,
  });
  if (!configured.ok) throw new Error(configured.message);

  const cheese = await product('Сливочный сыр', 'g', 60_000, 2000);
  const cream = await product('Сливки', 'ml', 30_000, 1500, 1.0);
  const sugar = await product('Сахар', 'g', 8500, 3000);
  const chocolate = await product('Шоколад', 'g', 70_000, 1000);
  const flour = await product('Мука', 'g', 4500, 2000);
  const eggs = await product('Яйца', 'g', 20_000, 2000);
  const confit = await product('Ягодное конфи', 'g', 30_000, 1000);
  products = { cheese, cream, sugar, chocolate, flour, eggs, confit };

  const biscuit = await recipe('Бисквит', 500);
  await addProduct(biscuit.id, flour.id, 250);
  await addProduct(biscuit.id, eggs.id, 200);
  await addProduct(biscuit.id, sugar.id, 50);

  const creamCheese = await recipe('Крем-чиз', 800);
  await addProduct(creamCheese.id, cheese.id, 500);
  await addProduct(creamCheese.id, cream.id, 200, 'ml');
  await addProduct(creamCheese.id, sugar.id, 100);

  const filling = await recipe('Начинка', 600);
  await addRecipe(filling.id, creamCheese.id, 400);
  await addProduct(filling.id, confit.id, 200);

  const decor = await recipe('Декор', 100);
  await addProduct(decor.id, chocolate.id, 100);

  const cake = await recipe('Торт', 1200);
  await addRecipe(cake.id, biscuit.id, 500);
  await addRecipe(cake.id, filling.id, 600);
  await addRecipe(cake.id, decor.id, 100);
  cakeRecipe = cake;
});

afterEach(async () => {
  await testDb.delete();
});

async function product(name: string, baseUnit: 'g' | 'ml', price: number, stock: number, density?: number): Promise<Product> {
  const created = await catalog.createProduct(profileId, {
    name,
    categoryId: null,
    supplierId: null,
    kind: 'raw',
    baseUnit,
    initialPricePer1000Cents: price,
    densityGPerMl: density ?? null,
  });
  if (!created.ok) throw new Error(created.message);

  const adjusted = await inventory.adjust(profileId, {
    productId: created.data.id,
    newQtyMilli: stock * G,
    reason: 'Стартовый остаток',
  });
  if (!adjusted.ok) throw new Error(adjusted.message);

  const fresh = await catalog.getProduct(profileId, created.data.id);
  if (!fresh.ok) throw new Error(fresh.message);
  return fresh.data;
}

async function recipe(name: string, outputGrams: number): Promise<Recipe> {
  const created = await recipes.createRecipe(profileId, {
    name,
    kind: 'semi',
    baseUnit: 'g',
    outputWeight: outputGrams,
    laborMinutes: 0,
  });
  if (!created.ok) throw new Error(created.message);
  return created.data;
}

async function addProduct(recipeId: Id, productId: Id, qty: number, unit: 'g' | 'ml' = 'g') {
  const result = await recipes.addItem(profileId, recipeId, { itemType: 'product', refId: productId, qty, unit });
  if (!result.ok) throw new Error(result.message);
}

async function addRecipe(recipeId: Id, childId: Id, qty: number) {
  const result = await recipes.addItem(profileId, recipeId, { itemType: 'recipe', refId: childId, qty, unit: 'g' });
  if (!result.ok) throw new Error(result.message);
}

async function stockOf(product: Product): Promise<number> {
  const fresh = await catalog.getProduct(profileId, product.id);
  if (!fresh.ok) throw new Error(fresh.message);
  return fresh.data.qtyMilli;
}

function deliverAt(daysFromNow = 1): number {
  return Date.now() + daysFromNow * 86_400_000;
}

describe('заказ: создание и списание', () => {
  it('создаёт заказ, считает себестоимость и списывает продукты', async () => {
    const created = await orders.createOrder(profileId, {
      deliverAt: deliverAt(),
      items: [{ recipeId: cakeRecipe.id, weightMilli: 2 * KG }],
    });

    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const order = created.data;
    expect(order.status).toBe('confirmed');
    expect(order.number).toMatch(/^O-\d{6}-01$/);
    expect(order.costCents).toBe(61_625);
    // наценка 220 % → 61 625 × 3,2 = 197 200
    expect(order.priceCents).toBe(197_200);
    expect(order.dueCents).toBe(197_200);
    expect(order.weightMilli).toBe(2 * KG);
    expect(order.marginBp).toBeGreaterThan(6500);

    // остатки уменьшились ровно на расход
    expect(await stockOf(products.cheese!)).toBe(2000 * G - 416_667);
    expect(await stockOf(products.cream!)).toBe(1500 * G - 166_667);
    expect(await stockOf(products.sugar!)).toBe(3000 * G - 166_666);
    expect(await stockOf(products.chocolate!)).toBe(1000 * G - 166_667);
    expect(await stockOf(products.flour!)).toBe(2000 * G - 416_667);

    // в журнале есть движения по заказу
    const movements = await inventory.listMovements(profileId, { type: 'order_out' });
    expect(movements.length).toBe(7);
    expect(movements.every((movement) => movement.refId === order.id)).toBe(true);

    // состав зафиксирован в снимке
    const items = await testDb.orderItems.where('profileId').equals(profileId).toArray();
    expect(items).toHaveLength(1);
    const snapshot = JSON.parse(items[0]?.snapshotJson ?? '{}') as { scale: number; leaves: unknown[] };
    expect(snapshot.scale).toBeCloseTo(1.6667, 3);
    expect(snapshot.leaves.length).toBe(7);
  });

  it('не создаёт заказ при дефиците без подтверждения', async () => {
    const created = await orders.createOrder(profileId, {
      deliverAt: deliverAt(),
      items: [{ recipeId: cakeRecipe.id, weightMilli: 10 * KG }],
    });

    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.code).toBe('INSUFFICIENT_STOCK');
    const details = created.details as { deficit: { lines: Array<{ name: string; shortageMilli: number }> } };
    expect(details.deficit.lines.length).toBeGreaterThan(0);

    // ничего не списалось
    expect(await stockOf(products.cheese!)).toBe(2000 * G);
    expect(await testDb.orders.count()).toBe(0);
  });

  it('создаёт заказ при дефиците после подтверждения и уходит в минус', async () => {
    const created = await orders.createOrder(profileId, {
      deliverAt: deliverAt(),
      confirmDeficit: true,
      items: [{ recipeId: cakeRecipe.id, weightMilli: 10 * KG }],
    });

    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(await stockOf(products.cheese!)).toBe(2000 * G - 2_083_333);
  });

  it('повторное создание с тем же ключом не дублирует заказ и списание', async () => {
    const draft = { deliverAt: deliverAt(), items: [{ recipeId: cakeRecipe.id, weightMilli: 2 * KG }] };
    const first = await orders.createOrder(profileId, draft, 'order-key-1');
    const second = await orders.createOrder(profileId, draft, 'order-key-1');

    expect(first.ok && second.ok).toBe(true);
    if (first.ok && second.ok) expect(second.data.id).toBe(first.data.id);

    expect(await testDb.orders.count()).toBe(1);
    expect(await stockOf(products.cheese!)).toBe(2000 * G - 416_667);
  });
});

describe('заказ: изменение веса', () => {
  it('при увеличении веса списывает только разницу', async () => {
    const created = await orders.createOrder(profileId, {
      deliverAt: deliverAt(),
      items: [{ recipeId: cakeRecipe.id, weightMilli: 2 * KG }],
    });
    if (!created.ok) throw new Error(created.message);

    const detail = await orders.getOrderDetail(profileId, created.data.id);
    if (!detail.ok) throw new Error(detail.message);
    const itemId = detail.data.items[0]?.id ?? '';

    const cheeseBefore = await stockOf(products.cheese!);
    const movementsBefore = (await inventory.listMovements(profileId, { type: 'order_out' })).length;

    const changed = await orders.changeItemWeight(profileId, created.data.id, itemId, 2.5 * KG);
    expect(changed.ok).toBe(true);
    if (!changed.ok) return;

    // 500 г × 25/12 / 2 = 520 833 мг
    expect(await stockOf(products.cheese!)).toBe(cheeseBefore - 104_166);
    expect(await stockOf(products.sugar!)).toBe(3000 * G - 208_334);
    expect(changed.data.weightMilli).toBe(2.5 * KG);
    expect(changed.data.costCents).toBe(77_030);
    expect(changed.data.priceCents).toBe(77_030 + Math.round((77_030 * 22_000) / 10_000));

    const movementsAfter = await inventory.listMovements(profileId, { type: 'order_out' });
    expect(movementsAfter.length - movementsBefore).toBe(7); // по одному дельта-движению на продукт
    const cheeseDelta = movementsAfter.find((movement) => movement.productId === products.cheese!.id);
    expect(cheeseDelta?.qtyDeltaMilli).toBe(-104_166);
  });

  it('при уменьшении веса возвращает лишнее на склад', async () => {
    const created = await orders.createOrder(profileId, {
      deliverAt: deliverAt(),
      items: [{ recipeId: cakeRecipe.id, weightMilli: 2 * KG }],
    });
    if (!created.ok) throw new Error(created.message);

    const detail = await orders.getOrderDetail(profileId, created.data.id);
    if (!detail.ok) throw new Error(detail.message);

    const changed = await orders.changeItemWeight(profileId, created.data.id, detail.data.items[0]?.id ?? '', 1 * KG);
    expect(changed.ok).toBe(true);
    if (!changed.ok) return;

    // 1 кг → сыр 208 333 мг
    expect(await stockOf(products.cheese!)).toBe(2000 * G - 208_333);
    const returns = await inventory.listMovements(profileId, { type: 'order_return' });
    expect(returns.length).toBe(7);
    expect(returns.every((movement) => movement.qtyDeltaMilli > 0)).toBe(true);
  });

  it('нельзя менять вес после начала производства', async () => {
    const created = await orders.createOrder(profileId, {
      deliverAt: deliverAt(),
      items: [{ recipeId: cakeRecipe.id, weightMilli: 2 * KG }],
    });
    if (!created.ok) throw new Error(created.message);

    const detail = await orders.getOrderDetail(profileId, created.data.id);
    if (!detail.ok) throw new Error(detail.message);
    const itemId = detail.data.items[0]?.id ?? '';

    const started = await orders.changeStatus(profileId, created.data.id, 'in_progress');
    expect(started.ok).toBe(true);

    const changed = await orders.changeItemWeight(profileId, created.data.id, itemId, 3 * KG);
    expect(changed.ok).toBe(false);
    if (!changed.ok) expect(changed.code).toBe('ORDER_LOCKED');
  });
});

describe('заказ: отмена и статусы', () => {
  it('отмена до производства возвращает все материалы', async () => {
    const created = await orders.createOrder(profileId, {
      deliverAt: deliverAt(),
      items: [{ recipeId: cakeRecipe.id, weightMilli: 2 * KG }],
    });
    if (!created.ok) throw new Error(created.message);

    const cancelled = await orders.cancelOrder(profileId, created.data.id, { reason: 'Клиент передумал' });
    expect(cancelled.ok).toBe(true);
    if (!cancelled.ok) return;

    expect(cancelled.data.status).toBe('cancelled');
    expect(cancelled.data.dueCents).toBe(0);
    expect(await stockOf(products.cheese!)).toBe(2000 * G);
    expect(await stockOf(products.chocolate!)).toBe(1000 * G);

    const movements = await inventory.listMovements(profileId);
    const returns = movements.filter((movement) => movement.type === 'order_return');
    expect(returns.length).toBe(7);
  });

  it('отмена после «готов» не возвращает израсходованное', async () => {
    const created = await orders.createOrder(profileId, {
      deliverAt: deliverAt(),
      items: [{ recipeId: cakeRecipe.id, weightMilli: 2 * KG }],
    });
    if (!created.ok) throw new Error(created.message);

    await orders.changeStatus(profileId, created.data.id, 'in_progress');
    await orders.changeStatus(profileId, created.data.id, 'ready');

    const cheeseAfterCooking = await stockOf(products.cheese!);
    const cancelled = await orders.cancelOrder(profileId, created.data.id, { reason: 'Испорчен' });
    expect(cancelled.ok).toBe(true);
    if (!cancelled.ok) return;

    expect(await stockOf(products.cheese!)).toBe(cheeseAfterCooking);
    const returns = await inventory.listMovements(profileId, { type: 'order_return' });
    expect(returns.length).toBe(0);
  });

  it('запрещает недопустимые переходы статусов', async () => {
    const created = await orders.createOrder(profileId, {
      deliverAt: deliverAt(),
      items: [{ recipeId: cakeRecipe.id, weightMilli: 1 * KG }],
    });
    if (!created.ok) throw new Error(created.message);

    const jump = await orders.changeStatus(profileId, created.data.id, 'delivered');
    expect(jump.ok).toBe(false);
    if (!jump.ok) expect(jump.code).toBe('INVALID_TRANSITION');

    for (const status of ['in_progress', 'ready', 'delivered', 'completed'] as const) {
      const step = await orders.changeStatus(profileId, created.data.id, status);
      expect(step.ok).toBe(true);
    }

    const closed = await orders.changeStatus(profileId, created.data.id, 'ready');
    expect(closed.ok).toBe(false);
  });

  it('повторная отмена не создаёт повторных возвратов', async () => {
    const created = await orders.createOrder(profileId, {
      deliverAt: deliverAt(),
      items: [{ recipeId: cakeRecipe.id, weightMilli: 1 * KG }],
    });
    if (!created.ok) throw new Error(created.message);

    await orders.cancelOrder(profileId, created.data.id, { reason: 'Раз' });
    const again = await orders.cancelOrder(profileId, created.data.id, { reason: 'Два' });
    expect(again.ok).toBe(false);

    expect(await stockOf(products.cheese!)).toBe(2000 * G);
  });

  it('календарь отдаёт заказы по дням', async () => {
    const when = deliverAt(2);
    const created = await orders.createOrder(profileId, {
      deliverAt: when,
      items: [{ recipeId: cakeRecipe.id, weightMilli: 1 * KG }],
    });
    expect(created.ok).toBe(true);

    const days = await orders.calendar(profileId, when - 86_400_000, when + 86_400_000);
    expect(days.ok).toBe(true);
    if (!days.ok) return;
    expect(days.data).toHaveLength(1);
    expect(days.data[0]?.orders[0]?.id).toBe(created.ok ? created.data.id : '');
  });
});

describe('клиенты и деньги заказа', () => {
  it('учитывает предоплату и долг', async () => {
    const client = await clients.createClient(profileId, { name: 'Анна', phone: '+79990000000' });
    if (!client.ok) throw new Error(client.message);

    const created = await orders.createOrder(profileId, {
      clientId: client.data.id,
      deliverAt: deliverAt(),
      prepaymentCents: 50_000,
      discountCents: 10_000,
      items: [{ recipeId: cakeRecipe.id, weightMilli: 2 * KG }],
    });

    expect(created.ok).toBe(true);
    if (!created.ok) return;

    expect(created.data.discountCents).toBe(10_000);
    expect(created.data.priceCents).toBe(197_200 - 10_000);
    expect(created.data.paidCents).toBe(50_000);
    expect(created.data.dueCents).toBe(137_200);

    const payments = await testDb.payments.where('profileId').equals(profileId).toArray();
    expect(payments).toHaveLength(1);
    expect(payments[0]?.amountCents).toBe(50_000);
    expect(payments[0]?.kind).toBe('prepayment');
  });

  it('пересчитывает статистику клиента после выдачи', async () => {
    const client = await clients.createClient(profileId, { name: 'Ирина' });
    if (!client.ok) throw new Error(client.message);

    const created = await orders.createOrder(profileId, {
      clientId: client.data.id,
      deliverAt: deliverAt(),
      items: [{ recipeId: cakeRecipe.id, weightMilli: 1 * KG }],
    });
    if (!created.ok) throw new Error(created.message);

    for (const status of ['in_progress', 'ready', 'delivered'] as const) {
      const step = await orders.changeStatus(profileId, created.data.id, status);
      expect(step.ok).toBe(true);
    }

    const fresh = await clients.getClient(profileId, client.data.id);
    expect(fresh.ok && fresh.data.ordersCount).toBe(1);
    expect(fresh.ok && fresh.data.totalSpentCents).toBe(created.data.priceCents);
  });

  it('цена торца считается конструктором, а не наценкой', async () => {
    const cake = await (await import('@/services/cake.service')).createCake(profileId, {
      recipeId: cakeRecipe.id,
      name: 'Медовик',
      basePricePerKgCents: 200_000,
      minWeightGrams: 1000,
      stepWeightGrams: 500,
    });
    if (!cake.ok) throw new Error(cake.message);

    const created = await orders.createOrder(profileId, {
      deliverAt: deliverAt(),
      items: [{ cakeId: cake.data.id, weightMilli: 1_200_000 }],
    });

    expect(created.ok).toBe(true);
    if (!created.ok) return;
    // вес нормализован к 1,5 кг × 2000 ₽/кг = 300 000 копеек
    expect(created.data.weightMilli).toBe(1_500_000);
    expect(created.data.priceCents).toBe(300_000);
  });
});
