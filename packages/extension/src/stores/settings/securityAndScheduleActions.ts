import type { ScheduledTaskItem } from '@gemini-chrome/shared';
import { getT } from '../../i18n/runtimeLocale';
import { syncScheduledTasks } from '../../lib/chrome';
import {
  formatScheduledTaskCronLabel,
  normalizeSlashCommand
} from '../../lib/shortcutWorkflow';
import { sanitizeScheduledTaskItem } from './settingsPersistence';
import type {
  SettingsCommitFn,
  SettingsGetFn,
  SettingsStoreState
} from './settingsTypes';

export function createSecurityAndScheduleActions(
  get: SettingsGetFn,
  commit: SettingsCommitFn
): Pick<
  SettingsStoreState,
  | 'addBlockedDomain'
  | 'removeBlockedDomain'
  | 'addAllowedDomain'
  | 'removeAllowedDomain'
  | 'setRedactSensitiveFields'
  | 'toggleShortcut'
  | 'addShortcut'
  | 'updateShortcut'
  | 'incrementShortcutRunCount'
  | 'removeShortcut'
  | 'toggleScheduledTask'
  | 'addScheduledTask'
  | 'updateScheduledTask'
  | 'removeScheduledTask'
  | 'recordScheduledTaskRun'
> {
  return {
    addBlockedDomain: (pattern) => {
      const clean = pattern.trim();
      if (!clean) return;
      void commit((s) => {
        if (s.security.blockedDomains.includes(clean)) return {};
        return {
          security: {
            ...s.security,
            blockedDomains: [...s.security.blockedDomains, clean]
          }
        };
      });
    },

    removeBlockedDomain: (pattern) =>
      commit((s) => ({
        security: {
          ...s.security,
          blockedDomains: s.security.blockedDomains.filter((d) => d !== pattern)
        }
      })),

    addAllowedDomain: async (domain) => {
      const clean = domain.trim().toLowerCase().replace(/^www\./, '');
      if (!clean) return;
      await commit((s) => {
        if (s.security.allowedDomains.includes(clean)) return {};
        return {
          security: {
            ...s.security,
            allowedDomains: [...s.security.allowedDomains, clean]
          }
        };
      });
    },

    removeAllowedDomain: (domain) =>
      commit((s) => ({
        security: {
          ...s.security,
          allowedDomains: s.security.allowedDomains.filter((d) => d !== domain)
        }
      })),

    setRedactSensitiveFields: (enabled) =>
      commit((s) => ({
        security: { ...s.security, redactSensitiveFields: enabled }
      })),

    toggleShortcut: (shortcutId) =>
      commit((s) => ({
        shortcuts: s.shortcuts.map((item) =>
          item.id === shortcutId ? { ...item, enabled: !item.enabled } : item
        )
      })),

    addShortcut: (item) =>
      commit((s) => ({
        shortcuts: [
          ...s.shortcuts,
          {
            ...item,
            command: normalizeSlashCommand(item.command) || item.command,
            id: `sc-${Date.now().toString(36)}`,
            runCount: 0,
            updatedAt: Date.now()
          }
        ]
      })),

    updateShortcut: (shortcutId, patch) =>
      commit((s) => ({
        shortcuts: s.shortcuts.map((item) => {
          if (item.id !== shortcutId) return item;
          const nextCommand =
            patch.command !== undefined
              ? normalizeSlashCommand(patch.command) || item.command
              : item.command;
          return {
            ...item,
            ...patch,
            command: nextCommand,
            updatedAt: Date.now()
          };
        })
      })),

    incrementShortcutRunCount: (shortcutId) =>
      commit((s) => ({
        shortcuts: s.shortcuts.map((item) =>
          item.id === shortcutId
            ? { ...item, runCount: (item.runCount || 0) + 1 }
            : item
        )
      })),

    removeShortcut: (shortcutId) =>
      commit((s) => ({
        shortcuts: s.shortcuts.filter((item) => item.id !== shortcutId)
      })),

    toggleScheduledTask: (taskId) => {
      void commit((s) => ({
        scheduledTasks: s.scheduledTasks.map((task) =>
          task.id === taskId ? { ...task, enabled: !task.enabled } : task
        )
      })).then(() => {
        void syncScheduledTasks();
      });
    },

    addScheduledTask: (item) => {
      const id = `task-${Date.now().toString(36)}`;
      const normalized = sanitizeScheduledTaskItem(
        {
          ...item,
          id,
          lastRunAt: getT()('runtime.settings.taskNotRunYet'),
          cronLabel: item.cronLabel?.trim() || formatScheduledTaskCronLabel(item)
        },
        get().scheduledTasks.length
      );
      void commit((s) => ({
        scheduledTasks: [...s.scheduledTasks, normalized]
      })).then(() => {
        void syncScheduledTasks();
      });
      return id;
    },

    updateScheduledTask: (taskId, patch) => {
      void commit((s) => ({
        scheduledTasks: s.scheduledTasks.map((task, idx) => {
          if (task.id !== taskId) return task;
          const merged: Partial<ScheduledTaskItem> = { ...task, ...patch };
          const shouldRecomputeLabel =
            patch.cronLabel === undefined &&
            (patch.scheduleType !== undefined ||
              patch.intervalMinutes !== undefined ||
              patch.timeOfDay !== undefined ||
              patch.weekdays !== undefined);
          if (shouldRecomputeLabel) {
            merged.cronLabel = formatScheduledTaskCronLabel(merged);
          }
          return sanitizeScheduledTaskItem(merged, idx);
        })
      })).then(() => {
        void syncScheduledTasks();
      });
    },

    removeScheduledTask: (taskId) => {
      void commit((s) => ({
        scheduledTasks: s.scheduledTasks.filter((task) => task.id !== taskId)
      })).then(() => {
        void syncScheduledTasks();
      });
    },

    recordScheduledTaskRun: (taskId, result) => {
      const ts = result.timestamp ?? Date.now();
      let formattedTime = getT()('runtime.settings.justNow');
      try {
        formattedTime = new Date(ts).toLocaleString('zh-CN', { hour12: false });
      } catch {
        // 保留默认时间文本
      }
      void commit((s) => ({
        scheduledTasks: s.scheduledTasks.map((task) =>
          task.id === taskId
            ? {
                ...task,
                lastRunStatus: result.status,
                lastRunSummary: result.summary,
                lastRunTimestamp: ts,
                lastRunAt: formattedTime
              }
            : task
        )
      }));
    }
  };
}
