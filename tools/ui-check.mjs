/**
 * UI-проверка собранного приложения в реальном браузере (Edge/Chrome) через playwright-core.
 *
 *   node tools/ui-check.mjs [baseUrl] [outDir]
 *
 * Делает скриншоты ключевых экранов и падает с кодом 1, если в консоли были ошибки.
 * Сценарий: пустая база → создание профиля → главная → настройки (светлая и тёмная тема).
 */
import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const baseUrl = process.argv[2] ?? 'http://127.0.0.1:4174/';
const outDir = process.argv[3] ?? '.cache/shots';

const CHANNELS = ['msedge', 'chrome', 'chromium'];
const channel = CHANNELS.find((name) => {
  if (name === 'msedge') return existsSync('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe');
  if (name === 'chrome') return existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe');
  return false;
});

await mkdir(outDir, { recursive: true });

const browser = await chromium.launch({ channel, headless: true });
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  locale: 'ru-RU',
  timezoneId: 'Europe/Moscow',
  colorScheme: 'light',
});
const page = await context.newPage();

const errors = [];
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(`console: ${message.text()}`);
});
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));

async function shot(name) {
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${outDir}/${name}.png`, fullPage: false });
  console.log(`✓ ${name}.png`);
}

await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(900);
await shot('01-profile-create');

// Создание профиля
await page.fill('input[placeholder="Например, Дана"]', 'Дана');
await page.getByRole('button', { name: 'Создать профиль' }).click();
await page.waitForTimeout(1200);
await shot('02-dashboard');

if (await page.getByRole('button', { name: 'Настройки' }).count()) {
  await page.getByRole('button', { name: 'Настройки' }).click();
  await page.waitForTimeout(700);
  await shot('03-settings');

  // Тёмная тема
  await page.getByRole('tab', { name: 'Тёмная', exact: true }).click();
  await page.waitForTimeout(700);
  await shot('04-settings-dark');

  await page.goto(`${baseUrl}#/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(900);
  await shot('05-dashboard-dark');
}

// Навигация по вкладкам
for (const [tab, name] of [
  ['Календарь', '06-calendar'],
  ['Рецепты', '08-recipes'],
  ['Финансы', '09-finance'],
]) {
  const button = page.getByRole('button', { name: tab });
  if (await button.count()) {
    await button.first().click();
    await page.waitForTimeout(500);
    await shot(name);
  }
}

// Склад: продукт → закупка → движения
await page.getByRole('button', { name: 'Склад' }).click();
await page.waitForTimeout(600);
await shot('10-inventory-empty');

await page.getByRole('button', { name: 'Новый продукт' }).click();
await page.waitForTimeout(400);
await page.getByLabel('Название').fill('Сахар');
await page.getByLabel('Цена, ₽/кг').fill('85');
await page.getByLabel('Минимум, кг').fill('2');
await page.getByRole('button', { name: 'Создать' }).click();
await page.waitForTimeout(900);
await shot('11-inventory-product');

await page.getByRole('button', { name: 'Закупка' }).click();
await page.waitForTimeout(400);
await page.getByLabel('Количество, кг').fill('10');
await page.getByRole('button', { name: 'Провести' }).click();
await page.waitForTimeout(1100);
await shot('12-inventory-stocked');

await page.getByRole('tab', { name: 'Движения' }).click();
await page.waitForTimeout(600);
await shot('13-movements');

await page.getByRole('tab', { name: 'Закупки' }).click();
await page.waitForTimeout(600);
await shot('14-purchases');

// Рецепты: создание рецепта и добавление продукта в состав
await page.getByRole('button', { name: 'Рецепты' }).click();
await page.waitForTimeout(700);
await shot('15-recipes-empty');

await page.getByRole('button', { name: 'Новый рецепт' }).click();
await page.waitForTimeout(400);
await page.getByLabel('Название').fill('Бисквит');
await page.getByRole('button', { name: 'Создать', exact: true }).click();
await page.waitForTimeout(1400);

await page.getByRole('button', { name: 'Добавить', exact: true }).first().click();
await page.waitForTimeout(500);
const productOptions = await page.locator('select').last().locator('option').allTextContents();
const sugarIndex = productOptions.findIndex((text) => text.includes('Сахар'));
await page.locator('select').last().selectOption({ index: sugarIndex === -1 ? 1 : sugarIndex });
await page.getByLabel('Количество').fill('500');
await page.getByRole('button', { name: 'Добавить', exact: true }).last().click();
await page.waitForTimeout(1200);
await shot('16-recipe-editor');

await page.goto(`${baseUrl}#/recipes`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(900);
await shot('17-recipes-list');

// Торты: создание торта из рецепта
await page.getByRole('tab', { name: 'Торты' }).click();
await page.waitForTimeout(500);
await page.getByRole('button', { name: 'Новый торт' }).click();
await page.waitForTimeout(400);
await page.getByLabel('Название').fill('Медовик');
await page.locator('select').last().selectOption({ index: 1 });
await page.getByRole('button', { name: 'Создать', exact: true }).click();
await page.waitForTimeout(1000);
await shot('18-cakes');

// Заказы: создание из каталога и статус
await page.getByRole('button', { name: 'Главная' }).click();
await page.waitForTimeout(600);
await page.getByRole('button', { name: 'Все заказы' }).click();
await page.waitForTimeout(800);
await shot('19-orders-empty');

await page.getByRole('button', { name: 'Новый заказ' }).first().click();
await page.waitForTimeout(700);
await page.locator('select').first().selectOption({ index: 1 });
await page.getByLabel('Вес, кг').fill('2');
await page.waitForTimeout(900);
await shot('20-new-order');
await page.getByRole('button', { name: 'Создать заказ' }).click();
await page.waitForTimeout(1500);
await shot('21-order-detail');

const startButton = page.getByRole('button', { name: 'Начать производство' });
if (await startButton.count()) {
  await startButton.click();
  await page.waitForTimeout(1200);
  await shot('22-order-in-progress');
}

await page.getByRole('button', { name: 'Календарь' }).click();
await page.waitForTimeout(900);
await shot('23-calendar');

// Финансы и витрина
await page.getByRole('button', { name: 'Финансы' }).click();
await page.waitForTimeout(1200);
await shot('24-finance');

await page.goto(`${baseUrl}#/showcase`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1200);
await shot('25-showcase');

// Клиенты и расходы
await page.goto(`${baseUrl}#/clients`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(900);
await shot('25a-clients');

await page.goto(`${baseUrl}#/finance`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1200);
const expensesTab = page.getByRole('tab', { name: 'Расходы' });
if (await expensesTab.count()) {
  await expensesTab.first().click();
  await page.waitForTimeout(600);
  await shot('25b-expenses');
}

// Офлайн: service worker уже установлен — приложение должно открыться без сети
await page.goto(`${baseUrl}#/orders`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1200);
await context.setOffline(true);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1500);
await shot('26-offline-orders');
await context.setOffline(false);

// Бэкапы в настройках
await page.goto(`${baseUrl}#/settings`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1200);
await shot('27-settings-backup');

await browser.close();

if (errors.length > 0) {
  console.error('\nОшибки в браузере:');
  for (const error of errors) console.error(` - ${error}`);
  process.exit(1);
}
console.log('\nUI-проверка пройдена без ошибок консоли.');
