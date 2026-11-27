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

export function hasChromeRuntime(): boolean {
  return typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);
}

export function hasChromeStorage(): boolean {
  return typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);
}

export function isInjectableUrl(url?: string): boolean {
  if (!url) return false;
  return !RESTRICTED_PREFIXES.some((prefix) => url.startsWith(prefix));
}

export function extractDomainFromUrl(url?: string): string {
  if (!url) return '';
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

// 安全发送运行时消息，无扩展上下文时优雅降级
export async function sendRuntimeMessage<T = unknown>(
  message: ExtensionRuntimeMessage
): Promise<T | null> {
  if (!hasChromeRuntime()) {
    return null;
  }
  try {
    const response = await chrome.runtime.sendMessage(message);
    return (response as T) ?? null;
  } catch {
    return null;
  }
}

export async function getActiveTabInfo(): Promise<ActiveTabInfo> {
  const response = await sendRuntimeMessage<ActiveTabInfo>({ type: 'GET_ACTIVE_TAB' });
  if (response) {
    return response;
  }
  return {
    tabId: null,
    url: 'https://github.com/trending',
    domain: 'github.com',
    title: '当前浏览页面（预览模式）',
    injectable: false
  };
}

export function openExtensionOptionsPage(): void {
  if (typeof chrome !== 'undefined' && chrome.runtime?.openOptionsPage) {
    chrome.runtime.openOptionsPage().catch(() => {});
    return;
  }
  void sendRuntimeMessage({ type: 'OPEN_OPTIONS_PAGE' });
}
