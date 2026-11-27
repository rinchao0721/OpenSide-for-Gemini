import type {
  RecordedWorkflowStep,
  ScheduledTaskItem,
  ShortcutItem
} from '@gemini-chrome/shared';
import { getT } from '../i18n/runtimeLocale';

const WEEKDAY_KEYS = [
  'runtime.shortcut.weekdays.sun',
  'runtime.shortcut.weekdays.mon',
  'runtime.shortcut.weekdays.tue',
  'runtime.shortcut.weekdays.wed',
  'runtime.shortcut.weekdays.thu',
  'runtime.shortcut.weekdays.fri',
  'runtime.shortcut.weekdays.sat'
] as const;

/**
 * 规范化斜杠命令名称：去除空白并确保以 `/` 开头。
 */
export function normalizeSlashCommand(raw: string): string {
  const collapsed = raw.trim().replace(/\s+/g, '');
  if (!collapsed) return '';
  return collapsed.startsWith('/') ? collapsed : `/${collapsed}`;
}

function normalizeHostPattern(raw?: string): string {
  if (!raw) return '';
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    .split(':')[0]
    .replace(/^\*\./, '')
    .replace(/^www\./, '');
}

/**
 * 按斜杠前缀或关键词过滤已启用的快捷指令列表。
 */
export function filterShortcutsByQuery(
  shortcuts: ShortcutItem[],
  rawInput: string
): ShortcutItem[] {
  const enabled = shortcuts.filter((item) => item.enabled);
  const trimmed = rawInput.trim().toLowerCase();
  if (!trimmed || trimmed === '/') {
    return enabled;
  }

  const query = trimmed.startsWith('/') ? trimmed.slice(1) : trimmed;
  if (!query) return enabled;

  return enabled.filter(
    (item) =>
      item.command.toLowerCase().includes(query) ||
      item.title.toLowerCase().includes(query) ||
      item.prompt.toLowerCase().includes(query)
  );
}

/**
 * 从用户输入文本中匹配已启用的斜杠快捷指令及附加参数。
 */
export function findMatchedShortcutByInput(
  shortcuts: ShortcutItem[],
  rawInput: string
): { shortcut: ShortcutItem; extraArgs: string } | null {
  const trimmed = rawInput.trim();
  if (!trimmed.startsWith('/')) return null;

  const spaceIdx = trimmed.search(/\s/);
  const commandToken = (spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx)).toLowerCase();
  const extraArgs = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1).trim();

  const matched = shortcuts.find(
    (item) =>
      item.enabled && normalizeSlashCommand(item.command).toLowerCase() === commandToken
  );

  return matched ? { shortcut: matched, extraArgs } : null;
}

/**
 * 校验快捷指令绑定域名与当前活动页域名是否匹配（支持精确与子域名，自动剔除 `*.` 前缀）。
 */
export function checkShortcutDomainMatch(
  shortcut: ShortcutItem,
  currentDomain?: string
): { ok: boolean; reason?: string } {
  const bound = normalizeHostPattern(shortcut.boundDomain);
  if (!bound) {
    return { ok: true };
  }

  const current = normalizeHostPattern(currentDomain);
  if (!current) {
    return {
      ok: false,
      reason: getT()('runtime.shortcut.domainUnavailable', {
        command: shortcut.command,
        boundDomain: shortcut.boundDomain ?? ''
      })
    };
  }

  if (current === bound || current.endsWith(`.${bound}`)) {
    return { ok: true };
  }

  return {
    ok: false,
    reason: getT()('runtime.shortcut.domainMismatch', {
      command: shortcut.command,
      boundDomain: shortcut.boundDomain ?? '',
      current
    })
  };
}

function formatRecordedStepLine(step: RecordedWorkflowStep, index: number): string {
  const num = index + 1;
  switch (step.type) {
    case 'navigate':
      return `${num}. 页面跳转至 ${step.url || '(未知地址)'}`;
    case 'click': {
      const target = step.label || step.selector || step.role || '目标元素';
      const selectorPart = step.selector ? ` [selector: ${step.selector}]` : '';
      return `${num}. 点击「${target}」${selectorPart}`;
    }
    case 'input': {
      const target = step.label || step.selector || '输入框';
      const val = step.redacted
        ? '***[已脱敏]'
        : step.value !== undefined
          ? JSON.stringify(step.value)
          : '""';
      const selectorPart = step.selector ? ` [selector: ${step.selector}]` : '';
      return `${num}. 在「${target}」中输入 ${val}${selectorPart}`;
    }
    case 'keypress': {
      const target = step.label || step.selector || '当前控件';
      return `${num}. 在「${target}」按功能键 ${step.key || 'Enter'}`;
    }
    case 'submit': {
      const target = step.selector || '表单';
      return `${num}. 提交 ${target}`;
    }
    default:
      return `${num}. 执行动作 ${step.type}`;
  }
}

/**
 * 方案 C3 混合双轨提示词组装：存在录制步骤时附加结构化操作参考序列，引导 Agent 优先使用 browser_batch。
 */
export function buildHybridShortcutPrompt(
  shortcut: ShortcutItem,
  extraArgs?: string
): string {
  const basePrompt = shortcut.prompt.trim();
  const cleanArgs = extraArgs?.trim();
  const steps = Array.isArray(shortcut.recordedSteps) ? shortcut.recordedSteps : [];

  if (steps.length === 0) {
    return [basePrompt, cleanArgs ? `补充要求：${cleanArgs}` : '']
      .filter(Boolean)
      .join('\n\n');
  }

  const lines = steps.map((step, idx) => formatRecordedStepLine(step, idx));
  const sections = [
    `请执行快捷工作流「${shortcut.title}」（${shortcut.command}）：`,
    `【已录制操作参考序列（共 ${steps.length} 步）】\n请先检查当前页面状态，优先使用 browser_batch 按以下顺序批量容错执行交互；若页面结构微调导致定位失效，请结合 read_page / find 自动语义恢复：\n${lines.join('\n')}`
  ];

  if (basePrompt) {
    sections.push(`【任务目标与补充指令】\n${basePrompt}`);
  }
  if (cleanArgs) {
    sections.push(`【本次附加参数】\n${cleanArgs}`);
  }

  return sections.join('\n\n');
}

/**
 * 格式化定时任务的自然中文调度标签，避免暴露底层调度机制名称。
 */
export function formatScheduledTaskCronLabel(
  task: Pick<
    ScheduledTaskItem,
    'scheduleType' | 'intervalMinutes' | 'timeOfDay' | 'weekdays'
  >
): string {
  const t = getT();
  if (task.scheduleType === 'interval') {
    const mins =
      typeof task.intervalMinutes === 'number' && Number.isFinite(task.intervalMinutes)
        ? Math.max(1, Math.round(task.intervalMinutes))
        : 60;
    if (mins >= 60 && mins % 60 === 0) {
      return t('runtime.shortcut.everyHours', { hours: mins / 60 });
    }
    return t('runtime.shortcut.everyMinutes', { minutes: mins });
  }

  const time =
    typeof task.timeOfDay === 'string' && /^\d{2}:\d{2}$/.test(task.timeOfDay)
      ? task.timeOfDay
      : '09:00';

  if (task.scheduleType === 'weekly') {
    const rawDays = Array.isArray(task.weekdays)
      ? Array.from(
          new Set(
            task.weekdays.filter(
              (d) => typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 6
            )
          )
        ).sort((a, b) => a - b)
      : [];
    const days = rawDays.length > 0 ? rawDays : [1, 2, 3, 4, 5];
    if (days.length === 7) {
      return t('runtime.shortcut.dailyAt', { time });
    }
    if (
      days.length === 5 &&
      days[0] === 1 &&
      days[1] === 2 &&
      days[2] === 3 &&
      days[3] === 4 &&
      days[4] === 5
    ) {
      return t('runtime.shortcut.weekdaysAt', { time });
    }
    const labels = days
      .map((d) => t(WEEKDAY_KEYS[d]))
      .join(t('runtime.shortcut.weekdayJoiner'));
    return t('runtime.shortcut.weeklyAt', { days: labels, time });
  }

  return t('runtime.shortcut.dailyAt', { time });
}
