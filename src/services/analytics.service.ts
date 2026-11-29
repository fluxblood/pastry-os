import { mulRatioCents } from '@/domain/money';
import type { Cents, Id, MilliQty, OrderStatus } from '@/domain/types';
import { endOfMonth, startOfDay, endOfDay, startOfMonth } from '@/lib/date';
import { getDb } from './db-context';

export interface DashboardOrder {
  id: Id;
  number: string;
  clientName: string;
  status: OrderStatus;
  priceCents: Cents;
  deliverAt: number;
  weightMilli: MilliQty;
}

export interface DashboardData {
  /** Заказы, которые нужно выдать сегодня. */
  todayOrders: DashboardOrder[];
  /** Ближайшие заказы (после сегодняшних). */
  upcomingOrders: DashboardOrder[];
  activeOrdersCount: number;
  overdueOrdersCount: number;
  revenueMonthCents: Cents;
  costMonthCents: Cents;
  profitMonthCents: Cents;
  receivablesCents: Cents;
  stockValueCents: Cents;
  productsCount: number;
  lowStockCount: number;
  recipesCount: number;
  clientsCount: number;
  lastBackupAt: number | null;
  backupOverdue: boolean;
  backupReminderDays: number;
}

const REVENUE_STATUSES: OrderStatus[] = ['delivered', 'completed'];

/**
 * Сводка для главного экрана. Только чтение — без побочных эффектов.
 */
export async function loadDashboard(profileId: Id, backupReminderDays: number): Promise<DashboardData> {
  const db = getDb();
  const now = Date.now();
  const todayStart = startOfDay(now);
  const todayEnd = endOfDay(now);
  const monthStart = startOfMonth(now);
  const monthEnd = endOfMonth(now);

  const [orders, clients, products, recipes, backups] = await Promise.all([
    db.orders.where('profileId').equals(profileId).toArray(),
    db.clients.where('profileId').equals(profileId).count(),
    db.products.where('profileId').equals(profileId).toArray(),
    db.recipes.where('profileId').equals(profileId).count(),
    db.backupMetadata.where('profileId').equals(profileId).toArray(),
  ]);

  const aliveOrders = orders.filter((order) => order.deletedAt === null);
  const numberToClient = await clientNames(profileId);

  const activeStatuses: OrderStatus[] = ['confirmed', 'in_progress', 'ready'];
  const toDashboardOrder = (order: (typeof aliveOrders)[number]): DashboardOrder => ({
    id: order.id,
    number: order.number,
    clientName: order.clientId ? (numberToClient.get(order.clientId) ?? 'Без клиента') : 'Без клиента',
    status: order.status,
    priceCents: order.priceCents,
    deliverAt: order.deliverAt,
    weightMilli: order.weightMilli,
  });

  const todayOrders = aliveOrders
    .filter(
      (order) =>
        order.deliverAt >= todayStart &&
        order.deliverAt <= todayEnd &&
        (activeStatuses.includes(order.status) || order.status === 'completed' || order.status === 'delivered'),
    )
    .sort((a, b) => a.deliverAt - b.deliverAt)
    .map(toDashboardOrder);

  const upcomingOrders = aliveOrders
    .filter((order) => order.deliverAt > todayEnd && activeStatuses.includes(order.status))
    .sort((a, b) => a.deliverAt - b.deliverAt)
    .slice(0, 5)
    .map(toDashboardOrder);

  const overdueOrdersCount = aliveOrders.filter(
    (order) => activeStatuses.includes(order.status) && order.deliverAt < todayStart,
  ).length;

  const monthOrders = aliveOrders.filter(
    (order) =>
      REVENUE_STATUSES.includes(order.status) &&
      order.completedAt !== null &&
      order.completedAt >= monthStart &&
      order.completedAt <= monthEnd,
  );
  const revenueMonthCents = monthOrders.reduce((sum, order) => sum + order.priceCents, 0);
  const costMonthCents = monthOrders.reduce((sum, order) => sum + order.costCents, 0);

  const receivablesCents = aliveOrders
    .filter((order) => order.status !== 'cancelled' && order.status !== 'draft')
    .reduce((sum, order) => sum + Math.max(order.dueCents, 0), 0);

  const aliveProducts = products.filter((product) => product.deletedAt === null && !product.isArchived);
  const stockValueCents = aliveProducts.reduce(
    (sum, product) => sum + mulRatioCents(product.avgCostPer1000Cents, product.qtyMilli, 1_000_000),
    0,
  );
  const lowStockCount = aliveProducts.filter(
    (product) => product.minQtyMilli > 0 && product.qtyMilli < product.minQtyMilli,
  ).length;

  const aliveBackups = backups.filter((backup) => backup.deletedAt === null);
  const lastBackupAt = aliveBackups.length > 0 ? Math.max(...aliveBackups.map((backup) => backup.createdAt)) : null;
  const daysSinceBackup = lastBackupAt === null ? Number.POSITIVE_INFINITY : (now - lastBackupAt) / 86_400_000;

  return {
    todayOrders,
    upcomingOrders,
    activeOrdersCount: aliveOrders.filter((order) => activeStatuses.includes(order.status)).length,
    overdueOrdersCount,
    revenueMonthCents,
    costMonthCents,
    profitMonthCents: revenueMonthCents - costMonthCents,
    receivablesCents,
    stockValueCents,
    productsCount: aliveProducts.length,
    lowStockCount,
    recipesCount: recipes,
    clientsCount: clients,
    lastBackupAt,
    backupOverdue: aliveOrders.length + aliveProducts.length > 0 && daysSinceBackup > backupReminderDays,
    backupReminderDays,
  };
}

async function clientNames(profileId: Id): Promise<Map<Id, string>> {
  const db = getDb();
  const clients = await db.clients.where('profileId').equals(profileId).toArray();
  return new Map(clients.filter((client) => client.deletedAt === null).map((client) => [client.id, client.name]));
}
