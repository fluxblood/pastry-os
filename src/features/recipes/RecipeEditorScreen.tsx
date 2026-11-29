import { useMemo, useState } from 'react';
import { ChevronLeft, Plus, Trash2 } from 'lucide-react';
import { formatCents, formatBpAsPercent } from '@/domain/money';
import { formatQty } from '@/domain/quantity';
import { UNIT_LABEL } from '@/domain/units';
import type { BaseUnit, Id, Recipe, RecipeKind, Unit } from '@/domain/types';
import { navigate } from '@/lib/router';
import { countLabel } from '@/lib/format';
import {
  addItem,
  archiveRecipe,
  getRecipeDetail,
  listAllRecipes,
  removeItem,
  updateRecipe,
  updateItem,
} from '@/services/recipe.service';
import { previewRecipe, loadRecipeGraph } from '@/services/costing.service';
import { listProducts } from '@/services/catalog.service';
import { useAsyncQuery } from '@/hooks/useAsyncQuery';
import { useSessionStore } from '@/store/session.store';
import { useUiStore } from '@/store/ui.store';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  GlassCard,
  IconButton,
  Input,
  Metric,
  PageHeader,
  Section,
  Segmented,
  Sheet,
  cn,
} from '@/ui';
import { KIND_LABELS } from './RecipesScreen';

const UNITS_BY_BASE: Record<BaseUnit, Unit[]> = {
  g: ['g', 'kg'],
  ml: ['ml', 'l'],
  pcs: ['pcs'],
};

export function RecipeEditorScreen({ recipeId }: { recipeId: Id }) {
  const profile = useSessionStore((state) => state.profile);
  const settings = useSessionStore((state) => state.settings);
  const notify = useUiStore((state) => state.notify);

  const [target, setTarget] = useState<string>('');
  const [addOpen, setAddOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const [draft, setDraft] = useState<{ itemType: 'product' | 'recipe'; refId: Id; qty: string; unit: Unit; loss: string }>({
    itemType: 'product',
    refId: '',
    qty: '',
    unit: 'g',
    loss: '0',
  });

  const [editItem, setEditItem] = useState<{ id: Id; qty: string; unit: Unit; loss: string } | null>(null);
  const [meta, setMeta] = useState<{ name: string; output: string; labor: string; kind: RecipeKind }>({
    name: '',
    output: '',
    labor: '0',
    kind: 'semi',
  });

  const detail = useAsyncQuery(
    async () => {
      const profileId = profile!.id;
      const [result, products, recipes, graph] = await Promise.all([
        getRecipeDetail(profileId, recipeId),
        listProducts(profileId),
        listAllRecipes(profileId),
        loadRecipeGraph(profileId),
      ]);
      if (!result.ok) throw new Error(result.message);
      return { detail: result.data, products, recipes, graph };
    },
    [recipeId, profile?.id],
    { enabled: Boolean(profile) },
  );

  const recipe = detail.data?.detail.recipe;
  const weightFactor = (recipe?.baseUnit ?? 'g') === 'pcs' ? 1000 : 1_000_000;
  const targetWeightMilli = useMemo(() => {
    const numeric = Number((target || String((recipe?.outputWeightMilli ?? 1_000_000) / weightFactor)).replace(',', '.'));
    return Math.max(0, Math.round(numeric * weightFactor));
  }, [target, recipe?.outputWeightMilli, weightFactor]);

  const preview = useAsyncQuery(
    async () => {
      const result = await previewRecipe(profile!.id, recipeId, {
        targetWeightMilli,
        markupBp: settings!.defaultMarkupBp,
        laborRatePerHourCents: settings!.laborRatePerHourCents,
        laborScalesWithWeight: settings!.laborScalesWithWeight,
      });
      return result.ok ? result.data : null;
    },
    [recipeId, targetWeightMilli, settings?.defaultMarkupBp, settings?.laborRatePerHourCents, settings?.laborScalesWithWeight, profile?.id],
    { enabled: Boolean(profile && settings && recipe) },
  );

  if (!profile || !settings) return null;

  if (detail.error) {
    return (
      <div className="flex flex-col gap-3 px-4 pt-6">
        <PageHeader title="Рецепт" subtitle="Не удалось открыть" />
        <EmptyState title="Рецепт не найден" description={detail.error} action={<Button onClick={() => navigate('/recipes')}>К рецептам</Button>} />
      </div>
    );
  }

  if (!detail.data || !recipe) {
    return (
      <div className="flex flex-col gap-3 px-4 pt-6">
        <GlassCard soft className="h-24 animate-pulse">
          <span className="sr-only">Загрузка</span>
        </GlassCard>
      </div>
    );
  }

  const { detail: info, products, recipes } = detail.data;
  const recipeMap = new Map(recipes.map((item) => [item.id, item]));
  const units = UNITS_BY_BASE[recipe.baseUnit];

  return (
    <div className="flex flex-col gap-4 px-4 pb-6 pt-2">
      <PageHeader
        title={recipe.name}
        subtitle={`${KIND_LABELS[recipe.kind]} · выход ${formatQty(recipe.outputWeightMilli, recipe.baseUnit)}`}
        right={
          <div className="flex gap-2">
            <IconButton label="Назад" onClick={() => navigate('/recipes')}>
              <ChevronLeft size={20} />
            </IconButton>
            <IconButton label="Изменить рецепт" onClick={() => {
              setMeta({
                name: recipe.name,
                output: String(recipe.outputWeightMilli / 1000),
                labor: String(recipe.laborMinutes),
                kind: recipe.kind,
              });
              setEditOpen(true);
            }}>
              <Plus size={19} />
            </IconButton>
          </div>
        }
      />

      <GlassCard className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <span className="text-[13px] text-ink-soft">Расчёт на вес</span>
          <div className="flex items-center gap-2">
            <Input
              value={target}
              onChange={(event) => setTarget(event.target.value)}
              inputMode="decimal"
              placeholder={String(recipe.outputWeightMilli / weightFactor)}
              className="h-9 w-24 text-right"
            />
            <span className="text-[13px] text-ink-soft">{recipe.baseUnit === 'g' ? 'кг' : recipe.baseUnit === 'ml' ? 'л' : 'шт'}</span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <Metric label="Себестоимость" value={preview.data ? formatCents(preview.data.cost.totalCents) : '—'} hint={preview.data ? `${formatCents(preview.data.cost.costPerKgCents)}/кг` : undefined} />
          <Metric
            label="Цена"
            value={preview.data ? formatCents(preview.data.priceCents) : '—'}
            hint={`наценка ${formatBpAsPercent(settings.defaultMarkupBp)}`}
            tone="ok"
          />
        </div>

        {preview.data ? (
          <div className="flex flex-col gap-1 border-t border-[color:var(--stroke-soft)] pt-2 text-[12.5px] text-ink-soft">
            <Line label="Продукты" value={formatCents(preview.data.cost.materialsCents)} />
            <Line label="Труд" value={formatCents(preview.data.cost.laborCents)} />
            {preview.data.cost.wasteCents > 0 ? <Line label="в т.ч. техпотери" value={formatCents(preview.data.cost.wasteCents)} /> : null}
            <Line label="Маржа" value={formatBpAsPercent(preview.data.marginBp)} />
            <Line label="Масштаб" value={`×${preview.data.explosion.scale.toFixed(2).replace('.', ',')}`} />
          </div>
        ) : null}
      </GlassCard>

      <Section
        title="Состав"
        action={
          <button
            type="button"
            onClick={() => {
              setDraft({ itemType: 'product', refId: '', qty: '', unit: units[0] ?? 'g', loss: '0' });
              setAddOpen(true);
            }}
            className="text-[13px] font-medium text-[color:var(--accent-ink)]"
          >
            Добавить
          </button>
        }
      >
        {info.items.length === 0 ? (
          <EmptyState
            title="Состав пуст"
            description="Добавьте продукты или другие рецепты — система посчитает себестоимость автоматически."
            action={<Button size="sm" onClick={() => setAddOpen(true)}>Добавить компонент</Button>}
          />
        ) : (
          <GlassCard soft className="flex flex-col divide-y divide-[color:var(--stroke-soft)]">
            {info.items.map((item) => {
              const isProduct = item.itemType === 'product';
              return (
                <div key={item.id} className="flex items-center gap-3 py-2">
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-[14px] text-ink">{item.displayName}</span>
                    <span className="text-[12px] text-ink-soft">
                      {formatQty(item.qtyMilli, item.unit)}
                      {item.lossPercent > 0 ? ` · потери ${item.lossPercent}%` : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        setEditItem({ id: item.id, qty: String(item.qtyMilli / 1000), unit: item.unit, loss: String(item.lossPercent) })
                      }
                      className="tab-press h-8 rounded-pill px-2 text-[12px] text-ink-soft"
                    >
                      изменить
                    </button>
                    <button
                      type="button"
                      aria-label={`Удалить ${item.displayName}`}
                      onClick={async () => {
                        const result = await removeItem(profile.id, item.id);
                        if (!result.ok) notify(result.message, 'error');
                      }}
                      className="tab-press flex h-8 w-8 items-center justify-center rounded-pill text-[color:var(--danger)]"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                  {isProduct && item.costCents > 0 ? (
                    <span className="w-16 shrink-0 text-right text-[12px] tabular-nums text-ink-dim">{formatCents(item.costCents)}</span>
                  ) : null}
                </div>
              );
            })}
          </GlassCard>
        )}
      </Section>

      {preview.data && preview.data.explosion.leaves.length > 0 ? (
        <Section title="Расход продуктов">
          <GlassCard soft className="flex flex-col divide-y divide-[color:var(--stroke-soft)]">
            {preview.data.explosion.leaves.map((leaf) => (
              <div key={leaf.productId} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0 flex-1 truncate text-[13.5px] text-ink">{leaf.name}</span>
                <span className="text-[13px] tabular-nums text-ink-soft">{formatQty(leaf.qtyMilli, leaf.unit)}</span>
                <span className="w-16 text-right text-[12.5px] tabular-nums text-ink-dim">{formatCents(leaf.costCents)}</span>
              </div>
            ))}
          </GlassCard>
        </Section>
      ) : null}

      {info.items.some((item) => item.itemType === 'recipe') ? (
        <Section title="Дерево состава">
          <GlassCard soft>
            <TreeView
              recipeId={recipe.id}
              recipes={recipeMap}
              graph={detail.data.graph}
              depth={0}
              seen={new Set()}
            />
          </GlassCard>
        </Section>
      ) : null}

      {info.usages.length > 0 ? (
        <GlassCard soft className="text-[13px] text-ink-soft">
          Используется в: {info.usages.map((usage) => usage.name).join(', ')}
        </GlassCard>
      ) : null}

      <div className="flex gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={async () => {
            const result = await archiveRecipe(profile.id, recipe.id, !recipe.isArchived);
            if (!result.ok) {
              notify(result.message, 'error');
              return;
            }
            notify(result.data.isArchived ? 'Рецепт в архиве' : 'Рецепт возвращён', 'success');
          }}
        >
          {recipe.isArchived ? 'Вернуть из архива' : 'В архив'}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setDeleteOpen(true)}>
          Удалить
        </Button>
      </div>

      {/* ---------------------------- добавление строки --------------------------- */}
      <Sheet
        open={addOpen}
        onClose={() => setAddOpen(false)}
        size="tall"
        title="Добавить в состав"
        description="Продукт со склада или другой рецепт"
        footer={
          <>
            <Button variant="secondary" fullWidth onClick={() => setAddOpen(false)}>
              Отмена
            </Button>
            <Button
              fullWidth
              disabled={!draft.refId || draft.qty.trim() === ''}
              onClick={async () => {
                const result = await addItem(profile.id, recipe.id, {
                  itemType: draft.itemType,
                  refId: draft.refId,
                  qty: Number(draft.qty.replace(',', '.')) || 0,
                  unit: draft.unit,
                  lossPercent: Number(draft.loss.replace(',', '.')) || 0,
                });
                if (!result.ok) {
                  notify(result.message, 'error');
                  return;
                }
                setAddOpen(false);
              }}
            >
              Добавить
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Segmented
            value={draft.itemType}
            options={[
              { value: 'product', label: 'Продукт' },
              { value: 'recipe', label: 'Рецепт' },
            ]}
            onChange={(value) => setDraft({ ...draft, itemType: value, refId: '' })}
          />

          <Field label={draft.itemType === 'product' ? 'Продукт' : 'Рецепт'}>
            <select
              value={draft.refId}
              onChange={(event) => setDraft({ ...draft, refId: event.target.value })}
              className="h-11 w-full rounded-md border border-[color:var(--stroke-strong)] bg-[color:var(--bg-solid)] px-2 text-[15px]"
            >
              <option value="">Выберите</option>
              {draft.itemType === 'product'
                ? products.map((product) => (
                    <option key={product.id} value={product.id}>
                      {product.name}
                      {product.avgCostPer1000Cents > 0 ? ` · ${formatCents(product.avgCostPer1000Cents)}/1000` : ''}
                    </option>
                  ))
                : recipes
                    .filter((item) => item.id !== recipe.id && !item.isArchived)
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} · {formatQty(item.outputWeightMilli, item.baseUnit)}
                      </option>
                    ))}
            </select>
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Количество">
              <Input
                value={draft.qty}
                onChange={(event) => setDraft({ ...draft, qty: event.target.value })}
                inputMode="decimal"
                placeholder="0"
              />
            </Field>
            <Field label="Единица">
              <Segmented
                value={draft.unit}
                options={units.map((unit) => ({ value: unit, label: UNIT_LABEL[unit] }))}
                onChange={(value) => setDraft({ ...draft, unit: value })}
              />
            </Field>
          </div>

          <Field label="Техпотери, %" hint="сколько теряется при обработке">
            <Input value={draft.loss} onChange={(event) => setDraft({ ...draft, loss: event.target.value })} inputMode="numeric" />
          </Field>
        </div>
      </Sheet>

      {/* -------------------------------- правка строки ------------------------------- */}
      <Sheet
        open={editItem !== null}
        onClose={() => setEditItem(null)}
        title="Изменить количество"
        footer={
          <>
            <Button variant="secondary" fullWidth onClick={() => setEditItem(null)}>
              Отмена
            </Button>
            <Button
              fullWidth
              onClick={async () => {
                if (!editItem) return;
                const result = await updateItem(profile.id, editItem.id, {
                  qty: Number(editItem.qty.replace(',', '.')) || 0,
                  unit: editItem.unit,
                  lossPercent: Number(editItem.loss.replace(',', '.')) || 0,
                });
                if (!result.ok) {
                  notify(result.message, 'error');
                  return;
                }
                setEditItem(null);
              }}
            >
              Сохранить
            </Button>
          </>
        }
      >
        {editItem ? (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Количество">
                <Input
                  value={editItem.qty}
                  onChange={(event) => setEditItem({ ...editItem, qty: event.target.value })}
                  inputMode="decimal"
                  autoFocus
                />
              </Field>
              <Field label="Единица">
                <Segmented
                  value={editItem.unit}
                  options={units.map((unit) => ({ value: unit, label: UNIT_LABEL[unit] }))}
                  onChange={(value) => setEditItem({ ...editItem, unit: value })}
                />
              </Field>
            </div>
            <Field label="Техпотери, %">
              <Input
                value={editItem.loss}
                onChange={(event) => setEditItem({ ...editItem, loss: event.target.value })}
                inputMode="numeric"
              />
            </Field>
          </div>
        ) : null}
      </Sheet>

      {/* ------------------------------ правка рецепта ---------------------------- */}
      <Sheet
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="Параметры рецепта"
        footer={
          <>
            <Button variant="secondary" fullWidth onClick={() => setEditOpen(false)}>
              Отмена
            </Button>
            <Button
              fullWidth
              onClick={async () => {
                const result = await updateRecipe(profile.id, recipe.id, {
                  name: meta.name,
                  kind: meta.kind,
                  outputWeight: Number(meta.output.replace(',', '.')) || 0,
                  laborMinutes: Number(meta.labor.replace(',', '.')) || 0,
                });
                if (!result.ok) {
                  notify(result.message, 'error');
                  return;
                }
                setEditOpen(false);
              }}
            >
              Сохранить
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label="Название">
            <Input value={meta.name} onChange={(event) => setMeta({ ...meta, name: event.target.value })} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={`Выход, ${recipe.baseUnit === 'g' ? 'кг' : recipe.baseUnit === 'ml' ? 'л' : 'шт'}`}>
              <Input value={meta.output} onChange={(event) => setMeta({ ...meta, output: event.target.value })} inputMode="decimal" />
            </Field>
            <Field label="Труд, минут">
              <Input value={meta.labor} onChange={(event) => setMeta({ ...meta, labor: event.target.value })} inputMode="numeric" />
            </Field>
          </div>
          <Field label="Тип">
            <Segmented
              value={meta.kind}
              options={[
                { value: 'cake', label: 'Торт' },
                { value: 'biscuit', label: 'Бисквит' },
                { value: 'semi', label: 'П/ф' },
                { value: 'filling', label: 'Начинка' },
                { value: 'decoration', label: 'Декор' },
              ]}
              onChange={(value) => setMeta({ ...meta, kind: value })}
            />
          </Field>
        </div>
      </Sheet>

      <ConfirmDialog
        open={deleteOpen}
        danger
        title={`Удалить «${recipe.name}»?`}
        message="Рецепт и его состав будут удалены. Торты и заказы, которые на него ссылаются, потеряют основу."
        confirmLabel="Удалить"
        onCancel={() => setDeleteOpen(false)}
        onConfirm={async () => {
          setDeleteOpen(false);
          const usages = info.usages;
          if (usages.length > 0) {
            notify(`Сначала отвяжите рецепт от: ${usages.map((usage) => usage.name).join(', ')}`, 'error');
            return;
          }
          const result = await archiveRecipe(profile.id, recipe.id, true);
          if (!result.ok) {
            notify(result.message, 'error');
            return;
          }
          notify('Рецепт отправлен в архив', 'success');
          navigate('/recipes');
        }}
      />

      <p className="text-center text-[12px] text-ink-dim">
        {countLabel(info.items.length, ['компонент', 'компонента', 'компонентов'])} · труд {recipe.laborMinutes} мин
      </p>
    </div>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <span>{label}</span>
      <span className="tabular-nums text-ink">{value}</span>
    </div>
  );
}

function TreeView({
  recipeId,
  recipes,
  graph,
  depth,
  seen,
}: {
  recipeId: Id;
  recipes: Map<Id, Recipe>;
  graph: Awaited<ReturnType<typeof loadRecipeGraph>>;
  depth: number;
  seen: Set<Id>;
}) {
  if (depth > 4 || seen.has(recipeId)) return null;
  const nextSeen = new Set(seen);
  nextSeen.add(recipeId);

  const items = graph.items.get(recipeId) ?? [];
  const productMap = graph.products;

  return (
    <div className={cn('flex flex-col gap-1', depth > 0 && 'pl-3')}>
      {items.length === 0 ? <span className="text-[12.5px] text-ink-dim">нет состава</span> : null}
      {items.map((item) => {
        const name =
          item.itemType === 'product'
            ? (productMap.get(item.refId)?.name ?? 'продукт')
            : (recipes.get(item.refId)?.name ?? graph.recipes.get(item.refId)?.name ?? 'рецепт');

        return (
          <div key={item.id} className="flex flex-col">
            <div className="flex items-center justify-between gap-2">
              <span className={cn('truncate text-[13px]', depth === 0 ? 'text-ink' : 'text-ink-soft')}>
                {depth > 0 ? '└ ' : ''}
                {name}
              </span>
              <span className="shrink-0 text-[12px] tabular-nums text-ink-dim">{formatQty(item.qtyMilli, item.unit)}</span>
            </div>
            {item.itemType === 'recipe' ? (
              <TreeView recipeId={item.refId} recipes={recipes} graph={graph} depth={depth + 1} seen={nextSeen} />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
