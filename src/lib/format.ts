/** Русские склонения: plural(2, ['позиция', 'позиции', 'позиций']) → «позиции». */
export function plural(count: number, forms: [string, string, string]): string {
  const abs = Math.abs(count) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return forms[2];
  if (last > 1 && last < 5) return forms[1];
  if (last === 1) return forms[0];
  return forms[2];
}

/** «1 позиция», «3 позиции», «11 позиций». */
export function countLabel(count: number, forms: [string, string, string]): string {
  return `${count} ${plural(count, forms)}`;
}

/** Обрезка длинного текста для карточек. */
export function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
