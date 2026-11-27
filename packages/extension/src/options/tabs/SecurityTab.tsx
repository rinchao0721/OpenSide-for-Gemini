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

const WEEKDAY_OPTIONS = [
  { value: 1, label: '一' },
  { value: 2, label: '二' },
  { value: 3, label: '三' },
  { value: 4, label: '四' },
  { value: 5, label: '五' },
  { value: 6, label: '六' },
  { value: 0, label: '日' }
];

function summarizeRecordedStep(step: RecordedWorkflowStep): string {
  switch (step.type) {
    case 'navigate':
      return `跳转 ${step.url || '(页面)'}`;
    case 'click':
      return `点击 ${step.label || step.selector || '元素'}`;
    case 'input':
      return `输入 ${step.label || step.selector || '输入框'}: ${step.redacted ? '***[已脱敏]' : (step.value ?? '')}`;
    case 'keypress':
      return `按键 ${step.key || 'Enter'}`;
    case 'submit':
      return `提交表单 ${step.selector || ''}`.trim();
    default:
      return step.type;
  }
}

export function SecurityTab({ onNotify }: { onNotify: (msg: string) => void }) {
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
    onNotify(`已添加高危拦截规则：${clean}`);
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
      onNotify('请输入有效的斜杠指令名称');
      return;
    }
    if (!title) {
      onNotify('请输入快捷指令标题');
      return;
    }
    if (!prompt && scSteps.length === 0) {
      onNotify('请输入指令提示词内容');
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
      onNotify(`已更新快捷指令：${cmd}`);
    } else {
      addShortcut({
        command: cmd,
        title,
        boundDomain,
        prompt,
        enabled: true,
        recordedSteps: scSteps.length > 0 ? scSteps : undefined
      });
      onNotify(`已创建快捷指令：${cmd}`);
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
            ? '已启动页面操作录制，请在目标网页执行交互'
            : res.error || '无法启动操作录制'
        );
      } else {
        const res = await stopWorkflowRecording();
        dismissRecordedDraft();
        if (!res.ok) {
          onNotify(res.error || '停止操作录制失败');
          return;
        }
        if (res.steps.length === 0) {
          onNotify('已停止录制，未捕获到有效操作步骤');
          return;
        }
        setEditingShortcutId(null);
        setScCommand(res.suggestedCommand || '/workflow');
        setScTitle(res.suggestedTitle || '录制工作流');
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
      onNotify('请输入定时任务名称');
      return;
    }
    if (!cleanPrompt) {
      onNotify('请输入任务执行提示词');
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
      onNotify(`已更新定时任务：${cleanTitle}`);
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
      onNotify(`已创建定时任务：${cleanTitle}`);
    }
    setTaskDialogOpen(false);
  };

  const handleRunTaskNow = async (task: ScheduledTaskItem) => {
    if (runningTaskId) return;
    setRunningTaskId(task.id);
    try {
      const res = await runScheduledTaskNow(task.id);
      if (res.ok) {
        const status = res.status ?? (task.executionMode === 'notify_only' ? 'notified' : 'ok');
        const summary = res.summary || '手动试跑已执行';
        recordScheduledTaskRun(task.id, { status, summary });
        onNotify(`${task.title}：${summary}`);
      } else {
        const errText = res.error || '执行失败';
        recordScheduledTaskRun(task.id, { status: 'error', summary: errText });
        onNotify(`试跑失败：${errText}`);
      }
    } finally {
      setRunningTaskId(null);
    }
  };

  const handleTestSound = async () => {
    const res = await testNotificationSound('complete');
    onNotify(res.ok ? '已触发提示音播放' : res.error || '试听提示音失败');
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      {/* 本地高危域名黑名单 */}
      <div
        className="flex flex-col gap-2.5 rounded-[14px] p-3.5"
        style={{ backgroundColor: 'var(--m3-surface)' }}
      >
        <div className="text-[12.5px] font-semibold text-[var(--m3-text)]">
          高危域名本地硬拦截黑名单
        </div>
        <div className="text-[11px] text-[var(--m3-text-2)]">
          黑名单规则在本地安全网关直接生效，禁止任何 DOM 读取或脚本注入，优先级高于白名单。
        </div>

        <div className="flex flex-wrap gap-1.5">
          {security.blockedDomains.map((domain) => (
            <span
              key={domain}
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-mono text-[11px]"
              style={{
                backgroundColor: 'var(--m3-bg)',
                color: 'var(--m3-text)'
              }}
            >
              <span>{domain}</span>
              <button
                type="button"
                onClick={() => removeBlockedDomain(domain)}
                aria-label={`移除规则 ${domain}`}
                className="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 text-[var(--m3-text-3)] hover:text-[var(--m3-err)]"
              >
                <X size={12} />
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
            placeholder="添加拦截规则，如 *.corp-sso.*"
            className="h-8 min-w-0 flex-1 rounded-[10px] border border-transparent px-2.5 text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
            style={{
              backgroundColor: 'var(--m3-bg)',
              color: 'var(--m3-text)'
            }}
          />
          <button
            type="button"
            onClick={handleAddRule}
            className="h-8 shrink-0 cursor-pointer rounded-full border-0 px-3.5 text-[11px] font-medium"
            style={{
              backgroundColor: 'var(--m3-primary)',
              color: 'var(--m3-on-primary)'
            }}
          >
            添加规则
          </button>
        </div>
      </div>

      {/* 已授权白名单 */}
      <div
        className="flex flex-col gap-2.5 rounded-[14px] p-3.5"
        style={{ backgroundColor: 'var(--m3-surface)' }}
      >
        <div className="text-[12.5px] font-semibold text-[var(--m3-text)]">
          已授权站点白名单
        </div>
        {security.allowedDomains.length === 0 ? (
          <div className="text-[11px] text-[var(--m3-text-2)]">
            当前暂无永久放行站点，执行网页操作申请授权时可选择“本站始终允许”。
          </div>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {security.allowedDomains.map((domain) => (
              <span
                key={domain}
                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-mono text-[11px]"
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
                    onNotify(`已撤销 ${domain} 白名单授权`);
                  }}
                  aria-label={`移除授权 ${domain}`}
                  className="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 text-[var(--m3-text-3)] hover:text-[var(--m3-err)]"
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* 敏感输入框脱敏 */}
      <div
        className="flex items-center justify-between gap-3 rounded-[14px] p-3.5"
        style={{ backgroundColor: 'var(--m3-surface)' }}
      >
        <div>
          <div className="text-[12.5px] font-semibold text-[var(--m3-text)]">
            敏感输入框自动脱敏
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--m3-text-2)]">
            在 <span className="font-mono">read_page</span> 与{' '}
            <span className="font-mono">computer (screenshot)</span>{' '}
            采集前自动遮罩密码框及令牌字段。
          </div>
        </div>
        <M3Switch
          ariaLabel="敏感输入框自动脱敏"
          checked={security.redactSensitiveFields}
          onCheckedChange={setRedactSensitiveFields}
        />
      </div>

      {/* Shortcuts 快捷指令与工作流录制 */}
      <div
        className="flex flex-col gap-2.5 rounded-[14px] p-3.5"
        style={{ backgroundColor: 'var(--m3-surface)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="text-[12.5px] font-semibold text-[var(--m3-text)]">
            Shortcuts 快捷指令与工作流录制
          </div>
          <button
            type="button"
            onClick={openNewShortcutDialog}
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border-0 px-3 text-[11px] font-medium"
            style={{
              backgroundColor: 'var(--m3-primary-container)',
              color: 'var(--m3-on-primary-container)'
            }}
          >
            <Plus size={12} />
            <span>新建指令</span>
          </button>
        </div>

        {shortcuts.map((item) => (
          <div
            key={item.id}
            className="flex items-center justify-between gap-3 rounded-[10px] px-3 py-2"
            style={{ backgroundColor: 'var(--m3-bg)' }}
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] font-semibold text-[var(--m3-text)]">
                <span
                  className="rounded px-1.5 py-0.5 font-mono text-[10.5px]"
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
                    className="rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                    style={{
                      backgroundColor: 'var(--m3-primary-container)',
                      color: 'var(--m3-on-primary-container)'
                    }}
                  >
                    {item.recordedSteps.length} 步操作
                  </span>
                ) : null}
                <span className="text-[10.5px] font-normal text-[var(--m3-text-3)]">
                  · {item.boundDomain || '全部受控站点'} · {item.runCount} 次
                </span>
              </div>
              <div className="mt-0.5 truncate text-[11px] text-[var(--m3-text-2)]">
                {item.prompt}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                aria-label={`编辑指令 ${item.command}`}
                onClick={() => openEditShortcutDialog(item)}
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0"
                style={{
                  backgroundColor: 'var(--m3-surface-high)',
                  color: 'var(--m3-text-2)'
                }}
              >
                <Pencil size={12} />
              </button>
              <button
                type="button"
                aria-label={`删除指令 ${item.command}`}
                onClick={() => {
                  removeShortcut(item.id);
                  onNotify(`已删除快捷指令：${item.command}`);
                }}
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0"
                style={{
                  backgroundColor: 'var(--m3-surface-high)',
                  color: 'var(--m3-text-2)'
                }}
              >
                <Trash2 size={12} />
              </button>
              <M3Switch
                ariaLabel={`启停指令 ${item.command}`}
                checked={item.enabled}
                onCheckedChange={() => toggleShortcut(item.id)}
              />
            </div>
          </div>
        ))}

        <div
          className="flex items-center justify-between gap-3 rounded-[10px] px-3 py-2"
          style={{ backgroundColor: 'var(--m3-bg)' }}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--m3-text)]">
              {isRecording ? (
                <Circle
                  size={9}
                  fill="currentColor"
                  className="text-[var(--m3-err)]"
                />
              ) : null}
              <span>Record workflow 操作录制器</span>
            </div>
            <div className="text-[11px] text-[var(--m3-text-2)]">
              {isRecording
                ? `正在录制当前标签页操作 · 已捕获 ${recordedStepCount} 步${workflowRecordingState?.domain ? ` (${workflowRecordingState.domain})` : ''}`
                : '录制页面点击、输入与跳转并编译保存为斜杠工作流指令。'}
            </div>
          </div>
          <button
            type="button"
            disabled={recordingBusy}
            onClick={() => void handleToggleWorkflowRecording()}
            className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full border-0 px-3 text-[11px] font-medium disabled:opacity-60"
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
              <Loader2 size={11} className="animate-spin" />
            ) : isRecording ? (
              <Square size={10} fill="currentColor" />
            ) : null}
            <span>{isRecording ? '停止录制' : '开始录制'}</span>
          </button>
        </div>
      </div>

      {/* 定时任务管理区 */}
      <div
        className="flex flex-col gap-2.5 rounded-[14px] p-3.5"
        style={{ backgroundColor: 'var(--m3-surface)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="text-[12.5px] font-semibold text-[var(--m3-text)]">
            定时任务调度
          </div>
          <button
            type="button"
            onClick={openNewTaskDialog}
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border-0 px-3 text-[11px] font-medium"
            style={{
              backgroundColor: 'var(--m3-primary-container)',
              color: 'var(--m3-on-primary-container)'
            }}
          >
            <Plus size={12} />
            <span>新建任务</span>
          </button>
        </div>

        {scheduledTasks.length === 0 ? (
          <div className="text-[11px] text-[var(--m3-text-2)]">
            暂无定时任务，点击右上角「新建任务」配置周期执行或定时提醒。
          </div>
        ) : (
          scheduledTasks.map((task) => {
            const isRunningNow = runningTaskId === task.id;
            const statusLabel =
              task.lastRunStatus === 'ok'
                ? '成功'
                : task.lastRunStatus === 'error'
                  ? '异常'
                  : task.lastRunStatus === 'notified'
                    ? '已提醒'
                    : null;
            return (
              <div
                key={task.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] px-3 py-2.5"
                style={{ backgroundColor: 'var(--m3-bg)' }}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] font-semibold text-[var(--m3-text)]">
                    <span>{task.title}</span>
                    <span
                      className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                      style={{
                        backgroundColor: 'var(--m3-surface-high)',
                        color: 'var(--m3-text-2)'
                      }}
                    >
                      {task.executionMode === 'notify_only'
                        ? '仅到点提醒'
                        : '后台静默执行'}
                    </span>
                    {task.playSound ? (
                      <span
                        className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px]"
                        style={{
                          backgroundColor: 'var(--m3-surface)',
                          color: 'var(--m3-text-2)'
                        }}
                      >
                        <Volume2 size={10} />
                        <span>提示音</span>
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--m3-text-2)]">
                    <span>{formatScheduledTaskCronLabel(task)}</span>
                    <span>·</span>
                    <span>上次运行：{task.lastRunAt || '尚未执行'}</span>
                    {statusLabel ? (
                      <span
                        className="rounded-full px-1.5 py-0.5 text-[10px] font-medium"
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
                    <div className="mt-0.5 truncate text-[10.5px] text-[var(--m3-text-3)]">
                      {task.lastRunSummary}
                    </div>
                  ) : null}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isRunningNow}
                    onClick={() => void handleRunTaskNow(task)}
                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border-0 px-2.5 text-[11px] font-medium disabled:opacity-60"
                    style={{
                      backgroundColor: 'var(--m3-surface-high)',
                      color: 'var(--m3-text)'
                    }}
                  >
                    {isRunningNow ? (
                      <Loader2 size={11} className="animate-spin" />
                    ) : (
                      <Play size={10} fill="currentColor" />
                    )}
                    <span>{isRunningNow ? '执行中' : '立即运行'}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`编辑任务 ${task.title}`}
                    onClick={() => openEditTaskDialog(task)}
                    className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0"
                    style={{
                      backgroundColor: 'var(--m3-surface-high)',
                      color: 'var(--m3-text-2)'
                    }}
                  >
                    <Pencil size={12} />
                  </button>
                  <button
                    type="button"
                    aria-label={`删除任务 ${task.title}`}
                    onClick={() => {
                      removeScheduledTask(task.id);
                      onNotify(`已移除定时任务：${task.title}`);
                    }}
                    className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0"
                    style={{
                      backgroundColor: 'var(--m3-surface-high)',
                      color: 'var(--m3-text-2)'
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                  <M3Switch
                    ariaLabel={`启停定时任务 ${task.title}`}
                    checked={task.enabled}
                    onCheckedChange={() => toggleScheduledTask(task.id)}
                  />
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* 开发者模式 */}
      <div
        className="flex items-center justify-between gap-3 rounded-[14px] p-3.5"
        style={{ backgroundColor: 'var(--m3-surface)' }}
      >
        <div>
          <div className="text-[12.5px] font-semibold text-[var(--m3-text)]">
            开发者模式
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--m3-text-2)]">
            开启后将在侧边栏顶栏显示工具调试台入口。
          </div>
        </div>
        <M3Switch
          ariaLabel="开发者模式"
          checked={developerMode}
          onCheckedChange={(checked) => {
            setDeveloperMode(checked);
            onNotify(checked ? '已开启开发者模式' : '已关闭开发者模式');
          }}
        />
      </div>

      {/* Shortcut 新建/编辑弹窗 */}
      <M3Dialog
        open={shortcutDialogOpen}
        onOpenChange={setShortcutDialogOpen}
        title={editingShortcutId ? '编辑快捷指令' : '新建快捷指令'}
        description="支持通过斜杠命令快速调用模板或录制的工作流操作序列。"
      >
        <div className="flex max-h-[70vh] flex-col gap-2.5 overflow-y-auto pr-0.5">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[var(--m3-text-2)]">
              斜杠命令
            </label>
            <input
              type="text"
              value={scCommand}
              onChange={(e) => setScCommand(e.target.value)}
              placeholder="/deploy"
              className="h-8 w-full rounded-[10px] border border-transparent px-2.5 font-mono text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-surface)',
                color: 'var(--m3-text)'
              }}
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-[var(--m3-text-2)]">
              标题
            </label>
            <input
              type="text"
              value={scTitle}
              onChange={(e) => setScTitle(e.target.value)}
              placeholder="例如：汇总页面主要内容"
              className="h-8 w-full rounded-[10px] border border-transparent px-2.5 text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-surface)',
                color: 'var(--m3-text)'
              }}
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-[var(--m3-text-2)]">
              绑定域名（可选，留空则在全部受控站点生效）
            </label>
            <input
              type="text"
              value={scBoundDomain}
              onChange={(e) => setScBoundDomain(e.target.value)}
              placeholder="例如：github.com 或 *.corp.example"
              className="h-8 w-full rounded-[10px] border border-transparent px-2.5 font-mono text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-surface)',
                color: 'var(--m3-text)'
              }}
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-[var(--m3-text-2)]">
              指令提示词模板
            </label>
            <textarea
              rows={4}
              value={scPrompt}
              onChange={(e) => setScPrompt(e.target.value)}
              placeholder="输入触发时执行的提示词指令..."
              className="w-full resize-y rounded-[10px] border border-transparent p-2.5 text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-surface)',
                color: 'var(--m3-text)'
              }}
            />
          </div>

          {scSteps.length > 0 ? (
            <div
              className="flex flex-col gap-1.5 rounded-[10px] p-2.5"
              style={{ backgroundColor: 'var(--m3-surface)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[var(--m3-text)]">
                  已录制的交互步骤（{scSteps.length} 步）
                </span>
                <button
                  type="button"
                  onClick={() => setScSteps([])}
                  className="cursor-pointer border-0 bg-transparent p-0 text-[10.5px] font-medium text-[var(--m3-err)]"
                >
                  清除录制步骤
                </button>
              </div>
              <div className="flex max-h-28 flex-col gap-1 overflow-y-auto text-[10.5px] text-[var(--m3-text-2)]">
                {scSteps.map((step, idx) => (
                  <div key={`${step.timestamp}-${idx}`} className="truncate font-mono">
                    {idx + 1}. {summarizeRecordedStep(step)}
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div className="mt-1 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShortcutDialogOpen(false)}
              className="h-8 cursor-pointer rounded-full border-0 px-3.5 text-[11.5px] font-medium"
              style={{
                backgroundColor: 'var(--m3-surface-high)',
                color: 'var(--m3-text)'
              }}
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleSaveShortcut}
              className="h-8 cursor-pointer rounded-full border-0 px-4 text-[11.5px] font-medium"
              style={{
                backgroundColor: 'var(--m3-primary)',
                color: 'var(--m3-on-primary)'
              }}
            >
              保存
            </button>
          </div>
        </div>
      </M3Dialog>

      {/* 定时任务新建/编辑弹窗 */}
      <M3Dialog
        open={taskDialogOpen}
        onOpenChange={setTaskDialogOpen}
        title={editingTaskId ? '编辑定时任务' : '新建定时任务'}
        description="支持固定间隔、每日或每周按点自动执行，或仅发送系统提醒待人工确认。"
      >
        <div className="flex max-h-[72vh] flex-col gap-2.5 overflow-y-auto pr-0.5">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[var(--m3-text-2)]">
              任务名称
            </label>
            <input
              type="text"
              value={taskTitle}
              onChange={(e) => setTaskTitle(e.target.value)}
              placeholder="例如：每日 09:00 汇总趋势"
              className="h-8 w-full rounded-[10px] border border-transparent px-2.5 text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-surface)',
                color: 'var(--m3-text)'
              }}
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--m3-text-2)]">
                调度周期
              </label>
              <M3Select
                ariaLabel="选择调度周期"
                value={taskScheduleType}
                onValueChange={(v) => setTaskScheduleType(v as ScheduleType)}
                options={[
                  { value: 'daily', label: '每日定时' },
                  { value: 'interval', label: '固定间隔' },
                  { value: 'weekly', label: '每周定时' }
                ]}
              />
            </div>

            {taskScheduleType === 'interval' ? (
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--m3-text-2)]">
                  间隔分钟（≥1）
                </label>
                <input
                  type="number"
                  min={1}
                  value={taskIntervalMinutes}
                  onChange={(e) => setTaskIntervalMinutes(e.target.value)}
                  className="h-8 w-full rounded-[10px] border border-transparent px-2.5 font-mono text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
                  style={{
                    backgroundColor: 'var(--m3-surface)',
                    color: 'var(--m3-text)'
                  }}
                />
              </div>
            ) : (
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--m3-text-2)]">
                  触发时刻
                </label>
                <input
                  type="time"
                  value={taskTimeOfDay}
                  onChange={(e) => setTaskTimeOfDay(e.target.value)}
                  className="h-8 w-full rounded-[10px] border border-transparent px-2.5 font-mono text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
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
              <label className="mb-1 block text-[11px] font-medium text-[var(--m3-text-2)]">
                执行星期
              </label>
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAY_OPTIONS.map((opt) => {
                  const selected = taskWeekdays.includes(opt.value);
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => toggleTaskWeekday(opt.value)}
                      className="h-7 w-8 cursor-pointer rounded-full border-0 text-[11px] font-medium"
                      style={{
                        backgroundColor: selected
                          ? 'var(--m3-primary)'
                          : 'var(--m3-surface-high)',
                        color: selected
                          ? 'var(--m3-on-primary)'
                          : 'var(--m3-text-2)'
                      }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div>
            <label className="mb-1 block text-[11px] font-medium text-[var(--m3-text-2)]">
              执行模式
            </label>
            <M3Select
              ariaLabel="选择执行模式"
              value={taskExecutionMode}
              onValueChange={(v) =>
                setTaskExecutionMode(v as ScheduledExecutionMode)
              }
              options={[
                { value: 'silent', label: '后台静默执行' },
                { value: 'notify_only', label: '仅到点提醒' }
              ]}
            />
          </div>

          <div
            className="flex items-center justify-between gap-2 rounded-[10px] px-3 py-2"
            style={{ backgroundColor: 'var(--m3-surface)' }}
          >
            <div className="flex items-center gap-2">
              <span className="text-[11.5px] text-[var(--m3-text)]">
                启用提示音
              </span>
              <button
                type="button"
                onClick={() => void handleTestSound()}
                className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border-0 px-2.5 text-[10.5px] font-medium"
                style={{
                  backgroundColor: 'var(--m3-surface-high)',
                  color: 'var(--m3-primary)'
                }}
              >
                <Volume2 size={11} />
                <span>试听</span>
              </button>
            </div>
            <M3Switch
              ariaLabel="启用任务提示音"
              checked={taskPlaySound}
              onCheckedChange={setTaskPlaySound}
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-[var(--m3-text-2)]">
              任务执行提示词
            </label>
            <textarea
              rows={3}
              value={taskPrompt}
              onChange={(e) => setTaskPrompt(e.target.value)}
              placeholder="输入定时触发时需要执行的网页任务提示词..."
              className="w-full resize-y rounded-[10px] border border-transparent p-2.5 text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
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
              className="h-8 cursor-pointer rounded-full border-0 px-3.5 text-[11.5px] font-medium"
              style={{
                backgroundColor: 'var(--m3-surface-high)',
                color: 'var(--m3-text)'
              }}
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleSaveTask}
              className="h-8 cursor-pointer rounded-full border-0 px-4 text-[11.5px] font-medium"
              style={{
                backgroundColor: 'var(--m3-primary)',
                color: 'var(--m3-on-primary)'
              }}
            >
              保存
            </button>
          </div>
        </div>
      </M3Dialog>
    </div>
  );
}
