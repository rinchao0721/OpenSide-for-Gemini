import {
  BRIDGE_DEFAULT_WS_PORT,
  type ActiveTabInfo,
  type BridgePairingRequest,
  type BridgeRuntimeState,
  type EngineRuntimeStatus,
  type ExtensionRuntimeMessage,
  type ExternalMcpToolDescriptor,
  type McpServerEntry,
  type ToolDefinition,
  type ToolExecutionRequest,
  type ToolExecutionResult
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

export type OptionsTabId = 'models' | 'routing' | 'mcp' | 'security';

export function getExtensionId(): string {
  if (typeof chrome !== 'undefined' && chrome.runtime?.id) {
    return chrome.runtime.id;
  }
  return '';
}

export function openExtensionOptionsPage(tab?: OptionsTabId): void;
export function openExtensionOptionsPage(event: unknown): void;
export function openExtensionOptionsPage(tabOrEvent?: OptionsTabId | unknown): void {
  const tab: OptionsTabId | undefined =
    tabOrEvent === 'models' ||
    tabOrEvent === 'routing' ||
    tabOrEvent === 'mcp' ||
    tabOrEvent === 'security'
      ? tabOrEvent
      : undefined;

  if (hasChromeRuntime()) {
    if (tab) {
      void sendRuntimeMessage<{ ok?: boolean }>({ type: 'OPEN_OPTIONS_PAGE', tab }).then(
        (res) => {
          if (!res?.ok && chrome.runtime?.openOptionsPage) {
            chrome.runtime.openOptionsPage().catch(() => {});
          }
        }
      );
      return;
    }
    if (chrome.runtime?.openOptionsPage) {
      chrome.runtime.openOptionsPage().catch(() => {});
      return;
    }
  }

  if (typeof chrome !== 'undefined' && chrome.runtime?.openOptionsPage) {
    chrome.runtime.openOptionsPage().catch(() => {});
    return;
  }
  void sendRuntimeMessage({ type: 'OPEN_OPTIONS_PAGE', tab });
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

export function getDefaultBridgeRuntimeState(
  wsPort = BRIDGE_DEFAULT_WS_PORT
): BridgeRuntimeState {
  return {
    nativeMessagingReady: false,
    hostVersion: '',
    wsListening: false,
    wsPort,
    connectedClients: [],
    pendingPairings: [],
    cliInstalled: false
  };
}

export async function getBridgeStatus(): Promise<BridgeRuntimeState> {
  if (!hasChromeRuntime()) {
    return getDefaultBridgeRuntimeState();
  }
  const response = await sendRuntimeMessage<BridgeRuntimeState>({
    type: 'BRIDGE_GET_STATUS'
  });
  return response ?? getDefaultBridgeRuntimeState();
}

export async function reconnectBridge(): Promise<BridgeRuntimeState> {
  if (!hasChromeRuntime()) {
    return {
      ...getDefaultBridgeRuntimeState(),
      lastError: '当前处于普通网页预览环境，无法连接本地宿主。'
    };
  }
  const response = await sendRuntimeMessage<BridgeRuntimeState>({
    type: 'BRIDGE_RECONNECT'
  });
  return (
    response ?? {
      ...getDefaultBridgeRuntimeState(),
      lastError: '未收到 Service Worker 响应'
    }
  );
}

export async function updateBridgeConfig(
  wsPort: number,
  localServerEnabled: boolean
): Promise<{ ok: boolean; error?: string }> {
  if (!hasChromeRuntime()) {
    return {
      ok: false,
      error: '当前处于普通网页预览环境，无法更新本地宿主配置。'
    };
  }
  const response = await sendRuntimeMessage<{ ok?: boolean; error?: string }>({
    type: 'BRIDGE_UPDATE_CONFIG',
    wsPort,
    localServerEnabled
  });
  if (!response) {
    return { ok: false, error: '未收到 Service Worker 响应' };
  }
  return { ok: Boolean(response.ok), error: response.error };
}

export async function getPairingInfo(requestId?: string): Promise<{
  ok: boolean;
  pairing: BridgePairingRequest | null;
  error?: string;
}> {
  if (!hasChromeRuntime()) {
    return {
      ok: false,
      pairing: null,
      error: '当前处于普通网页预览环境，无法读取配对请求。'
    };
  }
  const response = await sendRuntimeMessage<{
    ok?: boolean;
    pairing?: BridgePairingRequest | null;
    error?: string;
  }>({
    type: 'BRIDGE_GET_PAIRING_INFO',
    requestId
  });
  if (!response) {
    return { ok: false, pairing: null, error: '未收到 Service Worker 响应' };
  }
  return {
    ok: Boolean(response.ok),
    pairing: response.pairing ?? null,
    error: response.error
  };
}

export async function submitPairingDecision(
  requestId: string,
  approved: boolean
): Promise<{ ok: boolean; error?: string }> {
  if (!hasChromeRuntime()) {
    return {
      ok: false,
      error: '当前处于普通网页预览环境，无法提交配对决定。'
    };
  }
  const response = await sendRuntimeMessage<{ ok?: boolean; error?: string }>({
    type: 'BRIDGE_PAIRING_DECISION',
    requestId,
    approved
  });
  if (!response) {
    return { ok: false, error: '未收到 Service Worker 响应' };
  }
  return { ok: Boolean(response.ok), error: response.error };
}

export async function revokeBridgeClient(
  clientId: string
): Promise<{ ok: boolean; error?: string }> {
  if (!hasChromeRuntime()) {
    return {
      ok: false,
      error: '当前处于普通网页预览环境，无法断开客户端连接。'
    };
  }
  const response = await sendRuntimeMessage<{ ok?: boolean; error?: string }>({
    type: 'BRIDGE_REVOKE_CLIENT',
    clientId
  });
  if (!response) {
    return { ok: false, error: '未收到 Service Worker 响应' };
  }
  return { ok: Boolean(response.ok), error: response.error };
}

export async function pingExternalMcpServer(server: McpServerEntry): Promise<{
  ok: boolean;
  latencyMs: number;
  toolCount: number;
  toolNames?: string[];
  error?: string;
}> {
  if (!hasChromeRuntime()) {
    return {
      ok: false,
      latencyMs: 0,
      toolCount: 0,
      error: '当前处于普通网页预览环境，无法测活外部 MCP 服务。'
    };
  }
  const response = await sendRuntimeMessage<{
    ok?: boolean;
    latencyMs?: number;
    toolCount?: number;
    toolNames?: string[];
    error?: string;
  }>({
    type: 'BRIDGE_EXTERNAL_MCP_PING',
    server
  });
  if (!response) {
    return {
      ok: false,
      latencyMs: 0,
      toolCount: 0,
      error: '未收到 Service Worker 响应'
    };
  }
  return {
    ok: Boolean(response.ok),
    latencyMs: typeof response.latencyMs === 'number' ? response.latencyMs : 0,
    toolCount: typeof response.toolCount === 'number' ? response.toolCount : 0,
    toolNames: response.toolNames,
    error: response.error
  };
}

export async function listExternalMcpTools(servers: McpServerEntry[]): Promise<{
  ok: boolean;
  tools: ExternalMcpToolDescriptor[];
  errors?: Record<string, string>;
}> {
  if (!hasChromeRuntime()) {
    return { ok: false, tools: [] };
  }
  const response = await sendRuntimeMessage<{
    ok?: boolean;
    tools?: ExternalMcpToolDescriptor[];
    errors?: Record<string, string>;
  }>({
    type: 'BRIDGE_EXTERNAL_MCP_LIST_TOOLS',
    servers
  });
  if (!response) {
    return { ok: false, tools: [] };
  }
  return {
    ok: Boolean(response.ok),
    tools: Array.isArray(response.tools) ? response.tools : [],
    errors: response.errors
  };
}
