import type { OrderStatus, Result } from './types';
import { fail, ok } from './types';

/**
 * Статусная машина заказа.
 * Переходы фиксированы: нельзя «перепрыгнуть» производство или открыть закрытый заказ.
 */

export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  draft: ['confirmed', 'cancelled'],
  confirmed: ['in_progress', 'cancelled'],
  in_progress: ['ready', 'cancelled'],
  ready: ['delivered', 'cancelled'],
  delivered: ['completed'],
  completed: [],
  cancelled: [],
};

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  draft: 'Черновик',
  confirmed: 'Подтверждён',
  in_progress: 'В работе',
  ready: 'Готов',
  delivered: 'Выдан',
  completed: 'Закрыт',
  cancelled: 'Отменён',
};

export const ORDER_STATUS_TONES: Record<OrderStatus, 'neutral' | 'accent' | 'ok' | 'warn' | 'danger'> = {
  draft: 'neutral',
  confirmed: 'accent',
  in_progress: 'warn',
  ready: 'ok',
  delivered: 'ok',
  completed: 'neutral',
  cancelled: 'danger',
};

/** Статусы, при которых материалы уже списаны и заказ занимает склад. */
export const ACTIVE_STATUSES: OrderStatus[] = ['confirmed', 'in_progress', 'ready'];

/** Заказ считается выручкой только после выдачи. */
export const REVENUE_STATUSES: OrderStatus[] = ['delivered', 'completed'];

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_TRANSITIONS[from].includes(to);
}

export function assertTransition(from: OrderStatus, to: OrderStatus): Result<void> {
  if (canTransition(from, to)) return ok(undefined);
  return fail(
    'INVALID_TRANSITION',
    `Нельзя перейти из «${ORDER_STATUS_LABELS[from]}» в «${ORDER_STATUS_LABELS[to]}»`,
    { from, to, allowed: ORDER_TRANSITIONS[from] },
  );
}

export function isLocked(status: OrderStatus): boolean {
  return status === 'delivered' || status === 'completed' || status === 'cancelled';
}

export function nextStatuses(status: OrderStatus): OrderStatus[] {
  return ORDER_TRANSITIONS[status];
}

export interface StatusHistoryEntry {
  from: OrderStatus | null;
  to: OrderStatus;
  at: number;
  note?: string;
}

export function parseHistory(raw: string): StatusHistoryEntry[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry): entry is StatusHistoryEntry => {
      if (typeof entry !== 'object' || entry === null) return false;
      const candidate = entry as { to?: unknown; at?: unknown };
      return typeof candidate.to === 'string' && typeof candidate.at === 'number';
    });
  } catch {
    return [];
  }
}

export function appendHistory(raw: string, entry: StatusHistoryEntry): string {
  return JSON.stringify([...parseHistory(raw), entry]);
}
