import type {
  BridgeRuntimeState,
  CliStreamChunkEvent,
  ExternalMcpToolDescriptor
} from './bridge';
import type { ToolExecutionRequest } from './engine';
import type { McpServerEntry } from './mcp';
import type { RecordedWorkflowStep, WorkflowRecordingState } from './security';
import type { PermissionDecision, PermissionRequest } from './tools';

export type NotificationTone = 'chime' | 'complete' | 'alert';

export interface ExternalMcpPermissionItem {
  requestId: string;
  clientName: string;
  permissionRequest: PermissionRequest;
  status: 'pending' | PermissionDecision;
}

export interface OffscreenGifFrameInput {
  timestamp: number;
  imageBase64: string;
  imageMimeType: 'image/png' | 'image/jpeg';
  label?: string;
}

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
      windowId?: number;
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
      pairCode?: string;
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
    }
  | {
      type: 'OFFSCREEN_PLAY_AUDIO';
      tone?: NotificationTone;
    }
  | {
      type: 'OFFSCREEN_ENCODE_GIF';
      frames: OffscreenGifFrameInput[];
      maxWidth?: number;
      defaultDelayMs?: number;
    }
  | {
      type: 'GIF_EXPORT_OPEN';
      sessionId?: string;
    }
  | {
      type: 'WORKFLOW_RECORD_START';
      tabId?: number;
    }
  | {
      type: 'WORKFLOW_RECORD_STOP';
    }
  | {
      type: 'WORKFLOW_RECORD_GET_STATUS';
    }
  | {
      type: 'WORKFLOW_RECORD_STEP_CAPTURED';
      step: RecordedWorkflowStep;
    }
  | {
      type: 'WORKFLOW_RECORD_STATE_BROADCAST';
      state: WorkflowRecordingState;
    }
  | {
      type: 'SCHEDULED_TASKS_SYNC';
    }
  | {
      type: 'SCHEDULED_TASK_RUN_NOW';
      taskId: string;
    }
  | {
      type: 'SCHEDULED_TASK_PREFILL';
      taskId: string;
      title: string;
      prompt: string;
    }
  | {
      type: 'TEST_NOTIFICATION_SOUND';
      tone?: NotificationTone;
    }
  | {
      type: 'MCP_PERMISSION_REQUEST';
      requestId: string;
      clientName: string;
      permissionRequest: PermissionRequest;
    }
  | {
      type: 'MCP_PERMISSION_RESOLVED';
      requestId: string;
      decision: PermissionDecision;
    }
  | {
      type: 'MCP_PERMISSION_DECISION';
      requestId: string;
      decision: PermissionDecision;
    }
  | {
      type: 'GET_PENDING_MCP_PERMISSIONS';
    }
  | {
      type: 'TAB_GROUP_ENSURE_FOR_ACTIVE_TAB';
      sessionId: string;
      title?: string;
      tabId?: number;
    }
  | {
      type: 'TAB_GROUP_REMOVED_EVENT';
      groupId: number;
      sessionId?: string | null;
    }
  | {
      type: 'SIDEPANEL_TRIGGERED';
      windowId?: number;
    };

export const SESSIONS_STORAGE_KEY = 'openside_sessions_v1';
export const EXTENSION_GROUP_IDS_SESSION_KEY = 'openside_extension_group_ids_v1';
export const SIDEPANEL_LIFECYCLE_PORT_NAME = 'openside-sidepanel-lifecycle';

export type SidepanelLifecyclePortMessage =
  | {
      type: 'SIDEPANEL_RUN_STARTED';
      sessionId: string;
      tabIds: number[];
      groupId?: number;
    }
  | {
      type: 'SIDEPANEL_RUN_ENDED';
      sessionId: string;
    }
  | {
      type: 'SIDEPANEL_TRACK_TAB';
      sessionId: string;
      tabId: number;
    }
  | {
      type: 'SIDEPANEL_BIND_WINDOW';
      windowId: number;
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
  windowId?: number;
  groupId?: number;
  isExtensionGroup?: boolean;
  boundSessionId?: string | null;
}
