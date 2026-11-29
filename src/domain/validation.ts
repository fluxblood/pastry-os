import { z } from 'zod';
import {
  DECORATION_COST_MODES,
  DECORATION_TYPES,
  EXPENSE_CATEGORIES,
  MESSENGERS,
  MOVEMENT_TYPES,
  ORDER_STATUSES,
  PAYMENT_KINDS,
  PAYMENT_METHODS,
  PRODUCT_KINDS,
  PROFILE_ROLES,
  RECIPE_KINDS,
  THEMES,
  WRITE_OFF_REASONS,
} from './types';

/**
 * zod-схемы ввода. Сообщения — по-русски, чтобы их можно было показывать
 * напрямую в формах (React Hook Form + zodResolver).
 */

const nonEmpty = (label: string, max = 120) =>
  z
    .string()
    .trim()
    .min(1, `Укажите ${label}`)
    .max(max, `Слишком длинное значение (до ${max} символов)`);

export const profileSchema = z.object({
  name: nonEmpty('имя профиля', 40),
  role: z.enum(PROFILE_ROLES).default('owner'),
  color: z.string().regex(/^#[0-9a-f]{6}$/i, 'Некорректный цвет'),
  emoji: z.string().min(1).max(8),
  pin: z
    .string()
    .regex(/^\d{4}$/, 'PIN — четыре цифры')
    .optional()
    .or(z.literal(''))
    .transform((value) => (value === '' ? undefined : value)),
});

export type ProfileFormValues = z.input<typeof profileSchema>;

export const settingsSchema = z.object({
  brandName: nonEmpty('название бренда', 60),
  currency: z.string().min(1),
  locale: z.string().min(2),
  theme: z.enum(THEMES),
  defaultMarkupBp: z.number().int().min(0).max(100_000),
  laborRatePerHourCents: z.number().int().min(0),
  deductOnConfirm: z.boolean(),
  laborScalesWithWeight: z.boolean(),
  backupReminderDays: z.number().int().min(1).max(365),
  constructorBaseUrl: z.string().max(300),
});

export type SettingsFormValues = z.input<typeof settingsSchema>;

export const productSchema = z.object({
  name: nonEmpty('название продукта', 80),
  sku: z.string().max(40).default(''),
  categoryId: z.string().nullable().default(null),
  supplierId: z.string().nullable().default(null),
  kind: z.enum(PRODUCT_KINDS).default('raw'),
  baseUnit: z.enum(['g', 'ml', 'pcs']),
  minQtyMilli: z.number().int().min(0).default(0),
  packSizeMilli: z.number().int().min(0).default(0),
  densityGPerMl: z.number().positive().nullable().default(null),
  allergens: z.string().max(200).default(''),
  shelfLifeDays: z.number().int().min(0).max(3650).default(0),
});

export type ProductFormValues = z.input<typeof productSchema>;

export const purchaseItemSchema = z.object({
  productId: z.string().min(1),
  qtyMilli: z.number().int().positive('Количество должно быть больше нуля'),
  pricePer1000Cents: z.number().int().min(0),
  lossPercent: z.number().min(0).max(90).default(0),
});

export const purchaseSchema = z.object({
  supplierId: z.string().nullable().default(null),
  purchasedAt: z.number().int(),
  paymentMethod: z.enum(PAYMENT_METHODS).default('cash'),
  paidCents: z.number().int().min(0).default(0),
  note: z.string().max(300).default(''),
  items: z.array(purchaseItemSchema).min(1, 'Добавьте хотя бы один продукт'),
});

export type PurchaseFormValues = z.input<typeof purchaseSchema>;

export const writeOffSchema = z.object({
  productId: z.string().min(1),
  qtyMilli: z.number().int().positive('Количество должно быть больше нуля'),
  reason: z.enum(WRITE_OFF_REASONS),
  note: z.string().max(200).default(''),
});

export const recipeItemSchema = z.object({
  itemType: z.enum(['product', 'recipe']),
  refId: z.string().min(1, 'Выберите ингредиент'),
  qtyMilli: z.number().int().positive('Количество должно быть больше нуля'),
  unit: z.enum(['mg', 'g', 'kg', 'ml', 'l', 'pcs', 'pack']),
  lossPercent: z.number().min(0).max(90).default(0),
  note: z.string().max(200).default(''),
});

export const recipeSchema = z.object({
  name: nonEmpty('название рецепта', 80),
  kind: z.enum(RECIPE_KINDS),
  outputWeightMilli: z.number().int().positive('Выход должен быть больше нуля'),
  portions: z.number().min(0).default(1),
  baseUnit: z.enum(['g', 'ml', 'pcs']),
  laborMinutes: z.number().min(0).max(10_000).default(0),
  lossPercent: z.number().min(0).max(90).default(0),
  instructions: z.string().max(4000).default(''),
});

export const clientSchema = z.object({
  name: nonEmpty('имя клиента', 60),
  phone: z.string().max(30).default(''),
  messenger: z.enum(MESSENGERS).default('none'),
  messengerHandle: z.string().max(120).default(''),
  birthday: z.number().int().nullable().default(null),
  notes: z.string().max(500).default(''),
});

export const orderItemSchema = z.object({
  itemType: z.enum(['cake', 'custom']),
  cakeId: z.string().nullable().default(null),
  recipeId: z.string().nullable().default(null),
  weightMilli: z.number().int().positive('Укажите вес'),
  qty: z.number().int().positive().default(1),
  unitPriceCents: z.number().int().min(0),
  design: z
    .object({
      fillingIds: z.array(z.string()).default([]),
      decorationIds: z.array(z.string()).default([]),
      inscription: z.string().max(60).default(''),
      tiers: z.number().int().min(1).max(4).default(1),
    })
    .default({ fillingIds: [], decorationIds: [], inscription: '', tiers: 1 }),
});

export const orderSchema = z.object({
  clientId: z.string().nullable().default(null),
  channel: z.enum(['manual', 'showcase', 'vk', 'instagram', 'phone']).default('manual'),
  deliverAt: z.number().int(),
  discountCents: z.number().int().min(0).default(0),
  note: z.string().max(500).default(''),
  items: z.array(orderItemSchema).min(1, 'Добавьте хотя бы один торт'),
});

export type OrderFormValues = z.input<typeof orderSchema>;

export const paymentSchema = z.object({
  orderId: z.string().min(1),
  amountCents: z.number().int().positive('Сумма должна быть больше нуля'),
  kind: z.enum(PAYMENT_KINDS),
  method: z.enum(PAYMENT_METHODS),
  paidAt: z.number().int(),
  note: z.string().max(200).default(''),
});

export const expenseSchema = z.object({
  category: z.enum(EXPENSE_CATEGORIES),
  amountCents: z.number().int().positive('Сумма должна быть больше нуля'),
  spentAt: z.number().int(),
  note: z.string().max(300).default(''),
});

export const decorationSchema = z.object({
  name: nonEmpty('название декора', 60),
  type: z.enum(DECORATION_TYPES),
  costMode: z.enum(DECORATION_COST_MODES),
  priceCents: z.number().int().min(0),
  weightMilli: z.number().int().min(0).default(0),
});

export const movementFilterSchema = z.object({
  type: z.enum(MOVEMENT_TYPES).optional(),
  from: z.number().int().optional(),
  to: z.number().int().optional(),
});

export const orderStatusSchema = z.enum(ORDER_STATUSES);

/** Проверка кодов заявки из витрины. */
export const showcaseRequestSchema = z.object({
  v: z.literal(1),
  cakeId: z.string().min(1),
  weightMilli: z.number().int().positive(),
  fillingIds: z.array(z.string()).max(6).default([]),
  decorationIds: z.array(z.string()).max(10).default([]),
  inscription: z.string().max(60).default(''),
  clientName: z.string().max(60).default(''),
  clientPhone: z.string().max(30).default(''),
  deliverAt: z.number().int().nullable().default(null),
  comment: z.string().max(300).default(''),
  createdAt: z.number().int(),
});

export type ShowcaseRequestInput = z.input<typeof showcaseRequestSchema>;
