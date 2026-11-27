import {
  BRIDGE_DEFAULT_WS_PORT,
  PENDING_TASK_PREFILL_STORAGE_KEY,
  type ActiveTabInfo,
  type BridgePairingRequest,
  type BridgeRuntimeState,
  type EngineRuntimeStatus,
  type ExtensionRuntimeMessage,
  type ExternalMcpToolDescriptor,
  type GifExportRecord,
  type McpServerEntry,
  type NotificationTone,
  type PendingTaskPrefill,
  type RecordedWorkflowStep,
  type ScheduledRunStatus,
  type ToolDefinition,
  type ToolExecutionRequest,
  type ToolExecutionResult,
  type WorkflowRecordingState
} from '@gemini-chrome/shared';
import { getT } from '../i18n/runtimeLocale';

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

let ownWindowIdPromise: Promise<number | null> | null = null;

// 每个窗口各有一个面板实例，只能跟随自身所在窗口的活动标签页
export function getOwnWindowId(): Promise<number | null> {
  if (!ownWindowIdPromise) {
    ownWindowIdPromise = (async () => {
      if (typeof chrome === 'undefined' || !chrome.windows?.getCurrent) {
        return null;
      }
      try {
        const win = await chrome.windows.getCurrent();
        return typeof win?.id === 'number' ? win.id : null;
      } catch {
        return null;
      }
    })();
  }
  return ownWindowIdPromise;
}

export async function getActiveTabInfo(): Promise<ActiveTabInfo> {
  const windowId = await getOwnWindowId();
  const response = await sendRuntimeMessage<ActiveTabInfo>({
    type: 'GET_ACTIVE_TAB',
    ...(windowId !== null ? { windowId } : {})
  });
  if (response) {
    return response;
  }
  return {
    tabId: null,
    url: 'https://github.com/trending',
    domain: 'github.com',
    title: getT()('runtime.chrome.previewPageTitle'),
    injectable: false
  };
}

export interface EnsureTabGroupResult {
  ok: boolean;
  groupId?: number;
  windowId?: number;
  tabId?: number;
  reused?: boolean;
  error?: string;
}

export async function ensureTabGroupForActiveTab(
  sessionId: string,
  title?: string,
  tabId?: number
): Promise<EnsureTabGroupResult> {
  const response = await sendRuntimeMessage<EnsureTabGroupResult>({
    type: 'TAB_GROUP_ENSURE_FOR_ACTIVE_TAB',
    sessionId,
    title,
    tabId
  });
  return response ?? { ok: false, error: getT()('runtime.chrome.noSwResponse') };
}

export async function updateTabGroupTitles(title: string): Promise<boolean> {
  const response = await sendRuntimeMessage<{ ok?: boolean }>({
    type: 'TAB_GROUP_UPDATE_TITLES',
    title
  });
  return Boolean(response?.ok);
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
    error: getT()('runtime.chrome.previewNeedExtensionForTools')
  };
}

export async function detachAllEngineTabs(): Promise<{
  ok: boolean;
  error?: string;
}> {
  if (!hasChromeRuntime()) {
    return {
      ok: false,
      error: getT()('runtime.chrome.previewNoDebugger')
    };
  }
  const response = await sendRuntimeMessage<{ ok?: boolean; error?: string }>({
    type: 'ENGINE_DETACH_ALL'
  });
  if (!response) {
    return { ok: false, error: getT()('runtime.chrome.noSwResponse') };
  }
  return { ok: Boolean(response.ok), error: response.error };
}

export function getDefaultBridgeRuntimeState(
  wsPort = BRIDGE_DEFAULT_WS_PORT
): BridgeRuntimeState {
  return {
    nativePermissionGranted: false,
    nativeMessagingReady: false,
    hostVersion: '',
    wsListening: false,
    wsPort,
    connectedClients: [],
    pendingPairings: [],
    cliInstalled: false
  };
}

export async function hasNativeMessagingPermission(): Promise<boolean> {
  if (!hasChromeRuntime() || !chrome.permissions?.contains) {
    return false;
  }
  try {
    return await chrome.permissions.contains({ permissions: ['nativeMessaging'] });
  } catch {
    return false;
  }
}

export async function requestNativeMessagingPermission(): Promise<{
  ok: boolean;
  granted: boolean;
  error?: string;
}> {
  if (!hasChromeRuntime() || !chrome.permissions?.request) {
    return {
      ok: false,
      granted: false,
      error: getT()('runtime.chrome.previewNeedExtensionPermission')
    };
  }
  try {
    const granted = await chrome.permissions.request({
      permissions: ['nativeMessaging']
    });
    return { ok: true, granted: Boolean(granted) };
  } catch (err) {
    return {
      ok: false,
      granted: false,
      error:
        err instanceof Error
          ? err.message
          : getT()('runtime.chrome.requestNativePermissionFailed')
    };
  }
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
      lastError: getT()('runtime.chrome.previewNoHostConnect')
    };
  }
  const response = await sendRuntimeMessage<BridgeRuntimeState>({
    type: 'BRIDGE_RECONNECT'
  });
  return (
    response ?? {
      ...getDefaultBridgeRuntimeState(),
      lastError: getT()('runtime.chrome.noSwResponse')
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
      error: getT()('runtime.chrome.previewNoHostConfig')
    };
  }
  const response = await sendRuntimeMessage<{ ok?: boolean; error?: string }>({
    type: 'BRIDGE_UPDATE_CONFIG',
    wsPort,
    localServerEnabled
  });
  if (!response) {
    return { ok: false, error: getT()('runtime.chrome.noSwResponse') };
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
      error: getT()('runtime.chrome.previewNoPairingRead')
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
    return { ok: false, pairing: null, error: getT()('runtime.chrome.noSwResponse') };
  }
  return {
    ok: Boolean(response.ok),
    pairing: response.pairing ?? null,
    error: response.error
  };
}

export async function submitPairingDecision(
  requestId: string,
  approved: boolean,
  pairCode?: string
): Promise<{ ok: boolean; error?: string; locked?: boolean }> {
  if (!hasChromeRuntime()) {
    return {
      ok: false,
      error: getT()('runtime.chrome.previewNoPairingSubmit')
    };
  }
  const response = await sendRuntimeMessage<{
    ok?: boolean;
    error?: string;
    locked?: boolean;
  }>({
    type: 'BRIDGE_PAIRING_DECISION',
    requestId,
    approved,
    pairCode
  });
  if (!response) {
    return { ok: false, error: getT()('runtime.chrome.noSwResponse') };
  }
  return {
    ok: Boolean(response.ok),
    error: response.error,
    locked: Boolean(response.locked)
  };
}

export async function revokeBridgeClient(
  clientId: string
): Promise<{ ok: boolean; error?: string }> {
  if (!hasChromeRuntime()) {
    return {
      ok: false,
      error: getT()('runtime.chrome.previewNoRevokeClient')
    };
  }
  const response = await sendRuntimeMessage<{ ok?: boolean; error?: string }>({
    type: 'BRIDGE_REVOKE_CLIENT',
    clientId
  });
  if (!response) {
    return { ok: false, error: getT()('runtime.chrome.noSwResponse') };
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
      error: getT()('runtime.chrome.previewNoExternalMcpPing')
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
      error: getT()('runtime.chrome.noSwResponse')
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

export async function startWorkflowRecording(tabId?: number): Promise<{
  ok: boolean;
  state?: WorkflowRecordingState;
  error?: string;
}> {
  if (!hasChromeRuntime()) {
    return {
      ok: false,
      error: getT()('runtime.chrome.previewNoWorkflowStart')
    };
  }
  const response = await sendRuntimeMessage<{
    ok?: boolean;
    state?: WorkflowRecordingState;
    error?: string;
  }>({
    type: 'WORKFLOW_RECORD_START',
    tabId
  });
  if (!response) {
    return { ok: false, error: getT()('runtime.chrome.noSwResponse') };
  }
  return {
    ok: Boolean(response.ok),
    state: response.state,
    error: response.error
  };
}

export async function stopWorkflowRecording(): Promise<{
  ok: boolean;
  steps: RecordedWorkflowStep[];
  compiledPrompt: string;
  suggestedTitle: string;
  suggestedCommand: string;
  domain?: string;
  error?: string;
}> {
  if (!hasChromeRuntime()) {
    return {
      ok: false,
      steps: [],
      compiledPrompt: '',
      suggestedTitle: '',
      suggestedCommand: '',
      error: getT()('runtime.chrome.previewNoWorkflowStop')
    };
  }
  const response = await sendRuntimeMessage<{
    ok?: boolean;
    steps?: RecordedWorkflowStep[];
    compiledPrompt?: string;
    suggestedTitle?: string;
    suggestedCommand?: string;
    domain?: string;
    error?: string;
  }>({
    type: 'WORKFLOW_RECORD_STOP'
  });
  if (!response) {
    return {
      ok: false,
      steps: [],
      compiledPrompt: '',
      suggestedTitle: '',
      suggestedCommand: '',
      error: getT()('runtime.chrome.noSwResponse')
    };
  }
  return {
    ok: Boolean(response.ok),
    steps: Array.isArray(response.steps) ? response.steps : [],
    compiledPrompt: response.compiledPrompt ?? '',
    suggestedTitle: response.suggestedTitle ?? '',
    suggestedCommand: response.suggestedCommand ?? '',
    domain: response.domain,
    error: response.error
  };
}

export async function getWorkflowRecordingStatus(): Promise<{
  ok: boolean;
  state?: WorkflowRecordingState;
}> {
  if (!hasChromeRuntime()) {
    return { ok: false };
  }
  const response = await sendRuntimeMessage<{
    ok?: boolean;
    state?: WorkflowRecordingState;
  }>({
    type: 'WORKFLOW_RECORD_GET_STATUS'
  });
  if (!response) {
    return { ok: false };
  }
  return {
    ok: response.ok !== false,
    state: response.state
  };
}

export async function exportSessionGif(sessionId?: string): Promise<{
  ok: boolean;
  record?: GifExportRecord;
  viewerUrl?: string;
  error?: string;
}> {
  if (!hasChromeRuntime()) {
    return {
      ok: false,
      error: getT()('runtime.chrome.previewNoGifExport')
    };
  }
  const response = await sendRuntimeMessage<{
    ok?: boolean;
    record?: GifExportRecord;
    viewerUrl?: string;
    error?: string;
  }>({
    type: 'GIF_EXPORT_OPEN',
    sessionId
  });
  if (!response) {
    return { ok: false, error: getT()('runtime.chrome.noSwResponse') };
  }
  return {
    ok: Boolean(response.ok),
    record: response.record,
    viewerUrl: response.viewerUrl,
    error: response.error
  };
}

export async function syncScheduledTasks(): Promise<{
  ok: boolean;
  scheduledCount?: number;
  error?: string;
}> {
  if (!hasChromeRuntime()) {
    return { ok: false };
  }
  const response = await sendRuntimeMessage<{
    ok?: boolean;
    scheduledCount?: number;
    error?: string;
  }>({
    type: 'SCHEDULED_TASKS_SYNC'
  });
  if (!response) {
    return { ok: false, error: getT()('runtime.chrome.noSwResponse') };
  }
  return {
    ok: Boolean(response.ok),
    scheduledCount: response.scheduledCount,
    error: response.error
  };
}

export async function runScheduledTaskNow(taskId: string): Promise<{
  ok: boolean;
  status?: ScheduledRunStatus;
  summary?: string;
  error?: string;
}> {
  if (!hasChromeRuntime()) {
    return {
      ok: false,
      error: getT()('runtime.chrome.previewNoScheduleRun')
    };
  }
  const response = await sendRuntimeMessage<{
    ok?: boolean;
    status?: ScheduledRunStatus;
    summary?: string;
    error?: string;
  }>({
    type: 'SCHEDULED_TASK_RUN_NOW',
    taskId
  });
  if (!response) {
    return { ok: false, error: getT()('runtime.chrome.noSwResponse') };
  }
  return {
    ok: Boolean(response.ok),
    status: response.status,
    summary: response.summary,
    error: response.error
  };
}

export async function testNotificationSound(tone?: NotificationTone): Promise<{
  ok: boolean;
  error?: string;
}> {
  if (!hasChromeRuntime()) {
    return {
      ok: false,
      error: getT()('runtime.chrome.previewNoSoundTest')
    };
  }
  const response = await sendRuntimeMessage<{
    ok?: boolean;
    error?: string;
  }>({
    type: 'TEST_NOTIFICATION_SOUND',
    tone
  });
  if (!response) {
    return { ok: false, error: getT()('runtime.chrome.noSwResponse') };
  }
  return { ok: Boolean(response.ok), error: response.error };
}

export async function consumePendingTaskPrefill(): Promise<PendingTaskPrefill | null> {
  if (hasChromeStorage()) {
    try {
      const data = await chrome.storage.local.get(PENDING_TASK_PREFILL_STORAGE_KEY);
      const raw = data?.[PENDING_TASK_PREFILL_STORAGE_KEY] as
        | PendingTaskPrefill
        | undefined;
      if (raw && typeof raw.prompt === 'string') {
        await chrome.storage.local.remove(PENDING_TASK_PREFILL_STORAGE_KEY).catch(() => {});
        return raw;
      }
      return null;
    } catch {
      return null;
    }
  }
  try {
    const raw = localStorage.getItem(PENDING_TASK_PREFILL_STORAGE_KEY);
    if (!raw) return null;
    localStorage.removeItem(PENDING_TASK_PREFILL_STORAGE_KEY);
    const parsed = JSON.parse(raw) as PendingTaskPrefill;
    return parsed && typeof parsed.prompt === 'string' ? parsed : null;
  } catch {
    return null;
  }
}
