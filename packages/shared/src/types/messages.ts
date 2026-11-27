import type {
  BridgeRuntimeState,
  CliStreamChunkEvent,
  ExternalMcpToolDescriptor
} from './bridge';
import type { ToolExecutionRequest } from './engine';
import type { McpServerEntry } from './mcp';

// 扩展内部跨上下文消息协议（Sidepanel <-> Service Worker <-> Content Script <-> Offscreen）
export type IndicatorPhase = 'working' | 'waiting_permission' | 'idle';

export interface CursorDemoStepPayload {
  action: 'move_to_input' | 'highlight_action' | 'click_ripple' | 'clear';
  label?: string;
}

export type ExtensionRuntimeMessage =
  | {
      type: 'VISUAL_INDICATOR_START';
      tabId?: number;
      statusText?: string;
    }
  | {
      type: 'VISUAL_INDICATOR_STOP';
      tabId?: number;
    }
  | {
      type: 'VISUAL_INDICATOR_STATE';
      tabId?: number;
      phase: IndicatorPhase;
      statusText: string;
    }
  | {
      type: 'CURSOR_DEMO_STEP';
      tabId?: number;
      payload: CursorDemoStepPayload;
    }
  | {
      type: 'VISUAL_CAPTURE_HIDE';
      tabId?: number;
    }
  | {
      type: 'VISUAL_CAPTURE_RESTORE';
      tabId?: number;
    }
  | {
      type: 'USER_STOP_AGENT';
      tabId?: number;
    }
  | {
      type: 'OPEN_OPTIONS_PAGE';
      tab?: string;
    }
  | {
      type: 'GET_ACTIVE_TAB';
    }
  | {
      type: 'OFFSCREEN_PING';
      timestamp: number;
    }
  | {
      type: 'ENGINE_LIST_TOOLS';
    }
  | {
      type: 'ENGINE_EXECUTE_TOOL';
      request: ToolExecutionRequest;
    }
  | {
      type: 'ENGINE_GET_STATUS';
    }
  | {
      type: 'ENGINE_DETACH_ALL';
    }
  | {
      type: 'BRIDGE_GET_STATUS';
    }
  | {
      type: 'BRIDGE_RECONNECT';
    }
  | {
      type: 'BRIDGE_UPDATE_CONFIG';
      wsPort: number;
      localServerEnabled: boolean;
    }
  | {
      type: 'BRIDGE_PAIRING_DECISION';
      requestId: string;
      approved: boolean;
    }
  | {
      type: 'BRIDGE_GET_PAIRING_INFO';
      requestId?: string;
    }
  | {
      type: 'BRIDGE_REVOKE_CLIENT';
      clientId: string;
    }
  | {
      type: 'BRIDGE_CLI_PING';
    }
  | {
      type: 'BRIDGE_EXTERNAL_MCP_PING';
      server: McpServerEntry;
    }
  | {
      type: 'BRIDGE_EXTERNAL_MCP_LIST_TOOLS';
      servers: McpServerEntry[];
    }
  | {
      type: 'BRIDGE_EXTERNAL_MCP_CALL_TOOL';
      server: McpServerEntry;
      toolName: string;
      args: Record<string, unknown>;
    }
  | {
      type: 'BRIDGE_STATE_BROADCAST';
      state: BridgeRuntimeState;
    };

// Sidepanel <-> Service Worker 长连接 Port 流式消息（本地 Gemini CLI 与实时桥接事件）
export const BRIDGE_CLI_PORT_NAME = 'gemini-cli-stream';

export type BridgeCliPortRequest =
  | {
      type: 'CLI_RUN_START';
      runId: string;
      modelId: string;
      prompt: string;
      systemPrompt?: string;
      cwd?: string;
    }
  | {
      type: 'CLI_RUN_ABORT';
      runId: string;
    };

export type BridgeCliPortResponse =
  | {
      type: 'CLI_STREAM_EVENT';
      event: CliStreamChunkEvent;
    }
  | {
      type: 'BRIDGE_STATE_EVENT';
      state: BridgeRuntimeState;
    }
  | {
      type: 'EXTERNAL_MCP_TOOLS_SYNC';
      tools: ExternalMcpToolDescriptor[];
    };

export interface ActiveTabInfo {
  tabId: number | null;
  url: string;
  domain: string;
  title: string;
  injectable: boolean;
}
