import { create } from 'zustand';
import {
  BRIDGE_DEFAULT_WS_PORT,
  createProviderFromPreset,
  DEFAULT_MCP_BRIDGE_STATUS,
  DEFAULT_MCP_SERVERS,
  DEFAULT_PROFILES,
  DEFAULT_PROVIDERS,
  DEFAULT_SCHEDULED_TASKS,
  DEFAULT_SECURITY_CONFIG,
  DEFAULT_SHORTCUTS,
  type AgentProfile,
  type AutoApprovePolicy,
  type BridgeRuntimeState,
  type ExtensionRuntimeMessage,
  type McpBridgeStatus,
  type McpServerEntry,
  type ModelCapability,
  type ModelDescriptor,
  type ModelRef,
  type PermissionMode,
  type ProviderConfig,
  type ProviderPreset,
  type ScheduledRunStatus,
  type ScheduledTaskItem,
  type ScheduleType,
  type SecurityConfig,
  type ShortcutItem
} from '@gemini-chrome/shared';
import {
  getBridgeStatus,
  getDefaultBridgeRuntimeState,
  hasChromeRuntime,
  hasChromeStorage,
  hasNativeMessagingPermission,
  pingExternalMcpServer,
  reconnectBridge as reconnectBridgeRuntime,
  revokeBridgeClient as revokeBridgeClientRuntime,
  syncScheduledTasks,
  updateBridgeConfig
} from '../lib/chrome';
import {
  formatScheduledTaskCronLabel,
  normalizeSlashCommand
} from '../lib/shortcutWorkflow';
import {
  fetchProviderModels as fetchProviderModelsRemote,
  pingProvider as pingProviderRemote
} from '../llm';
import { inferModelCapabilities } from '../llm/providers/shared';

export type ThemeMode = 'light' | 'dark';
export type UiLanguagePreference = 'system' | 'zh' | 'en';
export type CustomProviderProtocol =
  | 'openai-compat'
  | 'gemini-api'
  | 'anthropic-compat';

const STORAGE_KEY = 'gemini_chrome_settings_v1';

const DEFAULT_BASE_URL_BY_PROTOCOL: Record<CustomProviderProtocol, string> = {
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
  const list: EnabledModelOption[] = [];
  for (const prov of providers) {
    if (!prov.enabled) continue;
    for (const model of prov.models) {
      if (!model.enabled) continue;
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

function getDefaultSnapshot(): PersistedSettings {
  const experimentalWebEnabled =
    typeof __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ !== 'undefined' &&
    __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ === true;

  const baseProviders = structuredClone(DEFAULT_PROVIDERS);
  const providers = experimentalWebEnabled
    ? baseProviders.map((prov) =>
        prov.protocol === 'gemini-web-experimental'
          ? { ...prov, enabled: false }
          : prov
      )
    : baseProviders.filter((prov) => prov.protocol !== 'gemini-web-experimental');

  return {
    themeMode: 'light',
    uiLanguage: 'system',
    developerMode: false,
    providers,
    profiles: structuredClone(DEFAULT_PROFILES),
    activeProfileId: DEFAULT_PROFILES[0]?.id ?? 'profile-daily-aistudio',
    mcpBridgeStatus: structuredClone(DEFAULT_MCP_BRIDGE_STATUS),
    mcpServers: structuredClone(DEFAULT_MCP_SERVERS),
    security: structuredClone(DEFAULT_SECURITY_CONFIG),
    shortcuts: structuredClone(DEFAULT_SHORTCUTS),
    scheduledTasks: structuredClone(DEFAULT_SCHEDULED_TASKS)
  };
}

function applyThemeToDocument(mode: ThemeMode): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.geminiMode = mode;
  }
}

function resolveRoleFallback(ref: ModelRef, providers: ProviderConfig[]): ModelRef {
  const targetProvider = providers.find((p) => p.id === ref.providerId);
  if (!targetProvider || targetProvider.models.length === 0) {
    const fallbackProvider =
      providers.find((p) => p.enabled && p.models.some((m) => m.enabled)) ??
      providers.find((p) => p.enabled && p.models.length > 0) ??
      providers.find((p) => p.models.length > 0);
    if (!fallbackProvider) return ref;
    const replacement =
      fallbackProvider.models.find((m) => m.enabled) ?? fallbackProvider.models[0];
    return {
      providerId: fallbackProvider.id,
      modelId: replacement.id
    };
  }
  if (targetProvider.models.some((m) => m.id === ref.modelId)) {
    return ref;
  }
  const replacement =
    targetProvider.models.find((m) => m.enabled) ?? targetProvider.models[0];
  return {
    providerId: targetProvider.id,
    modelId: replacement.id
  };
}

function sanitizeScheduledTaskItem(
  raw: Partial<ScheduledTaskItem>,
  idx: number
): ScheduledTaskItem {
  const rawLabel = typeof raw.cronLabel === 'string' ? raw.cronLabel : '';
  const cleanedLabel = rawLabel.replace(/\s*·?\s*chrome\.alarms/gi, '').trim();

  const scheduleType: ScheduleType =
    raw.scheduleType === 'interval' ||
    raw.scheduleType === 'daily' ||
    raw.scheduleType === 'weekly'
      ? raw.scheduleType
      : cleanedLabel.includes('分钟') || cleanedLabel.includes('小时')
        ? 'interval'
        : 'daily';

  const intervalMinutes =
    typeof raw.intervalMinutes === 'number' && Number.isFinite(raw.intervalMinutes)
      ? Math.max(1, Math.round(raw.intervalMinutes))
      : 60;

  const timeOfDay =
    typeof raw.timeOfDay === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw.timeOfDay)
      ? raw.timeOfDay
      : '09:00';

  const filteredWeekdays = Array.isArray(raw.weekdays)
    ? Array.from(
        new Set(
          raw.weekdays.filter(
            (d) => typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 6
          )
        )
      ).sort((a, b) => a - b)
    : [];

  const weekdays =
    scheduleType === 'weekly'
      ? filteredWeekdays.length > 0
        ? filteredWeekdays
        : [1, 2, 3, 4, 5]
      : filteredWeekdays.length > 0
        ? filteredWeekdays
        : undefined;

  const executionMode = raw.executionMode === 'notify_only' ? 'notify_only' : 'silent';
  const playSound = typeof raw.playSound === 'boolean' ? raw.playSound : false;

  const computedLabel = formatScheduledTaskCronLabel({
    scheduleType,
    intervalMinutes,
    timeOfDay,
    weekdays
  });
  const cronLabel =
    !cleanedLabel || /chrome\.alarms/i.test(rawLabel) ? computedLabel : cleanedLabel;

  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : `task-${idx + 1}`,
    title: typeof raw.title === 'string' ? raw.title : '未命名定时任务',
    cronLabel,
    prompt: typeof raw.prompt === 'string' ? raw.prompt : '',
    enabled: Boolean(raw.enabled),
    lastRunAt: typeof raw.lastRunAt === 'string' ? raw.lastRunAt : '尚未执行',
    scheduleType,
    intervalMinutes,
    timeOfDay,
    weekdays,
    executionMode,
    playSound,
    lastRunStatus: raw.lastRunStatus,
    lastRunSummary: raw.lastRunSummary,
    lastRunTimestamp: raw.lastRunTimestamp
  };
}

/**
 * 清洗并平滑迁移本地持久化配置，保留既有密钥、模型与白名单设置。
 */
export function sanitizeSnapshot(
  raw: Partial<PersistedSettings> | null | undefined
): PersistedSettings {
  const defaults = getDefaultSnapshot();
  if (!raw || typeof raw !== 'object') {
    return defaults;
  }

  const experimentalWebEnabled =
    typeof __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ !== 'undefined' &&
    __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ === true;

  const rawProviders =
    Array.isArray(raw.providers) && raw.providers.length > 0
      ? raw.providers
      : defaults.providers;

  const migratedProviders = rawProviders.map((prov) => {
    if (prov.id === 'openai-compat-relay' && prov.name === 'OpenAI 兼容中转') {
      return { ...prov, name: '自定义' };
    }
    if (prov.id === 'local-gemini-cli' || prov.protocol === 'gemini-cli') {
      return {
        ...prov,
        cliHostReady: false,
        cliAccountHint:
          typeof prov.cliAccountHint === 'string' &&
          prov.cliAccountHint.includes('阶段 4')
            ? '通过 Native Messaging 复用本机 Gemini CLI 宿主'
            : prov.cliAccountHint
      };
    }
    return prov;
  });

  const providers = experimentalWebEnabled
    ? migratedProviders
    : migratedProviders.filter(
        (prov) => prov.protocol !== 'gemini-web-experimental'
      );

  const rawProfiles =
    Array.isArray(raw.profiles) && raw.profiles.length > 0
      ? raw.profiles
      : defaults.profiles;

  const profiles = rawProfiles.map((prof) => {
    const migratedName =
      prof.id === 'profile-relay-auto' && prof.name === '中转 · 自动托管'
        ? '自定义 · 自动托管'
        : prof.name;

    const rawRoles = prof.roles ?? defaults.profiles[0].roles;
    return {
      ...prof,
      name: migratedName,
      roles: {
        ...rawRoles,
        useSeparateRoleModels: rawRoles.useSeparateRoleModels ?? false,
        navigator: resolveRoleFallback(rawRoles.navigator, providers),
        planner: resolveRoleFallback(rawRoles.planner, providers),
        smallFast: resolveRoleFallback(rawRoles.smallFast, providers)
      }
    };
  });

  const activeProfileId = profiles.some((p) => p.id === raw.activeProfileId)
    ? (raw.activeProfileId as string)
    : profiles[0].id;

  const rawBridge = raw.mcpBridgeStatus;
  const wsPort =
    typeof rawBridge?.wsPort === 'number' &&
    Number.isInteger(rawBridge.wsPort) &&
    rawBridge.wsPort >= 1024 &&
    rawBridge.wsPort <= 65535
      ? rawBridge.wsPort
      : defaults.mcpBridgeStatus.wsPort;

  const mcpBridgeStatus: McpBridgeStatus = {
    localServerEnabled:
      typeof rawBridge?.localServerEnabled === 'boolean'
        ? rawBridge.localServerEnabled
        : defaults.mcpBridgeStatus.localServerEnabled,
    // 运行时连接态不持久化，防止历史假连接状态残留
    nativeMessagingReady: false,
    wsPort,
    connectedClients: []
  };

  const shortcuts: ShortcutItem[] = Array.isArray(raw.shortcuts)
    ? raw.shortcuts.map((item, idx) => ({
        ...item,
        id: item.id || `sc-${idx + 1}`,
        command: normalizeSlashCommand(item.command) || item.command || '/cmd',
        runCount: typeof item.runCount === 'number' ? item.runCount : 0
      }))
    : defaults.shortcuts;

  const scheduledTasks: ScheduledTaskItem[] = Array.isArray(raw.scheduledTasks)
    ? raw.scheduledTasks.map((task, idx) => sanitizeScheduledTaskItem(task, idx))
    : defaults.scheduledTasks;

  return {
    themeMode: raw.themeMode === 'dark' ? 'dark' : 'light',
    uiLanguage:
      raw.uiLanguage === 'zh' || raw.uiLanguage === 'en' ? raw.uiLanguage : 'system',
    developerMode: typeof raw.developerMode === 'boolean' ? raw.developerMode : false,
    providers,
    profiles,
    activeProfileId,
    mcpBridgeStatus,
    mcpServers: Array.isArray(raw.mcpServers) ? raw.mcpServers : defaults.mcpServers,
    security: raw.security ?? defaults.security,
    shortcuts,
    scheduledTasks
  };
}

function buildUniqueId(prefix: string, existingIds: string[]): string {
  const existing = new Set(existingIds);
  if (!existing.has(prefix)) return prefix;
  let idx = 2;
  while (existing.has(`${prefix}-${idx}`)) {
    idx += 1;
  }
  return `${prefix}-${idx}`;
}

function buildUniqueName(baseName: string, existingNames: string[]): string {
  const existing = new Set(existingNames);
  if (!existing.has(baseName)) return baseName;
  let idx = 2;
  while (existing.has(`${baseName} #${idx}`)) {
    idx += 1;
  }
  return `${baseName} #${idx}`;
}

function buildInitialModelsForCustom(
  protocol: CustomProviderProtocol,
  initialModelId?: string
): ModelDescriptor[] {
  const cleanId = initialModelId?.trim();
  if (cleanId) {
    const caps = inferModelCapabilities(cleanId);
    return [
      {
        id: cleanId,
        label: cleanId,
        enabled: true,
        capabilities: caps.length > 0 ? caps : ['tools']
      }
    ];
  }

  if (protocol === 'gemini-api') {
    return [
      {
        id: 'gemini-3.5-flash',
        label: 'gemini-3.5-flash',
        enabled: true,
        capabilities: ['vision', 'thinking', 'tools']
      }
    ];
  }

  if (protocol === 'anthropic-compat') {
    return [
      {
        id: 'claude-sonnet-4-20250514',
        label: 'claude-sonnet-4-20250514',
        enabled: true,
        capabilities: ['vision', 'thinking', 'tools']
      }
    ];
  }

  return [
    {
      id: 'gpt-4o',
      label: 'gpt-4o',
      enabled: true,
      capabilities: ['vision', 'tools']
    }
  ];
}

async function persistSnapshot(snapshot: PersistedSettings): Promise<void> {
  if (hasChromeStorage()) {
    try {
      await chrome.storage.local.set({ [STORAGE_KEY]: snapshot });
      return;
    } catch {
      // 降级到本地存储
    }
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // 忽略存储配额错误
  }
}

async function loadSnapshot(): Promise<PersistedSettings> {
  if (hasChromeStorage()) {
    try {
      const data = await chrome.storage.local.get(STORAGE_KEY);
      if (data && data[STORAGE_KEY]) {
        return sanitizeSnapshot(data[STORAGE_KEY] as Partial<PersistedSettings>);
      }
    } catch {
      // 降级读取
    }
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      return sanitizeSnapshot(JSON.parse(raw) as Partial<PersistedSettings>);
    }
  } catch {
    // 忽略解析异常
  }
  return getDefaultSnapshot();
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
  toggleThemeMode: () => void;
  setUiLanguage: (lang: UiLanguagePreference) => void;
  setDeveloperMode: (enabled: boolean) => void;

  // 服务商与模型管理
  addPresetProvider: (preset: ProviderPreset) => string;
  addCustomProvider: (input?: AddCustomProviderInput) => string;
  updateProvider: (providerId: string, patch: Partial<ProviderConfig>) => void;
  removeProvider: (providerId: string) => void;
  toggleProviderEnabled: (providerId: string) => void;
  toggleModelEnabled: (providerId: string, modelId: string) => void;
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
  setPlannerThinking: (enabled: boolean) => void;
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

const initialSnapshot = getDefaultSnapshot();
applyThemeToDocument(initialSnapshot.themeMode);

let storageListenerRegistered = false;
let bridgeListenerRegistered = false;

function buildBridgeStatePatch(
  prev: Pick<SettingsStoreState, 'providers' | 'mcpBridgeStatus'>,
  runtime: BridgeRuntimeState
): Pick<SettingsStoreState, 'bridgeRuntime' | 'mcpBridgeStatus' | 'providers'> {
  const cliReady = Boolean(runtime.nativeMessagingReady && runtime.cliInstalled);
  const cliHint = cliReady
    ? runtime.cliVersion
      ? `已检测到本机 Gemini CLI (${runtime.cliVersion})`
      : '已检测到本机 Gemini CLI，可直接调用'
    : runtime.nativeMessagingReady
      ? '本地宿主已在线，未检测到本机 gemini 命令'
      : '未连接本地宿主，请先安装并连接 Native Messaging Host';

  return {
    bridgeRuntime: runtime,
    mcpBridgeStatus: {
      localServerEnabled: prev.mcpBridgeStatus.localServerEnabled,
      nativeMessagingReady: runtime.nativeMessagingReady,
      wsPort:
        runtime.wsPort || prev.mcpBridgeStatus.wsPort || BRIDGE_DEFAULT_WS_PORT,
      connectedClients: runtime.connectedClients.map((c) => c.clientName)
    },
    providers: prev.providers.map((prov) =>
      prov.id === 'local-gemini-cli'
        ? {
            ...prov,
            cliHostReady: cliReady,
            cliAccountHint: cliHint
          }
        : prov
    )
  };
}

function extractPersisted(state: SettingsStoreState): PersistedSettings {
  return {
    themeMode: state.themeMode,
    uiLanguage: state.uiLanguage,
    developerMode: Boolean(state.developerMode),
    providers: state.providers.map((prov) =>
      prov.id === 'local-gemini-cli' || prov.protocol === 'gemini-cli'
        ? { ...prov, cliHostReady: false }
        : prov
    ),
    profiles: state.profiles,
    activeProfileId: state.activeProfileId,
    mcpBridgeStatus: {
      localServerEnabled: state.mcpBridgeStatus.localServerEnabled,
      nativeMessagingReady: false,
      wsPort: state.mcpBridgeStatus.wsPort,
      connectedClients: []
    },
    mcpServers: state.mcpServers,
    security: state.security,
    shortcuts: state.shortcuts,
    scheduledTasks: state.scheduledTasks
  };
}

export const useSettingsStore = create<SettingsStoreState>((set, get) => {
  const commit = (
    updater: (prev: SettingsStoreState) => Partial<SettingsStoreState>
  ): Promise<void> => {
    let snapshotToPersist: PersistedSettings | null = null;
    set((prev) => {
      const next = { ...prev, ...updater(prev) };
      applyThemeToDocument(next.themeMode);
      snapshotToPersist = extractPersisted(next);
      return next;
    });
    return snapshotToPersist ? persistSnapshot(snapshotToPersist) : Promise.resolve();
  };

  return {
    ...initialSnapshot,
    hydrated: false,
    bridgeRuntime: getDefaultBridgeRuntimeState(initialSnapshot.mcpBridgeStatus.wsPort),
    mcpServerErrors: {},

    hydrate: async () => {
      const [loaded, nativePermissionGranted] = await Promise.all([
        loadSnapshot(),
        hasNativeMessagingPermission()
      ]);
      applyThemeToDocument(loaded.themeMode);
      set({
        ...loaded,
        hydrated: true,
        bridgeRuntime: {
          ...getDefaultBridgeRuntimeState(loaded.mcpBridgeStatus.wsPort),
          nativePermissionGranted
        }
      });

      if (!storageListenerRegistered && typeof window !== 'undefined') {
        storageListenerRegistered = true;
        if (hasChromeStorage() && chrome.storage.onChanged) {
          chrome.storage.onChanged.addListener((changes, areaName) => {
            if (areaName !== 'local' || !changes[STORAGE_KEY]?.newValue) return;
            const next = sanitizeSnapshot(
              changes[STORAGE_KEY].newValue as Partial<PersistedSettings>
            );
            applyThemeToDocument(next.themeMode);
            set((prev) => ({
              ...next,
              ...buildBridgeStatePatch(
                { providers: next.providers, mcpBridgeStatus: next.mcpBridgeStatus },
                prev.bridgeRuntime
              ),
              hydrated: true
            }));
          });
        }
        window.addEventListener('storage', (event) => {
          if (event.key !== STORAGE_KEY || !event.newValue) return;
          try {
            const next = sanitizeSnapshot(
              JSON.parse(event.newValue) as Partial<PersistedSettings>
            );
            applyThemeToDocument(next.themeMode);
            set((prev) => ({
              ...next,
              ...buildBridgeStatePatch(
                { providers: next.providers, mcpBridgeStatus: next.mcpBridgeStatus },
                prev.bridgeRuntime
              ),
              hydrated: true
            }));
          } catch {
            // 忽略异常 JSON
          }
        });
      }

      if (!bridgeListenerRegistered && hasChromeRuntime() && chrome.runtime.onMessage) {
        bridgeListenerRegistered = true;
        chrome.runtime.onMessage.addListener((message: ExtensionRuntimeMessage) => {
          if (message?.type === 'BRIDGE_STATE_BROADCAST' && message.state) {
            set((prev) => buildBridgeStatePatch(prev, message.state));
          }
        });
      }

      void get().refreshBridgeStatus();
    },

    setThemeMode: (mode) => commit(() => ({ themeMode: mode })),

    toggleThemeMode: () =>
      commit((s) => ({ themeMode: s.themeMode === 'light' ? 'dark' : 'light' })),

    setUiLanguage: (lang) => commit(() => ({ uiLanguage: lang })),

    setDeveloperMode: (enabled) => commit(() => ({ developerMode: enabled })),

    addPresetProvider: (preset) => {
      const existing = get().providers;
      const created = createProviderFromPreset(
        preset,
        existing.map((p) => p.id)
      );
      const uniqueName = buildUniqueName(
        created.name,
        existing.map((p) => p.name)
      );
      const finalProvider: ProviderConfig = {
        ...created,
        name: uniqueName
      };
      void commit((s) => ({ providers: [...s.providers, finalProvider] }));
      return finalProvider.id;
    },

    addCustomProvider: (input) => {
      const protocol: CustomProviderProtocol = input?.protocol ?? 'openai-compat';
      const existing = get().providers;
      const id = buildUniqueId(
        `custom-${protocol}`,
        existing.map((p) => p.id)
      );
      const baseName = input?.name?.trim() || '自定义';
      const name = buildUniqueName(
        baseName,
        existing.map((p) => p.name)
      );
      const baseUrl =
        input?.baseUrl?.trim() || DEFAULT_BASE_URL_BY_PROTOCOL[protocol];

      const newProvider: ProviderConfig = {
        id,
        name,
        protocol,
        enabled: true,
        isBuiltin: false,
        allowEmptyApiKey: input?.allowEmptyApiKey,
        apiKey: input?.apiKey ?? '',
        baseUrl,
        lastPingStatus: 'idle',
        models: buildInitialModelsForCustom(protocol, input?.initialModelId)
      };
      void commit((s) => ({ providers: [...s.providers, newProvider] }));
      return id;
    },

    updateProvider: (providerId, patch) =>
      commit((s) => ({
        providers: s.providers.map((p) =>
          p.id === providerId ? { ...p, ...patch } : p
        )
      })),

    removeProvider: (providerId) =>
      commit((s) => ({
        providers: s.providers.filter((p) => p.id !== providerId || p.isBuiltin)
      })),

    toggleProviderEnabled: (providerId) =>
      commit((s) => ({
        providers: s.providers.map((p) =>
          p.id === providerId ? { ...p, enabled: !p.enabled } : p
        )
      })),

    toggleModelEnabled: (providerId, modelId) =>
      commit((s) => ({
        providers: s.providers.map((p) =>
          p.id === providerId
            ? {
                ...p,
                models: p.models.map((m) =>
                  m.id === modelId ? { ...m, enabled: !m.enabled } : m
                )
              }
            : p
        )
      })),

    setProviderModelsEnabled: (providerId, modelIds, enabled) => {
      if (modelIds.length === 0) return;
      const targetSet = new Set(modelIds);
      void commit((s) => ({
        providers: s.providers.map((p) =>
          p.id !== providerId
            ? p
            : {
                ...p,
                models: p.models.map((m) =>
                  targetSet.has(m.id) ? { ...m, enabled } : m
                )
              }
        )
      }));
    },

    addManualModel: (providerId, modelId, capabilities) => {
      const cleanId = modelId.trim();
      if (!cleanId) return;
      const inferred = capabilities ?? inferModelCapabilities(cleanId);
      const finalCaps: ModelCapability[] =
        inferred.length > 0 ? inferred : ['tools'];
      void commit((s) => ({
        providers: s.providers.map((p) => {
          if (p.id !== providerId) return p;
          if (p.models.some((m) => m.id === cleanId)) return p;
          return {
            ...p,
            models: [
              ...p.models,
              {
                id: cleanId,
                label: cleanId,
                enabled: true,
                capabilities: finalCaps
              }
            ]
          };
        })
      }));
    },

    removeModel: (providerId, modelId) =>
      commit((s) => ({
        providers: s.providers.map((p) =>
          p.id !== providerId
            ? p
            : {
                ...p,
                models: p.models.filter((m) => m.id !== modelId)
              }
        )
      })),

    fetchProviderModels: async (providerId) => {
      const prov = get().providers.find((p) => p.id === providerId);
      if (!prov) {
        return { ok: false, added: 0, total: 0, error: '未找到指定服务商' };
      }

      const res = await fetchProviderModelsRemote(prov);
      if (!res.ok) {
        return {
          ok: false,
          added: 0,
          total: prov.models.length,
          error: res.error || '拉取模型列表失败'
        };
      }

      let added = 0;
      let total = prov.models.length;
      await commit((s) => ({
        providers: s.providers.map((p) => {
          if (p.id !== providerId) return p;
          const existingMap = new Map(p.models.map((m) => [m.id, m]));
          const remoteIds = new Set<string>();
          const merged: ModelDescriptor[] = [];

          for (const remote of res.models) {
            remoteIds.add(remote.id);
            const existing = existingMap.get(remote.id);
            if (existing) {
              merged.push({
                ...existing,
                label: remote.label || existing.label,
                capabilities: remote.capabilities,
                contextWindow: remote.contextWindow ?? existing.contextWindow
              });
            } else {
              // 新增拉取模型默认不开启，避免侧边栏下拉列表膨胀
              merged.push({
                ...remote,
                enabled: false
              });
              added += 1;
            }
          }

          // 保留用户手动添加且未在远端返回中的模型
          for (const localModel of p.models) {
            if (!remoteIds.has(localModel.id)) {
              merged.push(localModel);
            }
          }

          total = merged.length;
          return { ...p, models: merged };
        })
      }));
      return { ok: true, added, total };
    },

    pingProvider: async (providerId) => {
      const prov = get().providers.find((p) => p.id === providerId);
      if (!prov) {
        return { ok: false, ms: 0, error: '未找到指定服务商' };
      }

      const res = await pingProviderRemote(prov);
      await commit((s) => ({
        providers: s.providers.map((p) =>
          p.id === providerId
            ? {
                ...p,
                lastPingMs: res.latencyMs,
                lastPingStatus: res.ok ? 'ok' : 'error',
                ...(p.protocol === 'gemini-cli'
                  ? {
                      cliHostReady: res.ok,
                      ...(res.ok && res.message ? { cliAccountHint: res.message } : {})
                    }
                  : {})
              }
            : p
        )
      }));

      return {
        ok: res.ok,
        ms: res.latencyMs,
        error: res.error,
        message: res.message
      };
    },

    setActiveProfile: (profileId) =>
      commit((s) => ({
        activeProfileId: s.profiles.some((p) => p.id === profileId)
          ? profileId
          : s.activeProfileId
      })),

    createProfile: (name) => {
      const base =
        get().profiles.find((p) => p.id === get().activeProfileId) ??
        get().profiles[0];
      const newId = `profile-${Date.now().toString(36)}`;
      const count = get().profiles.length + 1;
      const created: AgentProfile = {
        ...structuredClone(base),
        id: newId,
        name: name?.trim() || `自定义方案 ${count}`
      };
      void commit((s) => ({
        profiles: [...s.profiles, created],
        activeProfileId: newId
      }));
      return newId;
    },

    cloneActiveProfile: (customName) => {
      const base =
        get().profiles.find((p) => p.id === get().activeProfileId) ??
        get().profiles[0];
      const newId = `profile-${Date.now().toString(36)}`;
      const cloned: AgentProfile = {
        ...structuredClone(base),
        id: newId,
        name: customName?.trim() || `${base.name} (副本)`
      };
      void commit((s) => ({
        profiles: [...s.profiles, cloned],
        activeProfileId: newId
      }));
      return newId;
    },

    deleteProfile: (profileId) => {
      if (get().profiles.length <= 1) return;
      void commit((s) => {
        const remaining = s.profiles.filter((p) => p.id !== profileId);
        const nextActive =
          s.activeProfileId === profileId ? remaining[0].id : s.activeProfileId;
        return {
          profiles: remaining,
          activeProfileId: nextActive
        };
      });
    },

    updateActiveProfile: (patch) =>
      commit((s) => ({
        profiles: s.profiles.map((p) =>
          p.id === s.activeProfileId ? { ...p, ...patch } : p
        )
      })),

    setActiveProfilePermissionMode: (mode) =>
      commit((s) => ({
        profiles: s.profiles.map((p) =>
          p.id === s.activeProfileId ? { ...p, permissionMode: mode } : p
        )
      })),

    setUseSeparateRoleModels: (enabled) =>
      commit((s) => ({
        profiles: s.profiles.map((p) =>
          p.id === s.activeProfileId
            ? {
                ...p,
                roles: {
                  ...p.roles,
                  useSeparateRoleModels: enabled
                }
              }
            : p
        )
      })),

    updateActiveProfileRole: (role, ref) =>
      commit((s) => ({
        profiles: s.profiles.map((p) =>
          p.id === s.activeProfileId
            ? { ...p, roles: { ...p.roles, [role]: ref } }
            : p
        )
      })),

    setPlannerThinking: (enabled) =>
      commit((s) => ({
        profiles: s.profiles.map((p) =>
          p.id === s.activeProfileId
            ? { ...p, roles: { ...p.roles, plannerThinking: enabled } }
            : p
        )
      })),

    updateActiveProfileAutoApprove: (key, value) =>
      commit((s) => ({
        profiles: s.profiles.map((p) =>
          p.id === s.activeProfileId
            ? { ...p, autoApprove: { ...p.autoApprove, [key]: value } }
            : p
        )
      })),

    refreshBridgeStatus: async () => {
      const state = await getBridgeStatus();
      const nativePermissionGranted =
        typeof chrome !== 'undefined' && Boolean(chrome.permissions?.contains)
          ? await hasNativeMessagingPermission()
          : Boolean(state.nativePermissionGranted);
      const nextState: BridgeRuntimeState = {
        ...state,
        nativePermissionGranted
      };
      set((prev) => buildBridgeStatePatch(prev, nextState));
      return nextState;
    },

    reconnectBridge: async () => {
      const state = await reconnectBridgeRuntime();
      const nativePermissionGranted =
        typeof chrome !== 'undefined' && Boolean(chrome.permissions?.contains)
          ? await hasNativeMessagingPermission()
          : Boolean(state.nativePermissionGranted);
      const nextState: BridgeRuntimeState = {
        ...state,
        nativePermissionGranted
      };
      set((prev) => buildBridgeStatePatch(prev, nextState));
      return nextState;
    },

    setLocalMcpServerEnabled: async (enabled) => {
      await commit((s) => ({
        mcpBridgeStatus: { ...s.mcpBridgeStatus, localServerEnabled: enabled }
      }));
      const port = get().mcpBridgeStatus.wsPort || BRIDGE_DEFAULT_WS_PORT;
      if (!hasChromeRuntime()) {
        return { ok: true };
      }
      const res = await updateBridgeConfig(port, enabled);
      if (res.ok) {
        await get().refreshBridgeStatus();
      }
      return res;
    },

    setBridgeWsPort: async (wsPort) => {
      if (!Number.isInteger(wsPort) || wsPort < 1024 || wsPort > 65535) {
        return { ok: false, error: '端口号须为 1024 至 65535 之间的整数' };
      }
      await commit((s) => ({
        mcpBridgeStatus: { ...s.mcpBridgeStatus, wsPort },
        bridgeRuntime: { ...s.bridgeRuntime, wsPort }
      }));
      if (!hasChromeRuntime()) {
        return { ok: true };
      }
      const enabled = get().mcpBridgeStatus.localServerEnabled;
      const res = await updateBridgeConfig(wsPort, enabled);
      if (res.ok) {
        await get().refreshBridgeStatus();
      }
      return res;
    },

    revokeBridgeClient: async (clientId) => {
      const res = await revokeBridgeClientRuntime(clientId);
      if (res.ok) {
        await get().refreshBridgeStatus();
      }
      return res;
    },

    toggleMcpServer: (serverId) =>
      commit((s) => {
        const nextErrors = { ...s.mcpServerErrors };
        delete nextErrors[serverId];
        return {
          mcpServerErrors: nextErrors,
          mcpServers: s.mcpServers.map((srv) =>
            srv.id === serverId
              ? {
                  ...srv,
                  enabled: !srv.enabled,
                  status: 'disconnected'
                }
              : srv
          )
        };
      }),

    removeMcpServer: (serverId) =>
      commit((s) => {
        const nextErrors = { ...s.mcpServerErrors };
        delete nextErrors[serverId];
        return {
          mcpServerErrors: nextErrors,
          mcpServers: s.mcpServers.filter((srv) => srv.id !== serverId)
        };
      }),

    pingMcpServer: async (serverId) => {
      const target = get().mcpServers.find((srv) => srv.id === serverId);
      if (!target) {
        return { ok: false, latencyMs: 0, error: '未找到指定的 MCP 服务' };
      }

      const res = await pingExternalMcpServer(target);
      await commit((s) => {
        const nextErrors = { ...s.mcpServerErrors };
        if (res.ok) {
          delete nextErrors[serverId];
        } else {
          nextErrors[serverId] = res.error || '连接失败';
        }
        return {
          mcpServerErrors: nextErrors,
          mcpServers: s.mcpServers.map((srv) =>
            srv.id === serverId
              ? res.ok
                ? {
                    ...srv,
                    enabled: true,
                    status: 'connected',
                    toolCount: res.toolCount,
                    lastCheckedMs: res.latencyMs
                  }
                : {
                    ...srv,
                    status: 'error',
                    lastCheckedMs:
                      res.latencyMs > 0 ? res.latencyMs : srv.lastCheckedMs
                  }
              : srv
          )
        };
      });

      return {
        ok: res.ok,
        latencyMs: res.latencyMs,
        toolCount: res.toolCount,
        error: res.error
      };
    },

    replaceMcpServers: (servers) => commit(() => ({ mcpServers: servers })),

    addMcpServer: (entry) =>
      commit((s) => ({
        mcpServers: [...s.mcpServers, entry]
      })),

    addBlockedDomain: (pattern) => {
      const clean = pattern.trim();
      if (!clean) return;
      void commit((s) => {
        if (s.security.blockedDomains.includes(clean)) return {};
        return {
          security: {
            ...s.security,
            blockedDomains: [...s.security.blockedDomains, clean]
          }
        };
      });
    },

    removeBlockedDomain: (pattern) =>
      commit((s) => ({
        security: {
          ...s.security,
          blockedDomains: s.security.blockedDomains.filter((d) => d !== pattern)
        }
      })),

    addAllowedDomain: async (domain) => {
      const clean = domain.trim().toLowerCase().replace(/^www\./, '');
      if (!clean) return;
      await commit((s) => {
        if (s.security.allowedDomains.includes(clean)) return {};
        return {
          security: {
            ...s.security,
            allowedDomains: [...s.security.allowedDomains, clean]
          }
        };
      });
    },

    removeAllowedDomain: (domain) =>
      commit((s) => ({
        security: {
          ...s.security,
          allowedDomains: s.security.allowedDomains.filter((d) => d !== domain)
        }
      })),

    setRedactSensitiveFields: (enabled) =>
      commit((s) => ({
        security: { ...s.security, redactSensitiveFields: enabled }
      })),

    toggleShortcut: (shortcutId) =>
      commit((s) => ({
        shortcuts: s.shortcuts.map((item) =>
          item.id === shortcutId ? { ...item, enabled: !item.enabled } : item
        )
      })),

    addShortcut: (item) =>
      commit((s) => ({
        shortcuts: [
          ...s.shortcuts,
          {
            ...item,
            command: normalizeSlashCommand(item.command) || item.command,
            id: `sc-${Date.now().toString(36)}`,
            runCount: 0,
            updatedAt: Date.now()
          }
        ]
      })),

    updateShortcut: (shortcutId, patch) =>
      commit((s) => ({
        shortcuts: s.shortcuts.map((item) => {
          if (item.id !== shortcutId) return item;
          const nextCommand =
            patch.command !== undefined
              ? normalizeSlashCommand(patch.command) || item.command
              : item.command;
          return {
            ...item,
            ...patch,
            command: nextCommand,
            updatedAt: Date.now()
          };
        })
      })),

    incrementShortcutRunCount: (shortcutId) =>
      commit((s) => ({
        shortcuts: s.shortcuts.map((item) =>
          item.id === shortcutId
            ? { ...item, runCount: (item.runCount || 0) + 1 }
            : item
        )
      })),

    removeShortcut: (shortcutId) =>
      commit((s) => ({
        shortcuts: s.shortcuts.filter((item) => item.id !== shortcutId)
      })),

    toggleScheduledTask: (taskId) => {
      void commit((s) => ({
        scheduledTasks: s.scheduledTasks.map((task) =>
          task.id === taskId ? { ...task, enabled: !task.enabled } : task
        )
      })).then(() => {
        void syncScheduledTasks();
      });
    },

    addScheduledTask: (item) => {
      const id = `task-${Date.now().toString(36)}`;
      const normalized = sanitizeScheduledTaskItem(
        {
          ...item,
          id,
          lastRunAt: '尚未执行',
          cronLabel: item.cronLabel?.trim() || formatScheduledTaskCronLabel(item)
        },
        get().scheduledTasks.length
      );
      void commit((s) => ({
        scheduledTasks: [...s.scheduledTasks, normalized]
      })).then(() => {
        void syncScheduledTasks();
      });
      return id;
    },

    updateScheduledTask: (taskId, patch) => {
      void commit((s) => ({
        scheduledTasks: s.scheduledTasks.map((task, idx) => {
          if (task.id !== taskId) return task;
          const merged: Partial<ScheduledTaskItem> = { ...task, ...patch };
          const shouldRecomputeLabel =
            patch.cronLabel === undefined &&
            (patch.scheduleType !== undefined ||
              patch.intervalMinutes !== undefined ||
              patch.timeOfDay !== undefined ||
              patch.weekdays !== undefined);
          if (shouldRecomputeLabel) {
            merged.cronLabel = formatScheduledTaskCronLabel(merged);
          }
          return sanitizeScheduledTaskItem(merged, idx);
        })
      })).then(() => {
        void syncScheduledTasks();
      });
    },

    removeScheduledTask: (taskId) => {
      void commit((s) => ({
        scheduledTasks: s.scheduledTasks.filter((task) => task.id !== taskId)
      })).then(() => {
        void syncScheduledTasks();
      });
    },

    recordScheduledTaskRun: (taskId, result) => {
      const ts = result.timestamp ?? Date.now();
      let formattedTime = '刚刚';
      try {
        formattedTime = new Date(ts).toLocaleString('zh-CN', { hour12: false });
      } catch {
        // 保留默认时间文本
      }
      void commit((s) => ({
        scheduledTasks: s.scheduledTasks.map((task) =>
          task.id === taskId
            ? {
                ...task,
                lastRunStatus: result.status,
                lastRunSummary: result.summary,
                lastRunTimestamp: ts,
                lastRunAt: formattedTime
              }
            : task
        )
      }));
    }
  };
});
