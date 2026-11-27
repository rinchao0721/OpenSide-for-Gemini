import type {
  ActiveTabInfo,
  EngineRuntimeStatus,
  ExtensionRuntimeMessage,
  ToolDefinition,
  ToolExecutionRequest,
  ToolExecutionResult
} from '@gemini-chrome/shared';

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

export async function getEngineStatus(): Promise<EngineRuntimeStatus | null> {
  return sendRuntimeMessage<EngineRuntimeStatus>({ type: 'ENGINE_GET_STATUS' });
}

export async function listEngineTools(): Promise<{
  ok: boolean;
  tools: ToolDefinition[];
}> {
  const response = await sendRuntimeMessage<{
    ok?: boolean;
    tools?: ToolDefinition[];
  }>({ type: 'ENGINE_LIST_TOOLS' });

  if (!response || !Array.isArray(response.tools)) {
    return { ok: false, tools: [] };
  }
  return {
    ok: response.ok !== false,
    tools: response.tools
  };
}

export async function executeEngineTool(
  request: ToolExecutionRequest
): Promise<ToolExecutionResult> {
  const response = await sendRuntimeMessage<ToolExecutionResult>({
    type: 'ENGINE_EXECUTE_TOOL',
    request
  });

  if (response) {
    return response;
  }

  return {
    ok: false,
    toolName: request.toolName,
    durationMs: 0,
    tabId: request.tabId,
    errorCode: 'UNKNOWN',
    error: '当前处于普通网页预览环境，请在 Chrome 中加载扩展后再实机执行引擎工具。'
  };
}

export async function detachAllEngineTabs(): Promise<{
  ok: boolean;
  error?: string;
}> {
  if (!hasChromeRuntime()) {
    return {
      ok: false,
      error: '当前处于普通网页预览环境，无法操作 Chrome Debugger。'
    };
  }
  const response = await sendRuntimeMessage<{ ok?: boolean; error?: string }>({
    type: 'ENGINE_DETACH_ALL'
  });
  if (!response) {
    return { ok: false, error: '未收到 Service Worker 响应' };
  }
  return { ok: Boolean(response.ok), error: response.error };
}
