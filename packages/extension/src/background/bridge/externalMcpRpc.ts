import type {
  BridgeToHostMessage,
  HostToBridgeMessage,
  McpServerEntry
} from '@gemini-chrome/shared';
import { getT } from '../../i18n/runtimeLocale';
import {
  EXTERNAL_TOOL_CALL_TIMEOUT_MS,
  getNativePermissionRequiredError
} from './bridgeDefaults';
import { generateUniqueId } from './chunkAssembler';
import type { ExternalMcpManager } from './externalMcpManager';

export interface ExternalMcpRpcContext {
  ensurePortReady: () => Promise<'ready' | 'no_permission' | 'disconnected'>;
  getLastError: () => string | undefined;
  sendRpc: <T extends HostToBridgeMessage>(
    requestId: string,
    message: BridgeToHostMessage,
    timeoutMs?: number
  ) => Promise<T>;
  rpcTimeoutMs: number;
  externalMcpManager: ExternalMcpManager;
}

export async function pingExternalMcpRpc(
  server: McpServerEntry,
  ctx: ExternalMcpRpcContext
): Promise<Extract<HostToBridgeMessage, { type: 'EXTERNAL_MCP_PING_RESULT' }>> {
  const status = await ctx.ensurePortReady();
  if (status !== 'ready') {
    return {
      type: 'EXTERNAL_MCP_PING_RESULT',
      requestId: '',
      ok: false,
      latencyMs: 0,
      toolCount: 0,
      error:
        status === 'no_permission'
          ? getNativePermissionRequiredError()
          : ctx.getLastError() || getT()('runtime.background.bridge.mcpBridgeOffline')
    };
  }

  const requestId = generateUniqueId('mcp-ping');
  return ctx.sendRpc(requestId, {
    type: 'EXTERNAL_MCP_PING',
    requestId,
    server
  });
}

export async function listExternalMcpToolsRpc(
  servers: McpServerEntry[],
  ctx: ExternalMcpRpcContext
): Promise<Extract<HostToBridgeMessage, { type: 'EXTERNAL_MCP_TOOLS_RESULT' }>> {
  const status = await ctx.ensurePortReady();
  if (status !== 'ready') {
    return {
      type: 'EXTERNAL_MCP_TOOLS_RESULT',
      requestId: '',
      ok: false,
      tools: [],
      errors:
        status === 'no_permission'
          ? { permission: getNativePermissionRequiredError() }
          : { bridge: ctx.getLastError() || getT()('runtime.background.bridge.mcpBridgeOffline') }
    };
  }

  const requestId = generateUniqueId('mcp-list');
  const res = await ctx.sendRpc<
    Extract<HostToBridgeMessage, { type: 'EXTERNAL_MCP_TOOLS_RESULT' }>
  >(requestId, {
    type: 'EXTERNAL_MCP_LIST_TOOLS',
    requestId,
    servers
  });
  ctx.externalMcpManager.refreshCache(servers, res.tools);
  return res;
}

export async function callExternalMcpToolRpc(
  server: McpServerEntry,
  toolName: string,
  args: Record<string, unknown>,
  ctx: ExternalMcpRpcContext
): Promise<Extract<HostToBridgeMessage, { type: 'EXTERNAL_MCP_CALL_RESULT' }>> {
  const status = await ctx.ensurePortReady();
  if (status !== 'ready') {
    return {
      type: 'EXTERNAL_MCP_CALL_RESULT',
      requestId: '',
      ok: false,
      error:
        status === 'no_permission'
          ? getNativePermissionRequiredError()
          : ctx.getLastError() || getT()('runtime.background.bridge.mcpBridgeOffline')
    };
  }

  const requestId = generateUniqueId('mcp-call');
  return ctx.sendRpc(
    requestId,
    {
      type: 'EXTERNAL_MCP_CALL_TOOL',
      requestId,
      server,
      toolName,
      args
    },
    Math.max(ctx.rpcTimeoutMs, EXTERNAL_TOOL_CALL_TIMEOUT_MS)
  );
}
