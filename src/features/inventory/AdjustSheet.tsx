import { useEffect, useState } from 'react';
import { formatCents, mulRatioCents } from '@/domain/money';
import type { Product, WriteOffReason } from '@/domain/types';
import { adjust, writeOff } from '@/services/inventory.service';
import { useSessionStore } from '@/store/session.store';
import { useUiStore } from '@/store/ui.store';
import { Button, Field, Input, Segmented, Sheet } from '@/ui';
import { fromDisplayQty, unitDisplay, WRITE_OFF_LABELS } from './display';

const REASONS: WriteOffReason[] = ['spoilage', 'expired', 'sample', 'defect', 'personal', 'other'];

export function AdjustSheet({
  open,
  onClose,
  product,
  mode,
}: {
  open: boolean;
  onClose: () => void;
  product: Product | null;
  mode: 'write-off' | 'adjust';
}) {
  const profile = useSessionStore((state) => state.profile);
  const notify = useUiStore((state) => state.notify);
  const [value, setValue] = useState('');
  const [reason, setReason] = useState<WriteOffReason>('spoilage');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setValue('');
    setReason('spoilage');
  }, [open, mode]);

  if (!profile || !product) return null;

  const unit = unitDisplay(product.baseUnit);
  const numeric = Number(value.replace(',', '.')) || 0;
  const qtyMilli = fromDisplayQty(numeric, product.baseUnit);
  const delta = mode === 'adjust' ? qtyMilli - product.qtyMilli : -qtyMilli;
  const costImpact = mulRatioCents(product.avgCostPer1000Cents, delta, 1_000_000);

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={mode === 'write-off' ? 'Списание' : 'Инвентаризация'}
      description={`${product.name} · сейчас ${(product.qtyMilli / unit.factor).toFixed(unit.digits).replace('.', ',')} ${unit.qty}`}
      footer={
        <>
          <Button variant="secondary" fullWidth onClick={onClose}>
            Отмена
          </Button>
          <Button
            fullWidth
            loading={busy}
            disabled={qtyMilli <= 0 && mode === 'write-off'}
            onClick={async () => {
              setBusy(true);
              const result =
                mode === 'write-off'
                  ? await writeOff(profile.id, {
                      productId: product.id,
                      qtyMilli,
                      reason,
                      note: WRITE_OFF_LABELS[reason],
                    })
                  : await adjust(profile.id, {
                      productId: product.id,
                      newQtyMilli: qtyMilli,
                      reason: 'Инвентаризация',
                    });
              setBusy(false);
              if (!result.ok) {
                notify(result.message, 'error');
                return;
              }
              notify(mode === 'write-off' ? 'Списание проведено' : 'Остаток обновлён', 'success');
              onClose();
            }}
          >
            {mode === 'write-off' ? 'Списать' : 'Сохранить остаток'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field
          label={mode === 'write-off' ? `Сколько списать, ${unit.qty}` : `Фактический остаток, ${unit.qty}`}
          hint={
            mode === 'adjust'
              ? `изменение: ${(delta / unit.factor).toFixed(unit.digits).replace('.', ',')} ${unit.qty}`
              : undefined
          }
        >
          <Input value={value} onChange={(event) => setValue(event.target.value)} inputMode="decimal" placeholder="0" autoFocus />
        </Field>

        {mode === 'write-off' ? (
          <div className="flex flex-col gap-1.5">
            <span className="px-1 text-[13px] font-medium text-ink-soft">Причина</span>
            <Segmented
              value={reason}
              options={REASONS.slice(0, 3).map((item) => ({ value: item, label: WRITE_OFF_LABELS[item] ?? item }))}
              onChange={(next) => setReason(next)}
            />
            <Segmented
              value={reason}
              options={REASONS.slice(3).map((item) => ({ value: item, label: WRITE_OFF_LABELS[item] ?? item }))}
              onChange={(next) => setReason(next)}
            />
          </div>
        ) : null}

        <p className="rounded-md bg-[color:var(--bg-sunken)] px-3 py-2 text-[13px] text-ink-soft">
          Влияние на себестоимость склада: <span className="font-medium text-ink">{formatCents(costImpact)}</span>
        </p>
      </div>
    </Sheet>
  );
}
