import type { ToolDefinition, ToolExecutionResult } from './engine';
import type { McpServerEntry } from './mcp';

// Native Messaging 宿主标识与默认传输参数
export const BRIDGE_HOST_NAME = 'com.gemini_chrome.browser_bridge';
export const BRIDGE_DEFAULT_WS_PORT = 39412;
export const BRIDGE_CHUNK_THRESHOLD_BYTES = 700 * 1024;

// Native Messaging 大载荷分片帧（规避 Chrome 单条消息 1 MiB 限制）
export interface BridgeChunkFrame {
  kind: 'bridge_chunk';
  chunkGroupId: string;
  index: number;
  total: number;
  payload: string;
}

// 已配对并通过鉴权的外部 WS 客户端会话
export interface BridgeConnectedClient {
  clientId: string;
  clientName: string;
  connectedAt: number;
  lastSeenAt: number;
}

// 待用户在扩展页面确认的配对请求
export interface BridgePairingRequest {
  requestId: string;
  clientName: string;
  pairCode: string;
  origin: string;
  createdAt: number;
}

// 宿主向扩展实时同步的运行态快照
export interface BridgeRuntimeState {
  nativePermissionGranted?: boolean;
  nativeMessagingReady: boolean;
  hostVersion: string;
  wsListening: boolean;
  wsPort: number;
  connectedClients: BridgeConnectedClient[];
  pendingPairings: BridgePairingRequest[];
  cliInstalled: boolean;
  cliVersion?: string;
  lastError?: string;
}

// 本地 Gemini CLI 流式执行事件
export interface CliStreamChunkEvent {
  runId: string;
  kind: 'init' | 'text_delta' | 'thinking_delta' | 'done' | 'error';
  text?: string;
  sessionId?: string;
  modelId?: string;
  error?: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
}

// 外部 MCP 服务器暴露给扩展智能体的规范化工具描述
export interface ExternalMcpToolDescriptor {
  serverId: string;
  serverName: string;
  toolName: string;
  namespacedName: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

// 扩展 Service Worker -> Native Messaging Host 消息契约
export type BridgeToHostMessage =
  | {
      type: 'BRIDGE_HELLO';
      extensionId?: string;
      extensionVersion?: string;
    }
  | {
      type: 'BRIDGE_CONFIGURE';
      wsPort: number;
      localServerEnabled: boolean;
    }
  | {
      type: 'BRIDGE_GET_STATE';
    }
  | {
      type: 'BRIDGE_PAIRING_DECISION';
      requestId: string;
      approved: boolean;
    }
  | {
      type: 'BRIDGE_REVOKE_CLIENT';
      clientId: string;
    }
  | {
      type: 'BRIDGE_TOOL_LIST_RESPONSE';
      requestId: string;
      tools: ToolDefinition[];
      error?: string;
    }
  | {
      type: 'BRIDGE_TOOL_CALL_RESPONSE';
      requestId: string;
      result?: ToolExecutionResult;
      error?: string;
    }
  | {
      type: 'CLI_PING';
      requestId: string;
    }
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
    }
  | {
      type: 'EXTERNAL_MCP_PING';
      requestId: string;
      server: McpServerEntry;
    }
  | {
      type: 'EXTERNAL_MCP_LIST_TOOLS';
      requestId: string;
      servers: McpServerEntry[];
    }
  | {
      type: 'EXTERNAL_MCP_CALL_TOOL';
      requestId: string;
      server: McpServerEntry;
      toolName: string;
      args: Record<string, unknown>;
    };

// Native Messaging Host -> 扩展 Service Worker 消息契约
export type HostToBridgeMessage =
  | {
      type: 'BRIDGE_STATE_EVENT';
      state: BridgeRuntimeState;
    }
  | {
      type: 'BRIDGE_PAIRING_REQUEST';
      pairing: BridgePairingRequest;
    }
  | {
      type: 'BRIDGE_TOOL_LIST_REQUEST';
      requestId: string;
    }
  | {
      type: 'BRIDGE_TOOL_CALL_REQUEST';
      requestId: string;
      clientId: string;
      clientName: string;
      toolName: string;
      args: Record<string, unknown>;
    }
  | {
      type: 'CLI_PING_RESULT';
      requestId: string;
      installed: boolean;
      version?: string;
      cliPath?: string;
      latencyMs: number;
      error?: string;
    }
  | {
      type: 'CLI_STREAM_EVENT';
      event: CliStreamChunkEvent;
    }
  | {
      type: 'EXTERNAL_MCP_PING_RESULT';
      requestId: string;
      ok: boolean;
      latencyMs: number;
      toolCount: number;
      toolNames?: string[];
      error?: string;
    }
  | {
      type: 'EXTERNAL_MCP_TOOLS_RESULT';
      requestId: string;
      ok: boolean;
      tools: ExternalMcpToolDescriptor[];
      errors?: Record<string, string>;
    }
  | {
      type: 'EXTERNAL_MCP_CALL_RESULT';
      requestId: string;
      ok: boolean;
      text?: string;
      imageBase64?: string;
      imageMimeType?: string;
      error?: string;
    };
