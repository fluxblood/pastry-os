import type { Client, Id, Messenger, Result } from '@/domain/types';
import { fail, ok } from '@/domain/types';
import { buildEntity, listScoped, touchEntity } from '@/db/repositories/base';
import { emitDataChanged } from '@/lib/events';
import { getDb } from './db-context';
import { REVENUE_STATUSES } from '@/domain/order-machine';

/** Клиенты: карточка, история, пересчёт статистики по заказам. */

export interface ClientInput {
  name: string;
  phone?: string;
  messenger?: Messenger;
  messengerHandle?: string;
  birthday?: number | null;
  notes?: string;
}

export interface ClientWithStats extends Client {
  activeOrders: number;
  lastOrderAt: number | null;
}

export async function listClients(profileId: Id, query?: string): Promise<ClientWithStats[]> {
  const db = getDb();
  const [clients, orders] = await Promise.all([
    listScoped(db.clients, profileId),
    listScoped(db.orders, profileId),
  ]);

  const term = query?.trim().toLowerCase() ?? '';
  const rows = clients
    .filter((client) => (term ? client.name.toLowerCase().includes(term) || client.phone.includes(term) : true))
    .map((client) => {
      const clientOrders = orders.filter((order) => order.clientId === client.id && order.status !== 'cancelled');
      const lastOrderAt = clientOrders.length > 0 ? Math.max(...clientOrders.map((order) => order.deliverAt)) : null;
      return {
        ...client,
        activeOrders: clientOrders.filter((order) => order.status === 'confirmed' || order.status === 'in_progress' || order.status === 'ready').length,
        lastOrderAt,
      };
    });

  return rows.sort((a, b) => (b.lastOrderAt ?? 0) - (a.lastOrderAt ?? 0) || a.name.localeCompare(b.name, 'ru'));
}

export async function getClient(profileId: Id, id: Id): Promise<Result<Client>> {
  const client = await getDb().clients.get(id);
  if (!client || client.deletedAt !== null) return fail('NOT_FOUND', 'Клиент не найден');
  if (client.profileId !== profileId) return fail('PROFILE_MISMATCH', 'Клиент принадлежит другому профилю');
  return ok(client);
}

export async function createClient(profileId: Id, input: ClientInput): Promise<Result<Client>> {
  const db = getDb();
  const name = input.name.trim();
  if (!name) return fail('VALIDATION', 'Укажите имя клиента');

  const existing = await listScoped(db.clients, profileId);
  if (existing.some((client) => client.name.toLowerCase() === name.toLowerCase() && client.phone === (input.phone ?? '').trim())) {
    return fail('DUPLICATE', 'Такой клиент уже есть');
  }

  const client = buildEntity<Client>(profileId, {
    name,
    phone: input.phone?.trim() ?? '',
    messenger: input.messenger ?? 'none',
    messengerHandle: input.messengerHandle?.trim() ?? '',
    birthday: input.birthday ?? null,
    notes: input.notes?.trim() ?? '',
    ordersCount: 0,
    totalSpentCents: 0,
    firstOrderAt: null,
    tags: '',
  }) as Client;

  await db.clients.add(client);
  emitDataChanged();
  return ok(client);
}

export async function updateClient(profileId: Id, id: Id, patch: Partial<ClientInput>): Promise<Result<Client>> {
  const db = getDb();
  const found = await getClient(profileId, id);
  if (!found.ok) return found;

  const next = touchEntity(found.data, {
    ...patch,
    name: patch.name !== undefined ? patch.name.trim() : found.data.name,
  });
  if (!next.name) return fail('VALIDATION', 'Укажите имя клиента');

  await db.clients.put(next);
  emitDataChanged();
  return ok(next);
}

/** Пересчитывает статистику клиента по фактическим заказам. */
export async function recalcClientStats(profileId: Id, clientId: Id): Promise<Result<Client>> {
  const db = getDb();
  const client = await getClient(profileId, clientId);
  if (!client.ok) return client;

  const orders = await listScoped(db.orders, profileId, (order) => order.clientId === clientId);
  const counted = orders.filter((order) => REVENUE_STATUSES.includes(order.status));

  const next = touchEntity(client.data, {
    ordersCount: counted.length,
    totalSpentCents: counted.reduce((sum, order) => sum + order.priceCents, 0),
    firstOrderAt:
      counted.length > 0
        ? Math.min(...counted.map((order) => order.createdAt))
        : client.data.firstOrderAt,
  });

  await db.clients.put(next);
  return ok(next);
}

export async function findOrCreateClient(
  profileId: Id,
  input: { name: string; phone?: string; messenger?: Messenger; messengerHandle?: string },
): Promise<Result<Client>> {
  const db = getDb();
  const name = input.name.trim();
  if (!name) return fail('VALIDATION', 'Укажите имя клиента');

  const existing = await listScoped(db.clients, profileId);
  const match = existing.find(
    (client) =>
      client.name.toLowerCase() === name.toLowerCase() ||
      (input.phone !== undefined && input.phone.trim() !== '' && client.phone === input.phone.trim()),
  );
  if (match) return ok(match);

  return createClient(profileId, input);
}

export async function deleteClient(profileId: Id, id: Id): Promise<Result<void>> {
  const db = getDb();
  const orders = await listScoped(db.orders, profileId, (order) => order.clientId === id);
  if (orders.length > 0) return fail('IMMUTABLE', 'У клиента есть заказы — удаление запрещено');

  const found = await getClient(profileId, id);
  if (!found.ok) return fail<void>(found.code, found.message);

  await db.clients.delete(id);
  emitDataChanged();
  return ok(undefined);
}
