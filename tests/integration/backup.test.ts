import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PastryDb, PROFILE_TABLES } from '@/db/db';
import { setActiveDb } from '@/services/db-context';
import * as catalog from '@/services/catalog.service';
import * as inventory from '@/services/inventory.service';
import * as recipes from '@/services/recipe.service';
import * as orders from '@/services/order.service';
import * as backup from '@/services/backup.service';
import * as integrity from '@/services/integrity.service';
import * as finance from '@/services/finance.service';
import * as profileService from '@/services/profile.service';
import type { Id, Product, Recipe } from '@/domain/types';

let testDb: PastryDb;
let profileId: Id;
let product: Product;
let recipe: Recipe;

beforeEach(async () => {
  testDb = new PastryDb(`bk-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  setActiveDb(testDb);
  await testDb.open();

  const profile = await profileService.createProfile({ name: 'Кондитер' });
  if (!profile.ok) throw new Error(profile.message);
  profileId = profile.data.id;

  const created = await catalog.createProduct(profileId, {
    name: 'Сливочный сыр',
    categoryId: null,
    supplierId: null,
    kind: 'raw',
    baseUnit: 'g',
    initialPricePer1000Cents: 60_000,
  });
  if (!created.ok) throw new Error(created.message);
  product = created.data;

  const stocked = await inventory.adjust(profileId, { productId: product.id, newQtyMilli: 5_000_000, reason: 'Старт' });
  if (!stocked.ok) throw new Error(stocked.message);

  const createdRecipe = await recipes.createRecipe(profileId, { name: 'Торт', kind: 'cake', baseUnit: 'g', outputWeight: 1000 });
  if (!createdRecipe.ok) throw new Error(createdRecipe.message);
  recipe = createdRecipe.data;

  const item = await recipes.addItem(profileId, recipe.id, {
    itemType: 'product',
    refId: product.id,
    qty: 1000,
    unit: 'g',
  });
  if (!item.ok) throw new Error(item.message);
});

afterEach(async () => {
  await testDb.delete();
});

async function seedOrder(): Promise<Id> {
  const created = await orders.createOrder(profileId, {
    deliverAt: Date.now() + 86_400_000,
    prepaymentCents: 20_000,
    items: [{ recipeId: recipe.id, weightMilli: 1_000_000 }],
  });
  if (!created.ok) throw new Error(created.message);
  return created.data.id;
}

async function countRows(db: PastryDb, profile: Id): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const tableName of PROFILE_TABLES) {
    counts[tableName] = await db.table(tableName).where('profileId').equals(profile).count();
  }
  return counts;
}

describe('резервные копии: экспорт и импорт', () => {
  it('экспорт → импорт в новый профиль восстанавливает данные 1:1', async () => {
    await seedOrder();
    const before = await countRows(testDb, profileId);

    const exported = await backup.createBackup(profileId);
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    expect(exported.data.json.length).toBeGreaterThan(100);
    expect(exported.data.fileName).toMatch(/^pastry-os-.+\.json$/);

    const validated = await backup.validateBackup(exported.data.json);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    expect(validated.data.warnings).toHaveLength(0);

    const imported = await backup.importBackup(exported.data.json, { mode: 'newProfile' });
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.data.profileId).not.toBe(profileId);

    const after = await countRows(testDb, imported.data.profileId);
    for (const tableName of PROFILE_TABLES) {
      // история бэкапов у каждого профиля своя — она меняется самим импортом
      if (tableName === 'backupMetadata') continue;
      expect(after[tableName]).toBe(before[tableName]);
    }

    // данные читаются в новом профиле
    const products = await catalog.listProducts(imported.data.profileId);
    expect(products).toHaveLength(1);
    expect(products[0]?.name).toBe('Сливочный сыр');
    expect(products[0]?.qtyMilli).toBe(4_000_000);

    // идентификаторы пересозданы, данные при этом целы
    expect(products[0]?.id).not.toBe(product.id);

    const restoredOrders = await orders.listOrders(imported.data.profileId);
    expect(restoredOrders).toHaveLength(1);
    // 1 кг × 600 ₽ себестоимости + наценка 220 % = 1920 ₽
    expect(restoredOrders[0]?.priceCents).toBe(192_000);
    expect(restoredOrders[0]?.paidCents).toBe(20_000);

    // исходный профиль не пострадал
    expect((await countRows(testDb, profileId)).products).toBe(before.products);
  });

  it('ловит подмену данных по контрольной сумме', async () => {
    const exported = await backup.createBackup(profileId);
    if (!exported.ok) return;

    const file = JSON.parse(exported.data.json) as { data: { tables: Record<string, Array<Record<string, unknown>>> } };
    const products = file.data.tables.products;
    if (products?.[0]) products[0].name = 'Подмена';
    const tampered = JSON.stringify(file);

    const validated = await backup.validateBackup(tampered);
    expect(validated.ok).toBe(false);
    if (!validated.ok) expect(validated.code).toBe('BACKUP_CORRUPTED');
  });

  it('отклоняет копию из будущей версии схемы', async () => {
    const exported = await backup.createBackup(profileId);
    if (!exported.ok) return;

    const file = JSON.parse(exported.data.json) as { data: { schemaVersion: number } };
    file.data.schemaVersion = 99;

    const validated = await backup.validateBackup(JSON.stringify(file));
    expect(validated.ok).toBe(false);
    if (!validated.ok) expect(validated.code).toBe('BACKUP_VERSION_MISMATCH');
  });

  it('шифрует копию паролем', async () => {
    const exported = await backup.createBackup(profileId, { password: 'секрет' });
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;

    expect(exported.data.json).toContain('"encrypted":true');
    expect(exported.data.json).not.toContain('Сливочный сыр');

    const withoutPassword = await backup.validateBackup(exported.data.json);
    expect(withoutPassword.ok).toBe(false);

    const wrongPassword = await backup.validateBackup(exported.data.json, 'другой');
    expect(wrongPassword.ok).toBe(false);

    const withPassword = await backup.validateBackup(exported.data.json, 'секрет');
    expect(withPassword.ok).toBe(true);
  });

  it('восстанавливает поверх текущего профиля', async () => {
    const exported = await backup.createBackup(profileId);
    if (!exported.ok) return;

    // портим данные: списываем часть и добавляем лишний продукт
    await inventory.writeOff(profileId, { productId: product.id, qtyMilli: 1_000_000, reason: 'sample' });
    await catalog.createProduct(profileId, {
      name: 'Лишний',
      categoryId: null,
      supplierId: null,
      kind: 'raw',
      baseUnit: 'g',
    });
    expect((await catalog.listProducts(profileId)).length).toBe(2);

    const restored = await backup.importBackup(exported.data.json, { mode: 'replaceCurrent', profileId });
    expect(restored.ok).toBe(true);

    const products = await catalog.listProducts(profileId);
    expect(products).toHaveLength(1);
    expect(products[0]?.qtyMilli).toBe(5_000_000);
  });

  it('импорт повреждённого файла не меняет данные', async () => {
    const before = await countRows(testDb, profileId);
    const result = await backup.importBackup('{"format":"pastryos.backup.v1","encrypted":false,"data":{}}', {
      mode: 'replaceCurrent',
      profileId,
    });
    expect(result.ok).toBe(false);

    const after = await countRows(testDb, profileId);
    expect(after).toEqual(before);
  });

  it('фиксирует запись о бэкапе и считает возраст последнего', async () => {
    await backup.createBackup(profileId);
    const backups = await backup.listBackups(profileId);
    expect(backups).toHaveLength(1);
    expect(backups[0]?.kind).toBe('manual');

    const age = await backup.lastBackupAgeDays(profileId);
    expect(age).toBe(0);
  });
});

describe('автоматические снимки', () => {
  it('создаёт снимок при смене версии приложения и восстанавливает из него', async () => {
    await seedOrder();
    await testDb.meta.put({ key: 'schema', schemaVersion: 2, appVersion: '0.0.1', installedAt: Date.now() });

    const snapshot = await backup.ensureSafetySnapshot(profileId);
    expect(snapshot.ok).toBe(true);
    if (!snapshot.ok) return;
    expect(snapshot.data.created).toBe(true);

    const snapshots = await backup.listSnapshots(profileId);
    expect(snapshots).toHaveLength(1);

    // портим данные и восстанавливаем из снимка
    await inventory.writeOff(profileId, { productId: product.id, qtyMilli: 2_000_000, reason: 'sample' });
    const restored = await backup.restoreSnapshot(profileId, snapshot.data.snapshotId ?? '');
    expect(restored.ok).toBe(true);

    const fresh = await catalog.getProduct(profileId, product.id);
    expect(fresh.ok && fresh.data.qtyMilli).toBe(4_000_000);
  });

  it('не создаёт второй снимок при той же версии', async () => {
    await backup.ensureSafetySnapshot(profileId);
    const second = await backup.ensureSafetySnapshot(profileId);
    expect(second.ok).toBe(true);
    if (second.ok) expect(second.data.created).toBe(false);
  });
});

describe('целостность базы', () => {
  it('находит расхождение остатка с журналом и исправляет его', async () => {
    const before = await integrity.checkIntegrity(profileId);
    expect(before.ok).toBe(true);
    if (before.ok) expect(before.data.ok).toBe(true);

    // портим кеш остатка напрямую
    const fresh = await catalog.getProduct(profileId, product.id);
    if (!fresh.ok) return;
    await testDb.products.put({ ...fresh.data, qtyMilli: 999 });

    const broken = await integrity.checkIntegrity(profileId);
    expect(broken.ok).toBe(true);
    if (!broken.ok) return;
    expect(broken.data.ok).toBe(false);
    expect(broken.data.issues.some((issue) => issue.kind === 'stock_mismatch')).toBe(true);

    const repaired = await integrity.repairStock(profileId);
    expect(repaired.ok && repaired.data.fixed).toBe(1);

    const after = await integrity.checkIntegrity(profileId);
    expect(after.ok && after.data.ok).toBe(true);

    const fixed = await catalog.getProduct(profileId, product.id);
    expect(fixed.ok && fixed.data.qtyMilli).toBe(5_000_000);
  });

  it('находит висячие строки состава и фото без файла', async () => {
    await testDb.recipeItems.add({
      id: 'orphan-item',
      profileId,
      recipeId: 'нет-рецепта',
      itemType: 'product',
      refId: product.id,
      qtyMilli: 1000,
      unit: 'g',
      lossPercent: 0,
      isOptional: false,
      sortOrder: 0,
      note: '',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      rev: 1,
      deletedAt: null,
    });

    await testDb.orderPhotos.add({
      id: 'photo-1',
      profileId,
      orderId: 'нет-заказа',
      mediaId: 'нет-файла',
      kind: 'result',
      caption: '',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      rev: 1,
      deletedAt: null,
    });

    const report = await integrity.checkIntegrity(profileId);
    expect(report.ok).toBe(true);
    if (!report.ok) return;

    const kinds = report.data.issues.map((issue) => issue.kind);
    expect(kinds).toContain('orphan_recipe_item');
    expect(kinds).toContain('photo_without_media');
  });

  it('стоимость склада считается по средним ценам', async () => {
    const value = await integrity.stockValueFromMovements(profileId);
    // 4 кг × 600 ₽ (после списания 1 кг в предыдущих сценариях нет — здесь 5 кг)
    expect(value.ok && value.data).toBe(300_000);
  });
});

describe('деньги после восстановления', () => {
  it('P&L работает на восстановленных данных', async () => {
    const orderId = await seedOrder();
    for (const status of ['in_progress', 'ready', 'delivered', 'completed'] as const) {
      await orders.changeStatus(profileId, orderId, status);
    }
    await finance.recordExpense(profileId, { category: 'rent', amountCents: 10_000 });

    const exported = await backup.createBackup(profileId);
    if (!exported.ok) throw new Error(exported.message);

    const imported = await backup.importBackup(exported.data.json, { mode: 'newProfile' });
    if (!imported.ok) throw new Error(imported.message);

    const range = { from: Date.now() - 86_400_000, to: Date.now() + 86_400_000 };
    const report = await finance.pnl(imported.data.profileId, range);
    expect(report.ok).toBe(true);
    if (!report.ok) return;

    expect(report.data.revenueCents).toBe(192_000);
    expect(report.data.cogsCents).toBe(60_000);
    expect(report.data.expensesCents).toBe(10_000);
  });
});
