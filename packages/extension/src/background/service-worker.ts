import type {
  ActiveTabInfo,
  EngineRuntimeStatus,
  ExtensionRuntimeMessage
} from '@gemini-chrome/shared';
import { cdpManager } from '../engine/cdpManager';
import { offscreenManager } from '../engine/offscreenManager';
import {
  extractDomain,
  isRestrictedBrowserUrl
} from '../engine/securityGuard';
import { tabGroupManager } from '../engine/tabGroupManager';
import { toolRegistry } from '../engine/toolRegistry';

function isInjectableUrl(url?: string): boolean {
  if (!url) return false;
  return !isRestrictedBrowserUrl(url);
}

async function queryActiveTab(): Promise<chrome.tabs.Tab | null> {
  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      lastFocusedWindow: true
    });
    return tab ?? null;
  } catch {
    return null;
  }
}

async function buildActiveTabInfo(): Promise<ActiveTabInfo> {
  const tab = await queryActiveTab();
  const url = tab?.url ?? '';
  return {
    tabId: tab?.id ?? null,
    url,
    domain: extractDomain(url),
    title: tab?.title ?? '',
    injectable: isInjectableUrl(url)
  };
}

// 向目标标签页转发指示器消息，若历史标签页尚未注入脚本则尝试按需补注一次
async function forwardToTargetTab(
  explicitTabId: number | undefined,
  message: ExtensionRuntimeMessage
): Promise<void> {
  try {
    let tab: chrome.tabs.Tab | null = null;
    if (typeof explicitTabId === 'number') {
      tab = await chrome.tabs.get(explicitTabId).catch(() => null);
    } else {
      tab = await queryActiveTab();
    }

    if (!tab?.id || !isInjectableUrl(tab.url)) {
      return;
    }

    try {
      await chrome.tabs.sendMessage(tab.id, message);
    } catch {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content/visual-indicator.js']
      });
      await chrome.tabs.sendMessage(tab.id, message);
    }
  } catch {
    // 忽略受限页或已关闭标签页导致的投递失败
  }
}

function buildEngineStatus(): EngineRuntimeStatus {
  return {
    offscreenAlive: offscreenManager.isAlive(),
    lastHeartbeatAt: offscreenManager.getLastHeartbeatAt(),
    attachedTabIds: cdpManager.getAttachedTabIds(),
    managedGroupCount: tabGroupManager.getManagedGroupCount(),
    registeredToolCount: toolRegistry.getToolCount()
  };
}

function initBackgroundEngine(): void {
  cdpManager.init();
  void offscreenManager.ensureOffscreenDocument();
}

// 顶层同步注册调试器事件监听，保证 MV3 Service Worker 冷启动唤醒首拍即捕获事件
cdpManager.init();

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  initBackgroundEngine();
});

chrome.runtime.onStartup?.addListener(() => {
  initBackgroundEngine();
});

chrome.tabs?.onRemoved?.addListener((tabId) => {
  cdpManager.cleanupTab(tabId);
});

chrome.tabGroups?.onRemoved?.addListener((group) => {
  tabGroupManager.handleGroupRemoved(group.id);
});

chrome.commands?.onCommand.addListener((command) => {
  if (command === 'toggle-side-panel') {
    void (async () => {
      const tab = await queryActiveTab();
      if (tab?.windowId !== undefined) {
        chrome.sidePanel?.open({ windowId: tab.windowId }).catch(() => {});
      }
    })();
    return;
  }

  if (command === 'stop-agent') {
    toolRegistry.abortAll();
    void forwardToTargetTab(undefined, { type: 'VISUAL_INDICATOR_STOP' });
    chrome.runtime.sendMessage({ type: 'USER_STOP_AGENT' }).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener(
  (message: ExtensionRuntimeMessage, sender, sendResponse) => {
    if (!message || typeof message !== 'object') {
      return false;
    }

    if (message.type === 'GET_ACTIVE_TAB') {
      void buildActiveTabInfo()
        .then((info) => sendResponse(info))
        .catch(() =>
          sendResponse({
            tabId: null,
            url: '',
            domain: '',
            title: '',
            injectable: false
          } satisfies ActiveTabInfo)
        );
      return true;
    }

    if (message.type === 'OPEN_OPTIONS_PAGE') {
      chrome.runtime.openOptionsPage().catch(() => {});
      return false;
    }

    if (
      message.type === 'VISUAL_INDICATOR_START' ||
      message.type === 'VISUAL_INDICATOR_STOP' ||
      message.type === 'VISUAL_INDICATOR_STATE' ||
      message.type === 'CURSOR_DEMO_STEP' ||
      message.type === 'VISUAL_CAPTURE_HIDE' ||
      message.type === 'VISUAL_CAPTURE_RESTORE'
    ) {
      void forwardToTargetTab(message.tabId, message);
      return false;
    }

    if (message.type === 'USER_STOP_AGENT') {
      toolRegistry.abortAll();
      const tabId = sender.tab?.id ?? message.tabId;
      if (sender.tab?.id) {
        chrome.runtime
          .sendMessage({ type: 'USER_STOP_AGENT', tabId })
          .catch(() => {});
      }
      void forwardToTargetTab(tabId, { type: 'VISUAL_INDICATOR_STOP', tabId });
      return false;
    }

    if (message.type === 'OFFSCREEN_PING') {
      offscreenManager.recordHeartbeat(message.timestamp);
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'ENGINE_LIST_TOOLS') {
      sendResponse({
        ok: true,
        tools: toolRegistry.listToolDefinitions()
      });
      return false;
    }

    if (message.type === 'ENGINE_GET_STATUS') {
      void offscreenManager
        .ensureOffscreenDocument()
        .then(() => sendResponse(buildEngineStatus()))
        .catch(() => sendResponse(buildEngineStatus()));
      return true;
    }

    if (message.type === 'ENGINE_DETACH_ALL') {
      void cdpManager
        .detachAll()
        .then(() => sendResponse({ ok: true }))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err)
          })
        );
      return true;
    }

    if (message.type === 'ENGINE_EXECUTE_TOOL') {
      void offscreenManager.ensureOffscreenDocument();
      void toolRegistry
        .executeTool(message.request)
        .then((result) => sendResponse(result))
        .catch((err) =>
          sendResponse({
            ok: false,
            toolName: message.request?.toolName ?? 'computer',
            durationMs: 0,
            errorCode: 'UNKNOWN',
            error: err instanceof Error ? err.message : String(err)
          })
        );
      return true;
    }

    return false;
  }
);
