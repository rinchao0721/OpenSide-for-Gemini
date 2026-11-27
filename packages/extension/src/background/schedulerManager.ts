import {
  DEFAULT_PROFILES,
  DEFAULT_PROVIDERS,
  DEFAULT_SCHEDULED_TASKS,
  PENDING_TASK_PREFILL_STORAGE_KEY,
  type AgentProfile,
  type LlmMessage,
  type NotificationTone,
  type PendingTaskPrefill,
  type ProviderConfig,
  type ScheduledRunStatus,
  type ScheduledTaskItem
} from '@gemini-chrome/shared';
import { cdpManager } from '../engine/cdpManager';
import { offscreenManager } from '../engine/offscreenManager';
import { SETTINGS_STORAGE_KEY } from '../engine/securityGuard';
import { toolRegistry } from '../engine/toolRegistry';
import { runAgentLoop } from '../llm/agentRunner';
import {
  checkProviderCredentials,
  resolveProviderAndModel
} from '../llm/providerHub';
import { getT, initBackgroundLocale } from '../i18n/runtimeLocale';

export const SCHEDULED_ALARM_PREFIX = 'gemini_task::';
export const TASK_NOTIFICATION_PREFIX = 'gemini_task_notif::';
export const SCHEDULED_RUN_TIMEOUT_MS = 10 * 60 * 1000;
export const SCHEDULED_KEEPALIVE_INTERVAL_MS = 20 * 1000;

interface StoredSettingsSnapshot {
  providers?: ProviderConfig[];
  profiles?: AgentProfile[];
  activeProfileId?: string;
  scheduledTasks?: ScheduledTaskItem[];
}

export type ComputedAlarmSchedule =
  | { kind: 'interval'; periodInMinutes: number }
  | { kind: 'once'; when: number };

function parseTimeOfDay(raw?: string): { hours: number; minutes: number } {
  const match = /^(\d{1,2}):(\d{2})$/.exec((raw ?? '09:00').trim());
  if (!match) {
    return { hours: 9, minutes: 0 };
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (
    !Number.isInteger(hours) ||
    !Number.isInteger(minutes) ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59
  ) {
    return { hours: 9, minutes: 0 };
  }
  return { hours, minutes };
}

/**
 * 计算定时任务的下一次触发计划；interval 钳制为 >= 1 分钟，daily/weekly 按本地时间计算。
 */
export function computeNextScheduledTime(
  task: ScheduledTaskItem,
  nowMs = Date.now()
): ComputedAlarmSchedule | null {
  if (!task.enabled) {
    return null;
  }

  const scheduleType = task.scheduleType ?? 'daily';

  if (scheduleType === 'interval') {
    const rawMinutes = Number(task.intervalMinutes ?? 60);
    const periodInMinutes = Number.isFinite(rawMinutes)
      ? Math.max(1, Math.round(rawMinutes))
      : 60;
    return { kind: 'interval', periodInMinutes };
  }

  const { hours, minutes } = parseTimeOfDay(task.timeOfDay);

  if (scheduleType === 'daily') {
    const candidate = new Date(nowMs);
    candidate.setHours(hours, minutes, 0, 0);
    if (candidate.getTime() <= nowMs) {
      candidate.setDate(candidate.getDate() + 1);
    }
    return { kind: 'once', when: candidate.getTime() };
  }

  if (scheduleType === 'weekly') {
    const validDays = Array.isArray(task.weekdays)
      ? task.weekdays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
      : [];
    const allowedSet = new Set<number>(
      validDays.length > 0 ? validDays : [1, 2, 3, 4, 5]
    );

    for (let offset = 0; offset <= 7; offset++) {
      const candidate = new Date(nowMs);
      candidate.setDate(candidate.getDate() + offset);
      candidate.setHours(hours, minutes, 0, 0);
      if (allowedSet.has(candidate.getDay()) && candidate.getTime() > nowMs) {
        return { kind: 'once', when: candidate.getTime() };
      }
    }
  }

  return null;
}

function formatRunTimestampLabel(ts: number): string {
  try {
    const d = new Date(ts);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return String(ts);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readSettingsSnapshot(): Promise<{
  raw: Record<string, unknown>;
  providers: ProviderConfig[];
  profiles: AgentProfile[];
  activeProfile: AgentProfile;
  scheduledTasks: ScheduledTaskItem[];
}> {
  const fallbackProviders = structuredClone(DEFAULT_PROVIDERS);
  const fallbackProfiles = structuredClone(DEFAULT_PROFILES);
  const fallbackTasks = structuredClone(DEFAULT_SCHEDULED_TASKS);

  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return {
      raw: {},
      providers: fallbackProviders,
      profiles: fallbackProfiles,
      activeProfile: fallbackProfiles[0],
      scheduledTasks: fallbackTasks
    };
  }

  try {
    const stored = await chrome.storage.local.get(SETTINGS_STORAGE_KEY);
    const raw = (stored?.[SETTINGS_STORAGE_KEY] ?? {}) as StoredSettingsSnapshot &
      Record<string, unknown>;

    const providers =
      Array.isArray(raw.providers) && raw.providers.length > 0
        ? raw.providers
        : fallbackProviders;
    const profiles =
      Array.isArray(raw.profiles) && raw.profiles.length > 0
        ? raw.profiles
        : fallbackProfiles;
    const activeProfile =
      profiles.find((p) => p.id === raw.activeProfileId) ?? profiles[0];
    const scheduledTasks = Array.isArray(raw.scheduledTasks)
      ? raw.scheduledTasks
      : fallbackTasks;

    return { raw, providers, profiles, activeProfile, scheduledTasks };
  } catch {
    return {
      raw: {},
      providers: fallbackProviders,
      profiles: fallbackProfiles,
      activeProfile: fallbackProfiles[0],
      scheduledTasks: fallbackTasks
    };
  }
}

async function persistTaskRunOutcome(
  taskId: string,
  patch: {
    lastRunStatus: ScheduledRunStatus;
    lastRunSummary: string;
    lastRunTimestamp: number;
    lastRunAt: string;
  }
): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
  try {
    const { raw, scheduledTasks } = await readSettingsSnapshot();
    const updatedTasks = scheduledTasks.map((t) =>
      t.id === taskId ? { ...t, ...patch } : t
    );
    await chrome.storage.local.set({
      [SETTINGS_STORAGE_KEY]: {
        ...raw,
        scheduledTasks: updatedTasks
      }
    });
  } catch {
    // 忽略持久化写回失败
  }
}

function getNotificationIconUrl(): string {
  if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
    return chrome.runtime.getURL('icons/icon-128.png');
  }
  return 'icons/icon-128.png';
}

async function showDesktopNotification(
  notificationId: string,
  title: string,
  message: string
): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.notifications?.create) return;
  try {
    await chrome.notifications.create(notificationId, {
      type: 'basic',
      iconUrl: getNotificationIconUrl(),
      title,
      message: message.slice(0, 200)
    });
  } catch {
    // 忽略通知权限或创建失败
  }
}

export class SchedulerManager {
  private activeRuns = new Map<string, AbortController>();

  abortAllRuns(): number {
    let abortedCount = 0;
    for (const controller of this.activeRuns.values()) {
      if (!controller.signal.aborted) {
        controller.abort();
        abortedCount++;
      }
    }
    return abortedCount;
  }

  async playNotificationSound(
    tone: NotificationTone = 'chime'
  ): Promise<{ ok: boolean; error?: string }> {
    await initBackgroundLocale();
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
      return { ok: false, error: getT()('runtime.background.scheduler.audioUnsupported') };
    }

    await offscreenManager.ensureOffscreenDocument();

    const trySend = async () => {
      const resp = await chrome.runtime.sendMessage({
        type: 'OFFSCREEN_PLAY_AUDIO',
        tone
      });
      return (resp && typeof resp === 'object' ? resp : null) as {
        ok?: boolean;
        error?: string;
      } | null;
    };

    try {
      const first = await trySend();
      if (first) {
        return { ok: Boolean(first.ok), error: first.error };
      }
    } catch {
      // Offscreen 初次启动时延后重试一次
    }

    await sleep(150);
    try {
      const second = await trySend();
      if (second) {
        return { ok: Boolean(second.ok), error: second.error };
      }
      return { ok: false, error: getT()('runtime.background.scheduler.audioNoResponse') };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }

  async syncAllAlarms(): Promise<{
    ok: boolean;
    scheduledCount?: number;
    error?: string;
  }> {
    await initBackgroundLocale();
    if (typeof chrome === 'undefined' || !chrome.alarms) {
      return { ok: false, error: getT()('runtime.background.scheduler.alarmsUnavailable') };
    }

    try {
      const { scheduledTasks } = await readSettingsSnapshot();
      const existing = await chrome.alarms.getAll();

      await Promise.all(
        existing
          .filter((a) => a.name.startsWith(SCHEDULED_ALARM_PREFIX))
          .map((a) => chrome.alarms.clear(a.name))
      );

      let scheduledCount = 0;
      const nowMs = Date.now();

      for (const task of scheduledTasks) {
        const schedule = computeNextScheduledTime(task, nowMs);
        if (!schedule) continue;
        const alarmName = `${SCHEDULED_ALARM_PREFIX}${task.id}`;
        if (schedule.kind === 'interval') {
          await chrome.alarms.create(alarmName, {
            periodInMinutes: schedule.periodInMinutes
          });
        } else {
          await chrome.alarms.create(alarmName, {
            when: schedule.when
          });
        }
        scheduledCount++;
      }

      return { ok: true, scheduledCount };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }

  async runTaskById(taskId: string): Promise<{
    ok: boolean;
    status?: ScheduledRunStatus;
    summary?: string;
    error?: string;
  }> {
    await initBackgroundLocale();
    const t = getT();
    const { providers, activeProfile, scheduledTasks } = await readSettingsSnapshot();
    const task = scheduledTasks.find((t) => t.id === taskId);
    if (!task) {
      return { ok: false, error: t('runtime.background.scheduler.taskNotFound', { taskId }) };
    }

    const now = Date.now();
    const executionMode = task.executionMode ?? 'silent';

    if (executionMode === 'notify_only') {
      const prefill: PendingTaskPrefill = {
        taskId: task.id,
        title: task.title,
        prompt: task.prompt,
        createdAt: now
      };
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        await chrome.storage.local
          .set({ [PENDING_TASK_PREFILL_STORAGE_KEY]: prefill })
          .catch(() => {});
      }

      await showDesktopNotification(
        `${TASK_NOTIFICATION_PREFIX}${task.id}::${now}`,
        t('runtime.notifications.schedulerReminderTitle', { title: task.title }),
        task.prompt
      );

      if (task.playSound === true) {
        await this.playNotificationSound('chime');
      }

      const summary = t('runtime.background.scheduler.notifiedSummary');
      await persistTaskRunOutcome(task.id, {
        lastRunStatus: 'notified',
        lastRunSummary: summary,
        lastRunTimestamp: now,
        lastRunAt: formatRunTimestampLabel(now)
      });

      return { ok: true, status: 'notified', summary };
    }

    // 静默后台执行模式：严格校验有效模型凭证并过安全策略网关
    const target = resolveProviderAndModel(providers, activeProfile.roles.navigator);
    const credCheck = target ? checkProviderCredentials(target.provider) : null;

    if (!target || !credCheck?.ok) {
      const reason =
        credCheck?.reason ??
        t('runtime.background.scheduler.missingCredentials');
      await persistTaskRunOutcome(task.id, {
        lastRunStatus: 'error',
        lastRunSummary: reason,
        lastRunTimestamp: now,
        lastRunAt: formatRunTimestampLabel(now)
      });
      if (task.playSound !== false) {
        await this.playNotificationSound('alert');
      }
      await showDesktopNotification(
        `${TASK_NOTIFICATION_PREFIX}${task.id}::${now}`,
        t('runtime.notifications.schedulerFailedTitle', { title: task.title }),
        reason
      );
      return { ok: false, status: 'error', summary: reason, error: reason };
    }

    let createdTabId: number | undefined;
    const controller = new AbortController();
    const runKey = `${task.id}::${now}::${Math.random().toString(36).slice(2, 8)}`;
    let timedOut = false;
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
    let keepaliveTimer: ReturnType<typeof setInterval> | null = null;

    try {
      this.activeRuns.set(runKey, controller);

      timeoutTimer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, SCHEDULED_RUN_TIMEOUT_MS);

      // 每 20 秒调用一次轻量扩展 API 为 MV3 Service Worker 保活
      keepaliveTimer = setInterval(() => {
        try {
          const infoResult = chrome?.runtime?.getPlatformInfo?.();
          if (
            infoResult &&
            typeof (infoResult as Promise<unknown>).catch === 'function'
          ) {
            (infoResult as Promise<unknown>).catch(() => {});
          }
        } catch {
          // 忽略保活调用异常
        }
      }, SCHEDULED_KEEPALIVE_INTERVAL_MS);

      if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
        const created = await chrome.tabs.create({
          url: 'about:blank',
          active: false
        });
        createdTabId = created.id;
        if (typeof createdTabId === 'number' && chrome.tabs.group) {
          const gid = await chrome.tabs
            .group({ tabIds: [createdTabId] })
            .catch(() => undefined);
          if (typeof gid === 'number' && chrome.tabGroups?.update) {
            await chrome.tabGroups
              .update(gid, { title: 'Gemini', color: 'blue' })
              .catch(() => {});
          }
        }
      }

      const messages: LlmMessage[] = [
        {
          role: 'user',
          parts: [{ type: 'text', text: task.prompt }]
        }
      ];

      const result = await runAgentLoop({
        profile: activeProfile,
        providers,
        messages,
        tools: toolRegistry.listToolDefinitions(),
        sessionId: `scheduled-${task.id}-${now}`,
        tabId: createdTabId,
        signal: controller.signal,
        executeTool: (req) => toolRegistry.executeTool(req)
      });

      const finishTs = Date.now();
      const isAborted = result.stopReason === 'aborted' || controller.signal.aborted;

      let summary: string;
      let status: ScheduledRunStatus;
      let notifTitle: string;

      if (timedOut) {
        summary = t('runtime.background.scheduler.timedOutSummary');
        status = 'error';
        notifTitle = t('runtime.notifications.schedulerFailedTitle', { title: task.title });
      } else if (isAborted) {
        summary = t('runtime.background.scheduler.stoppedSummary');
        status = 'error';
        notifTitle = t('runtime.notifications.schedulerStoppedTitle', { title: task.title });
      } else {
        summary = result.ok
          ? (result.finalText || t('runtime.background.scheduler.completedFallback')).slice(0, 260)
          : result.error || result.finalText || t('runtime.background.scheduler.incompleteFallback');
        status = result.ok ? 'ok' : 'error';
        notifTitle = result.ok
          ? t('runtime.notifications.schedulerCompletedTitle', { title: task.title })
          : t('runtime.notifications.schedulerFailedTitle', { title: task.title });
      }

      await persistTaskRunOutcome(task.id, {
        lastRunStatus: status,
        lastRunSummary: summary,
        lastRunTimestamp: finishTs,
        lastRunAt: formatRunTimestampLabel(finishTs)
      });

      if (task.playSound !== false) {
        await this.playNotificationSound(
          !isAborted && !timedOut && result.ok ? 'complete' : 'alert'
        );
      }

      await showDesktopNotification(
        `${TASK_NOTIFICATION_PREFIX}${task.id}::${finishTs}`,
        notifTitle,
        summary
      );

      const succeeded = !isAborted && !timedOut && result.ok;
      return {
        ok: succeeded,
        status,
        summary,
        ...(succeeded ? {} : { error: summary })
      };
    } catch (err) {
      const finishTs = Date.now();
      const reason = timedOut
        ? t('runtime.background.scheduler.timedOutSummary')
        : controller.signal.aborted
          ? t('runtime.background.scheduler.stoppedSummary')
          : err instanceof Error
            ? err.message
            : String(err);
      await persistTaskRunOutcome(task.id, {
        lastRunStatus: 'error',
        lastRunSummary: reason,
        lastRunTimestamp: finishTs,
        lastRunAt: formatRunTimestampLabel(finishTs)
      });
      if (task.playSound !== false) {
        await this.playNotificationSound('alert');
      }
      return { ok: false, status: 'error', summary: reason, error: reason };
    } finally {
      this.activeRuns.delete(runKey);
      if (timeoutTimer !== null) {
        clearTimeout(timeoutTimer);
      }
      if (keepaliveTimer !== null) {
        clearInterval(keepaliveTimer);
      }
      if (typeof createdTabId === 'number') {
        cdpManager.cleanupTab(createdTabId);
        await chrome.tabs?.remove?.(createdTabId).catch(() => {});
      }
    }
  }

  async handleAlarm(alarm: chrome.alarms.Alarm): Promise<void> {
    if (!alarm?.name?.startsWith(SCHEDULED_ALARM_PREFIX)) {
      return;
    }
    const taskId = alarm.name.slice(SCHEDULED_ALARM_PREFIX.length);
    await this.runTaskById(taskId);
    // 单次 daily/weekly 触发后重新计算并安排下一次闹钟
    await this.syncAllAlarms();
  }

  async handleNotificationClicked(notificationId: string): Promise<void> {
    if (!notificationId.startsWith(TASK_NOTIFICATION_PREFIX)) {
      return;
    }

    try {
      await Promise.resolve(chrome.notifications?.clear?.(notificationId));
    } catch {
      // 忽略通知清理异常
    }

    const rawSuffix = notificationId.slice(TASK_NOTIFICATION_PREFIX.length);
    const taskId = rawSuffix.split('::')[0] ?? '';
    const { scheduledTasks } = await readSettingsSnapshot();
    const task = scheduledTasks.find((t) => t.id === taskId);

    let prefill: PendingTaskPrefill | null = task
      ? {
          taskId: task.id,
          title: task.title,
          prompt: task.prompt,
          createdAt: Date.now()
        }
      : null;

    if (!prefill && typeof chrome !== 'undefined' && chrome.storage?.local) {
      const stored = await chrome.storage.local
        .get(PENDING_TASK_PREFILL_STORAGE_KEY)
        .catch(() => ({}));
      const cached = (stored as Record<string, unknown>)[
        PENDING_TASK_PREFILL_STORAGE_KEY
      ] as PendingTaskPrefill | undefined;
      if (cached && (!taskId || cached.taskId === taskId)) {
        prefill = cached;
      }
    }

    if (prefill && typeof chrome !== 'undefined' && chrome.storage?.local) {
      await chrome.storage.local
        .set({ [PENDING_TASK_PREFILL_STORAGE_KEY]: prefill })
        .catch(() => {});
    }

    if (typeof chrome !== 'undefined' && chrome.windows?.getLastFocused && chrome.sidePanel?.open) {
      const win = await chrome.windows.getLastFocused().catch(() => null);
      if (typeof win?.id === 'number') {
        await chrome.sidePanel.open({ windowId: win.id }).catch(() => {});
      }
    }

    if (prefill && typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      chrome.runtime
        .sendMessage({
          type: 'SCHEDULED_TASK_PREFILL',
          taskId: prefill.taskId,
          title: prefill.title,
          prompt: prefill.prompt
        })
        .catch(() => {});
    }
  }
}

export const schedulerManager = new SchedulerManager();
