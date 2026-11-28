import {
  BRIDGE_DEFAULT_WS_PORT,
  DEFAULT_AGENT_CONFIG,
  DEFAULT_MCP_BRIDGE_STATUS,
  DEFAULT_MCP_SERVERS,
  DEFAULT_PROVIDERS,
  DEFAULT_SCHEDULED_TASKS,
  DEFAULT_SECURITY_CONFIG,
  DEFAULT_SHORTCUTS,
  type AgentConfig,
  type BridgeRuntimeState,
  type McpBridgeStatus,
  type ModelRef,
  type PermissionMode,
  type ProviderConfig,
  type ScheduledTaskItem,
  type ScheduleType,
  type ShortcutItem,
  type ThinkingLevel
} from '@gemini-chrome/shared';
import { getT } from '../../i18n/runtimeLocale';
import { hasChromeStorage } from '../../lib/chrome';
import {
  formatScheduledTaskCronLabel,
  normalizeSlashCommand
} from '../../lib/shortcutWorkflow';
import {
  STORAGE_KEY,
  type PersistedSettings,
  type SettingsStoreState,
  type ThemeMode
} from './settingsTypes';

export function getDefaultSnapshot(): PersistedSettings {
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
    themeMode: 'system',
    uiLanguage: 'system',
    developerMode: false,
    providers,
    agentConfig: structuredClone(DEFAULT_AGENT_CONFIG),
    mcpBridgeStatus: structuredClone(DEFAULT_MCP_BRIDGE_STATUS),
    mcpServers: structuredClone(DEFAULT_MCP_SERVERS),
    security: structuredClone(DEFAULT_SECURITY_CONFIG),
    shortcuts: structuredClone(DEFAULT_SHORTCUTS),
    scheduledTasks: structuredClone(DEFAULT_SCHEDULED_TASKS),
    maxStepsLimitMigrated: true
  };
}

// 与 public/theme-boot.js 共用，页面首帧前同步读取以避免闪白
export const THEME_MIRROR_STORAGE_KEY = 'openside_theme_mode';

let activeThemeMode: ThemeMode = 'system';
let systemThemeListenerBound = false;

function prefersDark(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
    );
  } catch {
    return false;
  }
}

export function resolveThemeMode(mode: ThemeMode): 'light' | 'dark' {
  if (mode === 'light' || mode === 'dark') return mode;
  return prefersDark() ? 'dark' : 'light';
}

function bindSystemThemeListener(): void {
  if (systemThemeListenerBound || typeof window === 'undefined') return;
  if (typeof window.matchMedia !== 'function') return;
  systemThemeListenerBound = true;
  try {
    window
      .matchMedia('(prefers-color-scheme: dark)')
      .addEventListener('change', () => {
        if (activeThemeMode === 'system') applyThemeToDocument('system');
      });
  } catch {
    systemThemeListenerBound = false;
  }
}

export function applyThemeToDocument(mode: ThemeMode): void {
  activeThemeMode = mode;
  if (typeof document === 'undefined') return;
  const resolved = resolveThemeMode(mode);
  const root = document.documentElement;
  root.dataset.geminiMode = resolved;
  root.style.colorScheme = resolved;
  root.style.backgroundColor = resolved === 'dark' ? '#131314' : '#FFFFFF';
  bindSystemThemeListener();
  try {
    window.localStorage.setItem(THEME_MIRROR_STORAGE_KEY, mode);
  } catch {
    // 隐私模式等场景下 localStorage 不可用，仅影响首帧
  }
}

export function resolveRoleFallback(
  ref: ModelRef | undefined | null,
  providers: ProviderConfig[]
): ModelRef {
  const safeRef: ModelRef =
    ref && typeof ref === 'object'
      ? {
          providerId: typeof ref.providerId === 'string' ? ref.providerId : '',
          modelId: typeof ref.modelId === 'string' ? ref.modelId : ''
        }
      : { providerId: '', modelId: '' };

  if (!Array.isArray(providers) || providers.length === 0) {
    return { providerId: '', modelId: '' };
  }

  const targetProvider = safeRef.providerId.trim()
    ? providers.find((p) => p.id === safeRef.providerId)
    : undefined;

  if (!targetProvider || targetProvider.models.length === 0) {
    const fallbackProvider =
      providers.find((p) => p.enabled && p.models.some((m) => m.enabled)) ??
      providers.find((p) => p.enabled && p.models.length > 0) ??
      providers.find((p) => p.models.length > 0);
    if (!fallbackProvider) return { providerId: '', modelId: '' };
    const replacement =
      fallbackProvider.models.find((m) => m.enabled) ?? fallbackProvider.models[0];
    if (!replacement) return { providerId: '', modelId: '' };
    return {
      providerId: fallbackProvider.id,
      modelId: replacement.id
    };
  }

  if (safeRef.modelId.trim() && targetProvider.models.some((m) => m.id === safeRef.modelId)) {
    return safeRef;
  }
  const replacement =
    targetProvider.models.find((m) => m.enabled) ?? targetProvider.models[0];
  if (!replacement) return { providerId: '', modelId: '' };
  return {
    providerId: targetProvider.id,
    modelId: replacement.id
  };
}

export function sanitizeScheduledTaskItem(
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

  const t = getT();
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : `task-${idx + 1}`,
    title: typeof raw.title === 'string' ? raw.title : t('runtime.settings.unnamedTask'),
    cronLabel,
    prompt: typeof raw.prompt === 'string' ? raw.prompt : '',
    enabled: Boolean(raw.enabled),
    lastRunAt:
      typeof raw.lastRunAt === 'string'
        ? raw.lastRunAt
        : t('runtime.settings.taskNotRunYet'),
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

const VALID_THINKING_LEVELS: readonly ThinkingLevel[] = ['off', 'low', 'medium', 'high'];

// 旧版内置方案的默认 maxSteps，迁移时归零为不限制
const LEGACY_BUILTIN_DEFAULT_MAX_STEPS: Record<string, number> = {
  'profile-daily-aistudio': 25,
  'profile-local-cli': 30,
  'profile-relay-auto': 40
};

export function sanitizeThinkingLevel(
  val: unknown,
  fallback: ThinkingLevel = 'medium'
): ThinkingLevel {
  if (
    typeof val === 'string' &&
    (VALID_THINKING_LEVELS as readonly string[]).includes(val)
  ) {
    return val as ThinkingLevel;
  }
  return fallback;
}

interface LegacyProfileShape extends Partial<AgentConfig> {
  id?: string;
  name?: string;
  description?: string;
}

type RawPersistedSnapshot = Partial<PersistedSettings> & {
  profiles?: LegacyProfileShape[];
  activeProfileId?: string;
};

function sanitizeAgentConfig(
  source: LegacyProfileShape | undefined,
  defaults: AgentConfig,
  providers: ProviderConfig[],
  needsMaxStepsMigration: boolean
): AgentConfig {
  const safeSource = source && typeof source === 'object' ? source : {};
  const rawRoles =
    safeSource.roles && typeof safeSource.roles === 'object'
      ? safeSource.roles
      : defaults.roles;
  const navigatorThinking = sanitizeThinkingLevel(
    rawRoles.navigatorThinking,
    'medium'
  );
  // 兼容旧版 plannerThinking 布尔字段：true -> medium，false -> off；非法值回落默认值
  const plannerThinkingLevel =
    rawRoles.plannerThinkingLevel !== undefined
      ? sanitizeThinkingLevel(rawRoles.plannerThinkingLevel, 'medium')
      : typeof rawRoles.plannerThinking === 'boolean'
        ? rawRoles.plannerThinking
          ? 'medium'
          : 'off'
        : 'medium';

  const legacyDefaultMaxSteps =
    needsMaxStepsMigration && typeof safeSource.id === 'string'
      ? LEGACY_BUILTIN_DEFAULT_MAX_STEPS[safeSource.id]
      : undefined;
  const maxSteps =
    legacyDefaultMaxSteps !== undefined && safeSource.maxSteps === legacyDefaultMaxSteps
      ? 0
      : typeof safeSource.maxSteps === 'number' &&
          Number.isFinite(safeSource.maxSteps) &&
          safeSource.maxSteps >= 0
        ? Math.round(safeSource.maxSteps)
        : defaults.maxSteps;

  const rawAuto =
    safeSource.autoApprove && typeof safeSource.autoApprove === 'object'
      ? safeSource.autoApprove
      : defaults.autoApprove;

  return {
    permissionMode: (safeSource.permissionMode === 'auto' ||
    safeSource.permissionMode === 'full'
      ? safeSource.permissionMode
      : defaults.permissionMode) as PermissionMode,
    roles: {
      useSeparateRoleModels:
        typeof rawRoles.useSeparateRoleModels === 'boolean'
          ? rawRoles.useSeparateRoleModels
          : false,
      navigator: resolveRoleFallback(rawRoles.navigator, providers),
      navigatorThinking,
      planner: resolveRoleFallback(rawRoles.planner, providers),
      plannerThinking: plannerThinkingLevel !== 'off',
      plannerThinkingLevel,
      smallFast: resolveRoleFallback(rawRoles.smallFast, providers)
    },
    autoApprove: {
      readPage:
        typeof rawAuto.readPage === 'boolean'
          ? rawAuto.readPage
          : defaults.autoApprove.readPage,
      clickAndInput:
        typeof rawAuto.clickAndInput === 'boolean'
          ? rawAuto.clickAndInput
          : defaults.autoApprove.clickAndInput,
      formSubmit:
        typeof rawAuto.formSubmit === 'boolean'
          ? rawAuto.formSubmit
          : defaults.autoApprove.formSubmit,
      executeJs:
        typeof rawAuto.executeJs === 'boolean'
          ? rawAuto.executeJs
          : defaults.autoApprove.executeJs
    },
    temperature:
      typeof safeSource.temperature === 'number' &&
      Number.isFinite(safeSource.temperature) &&
      safeSource.temperature >= 0 &&
      safeSource.temperature <= 2
        ? safeSource.temperature
        : defaults.temperature,
    maxSteps,
    maxRetries:
      typeof safeSource.maxRetries === 'number' &&
      Number.isInteger(safeSource.maxRetries) &&
      safeSource.maxRetries >= 0 &&
      safeSource.maxRetries <= 10
        ? safeSource.maxRetries
        : defaults.maxRetries
  };
}

/**
 * 清洗并平滑迁移本地持久化配置，保留既有密钥、模型与白名单设置。
 */
export function sanitizeSnapshot(
  raw: RawPersistedSnapshot | null | undefined
): PersistedSettings {
  const defaults = getDefaultSnapshot();
  if (!raw || typeof raw !== 'object') {
    return defaults;
  }

  const experimentalWebEnabled =
    typeof __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ !== 'undefined' &&
    __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ === true;

  // 判定依据：仅当存储中无快照或 providers 数组为空时（全新安装/空配置）才回退新默认值；老用户已有快照原样保留模型与开关
  const rawProviders =
    Array.isArray(raw.providers) && raw.providers.length > 0
      ? raw.providers
      : defaults.providers;

  const needsMaxStepsMigration = raw.maxStepsLimitMigrated !== true;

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

  let rawAgentConfig: LegacyProfileShape | undefined;
  if (raw.agentConfig && typeof raw.agentConfig === 'object') {
    rawAgentConfig = raw.agentConfig;
  } else if (Array.isArray(raw.profiles) && raw.profiles.length > 0) {
    rawAgentConfig =
      raw.profiles.find(
        (p) => p && typeof p === 'object' && p.id === raw.activeProfileId
      ) ?? raw.profiles[0];
  }

  const agentConfig = sanitizeAgentConfig(
    rawAgentConfig,
    defaults.agentConfig,
    providers,
    needsMaxStepsMigration
  );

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
    themeMode:
      raw.themeMode === 'dark' || raw.themeMode === 'light' ? raw.themeMode : 'system',
    uiLanguage:
      raw.uiLanguage === 'zh' || raw.uiLanguage === 'en' ? raw.uiLanguage : 'system',
    developerMode: typeof raw.developerMode === 'boolean' ? raw.developerMode : false,
    providers,
    agentConfig,
    mcpBridgeStatus,
    mcpServers: Array.isArray(raw.mcpServers) ? raw.mcpServers : defaults.mcpServers,
    security: raw.security ?? defaults.security,
    shortcuts,
    scheduledTasks,
    maxStepsLimitMigrated: true
  };
}

export async function persistSnapshot(snapshot: PersistedSettings): Promise<void> {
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

export async function loadSnapshot(): Promise<PersistedSettings> {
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

export function buildBridgeStatePatch(
  prev: Pick<SettingsStoreState, 'providers' | 'mcpBridgeStatus'>,
  runtime: BridgeRuntimeState
): Pick<SettingsStoreState, 'bridgeRuntime' | 'mcpBridgeStatus' | 'providers'> {
  const t = getT();
  const cliReady = Boolean(runtime.nativeMessagingReady && runtime.cliInstalled);
  const cliHint = cliReady
    ? runtime.cliVersion
      ? t('runtime.settings.cliDetectedWithVersion', { version: runtime.cliVersion })
      : t('runtime.settings.cliDetectedReady')
    : runtime.nativeMessagingReady
      ? t('runtime.settings.cliHostOnlineNoCmd')
      : t('runtime.settings.cliHostOffline');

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

export function extractPersisted(state: SettingsStoreState): PersistedSettings {
  return {
    themeMode: state.themeMode,
    uiLanguage: state.uiLanguage,
    developerMode: Boolean(state.developerMode),
    providers: state.providers.map((prov) =>
      prov.id === 'local-gemini-cli' || prov.protocol === 'gemini-cli'
        ? { ...prov, cliHostReady: false }
        : prov
    ),
    agentConfig: state.agentConfig,
    mcpBridgeStatus: {
      localServerEnabled: state.mcpBridgeStatus.localServerEnabled,
      nativeMessagingReady: false,
      wsPort: state.mcpBridgeStatus.wsPort,
      connectedClients: []
    },
    mcpServers: state.mcpServers,
    security: state.security,
    shortcuts: state.shortcuts,
    scheduledTasks: state.scheduledTasks,
    maxStepsLimitMigrated: state.maxStepsLimitMigrated
  };
}
