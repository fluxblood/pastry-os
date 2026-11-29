import { useMemo, useState } from 'react';
import { ChefHat, Plus } from 'lucide-react';
import { formatCents } from '@/domain/money';
import { formatQty } from '@/domain/quantity';
import type { BaseUnit, Id, RecipeKind } from '@/domain/types';
import { countLabel } from '@/lib/format';
import { navigate } from '@/lib/router';
import { listAllRecipes, createRecipe, countRecipeItems } from '@/services/recipe.service';
import { listCakes, createCake } from '@/services/cake.service';
import { parseCents } from '@/domain/money';
import { useAsyncQuery } from '@/hooks/useAsyncQuery';
import { useSessionStore } from '@/store/session.store';
import { useUiStore } from '@/store/ui.store';
import {
  Button,
  Chip,
  EmptyState,
  Field,
  GlassCard,
  IconButton,
  Input,
  PageHeader,
  Segmented,
  Sheet,
} from '@/ui';

type Tab = 'all' | 'semi' | 'fillings' | 'decor' | 'cakes';

export const KIND_LABELS: Record<RecipeKind, string> = {
  cake: 'Торт',
  biscuit: 'Бисквит',
  filling: 'Начинка',
  decoration: 'Декор',
  semi: 'Полуфабрикат',
  cream: 'Крем',
  other: 'Прочее',
};

const KIND_OPTIONS: Array<{ value: RecipeKind; label: string }> = [
  { value: 'cake', label: 'Торт' },
  { value: 'biscuit', label: 'Бисквит' },
  { value: 'semi', label: 'Крем/ПФ' },
  { value: 'filling', label: 'Начинка' },
  { value: 'decoration', label: 'Декор' },
];

export function RecipesScreen() {
  const profile = useSessionStore((state) => state.profile);
  const settings = useSessionStore((state) => state.settings);
  const notify = useUiStore((state) => state.notify);

  const [tab, setTab] = useState<Tab>('all');
  const [cakeOpen, setCakeOpen] = useState(false);
  const [cakeDraft, setCakeDraft] = useState<{ name: string; recipeId: Id; pricePerKg: string; minWeight: string; step: string }>({
    name: '',
    recipeId: '',
    pricePerKg: '2000',
    minWeight: '1',
    step: '0,5',
  });
  const [createOpen, setCreateOpen] = useState(false);
  const [draft, setDraft] = useState<{ name: string; kind: RecipeKind; outputWeight: string; unit: BaseUnit; labor: string }>({
    name: '',
    kind: 'cake',
    outputWeight: '1000',
    unit: 'g',
    labor: '0',
  });

  const { data, loading } = useAsyncQuery(
    async () => {
      const profileId = profile!.id;
      const [recipes, cakes, items] = await Promise.all([
        listAllRecipes(profileId),
        listCakes(profileId),
        countRecipeItems(profileId),
      ]);
      return { recipes, cakes, items };
    },
    [profile?.id],
    { enabled: Boolean(profile) },
  );

  const counts = data?.items ?? new Map<Id, number>();

  const filtered = useMemo(() => {
    const recipes = data?.recipes ?? [];
    if (tab === 'all') return recipes.filter((recipe) => !recipe.isArchived);
    if (tab === 'semi') return recipes.filter((recipe) => recipe.kind === 'semi' || recipe.kind === 'cream');
    if (tab === 'fillings') return recipes.filter((recipe) => recipe.kind === 'filling');
    if (tab === 'decor') return recipes.filter((recipe) => recipe.kind === 'decoration');
    return [];
  }, [data?.recipes, tab]);

  if (!profile || !settings) return null;

  return (
    <div className="flex flex-col gap-4 px-4 pb-4 pt-2">
      <PageHeader
        title="Рецепты"
        subtitle={countLabel(data?.recipes.filter((recipe) => !recipe.isArchived).length ?? 0, ['рецепт', 'рецепта', 'рецептов'])}
        right={
          <IconButton label="Новый рецепт" onClick={() => setCreateOpen(true)}>
            <Plus size={19} />
          </IconButton>
        }
      />

      <Segmented
        value={tab}
        options={[
          { value: 'all', label: 'Все' },
          { value: 'semi', label: 'П/ф' },
          { value: 'fillings', label: 'Начинки' },
          { value: 'decor', label: 'Декор' },
          { value: 'cakes', label: 'Торты' },
        ]}
        onChange={setTab}
      />

      {loading ? (
        <GlassCard soft className="h-24 animate-pulse">
          <span className="sr-only">Загрузка</span>
        </GlassCard>
      ) : null}

      {tab !== 'cakes' ? (
        <div className="flex flex-col gap-2">
          {filtered.length === 0 && !loading ? (
            <EmptyState
              icon={<ChefHat size={22} />}
              title="Пока нет рецептов"
              description="Начните с бисквита или крема: они станут основой начинок и тортов."
              action={<Button size="sm" onClick={() => setCreateOpen(true)}>Создать рецепт</Button>}
            />
          ) : null}

          {filtered.map((recipe) => (
            <GlassCard key={recipe.id} soft onClick={() => navigate(`/recipes/${recipe.id}`)} className="flex items-center gap-3">
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[15px] font-medium text-ink">{recipe.name}</span>
                <span className="text-[12px] text-ink-soft">
                  выход {formatQty(recipe.outputWeightMilli, recipe.baseUnit)}
                  {counts.get(recipe.id) ? ` · ${countLabel(counts.get(recipe.id) ?? 0, ['компонент', 'компонента', 'компонентов'])}` : ' · пусто'}
                  {recipe.laborMinutes > 0 ? ` · ${recipe.laborMinutes} мин` : ''}
                </span>
              </div>
              <Chip tone={recipe.kind === 'cake' ? 'accent' : 'neutral'}>{KIND_LABELS[recipe.kind]}</Chip>
            </GlassCard>
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <Button size="sm" variant="secondary" fullWidth icon={<Plus size={16} />} onClick={() => setCakeOpen(true)}>
            Новый торт
          </Button>
          {(data?.cakes ?? []).length === 0 ? (
            <EmptyState
              title="Тортов пока нет"
              description="Торт — это базовый рецепт плюс цена за килограмм. Он появится в витрине для заказчика."
            />
          ) : (
            (data?.cakes ?? []).map((cake) => (
              <GlassCard key={cake.id} soft className="flex items-center gap-3">
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[15px] font-medium text-ink">{cake.name}</span>
                  <span className="text-[12px] text-ink-soft">
                    {cake.recipeName} · {formatCents(cake.basePricePerKgCents)}/кг
                  </span>
                </div>
                <Chip tone={cake.isActive ? 'ok' : 'neutral'}>{cake.isActive ? 'активен' : 'скрыт'}</Chip>
              </GlassCard>
            ))
          )}
        </div>
      )}

      <Sheet
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        size="tall"
        title="Новый рецепт"
        description="Выход — сколько получается готового продукта по рецепту"
        footer={
          <>
            <Button variant="secondary" fullWidth onClick={() => setCreateOpen(false)}>
              Отмена
            </Button>
            <Button
              fullWidth
              disabled={draft.name.trim().length === 0}
              onClick={async () => {
                const result = await createRecipe(profile.id, {
                  name: draft.name,
                  kind: draft.kind,
                  baseUnit: draft.unit,
                  outputWeight: Number(draft.outputWeight.replace(',', '.')) || 0,
                  laborMinutes: Number(draft.labor.replace(',', '.')) || 0,
                });
                if (!result.ok) {
                  notify(result.message, 'error');
                  return;
                }
                setCreateOpen(false);
                setDraft({ name: '', kind: 'cake', outputWeight: '1000', unit: 'g', labor: '0' });
                navigate(`/recipes/${result.data.id}`);
              }}
            >
              Создать
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label="Название">
            <Input
              value={draft.name}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              placeholder="Бисквит на меду"
              autoFocus
            />
          </Field>

          <div className="flex flex-col gap-1.5">
            <span className="px-1 text-[13px] font-medium text-ink-soft">Тип</span>
            <Segmented
              value={draft.kind}
              options={KIND_OPTIONS}
              onChange={(value) => setDraft({ ...draft, kind: value })}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Выход">
              <Input
                value={draft.outputWeight}
                onChange={(event) => setDraft({ ...draft, outputWeight: event.target.value })}
                inputMode="decimal"
              />
            </Field>
            <Field label="Труд, минут">
              <Input
                value={draft.labor}
                onChange={(event) => setDraft({ ...draft, labor: event.target.value })}
                inputMode="numeric"
              />
            </Field>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="px-1 text-[13px] font-medium text-ink-soft">Единица выхода</span>
            <Segmented
              value={draft.unit}
              options={[
                { value: 'g', label: 'граммы' },
                { value: 'ml', label: 'миллилитры' },
                { value: 'pcs', label: 'штуки' },
              ]}
              onChange={(value) => setDraft({ ...draft, unit: value })}
            />
          </div>
        </div>
      </Sheet>

      <Sheet
        open={cakeOpen}
        onClose={() => setCakeOpen(false)}
        title="Новый торт"
        description="Торт = базовый рецепт + цена за килограмм"
        footer={
          <>
            <Button variant="secondary" fullWidth onClick={() => setCakeOpen(false)}>
              Отмена
            </Button>
            <Button
              fullWidth
              disabled={cakeDraft.name.trim().length === 0 || !cakeDraft.recipeId}
              onClick={async () => {
                const price = parseCents(cakeDraft.pricePerKg) ?? 0;
                const result = await createCake(profile.id, {
                  recipeId: cakeDraft.recipeId,
                  name: cakeDraft.name,
                  basePricePerKgCents: price,
                  minWeightGrams: (Number(cakeDraft.minWeight.replace(',', '.')) || 1) * 1000,
                  stepWeightGrams: (Number(cakeDraft.step.replace(',', '.')) || 0.5) * 1000,
                  maxWeightGrams: 5000,
                });
                if (!result.ok) {
                  notify(result.message, 'error');
                  return;
                }
                setCakeOpen(false);
                setCakeDraft({ name: '', recipeId: '', pricePerKg: '2000', minWeight: '1', step: '0,5' });
                notify('Торт добавлен в каталог', 'success');
              }}
            >
              Создать
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label="Название">
            <Input
              value={cakeDraft.name}
              onChange={(event) => setCakeDraft({ ...cakeDraft, name: event.target.value })}
              placeholder="Медовик"
              autoFocus
            />
          </Field>

          <Field label="Базовый рецепт">
            <select
              value={cakeDraft.recipeId}
              onChange={(event) => setCakeDraft({ ...cakeDraft, recipeId: event.target.value })}
              className="h-11 w-full rounded-md border border-[color:var(--stroke-strong)] bg-[color:var(--bg-solid)] px-2 text-[15px]"
            >
              <option value="">Выберите рецепт</option>
              {(data?.recipes ?? [])
                .filter((recipe) => !recipe.isArchived)
                .map((recipe) => (
                  <option key={recipe.id} value={recipe.id}>
                    {recipe.name} · {KIND_LABELS[recipe.kind]}
                  </option>
                ))}
            </select>
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Цена, ₽/кг">
              <Input
                value={cakeDraft.pricePerKg}
                onChange={(event) => setCakeDraft({ ...cakeDraft, pricePerKg: event.target.value })}
                inputMode="decimal"
              />
            </Field>
            <Field label="Мин. вес, кг">
              <Input
                value={cakeDraft.minWeight}
                onChange={(event) => setCakeDraft({ ...cakeDraft, minWeight: event.target.value })}
                inputMode="decimal"
              />
            </Field>
          </div>

          <Field label="Шаг веса, кг" hint="заказчик выбирает вес кратно шагу">
            <Input
              value={cakeDraft.step}
              onChange={(event) => setCakeDraft({ ...cakeDraft, step: event.target.value })}
              inputMode="decimal"
            />
          </Field>
        </div>
      </Sheet>
    </div>
  );
}
