import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import {
  getDefaultEnvironment,
  StdioClientTransport
} from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type {
  ExternalMcpToolDescriptor,
  McpServerEntry
} from '@gemini-chrome/shared';

export interface ExternalMcpPingResult {
  ok: boolean;
  latencyMs: number;
  toolCount: number;
  toolNames?: string[];
  error?: string;
}

export interface ExternalMcpListToolsResult {
  ok: boolean;
  tools: ExternalMcpToolDescriptor[];
  errors?: Record<string, string>;
}

export interface ExternalMcpCallToolResult {
  ok: boolean;
  text?: string;
  imageBase64?: string;
  imageMimeType?: string;
  error?: string;
}

function sanitizeServerId(serverId: string): string {
  const cleaned = serverId.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  return cleaned || 'server';
}

export function buildNamespacedMcpToolName(
  serverId: string,
  toolName: string
): string {
  return `mcp__${sanitizeServerId(serverId)}__${toolName}`;
}

interface ConnectedClientHandle {
  client: Client;
  transport: Transport;
  getStderr: () => string;
}

// 外部 MCP 服务器客户端管理器（支持 stdio 与 streamable-http 真实测活、发现与调用）
export class ExternalMcpManager {
  private readonly activeClients = new Set<ConnectedClientHandle>();
  private readonly connectTimeoutMs: number;

  constructor(options: { connectTimeoutMs?: number } = {}) {
    this.connectTimeoutMs = options.connectTimeoutMs ?? 15_000;
  }

  async pingServer(server: McpServerEntry): Promise<ExternalMcpPingResult> {
    const startedAt = Date.now();
    let handle: ConnectedClientHandle | null = null;
    try {
      handle = await this.connectServer(server);
      const result = await handle.client.listTools(undefined, {
        timeout: this.connectTimeoutMs
      });
      const toolNames = result.tools.map((tool) => tool.name);
      return {
        ok: true,
        latencyMs: Date.now() - startedAt,
        toolCount: toolNames.length,
        toolNames
      };
    } catch (err) {
      const stderrDetail = handle?.getStderr().trim();
      const baseMsg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        latencyMs: Date.now() - startedAt,
        toolCount: 0,
        error: stderrDetail ? `${baseMsg} (${stderrDetail})` : baseMsg
      };
    } finally {
      if (handle) {
        await this.closeHandle(handle);
      }
    }
  }

  async listTools(servers: McpServerEntry[]): Promise<ExternalMcpListToolsResult> {
    const enabledServers = servers.filter((srv) => srv.enabled);
    const tools: ExternalMcpToolDescriptor[] = [];
    const errors: Record<string, string> = {};

    await Promise.all(
      enabledServers.map(async (server) => {
        let handle: ConnectedClientHandle | null = null;
        try {
          handle = await this.connectServer(server);
          const response = await handle.client.listTools(undefined, {
            timeout: this.connectTimeoutMs
          });
          for (const tool of response.tools) {
            tools.push({
              serverId: server.id,
              serverName: server.name || server.id,
              toolName: tool.name,
              namespacedName: buildNamespacedMcpToolName(server.id, tool.name),
              description: tool.description ?? '',
              inputSchema: tool.inputSchema as Record<string, unknown>
            });
          }
        } catch (err) {
          const stderrDetail = handle?.getStderr().trim();
          const baseMsg = err instanceof Error ? err.message : String(err);
          errors[server.id] = stderrDetail ? `${baseMsg} (${stderrDetail})` : baseMsg;
        } finally {
          if (handle) {
            await this.closeHandle(handle);
          }
        }
      })
    );

    const hasErrors = Object.keys(errors).length > 0;
    return {
      ok: tools.length > 0 || !hasErrors,
      tools,
      errors: hasErrors ? errors : undefined
    };
  }

  async callTool(
    server: McpServerEntry,
    toolName: string,
    args: Record<string, unknown>
  ): Promise<ExternalMcpCallToolResult> {
    let handle: ConnectedClientHandle | null = null;
    try {
      handle = await this.connectServer(server);
      const response = await handle.client.callTool(
        { name: toolName, arguments: args },
        undefined,
        { timeout: Math.max(this.connectTimeoutMs, 60_000) }
      );

      if ('toolResult' in response) {
        return {
          ok: true,
          text:
            typeof response.toolResult === 'string'
              ? response.toolResult
              : JSON.stringify(response.toolResult)
        };
      }

      const textChunks: string[] = [];
      let imageBase64: string | undefined;
      let imageMimeType: string | undefined;

      for (const item of response.content) {
        if (item.type === 'text') {
          textChunks.push(item.text);
        } else if (item.type === 'image' && !imageBase64) {
          imageBase64 = item.data;
          imageMimeType = item.mimeType;
        } else if (item.type === 'resource') {
          if ('text' in item.resource && typeof item.resource.text === 'string') {
            textChunks.push(item.resource.text);
          }
        }
      }

      const joinedText = textChunks.join('\n').trim() || undefined;
      if (response.isError) {
        return {
          ok: false,
          text: joinedText,
          error: joinedText ?? `外部工具 ${toolName} 返回错误`
        };
      }

      return {
        ok: true,
        text: joinedText,
        imageBase64,
        imageMimeType
      };
    } catch (err) {
      const stderrDetail = handle?.getStderr().trim();
      const baseMsg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        error: stderrDetail ? `${baseMsg} (${stderrDetail})` : baseMsg
      };
    } finally {
      if (handle) {
        await this.closeHandle(handle);
      }
    }
  }

  async closeAll(): Promise<void> {
    const handles = Array.from(this.activeClients);
    await Promise.all(handles.map((handle) => this.closeHandle(handle)));
  }

  private async connectServer(
    server: McpServerEntry
  ): Promise<ConnectedClientHandle> {
    let stderrText = '';
    let transport: Transport;

    if (server.transport === 'stdio') {
      if (!server.command?.trim()) {
        throw new Error(`stdio 服务器 "${server.name || server.id}" 缺少 command`);
      }
      // 合并默认安全环境变量，防止传入自定义 env 后丢失 PATH 导致找不到命令
      const mergedEnv = server.env
        ? { ...getDefaultEnvironment(), ...server.env }
        : undefined;
      const stdioTransport = new StdioClientTransport({
        command: server.command.trim(),
        args: server.args ?? [],
        env: mergedEnv,
        stderr: 'pipe'
      });
      stdioTransport.stderr?.on('data', (chunk: Buffer) => {
        if (stderrText.length < 4096) {
          stderrText += chunk.toString('utf8');
        }
      });
      transport = stdioTransport;
    } else if (server.transport === 'streamable-http' || server.transport === 'sse') {
      if (!server.url?.trim()) {
        throw new Error(`远程服务器 "${server.name || server.id}" 缺少 url`);
      }
      const targetUrl = new URL(server.url.trim());
      transport = new StreamableHTTPClientTransport(targetUrl);
    } else {
      throw new Error(`不支持的 MCP 传输协议: ${String(server.transport)}`);
    }

    const client = new Client(
      { name: 'gemini-for-chrome-host', version: '0.1.0' },
      { capabilities: {} }
    );

    const handle: ConnectedClientHandle = {
      client,
      transport,
      getStderr: () => stderrText
    };
    this.activeClients.add(handle);

    try {
      await client.connect(transport, { timeout: this.connectTimeoutMs });
      return handle;
    } catch (err) {
      await this.closeHandle(handle);
      throw err;
    }
  }

  private async closeHandle(handle: ConnectedClientHandle): Promise<void> {
    this.activeClients.delete(handle);
    try {
      await handle.client.close();
    } catch {
      try {
        await handle.transport.close();
      } catch {
        // 忽略关闭阶段残余错误
      }
    }
  }
}
