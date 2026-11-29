import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { formatCents, formatCentsShort } from '@/domain/money';
import { formatQty } from '@/domain/quantity';
import { ORDER_STATUS_LABELS, ORDER_STATUS_TONES } from '@/domain/order-machine';
import type { Order, OrderStatus } from '@/domain/types';
import {
  addMonths,
  endOfMonth,
  formatMonthTitle,
  formatTime,
  isSameDay,
  monthGrid,
  startOfMonth,
  toDateKey,
  weekdayLabels,
} from '@/lib/date';
import { navigate } from '@/lib/router';
import { listOrders } from '@/services/order.service';
import { listClients } from '@/services/client.service';
import { useAsyncQuery } from '@/hooks/useAsyncQuery';
import { useSessionStore } from '@/store/session.store';
import { Button, Chip, EmptyState, GlassCard, IconButton, PageHeader, cn } from '@/ui';
import { NewOrderSheet } from '@/features/orders/NewOrderSheet';

const ACTIVE: OrderStatus[] = ['confirmed', 'in_progress', 'ready'];

export function CalendarScreen() {
  const profile = useSessionStore((state) => state.profile);
  const [anchor, setAnchor] = useState(() => startOfMonth(Date.now()));
  const [selected, setSelected] = useState(() => toDateKey(Date.now()));
  const [createOpen, setCreateOpen] = useState(false);

  const { data, loading } = useAsyncQuery(
    async () => {
      const profileId = profile!.id;
      const [orders, clients] = await Promise.all([
        listOrders(profileId, { from: startOfMonth(anchor), to: endOfMonth(anchor) }),
        listClients(profileId),
      ]);
      return { orders, clients };
    },
    [profile?.id, anchor],
    { enabled: Boolean(profile) },
  );

  const clientNames = useMemo(() => new Map((data?.clients ?? []).map((client) => [client.id, client.name])), [data?.clients]);

  const byDay = useMemo(() => {
    const map = new Map<string, Order[]>();
    for (const order of data?.orders ?? []) {
      const key = toDateKey(order.deliverAt);
      const list = map.get(key) ?? [];
      list.push(order);
      map.set(key, list);
    }
    return map;
  }, [data?.orders]);

  const grid = useMemo(() => monthGrid(anchor), [anchor]);
  const monthTotal = (data?.orders ?? []).reduce((sum, order) => sum + (order.status === 'cancelled' ? 0 : order.priceCents), 0);
  const selectedOrders = byDay.get(selected) ?? [];

  if (!profile) return null;

  return (
    <div className="flex flex-col gap-4 px-4 pb-4 pt-2">
      <PageHeader
        title="Календарь"
        subtitle={`${formatMonthTitle(anchor)} · ${formatCentsShort(monthTotal)}`}
        right={
          <IconButton label="Новый заказ" onClick={() => setCreateOpen(true)}>
            <Plus size={19} />
          </IconButton>
        }
      />

      <GlassCard className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <IconButton label="Предыдущий месяц" onClick={() => setAnchor(addMonths(anchor, -1))}>
            <ChevronLeft size={18} />
          </IconButton>
          <span className="text-[14px] font-medium text-ink">{formatMonthTitle(anchor)}</span>
          <IconButton label="Следующий месяц" onClick={() => setAnchor(addMonths(anchor, 1))}>
            <ChevronRight size={18} />
          </IconButton>
        </div>

        <div className="grid grid-cols-7 gap-1 text-center">
          {weekdayLabels().map((label) => (
            <span key={label} className="text-[10.5px] uppercase tracking-[0.04em] text-ink-dim">
              {label}
            </span>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1">
          {grid.map((day) => {
            const key = toDateKey(day);
            const dayOrders = byDay.get(key) ?? [];
            const isCurrentMonth = new Date(day).getMonth() === new Date(anchor).getMonth();
            const isToday = isSameDay(day, Date.now());
            const isSelected = key === selected;
            const hasActive = dayOrders.some((order) => ACTIVE.includes(order.status));

            return (
              <button
                key={key}
                type="button"
                onClick={() => setSelected(key)}
                className={cn(
                  'flex h-11 flex-col items-center justify-center rounded-md text-[13px] transition-colors',
                  isSelected ? 'bg-[color:var(--accent)]/45 font-semibold text-ink' : 'text-ink-soft',
                  !isCurrentMonth && 'opacity-35',
                  isToday && !isSelected && 'ring-1 ring-[color:var(--accent-strong)]',
                )}
              >
                <span className="tabular-nums">{new Date(day).getDate()}</span>
                {dayOrders.length > 0 ? (
                  <span
                    className={cn(
                      'mt-0.5 h-1.5 w-1.5 rounded-full',
                      hasActive ? 'bg-[color:var(--accent-strong)]' : 'bg-[color:var(--ok)]',
                    )}
                  />
                ) : null}
              </button>
            );
          })}
        </div>
      </GlassCard>

      <div className="flex flex-col gap-2">
        <h2 className="px-1 text-[13px] font-semibold uppercase tracking-[0.08em] text-ink-soft">
          {selected === toDateKey(Date.now()) ? 'Сегодня' : selected}
        </h2>

        {loading ? (
          <GlassCard soft className="h-20 animate-pulse">
            <span className="sr-only">Загрузка</span>
          </GlassCard>
        ) : selectedOrders.length === 0 ? (
          <EmptyState
            title="На этот день пусто"
            description="Выберите другой день или создайте заказ на эту дату."
            action={
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                Новый заказ
              </Button>
            }
          />
        ) : (
          selectedOrders
            .sort((a, b) => a.deliverAt - b.deliverAt)
            .map((order) => (
              <GlassCard
                key={order.id}
                soft
                onClick={() => navigate(`/orders/${order.id}`)}
                className="flex items-center gap-3"
              >
                <div className="flex w-14 shrink-0 flex-col items-center">
                  <span className="text-[14px] font-semibold tabular-nums text-ink">{formatTime(order.deliverAt)}</span>
                  <span className="text-[11px] text-ink-dim">{formatQty(order.weightMilli, 'g')}</span>
                </div>
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[14px] font-medium text-ink">
                    {order.clientId ? clientNames.get(order.clientId) ?? 'клиент' : 'Без клиента'}
                  </span>
                  <span className="text-[12px] text-ink-soft">№{order.number}</span>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <span className="text-[13.5px] font-semibold tabular-nums text-ink">{formatCents(order.priceCents)}</span>
                  <Chip tone={ORDER_STATUS_TONES[order.status]}>{ORDER_STATUS_LABELS[order.status]}</Chip>
                </div>
              </GlassCard>
            ))
        )}
      </div>

      <NewOrderSheet
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(orderId) => navigate(`/orders/${orderId}`)}
      />
    </div>
  );
}
