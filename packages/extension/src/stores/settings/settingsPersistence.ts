import {
  BRIDGE_DEFAULT_WS_PORT,
  buildDefaultReasoningLevels,
  DEFAULT_AGENT_CONFIG,
  DEFAULT_MCP_BRIDGE_STATUS,
  DEFAULT_MCP_SERVERS,
  DEFAULT_PROVIDERS,
  DEFAULT_SCHEDULED_TASKS,
  DEFAULT_SECURITY_CONFIG,
  DEFAULT_SHORTCUTS,
  deriveCapabilities,
  inferAutoModelMeta,
  resolveModelMeta,
  type AgentConfig,
  type BridgeRuntimeState,
  type McpBridgeStatus,
  type ModelCapability,
  type ModelDescriptor,
  type ModelMeta,
  type ModelMetaSource,
  type ModelRef,
  type PermissionMode,
  type ProviderConfig,
  type ProviderProtocol,
  type ReasoningLevel,
  type ScheduledTaskItem,
  type ScheduleType,
  type ShortcutItem
} from '@gemini-chrome/shared';
import { getT } from '../../i18n/runtimeLocale';
import { hasChromeStorage } from '../../lib/chrome';
import { getCachedModelCatalogSync } from '../../lib/modelCatalogCache';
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
      // 角色为空或全部服务商未启用时，不把带预置模型的禁用实验桥接设为默认回退
      (safeRef.providerId.trim()
        ? providers.find(
            (p) => p.models.length > 0 && p.protocol !== 'gemini-web-experimental'
          )
        : undefined);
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

// 旧版内置方案的默认 maxSteps，迁移时归零为不限制
const LEGACY_BUILTIN_DEFAULT_MAX_STEPS: Record<string, number> = {
  'profile-daily-aistudio': 25,
  'profile-local-cli': 30,
  'profile-relay-auto': 40
};

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

function toPositiveInt(val: unknown): number | undefined {
  if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return undefined;
  return Math.round(val);
}

const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function cloneSafePlainRecord(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (UNSAFE_OBJECT_KEYS.has(key)) continue;
    if (isPlainRecord(val)) {
      out[key] = cloneSafePlainRecord(val);
    } else if (Array.isArray(val)) {
      out[key] = val.map((item) =>
        isPlainRecord(item) ? cloneSafePlainRecord(item) : structuredClone(item)
      );
    } else {
      out[key] = structuredClone(val);
    }
  }
  return out;
}

function sanitizeReasoningLevels(raw: unknown): ReasoningLevel[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const result: ReasoningLevel[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isPlainRecord(item)) continue;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    // 旧数据中 params 为 {} 视为无自定义，迁移时删除 params
    const hasCustomParams =
      isPlainRecord(item.params) && Object.keys(item.params).length > 0;
    result.push({
      id,
      ...(hasCustomParams
        ? { params: cloneSafePlainRecord(item.params as Record<string, unknown>) }
        : {})
    });
  }
  return result;
}

function sanitizeModelMeta(raw: unknown): ModelMeta | undefined {
  if (!isPlainRecord(raw)) return undefined;
  const contextWindow = toPositiveInt(raw.contextWindow);
  const maxOutputTokens = toPositiveInt(raw.maxOutputTokens);
  const vision = typeof raw.vision === 'boolean' ? raw.vision : undefined;
  const reasoningTemplate = isPlainRecord(raw.reasoningTemplate)
    ? cloneSafePlainRecord(raw.reasoningTemplate)
    : undefined;
  const reasoningLevels = sanitizeReasoningLevels(raw.reasoningLevels);
  const defaultReasoningLevel =
    typeof raw.defaultReasoningLevel === 'string' && raw.defaultReasoningLevel.trim()
      ? raw.defaultReasoningLevel.trim()
      : undefined;
  const extraParams = isPlainRecord(raw.extraParams)
    ? cloneSafePlainRecord(raw.extraParams)
    : undefined;
  const source: ModelMetaSource | undefined =
    raw.source === 'provider' || raw.source === 'catalog' || raw.source === 'heuristic'
      ? raw.source
      : undefined;

  const meta: ModelMeta = {
    ...(contextWindow !== undefined ? { contextWindow } : {}),
    ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
    ...(vision !== undefined ? { vision } : {}),
    ...(reasoningTemplate !== undefined ? { reasoningTemplate } : {}),
    ...(reasoningLevels !== undefined ? { reasoningLevels } : {}),
    ...(defaultReasoningLevel !== undefined ? { defaultReasoningLevel } : {}),
    ...(extraParams !== undefined ? { extraParams } : {}),
    ...(source !== undefined ? { source } : {})
  };
  return Object.keys(meta).length > 0 ? meta : undefined;
}

function sanitizeModelDescriptor(
  raw: unknown,
  protocol: ProviderProtocol
): ModelDescriptor | null {
  if (!isPlainRecord(raw)) return null;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!id) return null;

  const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : id;
  const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : true;
  const legacyCaps: ModelCapability[] = Array.isArray(raw.capabilities)
    ? raw.capabilities.filter(
        (c): c is ModelCapability => c === 'vision' || c === 'thinking' || c === 'tools'
      )
    : ['tools'];
  const legacyContextWindow = toPositiveInt(raw.contextWindow);

  const sanitizedAutoMeta = sanitizeModelMeta(raw.autoMeta);
  const autoMeta =
    sanitizedAutoMeta ??
    inferAutoModelMeta({
      modelId: id,
      protocol,
      providerHints: {
        ...(legacyContextWindow !== undefined ? { contextWindow: legacyContextWindow } : {}),
        ...(legacyCaps.includes('vision') ? { vision: true } : {}),
        ...(legacyCaps.includes('thinking') ? { thinking: true } : {})
      },
      catalog: getCachedModelCatalogSync()?.catalog ?? null
    });

  let overrides = sanitizeModelMeta(raw.overrides);
  let smartConfig = typeof raw.smartConfig === 'boolean' ? raw.smartConfig : true;

  // 迁移旧版 manualThinking：关闭智能配置并按布尔值映射推理档位
  if (
    typeof raw.manualThinking === 'boolean' &&
    raw.smartConfig === undefined &&
    raw.overrides === undefined
  ) {
    smartConfig = false;
    if (raw.manualThinking) {
      const defaults = buildDefaultReasoningLevels(protocol, id, true);
      overrides = {
        reasoningLevels: defaults.reasoningLevels,
        ...(defaults.defaultReasoningLevel
          ? { defaultReasoningLevel: defaults.defaultReasoningLevel }
          : {})
      };
    } else {
      overrides = {
        reasoningLevels: []
      };
    }
  }

  const descriptor: ModelDescriptor = {
    id,
    label,
    enabled,
    capabilities: legacyCaps,
    ...(legacyContextWindow !== undefined ? { contextWindow: legacyContextWindow } : {}),
    autoMeta,
    ...(overrides ? { overrides } : {}),
    smartConfig
  };
  const resolved = resolveModelMeta(descriptor);
  descriptor.capabilities = deriveCapabilities(legacyCaps, resolved);
  if (resolved.contextWindow !== undefined) {
    descriptor.contextWindow = resolved.contextWindow;
  } else {
    delete descriptor.contextWindow;
  }
  return descriptor;
}

interface LegacyRolesShape {
  useSeparateRoleModels?: boolean;
  navigator?: ModelRef;
  navigatorThinking?: string;
  planner?: ModelRef;
  plannerThinking?: boolean;
  plannerThinkingLevel?: string;
  smallFast?: ModelRef;
}

interface LegacyProfileShape extends Omit<Partial<AgentConfig>, 'roles'> {
  id?: string;
  name?: string;
  description?: string;
  roles?: LegacyRolesShape;
}

type RawPersistedSnapshot = Partial<PersistedSettings> & {
  profiles?: LegacyProfileShape[];
  activeProfileId?: string;
};

function mapLegacyThinkingToLevel(
  legacyVal: unknown,
  providers: ProviderConfig[],
  ref: ModelRef
): string | undefined {
  if (typeof legacyVal !== 'string' && typeof legacyVal !== 'boolean') return undefined;
  const prov = providers.find((p) => p.id === ref.providerId);
  const model = prov?.models.find((m) => m.id === ref.modelId);
  if (!model) return undefined;
  const meta = resolveModelMeta(model);
  if (meta.reasoningLevels.length === 0) return undefined;

  const target =
    typeof legacyVal === 'boolean' ? (legacyVal ? 'medium' : 'off') : legacyVal;
  const candidateIds = target === 'off' ? ['disabled', 'off'] : [target];
  for (const cid of candidateIds) {
    if (meta.reasoningLevels.some((l) => l.id === cid)) {
      return cid;
    }
  }
  return undefined;
}

function sanitizeAgentConfig(
  source: LegacyProfileShape | undefined,
  defaults: AgentConfig,
  providers: ProviderConfig[],
  needsMaxStepsMigration: boolean
): AgentConfig {
  const safeSource = source && typeof source === 'object' ? source : {};
  const rawRoles: LegacyRolesShape =
    safeSource.roles && typeof safeSource.roles === 'object'
      ? safeSource.roles
      : defaults.roles;

  const navigatorRef = resolveRoleFallback(rawRoles.navigator, providers);
  const plannerRef = resolveRoleFallback(rawRoles.planner, providers);
  const smallFastRef = resolveRoleFallback(rawRoles.smallFast, providers);

  const modelReasoningLevels: Record<string, string> = {};
  if (isPlainRecord(safeSource.modelReasoningLevels)) {
    for (const [k, v] of Object.entries(safeSource.modelReasoningLevels)) {
      if (typeof k === 'string' && k.trim() && typeof v === 'string' && v.trim()) {
        modelReasoningLevels[k] = v.trim();
      }
    }
  }

  // 迁移旧版角色级思考强度到按模型记住的映射表
  const navKey = `${navigatorRef.providerId}::${navigatorRef.modelId}`;
  if (!modelReasoningLevels[navKey] && rawRoles.navigatorThinking !== undefined) {
    const mapped = mapLegacyThinkingToLevel(rawRoles.navigatorThinking, providers, navigatorRef);
    if (mapped) modelReasoningLevels[navKey] = mapped;
  }
  const plannerKey = `${plannerRef.providerId}::${plannerRef.modelId}`;
  const legacyPlannerVal =
    rawRoles.plannerThinkingLevel !== undefined
      ? rawRoles.plannerThinkingLevel
      : rawRoles.plannerThinking;
  if (!modelReasoningLevels[plannerKey] && legacyPlannerVal !== undefined) {
    const mapped = mapLegacyThinkingToLevel(legacyPlannerVal, providers, plannerRef);
    if (mapped) modelReasoningLevels[plannerKey] = mapped;
  }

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
      navigator: navigatorRef,
      planner: plannerRef,
      smallFast: smallFastRef
    },
    modelReasoningLevels,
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

function isWebBridgeProvider(prov: ProviderConfig): boolean {
  return (
    prov.id === 'gemini-web-bridge' ||
    prov.protocol === 'gemini-web-experimental'
  );
}

function mergeExperimentalWebBridgeProvider(
  migratedProviders: ProviderConfig[],
  defaultProviders: ProviderConfig[]
): ProviderConfig[] {
  const defaultWebProvider = defaultProviders.find(isWebBridgeProvider);
  if (!defaultWebProvider) return migratedProviders;

  let hasWebProvider = false;
  const nextProviders = migratedProviders.map((prov) => {
    if (!isWebBridgeProvider(prov)) return prov;
    hasWebProvider = true;
    // 老版本快照中该内置项模型为空时，用默认预置模型补齐并保留原开关
    if (prov.models.length === 0 && defaultWebProvider.models.length > 0) {
      return {
        ...prov,
        models: structuredClone(defaultWebProvider.models)
      };
    }
    // 升级旧版仅纯文本预置的 gemini-web-session 能力标签
    const upgradedModels = prov.models.map((m) =>
      m.id === 'gemini-web-session' && m.capabilities.length === 0
        ? {
            ...m,
            capabilities: Array.from(
              new Set([...m.capabilities, 'vision' as const, 'tools' as const])
            )
          }
        : m
    );
    return {
      ...prov,
      models: upgradedModels
    };
  });

  if (!hasWebProvider) {
    nextProviders.push({
      ...structuredClone(defaultWebProvider),
      enabled: false
    });
  }

  return nextProviders;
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
    const baseProv =
      prov.id === 'openai-compat-relay' && prov.name === 'OpenAI 兼容中转'
        ? { ...prov, name: '自定义' }
        : prov.id === 'local-gemini-cli' || prov.protocol === 'gemini-cli'
          ? {
              ...prov,
              cliHostReady: false,
              cliAccountHint:
                typeof prov.cliAccountHint === 'string' &&
                prov.cliAccountHint.includes('阶段 4')
                  ? '通过 Native Messaging 复用本机 Gemini CLI 宿主'
                  : prov.cliAccountHint
            }
          : prov;

    const sanitizedModels = Array.isArray(baseProv.models)
      ? baseProv.models
          .map((m) => sanitizeModelDescriptor(m, baseProv.protocol))
          .filter((m): m is ModelDescriptor => m !== null)
      : [];

    return {
      ...baseProv,
      models: sanitizedModels
    };
  });

  const providers = experimentalWebEnabled
    ? mergeExperimentalWebBridgeProvider(migratedProviders, defaults.providers)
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
