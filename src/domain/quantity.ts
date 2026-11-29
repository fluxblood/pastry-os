import type { MilliQty, Result, Unit } from './types';
import { fail, ok } from './types';

/** 1000 милли-единиц в одной базовой единице. */
export const MILLI = 1000;

export function toMilli(value: number): MilliQty {
  return Math.round(value * MILLI);
}

export function fromMilli(milli: MilliQty): number {
  return milli / MILLI;
}

export function mulRatioMilli(qtyMilli: MilliQty, num: number | bigint, den: number | bigint): MilliQty {
  if (den === 0) return 0;
  const bNum = BigInt(Math.trunc(Number(num)));
  const bDen = BigInt(Math.trunc(Number(den)));
  const bValue = BigInt(Math.trunc(qtyMilli));
  const scaled = bValue * bNum;
  const sign = scaled < 0n ? -1n : 1n;
  const abs = scaled < 0n ? -scaled : scaled;
  const q = abs / bDen;
  const r = abs % bDen;
  const rounded = r * 2n >= bDen ? q + 1n : q;
  return Number(sign * rounded);
}

export function sumMilli(values: readonly MilliQty[]): MilliQty {
  let total = 0;
  for (const v of values) total += v;
  return total;
}

export function clampMilli(value: MilliQty, min: MilliQty, max: MilliQty): MilliQty {
  return Math.min(Math.max(value, min), max);
}

/** Приводит вес к сетке шага (мин/шаг/макс) — используется в конструкторе торта. */
export function normalizeWeightMilli(
  weightMilli: MilliQty,
  opts: { minMilli: MilliQty; stepMilli: MilliQty; maxMilli: MilliQty },
): MilliQty {
  const step = opts.stepMilli > 0 ? opts.stepMilli : MILLI;
  const stepped = Math.ceil(weightMilli / step) * step;
  const withMin = Math.max(stepped, opts.minMilli);
  return opts.maxMilli > 0 ? Math.min(withMin, opts.maxMilli) : withMin;
}

/** «416,7 г», «1,5 кг», «250 мл», «3 шт». */
export function formatQty(qtyMilli: MilliQty, unit: Unit): string {
  const abs = Math.abs(qtyMilli);
  const sign = qtyMilli < 0 ? '−' : '';
  const withUnit = (value: string, suffix: string) => `${sign}${value} ${suffix}`;

  if (unit === 'g' || unit === 'mg' || unit === 'kg') {
    if (abs >= 1_000_000) return withUnit(formatNumber(abs / 1_000_000, bigDigits(abs)), 'кг');
    if (abs >= 1000) return withUnit(formatNumber(abs / 1000, abs % 1000 === 0 ? 0 : 1), 'г');
    return withUnit(formatNumber(abs / 1000, 2), 'г');
  }
  if (unit === 'ml' || unit === 'l') {
    if (abs >= 1_000_000) return withUnit(formatNumber(abs / 1_000_000, bigDigits(abs)), 'л');
    return withUnit(formatNumber(abs / 1000, abs % 1000 === 0 ? 0 : 1), 'мл');
  }
  if (unit === 'pack') return withUnit(formatNumber(abs / 1000, 2), 'уп');
  return withUnit(formatNumber(abs / 1000, abs % 1000 === 0 ? 0 : 1), 'шт');
}

/** Сколько знаков после запятой нужно для «крупной» единицы (кг/л). */
function bigDigits(absMilli: number): number {
  if (absMilli % 1_000_000 === 0) return 0;
  if (absMilli % 100_000 === 0) return 1;
  return 2;
}

/** Вес без единицы измерения, в килограммах когда уместно. */
export function formatWeightShort(qtyMilli: MilliQty): string {
  const abs = Math.abs(qtyMilli);
  if (abs >= 1000) return `${formatNumber(qtyMilli / 1000, qtyMilli % 1000 === 0 ? 0 : 1)} кг`;
  return `${formatNumber(qtyMilli / 1000, 2)} г`;
}

function formatNumber(value: number, digits: number): string {
  const text = value.toFixed(digits).replace('.', ',');
  return text.replace(/\u00A0/g, ' ');
}

/** Разбор количества из строки: «1,5 кг», «250», «0.25». */
export function parseQtyMilli(input: string, unit: Unit): Result<MilliQty> {
  const raw = input.trim().replace(/[₽\s\u00A0]/g, '');
  if (raw === '') return fail<MilliQty>('VALIDATION', 'Укажите количество');
  const normalized = raw.replace(',', '.');
  if (!/^-?\d*(\.\d{0,4})?$/.test(normalized) || normalized === '-' || normalized === '.') {
    return fail<MilliQty>('VALIDATION', 'Количество должно быть числом');
  }
  const value = Number(normalized);
  if (!Number.isFinite(value)) return fail<MilliQty>('VALIDATION', 'Количество должно быть числом');
  const factor = unit === 'kg' || unit === 'l' ? 1_000_000 : unit === 'mg' ? 1 : 1000;
  return ok(Math.round(value * factor));
}
