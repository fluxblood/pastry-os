import { mulRatioCents } from '@/domain/money';
import type { Cents, Expense, ExpenseCategory, Id, Payment, PaymentKind, PaymentMethod, PnL, Result } from '@/domain/types';
import { fail, ok } from '@/domain/types';
import { REVENUE_STATUSES } from '@/domain/order-machine';
import { buildEntity, listScoped, touchEntity } from '@/db/repositories/base';
import { newIdempotencyKey } from '@/lib/id';
import { emitDataChanged } from '@/lib/events';
import { toDateKey } from '@/lib/date';
import { getDb } from './db-context';
import { logChange, withIdempotency } from './operations';
import { recalcClientStats } from './client.service';

/**
 * FinanceService: деньги в целых копейках.
 *
 * Главное правило против двойного учёта:
 *   закупка — это актив (увеличивает склад), а не расход периода;
 *   расходом становится себестоимость (COGS) закрытого заказа;
 *   таблица `expenses` — отдельные траты (аренда, реклама…), которые не пересекаются с COGS.
 */

export interface PnLParams {
  from: number;
  to: number;
}

export interface PnLResult extends PnL {
  purchasesInPeriodCents: Cents;
  ordersCount: number;
  averageCheckCents: Cents;
}

export async function pnl(profileId: Id, { from, to }: PnLParams): Promise<Result<PnLResult>> {
  const db = getDb();
  const [orders, expenses, purchases, payments] = await Promise.all([
    listScoped(db.orders, profileId),
    listScoped(db.expenses, profileId),
    listScoped(db.purchases, profileId),
    listScoped(db.payments, profileId),
  ]);

  const revenueOrders = orders.filter((order) => {
    if (!REVENUE_STATUSES.includes(order.status)) return false;
    const at = order.completedAt ?? order.deliverAt;
    return at >= from && at <= to;
  });

  const revenueCents = revenueOrders.reduce((sum, order) => sum + order.priceCents, 0);
  const cogsCents = revenueOrders.reduce((sum, order) => sum + order.costCents, 0);
  const grossProfitCents = revenueCents - cogsCents;

  const periodExpenses = expenses.filter((expense) => expense.spentAt >= from && expense.spentAt <= to);
  const expensesCents = periodExpenses.reduce((sum, expense) => sum + expense.amountCents, 0);
  const purchasesCents = purchases
    .filter((purchase) => purchase.status !== 'cancelled' && purchase.purchasedAt >= from && purchase.purchasedAt <= to)
    .reduce((sum, purchase) => sum + purchase.totalCents, 0);

  const activeOrders = orders.filter((order) => order.status !== 'cancelled' && order.status !== 'draft');
  const receivablesCents = activeOrders.reduce((sum, order) => sum + Math.max(order.dueCents, 0), 0);

  const periodPayments = payments.filter((payment) => payment.paidAt >= from && payment.paidAt <= to);
  const prepaymentsCents = periodPayments
    .filter((payment) => payment.kind === 'prepayment')
    .reduce((sum, payment) => sum + payment.amountCents, 0);
  const netCashCents = periodPayments.reduce(
    (sum, payment) => sum + (payment.kind === 'refund' ? -payment.amountCents : payment.amountCents),
    0,
  );

  const byDayMap = new Map<string, { revenueCents: number; cogsCents: number }>();
  for (const order of revenueOrders) {
    const key = toDateKey(order.completedAt ?? order.deliverAt);
    const bucket = byDayMap.get(key) ?? { revenueCents: 0, cogsCents: 0 };
    bucket.revenueCents += order.priceCents;
    bucket.cogsCents += order.costCents;
    byDayMap.set(key, bucket);
  }

  const byDay = [...byDayMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, bucket]) => ({
      date,
      revenueCents: bucket.revenueCents,
      cogsCents: bucket.cogsCents,
      profitCents: bucket.revenueCents - bucket.cogsCents,
    }));

  return ok({
    revenueCents,
    cogsCents,
    grossProfitCents,
    marginBp: revenueCents > 0 ? mulRatioCents(grossProfitCents, 10_000, revenueCents) : 0,
    expensesCents,
    purchasesCents,
    prepaymentsCents,
    netCashCents,
    receivablesCents,
    byDay,
    purchasesInPeriodCents: purchasesCents,
    ordersCount: revenueOrders.length,
    averageCheckCents: revenueOrders.length > 0 ? Math.round(revenueCents / revenueOrders.length) : 0,
  });
}

/* -------------------------------- платежи ------------------------------- */

export interface PaymentInput {
  orderId: Id;
  amountCents: Cents;
  kind: PaymentKind;
  method: PaymentMethod;
  paidAt?: number;
  note?: string;
}

export async function addPayment(profileId: Id, input: PaymentInput, idempotencyKey?: string): Promise<Result<Payment>> {
  const db = getDb();
  if (input.amountCents <= 0) return fail('VALIDATION', 'Сумма должна быть больше нуля');
  const key = idempotencyKey ?? newIdempotencyKey('payment', profileId);

  return withIdempotency(
    db,
    {
      profileId,
      key,
      type: 'finance.addPayment',
      tables: [db.payments, db.orders, db.clients],
      replay: async (refId) => {
        const payment = await db.payments.get(refId);
        if (!payment) return fail('NOT_FOUND', 'Платёж не найден');
        return ok(payment);
      },
    },
    async () => {
      const order = await db.orders.get(input.orderId);
      if (!order || order.profileId !== profileId) return fail('NOT_FOUND', 'Заказ не найден');
      if (order.status === 'cancelled') return fail('ORDER_LOCKED', 'Заказ отменён');

      const payment = buildEntity<Payment>(profileId, {
        orderId: order.id,
        amountCents: input.amountCents,
        kind: input.kind,
        method: input.method,
        paidAt: input.paidAt ?? Date.now(),
        note: input.note?.trim() ?? '',
        idempotencyKey: key,
      }) as Payment;

      await db.payments.add(payment);

      const paidDelta = input.kind === 'refund' ? -input.amountCents : input.amountCents;
      const nextPaid = Math.max(0, order.paidCents + paidDelta);
      const updated = touchEntity(order, {
        paidCents: nextPaid,
        dueCents: Math.max(0, order.priceCents - nextPaid),
      });
      await db.orders.put(updated);

      if (updated.clientId) await recalcClientStats(profileId, updated.clientId);
      await logChange(db, profileId, 'orders', updated.id, 'update', updated.rev);
      emitDataChanged();
      return ok({ value: payment, refId: payment.id });
    },
  );
}

export async function listPayments(profileId: Id, orderId: Id): Promise<Payment[]> {
  const rows = await getDb().payments.where('[profileId+orderId]').equals([profileId, orderId]).toArray();
  return rows.sort((a, b) => b.paidAt - a.paidAt);
}

/* -------------------------------- расходы ------------------------------- */

export interface ExpenseInput {
  category: ExpenseCategory;
  amountCents: Cents;
  spentAt?: number;
  note?: string;
}

export async function recordExpense(profileId: Id, input: ExpenseInput, idempotencyKey?: string): Promise<Result<Expense>> {
  const db = getDb();
  if (input.amountCents <= 0) return fail('VALIDATION', 'Сумма должна быть больше нуля');
  const key = idempotencyKey ?? newIdempotencyKey('expense', profileId);

  return withIdempotency(
    db,
    {
      profileId,
      key,
      type: 'finance.expense',
      tables: [db.expenses],
      replay: async (refId) => {
        const expense = await db.expenses.get(refId);
        if (!expense) return fail('NOT_FOUND', 'Расход не найден');
        return ok(expense);
      },
    },
    async () => {
      const expense = buildEntity<Expense>(profileId, {
        category: input.category,
        amountCents: input.amountCents,
        spentAt: input.spentAt ?? Date.now(),
        note: input.note?.trim() ?? '',
        purchaseId: null,
      }) as Expense;

      await db.expenses.add(expense);
      emitDataChanged();
      return ok({ value: expense, refId: expense.id });
    },
  );
}

export async function listExpenses(profileId: Id, range?: { from: number; to: number }): Promise<Expense[]> {
  const rows = await listScoped(getDb().expenses, profileId);
  return rows
    .filter((expense) => (range ? expense.spentAt >= range.from && expense.spentAt <= range.to : true))
    .sort((a, b) => b.spentAt - a.spentAt);
}

export async function deleteExpense(profileId: Id, expenseId: Id): Promise<Result<void>> {
  const db = getDb();
  const expense = await db.expenses.get(expenseId);
  if (!expense || expense.profileId !== profileId) return fail('NOT_FOUND', 'Расход не найден');
  await db.expenses.delete(expenseId);
  emitDataChanged();
  return ok(undefined);
}

/* ------------------------------ задолженность --------------------------- */

export interface ReceivableRow {
  orderId: Id;
  number: string;
  clientName: string;
  dueCents: Cents;
  deliverAt: number;
  status: string;
}

export async function receivables(profileId: Id): Promise<Result<ReceivableRow[]>> {
  const db = getDb();
  const [orders, clients] = await Promise.all([
    listScoped(db.orders, profileId),
    listScoped(db.clients, profileId),
  ]);
  const nameById = new Map(clients.map((client) => [client.id, client.name]));

  const rows = orders
    .filter((order) => order.status !== 'cancelled' && order.status !== 'draft' && order.dueCents > 0)
    .map((order) => ({
      orderId: order.id,
      number: order.number,
      clientName: order.clientId ? (nameById.get(order.clientId) ?? 'клиент') : 'Без клиента',
      dueCents: order.dueCents,
      deliverAt: order.deliverAt,
      status: order.status,
    }))
    .sort((a, b) => b.dueCents - a.dueCents);

  return ok(rows);
}

/* ------------------------------- аналитика ------------------------------ */

export interface TopItemRow {
  name: string;
  ordersCount: number;
  revenueCents: Cents;
  profitCents: Cents;
}

export async function topItems(profileId: Id, range: PnLParams, limit = 5): Promise<Result<TopItemRow[]>> {
  const db = getDb();
  const [orders, items, recipes] = await Promise.all([
    listScoped(db.orders, profileId),
    listScoped(db.orderItems, profileId),
    listScoped(db.recipes, profileId),
  ]);

  const recipeNames = new Map(recipes.map((recipe) => [recipe.id, recipe.name]));
  const revenueOrders = orders.filter((order) => {
    if (!REVENUE_STATUSES.includes(order.status)) return false;
    const at = order.completedAt ?? order.deliverAt;
    return at >= range.from && at <= range.to;
  });
  const orderIds = new Set(revenueOrders.map((order) => order.id));

  const aggregated = new Map<string, TopItemRow>();
  for (const item of items) {
    if (!orderIds.has(item.orderId)) continue;
    const name = item.recipeId ? (recipeNames.get(item.recipeId) ?? 'рецепт') : 'торт';
    const row = aggregated.get(name) ?? { name, ordersCount: 0, revenueCents: 0, profitCents: 0 };
    row.ordersCount += item.qty;
    row.revenueCents += item.unitPriceCents * item.qty;
    row.profitCents += item.unitPriceCents * item.qty - item.costCents;
    aggregated.set(name, row);
  }

  return ok([...aggregated.values()].sort((a, b) => b.revenueCents - a.revenueCents).slice(0, limit));
}

export interface ExpenseByCategory {
  category: ExpenseCategory;
  amountCents: Cents;
}

export async function expensesByCategory(profileId: Id, range: PnLParams): Promise<Result<ExpenseByCategory[]>> {
  const expenses = await listExpenses(profileId, range);
  const map = new Map<ExpenseCategory, Cents>();
  for (const expense of expenses) {
    map.set(expense.category, (map.get(expense.category) ?? 0) + expense.amountCents);
  }
  return ok([...map.entries()].map(([category, amountCents]) => ({ category, amountCents })).sort((a, b) => b.amountCents - a.amountCents));
}
