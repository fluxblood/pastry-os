import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PastryDb } from '@/db/db';
import { setActiveDb } from '@/services/db-context';
import * as catalog from '@/services/catalog.service';
import * as inventory from '@/services/inventory.service';
import * as recipes from '@/services/recipe.service';
import * as orders from '@/services/order.service';
import * as clients from '@/services/client.service';
import * as backup from '@/services/backup.service';
import { loadDashboard } from '@/services/analytics.service';
import * as profileService from '@/services/profile.service';
import type { Id } from '@/domain/types';

let testDb: PastryDb;
let profileId: Id;
let recipeId: Id;

const DAY = 86_400_000;

beforeEach(async () => {
  testDb = new PastryDb(`an-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  setActiveDb(testDb);
  await testDb.open();

  const profile = await profileService.createProfile({ name: 'Дана' });
  if (!profile.ok) throw new Error(profile.message);
  profileId = profile.data.id;

  const product = await catalog.createProduct(profileId, {
    name: 'Сливочный сыр',
    categoryId: null,
    supplierId: null,
    kind: 'raw',
    baseUnit: 'g',
    initialPricePer1000Cents: 60_000,
    minQtyMilli: 10_000_000,
  });
  if (!product.ok) throw new Error(product.message);

  await inventory.adjust(profileId, { productId: product.data.id, newQtyMilli: 5_000_000, reason: 'Старт' });
  const recipe = await recipes.createRecipe(profileId, { name: 'Торт', kind: 'cake', baseUnit: 'g', outputWeight: 1000 });
  if (!recipe.ok) throw new Error(recipe.message);
  recipeId = recipe.data.id;
  await recipes.addItem(profileId, recipeId, { itemType: 'product', refId: product.data.id, qty: 1000, unit: 'g' });
});

afterEach(async () => {
  await testDb.delete();
});

describe('дашборд', () => {
  it('собирает сводку дня: заказы, остатки, долги, напоминание о бэкапе', async () => {
    const client = await clients.createClient(profileId, { name: 'Анна' });
    if (!client.ok) throw new Error(client.message);

    const today = await orders.createOrder(profileId, {
      clientId: client.data.id,
      deliverAt: new Date(new Date().setHours(12, 0, 0, 0)).getTime(),
      prepaymentCents: 10_000,
      items: [{ recipeId, weightMilli: 1_000_000 }],
    });
    if (!today.ok) throw new Error(today.message);

    const upcoming = await orders.createOrder(profileId, {
      deliverAt: Date.now() + 3 * DAY,
      items: [{ recipeId, weightMilli: 2_000_000 }],
    });
    if (!upcoming.ok) throw new Error(upcoming.message);

    const data = await loadDashboard(profileId, 14);

    expect(data.todayOrders).toHaveLength(1);
    expect(data.todayOrders[0]?.clientName).toBe('Анна');
    expect(data.upcomingOrders).toHaveLength(1);
    expect(data.activeOrdersCount).toBe(2);
    expect(data.overdueOrdersCount).toBe(0);
    expect(data.clientsCount).toBe(1);

    // остаток 5 кг минус 1 кг и 2 кг = 2 кг по 600 ₽
    expect(data.stockValueCents).toBe(120_000);
    expect(data.productsCount).toBe(1);
    // минимум 10 кг при остатке 2 кг — позиция ниже порога
    expect(data.lowStockCount).toBe(1);

    // долги по обоим заказам
    expect(data.receivablesCents).toBe(today.data.dueCents + upcoming.data.dueCents);

    // бэкапов не было — напоминание должно быть
    expect(data.lastBackupAt).toBeNull();
    expect(data.backupOverdue).toBe(true);
  });

  it('снимает напоминание после резервной копии', async () => {
    await orders.createOrder(profileId, { deliverAt: Date.now() + DAY, items: [{ recipeId, weightMilli: 1_000_000 }] });
    const exported = await backup.createBackup(profileId);
    expect(exported.ok).toBe(true);

    const data = await loadDashboard(profileId, 14);
    expect(data.lastBackupAt).not.toBeNull();
    expect(data.backupOverdue).toBe(false);
  });

  it('считает выручку месяца по закрытым заказам', async () => {
    const created = await orders.createOrder(profileId, {
      deliverAt: Date.now(),
      items: [{ recipeId, weightMilli: 1_000_000 }],
    });
    if (!created.ok) throw new Error(created.message);

    for (const status of ['in_progress', 'ready', 'delivered', 'completed'] as const) {
      const step = await orders.changeStatus(profileId, created.data.id, status);
      if (!step.ok) throw new Error(step.message);
    }

    const data = await loadDashboard(profileId, 14);
    expect(data.revenueMonthCents).toBe(created.data.priceCents);
    expect(data.profitMonthCents).toBe(created.data.priceCents - created.data.costCents);
  });

  it('показывает просроченные заказы', async () => {
    await orders.createOrder(profileId, { deliverAt: Date.now() - 2 * DAY, items: [{ recipeId, weightMilli: 500_000 }] });
    const data = await loadDashboard(profileId, 14);
    expect(data.overdueOrdersCount).toBe(1);
    expect(data.todayOrders).toHaveLength(0);
  });
});
