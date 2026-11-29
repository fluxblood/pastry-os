import type { BaseUnit, Cents, Explosion, ExplosionLeaf, ExplosionNode, Id, MilliQty, Product, Recipe, RecipeItem, Result } from './types';
import { fail, ok } from './types';
import { mulRatioCents } from './money';

/**
 * Граф рецептов: обнаружение циклов, взрыв состава, себестоимость.
 *
 * Точность: по пути накапливается точная рациональная дробь (BigInt num/den),
 * округление до милли-единиц происходит ОДИН раз — на листе (продукте).
 * Поэтому вложенность «торт → начинка → крем → продукт» не накапливает ошибку.
 */

export const MAX_RECIPE_DEPTH = 12;

export interface Rational {
  n: bigint;
  d: bigint;
}

export const ONE: Rational = { n: 1n, d: 1n };

export function mulRat(a: Rational, b: Rational): Rational {
  return { n: a.n * b.n, d: a.d * b.d };
}

export function ratFromInt(value: number): Rational {
  return { n: BigInt(Math.trunc(value)), d: 1n };
}

/** Милли-единицы × рациональный коэффициент с округлением половины от нуля. */
export function scaleQty(qtyMilli: MilliQty, factor: Rational): MilliQty {
  const numerator = BigInt(Math.trunc(qtyMilli)) * factor.n;
  const denominator = factor.d === 0n ? 1n : factor.d;
  const negative = numerator < 0n;
  const abs = negative ? -numerator : numerator;
  const q = abs / denominator;
  const r = abs % denominator;
  const rounded = r * 2n >= denominator ? q + 1n : q;
  return Number(negative ? -rounded : rounded);
}

export function ratioToNumber(factor: Rational): number {
  const precision = 1_000_000n;
  const scaled = (factor.n * precision) / factor.d;
  return Number(scaled) / 1_000_000;
}

/* =============================== циклы =============================== */

export interface RecipeGraph {
  recipes: Map<Id, Recipe>;
  items: Map<Id, RecipeItem[]>;
}

/**
 * Поиск цикла, достижимого из recipeId. Возвращает путь цикла (id…id) или null.
 */
export function detectCycle(graph: RecipeGraph, startId: Id): Id[] | null {
  const visiting = new Set<Id>();
  const visited = new Set<Id>();
  const path: Id[] = [];

  const walk = (recipeId: Id): Id[] | null => {
    if (visiting.has(recipeId)) {
      const from = path.indexOf(recipeId);
      return [...path.slice(from === -1 ? 0 : from), recipeId];
    }
    if (visited.has(recipeId)) return null;

    visiting.add(recipeId);
    path.push(recipeId);

    for (const item of graph.items.get(recipeId) ?? []) {
      if (item.itemType !== 'recipe') continue;
      const found = walk(item.refId);
      if (found) return found;
    }

    path.pop();
    visiting.delete(recipeId);
    visited.add(recipeId);
    return null;
  };

  return walk(startId);
}

/** Проверка «не создаст ли новое ребро цикл» без записи в базу. */
export function wouldCreateCycle(
  graph: RecipeGraph,
  parentRecipeId: Id,
  itemType: 'product' | 'recipe',
  refId: Id,
): Id[] | null {
  if (itemType !== 'recipe') return null;
  const items = new Map(graph.items);
  const existing = items.get(parentRecipeId) ?? [];
  items.set(parentRecipeId, [
    ...existing,
    {
      id: 'probe',
      profileId: '',
      recipeId: parentRecipeId,
      itemType: 'recipe',
      refId,
      qtyMilli: 1,
      unit: 'g',
      lossPercent: 0,
      isOptional: false,
      sortOrder: 0,
      note: '',
      createdAt: 0,
      updatedAt: 0,
      rev: 1,
      deletedAt: null,
    } as RecipeItem,
  ]);

  return detectCycle({ recipes: graph.recipes, items }, parentRecipeId);
}

/** Используется ли рецепт как компонент где-то ещё. */
export function findUsages(graph: RecipeGraph, recipeId: Id): Array<{ recipeId: Id; name: string }> {
  const usages: Array<{ recipeId: Id; name: string }> = [];
  for (const [parentId, items] of graph.items) {
    if (parentId === recipeId) continue;
    if (items.some((item) => item.itemType === 'recipe' && item.refId === recipeId)) {
      usages.push({ recipeId: parentId, name: graph.recipes.get(parentId)?.name ?? 'рецепт' });
    }
  }
  return usages;
}

/* =============================== взрыв =============================== */

export interface ExplodeData extends RecipeGraph {
  products: Map<Id, Product>;
}

export interface ExplodeOptions {
  /** Целевой вес готового изделия (милли-единицы). Приоритетнее scale. */
  targetWeightMilli?: MilliQty;
  /** Множитель, если вес не задан. */
  scale?: number;
  maxDepth?: number;
}

export interface ExplodeResult extends Explosion {
  /** Состав верхнего уровня с себестоимостью каждого компонента. */
  topItems: Array<{ name: string; qtyMilli: MilliQty; unit: BaseUnit; costCents: Cents }>;
  /** Итоговый масштаб относительно базового выхода. */
  scale: number;
}

function lossFactor(lossPercent: number): Rational {
  const loss = BigInt(Math.trunc(Math.min(Math.max(lossPercent, 0), 95)));
  return { n: 100n, d: 100n - loss };
}

export function explodeRecipe(rootRecipeId: Id, data: ExplodeData, options: ExplodeOptions = {}): Result<ExplodeResult> {
  const root = data.recipes.get(rootRecipeId);
  if (!root) return fail('NOT_FOUND', 'Рецепт не найден');
  if (root.outputWeightMilli <= 0) return fail('ZERO_OUTPUT', 'Выход рецепта должен быть больше нуля');

  const cycle = detectCycle(data, rootRecipeId);
  if (cycle) {
    const names = cycle.map((id) => data.recipes.get(id)?.name ?? id.slice(0, 8));
    return fail('RECIPE_CYCLE', `Цикл в рецепте: ${names.join(' → ')}`, { cyclePath: cycle });
  }

  let rootFactor: Rational = ONE;
  if (options.targetWeightMilli && options.targetWeightMilli > 0) {
    rootFactor = { n: BigInt(options.targetWeightMilli), d: BigInt(root.outputWeightMilli) };
  } else if (options.scale && options.scale > 0) {
    const milli = Math.round(options.scale * 1_000_000);
    rootFactor = { n: BigInt(milli), d: 1_000_000n };
  }

  const maxDepth = options.maxDepth ?? MAX_RECIPE_DEPTH;
  const nodes: ExplosionNode[] = [];
  let depthReached = 0;

  interface VisitResult {
    cost: Cents;
    waste: Cents;
    leaves: Map<Id, ExplosionLeaf>;
  }

  /** Обход поддерева: листья собираются ЛОКАЛЬНО, поэтому нет двойного учёта. */
  const visit = (recipeId: Id, factor: Rational, depth: number, path: Set<Id>): Result<VisitResult> => {
    if (depth > maxDepth) return fail('RECIPE_TOO_DEEP', `Слишком глубокая вложенность (${depth})`, { recipeId });
    const recipe = data.recipes.get(recipeId);
    if (!recipe) return fail('NOT_FOUND', 'Компонент рецепта не найден');

    if (path.has(recipeId)) {
      return fail('RECIPE_CYCLE', 'Обнаружен цикл при расчёте состава', { cyclePath: [...path, recipeId] });
    }
    depthReached = Math.max(depthReached, depth);
    nodes.push({
      recipeId,
      name: recipe.name,
      scale: ratioToNumber(factor),
      qtyMilli: scaleQty(recipe.outputWeightMilli, factor),
      depth,
    });

    const nextPath = new Set(path);
    nextPath.add(recipeId);

    let cost: Cents = 0;
    let waste: Cents = 0;
    const leaves = new Map<Id, ExplosionLeaf>();

    for (const item of data.items.get(recipeId) ?? []) {
      if (item.isOptional) continue;

      if (item.itemType === 'product') {
        const product = data.products.get(item.refId);
        if (!product) return fail('NOT_FOUND', 'Продукт из состава не найден', { productId: item.refId });

        const qty = scaleQty(item.qtyMilli, mulRat(factor, lossFactor(item.lossPercent)));
        const qtyWithoutLoss = scaleQty(item.qtyMilli, factor);
        const itemCost = mulRatioCents(product.avgCostPer1000Cents, qty, 1_000_000);
        cost += itemCost;

        if (qty !== qtyWithoutLoss) {
          waste += itemCost - mulRatioCents(product.avgCostPer1000Cents, qtyWithoutLoss, 1_000_000);
        }

        const existing = leaves.get(product.id);
        if (existing) {
          existing.qtyMilli += qty;
          existing.costCents += itemCost;
        } else {
          leaves.set(product.id, {
            productId: product.id,
            name: product.name,
            qtyMilli: qty,
            unit: product.baseUnit,
            ratePer1000Cents: product.avgCostPer1000Cents,
            costCents: itemCost,
          });
        }
        continue;
      }

      const child = data.recipes.get(item.refId);
      if (!child) return fail('NOT_FOUND', 'Компонент состава не найден', { recipeId: item.refId });
      if (child.outputWeightMilli <= 0) return fail('ZERO_OUTPUT', `У компонента «${child.name}» нулевой выход`);

      const childFactor = mulRat(mulRat(factor, lossFactor(item.lossPercent)), {
        n: BigInt(Math.trunc(item.qtyMilli)),
        d: BigInt(child.outputWeightMilli),
      });

      const childResult = visit(child.id, childFactor, depth + 1, nextPath);
      if (!childResult.ok) return childResult;

      cost += childResult.data.cost;
      waste += childResult.data.waste;
      for (const [productId, leaf] of childResult.data.leaves) {
        const existing = leaves.get(productId);
        if (existing) {
          existing.qtyMilli += leaf.qtyMilli;
          existing.costCents += leaf.costCents;
        } else {
          leaves.set(productId, { ...leaf });
        }
      }
    }

    return ok({ cost, waste, leaves });
  };

  const rootResult = visit(root.id, rootFactor, 0, new Set());
  if (!rootResult.ok) return rootResult;

  const topItems: ExplodeResult['topItems'] = [];
  for (const item of data.items.get(root.id) ?? []) {
    if (item.isOptional) continue;

    if (item.itemType === 'product') {
      const product = data.products.get(item.refId);
      const qty = scaleQty(item.qtyMilli, mulRat(rootFactor, lossFactor(item.lossPercent)));
      topItems.push({
        name: product?.name ?? 'продукт',
        qtyMilli: qty,
        unit: product?.baseUnit ?? 'g',
        costCents: product ? mulRatioCents(product.avgCostPer1000Cents, qty, 1_000_000) : 0,
      });
      continue;
    }

    const child = data.recipes.get(item.refId);
    if (!child) continue;
    const childFactor = mulRat(mulRat(rootFactor, lossFactor(item.lossPercent)), {
      n: BigInt(Math.trunc(item.qtyMilli)),
      d: BigInt(Math.max(child.outputWeightMilli, 1)),
    });
    const childResult = visit(child.id, childFactor, 1, new Set([root.id]));
    topItems.push({
      name: child.name,
      qtyMilli: scaleQty(item.qtyMilli, rootFactor),
      unit: child.baseUnit,
      costCents: childResult.ok ? childResult.data.cost : 0,
    });
  }

  return ok({
    leaves: [...rootResult.data.leaves.values()].sort((a, b) => b.costCents - a.costCents),
    nodes,
    depth: depthReached,
    wasteCents: rootResult.data.waste,
    topItems,
    scale: ratioToNumber(rootFactor),
  });
}

/** Утилита для UI: человекочитаемая доля масштаба. */
export function describeScale(scale: number): string {
  return `×${scale.toFixed(2).replace('.', ',')}`;
}
