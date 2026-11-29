import { useEffect, useRef, useState } from 'react';
import { Database, Download, HardDriveDownload, ShieldCheck, Upload } from 'lucide-react';
import type { BackupSnapshot, Id, IntegrityReport } from '@/domain/types';
import { formatFullDate } from '@/lib/date';
import { countLabel } from '@/lib/format';
import {
  createBackup,
  importBackup,
  lastBackupAgeDays,
  listBackups,
  listSnapshots,
  restoreSnapshot,
  validateBackup,
} from '@/services/backup.service';
import { checkIntegrity, repairStock } from '@/services/integrity.service';
import { useAsyncQuery } from '@/hooks/useAsyncQuery';
import { useSessionStore } from '@/store/session.store';
import { useUiStore } from '@/store/ui.store';
import { Button, Chip, ConfirmDialog, Field, GlassCard, Input, Section, Sheet, cn } from '@/ui';

function downloadText(name: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function BackupSection() {
  const profile = useSessionStore((state) => state.profile);
  const selectProfile = useSessionStore((state) => state.selectProfile);
  const refreshProfiles = useSessionStore((state) => state.refreshProfiles);
  const notify = useUiStore((state) => state.notify);

  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState('');
  const [exportOpen, setExportOpen] = useState(false);
  const [pending, setPending] = useState<{ json: string; counts: Record<string, number>; warnings: string[] } | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [importMode, setImportMode] = useState<'newProfile' | 'replaceCurrent'>('newProfile');
  const [report, setReport] = useState<IntegrityReport | null>(null);

  const info = useAsyncQuery(
    async () => {
      const profileId = profile!.id;
      const [backups, snapshots, age] = await Promise.all([
        listBackups(profileId),
        listSnapshots(profileId),
        lastBackupAgeDays(profileId),
      ]);
      return { backups, snapshots, age };
    },
    [profile?.id],
    { enabled: Boolean(profile) },
  );

  useEffect(() => {
    setReport(null);
  }, [profile?.id]);

  if (!profile) return null;

  const age = info.data?.age ?? null;
  const backups = info.data?.backups ?? [];
  const snapshots: BackupSnapshot[] = info.data?.snapshots ?? [];

  const doExport = async (withPassword: boolean) => {
    setBusy(true);
    const result = await createBackup(profile.id, {
      includePhotos: true,
      password: withPassword && password.trim() ? password.trim() : undefined,
    });
    setBusy(false);
    if (!result.ok) {
      notify(result.message, 'error');
      return;
    }
    downloadText(result.data.fileName, result.data.json);
    setExportOpen(false);
    setPassword('');
    notify('Файл копии сохранён', 'success');
  };

  return (
    <Section title="Резервные копии">
      <GlassCard className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-ink-soft">
            <Database size={17} />
            <span className="text-[13.5px]">Последняя копия</span>
          </div>
          <span className={cn('text-[13px] tabular-nums', age === null ? 'text-[color:var(--warn)]' : 'text-ink')}>
            {age === null ? 'ещё не делали' : age === 0 ? 'сегодня' : `${countLabel(age, ['день', 'дня', 'дней'])} назад`}
          </span>
        </div>

        <div className="flex gap-2">
          <Button size="sm" variant="secondary" icon={<Download size={16} />} loading={busy} onClick={() => setExportOpen(true)}>
            Экспорт
          </Button>
          <Button size="sm" variant="secondary" icon={<Upload size={16} />} onClick={() => fileRef.current?.click()}>
            Импорт
          </Button>
        </div>

        <p className="text-[12px] leading-relaxed text-ink-dim">
          Данные хранятся только на этом устройстве. Бэкап — один JSON-файл со всеми таблицами
          и фотографиями, с контрольной суммой SHA-256. Импорт проверяет целостность и откатывается
          целиком при ошибке.
        </p>

        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            setBusy(true);
            const text = await file.text();
            const validated = await validateBackup(text);
            setBusy(false);
            if (!validated.ok) {
              notify(validated.message, 'error');
              return;
            }
            setPending({ json: text, counts: validated.data.payload.counts, warnings: validated.data.warnings });
            setImportMode('newProfile');
          }}
        />

        {backups.length > 0 ? (
          <div className="flex flex-col gap-1 border-t border-[color:var(--stroke-soft)] pt-2 text-[12px] text-ink-soft">
            {backups.slice(0, 3).map((item) => (
              <div key={item.id} className="flex items-center justify-between gap-2">
                <span className="truncate">{item.fileName}</span>
                <span className="shrink-0 tabular-nums text-ink-dim">{formatFullDate(item.createdAt)}</span>
              </div>
            ))}
          </div>
        ) : null}
      </GlassCard>

      <GlassCard soft className="flex flex-col gap-3">
        <div className="flex items-center gap-2 text-ink-soft">
          <ShieldCheck size={17} />
          <span className="text-[13.5px]">Целостность базы</span>
        </div>

        {report ? (
          <div className="flex flex-col gap-1">
            {report.ok ? (
              <Chip tone="ok">проблем не найдено</Chip>
            ) : (
              <>
                <Chip tone="danger">
                  проблем: {report.issues.filter((issue) => issue.severity === 'error').length}
                </Chip>
                {report.issues.slice(0, 5).map((issue, index) => (
                  <span key={`${issue.kind}-${index}`} className="text-[12px] text-ink-soft">
                    · {issue.message}
                  </span>
                ))}
                {report.issues.some((issue) => issue.kind === 'stock_mismatch') ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      const result = await repairStock(profile.id);
                      if (!result.ok) {
                        notify(result.message, 'error');
                        return;
                      }
                      notify(`Остатки пересчитаны: ${result.data.fixed}`, 'success');
                      const next = await checkIntegrity(profile.id);
                      setReport(next.ok ? next.data : null);
                    }}
                  >
                    Пересчитать остатки из журнала
                  </Button>
                ) : null}
              </>
            )}
          </div>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            onClick={async () => {
              const result = await checkIntegrity(profile.id);
              if (!result.ok) {
                notify(result.message, 'error');
                return;
              }
              setReport(result.data);
              notify(result.data.ok ? 'Проверка пройдена' : 'Найдены проблемы', result.data.ok ? 'success' : 'error');
            }}
          >
            Проверить
          </Button>
        )}
      </GlassCard>

      {snapshots.length > 0 ? (
        <GlassCard soft className="flex flex-col gap-2">
          <div className="flex items-center gap-2 text-ink-soft">
            <HardDriveDownload size={17} />
            <span className="text-[13.5px]">Автоснимки перед обновлением</span>
          </div>
          {snapshots.slice(0, 3).map((snapshot) => (
            <div key={snapshot.id} className="flex items-center justify-between gap-2 text-[12.5px]">
              <span className="text-ink-soft">
                {formatFullDate(snapshot.createdAt)} · {(snapshot.sizeBytes / 1024).toFixed(0)} КБ
              </span>
              <button
                type="button"
                className="text-[12.5px] font-medium text-[color:var(--accent-ink)]"
                onClick={async () => {
                  const result = await restoreSnapshot(profile.id, snapshot.id);
                  if (!result.ok) {
                    notify(result.message, 'error');
                    return;
                  }
                  notify('Данные восстановлены из снимка', 'success');
                  await refreshProfiles();
                }}
              >
                восстановить
              </button>
            </div>
          ))}
        </GlassCard>
      ) : null}

      <Sheet
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        title="Экспорт данных"
        description="JSON-файл со всеми таблицами и фотографиями профиля"
        footer={
          <>
            <Button variant="secondary" fullWidth loading={busy} onClick={() => void doExport(false)}>
              Без пароля
            </Button>
            <Button fullWidth loading={busy} onClick={() => void doExport(true)} disabled={password.trim().length < 4}>
              Зашифровать
            </Button>
          </>
        }
      >
        <Field label="Пароль (необязательно)" hint="минимум 4 символа, AES-GCM">
          <Input value={password} onChange={(event) => setPassword(event.target.value)} placeholder="пароль" />
        </Field>
      </Sheet>

      <Sheet
        open={pending !== null}
        onClose={() => setPending(null)}
        title="Восстановление из копии"
        description="Проверка целостности пройдена"
        footer={
          <>
            <Button variant="secondary" fullWidth onClick={() => setPending(null)}>
              Отмена
            </Button>
            <Button variant="danger" fullWidth onClick={() => setConfirmOpen(true)}>
              Восстановить
            </Button>
          </>
        }
      >
        {pending ? (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1 text-[13px] text-ink-soft">
              {Object.entries(pending.counts)
                .filter(([, count]) => count > 0)
                .slice(0, 6)
                .map(([table, count]) => (
                  <div key={table} className="flex items-center justify-between">
                    <span>{table}</span>
                    <span className="tabular-nums text-ink">{count}</span>
                  </div>
                ))}
            </div>

            {pending.warnings.length > 0 ? (
              <div className="flex flex-col gap-1">
                {pending.warnings.map((warning) => (
                  <span key={warning} className="text-[12px] text-[color:var(--warn)]">
                    · {warning}
                  </span>
                ))}
              </div>
            ) : null}

            <div className="flex gap-2">
              <Button
                size="sm"
                variant={importMode === 'newProfile' ? 'primary' : 'secondary'}
                onClick={() => setImportMode('newProfile')}
              >
                В новый профиль
              </Button>
              <Button
                size="sm"
                variant={importMode === 'replaceCurrent' ? 'primary' : 'secondary'}
                onClick={() => setImportMode('replaceCurrent')}
              >
                Заменить текущий
              </Button>
            </div>

            <p className="text-[12px] leading-relaxed text-ink-dim">
              «В новый профиль» не трогает текущие данные. «Заменить текущий» удалит данные профиля
              «{profile.name}» и заменит их копией.
            </p>
          </div>
        ) : null}
      </Sheet>

      <ConfirmDialog
        open={confirmOpen}
        danger
        title="Восстановить данные?"
        message={
          importMode === 'replaceCurrent'
            ? `Все данные профиля «${profile.name}» будут заменены содержимым копии.`
            : 'Копия будет добавлена новым профилем, текущие данные останутся.'
        }
        confirmLabel="Восстановить"
        onCancel={() => setConfirmOpen(false)}
        onConfirm={async () => {
          if (!pending) return;
          setConfirmOpen(false);
          setBusy(true);
          const result = await importBackup(pending.json, {
            mode: importMode,
            profileId: profile.id,
          });
          setBusy(false);
          setPending(null);
          if (!result.ok) {
            notify(result.message, 'error');
            return;
          }
          notify('Данные восстановлены', 'success');
          await refreshProfiles();
          if (importMode === 'newProfile') await selectProfile(result.data.profileId as Id);
        }}
      />

      <p className="px-1 text-[11.5px] leading-relaxed text-ink-dim">
        Страховка от вытеснения данных: Safari может очистить IndexedDB после недели без визитов.
        Держите файл копии вне устройства.
      </p>
    </Section>
  );
}
