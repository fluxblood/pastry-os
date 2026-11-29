import { useMemo } from 'react';
import { ArrowUpRight, CalendarClock, Package, Plus, Settings as SettingsIcon, Share2, Wallet } from 'lucide-react';
import { formatCents, formatCentsShort } from '@/domain/money';
import { formatQty } from '@/domain/quantity';
import { formatDayMonth, formatRelativeDay, formatTime, formatWeekday } from '@/lib/date';
import { navigate } from '@/lib/router';
import { loadDashboard } from '@/services/analytics.service';
import { useSessionStore } from '@/store/session.store';
import { useAsyncQuery } from '@/hooks/useAsyncQuery';
import { Button, Chip, EmptyState, GlassCard, IconButton, Metric, PageHeader, Section, cn } from '@/ui';

const STATUS_LABELS: Record<string, string> = {
  draft: 'Черновик',
  confirmed: 'Подтверждён',
  in_progress: 'В работе',
  ready: 'Готов',
  delivered: 'Выдан',
  completed: 'Закрыт',
  cancelled: 'Отменён',
};

export function DashboardScreen() {
  const profile = useSessionStore((state) => state.profile);
  const settings = useSessionStore((state) => state.settings);

  const enabled = Boolean(profile && settings);
  const { data, loading } = useAsyncQuery(
    () => loadDashboard(profile!.id, settings?.backupReminderDays ?? 14),
    [profile?.id, settings?.backupReminderDays],
    { enabled },
  );

  const greeting = useMemo(() => {
    const hour = new Date().getHours();
    if (hour < 6) return 'Доброй ночи';
    if (hour < 12) return 'Доброе утро';
    if (hour < 18) return 'Добрый день';
    return 'Добрый вечер';
  }, []);

  if (!profile || !settings) return null;

  return (
    <div className="flex flex-col gap-5 px-4 pb-4 pt-2">
      <PageHeader
        title={`${greeting}, ${profile.name}`}
        subtitle={`${settings.brandName} · ${formatWeekday(Date.now())}, ${formatDayMonth(Date.now())}`}
        right={
          <IconButton label="Настройки" onClick={() => navigate('/settings')}>
            <SettingsIcon size={19} />
          </IconButton>
        }
      />

      {data?.backupOverdue ? (
        <GlassCard soft className="flex items-start gap-3 border-[color:var(--warn)]/40">
          <CalendarClock size={18} className="mt-0.5 shrink-0 text-[color:var(--warn)]" />
          <div className="flex flex-col gap-1">
            <p className="text-[14px] font-medium text-ink">Пора сделать резервную копию</p>
            <p className="text-[12.5px] leading-relaxed text-ink-soft">
              Данные живут только на этом устройстве. Экспорт появится на этапе 7 — пока напоминание.
            </p>
          </div>
        </GlassCard>
      ) : null}

      <div className="grid grid-cols-3 gap-2">
        <Button variant="secondary" size="sm" icon={<Plus size={16} />} onClick={() => navigate('/orders?new=1')}>
          Заказ
        </Button>
        <Button variant="secondary" size="sm" icon={<Package size={16} />} onClick={() => navigate('/inventory')}>
          Закупка
        </Button>
        <Button variant="secondary" size="sm" icon={<Share2 size={16} />} onClick={() => navigate('/showcase')}>
          Витрина
        </Button>
      </div>

      <GlassCard className="grid grid-cols-2 gap-4">
        <Metric label="Выручка за месяц" value={loading ? '—' : formatCentsShort(data?.revenueMonthCents ?? 0)} />
        <Metric
          label="Прибыль"
          value={loading ? '—' : formatCentsShort(data?.profitMonthCents ?? 0)}
          tone={(data?.profitMonthCents ?? 0) >= 0 ? 'ok' : 'danger'}
        />
        <Metric
          label="Долги клиентов"
          value={loading ? '—' : formatCentsShort(data?.receivablesCents ?? 0)}
          tone={(data?.receivablesCents ?? 0) > 0 ? 'warn' : 'neutral'}
        />
        <Metric
          label="Выдать сегодня"
          value={loading ? '—' : `${data?.todayOrders.length ?? 0}`}
          hint={data && data.overdueOrdersCount > 0 ? `просрочено: ${data.overdueOrdersCount}` : undefined}
          tone={data && data.overdueOrdersCount > 0 ? 'danger' : 'neutral'}
        />
      </GlassCard>

      <Section
        title="Сегодня"
        action={
          <button type="button" onClick={() => navigate('/calendar')} className="text-[13px] font-medium text-[color:var(--accent-ink)]">
            Календарь
          </button>
        }
      >
        {loading ? (
          <GlassCard soft className="h-20 animate-pulse">
            <span className="sr-only">Загрузка</span>
          </GlassCard>
        ) : (data?.todayOrders.length ?? 0) === 0 ? (
          <EmptyState
            icon={<CalendarClock size={22} />}
            title="На сегодня заказов нет"
            description="Когда появятся заказы, они будут здесь с временем выдачи и суммой."
          />
        ) : (
          <div className="flex flex-col gap-2">
            {data?.todayOrders.map((order) => (
              <GlassCard
                key={order.id}
                soft
                onClick={() => navigate(`/orders/${order.id}`)}
                className="flex items-center gap-3"
              >
                <div className="flex w-14 shrink-0 flex-col items-center">
                  <span className="text-[15px] font-semibold tabular-nums text-ink">{formatTime(order.deliverAt)}</span>
                  <span className="text-[11px] text-ink-dim">{formatQty(order.weightMilli, 'g')}</span>
                </div>
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[14.5px] font-medium text-ink">{order.clientName}</span>
                  <span className="text-[12px] text-ink-soft">№{order.number}</span>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <span className="text-[14px] font-semibold tabular-nums text-ink">{formatCents(order.priceCents)}</span>
                  <Chip tone={order.status === 'ready' ? 'ok' : 'neutral'}>{STATUS_LABELS[order.status] ?? order.status}</Chip>
                </div>
              </GlassCard>
            ))}
          </div>
        )}
      </Section>

      <Section
        title="Склад"
        action={
          <button type="button" onClick={() => navigate('/inventory')} className="text-[13px] font-medium text-[color:var(--accent-ink)]">
            Открыть
          </button>
        }
      >
        <GlassCard soft className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-ink-soft">
              <Package size={17} />
              <span className="text-[13.5px]">Стоимость остатков</span>
            </div>
            <span className="text-[16px] font-semibold tabular-nums text-ink">{formatCents(data?.stockValueCents ?? 0)}</span>
          </div>
          <div className="h-px bg-[color:var(--stroke-soft)]" />
          <div className="flex items-center justify-between gap-3 text-[13px]">
            <span className="text-ink-soft">Продуктов</span>
            <span className="tabular-nums text-ink">{data?.productsCount ?? 0}</span>
          </div>
          <div className="flex items-center justify-between gap-3 text-[13px]">
            <span className="text-ink-soft">Ниже минимума</span>
            <span className={cn('tabular-nums', (data?.lowStockCount ?? 0) > 0 ? 'text-[color:var(--warn)]' : 'text-ink')}>
              {data?.lowStockCount ?? 0}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3 text-[13px]">
            <span className="text-ink-soft">Рецептов</span>
            <span className="tabular-nums text-ink">{data?.recipesCount ?? 0}</span>
          </div>
          <div className="flex items-center justify-between gap-3 text-[13px]">
            <span className="text-ink-soft">Клиентов</span>
            <span className="tabular-nums text-ink">{data?.clientsCount ?? 0}</span>
          </div>
        </GlassCard>
      </Section>

      <Section
        title="Ближайшие"
        action={
          <button type="button" onClick={() => navigate('/orders')} className="text-[13px] font-medium text-[color:var(--accent-ink)]">
            Все заказы
          </button>
        }
      >
        {(data?.upcomingOrders.length ?? 0) === 0 ? (
          <GlassCard soft className="flex items-center justify-between gap-3">
            <div className="flex flex-col">
              <span className="text-[14px] font-medium text-ink">Пока пусто</span>
              <span className="text-[12px] text-ink-soft">Новые заказы появятся здесь</span>
            </div>
            <Button variant="secondary" size="sm" icon={<ArrowUpRight size={16} />} onClick={() => navigate('/orders/new')}>
              Заказ
            </Button>
          </GlassCard>
        ) : (
          <div className="flex flex-col gap-2">
            {data?.upcomingOrders.map((order) => (
              <GlassCard key={order.id} soft onClick={() => navigate(`/orders/${order.id}`)} className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 flex-col">
                  <span className="truncate text-[14px] font-medium text-ink">{order.clientName}</span>
                  <span className="text-[12px] text-ink-soft">
                    {formatRelativeDay(order.deliverAt)} · {formatQty(order.weightMilli, 'g')}
                  </span>
                </div>
                <span className="text-[14px] font-semibold tabular-nums text-ink">{formatCents(order.priceCents)}</span>
              </GlassCard>
            ))}
          </div>
        )}
      </Section>

      <GlassCard soft className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-ink-soft">
          <Wallet size={17} />
          <span className="text-[13.5px]">Финансы месяца</span>
        </div>
        <Button variant="ghost" size="sm" onClick={() => navigate('/finance')}>
          Отчёт
        </Button>
      </GlassCard>
    </div>
  );
}
