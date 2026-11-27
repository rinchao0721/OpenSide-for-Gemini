import { useEffect, useState } from 'react';
import {
  Circle,
  Loader2,
  Pencil,
  Play,
  Plus,
  Square,
  Trash2,
  Volume2,
  X
} from 'lucide-react';
import type {
  ExtensionRuntimeMessage,
  RecordedWorkflowStep,
  ScheduledExecutionMode,
  ScheduledTaskItem,
  ScheduleType,
  ShortcutItem
} from '@gemini-chrome/shared';
import { M3Dialog } from '../../components/M3Dialog';
import { M3Select } from '../../components/M3Select';
import { M3Switch } from '../../components/M3Switch';
import { useT, type TFunction } from '../../i18n';
import {
  hasChromeRuntime,
  runScheduledTaskNow,
  testNotificationSound
} from '../../lib/chrome';
import {
  formatScheduledTaskCronLabel,
  normalizeSlashCommand
} from '../../lib/shortcutWorkflow';
import { useSessionStore } from '../../stores/sessionStore';
import { useSettingsStore } from '../../stores/settingsStore';

const WEEKDAY_KEYS = [
  { value: 1, key: 'optionsMore.security.weekdays.mon' },
  { value: 2, key: 'optionsMore.security.weekdays.tue' },
  { value: 3, key: 'optionsMore.security.weekdays.wed' },
  { value: 4, key: 'optionsMore.security.weekdays.thu' },
  { value: 5, key: 'optionsMore.security.weekdays.fri' },
  { value: 6, key: 'optionsMore.security.weekdays.sat' },
  { value: 0, key: 'optionsMore.security.weekdays.sun' }
] as const;

function summarizeRecordedStep(step: RecordedWorkflowStep, t: TFunction): string {
  switch (step.type) {
    case 'navigate':
      return t('optionsMore.security.steps.navigate', {
        url: step.url || t('optionsMore.security.steps.unknownPage')
      });
    case 'click':
      return t('optionsMore.security.steps.click', {
        target:
          step.label || step.selector || t('optionsMore.security.steps.defaultElement')
      });
    case 'input':
      return t('optionsMore.security.steps.input', {
        target:
          step.label || step.selector || t('optionsMore.security.steps.defaultInput'),
        value: step.redacted
          ? t('optionsMore.security.steps.redacted')
          : (step.value ?? '')
      });
    case 'keypress':
      return t('optionsMore.security.steps.keypress', {
        key: step.key || 'Enter'
      });
    case 'submit':
      return t('optionsMore.security.steps.submit', {
        selector: step.selector || ''
      }).trim();
    default:
      return step.type;
  }
}

export function SecurityTab({ onNotify }: { onNotify: (msg: string) => void }) {
  const { t } = useT();

  const security = useSettingsStore((s) => s.security);
  const developerMode = useSettingsStore((s) => s.developerMode);
  const shortcuts = useSettingsStore((s) => s.shortcuts);
  const scheduledTasks = useSettingsStore((s) => s.scheduledTasks);

  const setDeveloperMode = useSettingsStore((s) => s.setDeveloperMode);

  const addBlockedDomain = useSettingsStore((s) => s.addBlockedDomain);
  const removeBlockedDomain = useSettingsStore((s) => s.removeBlockedDomain);
  const removeAllowedDomain = useSettingsStore((s) => s.removeAllowedDomain);
  const setRedactSensitiveFields = useSettingsStore(
    (s) => s.setRedactSensitiveFields
  );
  const toggleShortcut = useSettingsStore((s) => s.toggleShortcut);
  const addShortcut = useSettingsStore((s) => s.addShortcut);
  const updateShortcut = useSettingsStore((s) => s.updateShortcut);
  const removeShortcut = useSettingsStore((s) => s.removeShortcut);

  const toggleScheduledTask = useSettingsStore((s) => s.toggleScheduledTask);
  const addScheduledTask = useSettingsStore((s) => s.addScheduledTask);
  const updateScheduledTask = useSettingsStore((s) => s.updateScheduledTask);
  const removeScheduledTask = useSettingsStore((s) => s.removeScheduledTask);
  const recordScheduledTaskRun = useSettingsStore(
    (s) => s.recordScheduledTaskRun
  );

  const workflowRecordingState = useSessionStore(
    (s) => s.workflowRecordingState
  );
  const refreshWorkflowRecordingStatus = useSessionStore(
    (s) => s.refreshWorkflowRecordingStatus
  );
  const startWorkflowRecording = useSessionStore(
    (s) => s.startWorkflowRecording
  );
  const stopWorkflowRecording = useSessionStore(
    (s) => s.stopWorkflowRecording
  );
  const dismissRecordedDraft = useSessionStore((s) => s.dismissRecordedDraft);
  const setWorkflowRecordingState = useSessionStore(
    (s) => s.setWorkflowRecordingState
  );

  const [newRule, setNewRule] = useState('');
  const [recordingBusy, setRecordingBusy] = useState(false);

  // Shortcut 编辑弹窗状态
  const [shortcutDialogOpen, setShortcutDialogOpen] = useState(false);
  const [editingShortcutId, setEditingShortcutId] = useState<string | null>(null);
  const [scCommand, setScCommand] = useState('');
  const [scTitle, setScTitle] = useState('');
  const [scBoundDomain, setScBoundDomain] = useState('');
  const [scPrompt, setScPrompt] = useState('');
  const [scSteps, setScSteps] = useState<RecordedWorkflowStep[]>([]);

  // 定时任务编辑弹窗状态
  const [taskDialogOpen, setTaskDialogOpen] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskScheduleType, setTaskScheduleType] = useState<ScheduleType>('daily');
  const [taskIntervalMinutes, setTaskIntervalMinutes] = useState('60');
  const [taskTimeOfDay, setTaskTimeOfDay] = useState('09:00');
  const [taskWeekdays, setTaskWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [taskExecutionMode, setTaskExecutionMode] =
    useState<ScheduledExecutionMode>('silent');
  const [taskPlaySound, setTaskPlaySound] = useState(true);
  const [taskPrompt, setTaskPrompt] = useState('');
  const [runningTaskId, setRunningTaskId] = useState<string | null>(null);

  useEffect(() => {
    void refreshWorkflowRecordingStatus();
    if (!hasChromeRuntime() || !chrome.runtime.onMessage) return undefined;
    const onMessage = (message: ExtensionRuntimeMessage) => {
      if (message?.type === 'WORKFLOW_RECORD_STATE_BROADCAST' && message.state) {
        setWorkflowRecordingState(message.state);
      }
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => chrome.runtime.onMessage.removeListener(onMessage);
  }, [refreshWorkflowRecordingStatus, setWorkflowRecordingState]);

  const isRecording = Boolean(workflowRecordingState?.recording);
  const recordedStepCount = workflowRecordingState?.stepCount ?? 0;

  const handleAddRule = () => {
    const clean = newRule.trim();
    if (!clean) return;
    addBlockedDomain(clean);
    setNewRule('');
    onNotify(t('optionsMore.security.blacklist.added', { rule: clean }));
  };

  const openNewShortcutDialog = () => {
    setEditingShortcutId(null);
    setScCommand('/');
    setScTitle('');
    setScBoundDomain('');
    setScPrompt('');
    setScSteps([]);
    setShortcutDialogOpen(true);
  };

  const openEditShortcutDialog = (item: ShortcutItem) => {
    setEditingShortcutId(item.id);
    setScCommand(item.command);
    setScTitle(item.title);
    setScBoundDomain(item.boundDomain ?? '');
    setScPrompt(item.prompt);
    setScSteps(item.recordedSteps ? [...item.recordedSteps] : []);
    setShortcutDialogOpen(true);
  };

  const handleSaveShortcut = () => {
    const cmd = normalizeSlashCommand(scCommand);
    const title = scTitle.trim();
    const prompt = scPrompt.trim();
    const boundDomain = scBoundDomain.trim() || undefined;

    if (!cmd || cmd === '/') {
      onNotify(t('optionsMore.security.shortcutDialog.invalidCommand'));
      return;
    }
    if (!title) {
      onNotify(t('optionsMore.security.shortcutDialog.missingTitle'));
      return;
    }
    if (!prompt && scSteps.length === 0) {
      onNotify(t('optionsMore.security.shortcutDialog.missingPrompt'));
      return;
    }

    if (editingShortcutId) {
      updateShortcut(editingShortcutId, {
        command: cmd,
        title,
        boundDomain,
        prompt,
        recordedSteps: scSteps.length > 0 ? scSteps : undefined
      });
      onNotify(t('optionsMore.security.shortcutDialog.updated', { command: cmd }));
    } else {
      addShortcut({
        command: cmd,
        title,
        boundDomain,
        prompt,
        enabled: true,
        recordedSteps: scSteps.length > 0 ? scSteps : undefined
      });
      onNotify(t('optionsMore.security.shortcutDialog.created', { command: cmd }));
    }
    setShortcutDialogOpen(false);
  };

  const handleToggleWorkflowRecording = async () => {
    if (recordingBusy) return;
    setRecordingBusy(true);
    try {
      if (!isRecording) {
        const res = await startWorkflowRecording();
        onNotify(
          res.ok
            ? t('optionsMore.security.shortcuts.recordingStarted')
            : res.error || t('optionsMore.security.shortcuts.recordingStartFailed')
        );
      } else {
        const res = await stopWorkflowRecording();
        dismissRecordedDraft();
        if (!res.ok) {
          onNotify(
            res.error || t('optionsMore.security.shortcuts.recordingStopFailed')
          );
          return;
        }
        if (res.steps.length === 0) {
          onNotify(t('optionsMore.security.shortcuts.recordingEmpty'));
          return;
        }
        setEditingShortcutId(null);
        setScCommand(res.suggestedCommand || '/workflow');
        setScTitle(
          res.suggestedTitle ||
            t('optionsMore.security.shortcuts.defaultWorkflowTitle')
        );
        setScBoundDomain(res.domain ?? '');
        setScPrompt(res.compiledPrompt || '');
        setScSteps(res.steps);
        setShortcutDialogOpen(true);
      }
    } finally {
      setRecordingBusy(false);
    }
  };

  const openNewTaskDialog = () => {
    setEditingTaskId(null);
    setTaskTitle('');
    setTaskScheduleType('daily');
    setTaskIntervalMinutes('60');
    setTaskTimeOfDay('09:00');
    setTaskWeekdays([1, 2, 3, 4, 5]);
    setTaskExecutionMode('silent');
    setTaskPlaySound(true);
    setTaskPrompt('');
    setTaskDialogOpen(true);
  };

  const openEditTaskDialog = (task: ScheduledTaskItem) => {
    setEditingTaskId(task.id);
    setTaskTitle(task.title);
    setTaskScheduleType(task.scheduleType ?? 'daily');
    setTaskIntervalMinutes(String(task.intervalMinutes ?? 60));
    setTaskTimeOfDay(task.timeOfDay ?? '09:00');
    setTaskWeekdays(
      task.weekdays && task.weekdays.length > 0 ? task.weekdays : [1, 2, 3, 4, 5]
    );
    setTaskExecutionMode(task.executionMode ?? 'silent');
    setTaskPlaySound(Boolean(task.playSound));
    setTaskPrompt(task.prompt);
    setTaskDialogOpen(true);
  };

  const toggleTaskWeekday = (day: number) => {
    setTaskWeekdays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort()
    );
  };

  const handleSaveTask = () => {
    const cleanTitle = taskTitle.trim();
    const cleanPrompt = taskPrompt.trim();
    if (!cleanTitle) {
      onNotify(t('optionsMore.security.taskDialog.missingTitle'));
      return;
    }
    if (!cleanPrompt) {
      onNotify(t('optionsMore.security.taskDialog.missingPrompt'));
      return;
    }

    const parsedInterval = Math.max(1, Math.round(Number(taskIntervalMinutes) || 60));
    const safeTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(taskTimeOfDay)
      ? taskTimeOfDay
      : '09:00';
    const safeWeekdays =
      taskScheduleType === 'weekly'
        ? taskWeekdays.length > 0
          ? taskWeekdays
          : [1, 2, 3, 4, 5]
        : undefined;

    const cronLabel = formatScheduledTaskCronLabel({
      scheduleType: taskScheduleType,
      intervalMinutes: parsedInterval,
      timeOfDay: safeTime,
      weekdays: safeWeekdays
    });

    if (editingTaskId) {
      updateScheduledTask(editingTaskId, {
        title: cleanTitle,
        scheduleType: taskScheduleType,
        intervalMinutes: parsedInterval,
        timeOfDay: safeTime,
        weekdays: safeWeekdays,
        executionMode: taskExecutionMode,
        playSound: taskPlaySound,
        prompt: cleanPrompt,
        cronLabel
      });
      onNotify(t('optionsMore.security.taskDialog.updated', { title: cleanTitle }));
    } else {
      addScheduledTask({
        title: cleanTitle,
        cronLabel,
        prompt: cleanPrompt,
        enabled: true,
        scheduleType: taskScheduleType,
        intervalMinutes: parsedInterval,
        timeOfDay: safeTime,
        weekdays: safeWeekdays,
        executionMode: taskExecutionMode,
        playSound: taskPlaySound
      });
      onNotify(t('optionsMore.security.taskDialog.created', { title: cleanTitle }));
    }
    setTaskDialogOpen(false);
  };

  const handleRunTaskNow = async (task: ScheduledTaskItem) => {
    if (runningTaskId) return;
    setRunningTaskId(task.id);
    try {
      const res = await runScheduledTaskNow(task.id);
      if (res.ok) {
        const status =
          res.status ?? (task.executionMode === 'notify_only' ? 'notified' : 'ok');
        const summary = res.summary || t('optionsMore.security.tasks.manualRunOk');
        recordScheduledTaskRun(task.id, { status, summary });
        onNotify(`${task.title}: ${summary}`);
      } else {
        const errText = res.error || t('optionsMore.security.tasks.manualRunFailed');
        recordScheduledTaskRun(task.id, { status: 'error', summary: errText });
        onNotify(t('optionsMore.security.tasks.runFailedToast', { error: errText }));
      }
    } finally {
      setRunningTaskId(null);
    }
  };

  const handleTestSound = async () => {
    const res = await testNotificationSound('complete');
    onNotify(
      res.ok
        ? t('optionsMore.security.taskDialog.soundPlayed')
        : res.error || t('optionsMore.security.taskDialog.soundFailed')
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-4">
      {/* 本地高危域名黑名单 */}
      <section
        className="flex flex-col gap-2.5 rounded-2xl p-4"
        style={{ backgroundColor: 'var(--m3-surface-low)' }}
      >
        <h2 className="m-0 text-[14px] font-semibold text-[var(--m3-text)]">
          {t('optionsMore.security.blacklist.title')}
        </h2>
        <div className="text-[11.5px] leading-relaxed text-[var(--m3-text-2)]">
          {t('optionsMore.security.blacklist.subtitle')}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {security.blockedDomains.map((domain) => (
            <span
              key={domain}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-mono text-[11.5px]"
              style={{
                backgroundColor: 'var(--m3-bg)',
                color: 'var(--m3-text)'
              }}
            >
              <span>{domain}</span>
              <button
                type="button"
                onClick={() => removeBlockedDomain(domain)}
                aria-label={t('optionsMore.security.blacklist.removeAria', {
                  domain
                })}
                className="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 text-[var(--m3-text-3)] hover:text-[var(--m3-err)]"
              >
                <X size={13} />
              </button>
            </span>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <input
            type="text"
            value={newRule}
            onChange={(e) => setNewRule(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAddRule();
            }}
            placeholder={t('optionsMore.security.blacklist.placeholder')}
            className="h-9 min-w-0 flex-1 rounded-[10px] border border-transparent px-3 text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
            style={{
              backgroundColor: 'var(--m3-bg)',
              color: 'var(--m3-text)'
            }}
          />
          <button
            type="button"
            onClick={handleAddRule}
            className="h-9 shrink-0 cursor-pointer rounded-full border-0 px-4 text-[12.5px] font-medium"
            style={{
              backgroundColor: 'var(--m3-primary)',
              color: 'var(--m3-on-primary)'
            }}
          >
            {t('optionsMore.security.blacklist.addRule')}
          </button>
        </div>
      </section>

      {/* 已授权白名单 */}
      <section
        className="flex flex-col gap-2.5 rounded-2xl p-4"
        style={{ backgroundColor: 'var(--m3-surface-low)' }}
      >
        <h2 className="m-0 text-[14px] font-semibold text-[var(--m3-text)]">
          {t('optionsMore.security.allowlist.title')}
        </h2>
        {security.allowedDomains.length === 0 ? (
          <div className="text-[11.5px] leading-relaxed text-[var(--m3-text-2)]">
            {t('optionsMore.security.allowlist.empty')}
          </div>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {security.allowedDomains.map((domain) => (
              <span
                key={domain}
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-mono text-[11.5px]"
                style={{
                  backgroundColor: 'var(--m3-bg)',
                  color: 'var(--m3-text)'
                }}
              >
                <span>{domain}</span>
                <button
                  type="button"
                  onClick={() => {
                    removeAllowedDomain(domain);
                    onNotify(
                      t('optionsMore.security.allowlist.removed', { domain })
                    );
                  }}
                  aria-label={t('optionsMore.security.allowlist.removeAria', {
                    domain
                  })}
                  className="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 text-[var(--m3-text-3)] hover:text-[var(--m3-err)]"
                >
                  <X size={13} />
                </button>
              </span>
            ))}
          </div>
        )}
      </section>

      {/* 敏感输入框脱敏 */}
      <section
        className="flex items-center justify-between gap-3 rounded-2xl p-4"
        style={{ backgroundColor: 'var(--m3-surface-low)' }}
      >
        <div className="min-w-0">
          <div className="text-[14px] font-semibold text-[var(--m3-text)]">
            {t('optionsMore.security.redact.title')}
          </div>
          <div className="mt-1 text-[11.5px] leading-relaxed text-[var(--m3-text-2)]">
            {t('optionsMore.security.redact.descBefore')}
            <span className="font-mono">read_page</span>
            {t('optionsMore.security.redact.descMid')}
            <span className="font-mono">computer (screenshot)</span>
            {t('optionsMore.security.redact.descAfter')}
          </div>
        </div>
        <M3Switch
          ariaLabel={t('optionsMore.security.redact.title')}
          checked={security.redactSensitiveFields}
          onCheckedChange={setRedactSensitiveFields}
        />
      </section>

      {/* 快捷指令与工作流录制 */}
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
            onClick={openNewShortcutDialog}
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
                onClick={() => openEditShortcutDialog(item)}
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
                onClick={() => {
                  removeShortcut(item.id);
                  onNotify(
                    t('optionsMore.security.shortcuts.deleted', {
                      command: item.command
                    })
                  );
                }}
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
                onCheckedChange={() => toggleShortcut(item.id)}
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
                  })}${workflowRecordingState?.domain ? ` (${workflowRecordingState.domain})` : ''}`
                : t('optionsMore.security.shortcuts.recorderDesc')}
            </div>
          </div>
          <button
            type="button"
            disabled={recordingBusy}
            onClick={() => void handleToggleWorkflowRecording()}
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

      {/* 定时任务管理区 */}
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
            onClick={openNewTaskDialog}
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
                    onClick={() => void handleRunTaskNow(task)}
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
                    onClick={() => openEditTaskDialog(task)}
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
                    onClick={() => {
                      removeScheduledTask(task.id);
                      onNotify(
                        t('optionsMore.security.tasks.removed', {
                          title: task.title
                        })
                      );
                    }}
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
                    onCheckedChange={() => toggleScheduledTask(task.id)}
                  />
                </div>
              </div>
            );
          })
        )}
      </section>

      {/* 开发者模式 */}
      <section
        className="flex items-center justify-between gap-3 rounded-2xl p-4"
        style={{ backgroundColor: 'var(--m3-surface-low)' }}
      >
        <div className="min-w-0">
          <div className="text-[14px] font-semibold text-[var(--m3-text)]">
            {t('optionsMore.security.developerMode.title')}
          </div>
          <div className="mt-1 text-[11.5px] leading-relaxed text-[var(--m3-text-2)]">
            {t('optionsMore.security.developerMode.description')}
          </div>
        </div>
        <M3Switch
          ariaLabel={t('optionsMore.security.developerMode.title')}
          checked={developerMode}
          onCheckedChange={(checked) => {
            setDeveloperMode(checked);
            onNotify(
              checked
                ? t('optionsMore.security.developerMode.enabled')
                : t('optionsMore.security.developerMode.disabled')
            );
          }}
        />
      </section>

      {/* Shortcut 新建/编辑弹窗 */}
      <M3Dialog
        open={shortcutDialogOpen}
        onOpenChange={setShortcutDialogOpen}
        title={
          editingShortcutId
            ? t('optionsMore.security.shortcutDialog.editTitle')
            : t('optionsMore.security.shortcutDialog.createTitle')
        }
        description={t('optionsMore.security.shortcutDialog.description')}
      >
        <div className="flex max-h-[70vh] flex-col gap-3 overflow-y-auto pr-0.5">
          <div>
            <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('optionsMore.security.shortcutDialog.commandLabel')}
            </label>
            <input
              type="text"
              value={scCommand}
              onChange={(e) => setScCommand(e.target.value)}
              placeholder={t('optionsMore.security.shortcutDialog.commandPlaceholder')}
              className="h-9 w-full rounded-[10px] border border-transparent px-3 font-mono text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-surface)',
                color: 'var(--m3-text)'
              }}
            />
          </div>

          <div>
            <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('optionsMore.security.shortcutDialog.titleLabel')}
            </label>
            <input
              type="text"
              value={scTitle}
              onChange={(e) => setScTitle(e.target.value)}
              placeholder={t('optionsMore.security.shortcutDialog.titlePlaceholder')}
              className="h-9 w-full rounded-[10px] border border-transparent px-3 text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-surface)',
                color: 'var(--m3-text)'
              }}
            />
          </div>

          <div>
            <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('optionsMore.security.shortcutDialog.domainLabel')}
            </label>
            <input
              type="text"
              value={scBoundDomain}
              onChange={(e) => setScBoundDomain(e.target.value)}
              placeholder={t('optionsMore.security.shortcutDialog.domainPlaceholder')}
              className="h-9 w-full rounded-[10px] border border-transparent px-3 font-mono text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-surface)',
                color: 'var(--m3-text)'
              }}
            />
          </div>

          <div>
            <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('optionsMore.security.shortcutDialog.promptLabel')}
            </label>
            <textarea
              rows={4}
              value={scPrompt}
              onChange={(e) => setScPrompt(e.target.value)}
              placeholder={t('optionsMore.security.shortcutDialog.promptPlaceholder')}
              className="w-full resize-y rounded-[10px] border border-transparent p-3 text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-surface)',
                color: 'var(--m3-text)'
              }}
            />
          </div>

          {scSteps.length > 0 ? (
            <div
              className="flex flex-col gap-1.5 rounded-[10px] p-3"
              style={{ backgroundColor: 'var(--m3-surface)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-semibold text-[var(--m3-text)]">
                  {t('optionsMore.security.shortcutDialog.recordedStepsTitle', {
                    count: scSteps.length
                  })}
                </span>
                <button
                  type="button"
                  onClick={() => setScSteps([])}
                  className="cursor-pointer border-0 bg-transparent p-0 text-[11px] font-medium text-[var(--m3-err)]"
                >
                  {t('optionsMore.security.shortcutDialog.clearSteps')}
                </button>
              </div>
              <div className="flex max-h-28 flex-col gap-1 overflow-y-auto text-[11px] text-[var(--m3-text-2)]">
                {scSteps.map((step, idx) => (
                  <div key={`${step.timestamp}-${idx}`} className="truncate font-mono">
                    {idx + 1}. {summarizeRecordedStep(step, t)}
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div className="mt-1 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShortcutDialogOpen(false)}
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
              onClick={handleSaveShortcut}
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

      {/* 定时任务新建/编辑弹窗 */}
      <M3Dialog
        open={taskDialogOpen}
        onOpenChange={setTaskDialogOpen}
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
              value={taskTitle}
              onChange={(e) => setTaskTitle(e.target.value)}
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
                value={taskScheduleType}
                onValueChange={(v) => setTaskScheduleType(v as ScheduleType)}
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

            {taskScheduleType === 'interval' ? (
              <div>
                <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
                  {t('optionsMore.security.taskDialog.intervalLabel')}
                </label>
                <input
                  type="number"
                  min={1}
                  value={taskIntervalMinutes}
                  onChange={(e) => setTaskIntervalMinutes(e.target.value)}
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
                  value={taskTimeOfDay}
                  onChange={(e) => setTaskTimeOfDay(e.target.value)}
                  className="h-9 w-full rounded-[10px] border border-transparent px-3 font-mono text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
                  style={{
                    backgroundColor: 'var(--m3-surface)',
                    color: 'var(--m3-text)'
                  }}
                />
              </div>
            )}
          </div>

          {taskScheduleType === 'weekly' ? (
            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
                {t('optionsMore.security.taskDialog.weekdaysLabel')}
              </label>
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAY_KEYS.map((opt) => {
                  const selected = taskWeekdays.includes(opt.value);
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => toggleTaskWeekday(opt.value)}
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
              value={taskExecutionMode}
              onValueChange={(v) =>
                setTaskExecutionMode(v as ScheduledExecutionMode)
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
                onClick={() => void handleTestSound()}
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
              checked={taskPlaySound}
              onCheckedChange={setTaskPlaySound}
            />
          </div>

          <div>
            <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('optionsMore.security.taskDialog.promptLabel')}
            </label>
            <textarea
              rows={3}
              value={taskPrompt}
              onChange={(e) => setTaskPrompt(e.target.value)}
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
              onClick={() => setTaskDialogOpen(false)}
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
              onClick={handleSaveTask}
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
    </div>
  );
}
