# Pastry OS — Структура проекта (Этап 1)

Версия: 1.0 · Статус: на согласовании

## 1. Дерево

```text
pastry-os/
├─ docs/                          # документация (этап 1 + инструкции этапа 9)
│  ├─ 01-ARCHITECTURE.md
│  ├─ 02-ER-DIAGRAM.md
│  ├─ 03-PROJECT-STRUCTURE.md
│  ├─ 04-SERVICES.md
│  ├─ 05-AGENTS.md
│  ├─ 06-ROADMAP.md
│  ├─ 07-INSTALL-IOS.md           # этап 9
│  ├─ 08-BACKUP.md                # этап 7/9
│  └─ 09-DEPLOY.md                # этап 9 (GitHub Pages)
├─ public/
│  ├─ icons/                      # icon-180/192/512, maskable, apple-touch
│  ├─ offline.html
│  └─ robots.txt
├─ src/
│  ├─ main.tsx                    # bootstrap: db.open → миграции → profile → render
│  ├─ App.tsx                     # shell: тема, роутер, нижняя навигация, тосты
│  ├─ domain/                     # ЧИСТЫЙ домен, без React и Dexie
│  │  ├─ types.ts                 # единственный источник типов сущностей
│  │  ├─ money.ts                 # копейки: add/sub/mulRatio/percent/format/parse
│  │  ├─ quantity.ts              # милли-единицы, конвертация внутри измерения
│  │  ├─ units.ts                 # UnitConversionService-ядро (чистые функции)
│  │  ├─ recipe-graph.ts          # explode, detectCycle, validateDag, topoSort
│  │  ├─ pricing.ts               # себестоимость, наценка, маржа, цена по весу
│  │  ├─ order-machine.ts         # допустимые переходы статусов
│  │  ├─ deficits.ts              # расчёт дефицита и предложений по закупке
│  │  ├─ validation.ts            # zod-схемы всех сущностей (RU-сообщения)
│  │  └─ __tests__/               # unit-тесты домена (без браузера)
│  ├─ db/
│  │  ├─ db.ts                    # Dexie-инстанс, версии, upgrade-миграции
│  │  ├─ migrations/              # 001-init.ts, 002-*.ts, README.md
│  │  ├─ repositories/            # profile-scoped доступ к таблицам
│  │  │  ├─ base.ts               # scopedTable(profileId) + общие операции
│  │  │  ├─ products.ts | recipes.ts | orders.ts | clients.ts | ...
│  │  ├─ seed/
│  │  │  ├─ demo.ts               # ТОЛЬКО dev/test: демо-склад и рецепты
│  │  │  └─ index.ts              # пустой production-сид: категории/настройки
│  │  └─ __tests__/               # тесты миграций и репозиториев
│  ├─ services/                   # единственная точка записи
│  │  ├─ index.ts                 # сервис-контейнер (DI, тестируемость)
│  │  ├─ profile.service.ts
│  │  ├─ settings.service.ts
│  │  ├─ inventory.service.ts
│  │  ├─ purchase.service.ts
│  │  ├─ supplier.service.ts
│  │  ├─ recipe.service.ts
│  │  ├─ costing.service.ts
│  │  ├─ cake.service.ts
│  │  ├─ order.service.ts
│  │  ├─ client.service.ts
│  │  ├─ finance.service.ts
│  │  ├─ photo.service.ts
│  │  ├─ backup.service.ts
│  │  ├─ showcase.service.ts
│  │  ├─ integrity.service.ts
│  │  ├─ analytics.service.ts
│  │  └─ sync/local-only.adapter.ts
│  ├─ store/                      # Zustand (только UI-состояние, не данные БД)
│  │  ├─ session.store.ts         # активный профиль, PIN-лок
│  │  ├─ ui.store.ts              # тема, шиты, тосты
│  │  ├─ draft.store.ts           # черновик заказа/рецепта (persist в sessionStorage)
│  │  └─ filters.store.ts
│  ├─ ui/                         # дизайн-система Liquid Glass
│  │  ├─ GlassCard.tsx | GlassSheet.tsx | Button.tsx | IconButton.tsx
│  │  ├─ Field.tsx | NumberField.tsx | Select.tsx | Switch.tsx | Segmented.tsx
│  │  ├─ Chip.tsx | Badge.tsx | Progress.tsx | EmptyState.tsx | Skeleton.tsx
│  │  ├─ BottomNav.tsx | AppHeader.tsx | SafeArea.tsx | ConfirmDialog.tsx
│  │  ├─ AsyncBoundary.tsx | Toast.tsx | Chart wrappers (Recharts)
│  │  └─ index.ts
│  ├─ features/
│  │  ├─ dashboard/               # Главная: сводка дня, дефицит, прибыль, напоминания
│  │  ├─ calendar/                # Календарь заказов (месяц/неделя/день)
│  │  ├─ inventory/               # Склад: продукты, категории, поставщики, закупки, движения
│  │  ├─ recipes/                 # Рецепты: конструктор, граф, масштабирование, себестоимость
│  │  ├─ orders/                  # Заказы: список, карточка, создание, статусы, фото
│  │  ├─ clients/                 # Клиенты и история
│  │  ├─ finance/                 # Финансы: P&L, расходы, задолженность, графики
│  │  ├─ showcase/                # Публичный конструктор торта для заказчика
│  │  ├─ settings/                # Профили, бренд, единицы, темы, бэкапы
│  │  └─ backup/                  # экспорт/импорт/восстановление
│  ├─ lib/
│  │  ├─ router.tsx               # мини-роутер на hash + guard профиля
│  │  ├─ id.ts | date.ts | format.ts | debounce.ts | download.ts
│  │  ├─ compress.ts              # сжатие фото (canvas) + превью
│  │  └─ crypto.ts                # PBKDF2 PIN, SHA-256 checksum, AES-GCM (бэкап)
│  ├─ styles/
│  │  ├─ tokens.css               # цвета/радиусы/тени/блюр/типографика (light+dark)
│  │  └─ globals.css              # Tailwind base + утилиты glass
│  └─ pwa/
│     ├─ registerSW.ts
│     └─ update-toast.tsx
├─ tests/
│  ├─ setup.ts                    # fake-indexeddb, jest-dom, helpers
│  ├─ helpers/factory.ts          # фикстуры: продукты, рецепты, заказы
│  ├─ integration/                # сценарии на реальной Dexie (в т.ч. §8 ТЗ)
│  └─ e2e/                        # Playwright (опционально, smoke)
├─ index.html
├─ vite.config.ts                 # base для GH Pages, PWA-плагин, alias @/
├─ tailwind.config.ts             # токены → утилиты (glass, ring, safe-area)
├─ tsconfig.json / tsconfig.node.json
├─ vitest.config.ts
├─ eslint.config.js
├─ package.json
└─ README.md
```

## 2. Соглашения

- **Именование**: компоненты `PascalCase.tsx`, сервисы `*.service.ts`, домен `kebab-case.ts`,
  тесты `*.test.ts` рядом с кодом или в `tests/`.
- **Импорты**: только через алиас `@/` (без `../../../`), группы: react → libs → `@/domain` →
  `@/db` → `@/services` → `@/ui` → локальные.
- **Границы слоёв** (ESLint `no-restricted-imports`):
  - `features/**` и `ui/**` **не могут** импортировать `@/db/db` напрямую;
  - `domain/**` не может импортировать `dexie`, `react`, `zustand`;
  - `services/**` не может импортировать React.
- **Стили**: только Tailwind-утилиты + CSS-переменные из `tokens.css`. Никаких inline-цветов
  (`#fff` в JSX запрещён), чтобы темы работали.
- **Формы**: React Hook Form + `zodResolver`, zod-схемы из `domain/validation.ts`
  (сообщения на русском).
- **Ошибки**: сервис возвращает `Result<T>`; UI показывает `Toast` с человеко-читаемым
  текстом по `ErrorCode` (словарь в `domain/types.ts`).

## 3. Маршруты (hash-роутер)

| Hash | Экран | Guard |
|---|---|---|
| `#/` | Главная (дашборд) | профиль |
| `#/calendar?view=month&date=…` | Календарь | профиль |
| `#/inventory?tab=stock\|products\|purchases\|suppliers\|movements` | Склад | профиль |
| `#/recipes?tab=list\|semi\|fillings\|decor` | Рецепты | профиль |
| `#/recipes/:id` | Редактор рецепта (граф, масштаб, стоимость) | профиль |
| `#/orders?filter=…` | Заказы | профиль |
| `#/orders/new?draft=…` | Создание заказа | профиль |
| `#/orders/:id` | Карточка заказа | профиль |
| `#/clients`, `#/clients/:id` | Клиенты | профиль |
| `#/finance?tab=overview\|pnl\|expenses\|debts` | Финансы | профиль |
| `#/settings?tab=profile\|brand\|units\|backup\|about` | Настройки | профиль |
| `#/showcase` | Витрина-конструктор для заказчика | **без** профиля (read-only копия каталога) |
| `#/showcase/result?...` | Итог + код заявки | — |

Нижняя навигация: **Главная · Календарь · Склад · Рецепты · Финансы** (5 вкладок, 44×44 px,
safe-area снизу, активная вкладка с «пилюлей» и мягким свечением).

## 4. Дизайн-система (токены)

```css
:root {
  --bg-canvas: #f6f2ee;      /* молочный */
  --bg-elevated: rgba(255,255,255,.62);
  --blur: 22px;
  --stroke: rgba(255,255,255,.55);
  --ink: #1d1b19;            /* графитовый */
  --ink-soft: #6f6862;
  --accent: #e8b4b8;         /* пастельный розовый */
  --accent-strong: #d98c95;
  --sand: #efe4d8;           /* нежный бежевый */
  --ok: #7fae8b; --warn: #d9a45b; --danger: #c96a6a;
  --r-lg: 22px; --r-xl: 28px; --r-pill: 999px;
  --shadow-soft: 0 10px 30px rgba(60,45,35,.08);
  --ease-spring: cubic-bezier(.22,1.2,.36,1);
}
[data-theme='dark'] {
  --bg-canvas: #17161a; --bg-elevated: rgba(38,37,42,.55);
  --stroke: rgba(255,255,255,.10); --ink: #f2eeee; --ink-soft: #a9a3a0;
  --accent: #d9a3ab; --sand: #2a2622;
}
```

Слои «стекла»: `glass-1` (карточка), `glass-2` (шит/навбар), `glass-3` (модалка) —
разная прозрачность + `backdrop-filter: blur(var(--blur)) saturate(140%)`.
Анимации: 180–260 мс, `prefers-reduced-motion` уважается.

## 5. Скрипты npm

| Скрипт | Что делает |
|---|---|
| `dev` | Vite dev-сервер |
| `build` | `tsc -b && vite build` (production) |
| `preview` | локальный просмотр сборки |
| `test` | Vitest (unit + integration) |
| `test:watch` | Vitest в watch |
| `test:cov` | покрытие (порог: сервисы ≥ 80 %) |
| `lint` | ESLint + правила границ слоёв |
| `typecheck` | `tsc --noEmit` |
| `e2e` | Playwright smoke (опционально) |
| `icons` | генерация иконок PWA из логотипа |
