import { describe, expect, it, vi } from 'vitest';
import { SIDEPANEL_LIFECYCLE_PORT_NAME } from '@gemini-chrome/shared';
import {
  attachSidepanelLifecyclePort,
  forgetEphemeralTab,
  PANEL_CLOSE_SETTLE_MS,
  releaseEphemeralTabsForSession
} from '../sidepanelLifecycle';

describe('sidepanelLifecycle Port 断开清理', () => {
  it('Port 断开时中止运行中会话、释放调试器挂载并停止页面视觉指示器', async () => {
    const messageListeners: Array<(msg: unknown) => void> = [];
    const disconnectListeners: Array<() => void> = [];

    const mockPort = {
      name: SIDEPANEL_LIFECYCLE_PORT_NAME,
      onMessage: {
        addListener: (fn: (msg: unknown) => void) => messageListeners.push(fn)
      },
      onDisconnect: {
        addListener: (fn: () => void) => disconnectListeners.push(fn)
      }
    } as unknown as chrome.runtime.Port;

    const abortSession = vi.fn(() => 1);
    const detachTab = vi.fn(async () => {});
    const isTabAttached = vi.fn((tabId: number) => tabId === 10 || tabId === 12);
    const getSessionGroupTabIds = vi.fn(async () => [12]);
    const stopVisualIndicator = vi.fn(async () => {});

    const attached = attachSidepanelLifecyclePort(mockPort, {
      abortSession,
      detachTab,
      isTabAttached,
      getSessionGroupTabIds,
      stopVisualIndicator
    });

    expect(attached).toBe(true);

    // 模拟面板启动任务并追踪标签页
    for (const fn of messageListeners) {
      fn({
        type: 'SIDEPANEL_RUN_STARTED',
        sessionId: 'sess-run-1',
        tabIds: [10],
        groupId: 200
      });
    }

    // 模拟面板关闭导致 Port 断开
    for (const fn of disconnectListeners) {
      fn();
    }

    await vi.waitFor(() => {
      expect(abortSession).toHaveBeenCalledWith('sess-run-1');
      expect(detachTab).toHaveBeenCalledWith(10);
      expect(detachTab).toHaveBeenCalledWith(12);
      expect(stopVisualIndicator).toHaveBeenCalledWith(10);
      expect(stopVisualIndicator).toHaveBeenCalledWith(12);
    });
  });

  it('任务正常结束后 Port 断开不再重复触发中止清理', () => {
    const messageListeners: Array<(msg: unknown) => void> = [];
    const disconnectListeners: Array<() => void> = [];

    const mockPort = {
      name: SIDEPANEL_LIFECYCLE_PORT_NAME,
      onMessage: {
        addListener: (fn: (msg: unknown) => void) => messageListeners.push(fn)
      },
      onDisconnect: {
        addListener: (fn: () => void) => disconnectListeners.push(fn)
      }
    } as unknown as chrome.runtime.Port;

    const abortSession = vi.fn(() => 0);

    attachSidepanelLifecyclePort(mockPort, {
      abortSession,
      detachTab: vi.fn(async () => {}),
      isTabAttached: vi.fn(() => false),
      getSessionGroupTabIds: vi.fn(async () => []),
      stopVisualIndicator: vi.fn(async () => {})
    });

    for (const fn of messageListeners) {
      fn({ type: 'SIDEPANEL_RUN_STARTED', sessionId: 'sess-2', tabIds: [1] });
      fn({ type: 'SIDEPANEL_RUN_ENDED', sessionId: 'sess-2' });
    }
    for (const fn of disconnectListeners) {
      fn();
    }

    expect(abortSession).not.toHaveBeenCalled();
  });
});

describe('sidepanelLifecycle 面板关闭还原分组', () => {
  function createPort() {
    const messageListeners: Array<(msg: unknown) => void> = [];
    const disconnectListeners: Array<() => void> = [];
    const port = {
      name: SIDEPANEL_LIFECYCLE_PORT_NAME,
      onMessage: { addListener: (fn: (msg: unknown) => void) => messageListeners.push(fn) },
      onDisconnect: { addListener: (fn: () => void) => disconnectListeners.push(fn) }
    } as unknown as chrome.runtime.Port;
    return {
      port,
      send: (msg: unknown) => messageListeners.forEach((fn) => fn(msg)),
      disconnect: () => disconnectListeners.forEach((fn) => fn())
    };
  }

  function createDeps(restore: (windowId: number) => Promise<void>) {
    return {
      abortSession: vi.fn(() => 0),
      detachTab: vi.fn(async () => {}),
      isTabAttached: vi.fn(() => false),
      getSessionGroupTabIds: vi.fn(async () => []),
      stopVisualIndicator: vi.fn(async () => {}),
      restoreGroupOnPanelClose: restore
    };
  }

  it('面板断开且无重连时按窗口解散分组，期间重连则跳过', async () => {
    vi.useFakeTimers();
    try {
      const restore = vi.fn(async () => {});
      const deps = createDeps(restore);

      const first = createPort();
      attachSidepanelLifecyclePort(first.port, deps);
      first.send({ type: 'SIDEPANEL_BIND_WINDOW', windowId: 5 });
      first.disconnect();

      const reopened = createPort();
      attachSidepanelLifecyclePort(reopened.port, deps);
      reopened.send({ type: 'SIDEPANEL_BIND_WINDOW', windowId: 5 });
      await vi.advanceTimersByTimeAsync(PANEL_CLOSE_SETTLE_MS + 10);
      expect(restore).not.toHaveBeenCalled();

      reopened.disconnect();
      await vi.advanceTimersByTimeAsync(PANEL_CLOSE_SETTLE_MS + 10);
      expect(restore).toHaveBeenCalledTimes(1);
      expect(restore).toHaveBeenCalledWith(5);
    } finally {
      vi.useRealTimers();
    }
  });

  it('未上报窗口或窗口号非法时断开不触发还原', async () => {
    vi.useFakeTimers();
    try {
      const restore = vi.fn(async () => {});
      const deps = createDeps(restore);

      const silent = createPort();
      attachSidepanelLifecyclePort(silent.port, deps);
      silent.disconnect();

      const invalid = createPort();
      attachSidepanelLifecyclePort(invalid.port, deps);
      invalid.send({ type: 'SIDEPANEL_BIND_WINDOW', windowId: -1 });
      invalid.disconnect();

      await vi.advanceTimersByTimeAsync(PANEL_CLOSE_SETTLE_MS + 10);
      expect(restore).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('sidepanelLifecycle 后台临时标签页回收', () => {
  function createPort() {
    const messageListeners: Array<(msg: unknown) => void> = [];
    const disconnectListeners: Array<() => void> = [];
    const port = {
      name: SIDEPANEL_LIFECYCLE_PORT_NAME,
      onMessage: { addListener: (fn: (msg: unknown) => void) => messageListeners.push(fn) },
      onDisconnect: { addListener: (fn: () => void) => disconnectListeners.push(fn) }
    } as unknown as chrome.runtime.Port;
    return {
      port,
      send: (msg: unknown) => messageListeners.forEach((fn) => fn(msg)),
      disconnect: () => disconnectListeners.forEach((fn) => fn())
    };
  }

  function createDeps(removeTab: (tabId: number) => Promise<void>) {
    return {
      abortSession: vi.fn(() => 0),
      detachTab: vi.fn(async () => {}),
      isTabAttached: vi.fn(() => false),
      getSessionGroupTabIds: vi.fn(async () => []),
      stopVisualIndicator: vi.fn(async () => {}),
      removeTab
    };
  }

  it('SIDEPANEL_RUN_ENDED 保留临时页复用，收到 SIDEPANEL_RELEASE_EPHEMERAL_TAB 后关闭', async () => {
    const removeTab = vi.fn(async () => {});
    const deps = createDeps(removeTab);
    const { port, send } = createPort();
    attachSidepanelLifecyclePort(port, deps);

    send({ type: 'SIDEPANEL_RUN_STARTED', sessionId: 'sess-ephem-1', tabIds: [1] });
    send({ type: 'SIDEPANEL_TRACK_EPHEMERAL_TAB', sessionId: 'sess-ephem-1', tabId: 301 });
    send({ type: 'SIDEPANEL_RUN_ENDED', sessionId: 'sess-ephem-1' });
    expect(removeTab).not.toHaveBeenCalled();

    send({ type: 'SIDEPANEL_RELEASE_EPHEMERAL_TAB', sessionId: 'sess-ephem-1' });
    await vi.waitFor(() => {
      expect(removeTab).toHaveBeenCalledTimes(1);
      expect(removeTab).toHaveBeenCalledWith(301);
    });

    // 仅传 tabId 释放单个临时页
    send({ type: 'SIDEPANEL_TRACK_EPHEMERAL_TAB', sessionId: 'sess-ephem-1', tabId: 302 });
    send({ type: 'SIDEPANEL_TRACK_EPHEMERAL_TAB', sessionId: 'sess-ephem-1', tabId: 303 });
    send({ type: 'SIDEPANEL_RELEASE_EPHEMERAL_TAB', tabId: 302 });
    await vi.waitFor(() => {
      expect(removeTab).toHaveBeenCalledWith(302);
    });
    expect(removeTab).not.toHaveBeenCalledWith(303);

    await releaseEphemeralTabsForSession('sess-ephem-1', removeTab);
    expect(removeTab).toHaveBeenCalledWith(303);
  });

  it('侧边栏真关闭在 settle 后自动回收临时页，settle 内重连不误关', async () => {
    vi.useFakeTimers();
    try {
      const removeTab = vi.fn(async () => {});
      const deps = createDeps(removeTab);

      const first = createPort();
      attachSidepanelLifecyclePort(first.port, deps);
      first.send({ type: 'SIDEPANEL_BIND_WINDOW', windowId: 18 });
      first.send({ type: 'SIDEPANEL_TRACK_EPHEMERAL_TAB', sessionId: 'sess-ephem-2', tabId: 401 });
      first.send({ type: 'SIDEPANEL_RUN_ENDED', sessionId: 'sess-ephem-2' });
      first.disconnect();

      // settle 期间重连同一窗口，保留临时页不误关
      const reopened = createPort();
      attachSidepanelLifecyclePort(reopened.port, deps);
      reopened.send({ type: 'SIDEPANEL_BIND_WINDOW', windowId: 18 });
      await vi.advanceTimersByTimeAsync(PANEL_CLOSE_SETTLE_MS + 10);
      expect(removeTab).not.toHaveBeenCalled();

      // 重连端口关闭且超时无重连，自动回收先前窗口继承的临时页
      reopened.disconnect();
      await vi.advanceTimersByTimeAsync(PANEL_CLOSE_SETTLE_MS + 10);
      expect(removeTab).toHaveBeenCalledTimes(1);
      expect(removeTab).toHaveBeenCalledWith(401);
    } finally {
      vi.useRealTimers();
    }
  });

  it('forgetEphemeralTab 移除已外部关闭的标签后不再重复关闭，未绑定窗口断开时可清理', async () => {
    const removeTab = vi.fn(async () => {});
    const deps = createDeps(removeTab);
    const { port, send, disconnect } = createPort();
    attachSidepanelLifecyclePort(port, deps);

    send({ type: 'SIDEPANEL_TRACK_EPHEMERAL_TAB', sessionId: 'sess-ephem-3', tabId: 501 });
    send({ type: 'SIDEPANEL_TRACK_EPHEMERAL_TAB', sessionId: 'sess-ephem-3', tabId: 502 });
    forgetEphemeralTab(501);
    disconnect();

    await vi.waitFor(() => {
      expect(removeTab).toHaveBeenCalledTimes(1);
      expect(removeTab).toHaveBeenCalledWith(502);
    });
  });
});
