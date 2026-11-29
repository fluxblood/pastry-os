import { useMemo, useState } from 'react';
import { Boxes, Plus, Search } from 'lucide-react';
import { formatCents, formatCentsShort } from '@/domain/money';
import { formatQty } from '@/domain/quantity';
import type { InventoryMovement, Product, Purchase } from '@/domain/types';
import { formatDayMonth, formatTime } from '@/lib/date';
import { countLabel } from '@/lib/format';
import { listCategories, listProducts, listSuppliers } from '@/services/catalog.service';
import { listMovements } from '@/services/inventory.service';
import { cancelPurchase, listPurchases } from '@/services/purchase.service';
import { useAsyncQuery } from '@/hooks/useAsyncQuery';
import { useSessionStore } from '@/store/session.store';
import { useUiStore } from '@/store/ui.store';
import {
  Button,
  Chip,
  ConfirmDialog,
  EmptyState,
  GlassCard,
  IconButton,
  Metric,
  PageHeader,
  Row,
  Section,
  Segmented,
  cn,
} from '@/ui';
import { AdjustSheet } from './AdjustSheet';
import { ProductSheet } from './ProductSheet';
import { PurchaseSheet } from './PurchaseSheet';
import { MOVEMENT_LABELS, formatDisplayNumber, unitDisplay } from './display';

type Tab = 'stock' | 'purchases' | 'movements';

export function InventoryScreen() {
  const profile = useSessionStore((state) => state.profile);
  const notify = useUiStore((state) => state.notify);

  const [tab, setTab] = useState<Tab>('stock');
  const [query, setQuery] = useState('');
  const [productSheet, setProductSheet] = useState<{ open: boolean; product: Product | null }>({ open: false, product: null });
  const [purchaseOpen, setPurchaseOpen] = useState(false);
  const [adjust, setAdjust] = useState<{ open: boolean; product: Product | null; mode: 'write-off' | 'adjust' }>({
    open: false,
    product: null,
    mode: 'write-off',
  });
  const [cancelTarget, setCancelTarget] = useState<Purchase | null>(null);

  const { data, loading } = useAsyncQuery(
    async () => {
      const profileId = profile!.id;
      const [products, categories, suppliers, purchases, movements] = await Promise.all([
        listProducts(profileId),
        listCategories(profileId),
        listSuppliers(profileId),
        listPurchases(profileId),
        listMovements(profileId, { limit: 100 }),
      ]);
      return { products, categories, suppliers, purchases, movements };
    },
    [profile?.id],
    { enabled: Boolean(profile) },
  );

  const products = useMemo(() => data?.products ?? [], [data?.products]);
  const productById = useMemo(() => new Map(products.map((product) => [product.id, product])), [products]);
  const supplierById = useMemo(
    () => new Map((data?.suppliers ?? []).map((supplier) => [supplier.id, supplier])),
    [data?.suppliers],
  );

  const filteredProducts = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return products;
    return products.filter((product) => product.name.toLowerCase().includes(term));
  }, [products, query]);

  const stockValueCents = products.reduce(
    (sum, product) => sum + Math.round((product.qtyMilli * product.avgCostPer1000Cents) / 1_000_000),
    0,
  );
  const belowPar = products.filter((product) => product.minQtyMilli > 0 && product.qtyMilli < product.minQtyMilli).length;

  if (!profile) return null;

  return (
    <div className="flex flex-col gap-4 px-4 pb-4 pt-2">
      <PageHeader
        title="Склад"
        subtitle={`${countLabel(products.length, ['позиция', 'позиции', 'позиций'])} · ${belowPar > 0 ? `${belowPar} ниже минимума` : 'остатки в норме'}`}
        right={
          <div className="flex gap-2">
            <IconButton
              label="Закупка"
              onClick={() => {
                if (products.length === 0) {
                  notify('Сначала добавьте продукт', 'error');
                  return;
                }
                setPurchaseOpen(true);
              }}
            >
              <Plus size={19} />
            </IconButton>
            <IconButton label="Новый продукт" onClick={() => setProductSheet({ open: true, product: null })}>
              <Boxes size={19} />
            </IconButton>
          </div>
        }
      />

      <GlassCard className="grid grid-cols-2 gap-4">
        <Metric label="Стоимость остатков" value={formatCentsShort(stockValueCents)} />
        <Metric label="Позиций" value={`${products.length}`} hint={belowPar > 0 ? `ниже минимума: ${belowPar}` : 'все в норме'} tone={belowPar > 0 ? 'warn' : 'neutral'} />
      </GlassCard>

      <Segmented
        value={tab}
        options={[
          { value: 'stock', label: 'Остатки' },
          { value: 'purchases', label: 'Закупки' },
          { value: 'movements', label: 'Движения' },
        ]}
        onChange={setTab}
      />

      {tab === 'stock' ? (
        <>
          {products.length > 0 ? (
            <label className="flex items-center gap-2 rounded-md border border-[color:var(--stroke-soft)] bg-[color:var(--bg-elevated)] px-3">
              <Search size={16} className="text-ink-dim" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Поиск продукта"
                className="h-11 flex-1 bg-transparent text-[15px] placeholder:text-ink-dim focus:outline-none"
              />
            </label>
          ) : null}

          {loading ? (
            <GlassCard soft className="h-24 animate-pulse">
              <span className="sr-only">Загрузка</span>
            </GlassCard>
          ) : products.length === 0 ? (
            <EmptyState
              icon={<Boxes size={22} />}
              title="Склад пуст"
              description="Добавьте сырьё — муку, сахар, сливки. Дальше закупки пополнят остатки автоматически."
              action={
                <Button size="sm" onClick={() => setProductSheet({ open: true, product: null })}>
                  Добавить продукт
                </Button>
              }
            />
          ) : (
            <div className="flex flex-col gap-2">
              {filteredProducts.map((product) => {
                const unit = unitDisplay(product.baseUnit);
                const low = product.minQtyMilli > 0 && product.qtyMilli < product.minQtyMilli;
                return (
                  <GlassCard key={product.id} soft onClick={() => setProductSheet({ open: true, product })} className="flex items-center gap-3">
                    <div className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[15px] font-medium text-ink">{product.name}</span>
                      <span className="text-[12px] text-ink-soft">
                        {formatDisplayNumber(product.qtyMilli / unit.factor, unit.digits)} {unit.qty}
                        {product.avgCostPer1000Cents > 0
                          ? ` · ${formatCents(unitPriceCents(product))}/${unit.qty}`
                          : ''}
                      </span>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <span className={cn('text-[14px] font-semibold tabular-nums', low ? 'text-[color:var(--warn)]' : 'text-ink')}>
                        {formatCents(Math.round((product.qtyMilli * product.avgCostPer1000Cents) / 1_000_000))}
                      </span>
                      {low ? <Chip tone="warn">мало</Chip> : null}
                    </div>
                  </GlassCard>
                );
              })}

              {filteredProducts.length === 0 ? (
                <EmptyState title="Ничего не найдено" description="Проверьте запрос или добавьте новый продукт." />
              ) : null}
            </div>
          )}
        </>
      ) : null}

      {tab === 'purchases' ? (
        <Section
          title="Закупки"
          action={
            <button type="button" onClick={() => setPurchaseOpen(true)} className="text-[13px] font-medium text-[color:var(--accent-ink)]">
              Новая
            </button>
          }
        >
          {(data?.purchases.length ?? 0) === 0 ? (
            <EmptyState
              title="Закупок ещё не было"
              description="Проведите первую закупку — остатки и средняя себестоимость обновятся автоматически."
              action={<Button size="sm" onClick={() => setPurchaseOpen(true)}>Провести закупку</Button>}
            />
          ) : (
            <div className="flex flex-col gap-2">
              {data?.purchases.map((purchase) => (
                <GlassCard key={purchase.id} soft className="flex items-center gap-3">
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="text-[14.5px] font-medium text-ink">№{purchase.number}</span>
                    <span className="text-[12px] text-ink-soft">
                      {formatDayMonth(purchase.purchasedAt)} · {purchase.supplierId ? supplierById.get(purchase.supplierId)?.name ?? 'поставщик' : 'без поставщика'}
                    </span>
                    {purchase.paidCents < purchase.totalCents ? (
                      <span className="text-[12px] text-[color:var(--warn)]">не оплачено {formatCents(purchase.totalCents - purchase.paidCents)}</span>
                    ) : null}
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <span className="text-[14px] font-semibold tabular-nums text-ink">{formatCents(purchase.totalCents)}</span>
                    {purchase.status === 'cancelled' ? (
                      <Chip tone="danger">отменена</Chip>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setCancelTarget(purchase)}
                        className="text-[12px] font-medium text-[color:var(--danger)]"
                      >
                        отменить
                      </button>
                    )}
                  </div>
                </GlassCard>
              ))}
            </div>
          )}
        </Section>
      ) : null}

      {tab === 'movements' ? (
        <Section title="Движения" action={<span className="text-[12px] text-ink-dim">последние 100</span>}>
          {(data?.movements.length ?? 0) === 0 ? (
            <EmptyState title="Движений нет" description="Здесь появится журнал: приходы, списания, корректировки." />
          ) : (
            <GlassCard soft className="flex flex-col divide-y divide-[color:var(--stroke-soft)]">
              {(data?.movements ?? []).map((movement) => (
                <MovementRow key={movement.id} movement={movement} product={productById.get(movement.productId)} />
              ))}
            </GlassCard>
          )}
        </Section>
      ) : null}

      <ProductSheet
        open={productSheet.open}
        product={productSheet.product}
        categories={data?.categories ?? []}
        suppliers={data?.suppliers ?? []}
        onClose={() => setProductSheet({ open: false, product: null })}
        onWriteOff={(product) => {
          setProductSheet({ open: false, product: null });
          setAdjust({ open: true, product, mode: 'write-off' });
        }}
        onAdjust={(product) => {
          setProductSheet({ open: false, product: null });
          setAdjust({ open: true, product, mode: 'adjust' });
        }}
      />

      <PurchaseSheet
        open={purchaseOpen}
        products={products}
        suppliers={data?.suppliers ?? []}
        onClose={() => setPurchaseOpen(false)}
      />

      <AdjustSheet
        open={adjust.open}
        product={adjust.product}
        mode={adjust.mode}
        onClose={() => setAdjust({ open: false, product: null, mode: 'write-off' })}
      />

      <ConfirmDialog
        open={cancelTarget !== null}
        danger
        title={`Отменить закупку №${cancelTarget?.number ?? ''}?`}
        message="Товар вернётся со склада. Если он уже израсходован, отмена будет отклонена."
        confirmLabel="Отменить закупку"
        cancelLabel="Оставить"
        onCancel={() => setCancelTarget(null)}
        onConfirm={async () => {
          if (!cancelTarget) return;
          const targetId = cancelTarget.id;
          setCancelTarget(null);
          const result = await cancelPurchase(profile.id, targetId);
          if (!result.ok) {
            notify(result.message, 'error');
            return;
          }
          notify('Закупка отменена', 'success');
        }}
      />

    </div>
  );
}

function unitPriceCents(product: Product): number {
  const unit = unitDisplay(product.baseUnit);
  return unit.factor === 1000 ? Math.round(product.avgCostPer1000Cents / 1000) : product.avgCostPer1000Cents;
}

function MovementRow({ movement, product }: { movement: InventoryMovement; product: Product | undefined }) {
  const meta = MOVEMENT_LABELS[movement.type] ?? { label: movement.type, tone: 'neutral' as const };
  const unit = product?.baseUnit ?? 'g';
  const positive = movement.qtyDeltaMilli > 0;

  return (
    <Row
      left={
        <span className="flex flex-col">
          <span className="text-[14px] text-ink">{product?.name ?? 'Продукт удалён'}</span>
          <span className="text-[12px] text-ink-soft">
            {meta.label} · {formatDayMonth(movement.createdAt)}, {formatTime(movement.createdAt)}
            {movement.note ? ` · ${movement.note}` : ''}
          </span>
        </span>
      }
      right={
        <span className="flex flex-col items-end">
          <span className={cn('text-[14px] font-medium tabular-nums', positive ? 'text-[color:var(--ok)]' : 'text-ink')}>
            {positive ? '+' : ''}
            {formatQty(movement.qtyDeltaMilli, unit)}
          </span>
          <span className="text-[11px] text-ink-dim">{formatCents(movement.valueCents)}</span>
        </span>
      }
    />
  );
}
