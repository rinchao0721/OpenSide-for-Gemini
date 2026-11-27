import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import {
  BRIDGE_DEFAULT_WS_PORT,
  type BridgeConnectedClient,
  type BridgePairingRequest,
  type ToolDefinition,
  type ToolExecutionResult
} from '@gemini-chrome/shared';

// WS 客户端 <-> 本地宿主通信协议
export type WsClientToHostMessage =
  | {
      type: 'hello';
      clientName: string;
      token?: string;
    }
  | {
      type: 'tools_list';
      id: string;
    }
  | {
      type: 'tools_call';
      id: string;
      toolName: string;
      args: Record<string, unknown>;
    }
  | {
      type: 'ping';
      id?: string;
    };

export type WsHostToClientMessage =
  | {
      type: 'auth_ok';
      clientId: string;
      clientName: string;
    }
  | {
      type: 'pairing_pending';
      requestId: string;
      pairCode: string;
    }
  | {
      type: 'pairing_approved';
      clientId: string;
      clientName: string;
      token: string;
    }
  | {
      type: 'pairing_rejected';
      requestId: string;
      reason: string;
    }
  | {
      type: 'revoked';
      reason: string;
    }
  | {
      type: 'tools_list_result';
      id: string;
      tools: ToolDefinition[];
      error?: string;
    }
  | {
      type: 'tools_call_result';
      id: string;
      result?: ToolExecutionResult;
      error?: string;
    }
  | {
      type: 'pong';
      id?: string;
    }
  | {
      type: 'error';
      id?: string;
      error: string;
    };

export interface WsBridgeToolCallPayload {
  requestId: string;
  clientId: string;
  clientName: string;
  toolName: string;
  args: Record<string, unknown>;
}

export interface WsBridgeServerCallbacks {
  onPairingRequest?: (pairing: BridgePairingRequest) => void;
  onToolListRequest?: (requestId: string) => void;
  onToolCallRequest?: (payload: WsBridgeToolCallPayload) => void;
  onStateChange?: () => void;
  onError?: (error: Error) => void;
}

export interface WsBridgeServerOptions {
  port?: number;
  pairingTimeoutMs?: number;
  rpcTimeoutMs?: number;
  callbacks?: WsBridgeServerCallbacks;
}

interface IssuedTokenRecord {
  clientId: string;
  clientName: string;
  issuedAt: number;
}

interface PendingPairingRecord {
  pairing: BridgePairingRequest;
  socket: WebSocket;
  timer: NodeJS.Timeout;
}

interface ActiveConnectionState {
  connectionId: string;
  socket: WebSocket;
  authenticated: boolean;
  clientId?: string;
  clientName?: string;
  connectedAt: number;
  lastSeenAt: number;
  pendingRequestId?: string;
}

interface PendingRpcRecord {
  requestId: string;
  wsRequestId: string;
  kind: 'tools_list' | 'tools_call';
  socket: WebSocket;
  timer: NodeJS.Timeout;
}

function generatePairCode(): string {
  const digits = crypto.randomInt(1000, 10000);
  return `GMC-${digits}`;
}

function isOriginHeaderPresent(req: IncomingMessage): boolean {
  return req.headers.origin !== undefined;
}

// 本地 127.0.0.1 WebSocket 桥接服务端（防 CSWSH、配对码审批、Token 鉴权与工具 RPC 转发）
export class WsBridgeServer {
  private server: WebSocketServer | null = null;
  private boundPort: number;
  private desiredPort: number;
  private enabled = false;
  private readonly pairingTimeoutMs: number;
  private readonly rpcTimeoutMs: number;
  private readonly callbacks: WsBridgeServerCallbacks;

  private readonly issuedTokens = new Map<string, IssuedTokenRecord>();
  private readonly connections = new Map<WebSocket, ActiveConnectionState>();
  private readonly pendingPairings = new Map<string, PendingPairingRecord>();
  private readonly pendingRpcs = new Map<string, PendingRpcRecord>();

  constructor(options: WsBridgeServerOptions = {}) {
    this.desiredPort = options.port ?? BRIDGE_DEFAULT_WS_PORT;
    this.boundPort = this.desiredPort;
    this.pairingTimeoutMs = options.pairingTimeoutMs ?? 120_000;
    this.rpcTimeoutMs = options.rpcTimeoutMs ?? 60_000;
    this.callbacks = options.callbacks ?? {};
  }

  get isListening(): boolean {
    return this.server !== null;
  }

  get port(): number {
    return this.boundPort;
  }

  getConnectedClients(): BridgeConnectedClient[] {
    const byClient = new Map<string, BridgeConnectedClient>();
    for (const conn of this.connections.values()) {
      if (!conn.authenticated || !conn.clientId || !conn.clientName) {
        continue;
      }
      const existing = byClient.get(conn.clientId);
      if (!existing) {
        byClient.set(conn.clientId, {
          clientId: conn.clientId,
          clientName: conn.clientName,
          connectedAt: conn.connectedAt,
          lastSeenAt: conn.lastSeenAt
        });
      } else {
        existing.connectedAt = Math.min(existing.connectedAt, conn.connectedAt);
        existing.lastSeenAt = Math.max(existing.lastSeenAt, conn.lastSeenAt);
      }
    }
    return Array.from(byClient.values());
  }

  getPendingPairings(): BridgePairingRequest[] {
    return Array.from(this.pendingPairings.values()).map((item) => item.pairing);
  }

  async start(port = this.desiredPort): Promise<number> {
    if (this.server && this.desiredPort === port) {
      return this.boundPort;
    }

    await this.stop();
    this.desiredPort = port;
    this.enabled = true;

    return new Promise<number>((resolve, reject) => {
      const wss = new WebSocketServer({
        host: '127.0.0.1',
        port,
        // 拒绝任何携带网页 Origin 头的握手请求，阻断跨站 WebSocket 劫持
        verifyClient: (info, done) => {
          if (isOriginHeaderPresent(info.req)) {
            done(false, 403, 'Forbidden: browser Origin header is not allowed');
            return;
          }
          done(true);
        }
      });

      const onStartupError = (err: Error) => {
        wss.removeListener('listening', onListening);
        this.server = null;
        this.enabled = false;
        this.callbacks.onError?.(err);
        reject(err);
      };

      const onListening = () => {
        wss.removeListener('error', onStartupError);
        const addr = wss.address();
        this.boundPort =
          typeof addr === 'object' && addr !== null ? addr.port : port;
        this.server = wss;
        this.attachServerHandlers(wss);
        this.callbacks.onStateChange?.();
        resolve(this.boundPort);
      };

      wss.once('error', onStartupError);
      wss.once('listening', onListening);
    });
  }

  async stop(): Promise<void> {
    this.enabled = false;

    for (const pending of this.pendingPairings.values()) {
      clearTimeout(pending.timer);
      this.safeSend(pending.socket, {
        type: 'pairing_rejected',
        requestId: pending.pairing.requestId,
        reason: '桥接服务已关闭'
      });
      pending.socket.close(1001, 'Server stopping');
    }
    this.pendingPairings.clear();

    for (const rpc of this.pendingRpcs.values()) {
      clearTimeout(rpc.timer);
    }
    this.pendingRpcs.clear();

    for (const conn of this.connections.values()) {
      conn.socket.close(1001, 'Server stopping');
    }
    this.connections.clear();

    const currentServer = this.server;
    this.server = null;

    if (!currentServer) {
      this.callbacks.onStateChange?.();
      return;
    }

    await new Promise<void>((resolve) => {
      currentServer.close(() => resolve());
    });
    this.callbacks.onStateChange?.();
  }

  async reconfigure(wsPort: number, enabled: boolean): Promise<void> {
    if (!enabled) {
      this.desiredPort = wsPort;
      this.boundPort = wsPort;
      await this.stop();
      return;
    }

    if (this.server && this.enabled && this.desiredPort === wsPort) {
      return;
    }

    await this.start(wsPort);
  }

  resolvePairing(requestId: string, approved: boolean): boolean {
    const pending = this.pendingPairings.get(requestId);
    if (!pending) {
      return false;
    }

    clearTimeout(pending.timer);
    this.pendingPairings.delete(requestId);

    const conn = this.connections.get(pending.socket);
    if (conn) {
      conn.pendingRequestId = undefined;
    }

    if (!approved) {
      this.safeSend(pending.socket, {
        type: 'pairing_rejected',
        requestId,
        reason: '用户在浏览器中拒绝了本次配对请求'
      });
      pending.socket.close(4003, 'Pairing rejected');
      this.callbacks.onStateChange?.();
      return true;
    }

    const token = crypto.randomBytes(24).toString('hex');
    const clientId = crypto.randomUUID();
    const clientName = pending.pairing.clientName;
    const now = Date.now();

    this.issuedTokens.set(token, {
      clientId,
      clientName,
      issuedAt: now
    });

    if (conn) {
      conn.authenticated = true;
      conn.clientId = clientId;
      conn.clientName = clientName;
      conn.lastSeenAt = now;
    }

    this.safeSend(pending.socket, {
      type: 'pairing_approved',
      clientId,
      clientName,
      token
    });
    this.callbacks.onStateChange?.();
    return true;
  }

  revokeClient(clientId: string): boolean {
    let found = false;

    for (const [token, record] of this.issuedTokens.entries()) {
      if (record.clientId === clientId) {
        this.issuedTokens.delete(token);
        found = true;
      }
    }

    for (const [socket, conn] of this.connections.entries()) {
      if (conn.clientId === clientId) {
        found = true;
        this.safeSend(socket, {
          type: 'revoked',
          reason: '客户端访问权限已被扩展撤销'
        });
        socket.close(4001, 'Client revoked');
        this.connections.delete(socket);
      }
    }

    if (found) {
      this.callbacks.onStateChange?.();
    }
    return found;
  }

  resolveToolList(
    requestId: string,
    tools: ToolDefinition[],
    error?: string
  ): boolean {
    const rpc = this.pendingRpcs.get(requestId);
    if (!rpc || rpc.kind !== 'tools_list') {
      return false;
    }
    clearTimeout(rpc.timer);
    this.pendingRpcs.delete(requestId);
    this.safeSend(rpc.socket, {
      type: 'tools_list_result',
      id: rpc.wsRequestId,
      tools,
      error
    });
    return true;
  }

  resolveToolCall(
    requestId: string,
    result?: ToolExecutionResult,
    error?: string
  ): boolean {
    const rpc = this.pendingRpcs.get(requestId);
    if (!rpc || rpc.kind !== 'tools_call') {
      return false;
    }
    clearTimeout(rpc.timer);
    this.pendingRpcs.delete(requestId);
    this.safeSend(rpc.socket, {
      type: 'tools_call_result',
      id: rpc.wsRequestId,
      result,
      error
    });
    return true;
  }

  private attachServerHandlers(wss: WebSocketServer): void {
    wss.on('error', (err) => {
      this.callbacks.onError?.(err);
    });

    wss.on('connection', (socket) => {
      const now = Date.now();
      const conn: ActiveConnectionState = {
        connectionId: crypto.randomUUID(),
        socket,
        authenticated: false,
        connectedAt: now,
        lastSeenAt: now
      };
      this.connections.set(socket, conn);

      socket.on('message', (data) => {
        this.handleRawMessage(socket, conn, data);
      });

      socket.on('close', () => {
        this.handleSocketClose(socket, conn);
      });

      socket.on('error', (err) => {
        this.callbacks.onError?.(err);
      });
    });
  }

  private handleRawMessage(
    socket: WebSocket,
    conn: ActiveConnectionState,
    rawData: unknown
  ): void {
    let parsed: unknown;
    try {
      const text =
        typeof rawData === 'string'
          ? rawData
          : Buffer.isBuffer(rawData)
            ? rawData.toString('utf8')
            : Array.isArray(rawData)
              ? Buffer.concat(rawData as Buffer[]).toString('utf8')
              : String(rawData);
      parsed = JSON.parse(text);
    } catch {
      this.safeSend(socket, { type: 'error', error: '无效的 JSON 消息' });
      return;
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      this.safeSend(socket, { type: 'error', error: '消息体必须为 JSON 对象' });
      return;
    }

    const rawObj = parsed as Record<string, unknown>;
    const msgId = typeof rawObj.id === 'string' ? rawObj.id : undefined;
    const msg = parsed as Partial<WsClientToHostMessage>;
    conn.lastSeenAt = Date.now();

    if (msg.type === 'ping') {
      this.safeSend(socket, { type: 'pong', id: msgId });
      return;
    }

    if (msg.type === 'hello') {
      this.handleHello(socket, conn, msg);
      return;
    }

    if (!conn.authenticated || !conn.clientId || !conn.clientName) {
      this.safeSend(socket, {
        type: 'error',
        id: msgId,
        error: '客户端尚未完成配对认证'
      });
      return;
    }

    if (msg.type === 'tools_list' && typeof msg.id === 'string') {
      this.enqueueToolListRpc(socket, msg.id);
      return;
    }

    if (
      msg.type === 'tools_call' &&
      typeof msg.id === 'string' &&
      typeof msg.toolName === 'string'
    ) {
      const args =
        msg.args && typeof msg.args === 'object' && !Array.isArray(msg.args)
          ? msg.args
          : {};
      this.enqueueToolCallRpc(socket, conn, msg.id, msg.toolName, args);
      return;
    }

    this.safeSend(socket, {
      type: 'error',
      id: msgId,
      error: `不支持的消息类型或缺少必要字段: ${String(msg.type)}`
    });
  }

  private handleHello(
    socket: WebSocket,
    conn: ActiveConnectionState,
    msg: Partial<Extract<WsClientToHostMessage, { type: 'hello' }>>
  ): void {
    const clientName =
      typeof msg.clientName === 'string' && msg.clientName.trim()
        ? msg.clientName.trim().slice(0, 80)
        : 'External MCP Client';

    if (typeof msg.token === 'string' && msg.token.trim()) {
      const tokenRecord = this.issuedTokens.get(msg.token.trim());
      if (tokenRecord) {
        conn.authenticated = true;
        conn.clientId = tokenRecord.clientId;
        conn.clientName = clientName || tokenRecord.clientName;
        conn.lastSeenAt = Date.now();
        this.safeSend(socket, {
          type: 'auth_ok',
          clientId: tokenRecord.clientId,
          clientName: conn.clientName
        });
        this.callbacks.onStateChange?.();
        return;
      }
    }

    if (conn.pendingRequestId && this.pendingPairings.has(conn.pendingRequestId)) {
      const existing = this.pendingPairings.get(conn.pendingRequestId)!;
      this.safeSend(socket, {
        type: 'pairing_pending',
        requestId: existing.pairing.requestId,
        pairCode: existing.pairing.pairCode
      });
      return;
    }

    const requestId = crypto.randomUUID();
    const pairCode = generatePairCode();
    const pairing: BridgePairingRequest = {
      requestId,
      clientName,
      pairCode,
      origin: `ws://127.0.0.1:${this.boundPort}`,
      createdAt: Date.now()
    };

    const timer = setTimeout(() => {
      this.resolvePairing(requestId, false);
    }, this.pairingTimeoutMs);
    timer.unref?.();

    conn.pendingRequestId = requestId;
    this.pendingPairings.set(requestId, {
      pairing,
      socket,
      timer
    });

    this.safeSend(socket, {
      type: 'pairing_pending',
      requestId,
      pairCode
    });
    this.callbacks.onPairingRequest?.(pairing);
    this.callbacks.onStateChange?.();
  }

  private enqueueToolListRpc(socket: WebSocket, wsRequestId: string): void {
    if (!this.callbacks.onToolListRequest) {
      this.safeSend(socket, {
        type: 'tools_list_result',
        id: wsRequestId,
        tools: [],
        error: '扩展工具列表处理器未就绪'
      });
      return;
    }

    const requestId = crypto.randomUUID();
    const timer = setTimeout(() => {
      this.resolveToolList(requestId, [], '获取浏览器工具列表超时');
    }, this.rpcTimeoutMs);
    timer.unref?.();

    this.pendingRpcs.set(requestId, {
      requestId,
      wsRequestId,
      kind: 'tools_list',
      socket,
      timer
    });

    this.callbacks.onToolListRequest(requestId);
  }

  private enqueueToolCallRpc(
    socket: WebSocket,
    conn: ActiveConnectionState,
    wsRequestId: string,
    toolName: string,
    args: Record<string, unknown>
  ): void {
    if (!this.callbacks.onToolCallRequest || !conn.clientId || !conn.clientName) {
      this.safeSend(socket, {
        type: 'tools_call_result',
        id: wsRequestId,
        error: '扩展工具执行处理器未就绪'
      });
      return;
    }

    const requestId = crypto.randomUUID();
    const timer = setTimeout(() => {
      this.resolveToolCall(requestId, undefined, `工具 ${toolName} 执行超时`);
    }, this.rpcTimeoutMs);
    timer.unref?.();

    this.pendingRpcs.set(requestId, {
      requestId,
      wsRequestId,
      kind: 'tools_call',
      socket,
      timer
    });

    this.callbacks.onToolCallRequest({
      requestId,
      clientId: conn.clientId,
      clientName: conn.clientName,
      toolName,
      args
    });
  }

  private handleSocketClose(socket: WebSocket, conn: ActiveConnectionState): void {
    const hadAuth = conn.authenticated;
    let hadPending = false;

    if (conn.pendingRequestId) {
      const pending = this.pendingPairings.get(conn.pendingRequestId);
      if (pending) {
        clearTimeout(pending.timer);
        this.pendingPairings.delete(conn.pendingRequestId);
        hadPending = true;
      }
    }

    for (const [reqId, rpc] of this.pendingRpcs.entries()) {
      if (rpc.socket === socket) {
        clearTimeout(rpc.timer);
        this.pendingRpcs.delete(reqId);
      }
    }

    this.connections.delete(socket);
    if (hadAuth || hadPending) {
      this.callbacks.onStateChange?.();
    }
  }

  private safeSend(socket: WebSocket, payload: WsHostToClientMessage): void {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(payload));
    }
  }
}
