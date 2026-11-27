import {
  BRIDGE_DEFAULT_WS_PORT,
  type BridgePairingRequest,
  type BridgeRuntimeState,
  type ExtensionRuntimeMessage,
  type McpBridgeStatus,
  type McpServerEntry,
  type ToolDefinition,
  type ToolExecutionRequest,
  type ToolExecutionResult
} from '@gemini-chrome/shared';
import { SETTINGS_STORAGE_KEY } from '../../engine/securityGuard';
import { getT } from '../../i18n/runtimeLocale';

export const DEFAULT_RPC_TIMEOUT_MS = 15_000;
export const EXTERNAL_TOOL_CALL_TIMEOUT_MS = 75_000;
export const MCP_PERMISSION_WAIT_TIMEOUT_MS = 60_000;
export const MCP_PERMISSION_NOTIFICATION_PREFIX = 'gemini_mcp_perm::';
export const MAX_PAIRING_ATTEMPTS = 5;
export const EXTERNAL_TOOLS_CACHE_TTL_MS = 5_000;
export const DEFAULT_RECONNECT_BASE_MS = 1_000;
export const DEFAULT_RECONNECT_MAX_MS = 16_000;
export const DEFAULT_MAX_RECONNECT_ATTEMPTS = 5;
export const DEFAULT_RECONNECT_WAIT_MS = 1_500;
export function getNativePermissionRequiredError(): string {
  return getT()('runtime.background.bridge.missingNativePermission');
}

export interface PendingRpcEntry<T> {
  resolve: (value: T) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface NativeBridgeClientDeps {
  hasNativePermission?: () => Promise<boolean>;
  connectNative?: (hostName: string) => chrome.runtime.Port;
  listTools?: () => ToolDefinition[];
  executeTool?: (req: ToolExecutionRequest) => Promise<ToolExecutionResult>;
  loadBridgeSettings?: () => Promise<{ wsPort: number; localServerEnabled: boolean }>;
  loadMcpServers?: () => Promise<McpServerEntry[]>;
  onBroadcastRuntimeMessage?: (msg: ExtensionRuntimeMessage) => void;
  openPairingTab?: (pairing: BridgePairingRequest) => Promise<void>;
  getExtensionId?: () => string | undefined;
  getExtensionVersion?: () => string | undefined;
  rpcTimeoutMs?: number;
  reconnectBaseDelayMs?: number;
  reconnectMaxDelayMs?: number;
  maxReconnectAttempts?: number;
  reconnectWaitMs?: number;
}

export function createDisconnectedBridgeState(
  lastError?: string,
  wsPort = BRIDGE_DEFAULT_WS_PORT,
  nativePermissionGranted = false
): BridgeRuntimeState {
  return {
    nativePermissionGranted,
    nativeMessagingReady: false,
    hostVersion: '',
    wsListening: false,
    wsPort,
    connectedClients: [],
    pendingPairings: [],
    cliInstalled: false,
    lastError
  };
}

export async function defaultHasNativePermission(
  hasCustomConnectNative: boolean
): Promise<boolean> {
  if (typeof chrome !== 'undefined' && chrome.permissions?.contains) {
    try {
      return await chrome.permissions.contains({
        permissions: ['nativeMessaging']
      });
    } catch {
      return false;
    }
  }
  return hasCustomConnectNative;
}

export async function defaultLoadBridgeSettings(): Promise<{
  wsPort: number;
  localServerEnabled: boolean;
}> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return { wsPort: BRIDGE_DEFAULT_WS_PORT, localServerEnabled: true };
  }
  try {
    const stored = await chrome.storage.local.get(SETTINGS_STORAGE_KEY);
    const raw = stored?.[SETTINGS_STORAGE_KEY] as
      | { mcpBridgeStatus?: Partial<McpBridgeStatus> }
      | undefined;
    const status = raw?.mcpBridgeStatus;
    return {
      wsPort:
        typeof status?.wsPort === 'number' && status.wsPort > 0
          ? status.wsPort
          : BRIDGE_DEFAULT_WS_PORT,
      localServerEnabled: status?.localServerEnabled !== false
    };
  } catch {
    return { wsPort: BRIDGE_DEFAULT_WS_PORT, localServerEnabled: true };
  }
}

export async function defaultLoadMcpServers(): Promise<McpServerEntry[]> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return [];
  }
  try {
    const stored = await chrome.storage.local.get(SETTINGS_STORAGE_KEY);
    const raw = stored?.[SETTINGS_STORAGE_KEY] as
      | { mcpServers?: McpServerEntry[] }
      | undefined;
    return Array.isArray(raw?.mcpServers) ? raw.mcpServers : [];
  } catch {
    return [];
  }
}

export async function defaultOpenPairingTab(pairing: BridgePairingRequest): Promise<void> {
  if (
    typeof chrome === 'undefined' ||
    !chrome.runtime?.getURL ||
    !chrome.tabs?.create
  ) {
    return;
  }
  const params = new URLSearchParams({
    requestId: pairing.requestId,
    client: pairing.clientName,
    origin: pairing.origin
  });
  await chrome.tabs.create({
    url: chrome.runtime.getURL(`pairing.html?${params.toString()}`),
    active: true
  });
}

import { toolRegistry } from '../../engine/toolRegistry';

export function defaultBroadcastRuntimeMessage(msg: ExtensionRuntimeMessage): void {
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
    return;
  }
  chrome.runtime.sendMessage(msg).catch(() => {});
}

export function resolveBridgeClientDeps(
  deps: NativeBridgeClientDeps = {}
): Required<NativeBridgeClientDeps> {
  const hasCustomConnectNative = typeof deps.connectNative === 'function';
  return {
    hasNativePermission:
      deps.hasNativePermission ??
      (() => defaultHasNativePermission(hasCustomConnectNative)),
    connectNative:
      deps.connectNative ??
      ((hostName) => {
        if (typeof chrome === 'undefined' || !chrome.runtime?.connectNative) {
          throw new Error('chrome.runtime.connectNative 不可用');
        }
        return chrome.runtime.connectNative(hostName);
      }),
    listTools: deps.listTools ?? (() => toolRegistry.listToolDefinitions()),
    executeTool: deps.executeTool ?? ((req) => toolRegistry.executeTool(req)),
    loadBridgeSettings: deps.loadBridgeSettings ?? defaultLoadBridgeSettings,
    loadMcpServers: deps.loadMcpServers ?? defaultLoadMcpServers,
    onBroadcastRuntimeMessage:
      deps.onBroadcastRuntimeMessage ?? defaultBroadcastRuntimeMessage,
    openPairingTab: deps.openPairingTab ?? defaultOpenPairingTab,
    getExtensionId:
      deps.getExtensionId ??
      (() =>
        typeof chrome !== 'undefined' ? chrome.runtime?.id : undefined),
    getExtensionVersion:
      deps.getExtensionVersion ??
      (() =>
        typeof chrome !== 'undefined'
          ? chrome.runtime?.getManifest?.()?.version
          : undefined),
    rpcTimeoutMs: deps.rpcTimeoutMs ?? DEFAULT_RPC_TIMEOUT_MS,
    reconnectBaseDelayMs: deps.reconnectBaseDelayMs ?? DEFAULT_RECONNECT_BASE_MS,
    reconnectMaxDelayMs: deps.reconnectMaxDelayMs ?? DEFAULT_RECONNECT_MAX_MS,
    maxReconnectAttempts: deps.maxReconnectAttempts ?? DEFAULT_MAX_RECONNECT_ATTEMPTS,
    reconnectWaitMs: deps.reconnectWaitMs ?? DEFAULT_RECONNECT_WAIT_MS
  };
}
