import { Circle, Loader2, Pencil, Plus, Square, Trash2 } from 'lucide-react';
import type { ShortcutItem } from '@gemini-chrome/shared';
import { M3Switch } from '../../../components/M3Switch';
import type { TFunction } from '../../../i18n';

interface ShortcutsSectionProps {
  t: TFunction;
  shortcuts: ShortcutItem[];
  isRecording: boolean;
  recordedStepCount: number;
  recordingDomain?: string;
  recordingBusy: boolean;
  onOpenNewShortcut: () => void;
  onOpenEditShortcut: (item: ShortcutItem) => void;
  onRemoveShortcut: (item: ShortcutItem) => void;
  onToggleShortcut: (id: string) => void;
  onToggleWorkflowRecording: () => void;
}

export function ShortcutsSection({
  t,
  shortcuts,
  isRecording,
  recordedStepCount,
  recordingDomain,
  recordingBusy,
  onOpenNewShortcut,
  onOpenEditShortcut,
  onRemoveShortcut,
  onToggleShortcut,
  onToggleWorkflowRecording
}: ShortcutsSectionProps) {
  return (
    <section
      className="flex flex-col gap-2.5 rounded-2xl p-4"
      style={{ backgroundColor: 'var(--m3-surface-low)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-[14px] font-semibold text-[var(--m3-text)]">
          {t('optionsMore.security.shortcuts.title')}
        </h2>
        <button
          type="button"
          onClick={onOpenNewShortcut}
          className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border-0 px-4 text-[12.5px] font-medium"
          style={{
            backgroundColor: 'var(--m3-primary-container)',
            color: 'var(--m3-on-primary-container)'
          }}
        >
          <Plus size={16} />
          <span>{t('optionsMore.security.shortcuts.newBtn')}</span>
        </button>
      </div>

      {shortcuts.map((item) => (
        <div
          key={item.id}
          className="flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5"
          style={{ backgroundColor: 'var(--m3-bg)' }}
        >
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-semibold text-[var(--m3-text)]">
              <span
                className="rounded-md px-2 py-0.5 font-mono text-[11.5px]"
                style={{
                  backgroundColor: 'var(--m3-surface-high)',
                  color: 'var(--m3-primary)'
                }}
              >
                {item.command}
              </span>
              <span>{item.title}</span>
              {item.recordedSteps && item.recordedSteps.length > 0 ? (
                <span
                  className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                  style={{
                    backgroundColor: 'var(--m3-primary-container)',
                    color: 'var(--m3-on-primary-container)'
                  }}
                >
                  {t('optionsMore.security.shortcuts.stepsCount', {
                    count: item.recordedSteps.length
                  })}
                </span>
              ) : null}
              <span className="text-[11px] font-normal text-[var(--m3-text-3)]">
                · {item.boundDomain || t('optionsMore.security.shortcuts.allDomains')}{' '}
                ·{' '}
                {t('optionsMore.security.shortcuts.runCount', {
                  count: item.runCount
                })}
              </span>
            </div>
            <div className="mt-1 truncate text-[11.5px] text-[var(--m3-text-2)]">
              {item.prompt}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              aria-label={t('optionsMore.security.shortcuts.editAria', {
                command: item.command
              })}
              onClick={() => onOpenEditShortcut(item)}
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0"
              style={{
                backgroundColor: 'var(--m3-surface-high)',
                color: 'var(--m3-text-2)'
              }}
            >
              <Pencil size={15} />
            </button>
            <button
              type="button"
              aria-label={t('optionsMore.security.shortcuts.deleteAria', {
                command: item.command
              })}
              onClick={() => onRemoveShortcut(item)}
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0"
              style={{
                backgroundColor: 'var(--m3-surface-high)',
                color: 'var(--m3-text-2)'
              }}
            >
              <Trash2 size={15} />
            </button>
            <M3Switch
              ariaLabel={t('optionsMore.security.shortcuts.toggleAria', {
                command: item.command
              })}
              checked={item.enabled}
              onCheckedChange={() => onToggleShortcut(item.id)}
            />
          </div>
        </div>
      ))}

      <div
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl px-3.5 py-2.5"
        style={{ backgroundColor: 'var(--m3-bg)' }}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--m3-text)]">
            {isRecording ? (
              <Circle
                size={9}
                fill="currentColor"
                className="text-[var(--m3-err)]"
              />
            ) : null}
            <span>{t('optionsMore.security.shortcuts.recorderTitle')}</span>
          </div>
          <div className="mt-0.5 text-[11.5px] text-[var(--m3-text-2)]">
            {isRecording
              ? `${t('optionsMore.security.shortcuts.recordingStatus', {
                  count: recordedStepCount
                })}${recordingDomain ? ` (${recordingDomain})` : ''}`
              : t('optionsMore.security.shortcuts.recorderDesc')}
          </div>
        </div>
        <button
          type="button"
          disabled={recordingBusy}
          onClick={onToggleWorkflowRecording}
          className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border-0 px-4 text-[12.5px] font-medium disabled:opacity-60"
          style={{
            backgroundColor: isRecording
              ? 'var(--m3-err-bg)'
              : 'var(--m3-primary-container)',
            color: isRecording
              ? 'var(--m3-err)'
              : 'var(--m3-on-primary-container)'
          }}
        >
          {recordingBusy ? (
            <Loader2 size={15} className="animate-spin" />
          ) : isRecording ? (
            <Square size={12} fill="currentColor" />
          ) : null}
          <span>
            {isRecording
              ? t('optionsMore.security.shortcuts.stopRecording')
              : t('optionsMore.security.shortcuts.startRecording')}
          </span>
        </button>
      </div>
    </section>
  );
}
