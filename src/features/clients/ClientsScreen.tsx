import { useState } from 'react';
import { Plus, Users } from 'lucide-react';
import { formatCents } from '@/domain/money';
import { ORDER_STATUS_LABELS } from '@/domain/order-machine';
import type { Id } from '@/domain/types';
import { formatDayMonth } from '@/lib/date';
import { countLabel } from '@/lib/format';
import { navigate } from '@/lib/router';
import { createClient, listClients } from '@/services/client.service';
import { listOrders } from '@/services/order.service';
import { useAsyncQuery } from '@/hooks/useAsyncQuery';
import { useSessionStore } from '@/store/session.store';
import { useUiStore } from '@/store/ui.store';
import { Button, Chip, EmptyState, Field, GlassCard, IconButton, Input, PageHeader, Sheet } from '@/ui';

const formatDate = (timestamp: number): string => formatDayMonth(timestamp);

export function ClientsScreen() {
  const profile = useSessionStore((state) => state.profile);
  const notify = useUiStore((state) => state.notify);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({ name: '', phone: '', handle: '' });
  const [selectedId, setSelectedId] = useState<Id | null>(null);

  const { data, loading } = useAsyncQuery(() => listClients(profile!.id, query), [profile?.id, query], {
    enabled: Boolean(profile),
  });

  const history = useAsyncQuery(
    async () => {
      if (!profile || !selectedId) return null;
      const all = await listOrders(profile.id, { clientId: selectedId });
      return all.sort((a, b) => b.deliverAt - a.deliverAt);
    },
    [profile?.id, selectedId],
    { enabled: Boolean(profile && selectedId) },
  );

  if (!profile) return null;
  const clients = data ?? [];
  const selected = clients.find((client) => client.id === selectedId) ?? null;

  return (
    <div className="flex flex-col gap-4 px-4 pb-4 pt-2">
      <PageHeader
        title="Клиенты"
        subtitle={countLabel(clients.length, ['клиент', 'клиента', 'клиентов'])}
        right={
          <IconButton label="Новый клиент" onClick={() => setOpen(true)}>
            <Plus size={19} />
          </IconButton>
        }
      />

      <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Поиск по имени или телефону" />

      {loading ? (
        <GlassCard soft className="h-20 animate-pulse">
          <span className="sr-only">Загрузка</span>
        </GlassCard>
      ) : clients.length === 0 ? (
        <EmptyState
          icon={<Users size={22} />}
          title="Клиентов пока нет"
          description="Клиент создаётся автоматически при заказе или вручную здесь."
          action={<Button size="sm" onClick={() => setOpen(true)}>Добавить клиента</Button>}
        />
      ) : (
        <div className="flex flex-col gap-2">
          {clients.map((client) => (
            <GlassCard
              key={client.id}
              soft
              onClick={() => setSelectedId(client.id)}
              className="flex items-center gap-3"
            >
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[15px] font-medium text-ink">{client.name}</span>
                <span className="text-[12px] text-ink-soft">
                  {client.phone || 'без телефона'}
                  {client.ordersCount > 0 ? ` · ${countLabel(client.ordersCount, ['заказ', 'заказа', 'заказов'])}` : ''}
                </span>
              </div>
              <div className="flex flex-col items-end gap-1">
                {client.totalSpentCents > 0 ? (
                  <span className="text-[13px] font-medium tabular-nums text-ink">{formatCents(client.totalSpentCents)}</span>
                ) : null}
                {client.activeOrders > 0 ? <Chip tone="accent">активных: {client.activeOrders}</Chip> : null}
              </div>
            </GlassCard>
          ))}
        </div>
      )}

      <Button variant="ghost" onClick={() => navigate('/orders')}>
        К заказам
      </Button>

      <Sheet
        open={selectedId !== null}
        onClose={() => setSelectedId(null)}
        size="tall"
        title={selected?.name ?? 'Клиент'}
        description={selected?.phone || 'история заказов'}
      >
        <div className="flex flex-col gap-2">
          {history.data === null && selectedId ? (
            <GlassCard soft className="h-16 animate-pulse">
              <span className="sr-only">Загрузка</span>
            </GlassCard>
          ) : null}

          {(history.data ?? []).length === 0 && history.data !== null ? (
            <EmptyState title="Заказов пока нет" description="Первый заказ появится здесь с суммой и статусом." />
          ) : null}

          {(history.data ?? []).map((order) => (
            <button
              key={order.id}
              type="button"
              onClick={() => {
                setSelectedId(null);
                navigate(`/orders/${order.id}`);
              }}
              className="tab-press glass flex items-center justify-between gap-3 rounded-md p-3 text-left"
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-[14px] font-medium text-ink">№{order.number}</span>
                <span className="text-[12px] text-ink-soft">
                  {formatDate(order.deliverAt)} · {ORDER_STATUS_LABELS[order.status]}
                </span>
              </span>
              <span className="flex flex-col items-end">
                <span className="text-[14px] font-semibold tabular-nums text-ink">{formatCents(order.priceCents)}</span>
                {order.dueCents > 0 ? (
                  <span className="text-[11.5px] text-[color:var(--warn)]">долг {formatCents(order.dueCents)}</span>
                ) : null}
              </span>
            </button>
          ))}

          {selected && selected.totalSpentCents > 0 ? (
            <p className="px-1 pt-1 text-[12px] text-ink-dim">
              Всего оплачено: {formatCents(selected.totalSpentCents)} · заказов: {selected.ordersCount}
            </p>
          ) : null}
        </div>
      </Sheet>

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title="Новый клиент"
        footer={
          <>
            <Button variant="secondary" fullWidth onClick={() => setOpen(false)}>
              Отмена
            </Button>
            <Button
              fullWidth
              disabled={draft.name.trim().length === 0}
              onClick={async () => {
                const result = await createClient(profile.id, {
                  name: draft.name,
                  phone: draft.phone,
                  messenger: 'telegram',
                  messengerHandle: draft.handle,
                });
                if (!result.ok) {
                  notify(result.message, 'error');
                  return;
                }
                setOpen(false);
                setDraft({ name: '', phone: '', handle: '' });
                notify('Клиент добавлен', 'success');
              }}
            >
              Добавить
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label="Имя">
            <Input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} autoFocus />
          </Field>
          <Field label="Телефон">
            <Input
              value={draft.phone}
              onChange={(event) => setDraft({ ...draft, phone: event.target.value })}
              inputMode="tel"
              placeholder="+7 999 000-00-00"
            />
          </Field>
          <Field label="Мессенджер" hint="например, @nickname">
            <Input value={draft.handle} onChange={(event) => setDraft({ ...draft, handle: event.target.value })} />
          </Field>
        </div>
      </Sheet>
    </div>
  );
}
