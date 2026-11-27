import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PROFILES,
  DEFAULT_PROVIDERS,
  PENDING_TASK_PREFILL_STORAGE_KEY,
  type ScheduledTaskItem
} from '@gemini-chrome/shared';
import { SETTINGS_STORAGE_KEY } from '../../engine/securityGuard';
import {
  computeNextScheduledTime,
  SCHEDULED_ALARM_PREFIX,
  schedulerManager
} from '../schedulerManager';

describe('schedulerManager', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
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
});
