// 模型服务商协议类型
export type ProviderProtocol =
  | 'gemini-api'
  | 'vertex-ai'
  | 'openai-compat'
  | 'anthropic-compat'
  | 'gemini-cli'
  | 'gemini-web-experimental';

// 模型能力标签
export type ModelCapability = 'vision' | 'thinking' | 'tools';

// 模型推理强度档位定义
export interface ReasoningLevel {
  id: string;
  // 可选覆盖参数；未提供时使用 reasoningTemplate 渲染结果
  params?: Record<string, unknown>;
}

// 自动推断元数据来源
export type ModelMetaSource = 'provider' | 'catalog' | 'heuristic';

// 模型配置元数据
export interface ModelMeta {
  contextWindow?: number;
  maxOutputTokens?: number;
  vision?: boolean;
  reasoningTemplate?: Record<string, unknown>;
  reasoningLevels?: ReasoningLevel[];
  defaultReasoningLevel?: string;
  extraParams?: Record<string, unknown>;
  source?: ModelMetaSource;
}

// 单个模型描述
export interface ModelDescriptor {
  id: string;
  label: string;
  enabled: boolean;
  capabilities: ModelCapability[];
  contextWindow?: number;
  // 旧版手动思考开关（仅用于快照迁移）
  manualThinking?: boolean;
  autoMeta?: ModelMeta;
  overrides?: ModelMeta;
  // 默认 true；为 false 时生效值叠加 overrides
  smartConfig?: boolean;
}

// 服务商配置项
export interface ProviderConfig {
  id: string;
  name: string;
  protocol: ProviderProtocol;
  enabled: boolean;
  isBuiltin?: boolean;
  presetId?: string;
  allowEmptyApiKey?: boolean;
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

// 官方与常用服务商预设目录项
export interface ProviderPreset {
  id: string;
  name: string;
  group: 'china' | 'global' | 'local';
  protocol: 'openai-compat' | 'gemini-api' | 'anthropic-compat';
  baseUrl: string;
  allowEmptyApiKey?: boolean;
  apiKeyPlaceholder?: string;
  docsUrl?: string;
  badge?: string;
  defaultModels: Array<{
    id: string;
    label?: string;
    capabilities: ModelCapability[];
    contextWindow?: number;
  }>;
}

// 模型引用坐标
export interface ModelRef {
  providerId: string;
  modelId: string;
}

// 角色路由映射（默认单主模型驱动，开启 useSeparateRoleModels 后启用独立分角色路由）
export interface AgentRoleConfig {
  useSeparateRoleModels?: boolean;
  navigator: ModelRef;
  planner: ModelRef;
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
// full 在 auto 基础上放行高风险操作，黑名单与受限协议依旧硬拦截
export type PermissionMode = 'ask' | 'auto' | 'full';

// 全局智能体执行配置
export interface AgentConfig {
  permissionMode: PermissionMode;
  roles: AgentRoleConfig;
  // 按模型 key (${providerId}::${modelId}) 记住选中的推理档位 id
  modelReasoningLevels?: Record<string, string>;
  autoApprove: AutoApprovePolicy;
  temperature: number;
  // 最大推理步数上限，0 表示不限制
  maxSteps: number;
  maxRetries: number;
}
