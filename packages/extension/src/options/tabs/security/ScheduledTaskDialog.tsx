import { Volume2 } from 'lucide-react';
import type { ScheduledExecutionMode, ScheduleType } from '@gemini-chrome/shared';
import { M3Dialog } from '../../../components/M3Dialog';
import { M3Select } from '../../../components/M3Select';
import { M3Switch } from '../../../components/M3Switch';
import type { TFunction } from '../../../i18n';
import { WEEKDAY_KEYS } from './securityUtils';

interface ScheduledTaskDialogProps {
  t: TFunction;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingTaskId: string | null;
  title: string;
  onTitleChange: (val: string) => void;
  scheduleType: ScheduleType;
  onScheduleTypeChange: (val: ScheduleType) => void;
  intervalMinutes: string;
  onIntervalMinutesChange: (val: string) => void;
  timeOfDay: string;
  onTimeOfDayChange: (val: string) => void;
  weekdays: number[];
  onToggleWeekday: (day: number) => void;
  executionMode: ScheduledExecutionMode;
  onExecutionModeChange: (val: ScheduledExecutionMode) => void;
  playSound: boolean;
  onPlaySoundChange: (val: boolean) => void;
  prompt: string;
  onPromptChange: (val: string) => void;
  onTestSound: () => void;
  onSave: () => void;
}

export function ScheduledTaskDialog({
  t,
  open,
  onOpenChange,
  editingTaskId,
  title,
  onTitleChange,
  scheduleType,
  onScheduleTypeChange,
  intervalMinutes,
  onIntervalMinutesChange,
  timeOfDay,
  onTimeOfDayChange,
  weekdays,
  onToggleWeekday,
  executionMode,
  onExecutionModeChange,
  playSound,
  onPlaySoundChange,
  prompt,
  onPromptChange,
  onTestSound,
  onSave
}: ScheduledTaskDialogProps) {
  return (
    <M3Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        editingTaskId
          ? t('optionsMore.security.taskDialog.editTitle')
          : t('optionsMore.security.taskDialog.createTitle')
      }
      description={t('optionsMore.security.taskDialog.description')}
    >
      <div className="flex max-h-[72vh] flex-col gap-3 overflow-y-auto pr-0.5">
        <div>
          <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
            {t('optionsMore.security.taskDialog.titleLabel')}
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => onTitleChange(e.target.value)}
            placeholder={t('optionsMore.security.taskDialog.titlePlaceholder')}
            className="h-9 w-full rounded-[10px] border border-transparent px-3 text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
            style={{
              backgroundColor: 'var(--m3-surface)',
              color: 'var(--m3-text)'
            }}
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('optionsMore.security.taskDialog.scheduleTypeLabel')}
            </label>
            <M3Select
              ariaLabel={t('optionsMore.security.taskDialog.scheduleTypeLabel')}
              value={scheduleType}
              onValueChange={(v) => onScheduleTypeChange(v as ScheduleType)}
              options={[
                {
                  value: 'daily',
                  label: t('optionsMore.security.taskDialog.scheduleDaily')
                },
                {
                  value: 'interval',
                  label: t('optionsMore.security.taskDialog.scheduleInterval')
                },
                {
                  value: 'weekly',
                  label: t('optionsMore.security.taskDialog.scheduleWeekly')
                }
              ]}
            />
          </div>

          {scheduleType === 'interval' ? (
            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
                {t('optionsMore.security.taskDialog.intervalLabel')}
              </label>
              <input
                type="number"
                min={1}
                value={intervalMinutes}
                onChange={(e) => onIntervalMinutesChange(e.target.value)}
                className="h-9 w-full rounded-[10px] border border-transparent px-3 font-mono text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
                style={{
                  backgroundColor: 'var(--m3-surface)',
                  color: 'var(--m3-text)'
                }}
              />
            </div>
          ) : (
            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
                {t('optionsMore.security.taskDialog.timeLabel')}
              </label>
              <input
                type="time"
                value={timeOfDay}
                onChange={(e) => onTimeOfDayChange(e.target.value)}
                className="h-9 w-full rounded-[10px] border border-transparent px-3 font-mono text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
                style={{
                  backgroundColor: 'var(--m3-surface)',
                  color: 'var(--m3-text)'
                }}
              />
            </div>
          )}
        </div>

        {scheduleType === 'weekly' ? (
          <div>
            <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('optionsMore.security.taskDialog.weekdaysLabel')}
            </label>
            <div className="flex flex-wrap gap-1.5">
              {WEEKDAY_KEYS.map((opt) => {
                const selected = weekdays.includes(opt.value);
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onToggleWeekday(opt.value)}
                    className="h-8 min-w-8 cursor-pointer rounded-full border-0 px-2.5 text-[11.5px] font-medium"
                    style={{
                      backgroundColor: selected
                        ? 'var(--m3-primary)'
                        : 'var(--m3-surface-high)',
                      color: selected
                        ? 'var(--m3-on-primary)'
                        : 'var(--m3-text-2)'
                    }}
                  >
                    {t(opt.key)}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        <div>
          <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
            {t('optionsMore.security.taskDialog.modeLabel')}
          </label>
          <M3Select
            ariaLabel={t('optionsMore.security.taskDialog.modeLabel')}
            value={executionMode}
            onValueChange={(v) =>
              onExecutionModeChange(v as ScheduledExecutionMode)
            }
            options={[
              {
                value: 'silent',
                label: t('optionsMore.security.tasks.modeSilent')
              },
              {
                value: 'notify_only',
                label: t('optionsMore.security.tasks.modeNotifyOnly')
              }
            ]}
          />
        </div>

        <div
          className="flex items-center justify-between gap-2 rounded-[10px] px-3 py-2"
          style={{ backgroundColor: 'var(--m3-surface)' }}
        >
          <div className="flex items-center gap-2">
            <span className="text-[12px] text-[var(--m3-text)]">
              {t('optionsMore.security.taskDialog.soundLabel')}
            </span>
            <button
              type="button"
              onClick={onTestSound}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border-0 px-2.5 text-[11px] font-medium"
              style={{
                backgroundColor: 'var(--m3-surface-high)',
                color: 'var(--m3-primary)'
              }}
            >
              <Volume2 size={12} />
              <span>{t('optionsMore.security.taskDialog.testSound')}</span>
            </button>
          </div>
          <M3Switch
            ariaLabel={t('optionsMore.security.taskDialog.testSoundAria')}
            checked={playSound}
            onCheckedChange={onPlaySoundChange}
          />
        </div>

        <div>
          <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
            {t('optionsMore.security.taskDialog.promptLabel')}
          </label>
          <textarea
            rows={3}
            value={prompt}
            onChange={(e) => onPromptChange(e.target.value)}
            placeholder={t('optionsMore.security.taskDialog.promptPlaceholder')}
            className="w-full resize-y rounded-[10px] border border-transparent p-3 text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
            style={{
              backgroundColor: 'var(--m3-surface)',
              color: 'var(--m3-text)'
            }}
          />
        </div>

        <div className="mt-1 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="h-9 cursor-pointer rounded-full border-0 px-4 text-[12.5px] font-medium"
            style={{
              backgroundColor: 'var(--m3-surface-high)',
              color: 'var(--m3-text)'
            }}
          >
            {t('common.action.cancel')}
          </button>
          <button
            type="button"
            onClick={onSave}
            className="h-9 cursor-pointer rounded-full border-0 px-5 text-[12.5px] font-medium"
            style={{
              backgroundColor: 'var(--m3-primary)',
              color: 'var(--m3-on-primary)'
            }}
          >
            {t('common.action.save')}
          </button>
        </div>
      </div>
    </M3Dialog>
  );
}
