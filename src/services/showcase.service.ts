import type { Cents, Id, MilliQty, Result } from '@/domain/types';
import { fail, ok } from '@/domain/types';
import { mulRatioCents } from '@/domain/money';
import { normalizeWeightMilli } from '@/domain/quantity';
import { buildShowcaseCatalog, calcConstructorPrice } from './cake.service';
import { getSettings } from './settings.service';
import { createClient, listClients } from './client.service';
import { createOrder } from './order.service';

/**
 * ShowcaseService — конструктор торта для заказчика без сервера.
 *
 * Каталог передаётся в ссылке (код POSC1), заявка возвращается кодом (POSR1).
 * Никаких сетевых запросов: клиент открывает ссылку, собирает торт и присылает код,
 * кондитер вставляет код — и получает готовый заказ.
 */

const CATALOG_PREFIX = 'POSC1.';
const REQUEST_PREFIX = 'POSR1.';
const MAX_CODE_LENGTH = 12_000;

export interface ShowcaseOption {
  id: Id;
  name: string;
  priceAdjustCents: Cents;
  isRequired: boolean;
  allowsMultiple: boolean;
}

export interface ShowcaseCake {
  id: Id;
  name: string;
  description: string;
  pricePerKgCents: Cents;
  minWeightMilli: MilliQty;
  stepWeightMilli: MilliQty;
  maxWeightMilli: MilliQty;
  fillings: ShowcaseOption[];
  decorations: ShowcaseOption[];
}

export interface ShowcaseCatalog {
  v: 1;
  brandName: string;
  createdAt: number;
  cakes: ShowcaseCake[];
}

export interface ShowcaseRequest {
  v: 1;
  cakeId: Id;
  weightMilli: MilliQty;
  fillingIds: Id[];
  decorationIds: Id[];
  inscription: string;
  clientName: string;
  clientPhone: string;
  deliverAt: number | null;
  comment: string;
  createdAt: number;
}

/* ------------------------------ кодирование ----------------------------- */

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(code: string): string {
  const normalized = code.replace(/-/g, '+').replace(/_/g, '/');
  const padding = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + padding);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function encodeCatalog(catalog: ShowcaseCatalog): string {
  return `${CATALOG_PREFIX}${toBase64Url(JSON.stringify(catalog))}`;
}

export function decodeCatalog(code: string): Result<ShowcaseCatalog> {
  const raw = code.trim();
  if (!raw.startsWith(CATALOG_PREFIX)) return fail('SHOWCASE_INVALID', 'Это не код каталога');
  if (raw.length > MAX_CODE_LENGTH) return fail('SHOWCASE_INVALID', 'Код каталога слишком длинный');
  try {
    const parsed = JSON.parse(fromBase64Url(raw.slice(CATALOG_PREFIX.length))) as ShowcaseCatalog;
    if (parsed.v !== 1 || !Array.isArray(parsed.cakes)) return fail('SHOWCASE_INVALID', 'Код каталога повреждён');
    return ok(parsed);
  } catch {
    return fail('SHOWCASE_INVALID', 'Код каталога повреждён');
  }
}

export function encodeRequest(request: ShowcaseRequest): string {
  return `${REQUEST_PREFIX}${toBase64Url(JSON.stringify(request))}`;
}

export function decodeRequest(code: string): Result<ShowcaseRequest> {
  const raw = code.trim();
  if (!raw.startsWith(REQUEST_PREFIX)) return fail('SHOWCASE_INVALID', 'Это не код заявки');
  if (raw.length > MAX_CODE_LENGTH) return fail('SHOWCASE_INVALID', 'Код заявки слишком длинный');
  try {
    const parsed = JSON.parse(fromBase64Url(raw.slice(REQUEST_PREFIX.length))) as ShowcaseRequest;
    if (parsed.v !== 1 || !parsed.cakeId || !(parsed.weightMilli > 0)) {
      return fail('SHOWCASE_INVALID', 'Код заявки повреждён');
    }
    return ok(parsed);
  } catch {
    return fail('SHOWCASE_INVALID', 'Код заявки повреждён');
  }
}

/** Ссылка для заказчика: приложение + код каталога в адресе. */
export function buildShareLink(catalogCode: string, origin: string, pathname: string): string {
  const base = `${origin}${pathname}`.replace(/\/index\.html$/, '/');
  return `${base}#/showcase?c=${encodeURIComponent(catalogCode)}`;
}

/* -------------------------------- каталог ------------------------------- */

export async function buildCatalog(profileId: Id): Promise<Result<ShowcaseCatalog>> {
  const settings = await getSettings(profileId);
  const catalog = await buildShowcaseCatalog(profileId);
  if (!catalog.ok) return catalog;

  return ok({
    v: 1,
    brandName: settings.brandName,
    createdAt: Date.now(),
    cakes: catalog.data.map((cake) => ({
      id: cake.id,
      name: cake.name,
      description: cake.description,
      pricePerKgCents: cake.pricePerKgCents,
      minWeightMilli: cake.minWeightMilli,
      stepWeightMilli: cake.stepWeightMilli,
      maxWeightMilli: cake.maxWeightMilli,
      fillings: cake.variants.fillings.map((filling) => ({
        id: filling.id,
        name: filling.name,
        priceAdjustCents: filling.priceAdjustCents,
        isRequired: filling.isRequired,
        allowsMultiple: filling.allowsMultiple,
      })),
      decorations: cake.variants.decorations.map((decoration) => ({
        id: decoration.id,
        name: decoration.name,
        priceAdjustCents: decoration.priceAdjustCents,
        isRequired: decoration.isRequired,
        allowsMultiple: decoration.allowsMultiple,
      })),
    })),
  });
}

/* -------------------------------- расчёт -------------------------------- */

export interface ShowcasePrice {
  priceCents: Cents;
  weightMilli: MilliQty;
  warnings: string[];
}

/** Цена по каталогу из ссылки — без обращения к базе кондитера. */
export function priceRequest(catalog: ShowcaseCatalog, request: ShowcaseRequest): Result<ShowcasePrice> {
  const cake = catalog.cakes.find((item) => item.id === request.cakeId);
  if (!cake) return fail('SHOWCASE_INVALID', 'Торт из заявки недоступен');

  const weightMilli = normalizeWeightMilli(request.weightMilli, {
    minMilli: cake.minWeightMilli,
    stepMilli: cake.stepWeightMilli,
    maxMilli: cake.maxWeightMilli,
  });

  const warnings: string[] = [];
  const fillings = new Set(request.fillingIds);
  for (const filling of cake.fillings) {
    if (filling.isRequired && !fillings.has(filling.id)) {
      fillings.add(filling.id);
      warnings.push(`Начинка «${filling.name}» обязательна`);
    }
  }

  const decorations = new Set(request.decorationIds);
  for (const decoration of cake.decorations) {
    if (decoration.isRequired && !decorations.has(decoration.id)) {
      decorations.add(decoration.id);
      warnings.push(`Декор «${decoration.name}» обязателен`);
    }
  }

  let extras = 0;
  for (const filling of cake.fillings) if (fillings.has(filling.id)) extras += filling.priceAdjustCents;
  for (const decoration of cake.decorations) if (decorations.has(decoration.id)) extras += decoration.priceAdjustCents;

  return ok({
    priceCents: mulRatioCents(cake.pricePerKgCents, weightMilli, 1_000_000) + extras,
    weightMilli,
    warnings,
  });
}

/* -------------------------------- импорт -------------------------------- */

export interface ImportResult {
  orderId: Id;
  clientId: Id | null;
  code: string;
}

/** Кондитер вставляет код заявки — создаётся клиент и заказ. */
export async function importRequest(profileId: Id, code: string): Promise<Result<ImportResult>> {
  const decoded = decodeRequest(code);
  if (!decoded.ok) return fail(decoded.code, decoded.message);
  const request = decoded.data;

  let clientId: Id | null = null;
  if (request.clientName.trim()) {
    const existing = await listClients(profileId, request.clientName.trim());
    const match = existing.find(
      (client) =>
        client.name.toLowerCase() === request.clientName.trim().toLowerCase() ||
        (request.clientPhone !== '' && client.phone === request.clientPhone),
    );

    if (match) {
      clientId = match.id;
    } else {
      const created = await createClient(profileId, {
        name: request.clientName.trim(),
        phone: request.clientPhone,
        messenger: 'none',
      });
      if (!created.ok) return fail(created.code, created.message);
      clientId = created.data.id;
    }
  }

  const created = await createOrder(profileId, {
    clientId,
    deliverAt: request.deliverAt ?? Date.now() + 2 * 86_400_000,
    channel: 'showcase',
    note: [request.comment, request.inscription ? `Надпись: ${request.inscription}` : ''].filter(Boolean).join(' · '),
    items: [
      {
        cakeId: request.cakeId,
        weightMilli: request.weightMilli,
        design: {
          fillingIds: request.fillingIds,
          decorationIds: request.decorationIds,
          inscription: request.inscription,
        },
      },
    ],
  });

  if (!created.ok) return fail(created.code, created.message, created.details);
  return ok({ orderId: created.data.id, clientId, code });
}

/** Проверка заявки без создания заказа (для предпросмотра у кондитера). */
export async function previewRequest(
  profileId: Id,
  code: string,
): Promise<Result<{ priceCents: Cents; weightMilli: MilliQty; warnings: string[]; request: ShowcaseRequest }>> {
  const decoded = decodeRequest(code);
  if (!decoded.ok) return fail(decoded.code, decoded.message);
  const request = decoded.data;

  const priced = await calcConstructorPrice(profileId, {
    cakeId: request.cakeId,
    weightMilli: request.weightMilli,
    fillingIds: request.fillingIds,
    decorationIds: request.decorationIds,
  });
  if (!priced.ok) return fail(priced.code, priced.message);

  return ok({
    priceCents: priced.data.priceCents,
    weightMilli: priced.data.weightMilli,
    warnings: priced.data.warnings,
    request,
  });
}
