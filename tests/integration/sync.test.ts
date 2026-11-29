import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PastryDb } from '@/db/db';
import { setActiveDb } from '@/services/db-context';
import * as catalog from '@/services/catalog.service';
import * as inventory from '@/services/inventory.service';
import * as recipes from '@/services/recipe.service';
import * as orders from '@/services/order.service';
import { createLocalOnlyAdapter, getSyncAdapter, pendingChanges, setSyncAdapter } from '@/services/sync/local-only.adapter';
import type { Id } from '@/domain/types';

let testDb: PastryDb;
const profileId: Id = 'profile-sync';

beforeEach(async () => {
  testDb = new PastryDb(`sync-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  setActiveDb(testDb);
  await testDb.open();
  setSyncAdapter(createLocalOnlyAdapter());
});

afterEach(async () => {
  await testDb.delete();
});

describe('порт синхронизации', () => {
  it('локальный адаптер ничего не отправляет и не отдаёт', async () => {
    const adapter = getSyncAdapter();
    expect(adapter.kind).toBe('local');
    expect(adapter.available).toBe(false);

    const pushed = await adapter.push(profileId, [
      { table: 'products', rowId: 'p1', op: 'create', rev: 1, at: Date.now() },
    ]);
    expect(pushed.ok && pushed.data.pushed).toBe(1);

    const pulled = await adapter.pull(profileId, 0);
    expect(pulled.ok && pulled.data).toEqual([]);
  });

  it('журнал изменений пополняется операциями сервисов', async () => {
    const product = await catalog.createProduct(profileId, {
      name: 'Сахар',
      categoryId: null,
      supplierId: null,
      kind: 'raw',
      baseUnit: 'g',
      initialPricePer1000Cents: 8500,
    });
    if (!product.ok) throw new Error(product.message);

    await inventory.adjust(profileId, { productId: product.data.id, newQtyMilli: 5_000_000, reason: 'Старт' });
    await catalog.updateProduct(profileId, product.data.id, { minQtyMilli: 1_000_000 });

    const changes = await pendingChanges(profileId);
    expect(changes.length).toBeGreaterThan(0);
    expect(changes.some((change) => change.table === 'products' && change.op === 'update')).toBe(true);
  });

  it('заказ и закупка оставляют записи в журнале для будущей синхронизации', async () => {
    const product = await catalog.createProduct(profileId, {
      name: 'Сыр',
      categoryId: null,
      supplierId: null,
      kind: 'raw',
      baseUnit: 'g',
      initialPricePer1000Cents: 60_000,
    });
    if (!product.ok) throw new Error(product.message);
    await inventory.adjust(profileId, { productId: product.data.id, newQtyMilli: 5_000_000, reason: 'Старт' });

    const recipe = await recipes.createRecipe(profileId, { name: 'Торт', kind: 'cake', baseUnit: 'g', outputWeight: 1000 });
    if (!recipe.ok) throw new Error(recipe.message);
    await recipes.addItem(profileId, recipe.data.id, { itemType: 'product', refId: product.data.id, qty: 1000, unit: 'g' });

    const order = await orders.createOrder(profileId, {
      deliverAt: Date.now() + 86_400_000,
      items: [{ recipeId: recipe.data.id, weightMilli: 1_000_000 }],
    });
    expect(order.ok).toBe(true);

    const changes = await pendingChanges(profileId);
    expect(changes.some((change) => change.table === 'orders' && change.op === 'create')).toBe(true);
    expect(changes.some((change) => change.table === 'products' && change.op === 'update')).toBe(true);
  });

  it('можно подменить адаптер, не меняя сервисы', async () => {
    const sent: string[] = [];
    setSyncAdapter({
      kind: 'remote',
      available: true,
      async push(_profileId, rows) {
        sent.push(...rows.map((row) => `${row.table}:${row.op}`));
        return { ok: true as const, data: { pushed: rows.length, cursor: Date.now() } };
      },
      async pull() {
        return { ok: true as const, data: [] };
      },
    });

    const adapter = getSyncAdapter();
    expect(adapter.kind).toBe('remote');
    await adapter.push(profileId, [{ table: 'orders', rowId: 'o1', op: 'create', rev: 1, at: Date.now() }]);
    expect(sent).toEqual(['orders:create']);
  });
});
