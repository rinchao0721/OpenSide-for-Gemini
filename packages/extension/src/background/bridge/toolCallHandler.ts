import type {
  BridgeToHostMessage,
  BrowserToolName,
  ToolDefinition,
  ToolExecutionRequest,
  ToolExecutionResult
} from '@gemini-chrome/shared';
import { getT } from '../../i18n/runtimeLocale';
import type { McpPermissionManager } from './mcpPermissionManager';

export function handleBridgeToolListRequest(params: {
  requestId: string;
  listTools: () => ToolDefinition[];
  postToHost: (msg: BridgeToHostMessage) => boolean;
}): void {
  try {
    const tools = params.listTools();
    params.postToHost({
      type: 'BRIDGE_TOOL_LIST_RESPONSE',
      requestId: params.requestId,
      tools
    });
  } catch (err) {
    params.postToHost({
      type: 'BRIDGE_TOOL_LIST_RESPONSE',
      requestId: params.requestId,
      tools: [],
      error: err instanceof Error ? err.message : String(err)
    });
  }
}

export async function handleBridgeToolCallRequest(params: {
  msg: {
    requestId: string;
    clientId: string;
    clientName: string;
    toolName: string;
    args?: Record<string, unknown>;
  };
  executeTool: (req: ToolExecutionRequest) => Promise<ToolExecutionResult>;
  mcpPermissionManager: McpPermissionManager;
  postToHost: (msg: BridgeToHostMessage) => boolean;
}): Promise<void> {
  const { msg, executeTool, mcpPermissionManager, postToHost } = params;
  try {
    const initialResult = await executeTool({
      toolName: msg.toolName as BrowserToolName,
      input: msg.args ?? {},
      sessionId: `mcp-${msg.clientId}`
    });

    if (
      !initialResult.ok &&
      initialResult.errorCode === 'PERMISSION_REQUIRED' &&
      initialResult.permissionRequest
    ) {
      const decision = await mcpPermissionManager.waitForDecision(
        msg.requestId,
        msg.clientName,
        initialResult.permissionRequest
      );

      if (decision === 'deny') {
        postToHost({
          type: 'BRIDGE_TOOL_CALL_RESPONSE',
          requestId: msg.requestId,
          result: {
            ok: false,
            toolName: msg.toolName as BrowserToolName,
            durationMs: initialResult.durationMs,
            errorCode: 'PERMISSION_DENIED',
            error: getT()('runtime.background.bridge.permissionDeniedOrTimeout')
          }
        });
        return;
      }

      if (decision === 'allow_domain') {
        await mcpPermissionManager.addAllowedDomainToStorage(
          initialResult.permissionRequest.domain
        );
      }

      const retryResult = await executeTool({
        toolName: msg.toolName as BrowserToolName,
        input: msg.args ?? {},
        sessionId: `mcp-${msg.clientId}`,
        skipPermissionCheck: true
      });

      postToHost({
        type: 'BRIDGE_TOOL_CALL_RESPONSE',
        requestId: msg.requestId,
        result: retryResult
      });
      return;
    }

    postToHost({
      type: 'BRIDGE_TOOL_CALL_RESPONSE',
      requestId: msg.requestId,
      result: initialResult
    });
  } catch (err) {
    postToHost({
      type: 'BRIDGE_TOOL_CALL_RESPONSE',
      requestId: msg.requestId,
      error: err instanceof Error ? err.message : String(err)
    });
  }
}
