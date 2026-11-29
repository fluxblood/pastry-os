/**
 * Pastry OS — единственный источник типов предметной области.
 * Домен не зависит от React, Dexie и Zustand.
 */

/* ============================ базовые алиасы ============================ */

/** Идентификатор записи (uuid). */
export type Id = string;
/** Метка времени, миллисекунды UNIX. */
export type Millis = number;
/** Деньги — целые копейки. 1 ₽ = 100. */
export type Cents = number;
/** Количество — целые милли-единицы базовой единицы (г→мг, мл→мкл, шт→1/1000). */
export type MilliQty = number;
/** Доли процента (базисные пункты): 100 % = 10 000. */
export type BasisPoints = number;

/* ============================ единицы ============================ */

export type Unit = 'mg' | 'g' | 'kg' | 'ml' | 'l' | 'pcs' | 'pack';
export type BaseUnit = 'g' | 'ml' | 'pcs';
export type Dimension = 'mass' | 'volume' | 'count';

/* ============================ перечисления ============================ */

export const PROFILE_ROLES = ['owner', 'assistant'] as const;
export type ProfileRole = (typeof PROFILE_ROLES)[number];

export const THEMES = ['system', 'light', 'dark'] as const;
export type ThemePreference = (typeof THEMES)[number];

export const PRODUCT_KINDS = ['raw', 'packaging', 'semi', 'other'] as const;
export type ProductKind = (typeof PRODUCT_KINDS)[number];

export const MOVEMENT_TYPES = [
  'purchase_in',
  'order_out',
  'order_return',
  'write_off',
  'adjust_in',
  'adjust_out',
  'production_in',
  'production_out',
  'transfer',
] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

export const REF_TYPES = ['order', 'purchase', 'manual', 'production', 'import'] as const;
export type RefType = (typeof REF_TYPES)[number];

export const RECIPE_KINDS = ['cake', 'biscuit', 'filling', 'decoration', 'semi', 'cream', 'other'] as const;
export type RecipeKind = (typeof RECIPE_KINDS)[number];

export const RECIPE_ITEM_TYPES = ['product', 'recipe'] as const;
export type RecipeItemType = (typeof RECIPE_ITEM_TYPES)[number];

export const DECORATION_TYPES = ['inscription', 'flowers', 'figures', 'drip', 'print', 'other'] as const;
export type DecorationType = (typeof DECORATION_TYPES)[number];

export const DECORATION_COST_MODES = ['per_item', 'per_kg'] as const;
export type DecorationCostMode = (typeof DECORATION_COST_MODES)[number];

export const COMPONENT_TYPES = ['biscuit', 'filling', 'decoration'] as const;
export type ComponentType = (typeof COMPONENT_TYPES)[number];

export const MESSENGERS = ['telegram', 'whatsapp', 'vk', 'instagram', 'none'] as const;
export type Messenger = (typeof MESSENGERS)[number];

export const ORDER_STATUSES = [
  'draft',
  'confirmed',
  'in_progress',
  'ready',
  'delivered',
  'completed',
  'cancelled',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_CHANNELS = ['manual', 'showcase', 'vk', 'instagram', 'phone'] as const;
export type OrderChannel = (typeof ORDER_CHANNELS)[number];

export const ORDER_ITEM_TYPES = ['cake', 'custom'] as const;
export type OrderItemType = (typeof ORDER_ITEM_TYPES)[number];

export const PAYMENT_KINDS = ['prepayment', 'final', 'refund'] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];

export const PAYMENT_METHODS = ['cash', 'card', 'transfer', 'sbp'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const EXPENSE_CATEGORIES = [
  'rent',
  'utilities',
  'packaging',
  'delivery',
  'advertising',
  'equipment',
  'taxes',
  'other',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const PURCHASE_STATUSES = ['draft', 'received', 'cancelled'] as const;
export type PurchaseStatus = (typeof PURCHASE_STATUSES)[number];

export const PHOTO_KINDS = ['reference', 'result'] as const;
export type PhotoKind = (typeof PHOTO_KINDS)[number];

export const PRICE_ENTITY_TYPES = ['product', 'recipe', 'cake'] as const;
export type PriceEntityType = (typeof PRICE_ENTITY_TYPES)[number];

export const BACKUP_FORMAT = 'pastryos.backup.v1' as const;
export type BackupFormat = typeof BACKUP_FORMAT;

export const BACKUP_KINDS = ['manual', 'auto_pre_migration', 'auto_daily'] as const;
export type BackupKind = (typeof BACKUP_KINDS)[number];

export const WRITE_OFF_REASONS = ['spoilage', 'expired', 'sample', 'defect', 'personal', 'other'] as const;
export type WriteOffReason = (typeof WRITE_OFF_REASONS)[number];

/* ============================ метаданные ============================ */

export interface EntityMeta {
  id: Id;
  profileId: Id;
  createdAt: Millis;
  updatedAt: Millis;
  rev: number;
  deletedAt: Millis | null;
}

/* ============================ профили и настройки ============================ */

export interface UserProfile {
  id: Id;
  name: string;
  role: ProfileRole;
  /** PBKDF2-хеш PIN в hex; null — PIN не задан. */
  pinHash: string | null;
  pinSalt: string | null;
  color: string;
  emoji: string;
  createdAt: Millis;
  updatedAt: Millis;
  deletedAt: Millis | null;
}

export interface Settings {
  id: Id;
  profileId: Id;
  brandName: string;
  /** ISO-код валюты; баланс всегда считается в копейках ₽. */
  currency: string;
  locale: string;
  theme: ThemePreference;
  /** Наценка по умолчанию, базисные пункты (22 000 = 220 %). */
  defaultMarkupBp: BasisPoints;
  laborRatePerHourCents: Cents;
  /** Списывать материалы при подтверждении заказа (иначе — при старте производства). */
  deductOnConfirm: boolean;
  /** Масштабировать труд вместе с весом заказа. */
  laborScalesWithWeight: boolean;
  backupReminderDays: number;
  /** База ссылки витрины (по умолчанию — текущий origin). */
  constructorBaseUrl: string;
  createdAt: Millis;
  updatedAt: Millis;
  rev: number;
  deletedAt: Millis | null;
}

/* ============================ склад ============================ */

export interface Category extends EntityMeta {
  name: string;
  color: string;
  sortOrder: number;
}

export interface Product extends EntityMeta {
  name: string;
  sku: string;
  categoryId: Id | null;
  supplierId: Id | null;
  kind: ProductKind;
  baseUnit: BaseUnit;
  /** Остаток (кеш журнала движений), милли-единицы. */
  qtyMilli: MilliQty;
  /** Зарезервировано подтверждёнными заказами, милли-единицы. */
  reservedMilli: MilliQty;
  /** Скользящая средняя цена за 1000 базовых единиц, копейки. */
  avgCostPer1000Cents: Cents;
  /** Последняя закупочная цена за 1000 единиц, копейки. */
  lastPurchasePricePer1000Cents: Cents;
  /** Минимальный остаток (порог), милли-единицы. */
  minQtyMilli: MilliQty;
  /** Ёмкость упаковки, милли-единицы (0 — не задана). */
  packSizeMilli: MilliQty;
  /** Плотность, г/мл — нужна для пересчёта масса ↔ объём. */
  densityGPerMl: number | null;
  allergens: string;
  shelfLifeDays: number;
  isArchived: boolean;
}

export interface Supplier extends EntityMeta {
  name: string;
  phone: string;
  address: string;
  notes: string;
  leadTimeDays: number;
  isArchived: boolean;
}

export interface Purchase extends EntityMeta {
  supplierId: Id | null;
  number: string;
  purchasedAt: Millis;
  totalCents: Cents;
  paidCents: Cents;
  paymentMethod: PaymentMethod;
  note: string;
  status: PurchaseStatus;
}

export interface PurchaseItem extends EntityMeta {
  purchaseId: Id;
  productId: Id;
  qtyMilli: MilliQty;
  /** Количество упаковок для отображения (может быть дробным). */
  packCount: number | null;
  pricePer1000Cents: Cents;
  totalCents: Cents;
  lossPercent: number;
}

export interface InventoryMovement extends EntityMeta {
  productId: Id;
  type: MovementType;
  /** Знаковое изменение остатка, милли-единицы. */
  qtyDeltaMilli: MilliQty;
  qtyBefore: MilliQty;
  qtyAfter: MilliQty;
  unitCostPer1000Cents: Cents;
  valueCents: Cents;
  refType: RefType;
  refId: Id | null;
  idempotencyKey: string;
  note: string;
}

/* ============================ рецепты ============================ */

export interface Recipe extends EntityMeta {
  name: string;
  kind: RecipeKind;
  /** Выход рецепта в базовых единицах (граммы/мл/шт), милли-единицы. */
  outputWeightMilli: MilliQty;
  portions: number;
  baseUnit: BaseUnit;
  laborMinutes: number;
  lossPercent: number;
  instructions: string;
  photoId: Id | null;
  isArchived: boolean;
  currentVersion: number;
}

export interface RecipeItem extends EntityMeta {
  recipeId: Id;
  itemType: RecipeItemType;
  /** Product.id при itemType='product', Recipe.id при 'recipe'. */
  refId: Id;
  qtyMilli: MilliQty;
  unit: Unit;
  lossPercent: number;
  isOptional: boolean;
  sortOrder: number;
  note: string;
}

export interface SemiFinishedProduct extends EntityMeta {
  recipeId: Id;
  name: string;
  qtyMilli: MilliQty;
  batchWeightMilli: MilliQty;
  shelfLifeHours: number;
  storageTemp: string;
  costPer1000Cents: Cents;
}

export interface Filling extends EntityMeta {
  recipeId: Id;
  name: string;
  flavorProfile: string;
  photoId: Id | null;
  pricePerKgCents: Cents;
  isActive: boolean;
  sortOrder: number;
}

export interface Decoration extends EntityMeta {
  recipeId: Id;
  name: string;
  type: DecorationType;
  costMode: DecorationCostMode;
  priceCents: Cents;
  weightMilli: MilliQty;
  photoId: Id | null;
  isActive: boolean;
}

export interface Cake extends EntityMeta {
  recipeId: Id;
  name: string;
  description: string;
  photoId: Id | null;
  basePricePerKgCents: Cents;
  minWeightMilli: MilliQty;
  stepWeightMilli: MilliQty;
  maxWeightMilli: MilliQty;
  tiers: number;
  isActive: boolean;
  sortOrder: number;
}

export interface CakeComponent extends EntityMeta {
  cakeId: Id;
  componentType: ComponentType;
  /** Recipe.id | Filling.id | Decoration.id — в зависимости от componentType. */
  refId: Id;
  isRequired: boolean;
  allowsMultiple: boolean;
  priceAdjustCents: Cents;
  weightSharePercent: number | null;
  sortOrder: number;
}

/* ============================ клиенты и заказы ============================ */

export interface Client extends EntityMeta {
  name: string;
  phone: string;
  messenger: Messenger;
  messengerHandle: string;
  birthday: Millis | null;
  notes: string;
  ordersCount: number;
  totalSpentCents: Cents;
  firstOrderAt: Millis | null;
  tags: string;
}

export interface Order extends EntityMeta {
  clientId: Id | null;
  number: string;
  status: OrderStatus;
  channel: OrderChannel;
  /** Итоговый вес заказа, милли-единицы (граммы). */
  weightMilli: MilliQty;
  priceCents: Cents;
  discountCents: Cents;
  costCents: Cents;
  laborCents: Cents;
  packagingCents: Cents;
  paidCents: Cents;
  dueCents: Cents;
  marginBp: BasisPoints;
  deliverAt: Millis;
  completedAt: Millis | null;
  cancelledAt: Millis | null;
  cancelReason: string;
  note: string;
  /** Снимок расчёта на момент создания (JSON, версионируется внутри). */
  costSnapshot: string;
  statusHistory: string;
  idempotencyKey: string;
}

export interface OrderItem extends EntityMeta {
  orderId: Id;
  itemType: OrderItemType;
  cakeId: Id | null;
  recipeId: Id | null;
  weightMilli: MilliQty;
  qty: number;
  unitPriceCents: Cents;
  costCents: Cents;
  /** Выбор конструкции (слои, начинки, декор, надпись) — JSON. */
  designJson: string;
  /** Масштабированный состав и цены на момент создания — JSON. */
  snapshotJson: string;
}

export interface OrderMaterial extends EntityMeta {
  orderId: Id;
  productId: Id;
  plannedMilli: MilliQty;
  consumedMilli: MilliQty;
  returnedMilli: MilliQty;
  costPer1000Cents: Cents;
}

export interface OrderPhoto extends EntityMeta {
  orderId: Id;
  mediaId: Id;
  kind: PhotoKind;
  caption: string;
}

export interface Payment extends EntityMeta {
  orderId: Id;
  amountCents: Cents;
  kind: PaymentKind;
  method: PaymentMethod;
  paidAt: Millis;
  note: string;
  idempotencyKey: string;
}

export interface Expense extends EntityMeta {
  category: ExpenseCategory;
  amountCents: Cents;
  spentAt: Millis;
  note: string;
  purchaseId: Id | null;
}

export interface PriceHistory extends EntityMeta {
  entityType: PriceEntityType;
  entityId: Id;
  oldPer1000Cents: Cents;
  newPer1000Cents: Cents;
  reason: 'purchase' | 'manual' | 'import';
  refId: Id | null;
  changedAt: Millis;
}

export interface BackupMetadata extends EntityMeta {
  format: BackupFormat;
  schemaVersion: number;
  sizeBytes: number;
  checksum: string;
  countsJson: string;
  fileName: string;
  kind: BackupKind;
}

/** Снимок данных, который сохраняется автоматически перед обновлением приложения/схемы. */
export interface BackupSnapshot {
  id: Id;
  profileId: Id;
  createdAt: Millis;
  appVersion: string;
  schemaVersion: number;
  payload: string;
  sizeBytes: number;
}

/* ============================ служебные ============================ */

export interface Media {
  id: Id;
  profileId: Id;
  blob: Blob;
  mime: string;
  width: number;
  height: number;
  sizeBytes: number;
  thumbBlobId: Id | null;
  createdAt: Millis;
  deletedAt: Millis | null;
}

export interface OperationRecord {
  key: string;
  profileId: Id;
  type: string;
  status: 'pending' | 'done' | 'failed';
  resultRef: Id | null;
  createdAt: Millis;
  finishedAt: Millis | null;
}

export interface ChangeLogEntry {
  id: Id;
  profileId: Id;
  table: string;
  rowId: Id;
  op: 'create' | 'update' | 'delete';
  rev: number;
  at: Millis;
}

export interface MetaRecord {
  key: string;
  schemaVersion: number;
  appVersion: string;
  installedAt: Millis;
}

/* ============================ проекции и доменные отчёты ============================ */

export interface DeficitLine {
  productId: Id;
  name: string;
  needMilli: MilliQty;
  availableMilli: MilliQty;
  shortageMilli: MilliQty;
  unit: BaseUnit;
  shortageCostCents: Cents;
  suggestedSupplierId: Id | null;
}

export interface DeficitReport {
  sufficient: boolean;
  lines: DeficitLine[];
  totalShortageCostCents: Cents;
}

export interface ExplosionLeaf {
  productId: Id;
  name: string;
  qtyMilli: MilliQty;
  unit: BaseUnit;
  ratePer1000Cents: Cents;
  costCents: Cents;
}

export interface ExplosionNode {
  recipeId: Id;
  name: string;
  scale: number;
  qtyMilli: MilliQty;
  depth: number;
}

export interface Explosion {
  leaves: ExplosionLeaf[];
  nodes: ExplosionNode[];
  depth: number;
  /** Стоимость техпотерь (справочно). */
  wasteCents: Cents;
}

export interface CostBreakdown {
  materialsCents: Cents;
  laborCents: Cents;
  packagingCents: Cents;
  wasteCents: Cents;
  totalCents: Cents;
  /** Себестоимость 1 кг, копейки. */
  costPerKgCents: Cents;
}

export interface ScaledPreview {
  scale: number;
  outputWeightMilli: MilliQty;
  items: Array<{ name: string; qtyMilli: MilliQty; unit: Unit; costCents: Cents }>;
  totals: CostBreakdown;
}

export interface CalendarDay {
  date: string;
  orders: Array<{
    id: Id;
    number: string;
    clientName: string;
    status: OrderStatus;
    weightMilli: MilliQty;
    priceCents: Cents;
    deliverAt: Millis;
  }>;
  totalCents: Cents;
}

export interface PnL {
  revenueCents: Cents;
  cogsCents: Cents;
  grossProfitCents: Cents;
  marginBp: BasisPoints;
  expensesCents: Cents;
  purchasesCents: Cents;
  prepaymentsCents: Cents;
  netCashCents: Cents;
  receivablesCents: Cents;
  byDay: Array<{ date: string; revenueCents: Cents; cogsCents: Cents; profitCents: Cents }>;
}

export interface IntegrityIssue {
  kind: string;
  severity: 'warn' | 'error';
  table: string;
  refId: Id | null;
  message: string;
}

export interface IntegrityReport {
  ok: boolean;
  checkedAt: Millis;
  issues: IntegrityIssue[];
}

/* ============================ результат операций ============================ */

export type ErrorCode =
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'DUPLICATE'
  | 'IMMUTABLE'
  | 'RECIPE_CYCLE'
  | 'RECIPE_TOO_DEEP'
  | 'UNIT_INCOMPATIBLE'
  | 'ZERO_OUTPUT'
  | 'INSUFFICIENT_STOCK'
  | 'STOCK_CONFLICT'
  | 'IDEMPOTENT_REPLAY'
  | 'INVALID_TRANSITION'
  | 'ORDER_LOCKED'
  | 'PROFILE_MISMATCH'
  | 'PIN_REQUIRED'
  | 'PIN_INVALID'
  | 'PROFILE_HAS_DATA'
  | 'BACKUP_CORRUPTED'
  | 'BACKUP_VERSION_MISMATCH'
  | 'BACKUP_RESTORE_FAILED'
  | 'PHOTO_TOO_LARGE'
  | 'STORAGE_FULL'
  | 'SHOWCASE_INVALID'
  | 'INTERNAL';

export type Result<T> = { ok: true; data: T } | { ok: false; code: ErrorCode; message: string; details?: unknown };

export const ok = <T>(data: T): Result<T> => ({ ok: true, data });

export const fail = <T = never>(code: ErrorCode, message: string, details?: unknown): Result<T> => ({
  ok: false,
  code,
  message,
  details,
});

/** Человекочитаемые сообщения по кодам ошибок (для тостов и форм). */
export const ERROR_MESSAGES: Record<ErrorCode, string> = {
  VALIDATION: 'Проверьте заполнение полей',
  NOT_FOUND: 'Запись не найдена',
  DUPLICATE: 'Такая запись уже существует',
  IMMUTABLE: 'Запись нельзя изменить',
  RECIPE_CYCLE: 'Рецепт ссылается сам на себя — образуется цикл',
  RECIPE_TOO_DEEP: 'Слишком глубокая вложенность рецепта',
  UNIT_INCOMPATIBLE: 'Единицы измерения несовместимы без коэффициента пересчёта',
  ZERO_OUTPUT: 'Выход рецепта должен быть больше нуля',
  INSUFFICIENT_STOCK: 'Недостаточно продуктов на складе',
  STOCK_CONFLICT: 'Остаток изменился, повторите операцию',
  IDEMPOTENT_REPLAY: 'Операция уже выполнена',
  INVALID_TRANSITION: 'Недопустимый переход статуса заказа',
  ORDER_LOCKED: 'Заказ уже закрыт или отменён',
  PROFILE_MISMATCH: 'Запись принадлежит другому профилю',
  PIN_REQUIRED: 'Требуется PIN профиля',
  PIN_INVALID: 'Неверный PIN',
  PROFILE_HAS_DATA: 'В профиле есть данные — подтвердите удаление',
  BACKUP_CORRUPTED: 'Файл резервной копии повреждён',
  BACKUP_VERSION_MISMATCH: 'Версия резервной копии несовместима',
  BACKUP_RESTORE_FAILED: 'Не удалось восстановить данные, изменения отменены',
  PHOTO_TOO_LARGE: 'Фотография слишком большая',
  STORAGE_FULL: 'Недостаточно места на устройстве',
  SHOWCASE_INVALID: 'Ссылка или код заявки повреждены',
  INTERNAL: 'Неожиданная ошибка, попробуйте ещё раз',
};
