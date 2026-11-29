import type { BaseUnit, Dimension, MilliQty, Result, Unit } from './types';
import { fail, ok } from './types';
import { mulRatioMilli } from './quantity';

/**
 * UnitConversionService (ядро) — переводы единиц.
 * Правило: физически несовместимые измерения переводятся только через явный коэффициент
 * (плотность для масса↔объём, ёмкость упаковки для упаковка→базовая единица).
 */

export const BASE_UNIT_BY_DIMENSION: Record<Dimension, BaseUnit> = {
  mass: 'g',
  volume: 'ml',
  count: 'pcs',
};

export const UNIT_DIMENSION: Record<Unit, Dimension> = {
  mg: 'mass',
  g: 'mass',
  kg: 'mass',
  ml: 'volume',
  l: 'volume',
  pcs: 'count',
  pack: 'count',
};

export const UNIT_LABEL: Record<Unit, string> = {
  mg: 'мг',
  g: 'г',
  kg: 'кг',
  ml: 'мл',
  l: 'л',
  pcs: 'шт',
  pack: 'уп',
};

export const BASE_UNIT_LABEL: Record<BaseUnit, string> = { g: 'г', ml: 'мл', pcs: 'шт' };

/** Во сколько милли-единиц базовой единицы превращается 1 единица. */
export const UNIT_FACTOR_TO_MILLI: Record<Exclude<Unit, 'pack'>, number> = {
  mg: 1,
  g: 1000,
  kg: 1_000_000,
  ml: 1000,
  l: 1_000_000,
  pcs: 1000,
};

export interface ConversionOptions {
  /** Плотность, г/мл — единственный законный мост между массой и объёмом. */
  densityGPerMl?: number | null;
  /** Ёмкость упаковки в милли-единицах базового измерения. */
  packSizeMilli?: MilliQty | null;
}

export function dimensionOf(unit: Unit): Dimension {
  return UNIT_DIMENSION[unit];
}

export function baseUnitOf(dimension: Dimension): BaseUnit {
  return BASE_UNIT_BY_DIMENSION[dimension];
}

export function isUnitCompatible(a: Unit, b: Unit, opts?: ConversionOptions): boolean {
  const da = dimensionOf(a);
  const db = dimensionOf(b);
  if (da === db) return true;
  const pair = new Set([da, db]);
  if (pair.has('mass') && pair.has('volume')) return hasDensity(opts);
  return false;
}

function hasDensity(opts?: ConversionOptions): boolean {
  return typeof opts?.densityGPerMl === 'number' && opts.densityGPerMl > 0;
}

/** Милли-единицы базового измерения для значения в произвольной единице. */
export function toBaseMilli(value: number, unit: Unit, opts?: ConversionOptions): Result<MilliQty> {
  if (!Number.isFinite(value)) return fail<MilliQty>('VALIDATION', 'Некорректное количество');
  if (unit === 'pack') {
    const packSize = opts?.packSizeMilli ?? 0;
    if (!packSize || packSize <= 0) {
      return fail<MilliQty>('UNIT_INCOMPATIBLE', 'У продукта не задана ёмкость упаковки');
    }
    return ok(Math.round(value * packSize));
  }
  return ok(Math.round(value * UNIT_FACTOR_TO_MILLI[unit]));
}

/** Обратный перевод: милли-единицы базового измерения → значение в единице. */
export function fromBaseMilli(milli: MilliQty, unit: Unit, opts?: ConversionOptions): Result<number> {
  if (unit === 'pack') {
    const packSize = opts?.packSizeMilli ?? 0;
    if (!packSize || packSize <= 0) {
      return fail<number>('UNIT_INCOMPATIBLE', 'У продукта не задана ёмкость упаковки');
    }
    return ok(milli / packSize);
  }
  return ok(milli / UNIT_FACTOR_TO_MILLI[unit]);
}

/** Перевод значения между единицами с проверкой совместимости измерений. */
export function convert(value: number, from: Unit, to: Unit, opts?: ConversionOptions): Result<number> {
  if (from === to) return ok(value);
  const fromDim = dimensionOf(from);
  const toDim = dimensionOf(to);

  if (fromDim === toDim) {
    const milli = toBaseMilli(value, from, opts);
    if (!milli.ok) return milli;
    return fromBaseMilli(milli.data, to, opts);
  }

  const pair = new Set([fromDim, toDim]);
  if (pair.has('mass') && pair.has('volume')) {
    if (!hasDensity(opts)) {
      return fail<number>('UNIT_INCOMPATIBLE', 'Для перевода массы в объём задайте плотность продукта');
    }
    const density = opts?.densityGPerMl ?? 1;
    const milli = toBaseMilli(value, from, opts);
    if (!milli.ok) return milli;
    // милли-граммы ↔ микролитры: 1 µl = density/1000 mg
    const gramsPerMl = density; // г/мл
    if (fromDim === 'volume') {
      // объём → масса: mg = µl × density
      const mg = mulRatioMilli(milli.data, Math.round(gramsPerMl * 1_000_000), 1_000_000);
      return fromBaseMilli(mg, to, opts);
    }
    // масса → объём: µl = mg / density
    const ul = mulRatioMilli(milli.data, 1_000_000, Math.round(gramsPerMl * 1_000_000));
    return fromBaseMilli(ul, to, opts);
  }

  return fail<number>(
    'UNIT_INCOMPATIBLE',
    `Нельзя перевести ${UNIT_LABEL[from]} в ${UNIT_LABEL[to]} без коэффициента пересчёта`,
  );
}

/** Безопасное приведение количества (в милли-единицах `unit`) к милли-единицам базовой единицы. */
export function normalizeToBase(
  qtyMilli: MilliQty,
  unit: Unit,
  baseUnit: BaseUnit,
  opts?: ConversionOptions,
): Result<MilliQty> {
  if (unit === baseUnit) return ok(qtyMilli);
  const converted = convert(qtyMilli / 1000, unit, baseUnit, opts);
  if (!converted.ok) return converted;
  return ok(Math.round(converted.data * 1000));
}
