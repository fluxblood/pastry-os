/** Даты и время: локальная зона устройства, русские подписи. */

export const MS_MINUTE = 60_000;
export const MS_HOUR = 3_600_000;
export const MS_DAY = 86_400_000;

export function startOfDay(timestamp: number): number {
  const d = new Date(timestamp);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function endOfDay(timestamp: number): number {
  const d = new Date(timestamp);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

export function startOfMonth(timestamp: number): number {
  const d = new Date(timestamp);
  return new Date(d.getFullYear(), d.getMonth(), 1, 0, 0, 0, 0).getTime();
}

export function endOfMonth(timestamp: number): number {
  const d = new Date(timestamp);
  return new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999).getTime();
}

export function addDays(timestamp: number, days: number): number {
  const d = new Date(timestamp);
  d.setDate(d.getDate() + days);
  return d.getTime();
}

export function addMonths(timestamp: number, months: number): number {
  const d = new Date(timestamp);
  d.setMonth(d.getMonth() + months);
  return d.getTime();
}

/** YYYY-MM-DD в локальной зоне (для ключей календаря и бэкапов). */
export function toDateKey(timestamp: number): string {
  const d = new Date(timestamp);
  const month = `${d.getMonth() + 1}`.padStart(2, '0');
  const day = `${d.getDate()}`.padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}

export function fromDateKey(key: string): number {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1).getTime();
}

const timeFormatter = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });
const dayMonthFormatter = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' });
const dayMonthShortFormatter = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
const fullFormatter = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
const weekdayFormatter = new Intl.DateTimeFormat('ru-RU', { weekday: 'short' });
const monthTitleFormatter = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' });

export function formatTime(timestamp: number): string {
  return timeFormatter.format(new Date(timestamp));
}

export function formatDayMonth(timestamp: number): string {
  return dayMonthFormatter.format(new Date(timestamp));
}

export function formatDayMonthShort(timestamp: number): string {
  return dayMonthShortFormatter.format(new Date(timestamp)).replace('.', '');
}

export function formatFullDate(timestamp: number): string {
  return fullFormatter.format(new Date(timestamp));
}

export function formatWeekday(timestamp: number): string {
  return weekdayFormatter.format(new Date(timestamp));
}

export function formatMonthTitle(timestamp: number): string {
  return monthTitleFormatter.format(new Date(timestamp));
}

/** «сегодня», «завтра», «12 ноября» — для карточек заказов. */
export function formatRelativeDay(timestamp: number, now = Date.now()): string {
  const delta = startOfDay(timestamp) - startOfDay(now);
  if (delta === 0) return 'сегодня';
  if (delta === MS_DAY) return 'завтра';
  if (delta === -MS_DAY) return 'вчера';
  return formatDayMonth(timestamp);
}

export function isSameDay(a: number, b: number): boolean {
  return toDateKey(a) === toDateKey(b);
}

/** Календарная сетка на 6 недель, начиная с понедельника. */
export function monthGrid(monthAnchor: number): number[] {
  const first = startOfMonth(monthAnchor);
  const weekday = (new Date(first).getDay() + 6) % 7; // 0 = понедельник
  const gridStart = addDays(first, -weekday);
  return Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
}

export function weekdayLabels(): string[] {
  const base = new Date(2024, 0, 1); // понедельник
  return Array.from({ length: 7 }, (_, i) => weekdayFormatter.format(addDays(base.getTime(), i)).replace('.', ''));
}

/** Сколько дней прошло с момента (для напоминаний о бэкапе). */
export function daysSince(timestamp: number, now = Date.now()): number {
  return Math.floor((startOfDay(now) - startOfDay(timestamp)) / MS_DAY);
}
