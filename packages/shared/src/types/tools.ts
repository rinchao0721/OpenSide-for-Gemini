// 22+ 浏览器自动化工具名称契约
export type BrowserToolName =
  | 'computer'
  | 'file_upload'
  | 'find'
  | 'form_input'
  | 'get_page_text'
  | 'gif_creator'
  | 'javascript_tool'
  | 'navigate'
  | 'read_console_messages'
  | 'read_network_requests'
  | 'read_page'
  | 'resize_window'
  | 'shortcuts_execute'
  | 'shortcuts_list'
  | 'tabs_close_mcp'
  | 'tabs_context'
  | 'tabs_context_mcp'
  | 'tabs_create'
  | 'tabs_create_mcp'
  | 'turn_answer_start'
  | 'update_plan'
  | 'upload_image'
  | 'browser_batch';

export type ToolCallStatus =
  | 'pending'
  | 'running'
  | 'success'
  | 'error'
  | 'waiting_permission'
  | 'denied';

export interface ToolCallRecord {
  id: string;
  toolName: BrowserToolName;
  label: string;
  summary: string;
  modelTag?: string;
  status: ToolCallStatus;
  durationMs?: number;
  inputPreview?: string;
  outputPreview?: string;
  screenshotDataUrl?: string;
  batchSteps?: string[];
}

export interface PlanStep {
  id: string;
  title: string;
  status: 'pending' | 'active' | 'done' | 'skipped';
}

export type PlanApprovalState = 'pending' | 'approved' | 'rejected';

export type PermissionDecision = 'allow_once' | 'allow_domain' | 'deny';

export interface PermissionRequest {
  id: string;
  domain: string;
  actionLabel: string;
  targetLabel: string;
  riskLevel: 'normal' | 'high';
  status: 'pending' | PermissionDecision;
}

export interface ChatAttachment {
  id: string;
  name: string;
  previewUrl?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
  running?: boolean;
  thinking?: {
    durationLabel: string;
    steps: string[];
  };
  plan?: {
    steps: PlanStep[];
    state: PlanApprovalState;
  };
  toolCalls?: ToolCallRecord[];
  permissionRequest?: PermissionRequest;
  codeBlock?: {
    lang: string;
    code: string;
  };
  attachments?: ChatAttachment[];
}

export interface ChatSession {
  id: string;
  title: string;
  updatedAt: number;
  messages: ChatMessage[];
  groupId?: number | null;
  windowId?: number | null;
  archived?: boolean;
  webBridgeConversationId?: string;
}
