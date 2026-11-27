import {
  BRIDGE_CHUNK_THRESHOLD_BYTES,
  BRIDGE_DEFAULT_WS_PORT,
  BRIDGE_HOST_NAME,
  type BridgeChunkFrame,
  type BridgePairingRequest,
  type BridgeRuntimeState,
  type BridgeToHostMessage,
  type BrowserToolName,
  type CliStreamChunkEvent,
  type ExtensionRuntimeMessage,
  type ExternalMcpPermissionItem,
  type ExternalMcpToolDescriptor,
  type HostToBridgeMessage,
  type McpBridgeStatus,
  type McpServerEntry,
  type PermissionDecision,
  type PermissionRequest,
  type ToolDefinition,
  type ToolExecutionRequest,
  type ToolExecutionResult
} from '@gemini-chrome/shared';
import { SETTINGS_STORAGE_KEY } from '../engine/securityGuard';
import { toolRegistry } from '../engine/toolRegistry';

const DEFAULT_CHUNK_TTL_MS = 30_000;
const DEFAULT_RPC_TIMEOUT_MS = 15_000;
const EXTERNAL_TOOL_CALL_TIMEOUT_MS = 75_000;
export const MCP_PERMISSION_WAIT_TIMEOUT_MS = 60_000;
export const MCP_PERMISSION_NOTIFICATION_PREFIX = 'gemini_mcp_perm::';
export const MAX_PAIRING_ATTEMPTS = 5;
const EXTERNAL_TOOLS_CACHE_TTL_MS = 5_000;
const DEFAULT_RECONNECT_BASE_MS = 1_000;
const DEFAULT_RECONNECT_MAX_MS = 16_000;
const DEFAULT_MAX_RECONNECT_ATTEMPTS = 5;
const DEFAULT_RECONNECT_WAIT_MS = 1_500;
const NATIVE_PERMISSION_REQUIRED_ERROR =
  '尚未授予本机通信权限（nativeMessaging），请在配置中心授权后使用。';

const utf8Encoder = new TextEncoder();

function constantTimeEqual(a: string, b: string): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i += 1) {
    const ca = i < a.length ? a.charCodeAt(i) : 0;
    const cb = i < b.length ? b.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

// 宿主配对码格式为 GMC-1234，兼容小写与仅输入数字
function normalizePairCode(code: string): string {
  const upper = code.trim().toUpperCase().replace(/\s+/g, '');
  return /^\d+$/.test(upper) ? `GMC-${upper}` : upper;
}

function generateUniqueId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

export function isBridgeChunkFrame(value: unknown): value is BridgeChunkFrame {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return (
    obj.kind === 'bridge_chunk' &&
    typeof obj.chunkGroupId === 'string' &&
    typeof obj.index === 'number' &&
    Number.isInteger(obj.index) &&
    typeof obj.total === 'number' &&
    Number.isInteger(obj.total) &&
    typeof obj.payload === 'string'
  );
}

/**
 * 超过 Chrome Native Messaging 单帧安全阈值时拆分为 BridgeChunkFrame 序列（零 Node 依赖）。
 */
export function splitIntoBridgeFrames(
  message: unknown,
  thresholdBytes = BRIDGE_CHUNK_THRESHOLD_BYTES
): unknown[] {
  const rawJson = JSON.stringify(message);
  if (rawJson === undefined) {
    throw new Error('Bridge 消息分片失败：对象不可序列化为 JSON');
  }

  if (utf8Encoder.encode(rawJson).byteLength <= thresholdBytes) {
    return [message];
  }

  const maxSliceChars = Math.max(32, Math.floor(thresholdBytes * 0.45));
  const slices: string[] = [];
  let offset = 0;

  while (offset < rawJson.length) {
    let end = Math.min(rawJson.length, offset + maxSliceChars);
    // 避免切断 UTF-16 代理对
    if (end < rawJson.length) {
      const code = rawJson.charCodeAt(end - 1);
      if (code >= 0xd800 && code <= 0xdbff) {
        end = Math.max(offset + 1, end - 1);
      }
    }
    slices.push(rawJson.slice(offset, end));
    offset = end;
  }

  const chunkGroupId = generateUniqueId('chunk');
  const total = slices.length;

  return slices.map(
    (payload, index): BridgeChunkFrame => ({
      kind: 'bridge_chunk',
      chunkGroupId,
      index,
      total,
      payload
    })
  );
}

interface ChunkGroupBuffer {
  total: number;
  parts: Array<string | undefined>;
  received: number;
  updatedAt: number;
}

/**
 * 入站分片重组器（带 30 秒 TTL 过期回收）。
 */
export class BridgeChunkAssembler {
  private readonly groups = new Map<string, ChunkGroupBuffer>();
  private readonly ttlMs: number;

  constructor(ttlMs = DEFAULT_CHUNK_TTL_MS) {
    this.ttlMs = ttlMs;
  }

  get pendingGroupCount(): number {
    return this.groups.size;
  }

  pruneExpired(now = Date.now()): number {
    let removed = 0;
    for (const [groupId, group] of this.groups.entries()) {
      if (now - group.updatedAt > this.ttlMs) {
        this.groups.delete(groupId);
        removed += 1;
      }
    }
    return removed;
  }

  push(frame: BridgeChunkFrame, now = Date.now()): unknown | null {
    this.pruneExpired(now);

    if (
      frame.total <= 0 ||
      frame.index < 0 ||
      frame.index >= frame.total ||
      !frame.chunkGroupId
    ) {
      throw new Error(
        `无效的分片帧参数: group=${frame.chunkGroupId}, index=${frame.index}, total=${frame.total}`
      );
    }

    let group = this.groups.get(frame.chunkGroupId);
    if (!group) {
      group = {
        total: frame.total,
        parts: new Array<string | undefined>(frame.total),
        received: 0,
        updatedAt: now
      };
      this.groups.set(frame.chunkGroupId, group);
    } else if (group.total !== frame.total) {
      this.groups.delete(frame.chunkGroupId);
      throw new Error(
        `分片总数不一致: group=${frame.chunkGroupId}, expected=${group.total}, actual=${frame.total}`
      );
    }

    if (group.parts[frame.index] === undefined) {
      group.received += 1;
    }
    group.parts[frame.index] = frame.payload;
    group.updatedAt = now;

    if (group.received < group.total) {
      return null;
    }

    this.groups.delete(frame.chunkGroupId);
    const fullJson = group.parts.join('');
    return JSON.parse(fullJson) as unknown;
  }

  process(message: unknown, now = Date.now()): unknown | null {
    if (isBridgeChunkFrame(message)) {
      return this.push(message, now);
    }
    this.pruneExpired(now);
    return message;
  }

  clear(): void {
    this.groups.clear();
  }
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

function sanitizeServerId(serverId: string): string {
  const cleaned = serverId.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  return cleaned || 'server';
}

function normalizeExternalToolSchema(
  raw: Record<string, unknown>
): ToolDefinition['inputSchema'] {
  const rawProps =
    raw.properties && typeof raw.properties === 'object' && !Array.isArray(raw.properties)
      ? (raw.properties as ToolDefinition['inputSchema']['properties'])
      : {};
  const required = Array.isArray(raw.required)
    ? raw.required.filter((item): item is string => typeof item === 'string')
    : undefined;

  return {
    type: 'object',
    properties: rawProps,
    ...(required && required.length > 0 ? { required } : {})
  };
}

interface PendingRpcEntry<T> {
  resolve: (value: T) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface CachedExternalTool {
  descriptor: ExternalMcpToolDescriptor;
  server: McpServerEntry;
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

async function defaultHasNativePermission(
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

async function defaultLoadBridgeSettings(): Promise<{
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

async function defaultLoadMcpServers(): Promise<McpServerEntry[]> {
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

async function defaultOpenPairingTab(pairing: BridgePairingRequest): Promise<void> {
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

function defaultBroadcastRuntimeMessage(msg: ExtensionRuntimeMessage): void {
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
    return;
  }
  chrome.runtime.sendMessage(msg).catch(() => {});
}

/**
 * Extension Service Worker 与本地 Native Messaging 宿主之间的双向通信客户端。
 */
export class NativeBridgeClient {
  private readonly deps: Required<NativeBridgeClientDeps>;
  private readonly chunkAssembler = new BridgeChunkAssembler();
  private readonly pendingRpcs = new Map<string, PendingRpcEntry<HostToBridgeMessage>>();
  private readonly pendingPairings = new Map<string, BridgePairingRequest>();
  private readonly pairingFailureCounts = new Map<string, number>();
  private readonly rejectedByAttempts = new Set<string>();
  private readonly cliRunListeners = new Map<
    string,
    (event: CliStreamChunkEvent) => void
  >();
  private readonly pendingCliStarts = new Set<string>();
  private readonly abortedPendingCliRuns = new Set<string>();
  private readonly stateListeners = new Set<(state: BridgeRuntimeState) => void>();
  private readonly externalToolCache = new Map<string, CachedExternalTool>();
  private readonly pendingMcpPermissions = new Map<
    string,
    {
      clientName: string;
      permissionRequest: PermissionRequest;
      notificationId: string;
      timer: ReturnType<typeof setTimeout>;
      resolve: (decision: PermissionDecision) => void;
    }
  >();

  private port: chrome.runtime.Port | null = null;
  private nativePermissionGranted = false;
  private runtimeState: BridgeRuntimeState = createDisconnectedBridgeState();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private manualDisconnect = false;
  private externalToolCacheAt = 0;

  constructor(deps: NativeBridgeClientDeps = {}) {
    const hasCustomConnectNative = typeof deps.connectNative === 'function';
    this.deps = {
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

  getRuntimeState(): BridgeRuntimeState {
    return {
      ...this.runtimeState,
      connectedClients: [...this.runtimeState.connectedClients],
      // 对外广播的状态不携带配对码，校验只走内部 pendingPairings
      pendingPairings: this.runtimeState.pendingPairings.map((p) => ({ ...p, pairCode: '' }))
    };
  }

  isConnected(): boolean {
    return this.port !== null;
  }

  addStateListener(listener: (state: BridgeRuntimeState) => void): () => void {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  /**
   * 同步 nativeMessaging 可选权限状态；未授权时断开并阻止重连，已授权且 shouldConnect=true 时建连。
   */
  async syncPermissionAndConnect(shouldConnect: boolean): Promise<BridgeRuntimeState> {
    const granted = await this.deps.hasNativePermission().catch(() => false);
    if (!granted) {
      this.applyUnpermittedState();
      return this.getRuntimeState();
    }

    this.nativePermissionGranted = true;
    this.runtimeState = {
      ...this.runtimeState,
      nativePermissionGranted: true
    };

    if (shouldConnect && !this.port) {
      this.connect();
    } else {
      this.emitStateUpdate();
    }

    return this.getRuntimeState();
  }

  connect(): boolean {
    if (this.port) {
      return true;
    }

    this.manualDisconnect = false;
    this.clearReconnectTimer();

    let nextPort: chrome.runtime.Port;
    try {
      nextPort = this.deps.connectNative(BRIDGE_HOST_NAME);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : '无法连接本地 Native Messaging 宿主';
      this.runtimeState = createDisconnectedBridgeState(
        message,
        this.runtimeState.wsPort,
        this.nativePermissionGranted
      );
      this.emitStateUpdate();
      this.scheduleReconnect();
      return false;
    }

    this.port = nextPort;
    this.nativePermissionGranted = true;
    this.runtimeState = {
      ...this.runtimeState,
      nativePermissionGranted: true
    };

    nextPort.onMessage.addListener((raw) => {
      this.handleIncomingRaw(raw);
    });

    nextPort.onDisconnect.addListener(() => {
      if (this.port !== nextPort) {
        return;
      }
      const lastErr =
        typeof chrome !== 'undefined' ? chrome.runtime?.lastError?.message : undefined;
      this.handlePortDisconnected(
        lastErr || '本地 Native Messaging 宿主未安装或连接已断开'
      );
    });

    this.postToHost({
      type: 'BRIDGE_HELLO',
      extensionId: this.deps.getExtensionId(),
      extensionVersion: this.deps.getExtensionVersion()
    });

    void this.deps
      .loadBridgeSettings()
      .then((cfg) => {
        if (this.port !== nextPort) return;
        this.postToHost({
          type: 'BRIDGE_CONFIGURE',
          wsPort: cfg.wsPort,
          localServerEnabled: cfg.localServerEnabled
        });
      })
      .catch(() => {});

    return true;
  }

  async reconnect(): Promise<BridgeRuntimeState> {
    const granted = await this.deps.hasNativePermission().catch(() => false);
    if (!granted) {
      this.applyUnpermittedState();
      return this.getRuntimeState();
    }

    this.nativePermissionGranted = true;
    this.disconnectInternal(false);
    this.reconnectAttempts = 0;
    this.connect();
    if (!this.port) {
      return this.getRuntimeState();
    }

    const activePort = this.port;
    await new Promise<void>((resolve) => {
      let settled = false;
      let unsubscribe: () => void = () => {};
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        unsubscribe();
        resolve();
      };
      const timer = setTimeout(done, this.deps.reconnectWaitMs);

      unsubscribe = this.addStateListener((state) => {
        if (
          state.nativeMessagingReady ||
          Boolean(state.lastError) ||
          this.port !== activePort
        ) {
          done();
        }
      });

      this.postToHost({ type: 'BRIDGE_GET_STATE' });
    });

    return this.getRuntimeState();
  }

  disconnect(): void {
    this.disconnectInternal(true);
  }

  updateConfig(wsPort: number, localServerEnabled: boolean): boolean {
    if (wsPort > 0) {
      this.runtimeState = {
        ...this.runtimeState,
        wsPort
      };
    }
    return this.postToHost({
      type: 'BRIDGE_CONFIGURE',
      wsPort,
      localServerEnabled
    });
  }

  getPairingInfo(requestId?: string): BridgePairingRequest | null {
    const normalizedId = requestId?.trim();
    if (!normalizedId) {
      return null;
    }
    return (
      this.pendingPairings.get(normalizedId) ??
      this.runtimeState.pendingPairings.find((p) => p.requestId === normalizedId) ??
      null
    );
  }

  wasPairingRejectedForAttempts(requestId: string): boolean {
    const normalizedId = requestId.trim();
    if (!normalizedId) return false;
    return this.rejectedByAttempts.has(normalizedId);
  }

  resolvePairingDecision(
    requestId: string,
    approved: boolean,
    pairCode?: string
  ): boolean {
    if (!this.port) {
      return false;
    }
    const normalizedId = requestId.trim();
    if (!normalizedId) {
      return false;
    }
    if (approved) {
      const pending = this.getPairingInfo(normalizedId);
      const inputCode = normalizePairCode(pairCode ?? '');
      if (
        !pending ||
        !inputCode ||
        !constantTimeEqual(normalizePairCode(pending.pairCode), inputCode)
      ) {
        if (pending) {
          const nextCount = (this.pairingFailureCounts.get(normalizedId) ?? 0) + 1;
          this.pairingFailureCounts.set(normalizedId, nextCount);
          if (nextCount >= MAX_PAIRING_ATTEMPTS) {
            this.rejectedByAttempts.add(normalizedId);
            this.pairingFailureCounts.delete(normalizedId);
            this.postToHost({
              type: 'BRIDGE_PAIRING_DECISION',
              requestId: normalizedId,
              approved: false
            });
            this.pendingPairings.delete(normalizedId);
            this.runtimeState = {
              ...this.runtimeState,
              pendingPairings: this.runtimeState.pendingPairings.filter(
                (item) => item.requestId !== normalizedId
              )
            };
            this.emitStateUpdate();
          }
        }
        return false;
      }
    }
    this.pairingFailureCounts.delete(normalizedId);
    this.rejectedByAttempts.delete(normalizedId);
    const sent = this.postToHost({
      type: 'BRIDGE_PAIRING_DECISION',
      requestId: normalizedId,
      approved
    });
    if (sent) {
      this.pendingPairings.delete(normalizedId);
      this.runtimeState = {
        ...this.runtimeState,
        pendingPairings: this.runtimeState.pendingPairings.filter(
          (item) => item.requestId !== normalizedId
        )
      };
      this.emitStateUpdate();
    }
    return sent;
  }

  revokeClient(clientId: string): boolean {
    return this.postToHost({
      type: 'BRIDGE_REVOKE_CLIENT',
      clientId
    });
  }

  async pingCli(): Promise<Extract<HostToBridgeMessage, { type: 'CLI_PING_RESULT' }>> {
    if (!this.port) {
      const state = await this.syncPermissionAndConnect(true);
      if (!state.nativePermissionGranted) {
        return {
          type: 'CLI_PING_RESULT',
          requestId: '',
          installed: false,
          latencyMs: 0,
          error: NATIVE_PERMISSION_REQUIRED_ERROR
        };
      }
    }
    if (!this.port) {
      return {
        type: 'CLI_PING_RESULT',
        requestId: '',
        installed: false,
        latencyMs: 0,
        error:
          this.runtimeState.lastError ||
          '本地 Native Messaging 宿主未安装或未连接'
      };
    }

    const requestId = generateUniqueId('cli-ping');
    return this.sendRpc(requestId, {
      type: 'CLI_PING',
      requestId
    });
  }

  startCliRun(
    req: {
      runId: string;
      modelId: string;
      prompt: string;
      systemPrompt?: string;
    },
    onEvent: (event: CliStreamChunkEvent) => void
  ): void {
    if (this.port) {
      this.dispatchCliRunStart(req, onEvent);
      return;
    }

    this.abortedPendingCliRuns.delete(req.runId);
    this.pendingCliStarts.add(req.runId);

    void this.syncPermissionAndConnect(true)
      .then((state) => {
        this.pendingCliStarts.delete(req.runId);
        if (this.abortedPendingCliRuns.delete(req.runId)) {
          return;
        }
        if (!state.nativePermissionGranted) {
          onEvent({
            runId: req.runId,
            kind: 'error',
            error: NATIVE_PERMISSION_REQUIRED_ERROR
          });
          return;
        }
        if (!this.port) {
          onEvent({
            runId: req.runId,
            kind: 'error',
            error:
              this.runtimeState.lastError ||
              '本地 Native Messaging 宿主未连接，请先运行宿主安装脚本并重载扩展'
          });
          return;
        }
        this.dispatchCliRunStart(req, onEvent);
      })
      .catch(() => {
        this.pendingCliStarts.delete(req.runId);
        if (this.abortedPendingCliRuns.delete(req.runId)) {
          return;
        }
        onEvent({
          runId: req.runId,
          kind: 'error',
          error: NATIVE_PERMISSION_REQUIRED_ERROR
        });
      });
  }

  private dispatchCliRunStart(
    req: {
      runId: string;
      modelId: string;
      prompt: string;
      systemPrompt?: string;
    },
    onEvent: (event: CliStreamChunkEvent) => void
  ): void {
    this.cliRunListeners.set(req.runId, onEvent);
    const sent = this.postToHost({
      type: 'CLI_RUN_START',
      runId: req.runId,
      modelId: req.modelId,
      prompt: req.prompt,
      systemPrompt: req.systemPrompt
    });
    if (!sent) {
      this.cliRunListeners.delete(req.runId);
      onEvent({
        runId: req.runId,
        kind: 'error',
        error: '向本地宿主发送 CLI 启动指令失败'
      });
    }
  }

  abortCliRun(runId: string): void {
    this.cliRunListeners.delete(runId);
    if (this.pendingCliStarts.has(runId)) {
      this.abortedPendingCliRuns.add(runId);
    }
    if (!this.port) return;
    this.postToHost({
      type: 'CLI_RUN_ABORT',
      runId
    });
  }

  async pingExternalMcp(
    server: McpServerEntry
  ): Promise<Extract<HostToBridgeMessage, { type: 'EXTERNAL_MCP_PING_RESULT' }>> {
    if (!this.port) {
      const state = await this.syncPermissionAndConnect(true);
      if (!state.nativePermissionGranted) {
        return {
          type: 'EXTERNAL_MCP_PING_RESULT',
          requestId: '',
          ok: false,
          latencyMs: 0,
          toolCount: 0,
          error: NATIVE_PERMISSION_REQUIRED_ERROR
        };
      }
    }
    if (!this.port) {
      return {
        type: 'EXTERNAL_MCP_PING_RESULT',
        requestId: '',
        ok: false,
        latencyMs: 0,
        toolCount: 0,
        error: this.runtimeState.lastError || '本地 MCP 桥接宿主未连接'
      };
    }

    const requestId = generateUniqueId('mcp-ping');
    return this.sendRpc(requestId, {
      type: 'EXTERNAL_MCP_PING',
      requestId,
      server
    });
  }

  async listExternalMcpTools(
    servers: McpServerEntry[]
  ): Promise<Extract<HostToBridgeMessage, { type: 'EXTERNAL_MCP_TOOLS_RESULT' }>> {
    if (!this.port) {
      const state = await this.syncPermissionAndConnect(true);
      if (!state.nativePermissionGranted) {
        return {
          type: 'EXTERNAL_MCP_TOOLS_RESULT',
          requestId: '',
          ok: false,
          tools: [],
          errors: {
            permission: NATIVE_PERMISSION_REQUIRED_ERROR
          }
        };
      }
    }
    if (!this.port) {
      return {
        type: 'EXTERNAL_MCP_TOOLS_RESULT',
        requestId: '',
        ok: false,
        tools: [],
        errors: {
          bridge: this.runtimeState.lastError || '本地 MCP 桥接宿主未连接'
        }
      };
    }

    const requestId = generateUniqueId('mcp-list');
    const res = await this.sendRpc<
      Extract<HostToBridgeMessage, { type: 'EXTERNAL_MCP_TOOLS_RESULT' }>
    >(requestId, {
      type: 'EXTERNAL_MCP_LIST_TOOLS',
      requestId,
      servers
    });
    this.refreshExternalToolCache(servers, res.tools);
    return res;
  }

  async callExternalMcpTool(
    server: McpServerEntry,
    toolName: string,
    args: Record<string, unknown>
  ): Promise<Extract<HostToBridgeMessage, { type: 'EXTERNAL_MCP_CALL_RESULT' }>> {
    if (!this.port) {
      const state = await this.syncPermissionAndConnect(true);
      if (!state.nativePermissionGranted) {
        return {
          type: 'EXTERNAL_MCP_CALL_RESULT',
          requestId: '',
          ok: false,
          error: NATIVE_PERMISSION_REQUIRED_ERROR
        };
      }
    }
    if (!this.port) {
      return {
        type: 'EXTERNAL_MCP_CALL_RESULT',
        requestId: '',
        ok: false,
        error: this.runtimeState.lastError || '本地 MCP 桥接宿主未连接'
      };
    }

    const requestId = generateUniqueId('mcp-call');
    return this.sendRpc(
      requestId,
      {
        type: 'EXTERNAL_MCP_CALL_TOOL',
        requestId,
        server,
        toolName,
        args
      },
      Math.max(this.deps.rpcTimeoutMs, EXTERNAL_TOOL_CALL_TIMEOUT_MS)
    );
  }

  /**
   * 拉取并转换已启用外部 MCP 服务器工具为标准 ToolDefinition（失败时返回空数组不阻塞内置工具）。
   */
  async getCachedExternalToolsAsDefinitions(
    forceRefresh = false
  ): Promise<ToolDefinition[]> {
    if (!this.port) {
      return [];
    }

    const now = Date.now();
    if (
      !forceRefresh &&
      this.externalToolCache.size > 0 &&
      now - this.externalToolCacheAt < EXTERNAL_TOOLS_CACHE_TTL_MS
    ) {
      return Array.from(this.externalToolCache.values()).map((entry) =>
        this.toExternalToolDefinition(entry.descriptor)
      );
    }

    try {
      const servers = await this.deps.loadMcpServers();
      const enabledServers = servers.filter((srv) => srv.enabled);
      if (enabledServers.length === 0) {
        this.externalToolCache.clear();
        return [];
      }

      const result = await this.listExternalMcpTools(enabledServers);
      return result.tools.map((desc) => this.toExternalToolDefinition(desc));
    } catch {
      return [];
    }
  }

  /**
   * 代理执行以 mcp__<serverId>__<toolName> 命名的外部 MCP 工具。
   */
  async executeNamespacedMcpTool(
    request: ToolExecutionRequest
  ): Promise<ToolExecutionResult> {
    const startedAt = Date.now();
    const rawName = String(request.toolName);

    if (!this.port) {
      return {
        ok: false,
        toolName: request.toolName,
        durationMs: Date.now() - startedAt,
        errorCode: 'NOT_IMPLEMENTED',
        error: '本地 MCP 桥接宿主未连接，无法执行外部 MCP 工具'
      };
    }

    let cached = this.externalToolCache.get(rawName);
    if (!cached) {
      const servers = await this.deps.loadMcpServers().catch(() => []);
      const enabledServers = servers.filter((s) => s.enabled);
      const parsed = this.parseNamespacedToolName(rawName, enabledServers);
      if (parsed) {
        cached = {
          server: parsed.server,
          descriptor: {
            serverId: parsed.server.id,
            serverName: parsed.server.name || parsed.server.id,
            toolName: parsed.toolName,
            namespacedName: rawName,
            description: '',
            inputSchema: {}
          }
        };
      }
    }

    if (!cached) {
      return {
        ok: false,
        toolName: request.toolName,
        durationMs: Date.now() - startedAt,
        errorCode: 'NOT_IMPLEMENTED',
        error: `未找到已启用的外部 MCP 工具: ${rawName}`
      };
    }

    try {
      const callRes = await this.callExternalMcpTool(
        cached.server,
        cached.descriptor.toolName,
        request.input ?? {}
      );
      const durationMs = Date.now() - startedAt;

      if (!callRes.ok) {
        return {
          ok: false,
          toolName: request.toolName,
          durationMs,
          errorCode: 'UNKNOWN',
          error: callRes.error ?? `外部 MCP 工具 ${rawName} 执行失败`
        };
      }

      const imageMimeType =
        callRes.imageMimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png';

      return {
        ok: true,
        toolName: request.toolName,
        durationMs,
        text: callRes.text,
        ...(callRes.imageBase64
          ? {
              imageBase64: callRes.imageBase64,
              imageMimeType
            }
          : {})
      };
    } catch (err) {
      return {
        ok: false,
        toolName: request.toolName,
        durationMs: Date.now() - startedAt,
        errorCode: 'UNKNOWN',
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }

  private toExternalToolDefinition(desc: ExternalMcpToolDescriptor): ToolDefinition {
    const descText = desc.description?.trim()
      ? `[MCP:${desc.serverName}] ${desc.description.trim()}`
      : `[MCP:${desc.serverName}] 外部工具 ${desc.toolName}`;

    return {
      name: desc.namespacedName as BrowserToolName,
      description: descText,
      category: 'meta',
      riskLevel: 'high',
      inputSchema: normalizeExternalToolSchema(desc.inputSchema ?? {})
    };
  }

  private refreshExternalToolCache(
    servers: McpServerEntry[],
    tools: ExternalMcpToolDescriptor[]
  ): void {
    const serverById = new Map(servers.map((srv) => [srv.id, srv]));
    this.externalToolCache.clear();
    for (const desc of tools) {
      const srv = serverById.get(desc.serverId);
      if (!srv) continue;
      this.externalToolCache.set(desc.namespacedName, { descriptor: desc, server: srv });
    }
    this.externalToolCacheAt = Date.now();
  }

  private parseNamespacedToolName(
    namespacedName: string,
    servers: McpServerEntry[]
  ): { server: McpServerEntry; toolName: string } | null {
    if (!namespacedName.startsWith('mcp__')) return null;
    const rest = namespacedName.slice('mcp__'.length);
    for (const srv of servers) {
      const prefix = `${sanitizeServerId(srv.id)}__`;
      if (rest.startsWith(prefix)) {
        const toolName = rest.slice(prefix.length);
        if (toolName) {
          return { server: srv, toolName };
        }
      }
    }
    return null;
  }

  private postToHost(message: BridgeToHostMessage): boolean {
    if (!this.port) {
      return false;
    }
    try {
      const frames = splitIntoBridgeFrames(message);
      for (const frame of frames) {
        this.port.postMessage(frame);
      }
      return true;
    } catch (err) {
      this.handlePortDisconnected(
        err instanceof Error ? err.message : '发送 Native Messaging 帧失败'
      );
      return false;
    }
  }

  private sendRpc<T extends HostToBridgeMessage>(
    requestId: string,
    message: BridgeToHostMessage,
    timeoutMs = this.deps.rpcTimeoutMs
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRpcs.delete(requestId);
        reject(new Error(`本地桥接请求超时 (${requestId})`));
      }, timeoutMs);

      this.pendingRpcs.set(requestId, {
        resolve: resolve as (value: HostToBridgeMessage) => void,
        reject,
        timer
      });

      const sent = this.postToHost(message);
      if (!sent) {
        clearTimeout(timer);
        this.pendingRpcs.delete(requestId);
        reject(new Error('本地 Native Messaging 宿主连接不可用'));
      }
    });
  }

  private handleIncomingRaw(raw: unknown): void {
    let assembled: unknown | null;
    try {
      assembled = this.chunkAssembler.process(raw);
    } catch (err) {
      this.runtimeState = {
        ...this.runtimeState,
        lastError: err instanceof Error ? err.message : String(err)
      };
      this.emitStateUpdate();
      return;
    }

    if (assembled === null) {
      return;
    }
    if (!assembled || typeof assembled !== 'object' || Array.isArray(assembled)) {
      return;
    }

    this.reconnectAttempts = 0;
    const msg = assembled as HostToBridgeMessage;

    switch (msg.type) {
      case 'BRIDGE_STATE_EVENT': {
        this.pendingPairings.clear();
        this.runtimeState = {
          ...msg.state,
          nativePermissionGranted:
            msg.state.nativePermissionGranted ?? this.nativePermissionGranted,
          connectedClients: [...(msg.state.connectedClients ?? [])],
          pendingPairings: [...(msg.state.pendingPairings ?? [])]
        };
        for (const pending of this.runtimeState.pendingPairings) {
          this.pendingPairings.set(pending.requestId, pending);
        }
        this.emitStateUpdate();
        break;
      }

      case 'BRIDGE_PAIRING_REQUEST': {
        const alreadyPending =
          this.pendingPairings.has(msg.pairing.requestId) ||
          Array.from(this.pendingPairings.values()).some(
            (item) => item.clientName === msg.pairing.clientName
          );
        this.pendingPairings.set(msg.pairing.requestId, msg.pairing);
        if (
          !this.runtimeState.pendingPairings.some(
            (item) => item.requestId === msg.pairing.requestId
          )
        ) {
          this.runtimeState = {
            ...this.runtimeState,
            pendingPairings: [...this.runtimeState.pendingPairings, msg.pairing]
          };
          this.emitStateUpdate();
        }
        if (!alreadyPending) {
          void this.deps.openPairingTab(msg.pairing).catch(() => {});
        }
        break;
      }

      case 'BRIDGE_TOOL_LIST_REQUEST': {
        try {
          const tools = this.deps.listTools();
          this.postToHost({
            type: 'BRIDGE_TOOL_LIST_RESPONSE',
            requestId: msg.requestId,
            tools
          });
        } catch (err) {
          this.postToHost({
            type: 'BRIDGE_TOOL_LIST_RESPONSE',
            requestId: msg.requestId,
            tools: [],
            error: err instanceof Error ? err.message : String(err)
          });
        }
        break;
      }

      case 'BRIDGE_TOOL_CALL_REQUEST': {
        void this.handleBridgeToolCallRequest(msg);
        break;
      }

      case 'CLI_PING_RESULT':
      case 'EXTERNAL_MCP_PING_RESULT':
      case 'EXTERNAL_MCP_TOOLS_RESULT':
      case 'EXTERNAL_MCP_CALL_RESULT': {
        const entry = this.pendingRpcs.get(msg.requestId);
        if (entry) {
          clearTimeout(entry.timer);
          this.pendingRpcs.delete(msg.requestId);
          entry.resolve(msg);
        }
        break;
      }

      case 'CLI_STREAM_EVENT': {
        const listener = this.cliRunListeners.get(msg.event.runId);
        if (listener) {
          listener(msg.event);
          if (msg.event.kind === 'done' || msg.event.kind === 'error') {
            this.cliRunListeners.delete(msg.event.runId);
          }
        }
        break;
      }
    }
  }

  getPendingMcpPermissions(): ExternalMcpPermissionItem[] {
    return Array.from(this.pendingMcpPermissions.entries()).map(
      ([requestId, entry]) => ({
        requestId,
        clientName: entry.clientName,
        permissionRequest: entry.permissionRequest,
        status: 'pending'
      })
    );
  }

  resolveMcpPermissionDecision(
    requestId: string,
    decision: PermissionDecision
  ): boolean {
    const entry = this.pendingMcpPermissions.get(requestId);
    if (!entry) {
      return false;
    }
    clearTimeout(entry.timer);
    this.pendingMcpPermissions.delete(requestId);
    this.clearMcpPermissionNotification(entry.notificationId);
    this.deps.onBroadcastRuntimeMessage({
      type: 'MCP_PERMISSION_RESOLVED',
      requestId,
      decision
    });
    entry.resolve(decision);
    return true;
  }

  async handleNotificationClicked(notificationId: string): Promise<boolean> {
    if (!notificationId.startsWith(MCP_PERMISSION_NOTIFICATION_PREFIX)) {
      return false;
    }
    if (
      typeof chrome !== 'undefined' &&
      chrome.windows?.getLastFocused &&
      chrome.sidePanel?.open
    ) {
      const win = await chrome.windows.getLastFocused().catch(() => null);
      if (typeof win?.id === 'number') {
        await chrome.sidePanel.open({ windowId: win.id }).catch(() => {});
      }
    }
    return true;
  }

  handleNotificationButtonClicked(
    notificationId: string,
    buttonIndex: number
  ): boolean {
    if (!notificationId.startsWith(MCP_PERMISSION_NOTIFICATION_PREFIX)) {
      return false;
    }
    const requestId = notificationId.slice(MCP_PERMISSION_NOTIFICATION_PREFIX.length);
    const decision: PermissionDecision = buttonIndex === 0 ? 'allow_once' : 'deny';
    this.resolveMcpPermissionDecision(requestId, decision);
    return true;
  }

  private clearMcpPermissionNotification(notificationId: string): void {
    if (typeof chrome === 'undefined' || !chrome.notifications?.clear) {
      return;
    }
    try {
      Promise.resolve(chrome.notifications.clear(notificationId)).catch(() => {});
    } catch {
      // 忽略通知清理异常
    }
  }

  private async showMcpPermissionNotification(
    notificationId: string,
    clientName: string,
    permissionRequest: PermissionRequest
  ): Promise<void> {
    if (typeof chrome === 'undefined' || !chrome.notifications?.create) {
      return;
    }
    try {
      const iconUrl = chrome.runtime?.getURL
        ? chrome.runtime.getURL('icons/icon-128.png')
        : 'icons/icon-128.png';
      const body = `${clientName} 请求在 ${permissionRequest.domain} 执行「${permissionRequest.actionLabel}」（${permissionRequest.targetLabel}）`;
      await chrome.notifications.create(notificationId, {
        type: 'basic',
        iconUrl,
        title: '外部客户端请求操作授权',
        message: body.slice(0, 200),
        buttons: [{ title: '允许一次' }, { title: '拒绝' }]
      });
    } catch {
      // 忽略通知权限或创建失败
    }
  }

  private async addAllowedDomainToStorage(domain: string): Promise<void> {
    const clean = domain.trim().toLowerCase().replace(/^www\./, '');
    if (!clean || typeof chrome === 'undefined' || !chrome.storage?.local) {
      return;
    }
    try {
      const stored = await chrome.storage.local.get(SETTINGS_STORAGE_KEY);
      const raw = (stored?.[SETTINGS_STORAGE_KEY] ?? {}) as Record<string, unknown>;
      const rawSecurity =
        raw.security && typeof raw.security === 'object' && !Array.isArray(raw.security)
          ? (raw.security as Record<string, unknown>)
          : {};
      const existing = Array.isArray(rawSecurity.allowedDomains)
        ? rawSecurity.allowedDomains.filter((d): d is string => typeof d === 'string')
        : [];
      if (existing.includes(clean)) {
        return;
      }
      await chrome.storage.local.set({
        [SETTINGS_STORAGE_KEY]: {
          ...raw,
          security: {
            ...rawSecurity,
            allowedDomains: [...existing, clean]
          }
        }
      });
    } catch {
      // 忽略白名单写入异常
    }
  }

  private waitForMcpPermissionDecision(
    requestId: string,
    clientName: string,
    permissionRequest: PermissionRequest
  ): Promise<PermissionDecision> {
    if (this.pendingMcpPermissions.has(requestId)) {
      this.resolveMcpPermissionDecision(requestId, 'deny');
    }
    const notificationId = `${MCP_PERMISSION_NOTIFICATION_PREFIX}${requestId}`;

    return new Promise<PermissionDecision>((resolve) => {
      const timer = setTimeout(() => {
        this.resolveMcpPermissionDecision(requestId, 'deny');
      }, MCP_PERMISSION_WAIT_TIMEOUT_MS);

      this.pendingMcpPermissions.set(requestId, {
        clientName,
        permissionRequest,
        notificationId,
        timer,
        resolve
      });

      this.deps.onBroadcastRuntimeMessage({
        type: 'MCP_PERMISSION_REQUEST',
        requestId,
        clientName,
        permissionRequest
      });
      void this.showMcpPermissionNotification(
        notificationId,
        clientName,
        permissionRequest
      );
    });
  }

  private async handleBridgeToolCallRequest(msg: {
    requestId: string;
    clientId: string;
    clientName: string;
    toolName: string;
    args?: Record<string, unknown>;
  }): Promise<void> {
    try {
      const initialResult = await this.deps.executeTool({
        toolName: msg.toolName as BrowserToolName,
        input: msg.args ?? {},
        sessionId: `mcp-${msg.clientId}`
      });

      if (
        !initialResult.ok &&
        initialResult.errorCode === 'PERMISSION_REQUIRED' &&
        initialResult.permissionRequest
      ) {
        const decision = await this.waitForMcpPermissionDecision(
          msg.requestId,
          msg.clientName,
          initialResult.permissionRequest
        );

        if (decision === 'deny') {
          this.postToHost({
            type: 'BRIDGE_TOOL_CALL_RESPONSE',
            requestId: msg.requestId,
            result: {
              ok: false,
              toolName: msg.toolName as BrowserToolName,
              durationMs: initialResult.durationMs,
              errorCode: 'PERMISSION_DENIED',
              error: '用户拒绝了本次外部操作授权，或授权请求已超时'
            }
          });
          return;
        }

        if (decision === 'allow_domain') {
          await this.addAllowedDomainToStorage(
            initialResult.permissionRequest.domain
          );
        }

        const retryResult = await this.deps.executeTool({
          toolName: msg.toolName as BrowserToolName,
          input: msg.args ?? {},
          sessionId: `mcp-${msg.clientId}`,
          skipPermissionCheck: true
        });

        this.postToHost({
          type: 'BRIDGE_TOOL_CALL_RESPONSE',
          requestId: msg.requestId,
          result: retryResult
        });
        return;
      }

      this.postToHost({
        type: 'BRIDGE_TOOL_CALL_RESPONSE',
        requestId: msg.requestId,
        result: initialResult
      });
    } catch (err) {
      this.postToHost({
        type: 'BRIDGE_TOOL_CALL_RESPONSE',
        requestId: msg.requestId,
        error: err instanceof Error ? err.message : String(err)
      });
    }
  }

  private emitStateUpdate(): void {
    const snapshot = this.getRuntimeState();
    this.deps.onBroadcastRuntimeMessage({
      type: 'BRIDGE_STATE_BROADCAST',
      state: snapshot
    });
    for (const listener of this.stateListeners) {
      try {
        listener(snapshot);
      } catch {
        // 忽略单个监听回调异常
      }
    }
  }

  private applyUnpermittedState(): void {
    this.nativePermissionGranted = false;
    this.manualDisconnect = true;
    this.clearReconnectTimer();
    const activePort = this.port;
    this.port = null;
    if (activePort) {
      try {
        activePort.disconnect();
      } catch {
        // 忽略端口已关闭异常
      }
    }
    this.cleanupAfterDisconnect(undefined, false);
  }

  private disconnectInternal(manual: boolean): void {
    this.manualDisconnect = manual;
    this.clearReconnectTimer();
    const activePort = this.port;
    this.port = null;
    if (activePort) {
      try {
        activePort.disconnect();
      } catch {
        // 忽略端口已关闭异常
      }
    }
    this.cleanupAfterDisconnect(
      manual ? undefined : '本地 Native Messaging 宿主连接已断开'
    );
  }

  private handlePortDisconnected(reason: string): void {
    this.port = null;
    if (/native messaging host not found|forbidden/i.test(reason)) {
      this.reconnectAttempts = this.deps.maxReconnectAttempts;
    }
    this.cleanupAfterDisconnect(reason);
    if (!this.manualDisconnect) {
      this.scheduleReconnect();
    }
  }

  private cleanupAfterDisconnect(reason?: string, preservePermission = true): void {
    this.chunkAssembler.clear();
    this.pendingPairings.clear();
    this.pairingFailureCounts.clear();
    this.rejectedByAttempts.clear();
    this.externalToolCache.clear();
    this.externalToolCacheAt = 0;
    this.pendingCliStarts.clear();
    this.abortedPendingCliRuns.clear();

    const disconnectErr = new Error(reason || '本地 Native Messaging 宿主连接已断开');
    for (const [reqId, entry] of this.pendingRpcs.entries()) {
      clearTimeout(entry.timer);
      this.pendingRpcs.delete(reqId);
      entry.reject(disconnectErr);
    }

    for (const [runId, listener] of this.cliRunListeners.entries()) {
      this.cliRunListeners.delete(runId);
      try {
        listener({
          runId,
          kind: 'error',
          error: reason || '本地 Native Messaging 宿主意外断开，CLI 执行已终止'
        });
      } catch {
        // 忽略通知异常
      }
    }

    for (const [reqId, entry] of this.pendingMcpPermissions.entries()) {
      clearTimeout(entry.timer);
      this.pendingMcpPermissions.delete(reqId);
      this.clearMcpPermissionNotification(entry.notificationId);
      this.deps.onBroadcastRuntimeMessage({
        type: 'MCP_PERMISSION_RESOLVED',
        requestId: reqId,
        decision: 'deny'
      });
      entry.resolve('deny');
    }

    const granted = preservePermission ? this.nativePermissionGranted : false;
    this.runtimeState = createDisconnectedBridgeState(
      reason,
      this.runtimeState.wsPort,
      granted
    );
    this.emitStateUpdate();
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.manualDisconnect || this.reconnectTimer !== null) {
      return;
    }
    if (this.reconnectAttempts >= this.deps.maxReconnectAttempts) {
      return;
    }
    const delay = Math.min(
      this.deps.reconnectMaxDelayMs,
      this.deps.reconnectBaseDelayMs * Math.pow(2, this.reconnectAttempts)
    );
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }
}

export const nativeBridgeClient = new NativeBridgeClient();
