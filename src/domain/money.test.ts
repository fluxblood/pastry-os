import { describe, expect, it } from 'vitest';
import {
  applyBp,
  formatBpAsPercent,
  formatCents,
  marginBp,
  markupBp,
  markupPrice,
  mulRatioCents,
  parseCents,
  roundHalfAwayFromZero,
  splitCents,
  sumC,
} from '@/domain/money';

describe('деньги: целые копейки', () => {
  it('округляет половину от нуля', () => {
    expect(roundHalfAwayFromZero(0.5)).toBe(1);
    expect(roundHalfAwayFromZero(-0.5)).toBe(-1);
    expect(roundHalfAwayFromZero(2.4)).toBe(2);
  });

  it('умножает на точное отношение без дрейфа float', () => {
    // 0.1 + 0.2 проблема: 8517 коп/1000 г × 3 г
    expect(mulRatioCents(8517, 3, 1000)).toBe(26); // 25.551 → 26
    expect(mulRatioCents(1, 1, 3)).toBe(0);
    expect(mulRatioCents(2, 1, 3)).toBe(1);
    expect(mulRatioCents(10, 1, 4)).toBe(3); // 2.5 → 3
  });

  it('считает наценку, цену и маржу согласованно', () => {
    const cost = 200_000; // 2000 ₽
    const price = markupPrice(cost, 22_000); // +220 %
    expect(price).toBe(640_000); // 6400 ₽
    expect(marginBp(price, cost)).toBe(6875); // 68.75 %
    expect(markupBp(price, cost)).toBe(22_000);
  });

  it('маржа на нулевой цене не падает', () => {
    expect(marginBp(0, 100)).toBe(0);
    expect(marginBp(100, 0)).toBe(10_000);
  });

  it('делит сумму без потери копеек', () => {
    const parts = splitCents(100, 3);
    expect(parts).toEqual([34, 33, 33]);
    expect(sumC(parts)).toBe(100);
    expect(sumC(splitCents(-100, 3))).toBe(-100);
  });

  it('применяет проценты и форматирует', () => {
    expect(applyBp(1000, 1500)).toBe(150); // 15 %
    expect(formatCents(123_456)).toBe('1 234,56 ₽');
    expect(formatCents(50_000)).toBe('500,00 ₽');
    expect(formatBpAsPercent(22_000)).toBe('220 %');
  });

  it('разбирает ввод пользователя', () => {
    expect(parseCents('1 234,56')).toBe(123_456);
    expect(parseCents('1234.5')).toBe(123_450);
    expect(parseCents('1.234,56')).toBe(123_456);
    expect(parseCents('0,1')).toBe(10);
    expect(parseCents('')).toBe(0);
    expect(parseCents('abc')).toBeNull();
    expect(parseCents('-')).toBeNull();
  });
});
