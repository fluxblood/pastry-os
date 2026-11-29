import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PastryDb } from '@/db/db';
import { buildEntity, listScoped } from '@/db/repositories/base';
import type { Product } from '@/domain/types';
import { setActiveDb } from '@/services/db-context';
import * as profileService from '@/services/profile.service';
import * as settingsService from '@/services/settings.service';

let testDb: PastryDb;

beforeEach(async () => {
  testDb = new PastryDb(`test-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  setActiveDb(testDb);
  await testDb.open();
});

afterEach(async () => {
  await testDb.delete();
});

function makeProduct(profileId: string, name: string, qtyMilli: number): Product {
  return buildEntity<Product>(profileId, {
    name,
    sku: '',
    categoryId: null,
    supplierId: null,
    kind: 'raw',
    baseUnit: 'g',
    qtyMilli,
    reservedMilli: 0,
    avgCostPer1000Cents: 0,
    lastPurchasePricePer1000Cents: 0,
    minQtyMilli: 0,
    packSizeMilli: 0,
    densityGPerMl: null,
    allergens: '',
    shelfLifeDays: 0,
    isArchived: false,
  }) as Product;
}

describe('профили', () => {
  it('создаёт профиль и настройки по умолчанию', async () => {
    const created = await profileService.createProfile({ name: 'Дана' });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const settings = await settingsService.getSettings(created.data.id);
    expect(settings.brandName).toBe('Danatela Cake');
    expect(settings.defaultMarkupBp).toBe(22_000);
    expect(settings.deductOnConfirm).toBe(true);
    expect(settings.profileId).toBe(created.data.id);
  });

  it('не даёт создать два профиля с одинаковым именем', async () => {
    const first = await profileService.createProfile({ name: 'Дана' });
    expect(first.ok).toBe(true);
    const second = await profileService.createProfile({ name: 'дана' });
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.code).toBe('DUPLICATE');
  });

  it('изолирует данные профилей', async () => {
    const a = await profileService.createProfile({ name: 'Профиль А' });
    const b = await profileService.createProfile({ name: 'Профиль Б' });
    if (!a.ok || !b.ok) throw new Error('профили не созданы');

    await testDb.products.bulkAdd([makeProduct(a.data.id, 'Сахар', 3_000_000), makeProduct(b.data.id, 'Шоколад', 1_000_000)]);

    const forA = await listScoped(testDb.products, a.data.id);
    const forB = await listScoped(testDb.products, b.data.id);

    expect(forA.map((product) => product.name)).toEqual(['Сахар']);
    expect(forB.map((product) => product.name)).toEqual(['Шоколад']);

    // чужую запись нельзя получить по id
    const foreignId = forB[0]?.id ?? '';
    const fetched = await profileService.getProfile(foreignId);
    expect(fetched.ok).toBe(false);
  });

  it('проверяет PIN и не пускает с неверным', async () => {
    const created = await profileService.createProfile({ name: 'С PIN', pin: '1234' });
    if (!created.ok) throw new Error('профиль не создан');

    const bad = await profileService.verifyProfilePin(created.data.id, '9999');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.code).toBe('PIN_INVALID');

    const good = await profileService.verifyProfilePin(created.data.id, '1234');
    expect(good.ok).toBe(true);

    expect(profileService.requiresPin(created.data)).toBe(true);
  });

  it('каскадно удаляет данные профиля', async () => {
    const created = await profileService.createProfile({ name: 'Временный' });
    if (!created.ok) throw new Error('профиль не создан');
    const profileId = created.data.id;

    await testDb.products.add(makeProduct(profileId, 'Мука', 1_000_000));
    await settingsService.getSettings(profileId);

    const removed = await profileService.deleteProfile(profileId, { hard: true });
    expect(removed.ok).toBe(true);

    expect(await testDb.products.where('profileId').equals(profileId).count()).toBe(0);
    expect(await testDb.settings.where('profileId').equals(profileId).count()).toBe(0);
    expect(await testDb.profiles.get(profileId)).toBeUndefined();
  });

  it('сохраняет настройки и валидирует значения', async () => {
    const created = await profileService.createProfile({ name: 'Настройки' });
    if (!created.ok) throw new Error('профиль не создан');
    const profileId = created.data.id;

    const updated = await settingsService.updateSettings(profileId, {
      brandName: 'Danatela Cake',
      defaultMarkupBp: 25_000,
      laborRatePerHourCents: 90_000,
    });
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.data.defaultMarkupBp).toBe(25_000);
      expect(updated.data.rev).toBe(2);
    }

    const invalid = await settingsService.updateSettings(profileId, { brandName: '   ' });
    expect(invalid.ok).toBe(false);
  });
});
