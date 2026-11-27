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
}

const activeSessionTabs = new Map<string, Set<number>>();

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
  const portTabIds = new Set<number>();

  port.onMessage.addListener((raw: unknown) => {
    if (!raw || typeof raw !== 'object') return;
    const msg = raw as SidepanelLifecyclePortMessage;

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

    if (msg.type === 'SIDEPANEL_RUN_ENDED') {
      if (runningSessionId === msg.sessionId) {
        clearSessionTabsForLifecycle(msg.sessionId);
        runningSessionId = null;
        portTabIds.clear();
      }
    }
  });

  port.onDisconnect.addListener(() => {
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
    stopVisualIndicator
  };
}
