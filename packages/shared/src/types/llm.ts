import type { ToolDefinition, ToolExecutionResult } from './engine';
import type { ModelDescriptor, ProviderConfig } from './provider';
import type {
  BrowserToolName,
  PermissionDecision,
  PermissionRequest,
  PlanApprovalState,
  PlanStep,
  ToolCallRecord
} from './tools';

export type LlmRole = 'system' | 'user' | 'assistant' | 'tool';

export interface LlmToolCall {
  id: string;
  name: BrowserToolName;
  args: Record<string, unknown>;
  thoughtSignature?: string;
}

export type LlmContentPart =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | {
      type: 'image';
      mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
      dataBase64: string;
    }
  | { type: 'tool_call'; call: LlmToolCall }
  | {
      type: 'tool_result';
      toolCallId: string;
      toolName: BrowserToolName;
      ok: boolean;
      text: string;
      imageBase64?: string;
      imageMimeType?: 'image/png' | 'image/jpeg';
    };

export interface LlmMessage {
  role: LlmRole;
  parts: LlmContentPart[];
}

export interface LlmUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export type LlmStopReason = 'end_turn' | 'tool_use' | 'max_tokens' | 'aborted';

export type LlmStreamEvent =
  | { type: 'thinking_delta'; text: string }
  | { type: 'text_delta'; text: string }
  | { type: 'tool_call'; call: LlmToolCall }
  | { type: 'usage'; usage: LlmUsage }
  | { type: 'done'; stopReason: LlmStopReason };

export interface LlmCompletionRequest {
  provider: ProviderConfig;
  modelId: string;
  systemPrompt?: string;
  messages: LlmMessage[];
  tools?: ToolDefinition[];
  sessionId?: string;
  webConversationId?: string;
  onEphemeralTabCreated?: (tabId: number) => void;
  temperature?: number;
  maxOutputTokens?: number;
  // 兼容旧测试字段；优先使用 extraParams 与 reasoningParams
  thinkingLevel?: string;
  extraParams?: Record<string, unknown>;
  reasoningParams?: Record<string, unknown>;
  signal?: AbortSignal;
}

export interface LlmCompletionResponse {
  text: string;
  thinking?: string;
  toolCalls: LlmToolCall[];
  usage?: LlmUsage;
  stopReason: LlmStopReason;
  webConversationId?: string;
}

export interface ProviderPingResult {
  ok: boolean;
  latencyMs: number;
  statusCode?: number;
  error?: string;
  message?: string;
}

export interface ProviderFetchModelsResult {
  ok: boolean;
  models: ModelDescriptor[];
  latencyMs: number;
  error?: string;
}

// 多轮 Agent 运行回调（供 Sidepanel 流式消息、计划审批与权限拦截绑定）
export interface AgentRunCallbacks {
  onThinkingDelta?: (delta: string, fullText: string) => void;
  onTextDelta?: (delta: string, fullText: string) => void;
  onPlanUpdate?: (steps: PlanStep[], state: PlanApprovalState) => void;
  onPlanApproval?: (steps: PlanStep[]) => Promise<{
    decision: 'approved' | 'rejected';
    feedback?: string;
  }>;
  onToolCallStart?: (record: ToolCallRecord, call: LlmToolCall) => void;
  onToolCallUpdate?: (
    record: ToolCallRecord,
    result: ToolExecutionResult
  ) => void;
  onPermissionRequest?: (
    request: PermissionRequest,
    toolCall: LlmToolCall
  ) => Promise<PermissionDecision>;
  // 步数变更回调，maxSteps 为 0 表示不限制
  onStepChange?: (stepIndex: number, maxSteps: number) => void;
  onWebConversationId?: (conversationId: string) => void;
  onEphemeralTabCreated?: (tabId: number) => void;
  onError?: (error: string) => void;
}

export interface AgentRunResult {
  ok: boolean;
  stopReason: LlmStopReason | 'max_steps' | 'error';
  finalText: string;
  thinking?: string;
  stepsUsed: number;
  totalUsage: LlmUsage;
  error?: string;
}
