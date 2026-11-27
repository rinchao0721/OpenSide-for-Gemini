import type {
  BridgePairingRequest,
  BridgeRuntimeState,
  BridgeToHostMessage,
  HostToBridgeMessage,
  ToolDefinition,
  ToolExecutionRequest,
  ToolExecutionResult
} from '@gemini-chrome/shared';
import type { BridgeChunkAssembler } from './chunkAssembler';
import type { CliRunManager } from './cliRunManager';
import type { McpPermissionManager } from './mcpPermissionManager';
import type { BridgePairingManager } from './pairingManager';
import type { BridgeRpcManager } from './rpcManager';
import {
  handleBridgeToolCallRequest,
  handleBridgeToolListRequest
} from './toolCallHandler';

export interface InboundRouterContext {
  chunkAssembler: BridgeChunkAssembler;
  pairingManager: BridgePairingManager;
  rpcManager: BridgeRpcManager;
  cliRunManager: CliRunManager;
  mcpPermissionManager: McpPermissionManager;
  nativePermissionGranted: () => boolean;
  getRuntimeState: () => BridgeRuntimeState;
  setRuntimeState: (next: BridgeRuntimeState) => void;
  resetReconnectAttempts: () => void;
  emitStateUpdate: () => void;
  openPairingTab: (pairing: BridgePairingRequest) => Promise<void>;
  listTools: () => ToolDefinition[];
  executeTool: (req: ToolExecutionRequest) => Promise<ToolExecutionResult>;
  postToHost: (msg: BridgeToHostMessage) => boolean;
}

export function routeIncomingBridgeMessage(
  raw: unknown,
  ctx: InboundRouterContext
): void {
  let assembled: unknown | null;
  try {
    assembled = ctx.chunkAssembler.process(raw);
  } catch (err) {
    ctx.setRuntimeState({
      ...ctx.getRuntimeState(),
      lastError: err instanceof Error ? err.message : String(err)
    });
    ctx.emitStateUpdate();
    return;
  }

  if (assembled === null) {
    return;
  }
  if (!assembled || typeof assembled !== 'object' || Array.isArray(assembled)) {
    return;
  }

  ctx.resetReconnectAttempts();
  const msg = assembled as HostToBridgeMessage;

  switch (msg.type) {
    case 'BRIDGE_STATE_EVENT': {
      const nextState: BridgeRuntimeState = {
        ...msg.state,
        nativePermissionGranted:
          msg.state.nativePermissionGranted ?? ctx.nativePermissionGranted(),
        connectedClients: [...(msg.state.connectedClients ?? [])],
        pendingPairings: [...(msg.state.pendingPairings ?? [])]
      };
      ctx.setRuntimeState(nextState);
      ctx.pairingManager.syncFromState(nextState.pendingPairings);
      ctx.emitStateUpdate();
      break;
    }

    case 'BRIDGE_PAIRING_REQUEST': {
      const { alreadyPending } = ctx.pairingManager.registerIncomingRequest(
        msg.pairing
      );
      const current = ctx.getRuntimeState();
      if (!current.pendingPairings.some((item) => item.requestId === msg.pairing.requestId)) {
        ctx.setRuntimeState({
          ...current,
          pendingPairings: [...current.pendingPairings, msg.pairing]
        });
        ctx.emitStateUpdate();
      }
      if (!alreadyPending) {
        void ctx.openPairingTab(msg.pairing).catch(() => {});
      }
      break;
    }

    case 'BRIDGE_TOOL_LIST_REQUEST': {
      handleBridgeToolListRequest({
        requestId: msg.requestId,
        listTools: ctx.listTools,
        postToHost: ctx.postToHost
      });
      break;
    }

    case 'BRIDGE_TOOL_CALL_REQUEST': {
      void handleBridgeToolCallRequest({
        msg,
        executeTool: ctx.executeTool,
        mcpPermissionManager: ctx.mcpPermissionManager,
        postToHost: ctx.postToHost
      });
      break;
    }

    case 'CLI_PING_RESULT':
    case 'EXTERNAL_MCP_PING_RESULT':
    case 'EXTERNAL_MCP_TOOLS_RESULT':
    case 'EXTERNAL_MCP_CALL_RESULT': {
      ctx.rpcManager.resolve(msg.requestId, msg);
      break;
    }

    case 'CLI_STREAM_EVENT': {
      ctx.cliRunManager.handleStreamEvent(msg.event);
      break;
    }
  }
}
