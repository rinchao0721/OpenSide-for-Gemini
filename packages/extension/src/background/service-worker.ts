import type { ActiveTabInfo, ExtensionRuntimeMessage } from '@gemini-chrome/shared';

const RESTRICTED_PREFIXES = [
  'chrome://',
  'chrome-extension://',
  'edge://',
  'about:',
  'devtools://',
  'view-source:',
  'https://chrome.google.com/webstore',
  'https://chromewebstore.google.com'
];

function isInjectableUrl(url?: string): boolean {
  if (!url) return false;
  return !RESTRICTED_PREFIXES.some((prefix) => url.startsWith(prefix));
}

function extractDomain(url?: string): string {
  if (!url) return '';
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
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

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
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
      message.type === 'CURSOR_DEMO_STEP'
    ) {
      void forwardToTargetTab(message.tabId, message);
      return false;
    }

    if (message.type === 'USER_STOP_AGENT') {
      const tabId = sender.tab?.id ?? message.tabId;
      if (sender.tab?.id) {
        chrome.runtime
          .sendMessage({ type: 'USER_STOP_AGENT', tabId })
          .catch(() => {});
      }
      void forwardToTargetTab(tabId, { type: 'VISUAL_INDICATOR_STOP', tabId });
      return false;
    }

    return false;
  }
);
