import type { CostBreakdown, Id, MilliQty, Product, Recipe, RecipeItem, Result, ScaledPreview } from '@/domain/types';
import { fail, ok } from '@/domain/types';
import { mulRatioCents } from '@/domain/money';
import { explodeRecipe, type ExplodeData, type ExplodeOptions, type ExplodeResult } from '@/domain/recipe-graph';
import { getDb } from './db-context';

/**
 * CostingService: загрузка графа из базы, взрыв, себестоимость, цена и маржа.
 * Вся арифметика — в домене (`domain/recipe-graph.ts`), здесь только I/O.
 */

export type ExplodeBundle = ExplodeData;

export async function loadRecipeGraph(profileId: Id): Promise<ExplodeBundle> {
  const db = getDb();
  const [recipes, recipeItems, products] = await Promise.all([
    db.recipes.where('profileId').equals(profileId).toArray(),
    db.recipeItems.where('profileId').equals(profileId).toArray(),
    db.products.where('profileId').equals(profileId).toArray(),
  ]);

  const recipeMap = new Map<Id, Recipe>();
  for (const recipe of recipes) if (recipe.deletedAt === null) recipeMap.set(recipe.id, recipe);

  const itemsMap = new Map<Id, RecipeItem[]>();
  for (const item of recipeItems) {
    if (item.deletedAt !== null) continue;
    const list = itemsMap.get(item.recipeId) ?? [];
    list.push(item);
    itemsMap.set(item.recipeId, list);
  }
  for (const list of itemsMap.values()) list.sort((a, b) => a.sortOrder - b.sortOrder);

  const productMap = new Map<Id, Product>();
  for (const product of products) if (product.deletedAt === null) productMap.set(product.id, product);

  return { recipes: recipeMap, items: itemsMap, products: productMap };
}

export async function explode(profileId: Id, recipeId: Id, options?: ExplodeOptions): Promise<Result<ExplodeResult>> {
  const bundle = await loadRecipeGraph(profileId);
  return explodeRecipe(recipeId, bundle, options);
}

export interface CostInput {
  laborMinutes: number;
  laborRatePerHourCents: number;
  /** Множитель труда (0 — труд не зависит от размера). */
  laborScale?: number;
  /** Вес готового изделия в милли-единицах — для цены за кг. */
  weightMilli: MilliQty;
  packagingCents?: number;
}

export function computeCost(explosion: ExplodeResult, input: CostInput): CostBreakdown {
  const materialsCents = explosion.leaves.reduce((sum, leaf) => sum + leaf.costCents, 0);
  const laborScale = input.laborScale ?? explosion.scale;
  const laborCents = mulRatioCents(input.laborRatePerHourCents, Math.round(input.laborMinutes * 60 * laborScale), 3600);
  const packagingCents = input.packagingCents ?? 0;
  const totalCents = materialsCents + laborCents + packagingCents;
  const weightMilli = input.weightMilli > 0 ? input.weightMilli : 1;

  return {
    materialsCents,
    laborCents,
    packagingCents,
    wasteCents: explosion.wasteCents,
    totalCents,
    costPerKgCents: mulRatioCents(totalCents, 1_000_000, weightMilli),
  };
}

export interface RecipePreview {
  recipe: Recipe;
  explosion: ExplodeResult;
  cost: CostBreakdown;
  priceCents: number;
  marginBp: number;
  weightMilli: MilliQty;
  items: ScaledPreview['items'];
}

export interface PreviewOptions extends ExplodeOptions {
  markupBp: number;
  laborRatePerHourCents: number;
  laborScalesWithWeight: boolean;
}

export async function previewRecipe(profileId: Id, recipeId: Id, options: PreviewOptions): Promise<Result<RecipePreview>> {
  const bundle = await loadRecipeGraph(profileId);
  const recipe = bundle.recipes.get(recipeId);
  if (!recipe) return fail('NOT_FOUND', 'Рецепт не найден');

  const explosion = explodeRecipe(recipeId, bundle, options);
  if (!explosion.ok) return explosion;

  const weightMilli = options.targetWeightMilli ?? explosion.data.nodes[0]?.qtyMilli ?? recipe.outputWeightMilli;
  const cost = computeCost(explosion.data, {
    laborMinutes: recipe.laborMinutes,
    laborRatePerHourCents: options.laborRatePerHourCents,
    laborScale: options.laborScalesWithWeight ? explosion.data.scale : 1,
    weightMilli,
  });

  const priceCents = cost.totalCents + mulRatioCents(cost.totalCents, options.markupBp, 10_000);
  const marginBp = priceCents > 0 ? mulRatioCents(priceCents - cost.totalCents, 10_000, priceCents) : 0;

  return ok({
    recipe,
    explosion: explosion.data,
    cost,
    priceCents,
    marginBp,
    weightMilli,
    items: explosion.data.topItems.map((item) => ({
      name: item.name,
      qtyMilli: item.qtyMilli,
      unit: item.unit,
      costCents: item.costCents,
    })),
  });
}

/** Быстрая себестоимость килограмма торта (используется в каталоге тортов). */
export async function costPerKgCents(
  profileId: Id,
  recipeId: Id,
  laborRatePerHourCents: number,
  laborScalesWithWeight: boolean,
): Promise<Result<number>> {
  const bundle = await loadRecipeGraph(profileId);
  const recipe = bundle.recipes.get(recipeId);
  if (!recipe) return fail('NOT_FOUND', 'Рецепт не найден');

  const explosion = explodeRecipe(recipeId, bundle, { targetWeightMilli: 1_000_000 });
  if (!explosion.ok) return explosion;

  const cost = computeCost(explosion.data, {
    laborMinutes: recipe.laborMinutes,
    laborRatePerHourCents,
    laborScale: laborScalesWithWeight ? explosion.data.scale : 1,
    weightMilli: 1_000_000,
  });

  return ok(cost.costPerKgCents);
}
