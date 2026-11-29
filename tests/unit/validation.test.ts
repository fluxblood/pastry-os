import { describe, expect, it } from 'vitest';
import {
  clientSchema,
  expenseSchema,
  orderSchema,
  paymentSchema,
  productSchema,
  profileSchema,
  purchaseSchema,
  recipeItemSchema,
  recipeSchema,
  settingsSchema,
  showcaseRequestSchema,
  writeOffSchema,
} from '@/domain/validation';

describe('валидация форм', () => {
  it('профиль: имя обязательно, PIN — четыре цифры', () => {
    const ok = profileSchema.safeParse({ name: 'Дана', color: '#e8b4b8', emoji: '🎂', role: 'owner' });
    expect(ok.success).toBe(true);
    if (ok.success) expect(ok.data.pin).toBeUndefined();

    expect(profileSchema.safeParse({ name: '   ', color: '#e8b4b8', emoji: '🎂' }).success).toBe(false);
    expect(profileSchema.safeParse({ name: 'Дана', color: '#e8b4b8', emoji: '🎂', pin: '12' }).success).toBe(false);
    expect(profileSchema.safeParse({ name: 'Дана', color: 'красный', emoji: '🎂' }).success).toBe(false);

    const withPin = profileSchema.safeParse({ name: 'Дана', color: '#e8b4b8', emoji: '🎂', pin: '1234' });
    expect(withPin.success && withPin.data.pin).toBe('1234');
  });

  it('настройки: границы наценки и ставки труда', () => {
    const base = {
      brandName: 'Danatela Cake',
      currency: 'RUB',
      locale: 'ru-RU',
      theme: 'system' as const,
      defaultMarkupBp: 22_000,
      laborRatePerHourCents: 60_000,
      deductOnConfirm: true,
      laborScalesWithWeight: true,
      backupReminderDays: 14,
      constructorBaseUrl: '',
    };

    expect(settingsSchema.safeParse(base).success).toBe(true);
    expect(settingsSchema.safeParse({ ...base, defaultMarkupBp: -1 }).success).toBe(false);
    expect(settingsSchema.safeParse({ ...base, brandName: '' }).success).toBe(false);
    expect(settingsSchema.safeParse({ ...base, theme: 'неон' }).success).toBe(false);
  });

  it('продукт: подставляет значения по умолчанию', () => {
    const parsed = productSchema.safeParse({ name: 'Сахар', baseUnit: 'g' });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.kind).toBe('raw');
    expect(parsed.data.minQtyMilli).toBe(0);
    expect(parsed.data.densityGPerMl).toBeNull();

    expect(productSchema.safeParse({ name: '', baseUnit: 'g' }).success).toBe(false);
    expect(productSchema.safeParse({ name: 'Сахар', baseUnit: 'kg' }).success).toBe(false);
  });

  it('закупка требует хотя бы одну строку и положительное количество', () => {
    expect(
      purchaseSchema.safeParse({ purchasedAt: Date.now(), items: [{ productId: 'p1', qtyMilli: 1000, pricePer1000Cents: 8500 }] })
        .success,
    ).toBe(true);

    expect(purchaseSchema.safeParse({ purchasedAt: Date.now(), items: [] }).success).toBe(false);
    expect(
      purchaseSchema.safeParse({ purchasedAt: Date.now(), items: [{ productId: 'p1', qtyMilli: 0, pricePer1000Cents: 1 }] })
        .success,
    ).toBe(false);
  });

  it('списание и рецепт: положительные количества', () => {
    expect(writeOffSchema.safeParse({ productId: 'p', qtyMilli: 1000, reason: 'sample' }).success).toBe(true);
    expect(writeOffSchema.safeParse({ productId: 'p', qtyMilli: -5, reason: 'sample' }).success).toBe(false);
    expect(writeOffSchema.safeParse({ productId: 'p', qtyMilli: 1000, reason: 'потому что' }).success).toBe(false);

    expect(recipeSchema.safeParse({ name: 'Бисквит', kind: 'biscuit', outputWeightMilli: 500_000, baseUnit: 'g' }).success).toBe(true);
    expect(recipeSchema.safeParse({ name: 'Бисквит', kind: 'biscuit', outputWeightMilli: 0, baseUnit: 'g' }).success).toBe(false);

    expect(
      recipeItemSchema.safeParse({ itemType: 'product', refId: 'p1', qtyMilli: 1000, unit: 'g' }).success,
    ).toBe(true);
    expect(recipeItemSchema.safeParse({ itemType: 'product', refId: '', qtyMilli: 1000, unit: 'g' }).success).toBe(false);
  });

  it('заказ: минимум одна позиция, вес больше нуля', () => {
    const parsed = orderSchema.safeParse({
      deliverAt: Date.now(),
      items: [{ itemType: 'cake', weightMilli: 2_000_000, unitPriceCents: 100_000 }],
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.discountCents).toBe(0);
      expect(parsed.data.channel).toBe('manual');
      expect(parsed.data.items[0]?.design.inscription).toBe('');
    }

    expect(orderSchema.safeParse({ deliverAt: Date.now(), items: [] }).success).toBe(false);
    expect(
      orderSchema.safeParse({ deliverAt: Date.now(), items: [{ itemType: 'cake', weightMilli: 0, unitPriceCents: 1 }] }).success,
    ).toBe(false);
  });

  it('оплата и расход: сумма больше нуля', () => {
    expect(
      paymentSchema.safeParse({ orderId: 'o1', amountCents: 1000, kind: 'final', method: 'card', paidAt: Date.now() }).success,
    ).toBe(true);
    expect(
      paymentSchema.safeParse({ orderId: 'o1', amountCents: 0, kind: 'final', method: 'card', paidAt: Date.now() }).success,
    ).toBe(false);
    expect(expenseSchema.safeParse({ category: 'rent', amountCents: 1000, spentAt: Date.now() }).success).toBe(true);
    expect(expenseSchema.safeParse({ category: 'магия', amountCents: 1000, spentAt: Date.now() }).success).toBe(false);
  });

  it('клиент и заявка витрины', () => {
    expect(clientSchema.safeParse({ name: 'Анна' }).success).toBe(true);
    expect(clientSchema.safeParse({ name: '' }).success).toBe(false);

    const request = showcaseRequestSchema.safeParse({
      v: 1,
      cakeId: 'c1',
      weightMilli: 1_500_000,
      createdAt: Date.now(),
    });
    expect(request.success).toBe(true);
    if (request.success) {
      expect(request.data.fillingIds).toEqual([]);
      expect(request.data.clientName).toBe('');
    }

    expect(showcaseRequestSchema.safeParse({ v: 2, cakeId: 'c1', weightMilli: 1000, createdAt: Date.now() }).success).toBe(false);
  });
});
