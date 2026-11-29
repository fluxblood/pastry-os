import { useState } from 'react';
import { Delete, Lock, Plus, ShieldCheck } from 'lucide-react';
import { useSessionStore } from '@/store/session.store';
import { PROFILE_COLORS, PROFILE_EMOJIS, createProfile } from '@/services/profile.service';
import { Button, Field, GlassCard, Input, cn } from '@/ui';
import { useUiStore } from '@/store/ui.store';

export function ProfilesGate() {
  const { ready, profiles, profile, locked, init, selectProfile, unlock, signOut, refreshProfiles } = useSessionStore();
  const notify = useUiStore((state) => state.notify);
  const [name, setName] = useState('Кондитер');
  const [pin, setPin] = useState('');
  const [emoji, setEmoji] = useState<string>(PROFILE_EMOJIS[0]);
  const [color, setColor] = useState<string>(PROFILE_COLORS[0]);
  const [busy, setBusy] = useState(false);

  const pinError = useSessionStore((state) => state.pinError);

  if (!ready) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center text-ink-soft">
        <span className="animate-pulse text-[15px]">Открываем базу…</span>
      </div>
    );
  }

  /* ------------------------- PIN-экран выбранного профиля ------------------------ */
  if (profile && locked) {
    return (
      <div className="flex min-h-[100dvh] flex-col justify-center gap-6 px-6 py-10">
        <div className="flex flex-col items-center gap-3">
          <div
            className="flex h-16 w-16 items-center justify-center rounded-xl text-[30px] shadow-soft"
            style={{ background: `color-mix(in srgb, ${profile.color} 42%, transparent)` }}
          >
            {profile.emoji}
          </div>
          <div className="text-center">
            <p className="text-[18px] font-semibold text-ink">{profile.name}</p>
            <p className="text-[13px] text-ink-soft">Введите PIN, чтобы продолжить</p>
          </div>
        </div>

        <div className="mx-auto flex w-full max-w-[320px] flex-col gap-3">
          <div className="flex justify-center gap-2">
            {[0, 1, 2, 3].map((index) => (
              <span
                key={index}
                className={cn(
                  'h-3.5 w-3.5 rounded-full border border-[color:var(--stroke-strong)]',
                  pin.length > index && 'bg-[color:var(--accent-strong)]',
                )}
              />
            ))}
          </div>
          <input
            autoFocus
            value={pin}
            onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 4))}
            inputMode="numeric"
            type="password"
            aria-label="PIN"
            className="sr-only"
          />
          <PinPad
            onDigit={(digit) => setPin((current) => (current + digit).slice(0, 4))}
            onBackspace={() => setPin((current) => current.slice(0, -1))}
          />
          {pinError ? <p className="text-center text-[13px] text-[color:var(--danger)]">{pinError}</p> : null}
          <Button
            size="lg"
            fullWidth
            disabled={pin.length !== 4}
            onClick={async () => {
              const success = await unlock(pin);
              if (success) setPin('');
            }}
          >
            Войти
          </Button>
          <Button variant="ghost" onClick={signOut}>
            Другой профиль
          </Button>
        </div>
      </div>
    );
  }

  /* ------------------------------ создание профиля ----------------------------- */
  if (profiles.length === 0) {
    return (
      <div className="flex min-h-[100dvh] flex-col justify-center gap-5 px-5 py-10">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-xl bg-[color:color-mix(in_srgb,var(--accent)_38%,transparent)] text-[30px]">
            🎂
          </div>
          <h1 className="text-[24px] font-semibold tracking-[-0.02em] text-ink">Pastry OS</h1>
          <p className="max-w-[30ch] text-[13px] leading-relaxed text-ink-soft">
            Локальный учёт кондитерской: склад, рецепты, заказы и финансы. Данные остаются на устройстве.
          </p>
        </div>

        <GlassCard className="flex flex-col gap-4">
          <Field label="Как вас зовут">
            <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Например, Дана" maxLength={40} />
          </Field>

          <div className="flex flex-col gap-2">
            <span className="px-1 text-[13px] font-medium text-ink-soft">Аватар</span>
            <div className="flex gap-2">
              {PROFILE_EMOJIS.map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setEmoji(value)}
                  className={cn(
                    'tab-press flex h-11 w-11 items-center justify-center rounded-md text-[20px]',
                    emoji === value ? 'bg-[color:var(--accent)]/50 ring-1 ring-[color:var(--accent-strong)]' : 'bg-[color:var(--bg-sunken)]',
                  )}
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
                  onClick={() => setColor(value)}
                  className={cn(
                    'h-8 w-8 rounded-full border-2 transition-transform',
                    color === value ? 'scale-110 border-[color:var(--ink)]' : 'border-transparent',
                  )}
                  style={{ background: value }}
                />
              ))}
            </div>
          </div>

          <Field label="PIN (необязательно)" hint="Четыре цифры. Защищает профиль от случайного входа.">
            <Input
              value={pin}
              onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 4))}
              inputMode="numeric"
              placeholder="••••"
              type="password"
            />
          </Field>

          <Button
            size="lg"
            fullWidth
            loading={busy}
            disabled={name.trim().length === 0}
            onClick={async () => {
              setBusy(true);
              const result = await createProfile({ name, emoji, color, pin: pin || undefined });
              setBusy(false);
              if (!result.ok) {
                notify(result.message, 'error');
                return;
              }
              await refreshProfiles();
              await selectProfile(result.data.id);
            }}
          >
            Создать профиль
          </Button>
        </GlassCard>

        <p className="text-center text-[12px] leading-relaxed text-ink-dim">
          Нет сети — не проблема: приложение работает офлайн, данные хранятся в браузере.
        </p>
      </div>
    );
  }

  /* ------------------------------- выбор профиля ------------------------------- */
  return (
    <div className="flex min-h-[100dvh] flex-col justify-center gap-5 px-5 py-10">
      <div className="flex flex-col items-center gap-2 text-center">
        <h1 className="text-[22px] font-semibold text-ink">Кто за рабочим столом?</h1>
        <p className="text-[13px] text-ink-soft">У каждого профиля свой склад, рецепты и заказы</p>
      </div>

      <div className="flex flex-col gap-2">
        {profiles.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={async () => {
              await selectProfile(item.id);
            }}
            className="tab-press glass flex items-center gap-3 rounded-lg p-3.5 text-left"
          >
            <span
              className="flex h-11 w-11 items-center justify-center rounded-md text-[22px]"
              style={{ background: `color-mix(in srgb, ${item.color} 45%, transparent)` }}
            >
              {item.emoji}
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[15px] font-semibold text-ink">{item.name}</span>
              <span className="text-[12px] text-ink-soft">
                {item.role === 'owner' ? 'Владелец' : 'Помощник'}
                {item.pinHash ? ' · PIN' : ''}
              </span>
            </span>
            {item.pinHash ? <Lock size={16} className="text-ink-dim" /> : <ShieldCheck size={16} className="text-ink-dim" />}
          </button>
        ))}
      </div>

      <Button
        variant="secondary"
        size="lg"
        fullWidth
        icon={<Plus size={18} />}
        onClick={async () => {
          const created = await createProfile({ name: `Профиль ${profiles.length + 1}` });
          if (!created.ok) {
            notify(created.message, 'error');
            return;
          }
          await refreshProfiles();
          await selectProfile(created.data.id);
        }}
      >
        Добавить профиль
      </Button>

      <button type="button" onClick={() => void init()} className="text-[13px] text-ink-soft">
        Обновить список
      </button>
    </div>
  );
}

function PinPad({ onDigit, onBackspace }: { onDigit: (digit: string) => void; onBackspace: () => void }) {
  const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
  return (
    <div className="grid grid-cols-3 gap-2">
      {digits.map((digit) => (
        <button
          key={digit}
          type="button"
          onClick={() => onDigit(digit)}
          className="tab-press h-14 rounded-md bg-[color:var(--bg-elevated)] text-[20px] font-medium text-ink"
        >
          {digit}
        </button>
      ))}
      <span />
      <button
        type="button"
        onClick={() => onDigit('0')}
        className="tab-press h-14 rounded-md bg-[color:var(--bg-elevated)] text-[20px] font-medium text-ink"
      >
        0
      </button>
      <button
        type="button"
        onClick={onBackspace}
        aria-label="Стереть"
        className="tab-press flex h-14 items-center justify-center rounded-md text-ink-soft"
      >
        <Delete size={20} />
      </button>
    </div>
  );
}
