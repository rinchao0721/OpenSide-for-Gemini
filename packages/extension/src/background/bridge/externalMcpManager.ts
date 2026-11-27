import type {
  BrowserToolName,
  ExternalMcpToolDescriptor,
  HostToBridgeMessage,
  McpServerEntry,
  ToolDefinition,
  ToolExecutionRequest,
  ToolExecutionResult
} from '@gemini-chrome/shared';
import { EXTERNAL_TOOLS_CACHE_TTL_MS } from './bridgeDefaults';

export interface CachedExternalTool {
  descriptor: ExternalMcpToolDescriptor;
  server: McpServerEntry;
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

function toExternalToolDefinition(desc: ExternalMcpToolDescriptor): ToolDefinition {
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

function parseNamespacedToolName(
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

/**
 * 管理外部 MCP 工具定义缓存与命名空间工具代理执行。
 */
export class ExternalMcpManager {
  private readonly cache = new Map<string, CachedExternalTool>();
  private cacheAt = 0;

  refreshCache(servers: McpServerEntry[], tools: ExternalMcpToolDescriptor[]): void {
    const serverById = new Map(servers.map((srv) => [srv.id, srv]));
    this.cache.clear();
    for (const desc of tools) {
      const srv = serverById.get(desc.serverId);
      if (!srv) continue;
      this.cache.set(desc.namespacedName, { descriptor: desc, server: srv });
    }
    this.cacheAt = Date.now();
  }

  clear(): void {
    this.cache.clear();
    this.cacheAt = 0;
  }

  async getCachedToolsAsDefinitions(params: {
    forceRefresh: boolean;
    loadMcpServers: () => Promise<McpServerEntry[]>;
    listExternalMcpTools: (
      servers: McpServerEntry[]
    ) => Promise<Extract<HostToBridgeMessage, { type: 'EXTERNAL_MCP_TOOLS_RESULT' }>>;
  }): Promise<ToolDefinition[]> {
    const now = Date.now();
    if (
      !params.forceRefresh &&
      this.cache.size > 0 &&
      now - this.cacheAt < EXTERNAL_TOOLS_CACHE_TTL_MS
    ) {
      return Array.from(this.cache.values()).map((entry) =>
        toExternalToolDefinition(entry.descriptor)
      );
    }

    try {
      const servers = await params.loadMcpServers();
      const enabledServers = servers.filter((srv) => srv.enabled);
      if (enabledServers.length === 0) {
        this.cache.clear();
        return [];
      }

      const result = await params.listExternalMcpTools(enabledServers);
      return result.tools.map((desc) => toExternalToolDefinition(desc));
    } catch {
      return [];
    }
  }

  async executeNamespacedTool(params: {
    request: ToolExecutionRequest;
    loadMcpServers: () => Promise<McpServerEntry[]>;
    callExternalMcpTool: (
      server: McpServerEntry,
      toolName: string,
      args: Record<string, unknown>
    ) => Promise<Extract<HostToBridgeMessage, { type: 'EXTERNAL_MCP_CALL_RESULT' }>>;
  }): Promise<ToolExecutionResult> {
    const startedAt = Date.now();
    const { request } = params;
    const rawName = String(request.toolName);

    let cached = this.cache.get(rawName);
    if (!cached) {
      const servers = await params.loadMcpServers().catch(() => []);
      const enabledServers = servers.filter((s) => s.enabled);
      const parsed = parseNamespacedToolName(rawName, enabledServers);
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
      const callRes = await params.callExternalMcpTool(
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
}
