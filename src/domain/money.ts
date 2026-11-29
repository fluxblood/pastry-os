import type { BasisPoints, Cents } from './types';

/**
 * Денежная арифметика Pastry OS.
 * Суммы — целые копейки. Все отношения считаются в BigInt, округление — один раз.
 */

/** Округление «половина от нуля» — единое для всего приложения. */
export function roundHalfAwayFromZero(value: number): number {
  return value < 0 ? -Math.round(-value) : Math.round(value);
}

export const ZERO_CENTS: Cents = 0;

export function addC(a: Cents, b: Cents): Cents {
  return a + b;
}

export function subC(a: Cents, b: Cents): Cents {
  return a - b;
}

export function sumC(values: readonly Cents[]): Cents {
  let total = 0;
  for (const v of values) total += v;
  return total;
}

export function negC(value: Cents): Cents {
  return -value;
}

/**
 * Умножение копеек на точное отношение num/den.
 * Пример: стоимость 3 г сахара по цене 8517 коп/1000 г → mulRatioCents(8517, 3, 1000).
 */
export function mulRatioCents(value: Cents, num: number | bigint, den: number | bigint): Cents {
  if (den === 0) return 0;
  const bNum = BigInt(Math.trunc(Number(num)));
  const bDen = BigInt(Math.trunc(Number(den)));
  const bValue = BigInt(Math.trunc(value));
  const scaled = bValue * bNum;
  // округление половины от нуля без потери точности
  const sign = scaled < 0n ? -1n : 1n;
  const abs = scaled < 0n ? -scaled : scaled;
  const q = abs / bDen;
  const r = abs % bDen;
  const rounded = r * 2n >= bDen ? q + 1n : q;
  return Number(sign * rounded);
}

/** Процент (базисные пункты) от суммы: 10 000 bp = 100 %. */
export function applyBp(valueCents: Cents, bp: BasisPoints): Cents {
  return mulRatioCents(valueCents, bp, 10_000);
}

/** Доля от суммы в процентах (0…100, допускает дробные). */
export function percentOf(valueCents: Cents, percent: number): Cents {
  return mulRatioCents(valueCents, Math.round(percent * 100), 10_000);
}

/** Цена по наценке: cost × (1 + markup). */
export function markupPrice(costCents: Cents, markupBp: BasisPoints): Cents {
  return costCents + applyBp(costCents, markupBp);
}

/** Маржинальность в базисных пунктах: (price − cost) / price × 10 000. */
export function marginBp(priceCents: Cents, costCents: Cents): BasisPoints {
  if (priceCents <= 0) return 0;
  return mulRatioCents(priceCents - costCents, 10_000, priceCents);
}

/** Наценка (в bp) по цене и себестоимости: (price − cost) / cost. */
export function markupBp(priceCents: Cents, costCents: Cents): BasisPoints {
  if (costCents <= 0) return 0;
  return mulRatioCents(priceCents - costCents, 10_000, costCents);
}

/** Делит сумму на части без потери копеек (остаток уходит в первые части). */
export function splitCents(total: Cents, parts: number): Cents[] {
  if (parts <= 0) return [];
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const base = Math.floor(abs / parts);
  const remainder = abs - base * parts;
  return Array.from({ length: parts }, (_, i) => sign * (base + (i < remainder ? 1 : 0)));
}

const moneyFormatter = new Intl.NumberFormat('ru-RU', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const moneyFormatterNoDecimals = new Intl.NumberFormat('ru-RU', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

/** «1 234,56 ₽» */
export function formatCents(valueCents: Cents, opts?: { withCurrency?: boolean; compactZero?: boolean }): string {
  const withCurrency = opts?.withCurrency ?? true;
  const value = valueCents / 100;
  let text = valueCents % 100 === 0 && opts?.compactZero ? moneyFormatterNoDecimals.format(value) : moneyFormatter.format(value);
  text = text.replace(/\u00A0/g, ' ');
  if (withCurrency) text += ' ₽';
  return text;
}

/** Компактный формат для карточек: 12 400 ₽, 1,2 тыс. ₽ */
export function formatCentsShort(valueCents: Cents): string {
  const rub = Math.abs(valueCents) / 100;
  const sign = valueCents < 0 ? '−' : '';
  if (rub >= 1_000_000) return `${sign}${(rub / 1_000_000).toFixed(1).replace('.', ',')} млн ₽`;
  if (rub >= 100_000) return `${sign}${Math.round(rub / 1000)} тыс. ₽`;
  if (rub >= 10_000) return `${sign}${(rub / 1000).toFixed(1).replace('.', ',')} тыс. ₽`;
  return `${sign}${moneyFormatterNoDecimals.format(Math.round(rub))} ₽`;
}

/** «и 220 %» — наценка для интерфейса. */
export function formatBpAsPercent(bp: BasisPoints, digits = 1): string {
  const value = bp / 100;
  const fixed = value.toFixed(digits).replace('.', ',');
  return `${fixed.replace(/,0$/, '')} %`;
}

/**
 * Разбор введённой суммы: «1 234,56», «1234.5», «1.234,56», «1234».
 * Возвращает копейки либо null.
 */
export function parseCents(input: string): Cents | null {
  const raw = input.trim();
  if (raw === '') return 0;
  const cleaned = raw.replace(/[₽\s\u00A0]/g, '');
  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');
  let normalized = cleaned;
  if (hasComma && hasDot) {
    // 1.234,56 → 1234.56
    normalized = cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
      ? cleaned.replace(/\./g, '').replace(',', '.')
      : cleaned.replace(/,/g, '');
  } else if (hasComma) {
    normalized = cleaned.replace(',', '.');
  }
  if (!/^-?\d*(\.\d{0,4})?$/.test(normalized) || normalized === '' || normalized === '-' || normalized === '.') return null;
  const value = Number(normalized);
  if (!Number.isFinite(value)) return null;
  return roundHalfAwayFromZero(value * 100);
}

/** Разбор цены за 1000 базовых единиц («85» → 8500 копеек за 1000 г). */
export function parseRatePer1000(input: string): Cents | null {
  const perUnit = parseCents(input);
  if (perUnit === null) return null;
  return perUnit * 1000;
}

export function isPositiveCents(value: Cents): boolean {
  return Number.isFinite(value) && value > 0;
}
