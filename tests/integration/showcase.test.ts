import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PastryDb } from '@/db/db';
import { setActiveDb } from '@/services/db-context';
import * as catalog from '@/services/catalog.service';
import * as inventory from '@/services/inventory.service';
import * as recipes from '@/services/recipe.service';
import * as cakes from '@/services/cake.service';
import * as showcase from '@/services/showcase.service';
import * as orders from '@/services/order.service';
import type { Id } from '@/domain/types';

let testDb: PastryDb;
let profileId: Id;
let cakeId: Id;
let fillingId: Id;
let decorationId: Id;

const KG = 1_000_000;
void KG;

beforeEach(async () => {
  testDb = new PastryDb(`show-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  setActiveDb(testDb);
  await testDb.open();
  profileId = 'profile-showcase';

  const cheese = await catalog.createProduct(profileId, {
    name: 'Сливочный сыр',
    categoryId: null,
    supplierId: null,
    kind: 'raw',
    baseUnit: 'g',
    initialPricePer1000Cents: 60_000,
  });
  if (!cheese.ok) throw new Error(cheese.message);
  const stocked = await inventory.adjust(profileId, { productId: cheese.data.id, newQtyMilli: 20 * 1000 * 1000, reason: 'Старт' });
  if (!stocked.ok) throw new Error(stocked.message);

  const base = await recipes.createRecipe(profileId, { name: 'Бисквит', kind: 'cake', baseUnit: 'g', outputWeight: 1000 });
  if (!base.ok) throw new Error(base.message);
  const item = await recipes.addItem(profileId, base.data.id, {
    itemType: 'product',
    refId: cheese.data.id,
    qty: 1000,
    unit: 'g',
  });
  if (!item.ok) throw new Error(item.message);

  const fillingRecipe = await recipes.createRecipe(profileId, { name: 'Малина', kind: 'filling', baseUnit: 'g', outputWeight: 400 });
  if (!fillingRecipe.ok) throw new Error(fillingRecipe.message);
  await recipes.addItem(profileId, fillingRecipe.data.id, {
    itemType: 'product',
    refId: cheese.data.id,
    qty: 400,
    unit: 'g',
  });

  const decorationRecipe = await recipes.createRecipe(profileId, { name: 'Цветы', kind: 'decoration', baseUnit: 'g', outputWeight: 100 });
  if (!decorationRecipe.ok) throw new Error(decorationRecipe.message);
  await recipes.addItem(profileId, decorationRecipe.data.id, {
    itemType: 'product',
    refId: cheese.data.id,
    qty: 100,
    unit: 'g',
  });

  const cake = await cakes.createCake(profileId, {
    recipeId: base.data.id,
    name: 'Медовик',
    basePricePerKgCents: 200_000,
    minWeightGrams: 1000,
    stepWeightGrams: 500,
    maxWeightGrams: 3000,
  });
  if (!cake.ok) throw new Error(cake.message);
  cakeId = cake.data.id;

  // начинка и декор создаются автоматически вместе с рецептом нужного типа
  const fillings = await recipes.listFillings(profileId);
  const decorations = await recipes.listDecorations(profileId);
  if (fillings.length === 0 || decorations.length === 0) throw new Error('начинка или декор не созданы');
  fillingId = fillings[0]?.id ?? '';
  decorationId = decorations[0]?.id ?? '';
  if (!fillingId || !decorationId) throw new Error('начинка или декор не созданы');

  await cakes.addComponent(profileId, cakeId, { componentType: 'filling', refId: fillingId, priceAdjustCents: 20_000 });
  await cakes.addComponent(profileId, cakeId, {
    componentType: 'decoration',
    refId: decorationId,
    priceAdjustCents: 50_000,
  });
});

afterEach(async () => {
  await testDb.delete();
});

function makeRequest(overrides: Partial<showcase.ShowcaseRequest> = {}): showcase.ShowcaseRequest {
  return {
    v: 1,
    cakeId,
    weightMilli: 1_200_000,
    fillingIds: [fillingId],
    decorationIds: [decorationId],
    inscription: 'С днём рождения',
    clientName: 'Мария',
    clientPhone: '+79990001122',
    deliverAt: null,
    comment: 'Без орехов',
    createdAt: Date.now(),
    ...overrides,
  };
}

describe('витрина: код каталога и заявки', () => {
  it('каталог кодируется и декодируется без потерь', async () => {
    const built = await showcase.buildCatalog(profileId);
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    expect(built.data.cakes).toHaveLength(1);
    expect(built.data.cakes[0]?.fillings).toHaveLength(1);
    expect(built.data.cakes[0]?.decorations).toHaveLength(1);

    const code = showcase.encodeCatalog(built.data);
    expect(code.startsWith('POSC1.')).toBe(true);

    const decoded = showcase.decodeCatalog(code);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.data.cakes[0]?.name).toBe('Медовик');
    expect(decoded.data.cakes[0]?.pricePerKgCents).toBe(200_000);
  });

  it('заявка кодируется и декодируется без потерь', () => {
    const request = makeRequest();
    const code = showcase.encodeRequest(request);
    expect(code.startsWith('POSR1.')).toBe(true);

    const decoded = showcase.decodeRequest(code);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.data.cakeId).toBe(cakeId);
    expect(decoded.data.inscription).toBe('С днём рождения');
    expect(decoded.data.clientName).toBe('Мария');
  });

  it('отклоняет повреждённые коды', () => {
    expect(showcase.decodeRequest('мусор').ok).toBe(false);
    expect(showcase.decodeRequest('POSR1.@@@').ok).toBe(false);
    expect(showcase.decodeCatalog('POSC1.xxxxx').ok).toBe(false);

    const bad = showcase.decodeRequest('мусор');
    if (!bad.ok) expect(bad.code).toBe('SHOWCASE_INVALID');
  });

  it('считает цену по каталогу без базы кондитера', async () => {
    const built = await showcase.buildCatalog(profileId);
    if (!built.ok) throw new Error(built.message);

    const priced = showcase.priceRequest(built.data, makeRequest());
    expect(priced.ok).toBe(true);
    if (!priced.ok) return;

    // вес 1,2 кг нормализуется к 1,5 кг: 300 000 + 20 000 + 50 000
    expect(priced.data.weightMilli).toBe(1_500_000);
    expect(priced.data.priceCents).toBe(370_000);
    expect(priced.data.warnings).toHaveLength(0);
  });

  it('строит ссылку для заказчика', async () => {
    const built = await showcase.buildCatalog(profileId);
    if (!built.ok) throw new Error(built.message);

    const link = showcase.buildShareLink(showcase.encodeCatalog(built.data), 'https://example.github.io', '/pastry-os/');
    expect(link).toContain('https://example.github.io/pastry-os/#/showcase?c=');
    expect(link).toContain('POSC1.');
  });
});

describe('витрина: импорт заявки в заказ', () => {
  it('создаёт клиента и заказ из кода заявки', async () => {
    const code = showcase.encodeRequest(makeRequest());
    const imported = await showcase.importRequest(profileId, code);

    expect(imported.ok).toBe(true);
    if (!imported.ok) return;

    const detail = await orders.getOrderDetail(profileId, imported.data.orderId);
    expect(detail.ok).toBe(true);
    if (!detail.ok) return;

    const order = detail.data.order;
    expect(order.channel).toBe('showcase');
    expect(order.clientId).toBe(imported.data.clientId);
    expect(order.weightMilli).toBe(1_500_000);
    expect(order.priceCents).toBe(370_000);
    expect(order.note).toContain('Без орехов');
    expect(order.note).toContain('Надпись: С днём рождения');

    const items = detail.data.items;
    expect(items).toHaveLength(1);
    const design = JSON.parse(items[0]?.designJson ?? '{}') as { fillingIds: Id[]; inscription: string };
    expect(design.fillingIds).toContain(fillingId);
    expect(design.inscription).toBe('С днём рождения');
  });

  it('повторный импорт создаёт второго заказа, но не второго клиента', async () => {
    const code = showcase.encodeRequest(makeRequest({ clientName: 'Ольга', clientPhone: '+79995554433' }));
    const first = await showcase.importRequest(profileId, code);
    const second = await showcase.importRequest(profileId, code);

    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;

    expect(first.data.orderId).not.toBe(second.data.orderId);
    expect(first.data.clientId).toBe(second.data.clientId);

    const clients = await testDb.clients.where('profileId').equals(profileId).toArray();
    expect(clients).toHaveLength(1);
  });

  it('предпросмотр заявки возвращает цену и вес', async () => {
    const code = showcase.encodeRequest(makeRequest({ weightMilli: 2_000_000 }));
    const preview = await showcase.previewRequest(profileId, code);

    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.data.weightMilli).toBe(2_000_000);
    // 2 кг × 2000 ₽ + 200 + 500 = 470 000 копеек
    expect(preview.data.priceCents).toBe(470_000);
  });

  it('импорт заявки на удалённый торт возвращает ошибку', async () => {
    const code = showcase.encodeRequest(makeRequest({ cakeId: 'нет-такого' }));
    const imported = await showcase.importRequest(profileId, code);
    expect(imported.ok).toBe(false);
  });
});
