# Pastry OS — Сервисы и контракты (Этап 1)

Версия: 1.0 · Статус: на согласовании

Сервисы — единственная точка записи. Все методы возвращают `Result<T>`:

```ts
export type Ok<T>  = { ok: true; data: T };
export type Err    = { ok: false; code: ErrorCode; message: string; details?: unknown };
export type Result<T> = Ok<T> | Err;

export type ErrorCode =
  | 'VALIDATION' | 'NOT_FOUND' | 'DUPLICATE' | 'IMMUTABLE'
  | 'RECIPE_CYCLE' | 'RECIPE_TOO_DEEP' | 'UNIT_INCOMPATIBLE' | 'ZERO_OUTPUT'
  | 'INSUFFICIENT_STOCK' | 'STOCK_CONFLICT' | 'IDEMPOTENT_REPLAY'
  | 'INVALID_TRANSITION' | 'ORDER_LOCKED' | 'PROFILE_MISMATCH' | 'PIN_REQUIRED'
  | 'PROFILE_HAS_DATA' | 'BACKUP_CORRUPTED' | 'BACKUP_VERSION_MISMATCH'
  | 'BACKUP_RESTORE_FAILED' | 'PHOTO_TOO_LARGE' | 'STORAGE_FULL'
  | 'SHOWCASE_INVALID' | 'INTERNAL';
```

Общие правила:
1. Любая запись — в `db.transaction('rw', [явный список таблиц], fn)`.
2. `idempotencyKey` обязателен для всех «дорогих» мутаций (заказ, закупка, оплата,
   списание, отмена, импорт). Повтор → вернуть сохранённый результат (`IDEMPOTENT_REPLAY`
   только если операция помечена `failed`).
3. Каждая мутация пишет `ChangeLog` (для будущей синхронизации) и обновляет `rev`, `updatedAt`.
4. Все `profileId` берутся из `session.store`, проверяются на соответствие сущности
   (`PROFILE_MISMATCH` при попытке достать чужую запись).

---

## 1. ProfileService

```ts
list(): Promise<Result<UserProfile[]>>;
create(input: {name: string; role: 'owner'|'assistant'; color: string; emoji: string; pin?: string}): Promise<Result<UserProfile>>;
unlock(profileId: string, pin: string): Promise<Result<{sessionToken: string}>>; // PBKDF2-проверка
setPin(profileId: string, pin: string): Promise<Result<void>>;                   // хеш+соль, ключ не хранится
switchTo(profileId: string): Promise<Result<void>>;                             // сброс сторов + live-queries
remove(profileId: string, opts: {hard: boolean}): Promise<Result<void>>;        // hard → каскад в одной txn
exportProfileSummary(profileId: string): Promise<Result<ProfileSummary>>;
```

Инварианты: имя профиля уникально (`&name`), нельзя удалить последний профиль,
`PROFILE_HAS_DATA` при попытке удалить профиль с заказами без `{hard:true}`.

## 2. SettingsService

```ts
get(): Promise<Result<Settings>>;                 // создаёт дефолтные при отсутствии
update(patch: Partial<SettingsInput>): Promise<Result<Settings>>;
```

Дефолты: `currency: 'RUB'`, `locale: 'ru-RU'`, `theme: 'system'`, `defaultMarkupBp: 22000` (220 %),
`laborRatePerHourCents: 60000`, `deductOnConfirm: true`, `laborScalesWithWeight: true`,
`backupReminderDays: 14`.

## 3. UnitConversionService (чистые функции в `domain/units.ts`)

```ts
type Unit = 'mg'|'g'|'kg'|'ml'|'l'|'pcs'|'pack';
type Dimension = 'mass'|'volume'|'count';

dimensionOf(u: Unit): Dimension;
toBase(u: Unit, value: number): number;                     // → милли-единицы базовые (mg/µl/pcs*1000)
fromBase(base: Unit, valueMilli: number): number;
convert(value: number, from: Unit, to: Unit, opts?: {densityGPerMl?: number}): Result<number>;
factorForProduct(product: Product, u: Unit): Result<number>; // учитывает packSizeMilli + density
```

Правила: нельзя `g → ml` без `densityGPerMl` (`UNIT_INCOMPATIBLE`); `pack` допустим только для
продукта с заданным `packSizeMilli`; `pcs ↔ g` только при заданном `unitWeightMilli` (вес штуки).

## 4. InventoryService — единственный писатель склада

```ts
// внутренний примитив, только внутри транзакции
applyMovement(tx: Tx, m: {
  productId: string; type: MovementType; qtyDeltaMilli: number;
  unitCostPer1000Cents: number; refType: RefType; refId: string;
  idempotencyKey: string; note?: string; allowNegative?: boolean;
}): Promise<Result<InventoryMovement>>;

writeOff(input: {productId: string; qtyMilli: number; reason: WriteOffReason; note?: string}, idem: string): Promise<Result<InventoryMovement>>;
adjust(input: {productId: string; newQtyMilli: number; reason: string}, idem: string): Promise<Result<InventoryMovement>>; // считает дельту сам
checkAvailability(req: Map<string, number /*qtyMilli*/>): Promise<Result<DeficitReport>>;
listMovements(q: {productId?: string; type?: MovementType; from?: number; to?: number; limit?: number}): Promise<Result<InventoryMovement[]>>;
stockValue(): Promise<Result<{costCents: number; retailCents: number; itemsBelowPar: number}>>;
```

```ts
type DeficitReport = {
  ok: boolean;
  lines: Array<{productId: string; name: string; needMilli: number; availableMilli: number;
                shortageMilli: number; unit: Unit; shortageCostCents: number; suggestedSupplierId?: string}>;
  totalShortageCostCents: number;
};
```

Гарантии:
- `qtyBefore + delta === qtyAfter` всегда; при отрицательном остатке и `allowNegative !== true`
  операция отклоняется `INSUFFICIENT_STOCK`.
- Уникальный индекс `[profileId+idempotencyKey]` — повторное движение с тем же ключом не проходит.
- Журнал append-only: обновление/удаление запрещено (`IMMUTABLE`).

## 5. PurchaseService

```ts
preview(input: PurchaseDraft): Promise<Result<{lines: PurchaseLine[]; totalCents: number; avgCostChanges: AvgChange[]}>>;
create(input: PurchaseDraft, idem: string): Promise<Result<Purchase>>;
update(purchaseId: string, input: PurchaseDraft, idem: string): Promise<Result<Purchase>>;  // дельта движений
cancel(purchaseId: string, idem: string): Promise<Result<Purchase>>;                         // обратные движения
```

Транзакция `create`: `purchases, purchaseItems, products, inventoryMovements, priceHistory, operations, changeLog`
1. Валидация строк (`qtyMilli > 0`, `pricePer1000Cents ≥ 0`).
2. Для каждого продукта — `purchase_in` на `qtyMilli` с ценой строки.
3. Пересчёт `avgCostPer1000Cents` (скользящая средняя) + запись `PriceHistory` при изменении > 0.
4. `Purchases.totalCents = Σ lines`, `paidCents` ≤ `totalCents`.
5. Идемпотентность по `idem`.

## 6. RecipeService

```ts
create(input: RecipeInput, idem: string): Promise<Result<Recipe>>;
update(recipeId: string, patch: RecipePatch, idem: string): Promise<Result<Recipe>>;
addItem(recipeId: string, item: RecipeItemInput, idem: string): Promise<Result<RecipeItem>>;
updateItem(itemId: string, patch: RecipeItemPatch, idem: string): Promise<Result<RecipeItem>>;
removeItem(itemId: string, idem: string): Promise<Result<void>>;
validate(recipeId: string): Promise<Result<{cycle?: string[]; depth: number; usesIn: Array<{id: string; name: string}>}>>;
scalePreview(recipeId: string, target: {weightG?: number; portions?: number}): Promise<Result<ScaledPreview>>;
createFromTemplate(kind: RecipeKind): Promise<Result<Recipe>>;
archive(recipeId: string): Promise<Result<void>>;           // запрещено, если есть активные заказы
```

`ScaledPreview = { scale: number; outputWeightG: number; items: Array<{name; qtyMilli; unit; costCents}>; totals: {materialsCents; laborCents; totalCents; costPerKgCents} }`.

Валидация DAG при каждом изменении `RecipeItems`: DFS с `visiting`-множеством →
`RECIPE_CYCLE` с путём цикла (`details.cyclePath`). Глубина > 12 → `RECIPE_TOO_DEEP`.
`outputWeightG > 0` обязательно (`ZERO_OUTPUT`).

## 7. CostingService (чистый домен + чтение из БД)

```ts
explode(recipeId: string, opts: {scale?: number; targetWeightG?: number; useSemiStock?: boolean}):
  Promise<Result<Explosion>>;

// Explosion = { leaves: Array<{productId; qtyMilli; unit; unitCostPer1000Cents; costCents}>;
//              nodes: Array<{recipeId; scale; qtyMilli}>; wasteCents; depth: number }

cost(explosion: Explosion, opts: {laborMinutes: number; laborRatePerHourCents: number; laborScale: number}):
  { materialsCents: number; laborCents: number; packagingCents: number; wasteCents: number; totalCents: number };

suggestPrice(costCents: number, markupBp: number): number;     // round(cost * (1 + bp/10_000))
marginBp(priceCents: number, costCents: number): number;      // 0 при price = 0
priceForWeight(cakeId: string, weightG: number): Promise<Result<{priceCents: number; costCents: number; breakdown: CostBreakdown}>>;
```

Двойной учёт исключён: `explode` агрегирует **только листья** (продукты); полуфабрикат,
взятый из запаса (`useSemiStock`), учитывается одной строкой и **не** раскладывается повторно.

## 8. CakeService (каталог и конструктор)

```ts
list(): Promise<Result<CakeWithComponents[]>>;
create/update/archive(...): Promise<Result<Cake>>;
addComponent(cakeId: string, c: ComponentInput, idem: string): Promise<Result<CakeComponent>>;
removeComponent(id: string, idem: string): Promise<Result<void>>;
buildDesignOptions(cakeId: string): Promise<Result<{biscuits: Option[]; fillings: Option[]; decorations: Option[]}>>;
calcConstructorPrice(input: {cakeId: string; weightG: number; fillingIds: string[];
  decorationIds: string[]; inscription?: string; tiers?: number}):
  Promise<Result<{priceCents: number; costCents: number; leadTimeDays: number; warnings: string[]}>>;
```

Правила: обязательные компоненты (`isRequired`) нельзя снять; при `allowsMultiple=false`
выбор только одного; вес нормализуется к `stepWeightG` вверх; наценка/скидки компонентов —
`priceAdjustCents`.

## 9. OrderService

```ts
preview(input: OrderDraft): Promise<Result<OrderPreview>>;
// OrderPreview = { items: [...]; requirements: DeficitReport; costCents; priceCents; marginBp; warnings: string[] }

create(input: OrderDraft, idem: string): Promise<Result<Order>>;
addItem(orderId: string, item: OrderItemInput, idem: string): Promise<Result<Order>>;
changeItemWeight(orderId: string, itemId: string, weightG: number, idem: string): Promise<Result<Order>>;
changeStatus(orderId: string, next: OrderStatus, idem: string, note?: string): Promise<Result<Order>>;
cancel(orderId: string, opts: {reason: string; writeOffConsumed: boolean}, idem: string): Promise<Result<Order>>;
updateDelivery(orderId: string, deliverAt: number, idem: string): Promise<Result<Order>>;
list(filter: {status?: OrderStatus[]; from?: number; to?: number; clientId?: string; q?: string}): Promise<Result<Order[]>>;
calendar(from: number, to: number): Promise<Result<CalendarDay[]>>;
recalcPricing(orderId: string): Promise<Result<Order>>;  // только для draft: пересчёт по текущим ценам
```

Транзакция `create` (таблицы: `orders, orderItems, orderMaterials, products, inventoryMovements, payments, clients, operations, changeLog`):
1. Валидация черновика (zod) + проверка клиента/рецептов.
2. `explode` каждого элемента, масштаб по весу, агрегация требований.
3. `checkAvailability` → если дефицит и `confirmDeficit = false` → `INSUFFICIENT_STOCK` с `details`.
4. Снимок расчёта: `costSnapshot` (v1), `OrderItems.snapshotJson`.
5. `orderMaterials` с `plannedMilli`.
6. Если `settings.deductOnConfirm` → `order_out` на полный расход (иначе резерв).
7. `Orders.priceCents`, `costCents`, `marginBp`, номер заказа.
8. `operations` → `done`.

`changeItemWeight`:
```
delta_i = need_i(newWeight) - planned_i(oldWeight)
delta_i > 0 → order_out   на delta_i
delta_i < 0 → order_return на |delta_i|
plannedMilli = need_i(newWeight)
```
Изменение запрещено, если заказ `delivered/completed/cancelled` (`ORDER_LOCKED`) или если
материалы уже частично потреблены и `newWeight < consumed` (`INSUFFICIENT_STOCK`).

`cancel`:
```
returned_i = planned_i - consumed_i   (только неиспользованное)
order_return на returned_i (если списание было)
StatusHistory += {from, to: 'cancelled', at, reason}
```

`changeStatus` валидируется `order-machine.ts`; при `confirmed → cancelled` и обратных
переходах — откат движений, при `ready → delivered` фиксируется `completedAt`.

## 10. FinanceService

```ts
addPayment(input: {orderId: string; amountCents: number; kind: PaymentKind; method: PaymentMethod; paidAt?: number; note?: string}, idem: string): Promise<Result<Payment>>;
refundPayment(paymentId: string, amountCents: number, idem: string): Promise<Result<Payment>>;
recordExpense(input: ExpenseInput, idem: string): Promise<Result<Expense>>;
removeExpense(id: string, idem: string): Promise<Result<void>>;
pnl(from: number, to: number): Promise<Result<PnL>>;
receivables(): Promise<Result<Array<{orderId: string; number: string; clientName: string; dueCents: number; deliverAt: number}>>>;
cashflow(from: number, to: number): Promise<Result<CashflowPoint[]>>;
topItems(from: number, to: number, limit?: number): Promise<Result<TopItem[]>>;
```

```ts
type PnL = {
  revenueCents: number;        // Σ priceCents закрытых/доставленных
  cogsCents: number;           // Σ costCents тех же заказов
  grossProfitCents: number;
  marginBp: number;
  expensesCents: number;       // только Expenses
  purchasesCents: number;      // справочно: деньги поставщикам (не расход)
  prepaymentsCents: number;
  netCashCents: number;        // payments − refunds
  receivablesCents: number;
  taxCents?: number;
  byDay: Array<{date: string; revenueCents: number; cogsCents: number; profitCents: number}>;
};
```

Правило двойного учёта: `purchasesCents` **не** входит в `expensesCents` и **не** уменьшает
`grossProfitCents`. COGS берётся из снимка заказа. Расходы с `purchaseId` допускаются только
для доплат и попадают только в `expensesCents`.

## 11. ClientService

```ts
list(q?: string): Promise<Result<ClientWithStats[]>>;
create/update(...): Promise<Result<Client>>;
remove(id: string): Promise<Result<void>>;   // при наличии заказов → архивирование
recalcStats(clientId: string): Promise<Result<void>>; // ordersCount, totalSpentCents
```

## 12. PhotoService

```ts
add(orderId: string, file: File, kind: 'reference'|'result'): Promise<Result<OrderPhoto>>;
remove(photoId: string): Promise<Result<void>>;
compress(file: File, maxSide: number, quality: number): Promise<Result<{blob: Blob; thumb: Blob; width: number; height: number}>>;
```

Ограничения: вход ≤ 8 МБ (`PHOTO_TOO_LARGE`), оригинал хранится ≤ 2048 px, превью 480 px;
EXIF вырезается (canvas-перерисовка); `Media`-blob удаляется каскадно.

## 13. BackupService

```ts
export(opts: {includePhotos: boolean; encryptPassword?: string}): Promise<Result<{blob: Blob; meta: BackupMetadata}>>;
validate(file: File): Promise<Result<BackupValidation>>;   // формат, версия, checksum, counts
import(file: File, mode: 'newProfile'|'replaceCurrent', password?: string): Promise<Result<{profileId: string; counts: Counts}>>;
autoBackupBeforeMigration(): Promise<Result<void>>;
list(): Promise<Result<BackupMetadata[]>>;
```

- Проверка checksum SHA-256 до записи; миграция бэкапа «вверх» при старой версии.
- `replaceCurrent` → автоматический предавтобэкап + полный откат при ошибке.
- Формат см. `01-ARCHITECTURE.md §13`.

## 14. IntegrityService

```ts
checkAll(): Promise<Result<IntegrityReport>>;   // остатки vs журнал, сироты, дубли, битые ссылки, media без ссылок
repairStock(): Promise<Result<{fixed: number}>>; // пересчёт qtyMilli из журнала
vacuumMedia(): Promise<Result<{removed: number; bytesFreed: number}>>;
```

`IntegrityReport = { ok: boolean; issues: Array<{kind: string; severity: 'warn'|'error'; refId: string; message: string}> }`.
Запускается при старте (быстрый режим) и по кнопке в «Настройки → О приложении».

## 15. AnalyticsService

```ts
dashboard(): Promise<Result<DashboardData>>;      // заказы сегодня/неделя, прибыль, дефицит, напоминания
salesSeries(period: 'week'|'month'|'quarter'|'year'): Promise<Result<Point[]>>;
profitByCategory(from: number, to: number): Promise<Result<Array<{name: string; valueCents: number}>>>;
```

## 16. ShowcaseService (конструктор для заказчика)

```ts
buildCatalog(profileId: string): Promise<Result<ShowcaseCatalog>>;   // только публичные поля, без цен себестоимости
encodeRequest(req: ShowcaseRequest): string;   // base64url(JSON) + префикс "POS1."
decodeRequest(code: string): Result<ShowcaseRequest>;
importRequest(code: string): Promise<Result<{orderDraft: OrderDraft}>>; // → превью заказа
buildShareLink(code: string): string;          // {origin}{base}#/showcase/result?r=CODE
```

`ShowcaseCatalog` не содержит `avgCostPer1000Cents`, поставщиков, заметок — только то, что
можно показать клиенту. Код заявки проверяется по zod-схеме (`SHOWCASE_INVALID`) и лимиту
длины (8 КБ) перед импортом.

---

## 17. Матрица транзакций (какие таблицы захватывает операция)

| Операция | Таблицы в `rw`-транзакции |
|---|---|
| `PurchaseService.create` | purchases, purchaseItems, products, inventoryMovements, priceHistory, operations, changeLog |
| `InventoryService.writeOff/adjust` | products, inventoryMovements, operations, changeLog |
| `RecipeService.*` | recipes, recipeItems, operations, changeLog |
| `OrderService.create` | orders, orderItems, orderMaterials, products, inventoryMovements, clients, operations, changeLog |
| `OrderService.changeItemWeight` | orders, orderItems, orderMaterials, products, inventoryMovements, operations, changeLog |
| `OrderService.cancel` | orders, orderMaterials, products, inventoryMovements, operations, changeLog |
| `FinanceService.addPayment` | payments, orders, operations, changeLog |
| `BackupService.import` | все таблицы профиля + profiles + operations |
| `ProfileService.remove(hard)` | все таблицы + profiles |

Правило: транзакция объявляет **все** таблицы, которые читает и пишет (иначе Dexie бросит
`NotFoundError` при апгрейде схемы) — список фиксируется в коде и тестируется.
