import { useMemo, useState } from 'react';
import { Copy, Link2, Share2 } from 'lucide-react';
import { formatCents } from '@/domain/money';
import { formatQty } from '@/domain/quantity';
import type { Id } from '@/domain/types';
import { currentRoute, navigate } from '@/lib/router';
import { buildCatalog, buildShareLink, decodeCatalog, encodeCatalog, encodeRequest, priceRequest, importRequest, previewRequest, type ShowcaseCake, type ShowcaseCatalog } from '@/services/showcase.service';
import { useAsyncQuery } from '@/hooks/useAsyncQuery';
import { useSessionStore } from '@/store/session.store';
import { useUiStore } from '@/store/ui.store';
import { Button, Chip, EmptyState, Field, GlassCard, Input, PageHeader, Section, Sheet, cn } from '@/ui';

/**
 * Витрина: один экран — два режима.
 * ?c=<код каталога> — режим заказчика (профиль не нужен).
 * Без параметра — режим кондитера: ссылка для клиента и импорт заявки.
 */

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function ShowcaseScreen() {
  const catalogCode = currentRoute().params.get('c');
  if (catalogCode) return <CustomerShowcase code={catalogCode} />;
  return <OperatorShowcase />;
}

/* ------------------------------- заказчик ------------------------------- */

function CustomerShowcase({ code }: { code: string }) {
  const notify = useUiStore((state) => state.notify);
  const decoded = useMemo(() => decodeCatalog(code), [code]);
  const [cakeIndex, setCakeIndex] = useState(0);
  const [weight, setWeight] = useState<number | null>(null);
  const [fillingIds, setFillingIds] = useState<Id[]>([]);
  const [decorationIds, setDecorationIds] = useState<Id[]>([]);
  const [inscription, setInscription] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [comment, setComment] = useState('');
  const [resultCode, setResultCode] = useState<string | null>(null);

  if (!decoded.ok) {
    return (
      <div className="px-4 pt-8">
        <EmptyState title="Ссылка повреждена" description="Попросите кондитера прислать её заново." />
      </div>
    );
  }

  const catalog = decoded.data;
  const cake: ShowcaseCake | undefined = catalog.cakes[cakeIndex] ?? catalog.cakes[0];
  if (!cake) {
    return (
      <div className="px-4 pt-8">
        <EmptyState title="Каталог пуст" description="Кондитеру нужно добавить торты в каталог." />
      </div>
    );
  }

  const currentWeight = weight ?? cake.minWeightMilli;
  const request = {
    v: 1 as const,
    cakeId: cake.id,
    weightMilli: currentWeight,
    fillingIds,
    decorationIds,
    inscription,
    clientName: name,
    clientPhone: phone,
    deliverAt: null,
    comment,
    createdAt: Date.now(),
  };

  const priced = priceRequest(catalog, request);

  return (
    <div className="mx-auto flex min-h-[100dvh] w-full max-w-[560px] flex-col gap-4 px-4 pb-8 pt-3">
      <header className="flex flex-col gap-1 px-1">
        <span className="text-[12px] uppercase tracking-[0.12em] text-ink-dim">{catalog.brandName}</span>
        <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.02em] text-ink">Соберите торт</h1>
        <p className="text-[13px] text-ink-soft">Выберите вес, начинку и оформление — цена пересчитается сразу</p>
      </header>

      {catalog.cakes.length > 1 ? (
        <div className="flex gap-2 overflow-x-auto hide-scrollbar">
          {catalog.cakes.map((item, index) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setCakeIndex(index);
                setWeight(null);
                setFillingIds([]);
                setDecorationIds([]);
              }}
              className={cn(
                'tab-press shrink-0 rounded-pill px-3 py-2 text-[13px]',
                index === cakeIndex ? 'bg-[color:var(--accent)]/60 font-semibold text-ink' : 'glass text-ink-soft',
              )}
            >
              {item.name}
            </button>
          ))}
        </div>
      ) : null}

      <GlassCard className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <span className="text-[15px] font-medium text-ink">{cake.name}</span>
          <span className="text-[13px] text-ink-soft">{formatCents(cake.pricePerKgCents)}/кг</span>
        </div>
        {cake.description ? <p className="text-[12.5px] leading-relaxed text-ink-soft">{cake.description}</p> : null}

        <div className="flex flex-col gap-2">
          <span className="px-1 text-[12px] uppercase tracking-[0.06em] text-ink-dim">Вес</span>
          <div className="flex items-center justify-between gap-3 rounded-md bg-[color:var(--bg-sunken)] px-3 py-2">
            <button
              type="button"
              aria-label="Меньше"
              onClick={() => setWeight(Math.max(cake.minWeightMilli, currentWeight - cake.stepWeightMilli))}
              className="tab-press h-9 w-9 rounded-pill bg-[color:var(--bg-solid)] text-[18px] text-ink"
            >
              −
            </button>
            <span className="text-[17px] font-semibold tabular-nums text-ink">{formatQty(currentWeight, 'g')}</span>
            <button
              type="button"
              aria-label="Больше"
              onClick={() =>
                setWeight(
                  Math.min(
                    cake.maxWeightMilli > 0 ? cake.maxWeightMilli : currentWeight + cake.stepWeightMilli,
                    currentWeight + cake.stepWeightMilli,
                  ),
                )
              }
              className="tab-press h-9 w-9 rounded-pill bg-[color:var(--bg-solid)] text-[18px] text-ink"
            >
              +
            </button>
          </div>
        </div>
      </GlassCard>

      {cake.fillings.length > 0 ? (
        <Section title="Начинка">
          <div className="flex flex-wrap gap-2">
            {cake.fillings.map((filling) => {
              const active = fillingIds.includes(filling.id);
              return (
                <button
                  key={filling.id}
                  type="button"
                  onClick={() =>
                    setFillingIds(
                      active
                        ? fillingIds.filter((id) => id !== filling.id)
                        : filling.allowsMultiple
                          ? [...fillingIds, filling.id]
                          : [...fillingIds.filter((id) => !cake.fillings.some((item) => item.id === id && !item.allowsMultiple)), filling.id],
                    )
                  }
                  className={cn(
                    'tab-press rounded-pill px-3 py-2 text-[13px]',
                    active ? 'bg-[color:var(--accent)]/60 font-semibold text-ink' : 'glass text-ink-soft',
                  )}
                >
                  {filling.name}
                  {filling.priceAdjustCents > 0 ? ` · +${formatCents(filling.priceAdjustCents)}` : ''}
                  {filling.isRequired ? ' · обязательно' : ''}
                </button>
              );
            })}
          </div>
        </Section>
      ) : null}

      {cake.decorations.length > 0 ? (
        <Section title="Оформление">
          <div className="flex flex-wrap gap-2">
            {cake.decorations.map((decoration) => {
              const active = decorationIds.includes(decoration.id);
              return (
                <button
                  key={decoration.id}
                  type="button"
                  onClick={() =>
                    setDecorationIds(
                      active
                        ? decorationIds.filter((id) => id !== decoration.id)
                        : [...decorationIds, decoration.id],
                    )
                  }
                  className={cn(
                    'tab-press rounded-pill px-3 py-2 text-[13px]',
                    active ? 'bg-[color:var(--accent)]/60 font-semibold text-ink' : 'glass text-ink-soft',
                  )}
                >
                  {decoration.name}
                  {decoration.priceAdjustCents > 0 ? ` · +${formatCents(decoration.priceAdjustCents)}` : ''}
                </button>
              );
            })}
          </div>
        </Section>
      ) : null}

      <Section title="Надпись и контакты">
        <div className="flex flex-col gap-3">
          <Field label="Надпись на торте">
            <Input value={inscription} onChange={(event) => setInscription(event.target.value)} placeholder="С днём рождения!" maxLength={60} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Ваше имя">
              <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Анна" />
            </Field>
            <Field label="Телефон">
              <Input value={phone} onChange={(event) => setPhone(event.target.value)} inputMode="tel" placeholder="+7 …" />
            </Field>
          </div>
          <Field label="Пожелания">
            <Input value={comment} onChange={(event) => setComment(event.target.value)} placeholder="Без орехов, к 15:00" />
          </Field>
        </div>
      </Section>

      <GlassCard className="sticky bottom-3 flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-[13px] text-ink-soft">Итого</span>
          <span className="text-[22px] font-semibold tabular-nums text-ink">
            {priced.ok ? formatCents(priced.data.priceCents) : '—'}
          </span>
        </div>
        {priced.ok && priced.data.warnings.length > 0 ? (
          <span className="text-[12px] text-[color:var(--warn)]">{priced.data.warnings.join(' · ')}</span>
        ) : null}
        <Button
          size="lg"
          fullWidth
          icon={<Share2 size={18} />}
          onClick={() => {
            const codeValue = encodeRequest({ ...request, weightMilli: priced.ok ? priced.data.weightMilli : currentWeight });
            setResultCode(codeValue);
            void copyText(codeValue).then((success) => {
              if (success) notify('Код заявки скопирован', 'success');
            });
          }}
        >
          Получить код заявки
        </Button>
      </GlassCard>

      <Sheet
        open={resultCode !== null}
        onClose={() => setResultCode(null)}
        title="Заявка готова"
        description="Отправьте этот код кондитеру любым способом"
        footer={
          <>
            <Button
              variant="secondary"
              fullWidth
              icon={<Copy size={16} />}
              onClick={() => {
                if (!resultCode) return;
                void copyText(resultCode).then((success) => notify(success ? 'Скопировано' : 'Не удалось скопировать', success ? 'success' : 'error'));
              }}
            >
              Копировать код
            </Button>
            <Button fullWidth onClick={() => setResultCode(null)}>
              Готово
            </Button>
          </>
        }
      >
        <textarea
          readOnly
          value={resultCode ?? ''}
          className="h-32 w-full resize-none rounded-md border border-[color:var(--stroke-strong)] bg-[color:var(--bg-solid)] p-2 text-[12px] text-ink-soft"
        />
      </Sheet>
    </div>
  );
}

/* ------------------------------- кондитер ------------------------------- */

function OperatorShowcase() {
  const profile = useSessionStore((state) => state.profile);
  const notify = useUiStore((state) => state.notify);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [requestCode, setRequestCode] = useState('');
  const [importBusy, setImportBusy] = useState(false);

  const catalogQuery = useAsyncQuery(() => buildCatalog(profile!.id), [profile?.id], { enabled: Boolean(profile) });

  const preview = useAsyncQuery(
    async () => {
      if (!profile || requestCode.trim().length < 8) return null;
      const result = await previewRequest(profile.id, requestCode.trim());
      return result.ok ? result.data : { error: result.message };
    },
    [requestCode, profile?.id],
    { enabled: Boolean(profile) && sheetOpen },
  );

  if (!profile) {
    return (
      <div className="px-4 pt-8">
        <EmptyState
          title="Витрина"
          description="Откройте ссылку от кондитера — в ней уже есть каталог, регистрация не нужна."
        />
      </div>
    );
  }

  const catalog: ShowcaseCatalog | null =
    catalogQuery.data && catalogQuery.data.ok ? catalogQuery.data.data : null;

  const shareLink =
    catalog && typeof window !== 'undefined'
      ? buildShareLink(encodeCatalog(catalog), window.location.origin, window.location.pathname)
      : '';

  return (
    <div className="flex flex-col gap-4 px-4 pb-6 pt-2">
      <PageHeader
        title="Витрина"
        subtitle="Конструктор для заказчика — без сайта и сервера"
        right={
          <Button variant="secondary" size="sm" icon={<Link2 size={16} />} onClick={() => setSheetOpen(true)}>
            Заявка
          </Button>
        }
      />

      <GlassCard className="flex flex-col gap-3">
        <span className="text-[13px] uppercase tracking-[0.06em] text-ink-dim">Ссылка для заказчика</span>
        <textarea
          readOnly
          value={shareLink}
          className="h-24 w-full resize-none rounded-md border border-[color:var(--stroke-strong)] bg-[color:var(--bg-solid)] p-2 text-[12px] text-ink-soft"
          placeholder="Каталог пока пуст — добавьте торты"
        />
        <Button
          variant="secondary"
          size="sm"
          icon={<Copy size={16} />}
          disabled={!shareLink}
          onClick={() => {
            void copyText(shareLink).then((success) =>
              notify(success ? 'Ссылка скопирована' : 'Не удалось скопировать', success ? 'success' : 'error'),
            );
          }}
        >
          Копировать ссылку
        </Button>
        <p className="text-[12px] leading-relaxed text-ink-soft">
          Каталог кодируется в ссылке: заказчик открывает её на своём телефоне, собирает торт и присылает
          код заявки. Вставьте код кнопкой «Заявка» — заказ создастся сам.
        </p>
      </GlassCard>

      {catalog?.cakes.length ? (
        <Section title="В каталоге">
          <GlassCard soft className="flex flex-col divide-y divide-[color:var(--stroke-soft)]">
            {catalog.cakes.map((cake) => (
              <div key={cake.id} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0 flex-1 truncate text-[13.5px] text-ink">{cake.name}</span>
                <span className="text-[12.5px] tabular-nums text-ink-soft">{formatCents(cake.pricePerKgCents)}/кг</span>
              </div>
            ))}
          </GlassCard>
        </Section>
      ) : (
        <EmptyState
          title="Каталог пуст"
          description="Создайте торт в разделе «Рецепты → Торты», и он появится в ссылке."
          action={<Button size="sm" onClick={() => navigate('/recipes')}>К рецептам</Button>}
        />
      )}

      <Chip tone="neutral">Код заявки: POSR1.…</Chip>

      <Sheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        size="tall"
        title="Импорт заявки"
        description="Вставьте код, который прислал заказчик"
        footer={
          <>
            <Button variant="secondary" fullWidth onClick={() => setSheetOpen(false)}>
              Отмена
            </Button>
            <Button
              fullWidth
              loading={importBusy}
              disabled={requestCode.trim().length < 8}
              onClick={async () => {
                setImportBusy(true);
                const result = await importRequest(profile.id, requestCode.trim());
                setImportBusy(false);
                if (!result.ok) {
                  notify(result.message, 'error');
                  return;
                }
                setSheetOpen(false);
                setRequestCode('');
                notify('Заказ создан из заявки', 'success');
                navigate(`/orders/${result.data.orderId}`);
              }}
            >
              Создать заказ
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label="Код заявки">
            <textarea
              value={requestCode}
              onChange={(event) => setRequestCode(event.target.value)}
              placeholder="POSR1.…"
              className="h-28 w-full resize-none rounded-md border border-[color:var(--stroke-strong)] bg-[color:var(--bg-solid)] p-2 text-[12px]"
            />
          </Field>

          {preview.data && 'error' in preview.data ? (
            <p className="text-[13px] text-[color:var(--danger)]">{String(preview.data.error)}</p>
          ) : null}

          {preview.data && !('error' in preview.data) ? (
            <GlassCard soft className="flex flex-col gap-1 text-[13px]">
              <div className="flex items-center justify-between">
                <span className="text-ink-soft">Клиент</span>
                <span className="text-ink">{preview.data.request.clientName || 'не указан'}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-ink-soft">Вес</span>
                <span className="text-ink">{formatQty(preview.data.weightMilli, 'g')}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-ink-soft">Цена</span>
                <span className="font-semibold text-ink">{formatCents(preview.data.priceCents)}</span>
              </div>
              {preview.data.request.inscription ? (
                <div className="flex items-center justify-between">
                  <span className="text-ink-soft">Надпись</span>
                  <span className="text-ink">{preview.data.request.inscription}</span>
                </div>
              ) : null}
            </GlassCard>
          ) : null}
        </div>
      </Sheet>
    </div>
  );
}

export type { ShowcaseCatalog };
