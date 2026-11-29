import {
  SIDEPANEL_LIFECYCLE_PORT_NAME,
  type SidepanelLifecyclePortMessage
} from '@gemini-chrome/shared';
import { cdpManager } from '../engine/cdpManager';
import { tabGroupManager } from '../engine/tabGroupManager';
import { toolRegistry } from '../engine/toolRegistry';

export interface LifecycleCleanupDeps {
  abortSession: (sessionId: string) => number;
  detachTab: (tabId: number) => Promise<void>;
  isTabAttached: (tabId: number) => boolean;
  getSessionGroupTabIds: (sessionId: string) => Promise<number[]>;
  stopVisualIndicator: (tabId: number) => Promise<void>;
  restoreGroupOnPanelClose?: (windowId: number) => Promise<void>;
  removeTab?: (tabId: number) => Promise<void>;
}

// 等待面板重载或切换标签后重新连接，超时仍无连接才视为用户手动关闭
export const PANEL_CLOSE_SETTLE_MS = 1500;

const activeSessionTabs = new Map<string, Set<number>>();
const ephemeralTabsBySession = new Map<string, Set<number>>();
const ephemeralSessionsByWindow = new Map<number, Set<string>>();
const livePortsByWindow = new Map<number, number>();

async function defaultRemoveTab(tabId: number): Promise<void> {
  if (typeof chrome !== 'undefined' && chrome.tabs?.remove) {
    await Promise.resolve(chrome.tabs.remove(tabId)).catch(() => {});
  }
}

function bindSessionToWindow(sessionId: string, windowId: number): void {
  for (const [wid, sessions] of ephemeralSessionsByWindow.entries()) {
    if (wid !== windowId) {
      sessions.delete(sessionId);
      if (sessions.size === 0) {
        ephemeralSessionsByWindow.delete(wid);
      }
    }
  }
  let set = ephemeralSessionsByWindow.get(windowId);
  if (!set) {
    set = new Set();
    ephemeralSessionsByWindow.set(windowId, set);
  }
  set.add(sessionId);
}

function unbindSessionFromWindows(sessionId: string): void {
  for (const [wid, sessions] of ephemeralSessionsByWindow.entries()) {
    sessions.delete(sessionId);
    if (sessions.size === 0) {
      ephemeralSessionsByWindow.delete(wid);
    }
  }
}

export function trackEphemeralTabForLifecycle(sessionId: string, tabId?: number): void {
  if (!sessionId || typeof tabId !== 'number' || !Number.isInteger(tabId) || tabId < 0) {
    return;
  }
  let set = ephemeralTabsBySession.get(sessionId);
  if (!set) {
    set = new Set();
    ephemeralTabsBySession.set(sessionId, set);
  }
  set.add(tabId);
}

export function forgetEphemeralTab(tabId: number): void {
  if (typeof tabId !== 'number') return;
  for (const [sessionId, tabs] of ephemeralTabsBySession.entries()) {
    if (!tabs.delete(tabId)) continue;
    if (tabs.size === 0) {
      ephemeralTabsBySession.delete(sessionId);
      unbindSessionFromWindows(sessionId);
    }
  }
}

export async function releaseEphemeralTabsForSession(
  sessionId: string,
  removeTab?: (tabId: number) => Promise<void>
): Promise<void> {
  if (!sessionId) return;
  const tabs = ephemeralTabsBySession.get(sessionId);
  ephemeralTabsBySession.delete(sessionId);
  unbindSessionFromWindows(sessionId);
  if (!tabs || tabs.size === 0) return;
  const remover = removeTab ?? defaultRemoveTab;
  await Promise.all(Array.from(tabs).map((tabId) => remover(tabId).catch(() => {})));
}

async function releaseEphemeralTabById(
  tabId: number,
  removeTab?: (tabId: number) => Promise<void>
): Promise<void> {
  if (typeof tabId !== 'number' || !Number.isInteger(tabId) || tabId < 0) {
    return;
  }
  forgetEphemeralTab(tabId);
  const remover = removeTab ?? defaultRemoveTab;
  await remover(tabId).catch(() => {});
}

function adjustWindowPortCount(windowId: number, delta: number): number {
  const next = Math.max(0, (livePortsByWindow.get(windowId) ?? 0) + delta);
  if (next === 0) {
    livePortsByWindow.delete(windowId);
  } else {
    livePortsByWindow.set(windowId, next);
  }
  return next;
}

export function trackSessionTabForLifecycle(sessionId: string, tabId?: number): void {
  if (!sessionId || typeof tabId !== 'number') return;
  let set = activeSessionTabs.get(sessionId);
  if (!set) {
    set = new Set();
    activeSessionTabs.set(sessionId, set);
  }
  set.add(tabId);
}

export function clearSessionTabsForLifecycle(sessionId: string): void {
  activeSessionTabs.delete(sessionId);
}

export function attachSidepanelLifecyclePort(
  port: chrome.runtime.Port,
  deps: LifecycleCleanupDeps
): boolean {
  if (port.name !== SIDEPANEL_LIFECYCLE_PORT_NAME) {
    return false;
  }

  let runningSessionId: string | null = null;
  let boundWindowId: number | null = null;
  const portTabIds = new Set<number>();
  const portEphemeralSessionIds = new Set<string>();

  port.onMessage.addListener((raw: unknown) => {
    if (!raw || typeof raw !== 'object') return;
    const msg = raw as SidepanelLifecyclePortMessage;

    if (msg.type === 'SIDEPANEL_BIND_WINDOW') {
      if (boundWindowId === null && Number.isInteger(msg.windowId) && msg.windowId >= 0) {
        boundWindowId = msg.windowId;
        adjustWindowPortCount(boundWindowId, 1);
        for (const sid of portEphemeralSessionIds) {
          bindSessionToWindow(sid, boundWindowId);
        }
      }
      return;
    }

    if (msg.type === 'SIDEPANEL_RUN_STARTED') {
      runningSessionId = msg.sessionId;
      portTabIds.clear();
      for (const tabId of msg.tabIds ?? []) {
        if (typeof tabId === 'number') {
          portTabIds.add(tabId);
          trackSessionTabForLifecycle(msg.sessionId, tabId);
        }
      }
      return;
    }

    if (msg.type === 'SIDEPANEL_TRACK_TAB') {
      if (runningSessionId === msg.sessionId && typeof msg.tabId === 'number') {
        portTabIds.add(msg.tabId);
        trackSessionTabForLifecycle(msg.sessionId, msg.tabId);
      }
      return;
    }

    if (msg.type === 'SIDEPANEL_TRACK_EPHEMERAL_TAB') {
      if (
        typeof msg.sessionId === 'string' &&
        msg.sessionId &&
        typeof msg.tabId === 'number' &&
        Number.isInteger(msg.tabId) &&
        msg.tabId >= 0
      ) {
        trackEphemeralTabForLifecycle(msg.sessionId, msg.tabId);
        portEphemeralSessionIds.add(msg.sessionId);
        if (boundWindowId !== null) {
          bindSessionToWindow(msg.sessionId, boundWindowId);
        }
      }
      return;
    }

    if (msg.type === 'SIDEPANEL_RELEASE_EPHEMERAL_TAB') {
      const remover = deps.removeTab ?? defaultRemoveTab;
      if (typeof msg.sessionId === 'string' && msg.sessionId) {
        portEphemeralSessionIds.delete(msg.sessionId);
        void releaseEphemeralTabsForSession(msg.sessionId, remover);
      } else if (typeof msg.tabId === 'number') {
        void releaseEphemeralTabById(msg.tabId, remover);
      }
      return;
    }

    if (msg.type === 'SIDEPANEL_RUN_ENDED') {
      if (runningSessionId === msg.sessionId) {
        clearSessionTabsForLifecycle(msg.sessionId);
        runningSessionId = null;
        portTabIds.clear();
      }
    }
  });

  port.onDisconnect.addListener(() => {
    if (boundWindowId !== null) {
      const windowId = boundWindowId;
      const restore = deps.restoreGroupOnPanelClose;
      const remover = deps.removeTab ?? defaultRemoveTab;
      portEphemeralSessionIds.clear();
      boundWindowId = null;
      adjustWindowPortCount(windowId, -1);
      setTimeout(() => {
        if (livePortsByWindow.has(windowId)) return;
        if (restore) {
          void restore(windowId).catch(() => {});
        }
        const sessionIds = Array.from(ephemeralSessionsByWindow.get(windowId) ?? []);
        ephemeralSessionsByWindow.delete(windowId);
        for (const sid of sessionIds) {
          void releaseEphemeralTabsForSession(sid, remover);
        }
      }, PANEL_CLOSE_SETTLE_MS);
    } else if (portEphemeralSessionIds.size > 0) {
      const sessionIds = Array.from(portEphemeralSessionIds);
      portEphemeralSessionIds.clear();
      const remover = deps.removeTab ?? defaultRemoveTab;
      for (const sid of sessionIds) {
        void releaseEphemeralTabsForSession(sid, remover);
      }
    }

    if (!runningSessionId) return;
    const sessionId = runningSessionId;
    const extraTabs = activeSessionTabs.get(sessionId);
    const tabIds = new Set<number>(portTabIds);
    if (extraTabs) {
      for (const tid of extraTabs) tabIds.add(tid);
    }

    runningSessionId = null;
    portTabIds.clear();
    clearSessionTabsForLifecycle(sessionId);

    deps.abortSession(sessionId);

    void (async () => {
      const groupTabs = await deps.getSessionGroupTabIds(sessionId).catch(() => []);
      for (const tid of groupTabs) {
        tabIds.add(tid);
      }

      await Promise.all(
        Array.from(tabIds).map(async (tabId) => {
          if (deps.isTabAttached(tabId)) {
            await deps.detachTab(tabId).catch(() => {});
          }
          await deps.stopVisualIndicator(tabId).catch(() => {});
        })
      );
    })();
  });

  return true;
}

export function createDefaultLifecycleDeps(
  stopVisualIndicator: (tabId: number) => Promise<void>
): LifecycleCleanupDeps {
  return {
    abortSession: (sessionId) => toolRegistry.abortSession(sessionId),
    detachTab: (tabId) => cdpManager.detach(tabId),
    isTabAttached: (tabId) => cdpManager.isAttached(tabId),
    getSessionGroupTabIds: async (sessionId) => {
      const ctx = await tabGroupManager.getTabsContext(sessionId);
      return ctx.tabs.map((t) => t.tabId).filter((id) => id >= 0);
    },
    stopVisualIndicator,
    restoreGroupOnPanelClose: (windowId) => tabGroupManager.dissolveActiveGroup(windowId),
    removeTab: defaultRemoveTab
  };
}
