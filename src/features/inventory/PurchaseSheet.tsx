import { useMemo, useState } from 'react';
import { formatCents, mulRatioCents } from '@/domain/money';
import type { PaymentMethod, Product, Supplier } from '@/domain/types';
import { createPurchase } from '@/services/purchase.service';
import { useSessionStore } from '@/store/session.store';
import { useUiStore } from '@/store/ui.store';
import { Button, Field, Input, Segmented, Sheet } from '@/ui';
import { displayPriceFromRate, formatDisplayNumber, fromDisplayQty, rateFromDisplayPrice, unitDisplay } from './display';

interface LineState {
  key: string;
  productId: string;
  qty: string;
  price: string;
}

export function PurchaseSheet({
  open,
  onClose,
  products,
  suppliers,
  initialProductId,
}: {
  open: boolean;
  onClose: () => void;
  products: Product[];
  suppliers: Supplier[];
  initialProductId?: string | null;
}) {
  const profile = useSessionStore((state) => state.profile);
  const notify = useUiStore((state) => state.notify);

  const [supplierId, setSupplierId] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [paid, setPaid] = useState('');
  const [lines, setLines] = useState<LineState[]>([]);
  const [busy, setBusy] = useState(false);

  const defaultProduct = products[0];

  const prepared = useMemo(() => {
    if (!open) return [];
    if (lines.length > 0) return lines;
    return [
      {
        key: 'initial',
        productId: initialProductId ?? defaultProduct?.id ?? '',
        qty: '',
        price: defaultProduct ? displayPriceFromRate(defaultProduct.avgCostPer1000Cents, defaultProduct.baseUnit) : '',
      },
    ];
  }, [open, lines, initialProductId, defaultProduct]);

  const rows = prepared.map((line) => {
    const product = products.find((item) => item.id === line.productId);
    const unit = unitDisplay(product?.baseUnit ?? 'g');
    const qtyMilli = fromDisplayQty(Number(line.qty.replace(',', '.')) || 0, product?.baseUnit ?? 'g');
    const rate = rateFromDisplayPrice(line.price || '0', product?.baseUnit ?? 'g') ?? 0;
    const total = mulRatioCents(rate, qtyMilli, 1_000_000);
    return { ...line, product, unit, qtyMilli, rate, total };
  });

  const totalCents = rows.reduce((sum, row) => sum + row.total, 0);

  function updateLine(key: string, patch: Partial<LineState>) {
    setLines(prepared.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }

  if (!profile) return null;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="tall"
      title="Закупка"
      description="Приход товара: остаток и средняя себестоимость обновятся автоматически"
      footer={
        <>
          <Button variant="secondary" fullWidth onClick={onClose}>
            Отмена
          </Button>
          <Button
            fullWidth
            loading={busy}
            disabled={totalCents <= 0}
            onClick={async () => {
              setBusy(true);
              const result = await createPurchase(profile.id, {
                supplierId: supplierId || null,
                purchasedAt: Date.now(),
                paymentMethod: method,
                paidCents: paid.trim() === '' ? totalCents : Math.round((Number(paid.replace(',', '.')) || 0) * 100),
                lines: rows
                  .filter((row) => row.product && row.qtyMilli > 0)
                  .map((row) => ({
                    productId: row.productId,
                    qtyMilli: row.qtyMilli,
                    pricePer1000Cents: row.rate,
                    lossPercent: 0,
                  })),
              });
              setBusy(false);
              if (!result.ok) {
                notify(result.message, 'error');
                return;
              }
              notify(`Закупка ${result.data.number} проведена`, 'success');
              setLines([]);
              setPaid('');
              onClose();
            }}
          >
            Провести
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 pb-2">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Поставщик">
            <select
              value={supplierId}
              onChange={(event) => setSupplierId(event.target.value)}
              className="h-11 w-full rounded-md border border-[color:var(--stroke-strong)] bg-[color:var(--bg-solid)] px-2 text-[15px]"
            >
              <option value="">Не указан</option>
              {suppliers.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>
                  {supplier.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Оплата">
            <Segmented
              value={method}
              options={[
                { value: 'cash', label: 'Наличные' },
                { value: 'card', label: 'Карта' },
                { value: 'sbp', label: 'СБП' },
              ]}
              onChange={(value) => setMethod(value as PaymentMethod)}
            />
          </Field>
        </div>

        <div className="flex flex-col gap-2">
          {rows.map((row) => (
            <div key={row.key} className="rounded-md border border-[color:var(--stroke-soft)] p-2.5">
              <div className="flex items-center gap-2">
                <select
                  value={row.productId}
                  onChange={(event) => updateLine(row.key, { productId: event.target.value, price: displayPriceFromRate(products.find((item) => item.id === event.target.value)?.avgCostPer1000Cents ?? 0, products.find((item) => item.id === event.target.value)?.baseUnit ?? 'g') })}
                  className="h-10 min-w-0 flex-1 rounded-md border border-[color:var(--stroke-strong)] bg-[color:var(--bg-solid)] px-2 text-[14px]"
                >
                  <option value="">Выберите продукт</option>
                  {products.map((product) => (
                    <option key={product.id} value={product.id}>
                      {product.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setLines(prepared.filter((line) => line.key !== row.key))}
                  className="tab-press h-10 w-10 shrink-0 rounded-md text-[color:var(--danger)]"
                  aria-label="Удалить строку"
                >
                  ✕
                </button>
              </div>

              <div className="mt-2 grid grid-cols-2 gap-2">
                <Field label={`Количество, ${row.unit.qty}`}>
                  <Input
                    value={row.qty}
                    onChange={(event) => updateLine(row.key, { qty: event.target.value })}
                    inputMode="decimal"
                    placeholder="0"
                  />
                </Field>
                <Field label={`Цена, ${row.unit.price}`}>
                  <Input
                    value={row.price}
                    onChange={(event) => updateLine(row.key, { price: event.target.value })}
                    inputMode="decimal"
                    placeholder="0"
                  />
                </Field>
              </div>
              <p className="mt-1 px-1 text-right text-[12px] text-ink-soft">
                {formatDisplayNumber(row.qtyMilli / row.unit.factor, row.unit.digits)} {row.unit.qty} · {formatCents(row.total)}
              </p>
            </div>
          ))}
        </div>

        <Button
          variant="secondary"
          size="sm"
          fullWidth
          onClick={() =>
            setLines([
              ...prepared,
              {
                key: `line-${Date.now()}`,
                productId: '',
                qty: '',
                price: '',
              },
            ])
          }
        >
          Добавить строку
        </Button>

        <Field label="Оплачено, ₽" hint="пусто — считаем оплаченным полностью">
          <Input value={paid} onChange={(event) => setPaid(event.target.value)} inputMode="decimal" placeholder="0" />
        </Field>

        <div className="flex items-center justify-between rounded-md bg-[color:var(--bg-sunken)] px-3 py-2.5">
          <span className="text-[13px] text-ink-soft">Итого</span>
          <span className="text-[17px] font-semibold tabular-nums text-ink">{formatCents(totalCents)}</span>
        </div>
      </div>
    </Sheet>
  );
}
