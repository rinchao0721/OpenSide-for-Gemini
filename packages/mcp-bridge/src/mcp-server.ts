import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema
} from '@modelcontextprotocol/sdk/types.js';
import { WebSocket } from 'ws';
import {
  BRIDGE_DEFAULT_WS_PORT,
  type ToolDefinition,
  type ToolExecutionResult
} from '@gemini-chrome/shared';
import type {
  WsClientToHostMessage,
  WsHostToClientMessage
} from './wsBridgeServer';

export interface McpServerCliOptions {
  port: number;
  clientName: string;
  token?: string;
  group?: string;
}

export function parseMcpServerArgs(argv: string[]): McpServerCliOptions {
  let port = BRIDGE_DEFAULT_WS_PORT;
  let clientName = 'Gemini CLI';
  let token: string | undefined;
  let group: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--port' && next) {
      const parsedPort = Number.parseInt(next, 10);
      if (Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535) {
        port = parsedPort;
      }
      i += 1;
    } else if (arg === '--client-name' && next) {
      clientName = next.trim() || clientName;
      i += 1;
    } else if (arg === '--token' && next) {
      token = next.trim() || undefined;
      i += 1;
    } else if (arg === '--group' && next) {
      group = next.trim() || undefined;
      i += 1;
    }
  }

  return { port, clientName, token, group };
}

interface PendingWsRequest {
  resolve: (msg: WsHostToClientMessage) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

// 维护到 Chrome 本地宿主 ws://127.0.0.1:<port> 的客户端会话与 RPC 调用
class BridgeWsClient {
  private socket: WebSocket | null = null;
  private connectPromise: Promise<void> | null = null;
  private currentToken: string | undefined;
  private readonly pending = new Map<string, PendingWsRequest>();
  private readonly options: McpServerCliOptions;

  constructor(options: McpServerCliOptions) {
    this.options = options;
    this.currentToken = options.token;
  }

  async ensureConnected(): Promise<void> {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      return;
    }
    if (this.connectPromise) {
      return this.connectPromise;
    }

    this.connectPromise = this.connectInternal().finally(() => {
      this.connectPromise = null;
    });
    return this.connectPromise;
  }

  async listTools(): Promise<ToolDefinition[]> {
    await this.ensureConnected();
    const id = crypto.randomUUID();
    const reply = await this.sendRequest({ type: 'tools_list', id }, id, 30_000);
    if (reply.type !== 'tools_list_result') {
      throw new Error('收到非预期的 tools_list 响应');
    }
    if (reply.error) {
      throw new Error(reply.error);
    }
    return reply.tools;
  }

  async callTool(
    toolName: string,
    args: Record<string, unknown>
  ): Promise<ToolExecutionResult> {
    await this.ensureConnected();
    const id = crypto.randomUUID();
    const reply = await this.sendRequest(
      { type: 'tools_call', id, toolName, args },
      id,
      60_000
    );
    if (reply.type !== 'tools_call_result') {
      throw new Error('收到非预期的 tools_call 响应');
    }
    if (reply.error || !reply.result) {
      throw new Error(reply.error ?? `工具 ${toolName} 执行失败`);
    }
    return reply.result;
  }

  async close(): Promise<void> {
    for (const req of this.pending.values()) {
      clearTimeout(req.timer);
      req.reject(new Error('MCP 客户端已关闭'));
    }
    this.pending.clear();

    const sock = this.socket;
    this.socket = null;
    if (sock && sock.readyState !== WebSocket.CLOSED) {
      sock.close();
    }
  }

  private async connectInternal(): Promise<void> {
    const url = `ws://127.0.0.1:${this.options.port}`;
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(url);
      let settled = false;

      const fail = (err: Error) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
      };

      ws.once('open', () => {
        this.socket = ws;
        const helloMsg: WsClientToHostMessage = {
          type: 'hello',
          clientName: this.options.clientName,
          token: this.currentToken
        };
        ws.send(JSON.stringify(helloMsg));
      });

      ws.on('message', (data) => {
        let msg: WsHostToClientMessage;
        try {
          msg = JSON.parse(String(data)) as WsHostToClientMessage;
        } catch {
          return;
        }

        if (msg.type === 'auth_ok') {
          if (!settled) {
            settled = true;
            resolve();
          }
          return;
        }

        if (msg.type === 'pairing_pending') {
          console.error(
            `[gemini-chrome-mcp] 等待浏览器配对确认，请在扩展弹窗核对验证码: ${msg.pairCode}`
          );
          return;
        }

        if (msg.type === 'pairing_approved') {
          this.currentToken = msg.token;
          console.error('[gemini-chrome-mcp] 浏览器配对已批准，连接就绪');
          if (!settled) {
            settled = true;
            resolve();
          }
          return;
        }

        if (msg.type === 'pairing_rejected') {
          fail(new Error(msg.reason || '浏览器拒绝了配对请求'));
          ws.close();
          return;
        }

        if (msg.type === 'revoked') {
          this.currentToken = undefined;
          console.error(`[gemini-chrome-mcp] 会话权限已被撤销: ${msg.reason}`);
          ws.close();
          return;
        }

        if (
          (msg.type === 'tools_list_result' ||
            msg.type === 'tools_call_result' ||
            msg.type === 'error' ||
            msg.type === 'pong') &&
          msg.id
        ) {
          const pendingReq = this.pending.get(msg.id);
          if (pendingReq) {
            clearTimeout(pendingReq.timer);
            this.pending.delete(msg.id);
            if (msg.type === 'error') {
              pendingReq.reject(new Error(msg.error));
            } else {
              pendingReq.resolve(msg);
            }
          }
        }
      });

      ws.on('error', (err) => {
        fail(
          new Error(
            `无法连接本地浏览器桥接 ${url}（请确认 Chrome 扩展已打开且本地宿主已注册）: ${err.message}`
          )
        );
      });

      ws.on('close', () => {
        if (this.socket === ws) {
          this.socket = null;
        }
        for (const [reqId, req] of this.pending.entries()) {
          clearTimeout(req.timer);
          this.pending.delete(reqId);
          req.reject(new Error('与浏览器桥接宿主的连接已断开'));
        }
        fail(new Error('与浏览器桥接宿主的握手连接已关闭'));
      });
    });
  }

  private sendRequest(
    payload: WsClientToHostMessage,
    id: string,
    timeoutMs: number
  ): Promise<WsHostToClientMessage> {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('WebSocket 连接尚未就绪'));
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`桥接请求超时 (${timeoutMs}ms)`));
      }, timeoutMs);
      timer.unref?.();

      this.pending.set(id, { resolve, reject, timer });
      this.socket!.send(JSON.stringify(payload));
    });
  }
}

export async function runMcpServer(
  argv: string[] = process.argv.slice(2)
): Promise<void> {
  const options = parseMcpServerArgs(argv);
  const bridgeClient = new BridgeWsClient(options);

  const server = new Server(
    {
      name: 'gemini-chrome-mcp',
      version: '0.1.0'
    },
    {
      capabilities: {
        tools: {}
      }
    }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const tools = await bridgeClient.listTools();
    return {
      tools: tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema as unknown as Record<string, unknown>
      }))
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const toolName = request.params.name;
    const rawArgs = request.params.arguments;
    const args: Record<string, unknown> =
      rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)
        ? { ...rawArgs }
        : {};

    if (options.group && args.group === undefined) {
      args.group = options.group;
    }

    const result = await bridgeClient.callTool(toolName, args);
    const content: Array<
      | { type: 'text'; text: string }
      | { type: 'image'; data: string; mimeType: string }
    > = [];

    if (result.text) {
      content.push({ type: 'text', text: result.text });
    } else if (result.error) {
      content.push({ type: 'text', text: result.error });
    } else if (result.data !== undefined) {
      content.push({ type: 'text', text: JSON.stringify(result.data, null, 2) });
    } else {
      content.push({
        type: 'text',
        text: result.ok ? '执行成功' : '执行失败'
      });
    }

    if (result.imageBase64) {
      content.push({
        type: 'image',
        data: result.imageBase64,
        mimeType: result.imageMimeType ?? 'image/png'
      });
    }

    return {
      content,
      isError: !result.ok
    };
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);

  const shutdown = async () => {
    await bridgeClient.close();
    await server.close();
  };

  process.once('SIGINT', () => {
    void shutdown().finally(() => process.exit(0));
  });
  process.once('SIGTERM', () => {
    void shutdown().finally(() => process.exit(0));
  });
}

function isMainModule(): boolean {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  runMcpServer().catch((err) => {
    console.error('[gemini-chrome-mcp] 启动失败:', err);
    process.exit(1);
  });
}
