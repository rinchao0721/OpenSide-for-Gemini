import type {
  AgentConfig,
  BrowserToolName,
  SecurityConfig,
  ToolDefinition,
  ToolExecutionResult
} from '@gemini-chrome/shared';

export interface ToolExecutionContext {
  sessionId: string;
  tabId?: number;
  signal: AbortSignal;
  security: SecurityConfig;
  agentConfig: AgentConfig;
  executeSubTool: (
    toolName: BrowserToolName,
    input: Record<string, unknown>,
    overrideTabId?: number
  ) => Promise<ToolExecutionResult>;
}

export interface ToolOutputPayload {
  tabId?: number;
  text?: string;
  data?: unknown;
  imageBase64?: string;
  imageMimeType?: 'image/png' | 'image/jpeg';
}

export interface RegisteredTool {
  definition: ToolDefinition;
  requiresTab: boolean;
  execute: (
    input: Record<string, unknown>,
    ctx: ToolExecutionContext
  ) => Promise<ToolOutputPayload>;
}

export function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new Error('__ENGINE_ABORTED__');
  }
}
