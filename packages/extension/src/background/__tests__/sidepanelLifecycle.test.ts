import { describe, expect, it, vi } from 'vitest';
import { SIDEPANEL_LIFECYCLE_PORT_NAME } from '@gemini-chrome/shared';
import { attachSidepanelLifecyclePort } from '../sidepanelLifecycle';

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
