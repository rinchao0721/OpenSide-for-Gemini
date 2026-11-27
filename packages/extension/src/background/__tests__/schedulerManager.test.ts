import { afterEach, describe, expect, it, vi } from 'vitest';
import { getT } from '../../i18n';
import {
  DEFAULT_PROFILES,
  DEFAULT_PROVIDERS,
  PENDING_TASK_PREFILL_STORAGE_KEY,
  type ScheduledTaskItem
} from '@gemini-chrome/shared';
import { SETTINGS_STORAGE_KEY } from '../../engine/securityGuard';

const { mockRunAgentLoop } = vi.hoisted(() => ({
  mockRunAgentLoop: vi.fn()
}));

vi.mock('../../llm/agentRunner', () => ({
  runAgentLoop: mockRunAgentLoop
}));

import {
  computeNextScheduledTime,
  SCHEDULED_ALARM_PREFIX,
  SCHEDULED_KEEPALIVE_INTERVAL_MS,
  SCHEDULED_RUN_TIMEOUT_MS,
  schedulerManager
} from '../schedulerManager';

describe('schedulerManager', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    mockRunAgentLoop.mockReset();
  });

  describe('computeNextScheduledTime', () => {
    it('未启用任务返回 null，interval 类型自动钳制 >= 1 分钟', () => {
      const disabledTask: ScheduledTaskItem = {
        id: 't1',
        title: 't1',
        cronLabel: '',
        prompt: 'p',
        enabled: false,
        scheduleType: 'interval',
        intervalMinutes: 15
      };
      expect(computeNextScheduledTime(disabledTask)).toBeNull();

      const subMinuteTask: ScheduledTaskItem = {
        ...disabledTask,
        enabled: true,
        intervalMinutes: 0
      };
      expect(computeNextScheduledTime(subMinuteTask)).toEqual({
        kind: 'interval',
        periodInMinutes: 1
      });
    });

    it('daily 模式正确处理当天未到点与已过点顺延至次日', () => {
      const morning = new Date(2026, 10, 27, 8, 30, 0, 0).getTime();
      const night = new Date(2026, 10, 27, 21, 0, 0, 0).getTime();
      const task: ScheduledTaskItem = {
        id: 't-daily',
        title: '每日简报',
        cronLabel: '每天 09:00',
        prompt: '总结页面',
        enabled: true,
        scheduleType: 'daily',
        timeOfDay: '09:00'
      };

      const sameDay = computeNextScheduledTime(task, morning);
      expect(sameDay?.kind).toBe('once');
      if (sameDay?.kind === 'once') {
        const d = new Date(sameDay.when);
        expect(d.getDate()).toBe(27);
        expect(d.getHours()).toBe(9);
        expect(d.getMinutes()).toBe(0);
      }

      const nextDay = computeNextScheduledTime(task, night);
      expect(nextDay?.kind).toBe('once');
      if (nextDay?.kind === 'once') {
        const d = new Date(nextDay.when);
        expect(d.getDate()).toBe(28);
        expect(d.getHours()).toBe(9);
      }
    });

    it('weekly 模式正确跨周末与跨周计算最近触发日', () => {
      // 2026-11-27 是周五；设定周一(1)与周三(3) 10:15 执行，20:00 后应顺延到下周一 11-30
      const fridayEvening = new Date(2026, 10, 27, 20, 0, 0, 0).getTime();
      const task: ScheduledTaskItem = {
        id: 't-weekly',
        title: '每周巡检',
        cronLabel: '每周一三 10:15',
        prompt: '巡检',
        enabled: true,
        scheduleType: 'weekly',
        timeOfDay: '10:15',
        weekdays: [1, 3]
      };

      const next = computeNextScheduledTime(task, fridayEvening);
      expect(next?.kind).toBe('once');
      if (next?.kind === 'once') {
        const d = new Date(next.when);
        expect(d.getDay()).toBe(1);
        expect(d.getDate()).toBe(30);
        expect(d.getHours()).toBe(10);
        expect(d.getMinutes()).toBe(15);
      }
    });
  });

  it('syncAllAlarms 清理旧闹钟并按启用状态重建，notify_only 写回预填与状态', async () => {
    const tasks: ScheduledTaskItem[] = [
      {
        id: 'task-notify',
        title: '早报提醒',
        cronLabel: '每 15 分钟',
        prompt: '帮我总结今日热点',
        enabled: true,
        scheduleType: 'interval',
        intervalMinutes: 15,
        executionMode: 'notify_only',
        playSound: false
      },
      {
        id: 'task-off',
        title: '未开启任务',
        cronLabel: '',
        prompt: '忽略',
        enabled: false
      }
    ];

    const storageState: Record<string, unknown> = {
      [SETTINGS_STORAGE_KEY]: {
        providers: DEFAULT_PROVIDERS,
        profiles: DEFAULT_PROFILES,
        activeProfileId: DEFAULT_PROFILES[0].id,
        scheduledTasks: tasks
      }
    };

    const alarmsClear = vi.fn(async () => true);
    const alarmsCreate = vi.fn(async () => {});
    const notifCreate = vi.fn(async () => 'notif-1');

    vi.stubGlobal('chrome', {
      runtime: {
        getURL: (p: string) => `chrome-extension://ext/${p}`
      },
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: storageState[key] })),
          set: vi.fn(async (patch: Record<string, unknown>) => {
            Object.assign(storageState, patch);
          })
        }
      },
      alarms: {
        getAll: vi.fn(async () => [
          { name: `${SCHEDULED_ALARM_PREFIX}stale` },
          { name: 'unrelated_alarm' }
        ]),
        clear: alarmsClear,
        create: alarmsCreate
      },
      notifications: {
        create: notifCreate
      }
    });

    const syncRes = await schedulerManager.syncAllAlarms();
    expect(syncRes).toEqual({ ok: true, scheduledCount: 1 });
    expect(alarmsClear).toHaveBeenCalledWith(`${SCHEDULED_ALARM_PREFIX}stale`);
    expect(alarmsClear).not.toHaveBeenCalledWith('unrelated_alarm');
    expect(alarmsCreate).toHaveBeenCalledWith(`${SCHEDULED_ALARM_PREFIX}task-notify`, {
      periodInMinutes: 15
    });

    const runRes = await schedulerManager.runTaskById('task-notify');
    expect(runRes.ok).toBe(true);
    expect(runRes.status).toBe('notified');
    expect(notifCreate).toHaveBeenCalledTimes(1);

    const prefill = storageState[PENDING_TASK_PREFILL_STORAGE_KEY] as {
      taskId: string;
      prompt: string;
    };
    expect(prefill.taskId).toBe('task-notify');
    expect(prefill.prompt).toBe('帮我总结今日热点');

    const updatedSettings = storageState[SETTINGS_STORAGE_KEY] as {
      scheduledTasks: ScheduledTaskItem[];
    };
    expect(updatedSettings.scheduledTasks[0].lastRunStatus).toBe('notified');
  });

  function setupSilentRunChromeMock(tasks: ScheduledTaskItem[]) {
    const testProfile = {
      ...DEFAULT_PROFILES[0],
      roles: {
        ...DEFAULT_PROFILES[0].roles,
        navigator: { providerId: 'google-ai-studio', modelId: 'gemini-3.5-flash' }
      }
    };
    const providers = DEFAULT_PROVIDERS.map((p) =>
      p.id === 'google-ai-studio'
        ? {
            ...p,
            apiKey: 'test-key',
            enabled: true,
            models: [
              {
                id: 'gemini-3.5-flash',
                label: 'gemini-3.5-flash',
                enabled: true,
                capabilities: ['vision', 'thinking', 'tools']
              }
            ]
          }
        : p
    );
    const storageState: Record<string, unknown> = {
      [SETTINGS_STORAGE_KEY]: {
        providers,
        profiles: [testProfile],
        activeProfileId: testProfile.id,
        scheduledTasks: tasks
      }
    };

    const getPlatformInfo = vi.fn(async () => ({ os: 'win' }));
    const notifCreate = vi.fn(async () => 'notif-1');

    vi.stubGlobal('chrome', {
      runtime: {
        getURL: (p: string) => `chrome-extension://ext/${p}`,
        getPlatformInfo
      },
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: storageState[key] })),
          set: vi.fn(async (patch: Record<string, unknown>) => {
            Object.assign(storageState, patch);
          })
        }
      },
      tabs: {
        create: vi.fn(async () => ({ id: 101 })),
        remove: vi.fn(async () => {})
      },
      notifications: {
        create: notifCreate
      }
    });

    return { storageState, getPlatformInfo, notifCreate };
  }

  it('abortAllRuns 可中止正在执行的定时任务并记录“已手动停止”', async () => {
    const tasks: ScheduledTaskItem[] = [
      {
        id: 'task-abort',
        title: '后台巡检',
        cronLabel: '每 15 分钟',
        prompt: '检查状态',
        enabled: true,
        executionMode: 'silent',
        playSound: false
      }
    ];
    const { storageState, notifCreate } = setupSilentRunChromeMock(tasks);

    let capturedSignal: AbortSignal | undefined;
    mockRunAgentLoop.mockImplementation(async (opts: { signal?: AbortSignal }) => {
      capturedSignal = opts.signal;
      await new Promise<void>((resolve) => {
        if (opts.signal?.aborted) {
          resolve();
          return;
        }
        opts.signal?.addEventListener('abort', () => resolve(), { once: true });
      });
      return {
        ok: false,
        stopReason: 'aborted',
        finalText: '',
        stepsUsed: 1,
        totalUsage: {}
      };
    });

    const runPromise = schedulerManager.runTaskById('task-abort');
    await vi.waitFor(() => {
      expect(mockRunAgentLoop).toHaveBeenCalledTimes(1);
    });
    expect(capturedSignal).toBeDefined();
    expect(capturedSignal?.aborted).toBe(false);

    const abortedCount = schedulerManager.abortAllRuns();
    expect(abortedCount).toBe(1);
    expect(capturedSignal?.aborted).toBe(true);

    const outcome = await runPromise;
    const t = getT();
    expect(outcome.ok).toBe(false);
    expect(outcome.status).toBe('error');
    expect(outcome.summary).toBe(t('runtime.background.scheduler.stoppedSummary'));

    const updatedSettings = storageState[SETTINGS_STORAGE_KEY] as {
      scheduledTasks: ScheduledTaskItem[];
    };
    expect(updatedSettings.scheduledTasks[0].lastRunStatus).toBe('error');
    expect(updatedSettings.scheduledTasks[0].lastRunSummary).toBe(
      t('runtime.background.scheduler.stoppedSummary')
    );
    expect(notifCreate).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        title: t('runtime.notifications.schedulerStoppedTitle', { title: '后台巡检' }),
        message: t('runtime.background.scheduler.stoppedSummary')
      })
    );
  });

  it('定时任务超时自动中止并清除保活定时器', async () => {
    vi.useFakeTimers();
    const tasks: ScheduledTaskItem[] = [
      {
        id: 'task-timeout',
        title: '长耗时任务',
        cronLabel: '每天 09:00',
        prompt: '一直等待',
        enabled: true,
        executionMode: 'silent',
        playSound: false
      }
    ];
    const { storageState, getPlatformInfo, notifCreate } = setupSilentRunChromeMock(tasks);

    mockRunAgentLoop.mockImplementation(async (opts: { signal?: AbortSignal }) => {
      await new Promise<void>((resolve) => {
        if (opts.signal?.aborted) {
          resolve();
          return;
        }
        opts.signal?.addEventListener('abort', () => resolve(), { once: true });
      });
      return {
        ok: false,
        stopReason: 'aborted',
        finalText: '',
        stepsUsed: 1,
        totalUsage: {}
      };
    });

    const runPromise = schedulerManager.runTaskById('task-timeout');
    await vi.advanceTimersByTimeAsync(SCHEDULED_KEEPALIVE_INTERVAL_MS * 2);
    expect(getPlatformInfo).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(SCHEDULED_RUN_TIMEOUT_MS);
    const outcome = await runPromise;

    const t = getT();
    expect(outcome.ok).toBe(false);
    expect(outcome.status).toBe('error');
    expect(outcome.summary).toBe(t('runtime.background.scheduler.timedOutSummary'));

    const updatedSettings = storageState[SETTINGS_STORAGE_KEY] as {
      scheduledTasks: ScheduledTaskItem[];
    };
    expect(updatedSettings.scheduledTasks[0].lastRunStatus).toBe('error');
    expect(updatedSettings.scheduledTasks[0].lastRunSummary).toBe(
      t('runtime.background.scheduler.timedOutSummary')
    );
    expect(notifCreate).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        title: t('runtime.notifications.schedulerFailedTitle', { title: '长耗时任务' }),
        message: t('runtime.background.scheduler.timedOutSummary')
      })
    );

    const callsAfterFinish = getPlatformInfo.mock.calls.length;
    await vi.advanceTimersByTimeAsync(SCHEDULED_KEEPALIVE_INTERVAL_MS * 3);
    expect(getPlatformInfo).toHaveBeenCalledTimes(callsAfterFinish);
  });

  it('正常结束时清除保活定时器不再触发', async () => {
    vi.useFakeTimers();
    const tasks: ScheduledTaskItem[] = [
      {
        id: 'task-ok',
        title: '快速任务',
        cronLabel: '每 15 分钟',
        prompt: '完成',
        enabled: true,
        executionMode: 'silent',
        playSound: false
      }
    ];
    const { getPlatformInfo } = setupSilentRunChromeMock(tasks);

    mockRunAgentLoop.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, SCHEDULED_KEEPALIVE_INTERVAL_MS + 100));
      return {
        ok: true,
        stopReason: 'completed',
        finalText: '完成总结',
        stepsUsed: 1,
        totalUsage: {}
      };
    });

    const runPromise = schedulerManager.runTaskById('task-ok');
    await vi.advanceTimersByTimeAsync(SCHEDULED_KEEPALIVE_INTERVAL_MS + 200);
    const outcome = await runPromise;

    expect(outcome.ok).toBe(true);
    expect(getPlatformInfo).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(SCHEDULED_KEEPALIVE_INTERVAL_MS * 3);
    expect(getPlatformInfo).toHaveBeenCalledTimes(1);
  });
});
