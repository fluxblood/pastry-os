import { parseCents } from '@/domain/money';
import type { BaseUnit, Cents, MilliQty } from '@/domain/types';
import { roundHalfAwayFromZero } from '@/domain/money';

/** Отображение складских величин: кг/л/шт для ввода, «за 1000 единиц» внутри. */

export interface UnitDisplay {
  /** Подпись количества: «кг», «л», «шт». */
  qty: string;
  /** Подпись цены: «₽/кг», «₽/л», «₽/шт». */
  price: string;
  /** Милли-единиц в одной отображаемой единице. */
  factor: number;
  /** Количество знаков после запятой. */
  digits: number;
}

export function unitDisplay(baseUnit: BaseUnit): UnitDisplay {
  if (baseUnit === 'g') return { qty: 'кг', price: '₽/кг', factor: 1_000_000, digits: 3 };
  if (baseUnit === 'ml') return { qty: 'л', price: '₽/л', factor: 1_000_000, digits: 3 };
  return { qty: 'шт', price: '₽/шт', factor: 1000, digits: 0 };
}

export function toDisplayQty(qtyMilli: MilliQty, baseUnit: BaseUnit): number {
  return qtyMilli / unitDisplay(baseUnit).factor;
}

export function fromDisplayQty(value: number, baseUnit: BaseUnit): MilliQty {
  return Math.round(value * unitDisplay(baseUnit).factor);
}

/** Разбор «85» как ₽/кг (₽/л, ₽/шт) в цену за 1000 базовых единиц. */
export function rateFromDisplayPrice(input: string, baseUnit: BaseUnit): Cents | null {
  const cents = parseCents(input);
  if (cents === null) return null;
  if (baseUnit === 'pcs') return cents * 1000;
  return cents;
}

/** Обратный перевод: цена за 1000 единиц → строка для ₽/кг (₽/л, ₽/шт). */
export function displayPriceFromRate(ratePer1000Cents: Cents, baseUnit: BaseUnit): string {
  const cents = baseUnit === 'pcs' ? roundHalfAwayFromZero(ratePer1000Cents / 1000) : ratePer1000Cents;
  return (cents / 100).toString().replace('.', ',');
}

export function formatDisplayNumber(value: number, digits: number): string {
  const text = value.toFixed(digits).replace('.', ',');
  return text.replace(/,?0+$/, '') || '0';
}

export const PRODUCT_KIND_LABELS: Record<string, string> = {
  raw: 'Сырьё',
  packaging: 'Упаковка',
  semi: 'Полуфабрикат',
  other: 'Прочее',
};

export const MOVEMENT_LABELS: Record<string, { label: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' }> = {
  purchase_in: { label: 'Приход', tone: 'ok' },
  order_out: { label: 'Списание в заказ', tone: 'neutral' },
  order_return: { label: 'Возврат из заказа', tone: 'warn' },
  write_off: { label: 'Списание', tone: 'danger' },
  adjust_in: { label: 'Излишек', tone: 'ok' },
  adjust_out: { label: 'Недостача', tone: 'danger' },
  production_in: { label: 'Выпуск ПФ', tone: 'ok' },
  production_out: { label: 'Расход на ПФ', tone: 'neutral' },
  transfer: { label: 'Перемещение', tone: 'neutral' },
};

export const WRITE_OFF_LABELS: Record<string, string> = {
  spoilage: 'Порча',
  expired: 'Истёк срок',
  sample: 'Проба / дегустация',
  defect: 'Брак',
  personal: 'Личное',
  other: 'Другое',
};

export const PAYMENT_LABELS: Record<string, string> = {
  cash: 'Наличные',
  card: 'Карта',
  transfer: 'Перевод',
  sbp: 'СБП',
};
