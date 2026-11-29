import { describe, expect, it } from 'vitest';
import { formatQty, mulRatioMilli, normalizeWeightMilli, parseQtyMilli, toMilli } from '@/domain/quantity';
import { convert, normalizeToBase, toBaseMilli, UNIT_FACTOR_TO_MILLI } from '@/domain/units';

describe('количества в милли-единицах', () => {
  it('переводит числа в милли-единицы', () => {
    expect(toMilli(1.5)).toBe(1500);
    expect(toMilli(0.0004)).toBe(0); // меньше милли-единицы
    expect(UNIT_FACTOR_TO_MILLI.kg).toBe(1_000_000);
  });

  it('считает отношение точно', () => {
    expect(mulRatioMilli(500_000, 5, 3)).toBe(833_333);
    expect(mulRatioMilli(1_000_000, 1, 3)).toBe(333_333);
  });

  it('форматирует вес', () => {
    expect(formatQty(416_667, 'g')).toBe('416,7 г');
    expect(formatQty(2_000_000, 'g')).toBe('2 кг');
    expect(formatQty(1_500_000, 'ml')).toBe('1,5 л');
    expect(formatQty(3_000, 'pcs')).toBe('3 шт');
  });

  it('нормализует вес по шагу сетки', () => {
    expect(normalizeWeightMilli(1_200_000, { minMilli: 1_000_000, stepMilli: 500_000, maxMilli: 5_000_000 })).toBe(1_500_000);
    expect(normalizeWeightMilli(800_000, { minMilli: 1_000_000, stepMilli: 500_000, maxMilli: 5_000_000 })).toBe(1_000_000);
    expect(normalizeWeightMilli(9_000_000, { minMilli: 1_000_000, stepMilli: 500_000, maxMilli: 5_000_000 })).toBe(5_000_000);
  });

  it('разбирает ввод', () => {
    const kg = parseQtyMilli('1,5', 'kg');
    expect(kg.ok && kg.data).toBe(1_500_000);
    const invalid = parseQtyMilli('много', 'g');
    expect(invalid.ok).toBe(false);
  });
});

describe('единицы измерения', () => {
  it('переводит внутри одного измерения', () => {
    expect(convert(1, 'kg', 'g').ok).toBe(true);
    const kgToG = convert(1, 'kg', 'g');
    expect(kgToG.ok && kgToG.data).toBe(1000);
  });

  it('не смешивает массу и объём без плотности', () => {
    const result = convert(100, 'g', 'ml');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('UNIT_INCOMPATIBLE');
  });

  it('переводит массу и объём при заданной плотности', () => {
    const result = convert(100, 'g', 'ml', { densityGPerMl: 1.03 });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toBeCloseTo(97.087, 2);
  });

  it('считает упаковки через ёмкость', () => {
    const result = toBaseMilli(2, 'pack', { packSizeMilli: 500_000 });
    expect(result.ok && result.data).toBe(1_000_000);
    const noPack = toBaseMilli(2, 'pack');
    expect(noPack.ok).toBe(false);
  });

  it('приводит количество к базовой единице', () => {
    const result = normalizeToBase(1_500, 'kg', 'g');
    expect(result.ok && result.data).toBe(1_500_000);
  });
});
