import { Loader2, Pencil, Play, Plus, Trash2, Volume2 } from 'lucide-react';
import type { ScheduledTaskItem } from '@gemini-chrome/shared';
import { M3Switch } from '../../../components/M3Switch';
import type { TFunction } from '../../../i18n';
import { formatScheduledTaskCronLabel } from '../../../lib/shortcutWorkflow';

interface ScheduledTasksSectionProps {
  t: TFunction;
  scheduledTasks: ScheduledTaskItem[];
  runningTaskId: string | null;
  onOpenNewTask: () => void;
  onOpenEditTask: (task: ScheduledTaskItem) => void;
  onRunTaskNow: (task: ScheduledTaskItem) => void;
  onRemoveTask: (task: ScheduledTaskItem) => void;
  onToggleTask: (id: string) => void;
}

export function ScheduledTasksSection({
  t,
  scheduledTasks,
  runningTaskId,
  onOpenNewTask,
  onOpenEditTask,
  onRunTaskNow,
  onRemoveTask,
  onToggleTask
}: ScheduledTasksSectionProps) {
  return (
    <section
      className="flex flex-col gap-2.5 rounded-2xl p-4"
      style={{ backgroundColor: 'var(--m3-surface-low)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-[14px] font-semibold text-[var(--m3-text)]">
          {t('optionsMore.security.tasks.title')}
        </h2>
        <button
          type="button"
          onClick={onOpenNewTask}
          className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border-0 px-4 text-[12.5px] font-medium"
          style={{
            backgroundColor: 'var(--m3-primary-container)',
            color: 'var(--m3-on-primary-container)'
          }}
        >
          <Plus size={16} />
          <span>{t('optionsMore.security.tasks.newBtn')}</span>
        </button>
      </div>

      {scheduledTasks.length === 0 ? (
        <div className="text-[11.5px] leading-relaxed text-[var(--m3-text-2)]">
          {t('optionsMore.security.tasks.empty')}
        </div>
      ) : (
        scheduledTasks.map((task) => {
          const isRunningNow = runningTaskId === task.id;
          const statusLabel =
            task.lastRunStatus === 'ok'
              ? t('optionsMore.security.tasks.statusOk')
              : task.lastRunStatus === 'error'
                ? t('optionsMore.security.tasks.statusError')
                : task.lastRunStatus === 'notified'
                  ? t('optionsMore.security.tasks.statusNotified')
                  : null;
          return (
            <div
              key={task.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl px-3.5 py-3"
              style={{ backgroundColor: 'var(--m3-bg)' }}
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-semibold text-[var(--m3-text)]">
                  <span>{task.title}</span>
                  <span
                    className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                    style={{
                      backgroundColor: 'var(--m3-surface-high)',
                      color: 'var(--m3-text-2)'
                    }}
                  >
                    {task.executionMode === 'notify_only'
                      ? t('optionsMore.security.tasks.modeNotifyOnly')
                      : t('optionsMore.security.tasks.modeSilent')}
                  </span>
                  {task.playSound ? (
                    <span
                      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px]"
                      style={{
                        backgroundColor: 'var(--m3-surface)',
                        color: 'var(--m3-text-2)'
                      }}
                    >
                      <Volume2 size={11} />
                      <span>{t('optionsMore.security.tasks.soundBadge')}</span>
                    </span>
                  ) : null}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-[var(--m3-text-2)]">
                  <span>{formatScheduledTaskCronLabel(task)}</span>
                  <span>·</span>
                  <span>
                    {t('optionsMore.security.tasks.lastRun', {
                      time: task.lastRunAt || t('optionsMore.security.tasks.neverRun')
                    })}
                  </span>
                  {statusLabel ? (
                    <span
                      className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                      style={{
                        backgroundColor:
                          task.lastRunStatus === 'error'
                            ? 'var(--m3-err-bg)'
                            : 'var(--m3-ok-bg)',
                        color:
                          task.lastRunStatus === 'error'
                            ? 'var(--m3-err)'
                            : 'var(--m3-ok)'
                      }}
                    >
                      {statusLabel}
                    </span>
                  ) : null}
                </div>
                {task.lastRunSummary ? (
                  <div className="mt-1 truncate text-[11px] text-[var(--m3-text-3)]">
                    {task.lastRunSummary}
                  </div>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  disabled={isRunningNow}
                  onClick={() => onRunTaskNow(task)}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border-0 px-3 text-[11.5px] font-medium disabled:opacity-60"
                  style={{
                    backgroundColor: 'var(--m3-surface-high)',
                    color: 'var(--m3-text)'
                  }}
                >
                  {isRunningNow ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <Play size={12} fill="currentColor" />
                  )}
                  <span>
                    {isRunningNow
                      ? t('optionsMore.security.tasks.running')
                      : t('optionsMore.security.tasks.runNow')}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={t('optionsMore.security.tasks.editAria', {
                    title: task.title
                  })}
                  onClick={() => onOpenEditTask(task)}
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
                  aria-label={t('optionsMore.security.tasks.deleteAria', {
                    title: task.title
                  })}
                  onClick={() => onRemoveTask(task)}
                  className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0"
                  style={{
                    backgroundColor: 'var(--m3-surface-high)',
                    color: 'var(--m3-text-2)'
                  }}
                >
                  <Trash2 size={15} />
                </button>
                <M3Switch
                  ariaLabel={t('optionsMore.security.tasks.toggleAria', {
                    title: task.title
                  })}
                  checked={task.enabled}
                  onCheckedChange={() => onToggleTask(task.id)}
                />
              </div>
            </div>
          );
        })
      )}
    </section>
  );
}
