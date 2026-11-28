import type {
  AgentProfile,
  AutoApprovePolicy,
  BridgeRuntimeState,
  McpBridgeStatus,
  McpServerEntry,
  ModelCapability,
  ModelRef,
  PermissionMode,
  ProviderConfig,
  ProviderPreset,
  ScheduledRunStatus,
  ScheduledTaskItem,
  SecurityConfig,
  ShortcutItem,
  ThinkingLevel
} from '@gemini-chrome/shared';

export type ThemeMode = 'system' | 'light' | 'dark';
export type UiLanguagePreference = 'system' | 'zh' | 'en';
export type CustomProviderProtocol =
  | 'openai-compat'
  | 'gemini-api'
  | 'anthropic-compat';

export const STORAGE_KEY = 'gemini_chrome_settings_v1';

export const DEFAULT_BASE_URL_BY_PROTOCOL: Record<CustomProviderProtocol, string> = {
  'openai-compat': 'https://api.openai.com/v1',
  'gemini-api': 'https://generativelanguage.googleapis.com/v1beta',
  'anthropic-compat': 'https://api.anthropic.com/v1'
};

export interface PersistedSettings {
  themeMode: ThemeMode;
  uiLanguage: UiLanguagePreference;
  developerMode: boolean;
  providers: ProviderConfig[];
  profiles: AgentProfile[];
  activeProfileId: string;
  mcpBridgeStatus: McpBridgeStatus;
  mcpServers: McpServerEntry[];
  security: SecurityConfig;
  shortcuts: ShortcutItem[];
  scheduledTasks: ScheduledTaskItem[];
  // 旧内置方案步数上限归零只执行一次
  maxStepsLimitMigrated: boolean;
}

export interface EnabledModelOption {
  key: string;
  providerId: string;
  providerName: string;
  modelId: string;
  label: string;
  capabilities: ModelCapability[];
  supportsVision: boolean;
}

export interface AddCustomProviderInput {
  name?: string;
  protocol?: CustomProviderProtocol;
  baseUrl?: string;
  apiKey?: string;
  allowEmptyApiKey?: boolean;
  initialModelId?: string;
}

export interface SettingsStoreState extends PersistedSettings {
  hydrated: boolean;
  hydrate: () => Promise<void>;
  setThemeMode: (mode: ThemeMode) => void;
  setUiLanguage: (lang: UiLanguagePreference) => void;
  setDeveloperMode: (enabled: boolean) => void;

  // 服务商与模型管理
  addPresetProvider: (preset: ProviderPreset) => string;
  addCustomProvider: (input?: AddCustomProviderInput) => string;
  updateProvider: (providerId: string, patch: Partial<ProviderConfig>) => void;
  removeProvider: (providerId: string) => void;
  toggleProviderEnabled: (providerId: string) => void;
  toggleModelEnabled: (providerId: string, modelId: string) => void;
  toggleModelThinking: (providerId: string, modelId: string) => void;
  setProviderModelsEnabled: (
    providerId: string,
    modelIds: string[],
    enabled: boolean
  ) => void;
  addManualModel: (
    providerId: string,
    modelId: string,
    capabilities?: ModelCapability[]
  ) => void;
  removeModel: (providerId: string, modelId: string) => void;
  fetchProviderModels: (providerId: string) => Promise<{
    ok: boolean;
    added: number;
    total: number;
    autoEnabled?: boolean;
    error?: string;
  }>;
  pingProvider: (providerId: string) => Promise<{
    ok: boolean;
    ms: number;
    error?: string;
    message?: string;
  }>;

  // 方案与角色路由管理
  setActiveProfile: (profileId: string) => void;
  createProfile: (name?: string) => string;
  cloneActiveProfile: (customName?: string) => string;
  deleteProfile: (profileId: string) => void;
  updateActiveProfile: (patch: Partial<AgentProfile>) => void;
  setActiveProfilePermissionMode: (mode: PermissionMode) => void;
  setUseSeparateRoleModels: (enabled: boolean) => void;
  updateActiveProfileRole: (
    role: 'navigator' | 'planner' | 'smallFast',
    ref: ModelRef
  ) => void;
  setNavigatorThinkingLevel: (level: ThinkingLevel) => void;
  setPlannerThinkingLevel: (level: ThinkingLevel) => void;
  updateActiveProfileAutoApprove: (
    key: keyof AutoApprovePolicy,
    value: boolean
  ) => void;

  // MCP 桥接配置与实时状态
  bridgeRuntime: BridgeRuntimeState;
  mcpServerErrors: Record<string, string>;
  refreshBridgeStatus: () => Promise<BridgeRuntimeState>;
  reconnectBridge: () => Promise<BridgeRuntimeState>;
  setLocalMcpServerEnabled: (enabled: boolean) => Promise<{ ok: boolean; error?: string }>;
  setBridgeWsPort: (wsPort: number) => Promise<{ ok: boolean; error?: string }>;
  revokeBridgeClient: (clientId: string) => Promise<{ ok: boolean; error?: string }>;
  toggleMcpServer: (serverId: string) => void;
  removeMcpServer: (serverId: string) => void;
  pingMcpServer: (serverId: string) => Promise<{
    ok: boolean;
    latencyMs: number;
    toolCount?: number;
    error?: string;
  }>;
  replaceMcpServers: (servers: McpServerEntry[]) => void;
  addMcpServer: (entry: McpServerEntry) => void;

  // 安全策略与快捷指令
  addBlockedDomain: (pattern: string) => void;
  removeBlockedDomain: (pattern: string) => void;
  addAllowedDomain: (domain: string) => Promise<void>;
  removeAllowedDomain: (domain: string) => void;
  setRedactSensitiveFields: (enabled: boolean) => void;
  toggleShortcut: (shortcutId: string) => void;
  addShortcut: (item: Omit<ShortcutItem, 'id' | 'runCount'>) => void;
  updateShortcut: (
    shortcutId: string,
    patch: Partial<Omit<ShortcutItem, 'id'>>
  ) => void;
  incrementShortcutRunCount: (shortcutId: string) => void;
  removeShortcut: (shortcutId: string) => void;
  toggleScheduledTask: (taskId: string) => void;
  addScheduledTask: (
    item: Omit<
      ScheduledTaskItem,
      'id' | 'lastRunAt' | 'lastRunStatus' | 'lastRunSummary' | 'lastRunTimestamp'
    >
  ) => string;
  updateScheduledTask: (
    taskId: string,
    patch: Partial<Omit<ScheduledTaskItem, 'id'>>
  ) => void;
  removeScheduledTask: (taskId: string) => void;
  recordScheduledTaskRun: (
    taskId: string,
    result: { status: ScheduledRunStatus; summary?: string; timestamp?: number }
  ) => void;
}

export type SettingsCommitFn = (
  updater: (prev: SettingsStoreState) => Partial<SettingsStoreState>
) => Promise<void>;

export type SettingsSetFn = (
  partial:
    | Partial<SettingsStoreState>
    | ((state: SettingsStoreState) => Partial<SettingsStoreState>)
) => void;

export type SettingsGetFn = () => SettingsStoreState;

export function modelRefToKey(ref: ModelRef): string {
  return `${ref.providerId}::${ref.modelId}`;
}

export function keyToModelRef(key: string): ModelRef {
  const [providerId = '', ...rest] = key.split('::');
  return {
    providerId,
    modelId: rest.join('::')
  };
}

export function getEnabledModelOptions(providers: ProviderConfig[]): EnabledModelOption[] {
  if (!Array.isArray(providers)) return [];
  const list: EnabledModelOption[] = [];
  for (const prov of providers) {
    if (!prov?.enabled || !Array.isArray(prov.models)) continue;
    for (const model of prov.models) {
      if (!model?.enabled || !model.id?.trim()) continue;
      const capabilities = Array.isArray(model.capabilities)
        ? model.capabilities
        : [];
      list.push({
        key: `${prov.id}::${model.id}`,
        providerId: prov.id,
        providerName: prov.name,
        modelId: model.id,
        label: `${prov.name} · ${model.id}`,
        capabilities,
        supportsVision: capabilities.includes('vision')
      });
    }
  }
  return list;
}
