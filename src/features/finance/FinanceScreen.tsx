import { useMemo, useState } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Plus, Wallet } from 'lucide-react';
import { formatCents, formatCentsShort, formatBpAsPercent, parseCents } from '@/domain/money';
import type { ExpenseCategory } from '@/domain/types';
import { addMonths, formatDayMonthShort, fromDateKey, startOfMonth } from '@/lib/date';
import { countLabel } from '@/lib/format';
import { navigate } from '@/lib/router';
import {
  deleteExpense,
  expensesByCategory,
  listExpenses,
  pnl,
  receivables,
  recordExpense,
  topItems,
  type PnLResult,
} from '@/services/finance.service';
import { useAsyncQuery } from '@/hooks/useAsyncQuery';
import { useSessionStore } from '@/store/session.store';
import { useUiStore } from '@/store/ui.store';
import {
  Button,
  Chip,
  ConfirmDialog,
  EmptyState,
  Field,
  GlassCard,
  IconButton,
  Input,
  Metric,
  PageHeader,
  Section,
  Segmented,
  Sheet,
} from '@/ui';

type Tab = 'overview' | 'expenses' | 'debts';
type Period = 'month' | 'quarter' | 'year';

const EXPENSE_LABELS: Record<ExpenseCategory, string> = {
  rent: 'Аренда',
  utilities: 'Коммунальные',
  packaging: 'Упаковка',
  delivery: 'Доставка',
  advertising: 'Реклама',
  equipment: 'Оборудование',
  taxes: 'Налоги',
  other: 'Прочее',
};

function periodRange(period: Period): { from: number; to: number } {
  const now = Date.now();
  const from = period === 'month' ? startOfMonth(now) : period === 'quarter' ? startOfMonth(addMonths(now, -2)) : startOfMonth(addMonths(now, -11));
  return { from, to: now };
}

export function FinanceScreen() {
  const profile = useSessionStore((state) => state.profile);
  const notify = useUiStore((state) => state.notify);

  const [tab, setTab] = useState<Tab>('overview');
  const [period, setPeriod] = useState<Period>('month');
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [expenseToDelete, setExpenseToDelete] = useState<{ id: string; amountCents: number } | null>(null);
  const [draft, setDraft] = useState<{ category: ExpenseCategory; amount: string; note: string }>({
    category: 'rent',
    amount: '',
    note: '',
  });

  const range = useMemo(() => periodRange(period), [period]);

  const { data, loading } = useAsyncQuery(
    async () => {
      const profileId = profile!.id;
      const [report, top, byCategory, expenses, debts] = await Promise.all([
        pnl(profileId, range),
        topItems(profileId, range),
        expensesByCategory(profileId, range),
        listExpenses(profileId, range),
        receivables(profileId),
      ]);
      return {
        report: report.ok ? report.data : null,
        top: top.ok ? top.data : [],
        byCategory: byCategory.ok ? byCategory.data : [],
        expenses: expenses,
        debts: debts.ok ? debts.data : [],
      };
    },
    [profile?.id, range.from, range.to],
    { enabled: Boolean(profile) },
  );

  if (!profile) return null;

  const report: PnLResult | null = data?.report ?? null;
  const chartData = (report?.byDay ?? []).map((day: { date: string; revenueCents: number; profitCents: number }) => ({
    date: formatDayMonthShort(fromDateKey(day.date)),
    выручка: day.revenueCents / 100,
    прибыль: day.profitCents / 100,
  }));

  return (
    <div className="flex flex-col gap-4 px-4 pb-4 pt-2">
      <PageHeader
        title="Финансы"
        subtitle="Выручка, себестоимость и долги"
        right={
          <IconButton
            label="Добавить расход"
            onClick={() => {
              setDraft({ category: 'rent', amount: '', note: '' });
              setExpenseOpen(true);
            }}
          >
            <Plus size={19} />
          </IconButton>
        }
      />

      <Segmented
        value={period}
        options={[
          { value: 'month', label: 'Месяц' },
          { value: 'quarter', label: '3 месяца' },
          { value: 'year', label: 'Год' },
        ]}
        onChange={(value) => setPeriod(value as Period)}
      />

      <Segmented
        value={tab}
        options={[
          { value: 'overview', label: 'Обзор' },
          { value: 'expenses', label: 'Расходы' },
          { value: 'debts', label: 'Долги' },
        ]}
        onChange={(value) => setTab(value as Tab)}
      />

      {loading ? (
        <GlassCard soft className="h-28 animate-pulse">
          <span className="sr-only">Загрузка</span>
        </GlassCard>
      ) : null}

      {tab === 'overview' && report ? (
        <>
          <GlassCard className="grid grid-cols-2 gap-4">
            <Metric label="Выручка" value={formatCentsShort(report.revenueCents)} />
            <Metric label="Себестоимость" value={formatCentsShort(report.cogsCents)} />
            <Metric label="Валовая прибыль" value={formatCentsShort(report.grossProfitCents)} tone={report.grossProfitCents >= 0 ? 'ok' : 'danger'} />
            <Metric label="Маржа" value={formatBpAsPercent(report.marginBp)} />
          </GlassCard>

          <GlassCard className="grid grid-cols-3 gap-3">
            <Metric label="Расходы" value={formatCentsShort(report.expensesCents)} tone={report.expensesCents > 0 ? 'warn' : 'neutral'} />
            <Metric label="Заказов" value={`${report.ordersCount}`} />
            <Metric label="Средний чек" value={formatCentsShort(report.averageCheckCents)} />
          </GlassCard>

          <GlassCard soft className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-[12.5px] text-ink-soft">
              <span>Деньги поставщикам (не расход)</span>
              <span className="tabular-nums">{formatCents(report.purchasesCents)}</span>
            </div>
            <div className="flex items-center justify-between text-[12.5px] text-ink-soft">
              <span>Поступило на счёт</span>
              <span className="tabular-nums">{formatCents(report.netCashCents)}</span>
            </div>
            <div className="flex items-center justify-between text-[12.5px] text-ink-soft">
              <span>Долги клиентов</span>
              <span className="tabular-nums text-[color:var(--warn)]">{formatCents(report.receivablesCents)}</span>
            </div>
          </GlassCard>

          {chartData.length > 0 ? (
            <Section title="Динамика">
              <GlassCard soft className="h-[200px] w-full pt-2">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
                    <defs>
                      <linearGradient id="revenue" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--accent-strong)" stopOpacity={0.5} />
                        <stop offset="100%" stopColor="var(--accent-strong)" stopOpacity={0.02} />
                      </linearGradient>
                      <linearGradient id="profit" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--ok)" stopOpacity={0.45} />
                        <stop offset="100%" stopColor="var(--ok)" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="var(--stroke-soft)" vertical={false} />
                    <XAxis dataKey="date" tick={{ fontSize: 10, fill: 'var(--ink-dim)' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 10, fill: 'var(--ink-dim)' }} axisLine={false} tickLine={false} width={44} />
                    <Tooltip
                      contentStyle={{
                        background: 'var(--bg-solid)',
                        border: '1px solid var(--stroke-strong)',
                        borderRadius: 12,
                        fontSize: 12,
                        color: 'var(--ink)',
                      }}
                      formatter={(value: number) => `${value.toFixed(0)} ₽`}
                    />
                    <Area type="monotone" dataKey="выручка" stroke="var(--accent-strong)" fill="url(#revenue)" strokeWidth={2} />
                    <Area type="monotone" dataKey="прибыль" stroke="var(--ok)" fill="url(#profit)" strokeWidth={2} />
                  </AreaChart>
                </ResponsiveContainer>
              </GlassCard>
            </Section>
          ) : (
            <EmptyState
              icon={<Wallet size={22} />}
              title="Пока нет закрытых заказов"
              description="Выручка появится, когда заказы будут выданы. Себестоимость берётся из снимка заказа."
              action={<Button size="sm" onClick={() => navigate('/orders')}>К заказам</Button>}
            />
          )}

          {(data?.top.length ?? 0) > 0 ? (
            <Section title="Топ позиций">
              <GlassCard soft className="flex flex-col divide-y divide-[color:var(--stroke-soft)]">
                {data?.top.map((row) => (
                  <div key={row.name} className="flex items-center justify-between gap-3 py-2">
                    <div className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[13.5px] text-ink">{row.name}</span>
                      <span className="text-[11.5px] text-ink-dim">{countLabel(row.ordersCount, ['штука', 'штуки', 'штук'])}</span>
                    </div>
                    <div className="flex flex-col items-end">
                      <span className="text-[13px] tabular-nums text-ink">{formatCents(row.revenueCents)}</span>
                      <span className="text-[11.5px] tabular-nums text-[color:var(--ok)]">+{formatCents(row.profitCents)}</span>
                    </div>
                  </div>
                ))}
              </GlassCard>
            </Section>
          ) : null}

          {(data?.byCategory.length ?? 0) > 0 ? (
            <Section title="Расходы по категориям">
              <GlassCard soft className="flex flex-col divide-y divide-[color:var(--stroke-soft)]">
                {data?.byCategory.map((row) => (
                  <div key={row.category} className="flex items-center justify-between py-2 text-[13px]">
                    <span className="text-ink-soft">{EXPENSE_LABELS[row.category]}</span>
                    <span className="tabular-nums text-ink">{formatCents(row.amountCents)}</span>
                  </div>
                ))}
              </GlassCard>
            </Section>
          ) : null}
        </>
      ) : null}

      {tab === 'expenses' ? (
        <Section
          title="Расходы"
          action={
            <button
              type="button"
              onClick={() => setExpenseOpen(true)}
              className="text-[13px] font-medium text-[color:var(--accent-ink)]"
            >
              Добавить
            </button>
          }
        >
          {(data?.expenses.length ?? 0) === 0 ? (
            <EmptyState
              title="Расходов нет"
              description="Аренда, реклама, упаковка — всё, что не является себестоимостью заказа."
              action={<Button size="sm" onClick={() => setExpenseOpen(true)}>Добавить расход</Button>}
            />
          ) : (
            <GlassCard soft className="flex flex-col divide-y divide-[color:var(--stroke-soft)]">
              {data?.expenses.map((expense) => (
                <div key={expense.id} className="flex items-center justify-between gap-3 py-2">
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="text-[13.5px] text-ink">{EXPENSE_LABELS[expense.category]}</span>
                    <span className="text-[11.5px] text-ink-dim">
                      {formatDayMonthShort(expense.spentAt)}
                      {expense.note ? ` · ${expense.note}` : ''}
                    </span>
                  </div>
                  <span className="text-[13.5px] tabular-nums text-ink">{formatCents(expense.amountCents)}</span>
                  <button
                    type="button"
                    aria-label="Удалить расход"
                    onClick={() => setExpenseToDelete(expense)}
                    className="tab-press flex h-8 w-8 items-center justify-center rounded-pill text-[color:var(--danger)]"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </GlassCard>
          )}
        </Section>
      ) : null}

      {tab === 'debts' ? (
        <Section title="Долги клиентов">
          {(data?.debts.length ?? 0) === 0 ? (
            <EmptyState title="Все заказы оплачены" description="Здесь появятся заказы с непогашенным остатком." />
          ) : (
            <div className="flex flex-col gap-2">
              {data?.debts.map((debt) => (
                <GlassCard key={debt.orderId} soft onClick={() => navigate(`/orders/${debt.orderId}`)} className="flex items-center gap-3">
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-[14px] font-medium text-ink">{debt.clientName}</span>
                    <span className="text-[12px] text-ink-soft">№{debt.number} · {formatDayMonthShort(debt.deliverAt)}</span>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <span className="text-[14px] font-semibold tabular-nums text-[color:var(--warn)]">{formatCents(debt.dueCents)}</span>
                    <Chip tone="warn">долг</Chip>
                  </div>
                </GlassCard>
              ))}
            </div>
          )}
        </Section>
      ) : null}

      <Sheet
        open={expenseOpen}
        onClose={() => setExpenseOpen(false)}
        title="Новый расход"
        description="Не путайте с закупками: закупка увеличивает склад, расход — уменьшает прибыль"
        footer={
          <>
            <Button variant="secondary" fullWidth onClick={() => setExpenseOpen(false)}>
              Отмена
            </Button>
            <Button
              fullWidth
              disabled={(parseCents(draft.amount) ?? 0) <= 0}
              onClick={async () => {
                const amount = parseCents(draft.amount) ?? 0;
                const result = await recordExpense(profile.id, {
                  category: draft.category,
                  amountCents: amount,
                  note: draft.note,
                });
                if (!result.ok) {
                  notify(result.message, 'error');
                  return;
                }
                setExpenseOpen(false);
                notify('Расход записан', 'success');
              }}
            >
              Записать
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            {(Object.keys(EXPENSE_LABELS) as ExpenseCategory[]).map((category) => (
              <button
                key={category}
                type="button"
                onClick={() => setDraft({ ...draft, category })}
                className={
                  draft.category === category
                    ? 'tab-press rounded-pill bg-[color:var(--accent)]/60 px-3 py-2 text-[13px] font-semibold text-ink'
                    : 'tab-press glass rounded-pill px-3 py-2 text-[13px] text-ink-soft'
                }
              >
                {EXPENSE_LABELS[category]}
              </button>
            ))}
          </div>
          <Field label="Сумма, ₽">
            <Input
              value={draft.amount}
              onChange={(event) => setDraft({ ...draft, amount: event.target.value })}
              inputMode="decimal"
              placeholder="0"
              autoFocus
            />
          </Field>
          <Field label="Комментарий">
            <Input value={draft.note} onChange={(event) => setDraft({ ...draft, note: event.target.value })} />
          </Field>
        </div>
      </Sheet>

      <ConfirmDialog
        open={expenseToDelete !== null}
        danger
        title="Удалить расход?"
        message={`Запись на ${formatCents(expenseToDelete?.amountCents ?? 0)} перестанет учитываться в P&L.`}
        confirmLabel="Удалить"
        onCancel={() => setExpenseToDelete(null)}
        onConfirm={async () => {
          if (!expenseToDelete) return;
          const target = expenseToDelete.id;
          setExpenseToDelete(null);
          const result = await deleteExpense(profile.id, target);
          if (!result.ok) {
            notify(result.message, 'error');
            return;
          }
          notify('Расход удалён', 'success');
        }}
      />
    </div>
  );
}
