import { describe, expect, it, vi } from 'vitest';
import { GROUP_REGISTER_GRACE_MS, SIDE_PANEL_PATH, SidePanelScope } from '../sidePanelScope';

function createScope(extensionGroups: Set<number>, tabs: chrome.tabs.Tab[] = []) {
  const calls: chrome.sidePanel.PanelOptions[] = [];
  const opened: chrome.sidePanel.OpenOptions[] = [];
  const sidePanel = {
    setOptions: vi.fn(async (opts: chrome.sidePanel.PanelOptions) => {
      calls.push(opts);
    }),
    open: vi.fn(async (opts: chrome.sidePanel.OpenOptions) => {
      opened.push(opts);
    }),
    setPanelBehavior: vi.fn(async () => {})
  };
  const scope = new SidePanelScope({
    sidePanel,
    isExtensionGroup: async (gid) => extensionGroups.has(gid),
    queryAllTabs: async () => tabs
  });
  const lastOptionFor = (tabId: number) =>
    [...calls].reverse().find((c) => c.tabId === tabId);
  return { scope, sidePanel, calls, opened, lastOptionFor };
}

describe('SidePanelScope', () => {
  it('初始化时关闭点击自动打开与全局面板，并按分组同步现有标签页', async () => {
    const groups = new Set([7]);
    const { scope, sidePanel, calls, lastOptionFor } = createScope(groups, [
      { id: 1, groupId: 7 } as chrome.tabs.Tab,
      { id: 2, groupId: -1 } as chrome.tabs.Tab,
      { id: 3, groupId: 9 } as chrome.tabs.Tab
    ]);
    await scope.init();

    expect(sidePanel.setPanelBehavior).toHaveBeenCalledWith({ openPanelOnActionClick: false });
    expect(calls[0]).toEqual({ enabled: false });
    expect(lastOptionFor(1)).toEqual({ tabId: 1, path: SIDE_PANEL_PATH, enabled: true });
    expect(lastOptionFor(2)).toEqual({ tabId: 2, enabled: false });
    expect(lastOptionFor(3)).toEqual({ tabId: 3, enabled: false });
  });

  it('标签页移入扩展组启用、移出后禁用', async () => {
    const groups = new Set([5]);
    const { scope, lastOptionFor } = createScope(groups);

    await scope.syncTab(10, 5);
    expect(lastOptionFor(10)?.enabled).toBe(true);
    expect(scope.isEnabledForTesting(10)).toBe(true);

    await scope.syncTab(10, -1);
    expect(lastOptionFor(10)).toEqual({ tabId: 10, enabled: false });
    expect(scope.isEnabledForTesting(10)).toBe(false);
  });

  it('用户手势打开时同步调用 open，建组完成前的分组事件不会收起面板', async () => {
    const groups = new Set<number>();
    const { scope, sidePanel, opened, lastOptionFor } = createScope(groups);

    scope.openForUserGesture(20);
    expect(sidePanel.open).toHaveBeenCalledTimes(1);
    expect(opened[0]).toEqual({ tabId: 20 });
    expect(lastOptionFor(20)?.enabled).toBe(true);

    // 组已创建但尚未登记为扩展组时触发的 onUpdated
    await scope.syncTab(20, 33);
    expect(lastOptionFor(20)?.enabled).toBe(true);

    groups.add(33);
    scope.markTabGrouped(20);
    await scope.syncTab(20, 33);
    expect(lastOptionFor(20)?.enabled).toBe(true);

    // 建组完成后再被拖出组，应正常收起
    await scope.syncTab(20, -1);
    expect(lastOptionFor(20)).toEqual({ tabId: 20, enabled: false });
  });

  it('扩展组被关闭导致标签解组后禁用，关闭的标签页清理状态', async () => {
    const groups = new Set([8]);
    const { scope, lastOptionFor } = createScope(groups);
    await scope.syncTab(30, 8);
    groups.delete(8);
    await scope.syncTab(30, -1);
    expect(lastOptionFor(30)?.enabled).toBe(false);

    scope.openForUserGesture(31);
    scope.forgetTab(31);
    expect(scope.isEnabledForTesting(31)).toBe(false);
  });

  it('分组查询异常与缺少 sidePanel API 时安全降级', async () => {
    const calls: chrome.sidePanel.PanelOptions[] = [];
    const scope = new SidePanelScope({
      sidePanel: {
        setOptions: async (o) => {
          calls.push(o);
        },
        open: async () => {},
        setPanelBehavior: async () => {}
      },
      isExtensionGroup: async () => {
        throw new Error('storage unavailable');
      },
      queryAllTabs: async () => {
        throw new Error('tabs unavailable');
      }
    });
    await expect(scope.init()).resolves.toBeUndefined();
    await scope.syncTab(40, 2);
    expect(calls.at(-1)).toEqual({ tabId: 40, enabled: false });

    const noop = new SidePanelScope({
      sidePanel: undefined,
      isExtensionGroup: async () => true,
      queryAllTabs: async () => []
    });
    await expect(noop.init()).resolves.toBeUndefined();
    expect(() => noop.openForUserGesture(1)).not.toThrow();
  });
});

describe('SidePanelScope 扩展组之间迁移', () => {
  it('已启用标签页移入尚未登记的新组时等待登记，登记完成后保持启用', async () => {
    vi.useFakeTimers();
    try {
      const groups = new Set([1]);
      const { scope, lastOptionFor } = createScope(groups);
      await scope.syncTab(50, 1);
      expect(lastOptionFor(50)?.enabled).toBe(true);

      const pending = scope.syncTab(50, 2);
      groups.add(2);
      await vi.advanceTimersByTimeAsync(GROUP_REGISTER_GRACE_MS + 10);
      await pending;
      expect(lastOptionFor(50)?.enabled).toBe(true);
      expect(scope.isEnabledForTesting(50)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('等待期满新组仍不是扩展组则收起，期间有更新的同步结果时以最新为准', async () => {
    vi.useFakeTimers();
    try {
      const groups = new Set([1]);
      const { scope, lastOptionFor } = createScope(groups);
      await scope.syncTab(60, 1);

      const stale = scope.syncTab(60, 9);
      await vi.advanceTimersByTimeAsync(GROUP_REGISTER_GRACE_MS + 10);
      await stale;
      expect(lastOptionFor(60)).toEqual({ tabId: 60, enabled: false });

      await scope.syncTab(60, 1);
      const superseded = scope.syncTab(60, 9);
      await scope.syncTab(60, 1);
      await vi.advanceTimersByTimeAsync(GROUP_REGISTER_GRACE_MS + 10);
      await superseded;
      expect(lastOptionFor(60)?.enabled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
