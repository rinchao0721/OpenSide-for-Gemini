import type { BrowserToolName, PermissionRequest } from './tools';

// JSON Schema 属性描述（兼容 Gemini functionDeclarations、OpenAI tools 与 MCP）
export interface JsonSchemaProperty {
  type?: 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array';
  description?: string;
  enum?: Array<string | number | boolean>;
  default?: unknown;
  items?: JsonSchemaProperty;
  minItems?: number;
  maxItems?: number;
  minimum?: number;
  maximum?: number;
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
}

export interface ToolJsonSchema {
  type: 'object';
  properties: Record<string, JsonSchemaProperty>;
  required?: string[];
}

export type ToolCategory =
  | 'perception'
  | 'interaction'
  | 'tabs'
  | 'debug'
  | 'workflow'
  | 'meta';

export type ToolRiskLevel = 'read' | 'interact' | 'high';

export interface ToolDefinition {
  name: BrowserToolName;
  description: string;
  inputSchema: ToolJsonSchema;
  category: ToolCategory;
  riskLevel: ToolRiskLevel;
}

export type ToolErrorCode =
  | 'INVALID_INPUT'
  | 'TAB_NOT_FOUND'
  | 'RESTRICTED_URL'
  | 'DOMAIN_BLOCKED'
  | 'PERMISSION_REQUIRED'
  | 'PERMISSION_DENIED'
  | 'CDP_ATTACH_FAILED'
  | 'CDP_COMMAND_FAILED'
  | 'NAVIGATION_RACE'
  | 'TIMEOUT'
  | 'ABORTED'
  | 'NOT_IMPLEMENTED'
  | 'UNKNOWN';

export interface ToolExecutionRequest {
  toolName: BrowserToolName;
  input: Record<string, unknown>;
  tabId?: number;
  sessionId: string;
  skipPermissionCheck?: boolean;
}

export interface ToolExecutionResult {
  ok: boolean;
  toolName: BrowserToolName;
  durationMs: number;
  tabId?: number;
  text?: string;
  data?: unknown;
  imageBase64?: string;
  imageMimeType?: 'image/png' | 'image/jpeg';
  errorCode?: ToolErrorCode;
  error?: string;
  blockedDomain?: string;
  permissionRequest?: PermissionRequest;
}

export interface AccessibilityTreeOptions {
  filter?: 'interactive' | 'all';
  maxDepth?: number;
  maxChars?: number;
  refId?: string;
  redactSensitive?: boolean;
}

export interface AccessibilityTreeResult {
  pageContent: string;
  viewport: {
    width: number;
    height: number;
    devicePixelRatio: number;
    scrollX: number;
    scrollY: number;
  };
  truncated: boolean;
  totalChars: number;
  refCount: number;
  fileInputRefs: string[];
}

export interface ConsoleLogEntry {
  timestamp: number;
  level: 'log' | 'info' | 'warn' | 'error' | 'debug' | 'exception';
  text: string;
  url?: string;
  lineNumber?: number;
}

export interface NetworkRequestEntry {
  requestId: string;
  url: string;
  method: string;
  resourceType?: string;
  status?: number;
  statusText?: string;
  failed?: boolean;
  errorText?: string;
  timestamp: number;
}

export interface ManagedTabInfo {
  tabId: number;
  windowId: number;
  title: string;
  url: string;
  active: boolean;
  groupId: number;
  blocked: boolean;
  injectable: boolean;
}

export interface EngineRuntimeStatus {
  offscreenAlive: boolean;
  lastHeartbeatAt: number | null;
  attachedTabIds: number[];
  managedGroupCount: number;
  registeredToolCount: number;
}
