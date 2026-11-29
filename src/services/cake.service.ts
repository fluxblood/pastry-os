import type { Cake, CakeComponent, ComponentType, Id, MilliQty, Result } from '@/domain/types';
import { fail, ok } from '@/domain/types';
import { buildEntity, listScoped, touchEntity } from '@/db/repositories/base';
import { mulRatioCents } from '@/domain/money';
import { normalizeWeightMilli } from '@/domain/quantity';
import { emitDataChanged } from '@/lib/events';
import { getDb } from './db-context';
import { getRecipe } from './recipe.service';

/**
 * CakeService: каталог тортов и конструктор для заказчика.
 * Торт ссылается на базовый рецепт; компоненты (бисквит/начинка/декор)
 * задают варианты выбора, цену и признак обязательности.
 */

export interface CakeInput {
  recipeId: Id;
  name: string;
  description?: string;
  basePricePerKgCents: number;
  minWeightGrams?: number;
  stepWeightGrams?: number;
  maxWeightGrams?: number;
  tiers?: number;
}

export interface CakeWithMeta extends Cake {
  recipeName: string;
  componentsCount: number;
}

export async function listCakes(profileId: Id, opts?: { activeOnly?: boolean }): Promise<CakeWithMeta[]> {
  const db = getDb();
  const [cakes, components, recipes] = await Promise.all([
    listScoped(db.cakes, profileId),
    listScoped(db.cakeComponents, profileId),
    listScoped(db.recipes, profileId),
  ]);
  const recipeNames = new Map(recipes.map((recipe) => [recipe.id, recipe.name]));

  return cakes
    .filter((cake) => (opts?.activeOnly ? cake.isActive : true))
    .map((cake) => ({
      ...cake,
      recipeName: recipeNames.get(cake.recipeId) ?? 'рецепт удалён',
      componentsCount: components.filter((component) => component.cakeId === cake.id).length,
    }))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'ru'));
}

export async function getCake(profileId: Id, id: Id): Promise<Result<Cake>> {
  const cake = await getDb().cakes.get(id);
  if (!cake || cake.deletedAt !== null) return fail('NOT_FOUND', 'Торт не найден');
  if (cake.profileId !== profileId) return fail('PROFILE_MISMATCH', 'Торт принадлежит другому профилю');
  return ok(cake);
}

export async function createCake(profileId: Id, input: CakeInput): Promise<Result<Cake>> {
  const db = getDb();
  const name = input.name.trim();
  if (!name) return fail('VALIDATION', 'Укажите название торта');
  if (input.basePricePerKgCents < 0) return fail('VALIDATION', 'Цена не может быть отрицательной');

  const recipe = await getRecipe(profileId, input.recipeId);
  if (!recipe.ok) return fail<Cake>(recipe.code, recipe.message);

  const existing = await listCakes(profileId);
  if (existing.some((cake) => cake.name.toLowerCase() === name.toLowerCase())) {
    return fail('DUPLICATE', 'Торт с таким названием уже есть');
  }

  const minWeightMilli = Math.round((input.minWeightGrams ?? 1000) * 1000);
  const stepWeightMilli = Math.round((input.stepWeightGrams ?? 500) * 1000);
  const maxWeightMilli = Math.round((input.maxWeightGrams ?? 5000) * 1000);
  if (maxWeightMilli > 0 && maxWeightMilli < minWeightMilli) {
    return fail('VALIDATION', 'Максимальный вес меньше минимального');
  }

  const cake = buildEntity<Cake>(profileId, {
    recipeId: input.recipeId,
    name,
    description: input.description?.trim() ?? '',
    photoId: null,
    basePricePerKgCents: Math.round(input.basePricePerKgCents),
    minWeightMilli,
    stepWeightMilli: stepWeightMilli > 0 ? stepWeightMilli : 500_000,
    maxWeightMilli,
    tiers: Math.max(1, Math.min(4, input.tiers ?? 1)),
    isActive: true,
    sortOrder: existing.length,
  }) as Cake;

  await db.cakes.add(cake);
  emitDataChanged();
  return ok(cake);
}

export async function updateCake(profileId: Id, id: Id, patch: Partial<CakeInput> & { isActive?: boolean }): Promise<Result<Cake>> {
  const db = getDb();
  const found = await getCake(profileId, id);
  if (!found.ok) return found;

  const next = touchEntity(found.data, {
    ...patch,
    name: patch.name !== undefined ? patch.name.trim() : found.data.name,
    basePricePerKgCents: patch.basePricePerKgCents !== undefined ? Math.round(patch.basePricePerKgCents) : found.data.basePricePerKgCents,
    minWeightMilli: patch.minWeightGrams !== undefined ? Math.round(patch.minWeightGrams * 1000) : found.data.minWeightMilli,
    stepWeightMilli: patch.stepWeightGrams !== undefined ? Math.round(patch.stepWeightGrams * 1000) : found.data.stepWeightMilli,
    maxWeightMilli: patch.maxWeightGrams !== undefined ? Math.round(patch.maxWeightGrams * 1000) : found.data.maxWeightMilli,
  });

  if (!next.name) return fail('VALIDATION', 'Укажите название торта');
  await db.cakes.put(next);
  emitDataChanged();
  return ok(next);
}

/* ------------------------------ компоненты ----------------------------- */

export interface ComponentInput {
  componentType: ComponentType;
  refId: Id;
  isRequired?: boolean;
  allowsMultiple?: boolean;
  priceAdjustCents?: number;
  weightSharePercent?: number | null;
}

export async function listComponents(profileId: Id, cakeId: Id): Promise<CakeComponent[]> {
  const rows = await listScoped(getDb().cakeComponents, profileId, (component) => component.cakeId === cakeId);
  return rows.sort((a, b) => a.sortOrder - b.sortOrder);
}

export async function addComponent(profileId: Id, cakeId: Id, input: ComponentInput): Promise<Result<CakeComponent>> {
  const db = getDb();
  const cake = await getCake(profileId, cakeId);
  if (!cake.ok) return fail<CakeComponent>(cake.code, cake.message);

  const siblings = await listComponents(profileId, cakeId);
  if (siblings.some((component) => component.componentType === input.componentType && component.refId === input.refId)) {
    return fail('DUPLICATE', 'Такой компонент уже добавлен');
  }

  const component = buildEntity<CakeComponent>(profileId, {
    cakeId,
    componentType: input.componentType,
    refId: input.refId,
    isRequired: input.isRequired ?? false,
    allowsMultiple: input.allowsMultiple ?? false,
    priceAdjustCents: Math.round(input.priceAdjustCents ?? 0),
    weightSharePercent: input.weightSharePercent ?? null,
    sortOrder: siblings.length,
  }) as CakeComponent;

  await db.cakeComponents.add(component);
  emitDataChanged();
  return ok(component);
}

export async function removeComponent(profileId: Id, componentId: Id): Promise<Result<void>> {
  const db = getDb();
  const component = await db.cakeComponents.get(componentId);
  if (!component || component.deletedAt !== null) return fail('NOT_FOUND', 'Компонент не найден');
  if (component.profileId !== profileId) return fail('PROFILE_MISMATCH', 'Компонент принадлежит другому профилю');
  await db.cakeComponents.delete(componentId);
  emitDataChanged();
  return ok(undefined);
}

/* ------------------------------ конструктор ---------------------------- */

export interface DesignOptions {
  biscuits: Array<{ id: Id; name: string; priceAdjustCents: number; isRequired: boolean }>;
  fillings: Array<{ id: Id; name: string; priceAdjustCents: number; isRequired: boolean; allowsMultiple: boolean }>;
  decorations: Array<{ id: Id; name: string; priceAdjustCents: number; isRequired: boolean; allowsMultiple: boolean }>;
}

export async function buildDesignOptions(profileId: Id, cakeId: Id): Promise<Result<DesignOptions>> {
  const db = getDb();
  const components = await listComponents(profileId, cakeId);
  const [recipes, fillings, decorations] = await Promise.all([
    listScoped(db.recipes, profileId),
    listScoped(db.fillings, profileId),
    listScoped(db.decorations, profileId),
  ]);

  const recipeNames = new Map(recipes.map((recipe) => [recipe.id, recipe.name]));
  const fillingNames = new Map(fillings.map((filling) => [filling.id, filling.name]));
  const decorationNames = new Map(decorations.map((decoration) => [decoration.id, decoration.name]));

  const options: DesignOptions = { biscuits: [], fillings: [], decorations: [] };
  for (const component of components) {
    if (component.componentType === 'biscuit') {
      options.biscuits.push({
        id: component.refId,
        name: recipeNames.get(component.refId) ?? 'бисквит',
        priceAdjustCents: component.priceAdjustCents,
        isRequired: component.isRequired,
      });
      continue;
    }
    if (component.componentType === 'filling') {
      options.fillings.push({
        id: component.refId,
        name: fillingNames.get(component.refId) ?? recipeNames.get(component.refId) ?? 'начинка',
        priceAdjustCents: component.priceAdjustCents,
        isRequired: component.isRequired,
        allowsMultiple: component.allowsMultiple,
      });
      continue;
    }
    options.decorations.push({
      id: component.refId,
      name: decorationNames.get(component.refId) ?? recipeNames.get(component.refId) ?? 'декор',
      priceAdjustCents: component.priceAdjustCents,
      isRequired: component.isRequired,
      allowsMultiple: component.allowsMultiple,
    });
  }

  return ok(options);
}

export interface ConstructorInput {
  cakeId: Id;
  weightMilli: MilliQty;
  fillingIds?: Id[];
  decorationIds?: Id[];
  tiers?: number;
}

export interface ConstructorPrice {
  priceCents: number;
  baseCents: number;
  extrasCents: number;
  weightMilli: MilliQty;
  warnings: string[];
}

/** Цена торта в конструкторе: цена за кг × вес + доплаты за начинку и декор. */
export async function calcConstructorPrice(
  profileId: Id,
  input: ConstructorInput,
): Promise<Result<ConstructorPrice>> {
  const cakeResult = await getCake(profileId, input.cakeId);
  if (!cakeResult.ok) return cakeResult;
  const cake = cakeResult.data;

  const weightMilli = normalizeWeightMilli(input.weightMilli, {
    minMilli: cake.minWeightMilli,
    stepMilli: cake.stepWeightMilli,
    maxMilli: cake.maxWeightMilli,
  });

  const options = await buildDesignOptions(profileId, cake.id);
  if (!options.ok) return options;

  const warnings: string[] = [];
  const requiredFillings = options.data.fillings.filter((filling) => filling.isRequired);
  const chosenFillings = new Set(input.fillingIds ?? []);
  for (const required of requiredFillings) {
    if (!chosenFillings.has(required.id)) {
      chosenFillings.add(required.id);
      warnings.push(`Начинка «${required.name}» обязательна`);
    }
  }

  const requiredDecorations = options.data.decorations.filter((decoration) => decoration.isRequired);
  const chosenDecorations = new Set(input.decorationIds ?? []);
  for (const required of requiredDecorations) {
    if (!chosenDecorations.has(required.id)) {
      chosenDecorations.add(required.id);
      warnings.push(`Декор «${required.name}» обязателен`);
    }
  }

  const baseCents = mulRatioCents(cake.basePricePerKgCents, weightMilli, 1_000_000);

  let extrasCents = 0;
  for (const filling of options.data.fillings) {
    if (chosenFillings.has(filling.id)) extrasCents += filling.priceAdjustCents;
  }
  for (const decoration of options.data.decorations) {
    if (chosenDecorations.has(decoration.id)) extrasCents += decoration.priceAdjustCents;
  }

  return ok({
    priceCents: baseCents + extrasCents,
    baseCents,
    extrasCents,
    weightMilli,
    warnings,
  });
}

/** Торты и рецепты для витрины (без себестоимости и поставщиков). */
export async function buildShowcaseCatalog(profileId: Id): Promise<
  Result<
    Array<{
      id: Id;
      name: string;
      description: string;
      pricePerKgCents: number;
      minWeightMilli: MilliQty;
      stepWeightMilli: MilliQty;
      maxWeightMilli: MilliQty;
      variants: DesignOptions;
    }>
  >
> {
  const cakes = await listCakes(profileId, { activeOnly: true });
  const result = [];
  for (const cake of cakes) {
    const options = await buildDesignOptions(profileId, cake.id);
    if (!options.ok) return options;
    result.push({
      id: cake.id,
      name: cake.name,
      description: cake.description,
      pricePerKgCents: cake.basePricePerKgCents,
      minWeightMilli: cake.minWeightMilli,
      stepWeightMilli: cake.stepWeightMilli,
      maxWeightMilli: cake.maxWeightMilli,
      variants: options.data,
    });
  }
  return ok(result);
}
