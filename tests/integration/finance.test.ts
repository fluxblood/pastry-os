import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PastryDb } from '@/db/db';
import { setActiveDb } from '@/services/db-context';
import * as catalog from '@/services/catalog.service';
import * as inventory from '@/services/inventory.service';
import * as purchases from '@/services/purchase.service';
import * as recipes from '@/services/recipe.service';
import * as orders from '@/services/order.service';
import * as finance from '@/services/finance.service';
import { updateSettings } from '@/services/settings.service';
import type { Id, Product, Recipe } from '@/domain/types';

let testDb: PastryDb;
let profileId: Id;
let cakeRecipe: Recipe;
let cheese: Product;

const KG = 1_000_000;
const G = 1000;

beforeEach(async () => {
  testDb = new PastryDb(`fin-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  setActiveDb(testDb);
  await testDb.open();
  profileId = 'profile-finance';

  await updateSettings(profileId, { defaultMarkupBp: 10_000, laborRatePerHourCents: 0 });

  const created = await catalog.createProduct(profileId, {
    name: 'Сливочный сыр',
    categoryId: null,
    supplierId: null,
    kind: 'raw',
    baseUnit: 'g',
    initialPricePer1000Cents: 60_000,
  });
  if (!created.ok) throw new Error(created.message);
  cheese = created.data;

  const stocked = await inventory.adjust(profileId, { productId: cheese.id, newQtyMilli: 20 * 1000 * G, reason: 'Старт' });
  if (!stocked.ok) throw new Error(stocked.message);

  const recipe = await recipes.createRecipe(profileId, { name: 'Торт', kind: 'cake', baseUnit: 'g', outputWeight: 1000 });
  if (!recipe.ok) throw new Error(recipe.message);
  const item = await recipes.addItem(profileId, recipe.data.id, {
    itemType: 'product',
    refId: cheese.id,
    qty: 1000,
    unit: 'g',
  });
  if (!item.ok) throw new Error(item.message);
  cakeRecipe = recipe.data;
});

afterEach(async () => {
  await testDb.delete();
});

const monthRange = () => {
  const now = Date.now();
  return { from: now - 30 * 86_400_000, to: now + 86_400_000 };
};

async function makeOrder(weightKg = 1, prepayment = 0): Promise<Id> {
  const created = await orders.createOrder(profileId, {
    deliverAt: Date.now() + 86_400_000,
    prepaymentCents: prepayment,
    items: [{ recipeId: cakeRecipe.id, weightMilli: weightKg * KG }],
  });
  if (!created.ok) throw new Error(created.message);
  return created.data.id;
}

async function deliver(orderId: Id) {
  for (const status of ['in_progress', 'ready', 'delivered', 'completed'] as const) {
    const step = await orders.changeStatus(profileId, orderId, status);
    if (!step.ok) throw new Error(`${status}: ${step.message}`);
  }
}

describe('финансы: P&L без двойного учёта', () => {
  it('закупка не является расходом и не уменьшает прибыль', async () => {
    const purchase = await purchases.createPurchase(profileId, {
      supplierId: null,
      purchasedAt: Date.now(),
      paymentMethod: 'cash',
      paidCents: 85_000,
      lines: [{ productId: cheese.id, qtyMilli: 5 * 1000 * G, pricePer1000Cents: 60_000 }],
    });
    expect(purchase.ok).toBe(true);

    const expense = await finance.recordExpense(profileId, { category: 'rent', amountCents: 50_000 });
    expect(expense.ok).toBe(true);

    const report = await finance.pnl(profileId, monthRange());
    expect(report.ok).toBe(true);
    if (!report.ok) return;

    expect(report.data.purchasesCents).toBe(300_000); // 5 кг × 600 ₽
    expect(report.data.expensesCents).toBe(50_000); // только аренда
    expect(report.data.revenueCents).toBe(0);
    expect(report.data.grossProfitCents).toBe(0);
    // покупки не попали в расходы — ключевой инвариант
    expect(report.data.grossProfitCents - report.data.expensesCents).toBe(-50_000);
  });

  it('доставленный заказ даёт выручку, COGS и валовую прибыль', async () => {
    const orderId = await makeOrder(2);
    await deliver(orderId);

    const report = await finance.pnl(profileId, monthRange());
    expect(report.ok).toBe(true);
    if (!report.ok) return;

    // 2 кг × 600 ₽ = 1200 ₽ себестоимости, наценка 100 % → 2400 ₽
    expect(report.data.cogsCents).toBe(120_000);
    expect(report.data.revenueCents).toBe(240_000);
    expect(report.data.grossProfitCents).toBe(120_000);
    expect(report.data.marginBp).toBe(5000);
    expect(report.data.ordersCount).toBe(1);
    expect(report.data.averageCheckCents).toBe(240_000);
  });

  it('отменённый заказ не попадает в выручку', async () => {
    const orderId = await makeOrder(1);
    await orders.cancelOrder(profileId, orderId, { reason: 'Тест' });

    const report = await finance.pnl(profileId, monthRange());
    expect(report.ok).toBe(true);
    if (!report.ok) return;
    expect(report.data.revenueCents).toBe(0);
    expect(report.data.cogsCents).toBe(0);
  });

  it('собирает выручку по дням', async () => {
    const first = await makeOrder(1);
    await deliver(first);

    const report = await finance.pnl(profileId, monthRange());
    expect(report.ok).toBe(true);
    if (!report.ok) return;
    expect(report.data.byDay).toHaveLength(1);
    expect(report.data.byDay[0]?.revenueCents).toBe(120_000);
    expect(report.data.byDay[0]?.profitCents).toBe(60_000);
  });
});

describe('финансы: оплаты и долги', () => {
  it('предоплата уменьшает долг, доплата закрывает его', async () => {
    const orderId = await makeOrder(1, 40_000);

    const debts = await finance.receivables(profileId);
    expect(debts.ok).toBe(true);
    if (!debts.ok) return;
    expect(debts.data).toHaveLength(1);
    // 120 000 цены − 40 000 предоплаты
    expect(debts.data[0]?.dueCents).toBe(80_000);

    const final = await finance.addPayment(profileId, {
      orderId,
      amountCents: 80_000,
      kind: 'final',
      method: 'card',
    });
    expect(final.ok).toBe(true);

    const order = await orders.getOrder(profileId, orderId);
    expect(order.ok && order.data.paidCents).toBe(120_000);
    expect(order.ok && order.data.dueCents).toBe(0);

    const after = await finance.receivables(profileId);
    expect(after.ok && after.data).toHaveLength(0);
  });

  it('возврат уменьшает кассу и увеличивает долг, но не выручку', async () => {
    const orderId = await makeOrder(1, 100_000);
    await deliver(orderId);

    const before = await finance.pnl(profileId, monthRange());
    expect(before.ok).toBe(true);
    if (!before.ok) return;

    const refund = await finance.addPayment(profileId, {
      orderId,
      amountCents: 30_000,
      kind: 'refund',
      method: 'cash',
    });
    expect(refund.ok).toBe(true);

    const after = await finance.pnl(profileId, monthRange());
    expect(after.ok).toBe(true);
    if (!after.ok) return;

    expect(after.data.revenueCents).toBe(before.data.revenueCents);
    expect(after.data.netCashCents).toBe(before.data.netCashCents - 30_000);
    // долг был 20 000, после возврата 30 000 стал 50 000
    expect(after.data.receivablesCents).toBe(50_000);
  });

  it('нельзя принять оплату по отменённому заказу', async () => {
    const orderId = await makeOrder(1);
    await orders.cancelOrder(profileId, orderId, { reason: 'Тест' });

    const payment = await finance.addPayment(profileId, { orderId, amountCents: 1000, kind: 'final', method: 'cash' });
    expect(payment.ok).toBe(false);
    if (!payment.ok) expect(payment.code).toBe('ORDER_LOCKED');
  });

  it('повторная оплата с тем же ключом не удваивает деньги', async () => {
    const orderId = await makeOrder(1);
    const first = await finance.addPayment(profileId, { orderId, amountCents: 10_000, kind: 'prepayment', method: 'cash' }, 'pay-key');
    const second = await finance.addPayment(profileId, { orderId, amountCents: 10_000, kind: 'prepayment', method: 'cash' }, 'pay-key');

    expect(first.ok && second.ok).toBe(true);
    if (first.ok && second.ok) expect(second.data.id).toBe(first.data.id);

    const order = await orders.getOrder(profileId, orderId);
    expect(order.ok && order.data.paidCents).toBe(10_000);
  });
});

describe('финансы: расходы и аналитика', () => {
  it('учитывает расходы по категориям', async () => {
    await finance.recordExpense(profileId, { category: 'rent', amountCents: 100_000 });
    await finance.recordExpense(profileId, { category: 'advertising', amountCents: 20_000 });

    const byCategory = await finance.expensesByCategory(profileId, monthRange());
    expect(byCategory.ok).toBe(true);
    if (!byCategory.ok) return;
    expect(byCategory.data[0]?.category).toBe('rent');
    expect(byCategory.data[0]?.amountCents).toBe(100_000);
    expect(byCategory.data).toHaveLength(2);
  });

  it('не принимает нулевой расход', async () => {
    const result = await finance.recordExpense(profileId, { category: 'rent', amountCents: 0 });
    expect(result.ok).toBe(false);
  });

  it('считает топ позиций по выручке', async () => {
    const first = await makeOrder(2);
    await deliver(first);
    const second = await makeOrder(1);
    await deliver(second);

    const top = await finance.topItems(profileId, monthRange());
    expect(top.ok).toBe(true);
    if (!top.ok) return;
    expect(top.data[0]?.name).toBe('Торт');
    expect(top.data[0]?.ordersCount).toBe(2);
    expect(top.data[0]?.revenueCents).toBe(240_000 + 120_000);
  });
});
