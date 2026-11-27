import { useEffect, useState } from 'react';
import type {
  ExtensionRuntimeMessage,
  RecordedWorkflowStep,
  ScheduledExecutionMode,
  ScheduledTaskItem,
  ScheduleType,
  ShortcutItem
} from '@gemini-chrome/shared';
import { M3Switch } from '../../components/M3Switch';
import { useT } from '../../i18n';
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
import { DomainRulesSection } from './security/DomainRulesSection';
import { ScheduledTaskDialog } from './security/ScheduledTaskDialog';
import { ScheduledTasksSection } from './security/ScheduledTasksSection';
import { ShortcutDialog } from './security/ShortcutDialog';
import { ShortcutsSection } from './security/ShortcutsSection';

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
      <DomainRulesSection
        t={t}
        blockedDomains={security.blockedDomains}
        allowedDomains={security.allowedDomains}
        newRule={newRule}
        onNewRuleChange={setNewRule}
        onAddRule={handleAddRule}
        onRemoveBlockedDomain={removeBlockedDomain}
        onRemoveAllowedDomain={(domain) => {
          removeAllowedDomain(domain);
          onNotify(t('optionsMore.security.allowlist.removed', { domain }));
        }}
      />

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

      <ShortcutsSection
        t={t}
        shortcuts={shortcuts}
        isRecording={isRecording}
        recordedStepCount={recordedStepCount}
        recordingDomain={workflowRecordingState?.domain}
        recordingBusy={recordingBusy}
        onOpenNewShortcut={openNewShortcutDialog}
        onOpenEditShortcut={openEditShortcutDialog}
        onRemoveShortcut={(item) => {
          removeShortcut(item.id);
          onNotify(
            t('optionsMore.security.shortcuts.deleted', {
              command: item.command
            })
          );
        }}
        onToggleShortcut={toggleShortcut}
        onToggleWorkflowRecording={() => void handleToggleWorkflowRecording()}
      />

      <ScheduledTasksSection
        t={t}
        scheduledTasks={scheduledTasks}
        runningTaskId={runningTaskId}
        onOpenNewTask={openNewTaskDialog}
        onOpenEditTask={openEditTaskDialog}
        onRunTaskNow={(task) => void handleRunTaskNow(task)}
        onRemoveTask={(task) => {
          removeScheduledTask(task.id);
          onNotify(
            t('optionsMore.security.tasks.removed', {
              title: task.title
            })
          );
        }}
        onToggleTask={toggleScheduledTask}
      />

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

      <ShortcutDialog
        t={t}
        open={shortcutDialogOpen}
        onOpenChange={setShortcutDialogOpen}
        editingShortcutId={editingShortcutId}
        command={scCommand}
        onCommandChange={setScCommand}
        title={scTitle}
        onTitleChange={setScTitle}
        boundDomain={scBoundDomain}
        onBoundDomainChange={setScBoundDomain}
        prompt={scPrompt}
        onPromptChange={setScPrompt}
        steps={scSteps}
        onClearSteps={() => setScSteps([])}
        onSave={handleSaveShortcut}
      />

      <ScheduledTaskDialog
        t={t}
        open={taskDialogOpen}
        onOpenChange={setTaskDialogOpen}
        editingTaskId={editingTaskId}
        title={taskTitle}
        onTitleChange={setTaskTitle}
        scheduleType={taskScheduleType}
        onScheduleTypeChange={setTaskScheduleType}
        intervalMinutes={taskIntervalMinutes}
        onIntervalMinutesChange={setTaskIntervalMinutes}
        timeOfDay={taskTimeOfDay}
        onTimeOfDayChange={setTaskTimeOfDay}
        weekdays={taskWeekdays}
        onToggleWeekday={toggleTaskWeekday}
        executionMode={taskExecutionMode}
        onExecutionModeChange={setTaskExecutionMode}
        playSound={taskPlaySound}
        onPlaySoundChange={setTaskPlaySound}
        prompt={taskPrompt}
        onPromptChange={setTaskPrompt}
        onTestSound={() => void handleTestSound()}
        onSave={handleSaveTask}
      />
    </div>
  );
}
