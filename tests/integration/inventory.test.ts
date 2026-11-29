import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PastryDb } from '@/db/db';
import { setActiveDb } from '@/services/db-context';
import * as catalog from '@/services/catalog.service';
import * as inventory from '@/services/inventory.service';
import * as purchases from '@/services/purchase.service';
import type { Id, Product } from '@/domain/types';

let testDb: PastryDb;
let profileId: Id;

beforeEach(async () => {
  testDb = new PastryDb(`inv-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  setActiveDb(testDb);
  await testDb.open();
  profileId = 'profile-1';
});

afterEach(async () => {
  await testDb.delete();
});

async function makeProduct(name: string, opts?: { baseUnit?: 'g' | 'ml' | 'pcs'; minQtyMilli?: number; packSizeMilli?: number }): Promise<Product> {
  const result = await catalog.createProduct(profileId, {
    name,
    categoryId: null,
    supplierId: null,
    kind: 'raw',
    baseUnit: opts?.baseUnit ?? 'g',
    minQtyMilli: opts?.minQtyMilli ?? 0,
    packSizeMilli: opts?.packSizeMilli ?? 0,
  });
  if (!result.ok) throw new Error(result.message);
  return result.data;
}

async function buy(product: Product, qtyMilli: number, pricePer1000Cents: number, extra?: { lossPercent?: number; at?: number; idem?: string }) {
  return purchases.createPurchase(
    profileId,
    {
      supplierId: null,
      purchasedAt: extra?.at ?? Date.now(),
      paymentMethod: 'cash',
      paidCents: 0,
      lines: [{ productId: product.id, qtyMilli, pricePer1000Cents, lossPercent: extra?.lossPercent ?? 0 }],
    },
    extra?.idem,
  );
}

describe('склад: движения и остатки', () => {
  it('приход увеличивает остаток и считает среднюю цену', async () => {
    const sugar = await makeProduct('Сахар');
    const purchase = await buy(sugar, 10_000_000, 8500); // 10 кг по 85 ₽/кг

    expect(purchase.ok).toBe(true);
    if (!purchase.ok) return;
    expect(purchase.data.totalCents).toBe(85_000); // 850 ₽
    expect(purchase.data.number).toMatch(/^P-\d{6}-01$/);

    const fresh = await catalog.getProduct(profileId, sugar.id);
    expect(fresh.ok && fresh.data.qtyMilli).toBe(10_000_000);
    expect(fresh.ok && fresh.data.avgCostPer1000Cents).toBe(8500);

    const movements = await inventory.listMovements(profileId);
    expect(movements).toHaveLength(1);
    expect(movements[0]?.type).toBe('purchase_in');
    expect(movements[0]?.qtyBefore).toBe(0);
    expect(movements[0]?.qtyAfter).toBe(10_000_000);
  });

  it('списание уменьшает остаток и фиксирует себестоимость', async () => {
    const sugar = await makeProduct('Сахар');
    await buy(sugar, 10_000_000, 8500);

    const written = await inventory.writeOff(profileId, { productId: sugar.id, qtyMilli: 2_000_000, reason: 'sample' });
    expect(written.ok).toBe(true);
    if (!written.ok) return;

    expect(written.data.type).toBe('write_off');
    expect(written.data.qtyBefore).toBe(10_000_000);
    expect(written.data.qtyAfter).toBe(8_000_000);
    expect(written.data.valueCents).toBe(-17_000); // 170 ₽

    const fresh = await catalog.getProduct(profileId, sugar.id);
    expect(fresh.ok && fresh.data.qtyMilli).toBe(8_000_000);
  });

  it('нельзя списать больше, чем есть', async () => {
    const sugar = await makeProduct('Сахар');
    await buy(sugar, 1_000_000, 8500);

    const result = await inventory.writeOff(profileId, { productId: sugar.id, qtyMilli: 5_000_000, reason: 'spoilage' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('INSUFFICIENT_STOCK');

    const fresh = await catalog.getProduct(profileId, sugar.id);
    expect(fresh.ok && fresh.data.qtyMilli).toBe(1_000_000);
  });

  it('повтор операции с тем же ключом не удваивает списание', async () => {
    const sugar = await makeProduct('Сахар');
    await buy(sugar, 10_000_000, 8500);

    const first = await inventory.writeOff(profileId, { productId: sugar.id, qtyMilli: 2_000_000, reason: 'sample' }, 'same-key');
    const second = await inventory.writeOff(profileId, { productId: sugar.id, qtyMilli: 2_000_000, reason: 'sample' }, 'same-key');

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (first.ok && second.ok) expect(second.data.id).toBe(first.data.id);

    const fresh = await catalog.getProduct(profileId, sugar.id);
    expect(fresh.ok && fresh.data.qtyMilli).toBe(8_000_000);

    const movements = await inventory.listMovements(profileId);
    expect(movements.filter((movement) => movement.type === 'write_off')).toHaveLength(1);
  });

  it('корректировка создаёт движение на дельту, а не перезапись', async () => {
    const sugar = await makeProduct('Сахар');
    await buy(sugar, 10_000_000, 8500);

    const adjusted = await inventory.adjust(profileId, { productId: sugar.id, newQtyMilli: 7_000_000, reason: 'Инвентаризация' });
    expect(adjusted.ok).toBe(true);
    if (!adjusted.ok) return;

    expect(adjusted.data.type).toBe('adjust_out');
    expect(adjusted.data.qtyDeltaMilli).toBe(-3_000_000);
    expect(adjusted.data.qtyAfter).toBe(7_000_000);
  });

  it('вторая закупка пересчитывает скользящую среднюю и пишет историю цен', async () => {
    const sugar = await makeProduct('Сахар');
    await buy(sugar, 8_000_000, 8500);
    await buy(sugar, 2_000_000, 10_000);

    const fresh = await catalog.getProduct(profileId, sugar.id);
    // (8e6*8500 + 2e6*10000) / 10e6 = 8800
    expect(fresh.ok && fresh.data.avgCostPer1000Cents).toBe(8800);
    expect(fresh.ok && fresh.data.lastPurchasePricePer1000Cents).toBe(10_000);

    const history = await testDb.priceHistory.where('profileId').equals(profileId).toArray();
    expect(history).toHaveLength(1);
    expect(history[0]?.oldPer1000Cents).toBe(8500);
    expect(history[0]?.newPer1000Cents).toBe(8800);
  });

  it('техпотери при приёмке списываются отдельным движением', async () => {
    const cheese = await makeProduct('Сливочный сыр');
    await buy(cheese, 1_000_000, 60_000, { lossPercent: 10 });

    const fresh = await catalog.getProduct(profileId, cheese.id);
    expect(fresh.ok && fresh.data.qtyMilli).toBe(900_000);

    const movements = await inventory.listMovements(profileId);
    expect(movements.map((movement) => movement.type).sort()).toEqual(['purchase_in', 'write_off']);
    expect(movements.find((movement) => movement.type === 'write_off')?.qtyDeltaMilli).toBe(-100_000);
  });

  it('проверка наличия считает дефицит и его стоимость', async () => {
    const sugar = await makeProduct('Сахар');
    const flour = await makeProduct('Мука');
    await buy(sugar, 5_000_000, 8500);
    await buy(flour, 1_000_000, 4000);

    const okReport = await inventory.checkAvailability(profileId, [
      { productId: sugar.id, qtyMilli: 2_000_000 },
      { productId: flour.id, qtyMilli: 500_000 },
    ]);
    expect(okReport.ok && okReport.data.sufficient).toBe(true);

    const report = await inventory.checkAvailability(profileId, [{ productId: sugar.id, qtyMilli: 12_000_000 }]);
    expect(report.ok).toBe(true);
    if (!report.ok) return;

    expect(report.data.sufficient).toBe(false);
    expect(report.data.lines).toHaveLength(1);
    const line = report.data.lines[0];
    expect(line?.shortageMilli).toBe(7_000_000);
    expect(line?.shortageCostCents).toBe(59_500); // 7 кг × 85 ₽
  });

  it('остаток сходится с журналом движений', async () => {
    const sugar = await makeProduct('Сахар');
    await buy(sugar, 10_000_000, 8500);
    await inventory.writeOff(profileId, { productId: sugar.id, qtyMilli: 1_500_000, reason: 'sample' });
    await inventory.adjust(profileId, { productId: sugar.id, newQtyMilli: 8_000_000, reason: 'Инвентаризация' });

    const movements = await inventory.listMovements(profileId);
    const total = movements.reduce((sum, movement) => sum + movement.qtyDeltaMilli, 0);

    const fresh = await catalog.getProduct(profileId, sugar.id);
    expect(fresh.ok && fresh.data.qtyMilli).toBe(total);
    expect(fresh.ok && fresh.data.qtyMilli).toBe(8_000_000);

    // каждое движение согласовано само с собой
    for (const movement of movements) {
      expect(movement.qtyBefore + movement.qtyDeltaMilli).toBe(movement.qtyAfter);
    }
  });

  it('стоимость склада и позиции ниже минимума', async () => {
    const sugar = await makeProduct('Сахар', { minQtyMilli: 5_000_000 });
    const flour = await makeProduct('Мука', { minQtyMilli: 100_000 });
    await buy(sugar, 10_000_000, 8500);
    await buy(flour, 50_000, 4000);

    const value = await inventory.stockValue(profileId);
    expect(value.costCents).toBe(85_000 + 200); // 850 ₽ + 2 ₽
    expect(value.totalPositions).toBe(2);
    expect(value.itemsBelowPar).toBe(1); // мука ниже минимума
  });
});

describe('закупки: отмена', () => {
  it('отмена возвращает товар на склад', async () => {
    const sugar = await makeProduct('Сахар');
    const purchase = await buy(sugar, 10_000_000, 8500);
    if (!purchase.ok) throw new Error(purchase.message);

    const cancelled = await purchases.cancelPurchase(profileId, purchase.data.id);
    expect(cancelled.ok).toBe(true);
    if (!cancelled.ok) return;
    expect(cancelled.data.status).toBe('cancelled');

    const fresh = await catalog.getProduct(profileId, sugar.id);
    expect(fresh.ok && fresh.data.qtyMilli).toBe(0);
  });

  it('нельзя отменить закупку, товар из которой уже израсходован', async () => {
    const sugar = await makeProduct('Сахар');
    const purchase = await buy(sugar, 1_000_000, 8500);
    if (!purchase.ok) throw new Error(purchase.message);

    await inventory.writeOff(profileId, { productId: sugar.id, qtyMilli: 800_000, reason: 'sample' });

    const cancelled = await purchases.cancelPurchase(profileId, purchase.data.id);
    expect(cancelled.ok).toBe(false);
    if (!cancelled.ok) expect(cancelled.code).toBe('INSUFFICIENT_STOCK');
  });

  it('повторное создание закупки с тем же ключом не дублирует приход', async () => {
    const sugar = await makeProduct('Сахар');
    const first = await buy(sugar, 1_000_000, 8500, { idem: 'purchase-key' });
    const second = await buy(sugar, 1_000_000, 8500, { idem: 'purchase-key' });

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (first.ok && second.ok) expect(second.data.id).toBe(first.data.id);

    const fresh = await catalog.getProduct(profileId, sugar.id);
    expect(fresh.ok && fresh.data.qtyMilli).toBe(1_000_000);

    const all = await purchases.listPurchases(profileId);
    expect(all).toHaveLength(1);
  });
});
