import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { formatCents } from '@/domain/money';
import type { BaseUnit, Category, Product, ProductKind, Supplier } from '@/domain/types';
import { createProduct, archiveProduct, updateProduct } from '@/services/catalog.service';
import { useSessionStore } from '@/store/session.store';
import { useUiStore } from '@/store/ui.store';
import { Button, Field, Input, Segmented, Sheet, Switch } from '@/ui';
import { displayPriceFromRate, fromDisplayQty, rateFromDisplayPrice, toDisplayQty, unitDisplay } from './display';

const schema = z.object({
  name: z.string().trim().min(1, 'Укажите название'),
  kind: z.enum(['raw', 'packaging', 'semi', 'other']),
  baseUnit: z.enum(['g', 'ml', 'pcs']),
  categoryId: z.string(),
  supplierId: z.string(),
  minQty: z.string(),
  packSize: z.string(),
  price: z.string(),
  density: z.string(),
  shelfLifeDays: z.string(),
  archived: z.boolean(),
});

type FormValues = z.infer<typeof schema>;

export function ProductSheet({
  open,
  onClose,
  product,
  categories,
  suppliers,
  onWriteOff,
  onAdjust,
}: {
  open: boolean;
  onClose: () => void;
  product: Product | null;
  categories: Category[];
  suppliers: Supplier[];
  onWriteOff?: (product: Product) => void;
  onAdjust?: (product: Product) => void;
}) {
  const profile = useSessionStore((state) => state.profile);
  const notify = useUiStore((state) => state.notify);
  const isEdit = Boolean(product);

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: '',
      kind: 'raw',
      baseUnit: 'g',
      categoryId: '',
      supplierId: '',
      minQty: '0',
      packSize: '0',
      price: '0',
      density: '',
      shelfLifeDays: '0',
      archived: false,
    },
  });

  const baseUnit = form.watch('baseUnit');
  const display = unitDisplay(baseUnit);

  useEffect(() => {
    if (!open) return;
    form.reset({
      name: product?.name ?? '',
      kind: product?.kind ?? 'raw',
      baseUnit: product?.baseUnit ?? 'g',
      categoryId: product?.categoryId ?? '',
      supplierId: product?.supplierId ?? '',
      minQty: product ? String(toDisplayQty(product.minQtyMilli, product.baseUnit)) : '0',
      packSize: product ? String(toDisplayQty(product.packSizeMilli, product.baseUnit)) : '0',
      price: product ? displayPriceFromRate(product.avgCostPer1000Cents, product.baseUnit) : '0',
      density: product?.densityGPerMl ? String(product.densityGPerMl) : '',
      shelfLifeDays: String(product?.shelfLifeDays ?? 0),
      archived: product?.isArchived ?? false,
    });
  }, [open, product, form]);

  if (!profile) return null;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="tall"
      title={isEdit ? 'Продукт' : 'Новый продукт'}
      description={isEdit ? `${product?.name}` : 'Сырьё, упаковка или полуфабрикат склада'}
      footer={
        <>
          <Button variant="secondary" fullWidth onClick={onClose}>
            Отмена
          </Button>
          <Button fullWidth loading={form.formState.isSubmitting} onClick={form.handleSubmit(submit)}>
            {isEdit ? 'Сохранить' : 'Создать'}
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-3" onSubmit={form.handleSubmit(submit)}>
        <Field label="Название" error={form.formState.errors.name?.message}>
          <Input {...form.register('name')} placeholder="Сливочный сыр" autoFocus />
        </Field>

        <div className="flex flex-col gap-1.5">
          <span className="px-1 text-[13px] font-medium text-ink-soft">Тип</span>
          <Segmented
            value={form.watch('kind')}
            options={[
              { value: 'raw', label: 'Сырьё' },
              { value: 'packaging', label: 'Упаковка' },
              { value: 'semi', label: 'П/ф' },
              { value: 'other', label: 'Прочее' },
            ]}
            onChange={(value) => form.setValue('kind', value as ProductKind, { shouldDirty: true })}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="px-1 text-[13px] font-medium text-ink-soft">Базовая единица</span>
          <Segmented
            value={baseUnit}
            options={[
              { value: 'g', label: 'граммы' },
              { value: 'ml', label: 'миллилитры' },
              { value: 'pcs', label: 'штуки' },
            ]}
            onChange={(value) => form.setValue('baseUnit', value as BaseUnit, { shouldDirty: true })}
          />
          {isEdit ? (
            <span className="px-1 text-[12px] text-ink-dim">Единицу нельзя менять, если есть движения</span>
          ) : null}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Категория">
            <select
              {...form.register('categoryId')}
              className="h-11 w-full rounded-md border border-[color:var(--stroke-strong)] bg-[color:var(--bg-solid)] px-2 text-[15px]"
            >
              <option value="">Без категории</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Поставщик">
            <select
              {...form.register('supplierId')}
              className="h-11 w-full rounded-md border border-[color:var(--stroke-strong)] bg-[color:var(--bg-solid)] px-2 text-[15px]"
            >
              <option value="">Не задан</option>
              {suppliers.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>
                  {supplier.name}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label={`Цена, ${display.price}`} hint={isEdit ? `средняя: ${formatCents(product?.avgCostPer1000Cents ?? 0)} / 1000` : 'начальная закупочная'}>
            <Input {...form.register('price')} inputMode="decimal" disabled={isEdit} />
          </Field>
          <Field label={`Минимум, ${display.qty}`} hint="порог для предупреждения">
            <Input {...form.register('minQty')} inputMode="decimal" />
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label={`Упаковка, ${display.qty}`} hint="0 — не указывать">
            <Input {...form.register('packSize')} inputMode="decimal" />
          </Field>
          <Field label="Срок хранения, дней">
            <Input {...form.register('shelfLifeDays')} inputMode="numeric" />
          </Field>
        </div>

        <Field label="Плотность, г/мл" hint="нужна для пересчёта граммы ↔ миллилитры">
          <Input {...form.register('density')} inputMode="decimal" placeholder="например, 1,03" />
        </Field>

        {isEdit && product ? (
          <div className="flex gap-2 border-t border-[color:var(--stroke-soft)] pt-3">
            <Button type="button" variant="secondary" size="sm" onClick={() => onWriteOff?.(product)}>
              Списать
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => onAdjust?.(product)}>
              Инвентаризация
            </Button>
          </div>
        ) : null}

        {isEdit ? (
          <Switch
            checked={form.watch('archived')}
            onChange={(value) => form.setValue('archived', value, { shouldDirty: true })}
            label="В архиве"
            hint="Скрыт из выбора в рецептах"
          />
        ) : null}
      </form>
    </Sheet>
  );

  async function submit(values: FormValues) {
    const unit = values.baseUnit;
    const rate = rateFromDisplayPrice(values.price || '0', unit) ?? 0;
    const minQty = fromDisplayQty(Number(values.minQty.replace(',', '.')) || 0, unit);
    const packSize = fromDisplayQty(Number(values.packSize.replace(',', '.')) || 0, unit);
    const density = values.density.trim() === '' ? null : Number(values.density.replace(',', '.'));

    if (product) {
      const result = await updateProduct(profile!.id, product.id, {
        name: values.name,
        kind: values.kind,
        baseUnit: values.baseUnit,
        categoryId: values.categoryId || null,
        supplierId: values.supplierId || null,
        minQtyMilli: minQty,
        packSizeMilli: packSize,
        densityGPerMl: density,
        shelfLifeDays: Math.max(0, Number(values.shelfLifeDays) || 0),
      });
      if (!result.ok) {
        notify(result.message, 'error');
        return;
      }
      if (values.archived !== product.isArchived) {
        const archived = await archiveProduct(profile!.id, product.id, values.archived);
        if (!archived.ok) {
          notify(archived.message, 'error');
          return;
        }
      }
      notify('Продукт обновлён', 'success');
      onClose();
      return;
    }

    if (rate <= 0 && values.price.trim() !== '' && values.price.trim() !== '0') {
      notify('Проверьте цену', 'error');
      return;
    }

    const result = await createProduct(profile!.id, {
      name: values.name,
      kind: values.kind,
      baseUnit: values.baseUnit,
      categoryId: values.categoryId || null,
      supplierId: values.supplierId || null,
      minQtyMilli: minQty,
      packSizeMilli: packSize,
      densityGPerMl: density,
      shelfLifeDays: Math.max(0, Number(values.shelfLifeDays) || 0),
      initialPricePer1000Cents: rate,
    });

    if (!result.ok) {
      notify(result.message, 'error');
      return;
    }
    notify('Продукт добавлен', 'success');
    onClose();
  }
}
