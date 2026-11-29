# Pastry OS — ER-диаграмма и модель данных (Этап 1)

Версия: 1.0 · Статус: на согласовании

Все таблицы, кроме `Meta`, содержат `profileId` и проиндексированы по нему.
Кроме составных индексов, в каждой таблице есть **самостоятельный индекс `profileId`** —
IndexedDB не умеет частично применять составной ключ, поэтому выборка «все записи профиля»
должна идти по отдельному индексу, а не полным сканом.

Общие поля сущностей: `id: string` (uuid), `profileId: string`, `createdAt: number`,
`updatedAt: number`, `rev: number`, `deletedAt: number | null`.

## 1. ER-диаграмма

```mermaid
erDiagram
  UserProfiles ||--o{ Settings : has
  UserProfiles ||--o{ Categories : has
  UserProfiles ||--o{ Products : has
  UserProfiles ||--o{ Suppliers : has
  UserProfiles ||--o{ Purchases : has
  UserProfiles ||--o{ Recipes : has
  UserProfiles ||--o{ Cakes : has
  UserProfiles ||--o{ Clients : has
  UserProfiles ||--o{ Orders : has
  UserProfiles ||--o{ Expenses : has
  UserProfiles ||--o{ PriceHistory : has
  UserProfiles ||--o{ BackupMetadata : has

  Categories ||--o{ Products : classifies
  Suppliers ||--o{ Products : "primary supplier"
  Suppliers ||--o{ Purchases : fulfils
  Purchases ||--|{ PurchaseItems : contains
  Products ||--o{ PurchaseItems : "bought as"
  Products ||--o{ InventoryMovements : ledger
  Products ||--o{ RecipeItems : "leaf ingredient"
  Products ||--o{ PriceHistory : "price changes"
  Products ||--o{ OrderMaterials : "allocated"

  Recipes ||--|{ RecipeItems : "composed of"
  Recipes ||--o{ RecipeItems : "used as component"
  Recipes ||--o| SemiFinishedProducts : "produced as"
  Recipes ||--o| Fillings : "is filling"
  Recipes ||--o| Decorations : "is decoration"
  Recipes ||--o{ Cakes : "base recipe"
  Recipes ||--o{ PriceHistory : "price changes"

  Cakes ||--|{ CakeComponents : includes
  Fillings ||--o{ CakeComponents : "offered as"
  Decorations ||--o{ CakeComponents : "offered as"
  Recipes ||--o{ CakeComponents : "biscuit layer"

  Clients ||--o{ Orders : places
  Orders ||--|{ OrderItems : contains
  Orders ||--o{ OrderPhotos : has
  Orders ||--o{ OrderMaterials : "consumes"
  Orders ||--o{ Payments : "paid by"
  CakeComponents ||--o{ OrderItems : "selected in"
  Cakes ||--o{ OrderItems : "ordered as"

  Purchases ||--o{ Expenses : "surcharges"

  UserProfiles {
    string id PK
    string name
    string role "owner | assistant"
    string pinHash "PBKDF2, nullable"
    string pinSalt
    string color
    string emoji
    number createdAt
    number deletedAt
  }
  Settings {
    string id PK
    string profileId FK
    string brandName
    string currency "RUB"
    string locale "ru-RU"
    string theme "system | light | dark"
    number defaultMarkupBp "basis points"
    number laborRatePerHourCents
    boolean deductOnConfirm
    boolean laborScalesWithWeight
    number backupReminderDays
    string constructorBaseUrl
  }
  Categories {
    string id PK
    string profileId FK
    string name
    string color
    number sortOrder
  }
  Products {
    string id PK
    string profileId FK
    string categoryId FK
    string supplierId FK
    string name
    string sku
    string kind "raw | packaging | semi | other"
    string baseUnit "g | ml | pcs"
    number qtyMilli "cached on-hand"
    number reservedMilli
    number avgCostPer1000Cents
    number lastPurchasePricePer1000Cents
    number minQtyMilli "par level"
    number packSizeMilli "package capacity"
    number densityGPerMl "nullable"
    string allergens
    number shelfLifeDays
    boolean isArchived
  }
  Suppliers {
    string id PK
    string profileId FK
    string name
    string phone
    string address
    string notes
    number leadTimeDays
    boolean isArchived
  }
  Purchases {
    string id PK
    string profileId FK
    string supplierId FK
    string number
    number purchasedAt
    number totalCents
    number paidCents
    string paymentMethod "cash | card | transfer | sbp"
    string note
    string status "draft | received | cancelled"
  }
  PurchaseItems {
    string id PK
    string profileId FK
    string purchaseId FK
    string productId FK
    number qtyMilli
    number packCount "nullable, for display"
    number pricePer1000Cents
    number totalCents
    number lossPercent
  }
  InventoryMovements {
    string id PK
    string profileId FK
    string productId FK
    string type "purchase_in | order_out | order_return | write_off | adjust_in | adjust_out | production_in | production_out | transfer"
    number qtyDeltaMilli "signed"
    number qtyBefore
    number qtyAfter
    number unitCostPer1000Cents "snapshot"
    number valueCents
    string refType "order | purchase | manual | production"
    string refId
    string idempotencyKey UK
    string note
    number createdAt
  }
  Recipes {
    string id PK
    string profileId FK
    string name
    string kind "cake | biscuit | filling | decoration | semi | cream | other"
    number outputWeightG
    number portions
    string baseUnit "g | ml | pcs"
    number laborMinutes
    number lossPercent
    string instructions
    string photoId
    boolean isArchived
    number currentVersion
  }
  RecipeItems {
    string id PK
    string profileId FK
    string recipeId FK
    string itemType "product | recipe"
    string refId FK
    number qtyMilli
    string unit "g | ml | pcs"
    number lossPercent
    boolean isOptional
    number sortOrder
    string note
  }
  SemiFinishedProducts {
    string id PK
    string profileId FK
    string recipeId FK "unique"
    string name
    number qtyMilli "current stock of semi"
    number batchWeightG
    number shelfLifeHours
    string storageTemp
    number costPer1000Cents
  }
  Fillings {
    string id PK
    string profileId FK
    string recipeId FK "unique"
    string name
    string flavorProfile
    string photoId
    number pricePerKgCents
    boolean isActive
    number sortOrder
  }
  Decorations {
    string id PK
    string profileId FK
    string recipeId FK
    string name
    string type "inscription | flowers | figures | drip | print | other"
    string costMode "per_item | per_kg"
    number priceCents
    number weightG
    string photoId
    boolean isActive
  }
  Cakes {
    string id PK
    string profileId FK
    string recipeId FK
    string name
    string description
    string photoId
    number basePricePerKgCents
    number minWeightG
    number stepWeightG
    number maxWeightG
    number tiers
    boolean isActive
    number sortOrder
  }
  CakeComponents {
    string id PK
    string profileId FK
    string cakeId FK
    string componentType "biscuit | filling | decoration"
    string refId "Recipe | Filling | Decoration id"
    boolean isRequired
    boolean allowsMultiple
    number priceAdjustCents
    number weightSharePercent "nullable"
    number sortOrder
  }
  Clients {
    string id PK
    string profileId FK
    string name
    string phone
    string messenger "telegram | whatsapp | vk | instagram | none"
    string messengerHandle
    number birthday
    string notes
    number ordersCount
    number totalSpentCents
    number firstOrderAt
    string tags
  }
  Orders {
    string id PK
    string profileId FK
    string clientId FK
    string number
    string status "draft | confirmed | in_progress | ready | delivered | completed | cancelled"
    string channel "manual | showcase | vk | instagram | phone"
    number weightG
    number priceCents
    number discountCents
    number costCents
    number laborCents
    number packagingCents
    number paidCents
    number dueCents
    number marginBp
    number deliverAt
    number completedAt
    number cancelledAt
    string cancelReason
    string note
    string costSnapshot "JSON"
    string statusHistory "JSON"
    string idempotencyKey UK
  }
  OrderItems {
    string id PK
    string profileId FK
    string orderId FK
    string itemType "cake | custom"
    string cakeId FK
    string recipeId FK
    number weightG
    number qty
    number unitPriceCents
    number costCents
    string designJson "layers, fillings, decor, inscription"
    string snapshotJson "scaled composition + prices"
  }
  OrderMaterials {
    string id PK
    string profileId FK
    string orderId FK
    string productId FK
    number plannedMilli
    number consumedMilli
    number returnedMilli
    number costPer1000Cents
  }
  OrderPhotos {
    string id PK
    string profileId FK
    string orderId FK
    string mediaId FK
    string kind "reference | result"
    string caption
    number createdAt
  }
  Payments {
    string id PK
    string profileId FK
    string orderId FK
    number amountCents
    string kind "prepayment | final | refund"
    string method "cash | card | transfer | sbp"
    number paidAt
    string note
    string idempotencyKey UK
  }
  Expenses {
    string id PK
    string profileId FK
    string category "rent | utilities | packaging | delivery | advertising | equipment | taxes | other"
    number amountCents
    number spentAt
    string note
    string purchaseId FK "nullable, surcharges only"
  }
  PriceHistory {
    string id PK
    string profileId FK
    string entityType "product | recipe | cake"
    string entityId
    number oldPer1000Cents
    number newPer1000Cents
    string reason "purchase | manual | import"
    string refId
    number changedAt
  }
  BackupMetadata {
    string id PK
    string profileId FK
    string format "pastryos.backup.v1"
    number schemaVersion
    number sizeBytes
    string checksum
    string countsJson
    string fileName
    number createdAt
    string kind "manual | auto_pre_migration | auto_daily"
  }
  Media {
    string id PK
    string profileId FK
    blob "Blob"
    string mime
    number width
    number height
    number sizeBytes
    string thumbBlobId
    number createdAt
  }
  Operations {
    string key PK "idempotencyKey"
    string profileId FK
    string type
    string status "pending | done | failed"
    string resultRef
    number createdAt
    number finishedAt
  }
  ChangeLog {
    string id PK
    string profileId FK
    string table
    string rowId
    string op "create | update | delete"
    number rev
    number at
  }
  Meta {
    string key PK
    number schemaVersion
    string appVersion
    number installedAt
  }
```

## 2. Индексы Dexie (обязательные)

| Таблица | Индексы |
|---|---|
| profiles | `id, &name, [deletedAt]` |
| settings | `id, &profileId` |
| categories | `id, [profileId+name], [profileId+sortOrder]` |
| products | `id, [profileId+name], [profileId+categoryId], [profileId+supplierId], [profileId+isArchived], [profileId+minQtyMilli]` |
| suppliers | `id, [profileId+name]` |
| purchases | `id, [profileId+purchasedAt], [profileId+supplierId], [profileId+status]` |
| purchaseItems | `id, [profileId+purchaseId], [profileId+productId]` |
| inventoryMovements | `id, &[profileId+idempotencyKey], [profileId+productId+createdAt], [profileId+refType+refId], [profileId+type]` |
| recipes | `id, [profileId+name], [profileId+kind], [profileId+isArchived]` |
| recipeItems | `id, [profileId+recipeId], [profileId+itemType+refId]` |
| semiFinishedProducts | `id, &[profileId+recipeId]` |
| fillings | `id, &[profileId+recipeId], [profileId+isActive]` |
| decorations | `id, [profileId+recipeId], [profileId+type]` |
| cakes | `id, [profileId+name], [profileId+isActive]` |
| cakeComponents | `id, [profileId+cakeId], [profileId+componentType]` |
| clients | `id, [profileId+name], [profileId+phone]` |
| orders | `id, &[profileId+idempotencyKey], [profileId+deliverAt], [profileId+status], [profileId+clientId], [profileId+completedAt]` |
| orderItems | `id, [profileId+orderId]` |
| orderMaterials | `id, [profileId+orderId], [profileId+productId]` |
| orderPhotos | `id, [profileId+orderId]` |
| payments | `id, &[profileId+idempotencyKey], [profileId+orderId], [profileId+paidAt]` |
| expenses | `id, [profileId+spentAt], [profileId+category]` |
| priceHistory | `id, [profileId+entityType+entityId], [profileId+changedAt]` |
| backupMetadata | `id, [profileId+createdAt]` |
| media | `id, [profileId+createdAt]` |
| operations | `key, [profileId+status], [profileId+createdAt]` |
| changeLog | `id, [profileId+at], [profileId+table+rowId]` |
| meta | `key` |

## 3. Правила целостности

1. **Изоляция**: ни одна выборка не выполняется без `profileId`; межпрофильные ссылки запрещены
   (проверка в `IntegrityService`).
2. **Ссылочная целостность**: `cascade` для `PurchaseItems`, `RecipeItems`, `OrderItems`,
   `OrderMaterials`, `OrderPhotos`, `Payments` (удаляются вместе с родителем);
   `restrict` для `Products`, на которые ссылаются рецепты и заказы (архивирование вместо удаления).
3. **Журнал неизменяем**: `InventoryMovements` не обновляется и не удаляется (только компенсирующие
   движения). Исключение — удаление профиля (каскад).
4. **Сумма остатка** должна совпадать с суммой журнала: проверка в `IntegrityService.checkStock()`.
5. **Заказ** не может ссылаться на архивный рецепт при создании (кроме пересоздания из снимка).
6. **Снимки** (`Orders.costSnapshot`, `OrderItems.snapshotJson`) — JSON строкой, схема версионируется
   внутри (`{v:1, ...}`), для обратной совместимости при чтении старых заказов.
7. **Уникальность номера** заказа — `[profileId+number]` генерируется `OrderService` (год + счётчик)
   с проверкой коллизий внутри транзакции.

## 4. Служебные таблицы (сверх 22 обязательных)

| Таблица | Зачем |
|---|---|
| `Media` | Blob-фото отдельно от сущностей: бэкап, сжатие, превью, ленивая загрузка |
| `OrderMaterials` | Пофакторный расход по заказу → корректная дельта при изменении веса и возврат «только неиспользованного» |
| `Operations` | Идемпотентность операций (двойной тап, ретраи) |
| `ChangeLog` | Очередь изменений для будущей синхронизации |
| `Meta` | Версия схемы/приложения, служебные флаги (единственная таблица без `profileId`) |
