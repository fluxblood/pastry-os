import type {
  BaseUnit,
  Decoration,
  DecorationType,
  Filling,
  Id,
  MilliQty,
  Product,
  Recipe,
  RecipeItem,
  RecipeKind,
  RefType,
  Result,
  SemiFinishedProduct,
  Unit,
} from '@/domain/types';
import { fail, ok } from '@/domain/types';
import { buildEntity, listScoped, touchEntity } from '@/db/repositories/base';
import { convert, UNIT_LABEL } from '@/domain/units';
import { detectCycle, findUsages, MAX_RECIPE_DEPTH, wouldCreateCycle, type RecipeGraph } from '@/domain/recipe-graph';
import { emitDataChanged } from '@/lib/events';
import { getDb } from './db-context';
import { loadRecipeGraph } from './costing.service';
import { logChange } from './operations';

/**
 * RecipeService: конструктор рецептов, полуфабрикаты, начинки, декор.
 * Любое изменение состава проверяется на цикл ДО записи, поэтому битого графа
 * в базе не бывает.
 */

export interface RecipeInput {
  name: string;
  kind: RecipeKind;
  baseUnit: BaseUnit;
  /** Выход в базовых единицах: граммы, миллилитры или штуки. */
  outputWeight: number;
  portions?: number;
  laborMinutes?: number;
  lossPercent?: number;
  instructions?: string;
}

export interface RecipeItemInput {
  itemType: 'product' | 'recipe';
  refId: Id;
  /** Количество в выбранной единице. */
  qty: number;
  unit: Unit;
  lossPercent?: number;
  note?: string;
}

export interface RecipeItemView extends RecipeItem {
  displayName: string;
  unitLabel: string;
  qtyDisplay: number;
  costCents: number;
}

export interface RecipeDetail {
  recipe: Recipe;
  items: RecipeItemView[];
  usages: Array<{ recipeId: Id; name: string }>;
}

function graphOf(detail: { recipes: Map<Id, Recipe>; items: Map<Id, RecipeItem[]> }): RecipeGraph {
  return { recipes: detail.recipes, items: detail.items };
}

export async function listRecipes(
  profileId: Id,
  opts?: { kind?: RecipeKind; includeArchived?: boolean },
): Promise<Recipe[]> {
  const recipes = await listScoped(getDb().recipes, profileId);
  return recipes
    .filter((recipe) => (opts?.includeArchived ? true : !recipe.isArchived))
    .filter((recipe) => (opts?.kind ? recipe.kind === opts.kind : true))
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

export async function listAllRecipes(profileId: Id): Promise<Recipe[]> {
  return listRecipes(profileId, { includeArchived: true });
}

export async function getRecipe(profileId: Id, id: Id): Promise<Result<Recipe>> {  const recipe = await getDb().recipes.get(id);
  if (!recipe || recipe.deletedAt !== null) return fail('NOT_FOUND', 'Рецепт не найден');
  if (recipe.profileId !== profileId) return fail('PROFILE_MISMATCH', 'Рецепт принадлежит другому профилю');
  return ok(recipe);
}

/** Сколько строк состава у каждого рецепта — для списков без лишних запросов. */
export async function countRecipeItems(profileId: Id): Promise<Map<Id, number>> {
  const rows = await listScoped(getDb().recipeItems, profileId);
  const map = new Map<Id, number>();
  for (const row of rows) map.set(row.recipeId, (map.get(row.recipeId) ?? 0) + 1);
  return map;
}

export async function createRecipe(profileId: Id, input: RecipeInput): Promise<Result<Recipe>> {
  const db = getDb();
  const name = input.name.trim();
  if (!name) return fail('VALIDATION', 'Укажите название рецепта');
  if (!(input.outputWeight > 0)) return fail('ZERO_OUTPUT', 'Выход рецепта должен быть больше нуля');

  const existing = await listScoped(db.recipes, profileId, (recipe) => !recipe.isArchived);
  if (existing.some((recipe) => recipe.name.toLowerCase() === name.toLowerCase())) {
    return fail('DUPLICATE', 'Рецепт с таким названием уже есть');
  }

  const recipe = buildEntity<Recipe>(profileId, {
    name,
    kind: input.kind,
    outputWeightMilli: Math.round(input.outputWeight * 1000),
    portions: Math.max(1, input.portions ?? 1),
    baseUnit: input.baseUnit,
    laborMinutes: Math.max(0, input.laborMinutes ?? 0),
    lossPercent: Math.min(Math.max(input.lossPercent ?? 0, 0), 90),
    instructions: input.instructions?.trim() ?? '',
    photoId: null,
    isArchived: false,
    currentVersion: 1,
  }) as Recipe;

  await db.recipes.add(recipe);
  await syncDerivedEntities(profileId, recipe);
  emitDataChanged();
  return ok(recipe);
}

/**
 * Рецепт-начинка автоматически получает карточку начинки, рецепт-декор — карточку декора,
 * полуфабрикат — запись П/ф. Это держит сущности синхронными без ручного дублирования.
 */
async function syncDerivedEntities(profileId: Id, recipe: Recipe): Promise<void> {
  const db = getDb();

  if (recipe.kind === 'semi' || recipe.kind === 'cream') {
    const existing = await db.semiFinishedProducts.where('[profileId+recipeId]').equals([profileId, recipe.id]).first();
    if (!existing) {
      const row = buildEntity<SemiFinishedProduct>(profileId, {
        recipeId: recipe.id,
        name: recipe.name,
        qtyMilli: 0,
        batchWeightMilli: recipe.outputWeightMilli,
        shelfLifeHours: 24,
        storageTemp: '+2…+6 °C',
        costPer1000Cents: 0,
      }) as SemiFinishedProduct;
      await db.semiFinishedProducts.add(row);
    }
    return;
  }

  if (recipe.kind === 'filling') {
    const existing = await db.fillings.where('[profileId+recipeId]').equals([profileId, recipe.id]).first();
    if (!existing) {
      const count = await db.fillings.where('profileId').equals(profileId).count();
      const row = buildEntity<Filling>(profileId, {
        recipeId: recipe.id,
        name: recipe.name,
        flavorProfile: '',
        photoId: null,
        pricePerKgCents: 0,
        isActive: true,
        sortOrder: count,
      }) as Filling;
      await db.fillings.add(row);
    }
    return;
  }

  if (recipe.kind === 'decoration') {
    const existing = await db.decorations.where('[profileId+recipeId]').equals([profileId, recipe.id]).first();
    if (!existing) {
      const row = buildEntity<Decoration>(profileId, {
        recipeId: recipe.id,
        name: recipe.name,
        type: 'other',
        costMode: 'per_item',
        priceCents: 0,
        weightMilli: recipe.outputWeightMilli,
        photoId: null,
        isActive: true,
      }) as Decoration;
      await db.decorations.add(row);
    }
  }
}

export async function updateRecipe(
  profileId: Id,
  id: Id,
  patch: Partial<RecipeInput> & { isArchived?: boolean },
): Promise<Result<Recipe>> {
  const db = getDb();
  const found = await getRecipe(profileId, id);
  if (!found.ok) return found;

  const name = patch.name !== undefined ? patch.name.trim() : found.data.name;
  if (!name) return fail('VALIDATION', 'Укажите название рецепта');
  if (patch.outputWeight !== undefined && !(patch.outputWeight > 0)) {
    return fail('ZERO_OUTPUT', 'Выход рецепта должен быть больше нуля');
  }

  const next = touchEntity(found.data, {
    ...patch,
    name,
    outputWeightMilli: patch.outputWeight !== undefined ? Math.round(patch.outputWeight * 1000) : found.data.outputWeightMilli,
    laborMinutes: patch.laborMinutes !== undefined ? Math.max(0, patch.laborMinutes) : found.data.laborMinutes,
    currentVersion: found.data.currentVersion + 1,
  });

  await db.recipes.put(next);
  await logChange(db, profileId, 'recipes', id, 'update', next.rev);
  emitDataChanged();
  return ok(next);
}

/** Перевод количества в милли-единицы базового измерения рецепта. */
export function normalizeItemQty(
  qty: number,
  unit: Unit,
  targetBase: BaseUnit,
  product?: Product | null,
): Result<MilliQty> {
  if (!(qty > 0)) return fail('VALIDATION', 'Количество должно быть больше нуля');

  const options = product
    ? { densityGPerMl: product.densityGPerMl, packSizeMilli: product.packSizeMilli }
    : undefined;

  const converted = convert(qty, unit, targetBase, options);
  if (!converted.ok) return converted;
  return ok(Math.round(converted.data * 1000));
}

export async function addItem(profileId: Id, recipeId: Id, input: RecipeItemInput): Promise<Result<RecipeItem>> {
  const db = getDb();
  const recipeResult = await getRecipe(profileId, recipeId);
  if (!recipeResult.ok) return fail<RecipeItem>(recipeResult.code, recipeResult.message);
  const recipe = recipeResult.data;

  const graph = await loadRecipeGraph(profileId);

  let product: Product | null = null;
  if (input.itemType === 'product') {
    const found = graph.products.get(input.refId);
    if (!found) return fail('NOT_FOUND', 'Продукт не найден');
    if (found.isArchived) return fail('IMMUTABLE', 'Продукт в архиве');
    product = found;
  } else {
    if (input.refId === recipeId) return fail('RECIPE_CYCLE', 'Рецепт не может включать сам себя');
    const child = graph.recipes.get(input.refId);
    if (!child) return fail('NOT_FOUND', 'Компонент не найден');
    if (child.isArchived) return fail('IMMUTABLE', 'Компонент в архиве');

    const cycle = wouldCreateCycle(graphOf(graph), recipeId, 'recipe', input.refId);
    if (cycle) {
      const names = cycle.map((id) => graph.recipes.get(id)?.name ?? id.slice(0, 8));
      return fail('RECIPE_CYCLE', `Образуется цикл: ${names.join(' → ')}`, { cyclePath: cycle });
    }
  }

  const qtyResult = normalizeItemQty(input.qty, input.unit, recipe.baseUnit, product);
  if (!qtyResult.ok) return fail<RecipeItem>(qtyResult.code, qtyResult.message);

  const siblings = graph.items.get(recipeId) ?? [];
  if (siblings.some((item) => item.itemType === input.itemType && item.refId === input.refId)) {
    return fail('DUPLICATE', 'Этот компонент уже добавлен — измените его количество');
  }

  const item = buildEntity<RecipeItem>(profileId, {
    recipeId,
    itemType: input.itemType,
    refId: input.refId,
    qtyMilli: qtyResult.data,
    unit: input.unit,
    lossPercent: Math.min(Math.max(input.lossPercent ?? 0, 0), 90),
    isOptional: false,
    sortOrder: siblings.length,
    note: input.note?.trim() ?? '',
  }) as RecipeItem;

  await db.recipeItems.add(item);
  emitDataChanged();
  return ok(item);
}

export async function updateItem(
  profileId: Id,
  itemId: Id,
  patch: { qty?: number; unit?: Unit; lossPercent?: number; note?: string; isOptional?: boolean },
): Promise<Result<RecipeItem>> {
  const db = getDb();
  const item = await db.recipeItems.get(itemId);
  if (!item || item.deletedAt !== null) return fail('NOT_FOUND', 'Строка состава не найдена');
  if (item.profileId !== profileId) return fail('PROFILE_MISMATCH', 'Строка принадлежит другому профилю');

  const recipeResult = await getRecipe(profileId, item.recipeId);
  if (!recipeResult.ok) return fail<RecipeItem>(recipeResult.code, recipeResult.message);

  let qtyMilli = item.qtyMilli;
  let unit = item.unit;
  if (patch.qty !== undefined || patch.unit !== undefined) {
    const graph = await loadRecipeGraph(profileId);
    const product = item.itemType === 'product' ? (graph.products.get(item.refId) ?? null) : null;
    const nextUnit = patch.unit ?? item.unit;
    const nextQty = patch.qty ?? item.qtyMilli / 1000;
    const normalized = normalizeItemQty(nextQty, nextUnit, recipeResult.data.baseUnit, product);
    if (!normalized.ok) return fail<RecipeItem>(normalized.code, normalized.message);
    qtyMilli = normalized.data;
    unit = nextUnit;
  }

  const next = touchEntity(item, {
    qtyMilli,
    unit,
    lossPercent: patch.lossPercent !== undefined ? Math.min(Math.max(patch.lossPercent, 0), 90) : item.lossPercent,
    note: patch.note !== undefined ? patch.note.trim() : item.note,
    isOptional: patch.isOptional ?? item.isOptional,
  });

  await db.recipeItems.put(next);
  emitDataChanged();
  return ok(next);
}

export async function removeItem(profileId: Id, itemId: Id): Promise<Result<void>> {
  const db = getDb();
  const item = await db.recipeItems.get(itemId);
  if (!item || item.deletedAt !== null) return fail('NOT_FOUND', 'Строка состава не найдена');
  if (item.profileId !== profileId) return fail('PROFILE_MISMATCH', 'Строка принадлежит другому профилю');
  await db.recipeItems.delete(itemId);
  emitDataChanged();
  return ok(undefined);
}

export async function getRecipeDetail(profileId: Id, id: Id): Promise<Result<RecipeDetail>> {
  const found = await getRecipe(profileId, id);
  if (!found.ok) return found;

  const graph = await loadRecipeGraph(profileId);
  const recipe = found.data;
  const rawItems = graph.items.get(id) ?? [];

  const items: RecipeItemView[] = rawItems.map((item) => {
    const displayName =
      item.itemType === 'product'
        ? (graph.products.get(item.refId)?.name ?? 'продукт удалён')
        : (graph.recipes.get(item.refId)?.name ?? 'компонент удалён');

    const rate =
      item.itemType === 'product'
        ? (graph.products.get(item.refId)?.avgCostPer1000Cents ?? 0)
        : 0;

    return {
      ...item,
      displayName,
      unitLabel: UNIT_LABEL[item.unit],
      qtyDisplay: item.qtyMilli / 1000,
      costCents: item.itemType === 'product' ? Math.round((item.qtyMilli * rate) / 1_000_000) : 0,
    };
  });

  return ok({ recipe, items, usages: findUsages(graphOf(graph), id) });
}

export async function duplicateRecipe(profileId: Id, id: Id): Promise<Result<Recipe>> {
  const db = getDb();
  const detail = await getRecipeDetail(profileId, id);
  if (!detail.ok) return fail<Recipe>(detail.code, detail.message);

  const copy = await createRecipe(profileId, {
    name: `${detail.data.recipe.name} (копия)`,
    kind: detail.data.recipe.kind,
    baseUnit: detail.data.recipe.baseUnit,
    outputWeight: detail.data.recipe.outputWeightMilli / 1000,
    portions: detail.data.recipe.portions,
    laborMinutes: detail.data.recipe.laborMinutes,
    lossPercent: detail.data.recipe.lossPercent,
    instructions: detail.data.recipe.instructions,
  });
  if (!copy.ok) return copy;

  for (const item of detail.data.items) {
    const added = await addItem(profileId, copy.data.id, {
      itemType: item.itemType,
      refId: item.refId,
      qty: item.qtyMilli / 1000,
      unit: 'g',
      lossPercent: item.lossPercent,
      note: item.note,
    });
    if (!added.ok) return fail<Recipe>(added.code, added.message);
  }

  await db.recipes.put(touchEntity(copy.data, { currentVersion: 1 }));
  return ok(copy.data);
}

export async function archiveRecipe(profileId: Id, id: Id, archived = true): Promise<Result<Recipe>> {
  const db = getDb();
  const found = await getRecipe(profileId, id);
  if (!found.ok) return found;

  if (archived) {
    const graph = await loadRecipeGraph(profileId);
    const usages = findUsages(graphOf(graph), id).filter((usage) => !graph.recipes.get(usage.recipeId)?.isArchived);
    if (usages.length > 0) {
      return fail('IMMUTABLE', `Рецепт используется: ${usages.map((u) => u.name).join(', ')}`);
    }
    const cakes = await listScoped(db.cakes, profileId, (cake) => cake.recipeId === id && cake.isActive);
    if (cakes.length > 0) return fail('IMMUTABLE', 'Рецепт используется в активном торте');
  }

  const next = touchEntity(found.data, { isArchived: archived });
  await db.recipes.put(next);
  emitDataChanged();
  return ok(next);
}

/* --------------------------- полуфабрикаты --------------------------- */

export async function listSemiFinished(profileId: Id): Promise<Array<SemiFinishedProduct & { recipeName: string }>> {
  const db = getDb();
  const [rows, recipes] = await Promise.all([
    listScoped(db.semiFinishedProducts, profileId),
    listAllRecipes(profileId),
  ]);
  const names = new Map(recipes.map((recipe) => [recipe.id, recipe.name]));
  return rows
    .map((row) => ({ ...row, recipeName: names.get(row.recipeId) ?? row.name }))
    .sort((a, b) => a.recipeName.localeCompare(b.recipeName, 'ru'));
}

export async function ensureSemiFinished(
  profileId: Id,
  recipeId: Id,
  extra?: { batchWeight?: number; shelfLifeHours?: number; storageTemp?: string },
): Promise<Result<SemiFinishedProduct>> {
  const db = getDb();
  const existing = await db.semiFinishedProducts.where('[profileId+recipeId]').equals([profileId, recipeId]).first();
  if (existing) return ok(existing);

  const recipe = await getRecipe(profileId, recipeId);
  if (!recipe.ok) return fail<SemiFinishedProduct>(recipe.code, recipe.message);

  const row = buildEntity<SemiFinishedProduct>(profileId, {
    recipeId,
    name: recipe.data.name,
    qtyMilli: 0,
    batchWeightMilli: Math.round((extra?.batchWeight ?? recipe.data.outputWeightMilli / 1000) * 1000),
    shelfLifeHours: extra?.shelfLifeHours ?? 24,
    storageTemp: extra?.storageTemp ?? '+2…+6 °C',
    costPer1000Cents: 0,
  }) as SemiFinishedProduct;

  await db.semiFinishedProducts.add(row);
  emitDataChanged();
  return ok(row);
}

/* ------------------------------ начинки ------------------------------ */

export interface FillingInput {
  recipeId: Id;
  name?: string;
  flavorProfile?: string;
  pricePerKgCents?: number;
}

export async function listFillings(profileId: Id, opts?: { activeOnly?: boolean }): Promise<Filling[]> {
  const rows = await listScoped(getDb().fillings, profileId);
  return rows
    .filter((row) => (opts?.activeOnly ? row.isActive : true))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'ru'));
}

export async function createFilling(profileId: Id, input: FillingInput): Promise<Result<Filling>> {
  const db = getDb();
  const recipe = await getRecipe(profileId, input.recipeId);
  if (!recipe.ok) return fail<Filling>(recipe.code, recipe.message);

  const existing = await db.fillings.where('[profileId+recipeId]').equals([profileId, input.recipeId]).first();
  if (existing) return fail('DUPLICATE', 'Начинка для этого рецепта уже есть');

  const count = (await listFillings(profileId)).length;
  const filling = buildEntity<Filling>(profileId, {
    recipeId: input.recipeId,
    name: input.name?.trim() || recipe.data.name,
    flavorProfile: input.flavorProfile?.trim() ?? '',
    photoId: null,
    pricePerKgCents: Math.max(0, input.pricePerKgCents ?? 0),
    isActive: true,
    sortOrder: count,
  }) as Filling;

  await db.fillings.add(filling);
  emitDataChanged();
  return ok(filling);
}

export async function toggleFilling(profileId: Id, id: Id, isActive: boolean): Promise<Result<Filling>> {
  const db = getDb();
  const row = await db.fillings.get(id);
  if (!row || row.profileId !== profileId) return fail('NOT_FOUND', 'Начинка не найдена');
  const next = touchEntity(row, { isActive });
  await db.fillings.put(next);
  emitDataChanged();
  return ok(next);
}

/* -------------------------------- декор ------------------------------ */

export interface DecorationInput {
  recipeId: Id;
  name?: string;
  type: DecorationType;
  costMode: 'per_item' | 'per_kg';
  priceCents: number;
  weightGrams?: number;
}

export async function listDecorations(profileId: Id): Promise<Decoration[]> {
  const rows = await listScoped(getDb().decorations, profileId);
  return rows.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

export async function createDecoration(profileId: Id, input: DecorationInput): Promise<Result<Decoration>> {
  const db = getDb();
  const recipe = await getRecipe(profileId, input.recipeId);
  if (!recipe.ok) return fail<Decoration>(recipe.code, recipe.message);

  const decoration = buildEntity<Decoration>(profileId, {
    recipeId: input.recipeId,
    name: input.name?.trim() || recipe.data.name,
    type: input.type,
    costMode: input.costMode,
    priceCents: Math.max(0, Math.round(input.priceCents)),
    weightMilli: Math.max(0, Math.round((input.weightGrams ?? 0) * 1000)),
    photoId: null,
    isActive: true,
  }) as Decoration;

  await db.decorations.add(decoration);
  emitDataChanged();
  return ok(decoration);
}

/** Проверка графа профиля целиком (для настроек и бэкапов). */
export async function checkRecipeGraph(profileId: Id): Promise<Result<{ cycles: Id[][]; depth: number }>> {
  const graph = await loadRecipeGraph(profileId);
  const cycles: Id[][] = [];
  let maxDepth = 0;

  for (const recipeId of graph.recipes.keys()) {
    const cycle = detectCycle({ recipes: graph.recipes, items: graph.items }, recipeId);
    if (cycle) cycles.push(cycle);
  }

  const depthOf = (recipeId: Id, seen: Set<Id>): number => {
    if (seen.has(recipeId)) return MAX_RECIPE_DEPTH;
    const next = new Set(seen);
    next.add(recipeId);
    const children = (graph.items.get(recipeId) ?? []).filter((item) => item.itemType === 'recipe');
    return 1 + Math.max(0, ...children.map((child) => depthOf(child.refId, next)));
  };

  for (const recipeId of graph.recipes.keys()) {
    maxDepth = Math.max(maxDepth, depthOf(recipeId, new Set()));
  }

  return ok({ cycles, depth: maxDepth });
}

export type { RefType };
