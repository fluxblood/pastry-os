import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PastryDb } from '@/db/db';
import { setActiveDb } from '@/services/db-context';
import * as catalog from '@/services/catalog.service';
import * as recipes from '@/services/recipe.service';
import * as costing from '@/services/costing.service';
import * as cakes from '@/services/cake.service';
import { detectCycle, explodeRecipe, scaleQty, MAX_RECIPE_DEPTH } from '@/domain/recipe-graph';
import type { Id, Product, Recipe } from '@/domain/types';

let testDb: PastryDb;
let profileId: Id;

beforeEach(async () => {
  testDb = new PastryDb(`rec-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  setActiveDb(testDb);
  await testDb.open();
  profileId = 'profile-recipes';
});

afterEach(async () => {
  await testDb.delete();
});

async function product(name: string, baseUnit: 'g' | 'ml' | 'pcs', pricePer1000Cents: number, density?: number): Promise<Product> {
  const result = await catalog.createProduct(profileId, {
    name,
    categoryId: null,
    supplierId: null,
    kind: 'raw',
    baseUnit,
    initialPricePer1000Cents: pricePer1000Cents,
    densityGPerMl: density ?? null,
  });
  if (!result.ok) throw new Error(result.message);
  return result.data;
}

async function recipe(name: string, baseUnit: 'g' | 'ml' | 'pcs', outputWeight: number, laborMinutes = 0): Promise<Recipe> {
  const result = await recipes.createRecipe(profileId, {
    name,
    kind: 'semi',
    baseUnit,
    outputWeight,
    laborMinutes,
  });
  if (!result.ok) throw new Error(result.message);
  return result.data;
}

async function addProductItem(recipeId: Id, productId: Id, qty: number, unit: 'g' | 'ml' | 'kg' = 'g', lossPercent = 0) {
  const result = await recipes.addItem(profileId, recipeId, {
    itemType: 'product',
    refId: productId,
    qty,
    unit,
    lossPercent,
  });
  if (!result.ok) throw new Error(result.message);
  return result.data;
}

async function addRecipeItem(recipeId: Id, childId: Id, qty: number) {
  const result = await recipes.addItem(profileId, recipeId, {
    itemType: 'recipe',
    refId: childId,
    qty,
    unit: 'g',
  });
  if (!result.ok) throw new Error(result.message);
  return result.data;
}

describe('граф рецептов: циклы', () => {
  it('не даёт включить рецепт сам в себя', async () => {
    const a = await recipe('А', 'g', 100);
    const result = await recipes.addItem(profileId, a.id, { itemType: 'recipe', refId: a.id, qty: 10, unit: 'g' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('RECIPE_CYCLE');
  });

  it('ловит косвенный цикл A → B → A', async () => {
    const a = await recipe('Бисквит', 'g', 500);
    const b = await recipe('Крем', 'g', 800);
    await addRecipeItem(a.id, b.id, 100);

    const attempt = await recipes.addItem(profileId, b.id, { itemType: 'recipe', refId: a.id, qty: 100, unit: 'g' });
    expect(attempt.ok).toBe(false);
    if (!attempt.ok) {
      expect(attempt.code).toBe('RECIPE_CYCLE');
      expect(String(attempt.message)).toContain('цикл');
    }

    // в базе осталось только одно ребро
    const edges = await testDb.recipeItems.where('profileId').equals(profileId).toArray();
    expect(edges).toHaveLength(1);
  });

  it('detectCycle находит цикл в готовом графе', async () => {
    const now = Date.now();
    const make = (id: string): Recipe => ({
      id,
      profileId,
      name: id,
      kind: 'semi',
      outputWeightMilli: 100_000,
      portions: 1,
      baseUnit: 'g',
      laborMinutes: 0,
      lossPercent: 0,
      instructions: '',
      photoId: null,
      isArchived: false,
      currentVersion: 1,
      createdAt: now,
      updatedAt: now,
      rev: 1,
      deletedAt: null,
    });

    const graph = {
      recipes: new Map([
        ['a', make('a')],
        ['b', make('b')],
      ]),
      items: new Map([
        ['a', [{ id: 'i1', profileId, recipeId: 'a', itemType: 'recipe' as const, refId: 'b', qtyMilli: 1000, unit: 'g' as const, lossPercent: 0, isOptional: false, sortOrder: 0, note: '', createdAt: now, updatedAt: now, rev: 1, deletedAt: null }]],
        ['b', [{ id: 'i2', profileId, recipeId: 'b', itemType: 'recipe' as const, refId: 'a', qtyMilli: 1000, unit: 'g' as const, lossPercent: 0, isOptional: false, sortOrder: 0, note: '', createdAt: now, updatedAt: now, rev: 1, deletedAt: null }]],
      ]),
    };

    const cycle = detectCycle(graph, 'a');
    expect(cycle).not.toBeNull();
    expect(cycle?.[0]).toBe('a');
    expect(cycle?.[cycle.length - 1]).toBe('a');
  });

  it('взрыв рецепта с циклом в данных возвращает RECIPE_CYCLE, а не падает', async () => {
    const a = await recipe('А', 'g', 100);
    const b = await recipe('Б', 'g', 100);
    await addRecipeItem(a.id, b.id, 50);

    // имитируем повреждение базы: дописываем обратное ребро напрямую
    const now = Date.now();
    await testDb.recipeItems.add({
      id: 'broken-edge',
      profileId,
      recipeId: b.id,
      itemType: 'recipe',
      refId: a.id,
      qtyMilli: 50_000,
      unit: 'g',
      lossPercent: 0,
      isOptional: false,
      sortOrder: 1,
      note: '',
      createdAt: now,
      updatedAt: now,
      rev: 1,
      deletedAt: null,
    });

    const result = await costing.explode(profileId, a.id);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('RECIPE_CYCLE');
  });

  it('ограничивает глубину вложенности', async () => {
    let previous: Recipe | null = null;
    for (let level = 0; level <= MAX_RECIPE_DEPTH + 1; level += 1) {
      const next = await recipe(`Уровень ${level}`, 'g', 100);
      if (previous) await addRecipeItem(next.id, previous.id, 50);
      previous = next;
    }
    if (!previous) throw new Error('цепочка не построена');

    const root = await testDb.recipes.get(previous.id);
    expect(root).toBeDefined();
    const result = await costing.explode(profileId, previous.id);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('RECIPE_TOO_DEEP');
  });
});

describe('взрыв рецепта и себестоимость', () => {
  it('считает листья без двойного учёта', async () => {
    const cheese = await product('Сливочный сыр', 'g', 60_000);
    const cream = await product('Сливки', 'ml', 30_000, 1.0);
    const sugar = await product('Сахар', 'g', 8500);

    const creamCheese = await recipe('Крем-чиз', 'g', 800);
    await addProductItem(creamCheese.id, cheese.id, 500);
    await addProductItem(creamCheese.id, cream.id, 200, 'ml');
    await addProductItem(creamCheese.id, sugar.id, 100);

    const result = await costing.explode(profileId, creamCheese.id);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const byName = new Map(result.data.leaves.map((leaf) => [leaf.name, leaf]));
    expect(byName.get('Сливочный сыр')?.qtyMilli).toBe(500_000);
    expect(byName.get('Сливки')?.qtyMilli).toBe(200_000);
    expect(byName.get('Сахар')?.qtyMilli).toBe(100_000);
    expect(result.data.leaves).toHaveLength(3);

    // 500 г × 600 ₽/кг + 200 мл × 300 ₽/л + 100 г × 85 ₽/кг
    const materials = result.data.leaves.reduce((sum, leaf) => sum + leaf.costCents, 0);
    expect(materials).toBe(30_000 + 6000 + 850);
  });

  it('масштабирует по весу и агрегирует одинаковые продукты из разных ветвей', async () => {
    const flour = await product('Мука', 'g', 4500);
    const eggs = await product('Яйца', 'g', 20_000);
    const sugar = await product('Сахар', 'g', 8500);
    const cheese = await product('Сливочный сыр', 'g', 60_000);
    const cream = await product('Сливки', 'ml', 30_000, 1.0);
    const confit = await product('Ягодное конфи', 'g', 30_000);
    const chocolate = await product('Шоколад', 'g', 70_000);

    const biscuit = await recipe('Бисквит', 'g', 500);
    await addProductItem(biscuit.id, flour.id, 250);
    await addProductItem(biscuit.id, eggs.id, 200);
    await addProductItem(biscuit.id, sugar.id, 50);

    const creamCheese = await recipe('Крем-чиз', 'g', 800);
    await addProductItem(creamCheese.id, cheese.id, 500);
    await addProductItem(creamCheese.id, cream.id, 200, 'ml');
    await addProductItem(creamCheese.id, sugar.id, 100);

    const filling = await recipe('Начинка', 'g', 600);
    await addRecipeItem(filling.id, creamCheese.id, 400);
    await addProductItem(filling.id, confit.id, 200);

    const decor = await recipe('Декор', 'g', 100);
    await addProductItem(decor.id, chocolate.id, 100);

    const cake = await recipe('Торт', 'g', 1200);
    await addRecipeItem(cake.id, biscuit.id, 500);
    await addRecipeItem(cake.id, filling.id, 600);
    await addRecipeItem(cake.id, decor.id, 100);

    const result = await costing.explode(profileId, cake.id, { targetWeightMilli: 2_000_000 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.scale).toBeCloseTo(1.6667, 3);

    const qty = new Map(result.data.leaves.map((leaf) => [leaf.name, leaf.qtyMilli]));
    expect(qty.get('Сливочный сыр')).toBe(416_667);
    expect(qty.get('Сливки')).toBe(166_667);
    expect(qty.get('Шоколад')).toBe(166_667);
    expect(qty.get('Мука')).toBe(416_667);
    expect(qty.get('Ягодное конфи')).toBe(333_333);
    // сахар приходит из двух ветвей и агрегируется в одну строку
    expect(qty.get('Сахар')).toBe(166_666);

    const materials = result.data.leaves.reduce((sum, leaf) => sum + leaf.costCents, 0);
    expect(materials).toBe(61_625);

    // компоненты верхнего уровня посчитаны отдельно и в сумме дают ту же величину
    const topSum = result.data.topItems.reduce((sum, item) => sum + item.costCents, 0);
    expect(topSum).toBe(materials);
  });

  it('учитывает труд и считает цену с маржой', async () => {
    const cheese = await product('Сыр', 'g', 60_000);
    const simple = await recipe('Простой торт', 'g', 1000, 60);
    await addProductItem(simple.id, cheese.id, 1000);

    const preview = await costing.previewRecipe(profileId, simple.id, {
      targetWeightMilli: 2_000_000,
      markupBp: 22_000,
      laborRatePerHourCents: 60_000,
      laborScalesWithWeight: true,
    });

    expect(preview.ok).toBe(true);
    if (!preview.ok) return;

    const { cost } = preview.data;
    expect(cost.materialsCents).toBe(120_000); // 2 кг × 600 ₽
    expect(cost.laborCents).toBe(120_000); // 60 мин × 2 = 2 часа × 600 ₽
    expect(cost.totalCents).toBe(240_000);
    expect(cost.costPerKgCents).toBe(120_000); // 1200 ₽ за кг

    const expectedPrice = 240_000 + Math.round((240_000 * 22_000) / 10_000);
    expect(preview.data.priceCents).toBe(expectedPrice);
    expect(preview.data.marginBp).toBeGreaterThan(6500);
  });

  it('труд не масштабируется, если так настроено', async () => {
    const cheese = await product('Сыр', 'g', 60_000);
    const simple = await recipe('Торт', 'g', 1000, 60);
    await addProductItem(simple.id, cheese.id, 1000);

    const fixed = await costing.previewRecipe(profileId, simple.id, {
      targetWeightMilli: 2_000_000,
      markupBp: 0,
      laborRatePerHourCents: 60_000,
      laborScalesWithWeight: false,
    });
    expect(fixed.ok).toBe(true);
    if (fixed.ok) expect(fixed.data.cost.laborCents).toBe(60_000);
  });

  it('не создаёт рецепт с нулевым выходом', async () => {
    const result = await recipes.createRecipe(profileId, { name: 'Пустой', kind: 'semi', baseUnit: 'g', outputWeight: 0 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('ZERO_OUTPUT');
  });

  it('техпотери увеличивают расход продукта', async () => {
    const chocolate = await product('Шоколад', 'g', 70_000);
    const glaze = await recipe('Глазурь', 'g', 100);
    await addProductItem(glaze.id, chocolate.id, 100, 'g', 20); // 20 % потерь

    const result = await costing.explode(profileId, glaze.id);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // 100 г / (1 − 0.2) = 125 г
    expect(result.data.leaves[0]?.qtyMilli).toBe(125_000);
    expect(result.data.wasteCents).toBe(1_750);
  });

  it('не смешивает единицы без плотности', async () => {
    const milk = await product('Молоко', 'ml', 8000);
    const dough = await recipe('Тесто', 'g', 500);
    const result = await recipes.addItem(profileId, dough.id, { itemType: 'product', refId: milk.id, qty: 100, unit: 'ml' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('UNIT_INCOMPATIBLE');
  });

  it('запрещает архивировать рецепт, который используется', async () => {
    const sugar = await product('Сахар', 'g', 8500);
    const inner = await recipe('Внутренний', 'g', 100);
    await addProductItem(inner.id, sugar.id, 100);
    const outer = await recipe('Внешний', 'g', 200);
    await addRecipeItem(outer.id, inner.id, 100);

    const result = await recipes.archiveRecipe(profileId, inner.id);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('IMMUTABLE');
  });
});

describe('торты и конструктор', () => {
  it('считает цену по весу с доплатами за начинку и декор', async () => {
    const cheese = await product('Сыр', 'g', 60_000);
    const base = await recipe('Базовый', 'g', 1000);
    await addProductItem(base.id, cheese.id, 1000);

    const fillingRecipe = await recipe('Начинка малина', 'g', 500);
    await addProductItem(fillingRecipe.id, cheese.id, 500);

    const decorationRecipe = await recipe('Декор цветы', 'g', 100);
    await addProductItem(decorationRecipe.id, cheese.id, 100);

    const cake = await cakes.createCake(profileId, {
      recipeId: base.id,
      name: 'Медовик',
      basePricePerKgCents: 200_000, // 2000 ₽/кг
      minWeightGrams: 1000,
      stepWeightGrams: 500,
      maxWeightGrams: 3000,
    });
    expect(cake.ok).toBe(true);
    if (!cake.ok) return;

    const filling = await recipes.createFilling(profileId, { recipeId: fillingRecipe.id, pricePerKgCents: 300_000 });
    const decoration = await recipes.createDecoration(profileId, {
      recipeId: decorationRecipe.id,
      type: 'flowers',
      costMode: 'per_item',
      priceCents: 50_000,
    });
    expect(filling.ok && decoration.ok).toBe(true);
    if (!filling.ok || !decoration.ok) return;

    const addFilling = await cakes.addComponent(profileId, cake.data.id, {
      componentType: 'filling',
      refId: filling.data.id,
      priceAdjustCents: 20_000,
    });
    const addDecoration = await cakes.addComponent(profileId, cake.data.id, {
      componentType: 'decoration',
      refId: decoration.data.id,
      priceAdjustCents: 50_000,
      isRequired: false,
    });
    expect(addFilling.ok && addDecoration.ok).toBe(true);

    const price = await cakes.calcConstructorPrice(profileId, {
      cakeId: cake.data.id,
      weightMilli: 1_200_000,
      fillingIds: [filling.data.id],
      decorationIds: [decoration.data.id],
    });

    expect(price.ok).toBe(true);
    if (!price.ok) return;

    // вес нормализуется к шагу 500 г вверх → 1500 г
    expect(price.data.weightMilli).toBe(1_500_000);
    expect(price.data.baseCents).toBe(300_000); // 1.5 кг × 2000 ₽
    expect(price.data.extrasCents).toBe(70_000);
    expect(price.data.priceCents).toBe(370_000);
  });

  it('обязательная начинка добавляется автоматически', async () => {
    const cheese = await product('Сыр', 'g', 60_000);
    const base = await recipe('База', 'g', 1000);
    await addProductItem(base.id, cheese.id, 1000);
    const fillingRecipe = await recipe('Крем', 'g', 400);
    await addProductItem(fillingRecipe.id, cheese.id, 400);

    const cake = await cakes.createCake(profileId, { recipeId: base.id, name: 'Торт', basePricePerKgCents: 100_000 });
    const filling = await recipes.createFilling(profileId, { recipeId: fillingRecipe.id });
    if (!cake.ok || !filling.ok) throw new Error('не создано');

    await cakes.addComponent(profileId, cake.data.id, {
      componentType: 'filling',
      refId: filling.data.id,
      isRequired: true,
      priceAdjustCents: 10_000,
    });

    const price = await cakes.calcConstructorPrice(profileId, { cakeId: cake.data.id, weightMilli: 1_000_000 });
    expect(price.ok).toBe(true);
    if (!price.ok) return;
    expect(price.data.extrasCents).toBe(10_000);
    expect(price.data.warnings.length).toBe(1);
  });
});

describe('утилиты домена', () => {
  it('округляет милли-единицы половиной от нуля', () => {
    expect(scaleQty(1000, { n: 1n, d: 3n })).toBe(333);
    expect(scaleQty(1000, { n: 2n, d: 3n })).toBe(667);
    expect(scaleQty(0, { n: 5n, d: 3n })).toBe(0);
  });

  it('взрыв напрямую через домен на подготовленных данных', async () => {
    const cheese = await product('Сыр', 'g', 60_000);
    const simple = await recipe('Простой', 'g', 1000);
    await addProductItem(simple.id, cheese.id, 1000);

    const bundle = await costing.loadRecipeGraph(profileId);
    const result = explodeRecipe(simple.id, bundle, { targetWeightMilli: 500_000 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.leaves[0]?.qtyMilli).toBe(500_000);
    expect(result.data.leaves[0]?.costCents).toBe(30_000);
  });
});
