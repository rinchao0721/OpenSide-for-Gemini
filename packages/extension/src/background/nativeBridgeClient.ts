import {
  BRIDGE_HOST_NAME,
  type BridgePairingRequest,
  type BridgeRuntimeState,
  type BridgeToHostMessage,
  type CliStreamChunkEvent,
  type ExternalMcpPermissionItem,
  type HostToBridgeMessage,
  type McpServerEntry,
  type PermissionDecision,
  type ToolDefinition,
  type ToolExecutionRequest,
  type ToolExecutionResult
} from '@gemini-chrome/shared';
import { getT } from '../i18n/runtimeLocale';
import {
  createDisconnectedBridgeState,
  getNativePermissionRequiredError,
  MAX_PAIRING_ATTEMPTS,
  MCP_PERMISSION_NOTIFICATION_PREFIX,
  MCP_PERMISSION_WAIT_TIMEOUT_MS,
  resolveBridgeClientDeps,
  type NativeBridgeClientDeps
} from './bridge/bridgeDefaults';
import {
  BridgeChunkAssembler,
  generateUniqueId,
  isBridgeChunkFrame,
  splitIntoBridgeFrames
} from './bridge/chunkAssembler';
import { CliRunManager } from './bridge/cliRunManager';
import { ExternalMcpManager } from './bridge/externalMcpManager';
import {
  callExternalMcpToolRpc,
  listExternalMcpToolsRpc,
  pingExternalMcpRpc,
  type ExternalMcpRpcContext
} from './bridge/externalMcpRpc';
import { routeIncomingBridgeMessage } from './bridge/inboundRouter';
import { McpPermissionManager } from './bridge/mcpPermissionManager';
import { BridgePairingManager } from './bridge/pairingManager';
import { BridgeRpcManager } from './bridge/rpcManager';

export {
  BridgeChunkAssembler,
  createDisconnectedBridgeState,
  isBridgeChunkFrame,
  MAX_PAIRING_ATTEMPTS,
  MCP_PERMISSION_NOTIFICATION_PREFIX,
  MCP_PERMISSION_WAIT_TIMEOUT_MS,
  splitIntoBridgeFrames,
  type NativeBridgeClientDeps
};

/**
 * Extension Service Worker 与本地 Native Messaging 宿主之间的双向通信客户端。
 */
export class NativeBridgeClient {
  private readonly deps: Required<NativeBridgeClientDeps>;
  private readonly chunkAssembler = new BridgeChunkAssembler();
  private readonly pairingManager = new BridgePairingManager();
  private readonly externalMcpManager = new ExternalMcpManager();
  private readonly cliRunManager = new CliRunManager();
  private readonly rpcManager = new BridgeRpcManager();
  private readonly mcpPermissionManager: McpPermissionManager;
  private readonly stateListeners = new Set<(state: BridgeRuntimeState) => void>();

  private port: chrome.runtime.Port | null = null;
  private nativePermissionGranted = false;
  private runtimeState: BridgeRuntimeState = createDisconnectedBridgeState();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private manualDisconnect = false;

  constructor(deps: NativeBridgeClientDeps = {}) {
    this.deps = resolveBridgeClientDeps(deps);
    this.mcpPermissionManager = new McpPermissionManager(
      this.deps.onBroadcastRuntimeMessage
    );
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
        err instanceof Error ? err.message : getT()('runtime.background.bridge.connectFailed');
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
        lastErr || getT()('runtime.background.bridge.hostNotInstalled')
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
    return this.pairingManager.getPairingInfo(
      requestId,
      this.runtimeState.pendingPairings
    );
  }

  wasPairingRejectedForAttempts(requestId: string): boolean {
    return this.pairingManager.wasRejectedForAttempts(requestId);
  }

  resolvePairingDecision(
    requestId: string,
    approved: boolean,
    pairCode?: string
  ): boolean {
    if (!this.port) {
      return false;
    }
    return this.pairingManager.resolveDecision({
      requestId,
      approved,
      pairCode,
      statePairings: this.runtimeState.pendingPairings,
      postToHost: (msg) => this.postToHost(msg),
      onRemovePending: (normalizedId) => {
        this.runtimeState = {
          ...this.runtimeState,
          pendingPairings: this.runtimeState.pendingPairings.filter(
            (item) => item.requestId !== normalizedId
          )
        };
        this.emitStateUpdate();
      }
    });
  }

  revokeClient(clientId: string): boolean {
    return this.postToHost({
      type: 'BRIDGE_REVOKE_CLIENT',
      clientId
    });
  }

  private async ensurePortReady(): Promise<'ready' | 'no_permission' | 'disconnected'> {
    if (!this.port) {
      const state = await this.syncPermissionAndConnect(true);
      if (!state.nativePermissionGranted) {
        return 'no_permission';
      }
    }
    return this.port ? 'ready' : 'disconnected';
  }

  private getExternalMcpRpcContext(): ExternalMcpRpcContext {
    return {
      ensurePortReady: () => this.ensurePortReady(),
      getLastError: () => this.runtimeState.lastError,
      sendRpc: (requestId, message, timeoutMs) =>
        this.sendRpc(requestId, message, timeoutMs),
      rpcTimeoutMs: this.deps.rpcTimeoutMs,
      externalMcpManager: this.externalMcpManager
    };
  }

  async pingCli(): Promise<Extract<HostToBridgeMessage, { type: 'CLI_PING_RESULT' }>> {
    const status = await this.ensurePortReady();
    if (status !== 'ready') {
      return {
        type: 'CLI_PING_RESULT',
        requestId: '',
        installed: false,
        latencyMs: 0,
        error:
          status === 'no_permission'
            ? getNativePermissionRequiredError()
            : this.runtimeState.lastError || getT()('runtime.background.bridge.hostNotConnected')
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
    this.cliRunManager.startRun({
      req,
      onEvent,
      hasPort: () => Boolean(this.port),
      getLastError: () => this.runtimeState.lastError,
      syncPermissionAndConnect: () => this.syncPermissionAndConnect(true),
      postToHost: (msg) => this.postToHost(msg)
    });
  }

  abortCliRun(runId: string): void {
    this.cliRunManager.abortRun(runId, Boolean(this.port), (msg) =>
      this.postToHost(msg)
    );
  }

  async pingExternalMcp(
    server: McpServerEntry
  ): Promise<Extract<HostToBridgeMessage, { type: 'EXTERNAL_MCP_PING_RESULT' }>> {
    return pingExternalMcpRpc(server, this.getExternalMcpRpcContext());
  }

  async listExternalMcpTools(
    servers: McpServerEntry[]
  ): Promise<Extract<HostToBridgeMessage, { type: 'EXTERNAL_MCP_TOOLS_RESULT' }>> {
    return listExternalMcpToolsRpc(servers, this.getExternalMcpRpcContext());
  }

  async callExternalMcpTool(
    server: McpServerEntry,
    toolName: string,
    args: Record<string, unknown>
  ): Promise<Extract<HostToBridgeMessage, { type: 'EXTERNAL_MCP_CALL_RESULT' }>> {
    return callExternalMcpToolRpc(
      server,
      toolName,
      args,
      this.getExternalMcpRpcContext()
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
    return this.externalMcpManager.getCachedToolsAsDefinitions({
      forceRefresh,
      loadMcpServers: this.deps.loadMcpServers,
      listExternalMcpTools: (servers) => this.listExternalMcpTools(servers)
    });
  }

  /**
   * 代理执行以 mcp__<serverId>__<toolName> 命名的外部 MCP 工具。
   */
  async executeNamespacedMcpTool(
    request: ToolExecutionRequest
  ): Promise<ToolExecutionResult> {
    if (!this.port) {
      return {
        ok: false,
        toolName: request.toolName,
        durationMs: 0,
        errorCode: 'NOT_IMPLEMENTED',
        error: getT()('runtime.background.bridge.mcpHostDisconnected')
      };
    }
    return this.externalMcpManager.executeNamespacedTool({
      request,
      loadMcpServers: this.deps.loadMcpServers,
      callExternalMcpTool: (server, toolName, args) =>
        this.callExternalMcpTool(server, toolName, args)
    });
  }

  getPendingMcpPermissions(): ExternalMcpPermissionItem[] {
    return this.mcpPermissionManager.getPending();
  }

  resolveMcpPermissionDecision(
    requestId: string,
    decision: PermissionDecision
  ): boolean {
    return this.mcpPermissionManager.resolveDecision(requestId, decision);
  }

  async handleNotificationClicked(notificationId: string): Promise<boolean> {
    return this.mcpPermissionManager.handleNotificationClicked(notificationId);
  }

  handleNotificationButtonClicked(
    notificationId: string,
    buttonIndex: number
  ): boolean {
    return this.mcpPermissionManager.handleNotificationButtonClicked(
      notificationId,
      buttonIndex
    );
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
        err instanceof Error ? err.message : getT()('runtime.background.bridge.sendFrameFailed')
      );
      return false;
    }
  }

  private sendRpc<T extends HostToBridgeMessage>(
    requestId: string,
    message: BridgeToHostMessage,
    timeoutMs = this.deps.rpcTimeoutMs
  ): Promise<T> {
    return this.rpcManager.send<T>({
      requestId,
      message,
      timeoutMs,
      postToHost: (msg) => this.postToHost(msg)
    });
  }

  private handleIncomingRaw(raw: unknown): void {
    routeIncomingBridgeMessage(raw, {
      chunkAssembler: this.chunkAssembler,
      pairingManager: this.pairingManager,
      rpcManager: this.rpcManager,
      cliRunManager: this.cliRunManager,
      mcpPermissionManager: this.mcpPermissionManager,
      nativePermissionGranted: () => this.nativePermissionGranted,
      getRuntimeState: () => this.runtimeState,
      setRuntimeState: (next) => {
        this.runtimeState = next;
      },
      resetReconnectAttempts: () => {
        this.reconnectAttempts = 0;
      },
      emitStateUpdate: () => this.emitStateUpdate(),
      openPairingTab: this.deps.openPairingTab,
      listTools: this.deps.listTools,
      executeTool: this.deps.executeTool,
      postToHost: (out) => this.postToHost(out)
    });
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
      manual ? undefined : getT()('runtime.background.bridge.hostDisconnected')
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
    this.pairingManager.clear();
    this.externalMcpManager.clear();

    const disconnectErr = new Error(reason || getT()('runtime.background.bridge.hostDisconnected'));
    this.rpcManager.rejectAll(disconnectErr);
    this.cliRunManager.clearOnDisconnect(reason);
    this.mcpPermissionManager.clearAll();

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
