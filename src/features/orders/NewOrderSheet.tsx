import { useEffect, useMemo, useState } from 'react';
import { formatCents, formatBpAsPercent, parseCents } from '@/domain/money';
import { formatQty } from '@/domain/quantity';
import type { Client, Id } from '@/domain/types';
import { createOrder, prepareOrder, type OrderDraft, type OrderPreview } from '@/services/order.service';
import { listCakes, type CakeWithMeta } from '@/services/cake.service';
import { listRecipes } from '@/services/recipe.service';
import { findOrCreateClient, listClients } from '@/services/client.service';
import { useAsyncQuery } from '@/hooks/useAsyncQuery';
import { useSessionStore } from '@/store/session.store';
import { useUiStore } from '@/store/ui.store';
import { Button, Chip, ConfirmDialog, Field, GlassCard, Input, Segmented, Sheet, cn } from '@/ui';

type Source = 'cake' | 'recipe';

export function NewOrderSheet({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (orderId: Id) => void;
}) {
  const profile = useSessionStore((state) => state.profile);
  const settings = useSessionStore((state) => state.settings);
  const notify = useUiStore((state) => state.notify);

  const [source, setSource] = useState<Source>('cake');
  const [cakeId, setCakeId] = useState('');
  const [recipeId, setRecipeId] = useState('');
  const [weight, setWeight] = useState('2');
  const [qty, setQty] = useState('1');
  const [clientId, setClientId] = useState('');
  const [newClientName, setNewClientName] = useState('');
  const [deliverAt, setDeliverAt] = useState(() => defaultDelivery());
  const [discount, setDiscount] = useState('');
  const [prepayment, setPrepayment] = useState('');
  const [note, setNote] = useState('');
  const [deficitOpen, setDeficitOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const { data } = useAsyncQuery(
    async () => {
      const profileId = profile!.id;
      const [cakes, recipes, clients] = await Promise.all([
        listCakes(profileId, { activeOnly: true }),
        listRecipes(profileId),
        listClients(profileId),
      ]);
      return { cakes, recipes, clients };
    },
    [profile?.id],
    { enabled: Boolean(profile) && open },
  );

  useEffect(() => {
    if (!open) return;
    setSource('cake');
    setCakeId(data?.cakes[0]?.id ?? '');
    setRecipeId('');
    setWeight('2');
    setQty('1');
    setClientId('');
    setNewClientName('');
    setDeliverAt(defaultDelivery());
    setDiscount('');
    setPrepayment('');
    setNote('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, data?.cakes.length]);

  const draft: OrderDraft | null = useMemo(() => {
    const weightMilli = Math.round((Number(weight.replace(',', '.')) || 0) * 1_000_000);
    if (weightMilli <= 0) return null;
    if (source === 'cake' && !cakeId) return null;
    if (source === 'recipe' && !recipeId) return null;

    const deliverAtMillis = new Date(deliverAt).getTime();
    return {
      clientId: clientId || null,
      deliverAt: Number.isFinite(deliverAtMillis) ? deliverAtMillis : Date.now() + 86_400_000,
      channel: 'manual',
      note,
      discountCents: parseCents(discount || '0') ?? 0,
      prepaymentCents: parseCents(prepayment || '0') ?? 0,
      items: [
        {
          cakeId: source === 'cake' ? cakeId : null,
          recipeId: source === 'recipe' ? recipeId : null,
          weightMilli,
          qty: Math.max(1, Number(qty) || 1),
        },
      ],
    };
  }, [source, cakeId, recipeId, weight, qty, clientId, deliverAt, discount, prepayment, note]);

  const preview = useAsyncQuery(
    async () => {
      if (!draft) return null;
      const result = await prepareOrder(profile!.id, draft);
      return result.ok ? result.data.preview : { error: result.message };
    },
    [JSON.stringify(draft), profile?.id],
    { enabled: Boolean(profile) && open && draft !== null },
  );

  const previewData: OrderPreview | null =
    preview.data && !('error' in preview.data) ? (preview.data as OrderPreview) : null;
  const previewError = preview.data && 'error' in preview.data ? String(preview.data.error) : null;

  if (!profile || !settings) return null;

  const submit = async (confirmDeficit: boolean) => {
    if (!draft) return;
    setBusy(true);

    let targetDraft: OrderDraft = draft;
    if (!clientId && newClientName.trim()) {
      const client = await findOrCreateClient(profile.id, { name: newClientName.trim() });
      if (client.ok) targetDraft = { ...draft, clientId: client.data.id };
    }

    const result = await createOrder(profile.id, { ...targetDraft, confirmDeficit });
    setBusy(false);

    if (!result.ok) {
      if (result.code === 'INSUFFICIENT_STOCK') {
        setDeficitOpen(true);
        return;
      }
      notify(result.message, 'error');
      return;
    }

    notify(`Заказ ${result.data.number} создан`, 'success');
    onCreated(result.data.id);
    onClose();
  };

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        size="tall"
        title="Новый заказ"
        description="Материалы спишутся сразу при подтверждении"
        footer={
          <>
            <Button variant="secondary" fullWidth onClick={onClose}>
              Отмена
            </Button>
            <Button fullWidth loading={busy} disabled={!draft} onClick={() => void submit(false)}>
              Создать заказ
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Segmented
            value={source}
            options={[
              { value: 'cake', label: 'Из каталога' },
              { value: 'recipe', label: 'По рецепту' },
            ]}
            onChange={(value) => setSource(value as Source)}
          />

          {source === 'cake' ? (
            <Field label="Торт">
              <select
                value={cakeId}
                onChange={(event) => setCakeId(event.target.value)}
                className="h-11 w-full rounded-md border border-[color:var(--stroke-strong)] bg-[color:var(--bg-solid)] px-2 text-[15px]"
              >
                <option value="">Выберите торт</option>
                {(data?.cakes ?? []).map((cake: CakeWithMeta) => (
                  <option key={cake.id} value={cake.id}>
                    {cake.name} · {formatCents(cake.basePricePerKgCents)}/кг
                  </option>
                ))}
              </select>
            </Field>
          ) : (
            <Field label="Рецепт">
              <select
                value={recipeId}
                onChange={(event) => setRecipeId(event.target.value)}
                className="h-11 w-full rounded-md border border-[color:var(--stroke-strong)] bg-[color:var(--bg-solid)] px-2 text-[15px]"
              >
                <option value="">Выберите рецепт</option>
                {(data?.recipes ?? []).map((recipe) => (
                  <option key={recipe.id} value={recipe.id}>
                    {recipe.name} · {formatQty(recipe.outputWeightMilli, recipe.baseUnit)}
                  </option>
                ))}
              </select>
            </Field>
          )}

          <div className="grid grid-cols-2 gap-3">
            <Field label="Вес, кг">
              <Input value={weight} onChange={(event) => setWeight(event.target.value)} inputMode="decimal" />
            </Field>
            <Field label="Количество">
              <Input value={qty} onChange={(event) => setQty(event.target.value)} inputMode="numeric" />
            </Field>
          </div>

          <Field label="Выдача">
            <Input
              type="datetime-local"
              value={deliverAt}
              onChange={(event) => setDeliverAt(event.target.value)}
              className="text-[14px]"
            />
          </Field>

          <Field label="Клиент">
            <select
              value={clientId}
              onChange={(event) => setClientId(event.target.value)}
              className="h-11 w-full rounded-md border border-[color:var(--stroke-strong)] bg-[color:var(--bg-solid)] px-2 text-[15px]"
            >
              <option value="">Без клиента</option>
              {(data?.clients ?? []).map((client: Client) => (
                <option key={client.id} value={client.id}>
                  {client.name}
                  {client.phone ? ` · ${client.phone}` : ''}
                </option>
              ))}
            </select>
          </Field>

          {!clientId ? (
            <Field label="Или новый клиент" hint="имя — и клиент создастся при заказе">
              <Input
                value={newClientName}
                onChange={(event) => setNewClientName(event.target.value)}
                placeholder="Анна"
              />
            </Field>
          ) : null}

          <div className="grid grid-cols-2 gap-3">
            <Field label="Скидка, ₽">
              <Input value={discount} onChange={(event) => setDiscount(event.target.value)} inputMode="decimal" placeholder="0" />
            </Field>
            <Field label="Предоплата, ₽">
              <Input value={prepayment} onChange={(event) => setPrepayment(event.target.value)} inputMode="decimal" placeholder="0" />
            </Field>
          </div>

          <Field label="Заметка">
            <Input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Надпись, пожелания" />
          </Field>

          <GlassCard soft className="flex flex-col gap-2">
            {previewError ? <p className="text-[13px] text-[color:var(--danger)]">{previewError}</p> : null}
            {previewData ? (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[13px] text-ink-soft">Цена заказа</span>
                  <span className="text-[20px] font-semibold tabular-nums text-ink">{formatCents(previewData.priceCents)}</span>
                </div>
                <div className="flex items-center justify-between text-[12.5px] text-ink-soft">
                  <span>Себестоимость {formatCents(previewData.costCents)}</span>
                  <span>маржа {formatBpAsPercent(previewData.marginBp)}</span>
                </div>
                <div className="flex items-center justify-between text-[12.5px] text-ink-soft">
                  <span>Долг после предоплаты</span>
                  <span className="tabular-nums">{formatCents(previewData.dueCents)}</span>
                </div>

                {previewData.deficit.sufficient ? (
                  <Chip tone="ok">продуктов достаточно</Chip>
                ) : (
                  <div className="flex flex-col gap-1 rounded-md bg-[color:color-mix(in_srgb,var(--warn)_14%,transparent)] p-2">
                    <span className="text-[12.5px] font-medium text-[color:var(--warn)]">Не хватает продуктов</span>
                    {previewData.deficit.lines.slice(0, 4).map((line) => (
                      <span key={line.productId} className="text-[12px] text-ink-soft">
                        {line.name}: нужно {formatQty(line.needMilli, line.unit)}, есть {formatQty(line.availableMilli, line.unit)}
                      </span>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <span className={cn('text-[13px] text-ink-soft')}>Заполните параметры заказа</span>
            )}
          </GlassCard>
        </div>
      </Sheet>

      <ConfirmDialog
        open={deficitOpen}
        title="Не хватает продуктов"
        message="Материалы будут списаны в минус. Продолжить создание заказа?"
        confirmLabel="Создать всё равно"
        cancelLabel="Отмена"
        onCancel={() => setDeficitOpen(false)}
        onConfirm={async () => {
          setDeficitOpen(false);
          await submit(true);
        }}
      />
    </>
  );
}

function defaultDelivery(): string {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setHours(12, 0, 0, 0);
  const pad = (value: number) => `${value}`.padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
