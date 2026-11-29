import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ChevronLeft, KeyRound, Plus, Trash2, UserRound } from 'lucide-react';
import { parseCents, formatBpAsPercent } from '@/domain/money';
import { navigate } from '@/lib/router';
import {
  PROFILE_COLORS,
  PROFILE_EMOJIS,
  clearPin,
  deleteProfile,
  profileDataCounts,
  setPin,
  updateProfile,
} from '@/services/profile.service';
import { updateSettings } from '@/services/settings.service';
import { applySettingsResult, useSessionStore } from '@/store/session.store';
import { useUiStore } from '@/store/ui.store';
import { BackupSection } from '@/features/backup/BackupSection';
import {
  Button,
  Chip,
  ConfirmDialog,
  Field,
  GlassCard,
  IconButton,
  Input,
  PageHeader,
  Section,
  Segmented,
  Sheet,
  Switch,
  cn,
} from '@/ui';

const settingsFormSchema = z.object({
  brandName: z.string().trim().min(1, 'Укажите название'),
  markupPercent: z.string().refine((value) => {
    const parsed = Number(value.replace(',', '.'));
    return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1000;
  }, 'Наценка от 0 до 1000 %'),
  laborRateRub: z.string().refine((value) => {
    const parsed = Number(value.replace(',', '.'));
    return Number.isFinite(parsed) && parsed >= 0 && parsed <= 100_000;
  }, 'Ставка от 0 до 100 000 ₽'),
  backupReminderDays: z.string().refine((value) => {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed >= 1 && parsed <= 365;
  }, 'От 1 до 365 дней'),
  deductOnConfirm: z.boolean(),
  laborScalesWithWeight: z.boolean(),
});

type SettingsForm = z.infer<typeof settingsFormSchema>;

export function SettingsScreen() {
  const profile = useSessionStore((state) => state.profile);
  const settings = useSessionStore((state) => state.settings);
  const { setProfile, signOut, refreshProfiles, reloadSettings } = useSessionStore();
  const notify = useUiStore((state) => state.notify);
  const setTheme = useUiStore((state) => state.setTheme);

  const [pinSheetOpen, setPinSheetOpen] = useState(false);
  const [pinDraft, setPinDraft] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [profileName, setProfileName] = useState(profile?.name ?? '');
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [storage, setStorage] = useState<{ used: string; total: string; ratio: number; persisted: boolean } | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const estimate = await navigator.storage?.estimate?.();
        const persisted = (await navigator.storage?.persisted?.()) ?? false;
        if (!alive || !estimate) return;
        const used = estimate.usage ?? 0;
        const total = estimate.quota ?? 0;
        const megabytes = (value: number) => `${(value / 1024 / 1024).toFixed(1)} МБ`;
        setStorage({
          used: megabytes(used),
          total: megabytes(total),
          ratio: total > 0 ? used / total : 0,
          persisted,
        });
      } catch {
        // браузер не поддерживает storage.estimate — просто не показываем
      }
    };
    void load();
    return () => {
      alive = false;
    };
  }, []);

  const form = useForm<SettingsForm>({
    resolver: zodResolver(settingsFormSchema),
    defaultValues: {
      brandName: '',
      markupPercent: '220',
      laborRateRub: '600',
      backupReminderDays: '14',
      deductOnConfirm: true,
      laborScalesWithWeight: true,
    },
  });

  useEffect(() => {
    if (!settings) return;
    form.reset({
      brandName: settings.brandName,
      markupPercent: String(settings.defaultMarkupBp / 100),
      laborRateRub: String(settings.laborRatePerHourCents / 100),
      backupReminderDays: String(settings.backupReminderDays),
      deductOnConfirm: settings.deductOnConfirm,
      laborScalesWithWeight: settings.laborScalesWithWeight,
    });
    setProfileName(profile?.name ?? '');
    setTheme(settings.theme);
  }, [settings, profile?.name, form, setTheme]);

  useEffect(() => {
    if (!profile) return;
    void profileDataCounts(profile.id).then(setCounts);
  }, [profile]);

  if (!profile || !settings) return null;

  const totalRecords = counts ? Object.values(counts).reduce((sum, value) => sum + value, 0) : 0;

  return (
    <div className="flex flex-col gap-5 px-4 pb-4 pt-2">
      <PageHeader
        title="Настройки"
        subtitle="Профиль, бренд и правила расчёта"
        right={
          <IconButton label="Назад" onClick={() => navigate('/')}>
            <ChevronLeft size={20} />
          </IconButton>
        }
      />

      <Section title="Профиль">
        <GlassCard className="flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <span
              className="flex h-11 w-11 items-center justify-center rounded-md text-[22px]"
              style={{ background: `color-mix(in srgb, ${profile.color} 45%, transparent)` }}
            >
              {profile.emoji}
            </span>
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[15px] font-semibold text-ink">{profile.name}</span>
              <span className="text-[12px] text-ink-soft">
                {profile.role === 'owner' ? 'Владелец' : 'Помощник'} · записей: {totalRecords}
              </span>
            </div>
            {profile.pinHash ? <Chip tone="accent">PIN</Chip> : null}
          </div>

          <Field label="Имя профиля">
            <Input
              value={profileName}
              onChange={(event) => setProfileName(event.target.value)}
              maxLength={40}
              placeholder="Имя"
            />
          </Field>
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={async () => {
                const result = await updateProfile(profile.id, { name: profileName });
                if (!result.ok) {
                  notify(result.message, 'error');
                  return;
                }
                setProfile(result.data);
                await refreshProfiles();
                notify('Имя профиля обновлено', 'success');
              }}
            >
              Сохранить имя
            </Button>
            <Button size="sm" variant="ghost" icon={<UserRound size={16} />} onClick={() => signOut()}>
              Сменить профиль
            </Button>
          </div>

          <div className="flex flex-col gap-2">
            <span className="px-1 text-[13px] font-medium text-ink-soft">Аватар</span>
            <div className="flex flex-wrap gap-2">
              {PROFILE_EMOJIS.map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={async () => {
                    const result = await updateProfile(profile.id, { emoji: value });
                    if (result.ok) setProfile(result.data);
                  }}
                  className="tab-press flex h-10 w-10 items-center justify-center rounded-md bg-[color:var(--bg-sunken)] text-[18px]"
                  aria-label={`Аватар ${value}`}
                >
                  {value}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              {PROFILE_COLORS.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-label={`Цвет ${value}`}
                  onClick={async () => {
                    const result = await updateProfile(profile.id, { color: value });
                    if (result.ok) setProfile(result.data);
                  }}
                  className="h-7 w-7 rounded-full border-2 border-transparent"
                  style={{ background: value, outline: profile.color === value ? '2px solid var(--ink)' : 'none' }}
                />
              ))}
            </div>
          </div>

          <div className="flex gap-2">
            <Button variant="secondary" size="sm" icon={<KeyRound size={16} />} onClick={() => setPinSheetOpen(true)}>
              {profile.pinHash ? 'PIN' : 'Задать PIN'}
            </Button>
            <Button variant="secondary" size="sm" icon={<Plus size={16} />} onClick={() => signOut()}>
              Профиль
            </Button>
            <Button variant="danger" size="sm" icon={<Trash2 size={16} />} onClick={() => setDeleteOpen(true)}>
              Удалить
            </Button>
          </div>
        </GlassCard>
      </Section>

      <Section title="Бренд и расчёты">
        <GlassCard className="flex flex-col gap-3">
          <form className="flex flex-col gap-3" onSubmit={form.handleSubmit(onSubmit)}>
            <Field label="Название бренда" error={form.formState.errors.brandName?.message}>
              <Input {...form.register('brandName')} placeholder="Danatela Cake" />
            </Field>

            <div className="grid grid-cols-2 gap-3">
              <Field label="Наценка, %" error={form.formState.errors.markupPercent?.message} hint={`сейчас ${formatBpAsPercent(settings.defaultMarkupBp)}`}>
                <Input {...form.register('markupPercent')} inputMode="decimal" />
              </Field>
              <Field label="Труд, ₽/час" error={form.formState.errors.laborRateRub?.message}>
                <Input {...form.register('laborRateRub')} inputMode="decimal" />
              </Field>
            </div>

            <Switch
              checked={form.watch('deductOnConfirm')}
              onChange={(value) => form.setValue('deductOnConfirm', value, { shouldDirty: true })}
              label="Списывать при подтверждении"
              hint="Иначе списание произойдёт при старте производства"
            />
            <Switch
              checked={form.watch('laborScalesWithWeight')}
              onChange={(value) => form.setValue('laborScalesWithWeight', value, { shouldDirty: true })}
              label="Труд пропорционален весу"
              hint="Выключите, если время не зависит от размера торта"
            />

            <div className="flex flex-col gap-1.5">
              <span className="px-1 text-[13px] font-medium text-ink-soft">Тема</span>
              <Segmented
                value={settings.theme}
                options={[
                  { value: 'system', label: 'Системная' },
                  { value: 'light', label: 'Светлая' },
                  { value: 'dark', label: 'Тёмная' },
                ]}
                onChange={(value) => {
                  void updateSettings(profile.id, { theme: value }).then((result) => {
                    if (applySettingsResult(result)) {
                      setTheme(value);
                      notify('Тема сохранена', 'success');
                    }
                  });
                }}
              />
            </div>

            <Button type="submit" size="lg" fullWidth loading={form.formState.isSubmitting}>
              Сохранить настройки
            </Button>
          </form>
        </GlassCard>
      </Section>

      <BackupSection />

      <Section title="О приложении">
        <GlassCard soft className="flex flex-col gap-2 text-[13.5px] text-ink-soft">
          <div className="flex items-center justify-between">
            <span>Схема базы</span>
            <span className="tabular-nums text-ink">v2</span>
          </div>
          <div className="flex items-center justify-between">
            <span>Версия приложения</span>
            <span className="tabular-nums text-ink">0.1.0</span>
          </div>
          <div className="flex items-center justify-between">
            <span>Занято на устройстве</span>
            <span className={cn('tabular-nums', storage && storage.ratio > 0.8 ? 'text-[color:var(--warn)]' : 'text-ink')}>
              {storage ? `${storage.used} / ${storage.total}` : '—'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>Защита от автоочистки</span>
            <span className={storage?.persisted ? 'text-[color:var(--ok)]' : 'text-[color:var(--warn)]'}>
              {storage?.persisted ? 'включена' : 'нет'}
            </span>
          </div>
          {storage && storage.ratio > 0.8 ? (
            <p className="text-[12px] leading-relaxed text-[color:var(--warn)]">
              Хранилище заполнено почти полностью. Сделайте резервную копию и удалите старые фотографии.
            </p>
          ) : null}
          <p className="pt-1 text-[12.5px] leading-relaxed text-ink-dim">
            Все данные хранятся в IndexedDB на этом устройстве. Не очищайте данные сайта в Safari —
            вместо этого делайте резервные копии.
          </p>
        </GlassCard>
      </Section>

      <Sheet
        open={pinSheetOpen}
        onClose={() => {
          setPinSheetOpen(false);
          setPinDraft('');
        }}
        title={profile.pinHash ? 'Новый PIN' : 'PIN профиля'}
        description="Четыре цифры. Хранится только хеш (PBKDF2)."
        footer={
          <>
            <Button
              variant="secondary"
              fullWidth
              onClick={async () => {
                if (!profile.pinHash) return;
                const result = await clearPin(profile.id);
                if (result.ok) {
                  notify('PIN отключён', 'success');
                  await refreshProfiles();
                  const fresh = useSessionStore.getState().profiles.find((item) => item.id === profile.id);
                  if (fresh) setProfile(fresh);
                  setPinSheetOpen(false);
                  setPinDraft('');
                }
              }}
            >
              {profile.pinHash ? 'Отключить' : 'Отмена'}
            </Button>
            <Button
              fullWidth
              disabled={pinDraft.length !== 4}
              onClick={async () => {
                const result = await setPin(profile.id, pinDraft);
                if (!result.ok) {
                  notify(result.message, 'error');
                  return;
                }
                notify('PIN сохранён', 'success');
                await refreshProfiles();
                const fresh = useSessionStore.getState().profiles.find((item) => item.id === profile.id);
                if (fresh) setProfile(fresh);
                setPinSheetOpen(false);
                setPinDraft('');
              }}
            >
              Сохранить
            </Button>
          </>
        }
      >
        <Input
          value={pinDraft}
          onChange={(event) => setPinDraft(event.target.value.replace(/\D/g, '').slice(0, 4))}
          inputMode="numeric"
          type="password"
          placeholder="••••"
          autoFocus
        />
      </Sheet>

      <ConfirmDialog
        open={deleteOpen}
        danger
        title={`Удалить профиль «${profile.name}»?`}
        message={`Будут удалены все данные профиля: ${totalRecords} записей (склад, рецепты, заказы, финансы). Действие необратимо.`}
        confirmLabel="Удалить всё"
        onCancel={() => setDeleteOpen(false)}
        onConfirm={async () => {
          const result = await deleteProfile(profile.id, { hard: true });
          setDeleteOpen(false);
          if (!result.ok) {
            notify(result.message, 'error');
            return;
          }
          notify('Профиль удалён', 'success');
          signOut();
          await refreshProfiles();
        }}
      />
    </div>
  );

  async function onSubmit(values: SettingsForm) {
    const markup = Number(values.markupPercent.replace(',', '.'));
    const laborRub = Number(values.laborRateRub.replace(',', '.'));
    const reminder = Number(values.backupReminderDays);
    const result = await updateSettings(profile!.id, {
      brandName: values.brandName.trim(),
      defaultMarkupBp: Math.round(markup * 100),
      laborRatePerHourCents: parseCents(String(laborRub)) ?? 0,
      backupReminderDays: reminder,
      deductOnConfirm: values.deductOnConfirm,
      laborScalesWithWeight: values.laborScalesWithWeight,
    });
    if (!applySettingsResult(result)) {
      notify(result.ok ? 'Не удалось сохранить' : result.message, 'error');
      return;
    }
    notify('Настройки сохранены', 'success');
    await reloadSettings();
  }
}
