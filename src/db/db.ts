import Dexie, { type Table } from 'dexie';
import type {
  BackupMetadata,
  BackupSnapshot,
  Cake,
  CakeComponent,
  Category,
  ChangeLogEntry,
  Client,
  Decoration,
  Expense,
  Filling,
  InventoryMovement,
  Media,
  MetaRecord,
  OperationRecord,
  Order,
  OrderItem,
  OrderMaterial,
  OrderPhoto,
  Payment,
  PriceHistory,
  Product,
  Purchase,
  PurchaseItem,
  Recipe,
  RecipeItem,
  SemiFinishedProduct,
  Settings,
  Supplier,
  UserProfile,
} from '@/domain/types';

/** Текущая версия схемы. Увеличивается вместе с db.version(N). */
export const SCHEMA_VERSION = 2;

export const DB_NAME = 'pastry-os';

/**
 * Единая локальная база. Все пользовательские таблицы содержат profileId
 * и проиндексированы по нему — изоляция профилей обеспечивается репозиториями.
 */
export class PastryDb extends Dexie {
  profiles!: Table<UserProfile, string>;
  settings!: Table<Settings, string>;
  categories!: Table<Category, string>;
  products!: Table<Product, string>;
  suppliers!: Table<Supplier, string>;
  purchases!: Table<Purchase, string>;
  purchaseItems!: Table<PurchaseItem, string>;
  inventoryMovements!: Table<InventoryMovement, string>;
  recipes!: Table<Recipe, string>;
  recipeItems!: Table<RecipeItem, string>;
  semiFinishedProducts!: Table<SemiFinishedProduct, string>;
  fillings!: Table<Filling, string>;
  decorations!: Table<Decoration, string>;
  cakes!: Table<Cake, string>;
  cakeComponents!: Table<CakeComponent, string>;
  clients!: Table<Client, string>;
  orders!: Table<Order, string>;
  orderItems!: Table<OrderItem, string>;
  orderMaterials!: Table<OrderMaterial, string>;
  orderPhotos!: Table<OrderPhoto, string>;
  payments!: Table<Payment, string>;
  expenses!: Table<Expense, string>;
  priceHistory!: Table<PriceHistory, string>;
  backupMetadata!: Table<BackupMetadata, string>;
  backupSnapshots!: Table<BackupSnapshot, string>;
  media!: Table<Media, string>;
  operations!: Table<OperationRecord, string>;
  changeLog!: Table<ChangeLogEntry, string>;
  meta!: Table<MetaRecord, string>;

  constructor(name: string = DB_NAME) {
    super(name);

    this.version(1).stores({
      profiles: 'id, &name, deletedAt',
      settings: 'id, &profileId',
      categories: 'id, profileId, [profileId+name], [profileId+sortOrder]',
      products:
        'id, profileId, [profileId+name], [profileId+categoryId], [profileId+supplierId], [profileId+isArchived], [profileId+minQtyMilli]',
      suppliers: 'id, profileId, [profileId+name]',
      purchases: 'id, profileId, [profileId+purchasedAt], [profileId+supplierId], [profileId+status]',
      purchaseItems: 'id, profileId, [profileId+purchaseId], [profileId+productId]',
      inventoryMovements:
        'id, profileId, &[profileId+idempotencyKey], [profileId+productId+createdAt], [profileId+refType+refId], [profileId+type], createdAt',
      recipes: 'id, profileId, [profileId+name], [profileId+kind], [profileId+isArchived]',
      recipeItems: 'id, profileId, [profileId+recipeId], [profileId+itemType+refId]',
      semiFinishedProducts: 'id, profileId, &[profileId+recipeId], [profileId+name]',
      fillings: 'id, profileId, &[profileId+recipeId], [profileId+isActive]',
      decorations: 'id, profileId, [profileId+recipeId], [profileId+type]',
      cakes: 'id, profileId, [profileId+name], [profileId+isActive]',
      cakeComponents: 'id, profileId, [profileId+cakeId], [profileId+componentType]',
      clients: 'id, profileId, [profileId+name], [profileId+phone]',
      orders:
        'id, profileId, &[profileId+idempotencyKey], [profileId+deliverAt], [profileId+status], [profileId+clientId], [profileId+completedAt]',
      orderItems: 'id, profileId, [profileId+orderId]',
      orderMaterials: 'id, profileId, [profileId+orderId], [profileId+productId]',
      orderPhotos: 'id, profileId, [profileId+orderId]',
      payments: 'id, profileId, &[profileId+idempotencyKey], [profileId+orderId], [profileId+paidAt]',
      expenses: 'id, profileId, [profileId+spentAt], [profileId+category]',
      priceHistory: 'id, profileId, [profileId+entityType+entityId], [profileId+changedAt]',
      backupMetadata: 'id, profileId, [profileId+createdAt]',
      media: 'id, profileId, [profileId+createdAt]',
      operations: 'key, profileId, [profileId+status], [profileId+createdAt]',
      changeLog: 'id, profileId, [profileId+at], [profileId+table+rowId]',
      meta: 'key',
    });

    // v2: автоматические снимки перед обновлением приложения (данные не удаляются)
    this.version(2).stores({
      backupSnapshots: 'id, profileId, [profileId+createdAt]',
    });
  }
}

/** Таблицы, где хранятся данные профиля (используется в бэкапах и удалении профиля). */
export const PROFILE_TABLES = [
  'settings',
  'categories',
  'products',
  'suppliers',
  'purchases',
  'purchaseItems',
  'inventoryMovements',
  'recipes',
  'recipeItems',
  'semiFinishedProducts',
  'fillings',
  'decorations',
  'cakes',
  'cakeComponents',
  'clients',
  'orders',
  'orderItems',
  'orderMaterials',
  'orderPhotos',
  'payments',
  'expenses',
  'priceHistory',
  'backupMetadata',
  'media',
  'operations',
  'changeLog',
] as const;

export const db = new PastryDb();

/** Открывает базу и фиксирует версию приложения в meta. */
export async function openDatabase(instance: PastryDb = db): Promise<PastryDb> {
  await instance.open();
  const existing = await instance.meta.get('schema');
  if (!existing) {
    await instance.meta.put({
      key: 'schema',
      schemaVersion: SCHEMA_VERSION,
      appVersion: '0.1.0',
      installedAt: Date.now(),
    });
  }
  return instance;
}
