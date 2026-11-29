import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, MessageCircle } from 'lucide-react';
import { formatBpAsPercent, formatCents } from '@/domain/money';
import { formatQty } from '@/domain/quantity';
import { ORDER_STATUS_LABELS, ORDER_STATUS_TONES, nextStatuses, parseHistory } from '@/domain/order-machine';
import type { Id, OrderStatus } from '@/domain/types';
import { formatFullDate, formatTime } from '@/lib/date';
import { navigate } from '@/lib/router';
import { cancelOrder, changeItemWeight, changeStatus, getOrderDetail } from '@/services/order.service';
import { getClient } from '@/services/client.service';
import { addPhoto, listPhotos, releasePhotos, removePhoto, type PhotoEntry } from '@/services/photo.service';
import { addPayment } from '@/services/finance.service';
import { parseCents } from '@/domain/money';
import { listProducts } from '@/services/catalog.service';
import { listRecipes } from '@/services/recipe.service';
import { useAsyncQuery } from '@/hooks/useAsyncQuery';
import { useSessionStore } from '@/store/session.store';
import { useUiStore } from '@/store/ui.store';
import {
  Button,
  Chip,
  Field,
  GlassCard,
  IconButton,
  Input,
  Metric,
  PageHeader,
  Section,
  Sheet,
  cn,
} from '@/ui';

const NEXT_LABEL: Partial<Record<OrderStatus, string>> = {
  confirmed: 'Подтвердить',
  in_progress: 'Начать производство',
  ready: 'Готов',
  delivered: 'Выдан',
  completed: 'Закрыть заказ',
};

export function OrderDetailScreen({ orderId }: { orderId: Id }) {
  const profile = useSessionStore((state) => state.profile);
  const notify = useUiStore((state) => state.notify);

  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('Клиент отменил');
  const [weightOpen, setWeightOpen] = useState(false);
  const [weightDraft, setWeightDraft] = useState('');
  const [payOpen, setPayOpen] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  const [payBusy, setPayBusy] = useState(false);
  const [busy, setBusy] = useState(false);

  const { data, error } = useAsyncQuery(
    async () => {
      const profileId = profile!.id;
      const detail = await getOrderDetail(profileId, orderId);
      if (!detail.ok) throw new Error(detail.message);
      const [products, recipes] = await Promise.all([listProducts(profileId), listRecipes(profileId)]);
      const client = detail.data.order.clientId ? await getClient(profileId, detail.data.order.clientId) : null;
      return { detail: detail.data, products, recipes, client: client?.ok ? client.data : null };
    },
    [orderId, profile?.id],
    { enabled: Boolean(profile) },
  );

  const recipeNames = useMemo(() => new Map((data?.recipes ?? []).map((recipe) => [recipe.id, recipe.name])), [data?.recipes]);
  const productNames = useMemo(() => new Map((data?.products ?? []).map((product) => [product.id, product.name])), [data?.products]);

  if (!profile) return null;

  if (error) {
    return (
      <div className="flex flex-col gap-3 px-4 pt-6">
        <PageHeader title="Заказ" subtitle="Не удалось открыть" />
        <GlassCard soft>{error}</GlassCard>
        <Button onClick={() => navigate('/orders')}>К заказам</Button>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="px-4 pt-6">
        <GlassCard soft className="h-24 animate-pulse">
          <span className="sr-only">Загрузка</span>
        </GlassCard>
      </div>
    );
  }

  const { order, items, materials, payments } = data.detail;
  const client = data.client;
  const history = parseHistory(order.statusHistory);

  const runStatus = async (next: OrderStatus) => {
    setBusy(true);
    const result = await changeStatus(profile.id, order.id, next);
    setBusy(false);
    if (!result.ok) {
      notify(result.message, 'error');
      return;
    }
    notify(`Статус: ${ORDER_STATUS_LABELS[next]}`, 'success');
  };

  return (
    <div className="flex flex-col gap-4 px-4 pb-6 pt-2">
      <PageHeader
        title={`Заказ ${order.number}`}
        subtitle={`${formatFullDate(order.deliverAt)}, ${formatTime(order.deliverAt)}`}
        right={
          <IconButton label="К заказам" onClick={() => navigate('/orders')}>
            <ChevronLeft size={20} />
          </IconButton>
        }
      />

      <div className="flex items-center gap-2">
        <Chip tone={ORDER_STATUS_TONES[order.status]}>{ORDER_STATUS_LABELS[order.status]}</Chip>
        <span className="text-[12.5px] text-ink-soft">{formatQty(order.weightMilli, 'g')}</span>
        {order.channel !== 'manual' ? <Chip tone="neutral">{order.channel}</Chip> : null}
      </div>

      <GlassCard className="grid grid-cols-2 gap-4">
        <Metric label="Цена" value={formatCents(order.priceCents)} />
        <Metric label="Себестоимость" value={formatCents(order.costCents)} hint={`маржа ${formatBpAsPercent(order.marginBp)}`} />
        <Metric label="Оплачено" value={formatCents(order.paidCents)} tone={(order.dueCents ?? 0) > 0 ? 'warn' : 'ok'} />
        <Metric label="Долг" value={formatCents(Math.max(order.dueCents, 0))} tone={order.dueCents > 0 ? 'danger' : 'neutral'} />
      </GlassCard>

      {client ? (
        <GlassCard soft onClick={() => navigate('/clients')} className="flex items-center gap-3">
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-[15px] font-medium text-ink">{client.name}</span>
            <span className="text-[12px] text-ink-soft">{client.phone || 'телефон не указан'}</span>
          </div>
          <MessageCircle size={17} className="text-ink-dim" />
        </GlassCard>
      ) : null}

      <Section title="Позиции">
        <GlassCard soft className="flex flex-col divide-y divide-[color:var(--stroke-soft)]">
          {items.map((item) => (
            <div key={item.id} className="flex items-center gap-2 py-2.5">
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[14px] text-ink">
                  {item.recipeId ? recipeNames.get(item.recipeId) ?? 'рецепт' : 'торт'}
                  {item.qty > 1 ? ` × ${item.qty}` : ''}
                </span>
                <span className="text-[12px] text-ink-soft">
                  {formatQty(item.weightMilli, 'g')} · себестоимость {formatCents(item.costCents)}
                </span>
              </div>
              <span className="text-[14px] font-medium tabular-nums text-ink">
                {formatCents(item.unitPriceCents * item.qty)}
              </span>
              {order.status === 'confirmed' || order.status === 'draft' ? (
                <button
                  type="button"
                  onClick={() => {
                    setWeightDraft(String(item.weightMilli / 1_000_000));
                    setWeightOpen(true);
                  }}
                  className="tab-press ml-1 rounded-pill px-2 py-1 text-[12px] text-ink-soft"
                >
                  вес
                </button>
              ) : null}
            </div>
          ))}
        </GlassCard>
      </Section>

      <Section title="Расход материалов">
        <GlassCard soft className="flex flex-col divide-y divide-[color:var(--stroke-soft)]">
          {materials.map((material) => (
            <div key={material.id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0 flex-1 truncate text-[13.5px] text-ink">
                {productNames.get(material.productId) ?? 'продукт'}
              </span>
              <span className="text-[12.5px] tabular-nums text-ink-soft">{formatQty(material.plannedMilli, 'g')}</span>
              {material.consumedMilli > 0 ? (
                <Chip tone="neutral">израсходовано</Chip>
              ) : material.returnedMilli > 0 ? (
                <Chip tone="warn">возвращено</Chip>
              ) : null}
            </div>
          ))}
          {materials.length === 0 ? <span className="py-2 text-[13px] text-ink-dim">нет данных</span> : null}
        </GlassCard>
      </Section>

      <Section title="Фотографии">
        <OrderPhotos orderId={order.id} />
      </Section>

      {payments.length > 0 ? (
        <Section title="Оплаты">
          <GlassCard soft className="flex flex-col divide-y divide-[color:var(--stroke-soft)]">
            {payments.map((payment) => (
              <div key={payment.id} className="flex items-center justify-between py-2 text-[13.5px]">
                <span className="text-ink-soft">{payment.kind === 'prepayment' ? 'Предоплата' : payment.kind === 'refund' ? 'Возврат' : 'Оплата'}</span>
                <span className={cn('tabular-nums', payment.kind === 'refund' ? 'text-[color:var(--danger)]' : 'text-ink')}>
                  {formatCents(payment.amountCents)}
                </span>
              </div>
            ))}
          </GlassCard>
        </Section>
      ) : null}

      <Section title="История">
        <GlassCard soft className="flex flex-col gap-1 text-[12.5px] text-ink-soft">
          {history.map((entry, index) => (
            <div key={`${entry.at}-${index}`} className="flex items-center justify-between">
              <span>
                {entry.from ? `${ORDER_STATUS_LABELS[entry.from]} → ` : ''}
                {ORDER_STATUS_LABELS[entry.to]}
              </span>
              <span className="tabular-nums">{formatTime(entry.at)}</span>
            </div>
          ))}
        </GlassCard>
      </Section>

      <div className="flex flex-col gap-2">
        {order.status !== 'cancelled' ? (
          <Button
            variant="secondary"
            fullWidth
            onClick={() => {
              setPayAmount(String(Math.max(order.dueCents, 0) / 100));
              setPayOpen(true);
            }}
          >
            Добавить оплату
          </Button>
        ) : null}

        {nextStatuses(order.status)
          .filter((status) => status !== 'cancelled')
          .map((status) => (
            <Button key={status} fullWidth size="lg" loading={busy} onClick={() => void runStatus(status)}>
              {NEXT_LABEL[status] ?? ORDER_STATUS_LABELS[status]}
            </Button>
          ))}

        {order.status !== 'cancelled' && order.status !== 'completed' ? (
          <Button variant="danger" fullWidth onClick={() => setCancelOpen(true)}>
            Отменить заказ
          </Button>
        ) : null}
      </div>

      <Sheet
        open={weightOpen}
        onClose={() => setWeightOpen(false)}
        title="Изменить вес"
        description="Спишется или вернётся только разница продуктов"
        footer={
          <>
            <Button variant="secondary" fullWidth onClick={() => setWeightOpen(false)}>
              Отмена
            </Button>
            <Button
              fullWidth
              onClick={async () => {
                const weightMilli = Math.round((Number(weightDraft.replace(',', '.')) || 0) * 1_000_000);
                if (weightMilli <= 0) {
                  notify('Укажите вес', 'error');
                  return;
                }
                const itemId = items[0]?.id;
                if (!itemId) return;
                setBusy(true);
                const result = await changeItemWeight(profile.id, order.id, itemId, weightMilli);
                setBusy(false);
                if (!result.ok) {
                  notify(result.message, 'error');
                  return;
                }
                setWeightOpen(false);
                notify('Вес обновлён, разница списана', 'success');
              }}
            >
              Применить
            </Button>
          </>
        }
      >
        <Field label="Новый вес, кг">
          <Input value={weightDraft} onChange={(event) => setWeightDraft(event.target.value)} inputMode="decimal" autoFocus />
        </Field>
      </Sheet>

      <Sheet
        open={payOpen}
        onClose={() => setPayOpen(false)}
        title="Оплата по заказу"
        description="Сумма уменьшит долг клиента"
        footer={
          <>
            <Button variant="secondary" fullWidth onClick={() => setPayOpen(false)}>
              Отмена
            </Button>
            <Button
              fullWidth
              loading={payBusy}
              onClick={async () => {
                const amount = parseCents(payAmount) ?? 0;
                if (amount <= 0) {
                  notify('Укажите сумму', 'error');
                  return;
                }
                setPayBusy(true);
                const result = await addPayment(profile.id, {
                  orderId: order.id,
                  amountCents: amount,
                  kind: 'final',
                  method: 'cash',
                });
                setPayBusy(false);
                if (!result.ok) {
                  notify(result.message, 'error');
                  return;
                }
                setPayOpen(false);
                notify('Оплата записана', 'success');
              }}
            >
              Записать оплату
            </Button>
          </>
        }
      >
        <Field label="Сумма, ₽" hint={`долг: ${formatCents(Math.max(order.dueCents, 0))}`}>
          <Input value={payAmount} onChange={(event) => setPayAmount(event.target.value)} inputMode="decimal" autoFocus />
        </Field>
      </Sheet>

      <Sheet
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title="Отменить заказ"
        description="Вернутся только неиспользованные материалы"
        footer={
          <>
            <Button variant="secondary" fullWidth onClick={() => setCancelOpen(false)}>
              Оставить
            </Button>
            <Button
              variant="danger"
              fullWidth
              onClick={async () => {
                setBusy(true);
                const result = await cancelOrder(profile.id, order.id, { reason: cancelReason });
                setBusy(false);
                setCancelOpen(false);
                if (!result.ok) {
                  notify(result.message, 'error');
                  return;
                }
                notify('Заказ отменён, материалы возвращены', 'success');
              }}
            >
              Отменить заказ
            </Button>
          </>
        }
      >
        <Field label="Причина">
          <Input value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} />
        </Field>
      </Sheet>
    </div>
  );
}

/** Фото заказа: референс от клиента и результат работы. */
function OrderPhotos({ orderId }: { orderId: Id }) {
  const profile = useSessionStore((state) => state.profile);
  const notify = useUiStore((state) => state.notify);
  const [photos, setPhotos] = useState<PhotoEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const latest = useRef<PhotoEntry[]>([]);

  const load = useCallback(async () => {
    if (!profile) return;
    const entries = await listPhotos(profile.id, orderId);
    releasePhotos(latest.current);
    latest.current = entries;
    setPhotos(entries);
  }, [profile, orderId]);

  useEffect(() => {
    void load();
    return () => {
      releasePhotos(latest.current);
      latest.current = [];
    };
  }, [load]);

  if (!profile) return null;

  return (
    <div className="flex flex-col gap-2">
      <GlassCard soft className="flex flex-col gap-2">
        {photos.length === 0 ? (
          <span className="py-2 text-[13px] text-ink-dim">Фотографий пока нет</span>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            {photos.map((entry) => (
              <div key={entry.photo.id} className="relative overflow-hidden rounded-md">
                <img src={entry.thumbUrl} alt={entry.photo.caption || 'фото заказа'} className="aspect-square w-full object-cover" />
                <button
                  type="button"
                  aria-label="Удалить фото"
                  onClick={async () => {
                    const result = await removePhoto(profile.id, entry.photo.id);
                    if (!result.ok) {
                      notify(result.message, 'error');
                      return;
                    }
                    await load();
                  }}
                  className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-pill bg-black/45 text-[13px] text-white"
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}

        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            setBusy(true);
            const result = await addPhoto(profile.id, orderId, file, 'result');
            setBusy(false);
            if (!result.ok) {
              notify(result.message, 'error');
              return;
            }
            await load();
            notify('Фото добавлено', 'success');
          }}
        />

        <Button variant="secondary" size="sm" loading={busy} onClick={() => inputRef.current?.click()}>
          Добавить фото
        </Button>
      </GlassCard>
    </div>
  );
}
