import { useMemo, useState } from 'react';
import { CalendarDays, Plus } from 'lucide-react';
import { formatCents, formatCentsShort } from '@/domain/money';
import { formatQty } from '@/domain/quantity';
import { ORDER_STATUS_LABELS, ORDER_STATUS_TONES } from '@/domain/order-machine';
import type { Order, OrderStatus } from '@/domain/types';
import { formatRelativeDay, formatTime } from '@/lib/date';
import { countLabel } from '@/lib/format';
import { navigate, useRoute } from '@/lib/router';
import { listOrders } from '@/services/order.service';
import { listClients } from '@/services/client.service';
import { useAsyncQuery } from '@/hooks/useAsyncQuery';
import { useSessionStore } from '@/store/session.store';
import { Button, Chip, EmptyState, GlassCard, IconButton, Metric, PageHeader, Segmented } from '@/ui';
import { NewOrderSheet } from './NewOrderSheet';

type Filter = 'active' | 'all' | 'today';

const ACTIVE: OrderStatus[] = ['confirmed', 'in_progress', 'ready'];

export function OrdersScreen() {
  const profile = useSessionStore((state) => state.profile);
  const route = useRoute();
  const [filter, setFilter] = useState<Filter>('active');
  const [createOpen, setCreateOpen] = useState(() => route.params.get('new') === '1');

  const { data, loading } = useAsyncQuery(
    async () => {
      const profileId = profile!.id;
      const [orders, clients] = await Promise.all([listOrders(profileId), listClients(profileId)]);
      return { orders, clients };
    },
    [profile?.id],
    { enabled: Boolean(profile) },
  );

  const clientNames = useMemo(() => new Map((data?.clients ?? []).map((client) => [client.id, client.name])), [data?.clients]);

  const orders = useMemo(() => {
    const all = data?.orders ?? [];
    if (filter === 'all') return [...all].reverse();
    if (filter === 'today') {
      const today = new Date().toDateString();
      return all.filter((order) => new Date(order.deliverAt).toDateString() === today);
    }
    return all.filter((order) => ACTIVE.includes(order.status));
  }, [data?.orders, filter]);

  const totals = useMemo(() => {
    const all = (data?.orders ?? []).filter((order) => order.status !== 'cancelled');
    return {
      active: all.filter((order) => ACTIVE.includes(order.status)).length,
      revenue: all.filter((order) => order.status === 'delivered' || order.status === 'completed').reduce((sum, order) => sum + order.priceCents, 0),
      due: all.reduce((sum, order) => sum + Math.max(order.dueCents, 0), 0),
    };
  }, [data?.orders]);

  if (!profile) return null;

  return (
    <div className="flex flex-col gap-4 px-4 pb-4 pt-2">
      <PageHeader
        title="Заказы"
        subtitle={countLabel(orders.length, ['заказ', 'заказа', 'заказов'])}
        right={
          <div className="flex gap-2">
            <IconButton label="Календарь" onClick={() => navigate('/calendar')}>
              <CalendarDays size={19} />
            </IconButton>
            <IconButton label="Новый заказ" onClick={() => setCreateOpen(true)}>
              <Plus size={19} />
            </IconButton>
          </div>
        }
      />

      <GlassCard className="grid grid-cols-3 gap-3">
        <Metric label="Активных" value={`${totals.active}`} />
        <Metric label="Выручка" value={formatCentsShort(totals.revenue)} tone="ok" />
        <Metric label="Долги" value={formatCentsShort(totals.due)} tone={totals.due > 0 ? 'warn' : 'neutral'} />
      </GlassCard>

      <Segmented
        value={filter}
        options={[
          { value: 'active', label: 'Активные' },
          { value: 'today', label: 'Сегодня' },
          { value: 'all', label: 'Все' },
        ]}
        onChange={(value) => setFilter(value as Filter)}
      />

      {loading ? (
        <GlassCard soft className="h-24 animate-pulse">
          <span className="sr-only">Загрузка</span>
        </GlassCard>
      ) : orders.length === 0 ? (
        <EmptyState
          icon={<CalendarDays size={22} />}
          title="Заказов нет"
          description="Создайте первый заказ — материалы спишутся автоматически, а себестоимость зафиксируется."
          action={
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              Новый заказ
            </Button>
          }
        />
      ) : (
        <div className="flex flex-col gap-2">
          {orders.map((order) => (
            <OrderCard
              key={order.id}
              order={order}
              clientName={order.clientId ? clientNames.get(order.clientId) ?? 'клиент' : 'Без клиента'}
              onClick={() => navigate(`/orders/${order.id}`)}
            />
          ))}
        </div>
      )}

      <NewOrderSheet
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(orderId) => navigate(`/orders/${orderId}`)}
      />
    </div>
  );
}

function OrderCard({ order, clientName, onClick }: { order: Order; clientName: string; onClick: () => void }) {
  return (
    <GlassCard soft onClick={onClick} className="flex items-start gap-3">
      <div className="flex w-16 shrink-0 flex-col items-center rounded-md bg-[color:var(--bg-sunken)] py-1.5">
        <span className="text-[15px] font-semibold tabular-nums text-ink">{formatTime(order.deliverAt)}</span>
        <span className="text-[11px] text-ink-dim">{formatRelativeDay(order.deliverAt)}</span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[15px] font-medium text-ink">{clientName}</span>
          <span className="text-[14px] font-semibold tabular-nums text-ink">{formatCents(order.priceCents)}</span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] text-ink-soft">
            №{order.number} · {formatQty(order.weightMilli, 'g')}
          </span>
          <Chip tone={ORDER_STATUS_TONES[order.status]}>{ORDER_STATUS_LABELS[order.status]}</Chip>
        </div>
        {order.dueCents > 0 && order.status !== 'cancelled' ? (
          <span className="text-[12px] text-[color:var(--warn)]">долг {formatCents(order.dueCents)}</span>
        ) : null}
      </div>
    </GlassCard>
  );
}
