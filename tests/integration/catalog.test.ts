import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PastryDb } from '@/db/db';
import { setActiveDb } from '@/services/db-context';
import * as catalog from '@/services/catalog.service';
import * as inventory from '@/services/inventory.service';
import type { Id, Product } from '@/domain/types';

let testDb: PastryDb;
let profileId: Id;

beforeEach(async () => {
  testDb = new PastryDb(`cat-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  setActiveDb(testDb);
  await testDb.open();
  profileId = 'profile-catalog';
});

afterEach(async () => {
  await testDb.delete();
});

async function makeProduct(name = 'Сахар', price = 8500): Promise<Product> {
  const result = await catalog.createProduct(profileId, {
    name,
    categoryId: null,
    supplierId: null,
    kind: 'raw',
    baseUnit: 'g',
    initialPricePer1000Cents: price,
    minQtyMilli: 1_000_000,
    packSizeMilli: 1_000_000,
  });
  if (!result.ok) throw new Error(result.message);
  return result.data;
}

describe('каталог: продукты', () => {
  it('не даёт создать два продукта с одинаковым названием', async () => {
    await makeProduct('Сахар');
    const duplicate = await catalog.createProduct(profileId, {
      name: 'сахар',
      categoryId: null,
      supplierId: null,
      kind: 'raw',
      baseUnit: 'g',
    });
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.code).toBe('DUPLICATE');
  });

  it('обновляет параметры и сохраняет начальную цену', async () => {
    const product = await makeProduct();
    expect(product.avgCostPer1000Cents).toBe(8500);

    const updated = await catalog.updateProduct(profileId, product.id, {
      name: 'Сахар-песок',
      minQtyMilli: 2_000_000,
      packSizeMilli: 500_000,
      densityGPerMl: 0.85,
      shelfLifeDays: 365,
      allergens: 'нет',
    });

    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.data.name).toBe('Сахар-песок');
    expect(updated.data.minQtyMilli).toBe(2_000_000);
    expect(updated.data.densityGPerMl).toBe(0.85);
    expect(updated.data.rev).toBe(2);
    expect(updated.data.avgCostPer1000Cents).toBe(8500);
  });

  it('запрещает менять базовую единицу после появления движений', async () => {
    const product = await makeProduct();
    await inventory.adjust(profileId, { productId: product.id, newQtyMilli: 1_000_000, reason: 'Старт' });

    const attempt = await catalog.updateProduct(profileId, product.id, { baseUnit: 'ml' });
    expect(attempt.ok).toBe(false);
    if (!attempt.ok) expect(attempt.code).toBe('IMMUTABLE');
  });

  it('архивирует продукт и убирает его из рабочего списка', async () => {
    const product = await makeProduct();

    const archived = await catalog.archiveProduct(profileId, product.id);
    expect(archived.ok).toBe(true);

    expect(await catalog.listProducts(profileId)).toHaveLength(0);
    const all = await catalog.listProducts(profileId, { includeArchived: true });
    expect(all).toHaveLength(1);
    expect(all[0]?.isArchived).toBe(true);

    await catalog.archiveProduct(profileId, product.id, false);
    expect(await catalog.listProducts(profileId)).toHaveLength(1);
  });

  it('удаляет только чистый продукт без движений и остатка', async () => {
    const clean = await makeProduct('Мука');
    const removed = await catalog.deleteProduct(profileId, clean.id);
    expect(removed.ok).toBe(true);
    expect(await catalog.listProducts(profileId)).toHaveLength(0);

    const stocked = await makeProduct('Сахар');
    await inventory.adjust(profileId, { productId: stocked.id, newQtyMilli: 500_000, reason: 'Приход' });
    const withMovement = await catalog.deleteProduct(profileId, stocked.id);
    expect(withMovement.ok).toBe(false);
    if (!withMovement.ok) expect(withMovement.code).toBe('IMMUTABLE');
  });

  it('не даёт прочитать продукт другого профиля', async () => {
    const product = await makeProduct();
    const result = await catalog.getProduct('другой-профиль', product.id);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('PROFILE_MISMATCH');
  });
});

describe('каталог: категории и поставщики', () => {
  it('создаёт категории, запрещает дубли и удаляет пустые', async () => {
    const first = await catalog.createCategory(profileId, { name: 'Молочное', color: '#e8b4b8' });
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const duplicate = await catalog.createCategory(profileId, { name: 'молочное', color: '#ffffff' });
    expect(duplicate.ok).toBe(false);

    const empty = await catalog.createCategory(profileId, { name: 'Сухое', color: '#d8c3a5' });
    if (!empty.ok) return;
    const removed = await catalog.removeCategory(profileId, empty.data.id);
    expect(removed.ok).toBe(true);

    const product = await catalog.createProduct(profileId, {
      name: 'Сыр',
      categoryId: first.data.id,
      supplierId: null,
      kind: 'raw',
      baseUnit: 'g',
    });
    expect(product.ok).toBe(true);

    const used = await catalog.removeCategory(profileId, first.data.id);
    expect(used.ok).toBe(false);
    if (!used.ok) expect(used.code).toBe('IMMUTABLE');
  });

  it('ведёт поставщиков: создание, правка, архив', async () => {
    const created = await catalog.createSupplier(profileId, {
      name: 'Молочная ферма',
      phone: '+79990001122',
      leadTimeDays: 2,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const duplicate = await catalog.createSupplier(profileId, { name: 'молочная ферма' });
    expect(duplicate.ok).toBe(false);

    const updated = await catalog.updateSupplier(profileId, created.data.id, { notes: 'привозит по вторникам' });
    expect(updated.ok).toBe(true);
    if (updated.ok) expect(updated.data.notes).toBe('привозит по вторникам');

    await testDb.suppliers.put({ ...created.data, isArchived: true });
    expect(await catalog.listSuppliers(profileId)).toHaveLength(0);
  });

  it('знает, какие единицы показывать для базовой единицы', () => {
    expect(catalog.unitsForBase('g')).toEqual(['mg', 'g', 'kg']);
    expect(catalog.unitsForBase('ml')).toEqual(['ml', 'l']);
    expect(catalog.unitsForBase('pcs')).toEqual(['pcs', 'pack']);
  });
});
