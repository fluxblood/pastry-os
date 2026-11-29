import type {
  BaseUnit,
  Category,
  Id,
  Product,
  ProductKind,
  Result,
  Supplier,
  Unit,
} from '@/domain/types';
import { fail, ok } from '@/domain/types';
import { buildEntity, listScoped, touchEntity } from '@/db/repositories/base';
import { getDb } from './db-context';
import { logChange } from './operations';
import { emitDataChanged } from '@/lib/events';

/**
 * Каталог склада: продукты, категории, поставщики.
 * Удаление продукта с историей запрещено — только архивирование.
 */

export interface ProductInput {
  name: string;
  sku?: string;
  categoryId: Id | null;
  supplierId: Id | null;
  kind: ProductKind;
  baseUnit: BaseUnit;
  minQtyMilli?: number;
  packSizeMilli?: number;
  densityGPerMl?: number | null;
  allergens?: string;
  shelfLifeDays?: number;
  /** Начальная закупочная цена за 1000 базовых единиц (копейки/1000). */
  initialPricePer1000Cents?: number;
}

export type ProductPatch = Partial<Omit<ProductInput, 'initialPricePer1000Cents'>>;

function normalizeName(value: string): string {
  return value.trim();
}

export async function listProducts(profileId: Id, opts?: { includeArchived?: boolean }): Promise<Product[]> {
  const products = await listScoped(getDb().products, profileId);
  const filtered = opts?.includeArchived ? products : products.filter((product) => !product.isArchived);
  return filtered.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

export async function getProduct(profileId: Id, id: Id): Promise<Result<Product>> {
  const product = await getDb().products.get(id);
  if (!product || product.deletedAt !== null) return fail('NOT_FOUND', 'Продукт не найден');
  if (product.profileId !== profileId) return fail('PROFILE_MISMATCH', 'Продукт принадлежит другому профилю');
  return ok(product);
}

export async function createProduct(profileId: Id, input: ProductInput): Promise<Result<Product>> {
  const db = getDb();
  const name = normalizeName(input.name);
  if (!name) return fail('VALIDATION', 'Укажите название продукта');

  const existing = await listScoped(db.products, profileId, (product) => !product.isArchived);
  if (existing.some((product) => product.name.toLowerCase() === name.toLowerCase())) {
    return fail('DUPLICATE', 'Продукт с таким названием уже есть');
  }
  if (input.densityGPerMl !== null && input.densityGPerMl !== undefined && input.densityGPerMl <= 0) {
    return fail('VALIDATION', 'Плотность должна быть больше нуля');
  }

  const price = input.initialPricePer1000Cents ?? 0;
  const product = buildEntity<Product>(profileId, {
    name,
    sku: input.sku?.trim() ?? '',
    categoryId: input.categoryId,
    supplierId: input.supplierId,
    kind: input.kind,
    baseUnit: input.baseUnit,
    qtyMilli: 0,
    reservedMilli: 0,
    avgCostPer1000Cents: price,
    lastPurchasePricePer1000Cents: price,
    minQtyMilli: Math.max(0, Math.round(input.minQtyMilli ?? 0)),
    packSizeMilli: Math.max(0, Math.round(input.packSizeMilli ?? 0)),
    densityGPerMl: input.densityGPerMl ?? null,
    allergens: input.allergens ?? '',
    shelfLifeDays: input.shelfLifeDays ?? 0,
    isArchived: false,
  }) as Product;

  await db.products.add(product);
  emitDataChanged();
  return ok(product);
}

export async function updateProduct(profileId: Id, id: Id, patch: ProductPatch): Promise<Result<Product>> {
  const db = getDb();
  const found = await getProduct(profileId, id);
  if (!found.ok) return found;

  const name = patch.name !== undefined ? normalizeName(patch.name) : found.data.name;
  if (!name) return fail('VALIDATION', 'Укажите название продукта');

  if (patch.baseUnit && patch.baseUnit !== found.data.baseUnit) {
    const movements = await db.inventoryMovements.where('[profileId+productId+createdAt]').between([profileId, id, 0], [profileId, id, Number.MAX_SAFE_INTEGER]).count();
    if (movements > 0) return fail('IMMUTABLE', 'Нельзя менять базовую единицу: по продукту уже есть движения');
  }

  const next = touchEntity(found.data, {
    ...patch,
    name,
    minQtyMilli: patch.minQtyMilli !== undefined ? Math.max(0, Math.round(patch.minQtyMilli)) : found.data.minQtyMilli,
    packSizeMilli: patch.packSizeMilli !== undefined ? Math.max(0, Math.round(patch.packSizeMilli)) : found.data.packSizeMilli,
  });

  await db.products.put(next);
  await logChange(db, profileId, 'products', id, 'update', next.rev);
  emitDataChanged();
  return ok(next);
}

export async function archiveProduct(profileId: Id, id: Id, archived = true): Promise<Result<Product>> {
  const db = getDb();
  const found = await getProduct(profileId, id);
  if (!found.ok) return found;
  const next = touchEntity(found.data, { isArchived: archived });
  await db.products.put(next);
  emitDataChanged();
  return ok(next);
}

/** Удаление допустимо только для «чистого» продукта без движений. */
export async function deleteProduct(profileId: Id, id: Id): Promise<Result<void>> {
  const db = getDb();
  const found = await getProduct(profileId, id);
  if (!found.ok) return fail<void>(found.code, found.message);

  const movements = await db.inventoryMovements.where('[profileId+productId+createdAt]').between([profileId, id, 0], [profileId, id, Number.MAX_SAFE_INTEGER]).count();
  if (movements > 0) return fail('IMMUTABLE', 'По продукту есть движения — архивируйте его вместо удаления');

  if (found.data.qtyMilli !== 0) return fail('IMMUTABLE', 'Сначала обнулите остаток продукта');

  await db.products.delete(id);
  emitDataChanged();
  return ok(undefined);
}

/* -------------------------------- категории -------------------------------- */

export async function listCategories(profileId: Id): Promise<Category[]> {
  const rows = await listScoped(getDb().categories, profileId);
  return rows.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'ru'));
}

export async function createCategory(profileId: Id, input: { name: string; color: string }): Promise<Result<Category>> {
  const db = getDb();
  const name = input.name.trim();
  if (!name) return fail('VALIDATION', 'Укажите название категории');

  const existing = await listCategories(profileId);
  if (existing.some((category) => category.name.toLowerCase() === name.toLowerCase())) {
    return fail('DUPLICATE', 'Такая категория уже есть');
  }

  const category = buildEntity<Category>(profileId, {
    name,
    color: input.color,
    sortOrder: existing.length,
  }) as Category;

  await db.categories.add(category);
  emitDataChanged();
  return ok(category);
}

export async function removeCategory(profileId: Id, id: Id): Promise<Result<void>> {
  const db = getDb();
  const used = await listScoped(db.products, profileId, (product) => product.categoryId === id);
  if (used.length > 0) return fail('IMMUTABLE', 'В категории есть продукты');
  await db.categories.delete(id);
  emitDataChanged();
  return ok(undefined);
}

/* -------------------------------- поставщики ------------------------------- */

export interface SupplierInput {
  name: string;
  phone?: string;
  address?: string;
  notes?: string;
  leadTimeDays?: number;
}

export async function listSuppliers(profileId: Id): Promise<Supplier[]> {
  const rows = await listScoped(getDb().suppliers, profileId);
  return rows.filter((supplier) => !supplier.isArchived).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

export async function createSupplier(profileId: Id, input: SupplierInput): Promise<Result<Supplier>> {
  const db = getDb();
  const name = input.name.trim();
  if (!name) return fail('VALIDATION', 'Укажите название поставщика');

  const existing = await listSuppliers(profileId);
  if (existing.some((supplier) => supplier.name.toLowerCase() === name.toLowerCase())) {
    return fail('DUPLICATE', 'Такой поставщик уже есть');
  }

  const supplier = buildEntity<Supplier>(profileId, {
    name,
    phone: input.phone?.trim() ?? '',
    address: input.address?.trim() ?? '',
    notes: input.notes?.trim() ?? '',
    leadTimeDays: Math.max(0, Math.round(input.leadTimeDays ?? 0)),
    isArchived: false,
  }) as Supplier;

  await db.suppliers.add(supplier);
  emitDataChanged();
  return ok(supplier);
}

export async function updateSupplier(profileId: Id, id: Id, patch: Partial<SupplierInput>): Promise<Result<Supplier>> {
  const db = getDb();
  const supplier = await db.suppliers.get(id);
  if (!supplier || supplier.deletedAt !== null) return fail('NOT_FOUND', 'Поставщик не найден');
  if (supplier.profileId !== profileId) return fail('PROFILE_MISMATCH', 'Поставщик принадлежит другому профилю');

  const next = touchEntity(supplier, {
    ...patch,
    name: patch.name !== undefined ? normalizeName(patch.name) : supplier.name,
  });
  if (!next.name) return fail('VALIDATION', 'Укажите название поставщика');

  await db.suppliers.put(next);
  emitDataChanged();
  return ok(next);
}

/** Единицы, доступные для продукта (для UI). */
export function unitsForBase(baseUnit: BaseUnit): Unit[] {
  if (baseUnit === 'g') return ['mg', 'g', 'kg'];
  if (baseUnit === 'ml') return ['ml', 'l'];
  return ['pcs', 'pack'];
}
