// 模型服务商协议类型
export type ProviderProtocol =
  | 'gemini-api'
  | 'vertex-ai'
  | 'openai-compat'
  | 'gemini-cli'
  | 'gemini-web-experimental';

// 模型能力标签
export type ModelCapability = 'vision' | 'thinking' | 'tools';

// 单个模型描述
export interface ModelDescriptor {
  id: string;
  label: string;
  enabled: boolean;
  capabilities: ModelCapability[];
  contextWindow?: number;
}

// 服务商配置项（Cherry Studio 目录结构）
export interface ProviderConfig {
  id: string;
  name: string;
  protocol: ProviderProtocol;
  enabled: boolean;
  isBuiltin?: boolean;
  apiKey?: string;
  baseUrl?: string;
  gcpProjectId?: string;
  gcpLocation?: string;
  vertexAuthMode?: 'adc-proxy' | 'bearer-token';
  cliAccountHint?: string;
  cliHostReady?: boolean;
  lastPingMs?: number;
  lastPingStatus?: 'idle' | 'ok' | 'error';
  models: ModelDescriptor[];
}

// 模型引用坐标
export interface ModelRef {
  providerId: string;
  modelId: string;
}

// Nanobrowser 风格多角色路由映射
export interface AgentRoleConfig {
  navigator: ModelRef;
  planner: ModelRef;
  plannerThinking: boolean;
  smallFast: ModelRef;
}

// 细粒度自动放行策略
export interface AutoApprovePolicy {
  readPage: boolean;
  clickAndInput: boolean;
  formSubmit: boolean;
  executeJs: boolean;
}

// 权限模式
export type PermissionMode = 'ask' | 'auto';

// S2 场景 Profile 方案
export interface AgentProfile {
  id: string;
  name: string;
  description?: string;
  permissionMode: PermissionMode;
  roles: AgentRoleConfig;
  autoApprove: AutoApprovePolicy;
  temperature: number;
  maxSteps: number;
  maxRetries: number;
}
