import { create } from 'zustand';
import {
  DEFAULT_MCP_BRIDGE_STATUS,
  DEFAULT_MCP_SERVERS,
  DEFAULT_PROFILES,
  DEFAULT_PROVIDERS,
  DEFAULT_SCHEDULED_TASKS,
  DEFAULT_SECURITY_CONFIG,
  DEFAULT_SHORTCUTS,
  type AgentProfile,
  type AutoApprovePolicy,
  type McpBridgeStatus,
  type McpServerEntry,
  type ModelCapability,
  type ModelRef,
  type PermissionMode,
  type ProviderConfig,
  type ScheduledTaskItem,
  type SecurityConfig,
  type ShortcutItem
} from '@gemini-chrome/shared';
import { hasChromeStorage } from '../lib/chrome';
import {
  fetchProviderModels as fetchProviderModelsRemote,
  pingProvider as pingProviderRemote
} from '../llm';

export type ThemeMode = 'light' | 'dark';

const STORAGE_KEY = 'gemini_chrome_settings_v1';

export interface PersistedSettings {
  themeMode: ThemeMode;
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
      list.push({
        key: `${prov.id}::${model.id}`,
        providerId: prov.id,
        providerName: prov.name,
        modelId: model.id,
        label: `${prov.name} · ${model.id}`
      });
    }
  }
  return list;
}

function getDefaultSnapshot(): PersistedSettings {
  return {
    themeMode: 'light',
    providers: structuredClone(DEFAULT_PROVIDERS),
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

function sanitizeSnapshot(raw: Partial<PersistedSettings> | null | undefined): PersistedSettings {
  const defaults = getDefaultSnapshot();
  if (!raw || typeof raw !== 'object') {
    return defaults;
  }
  const profiles =
    Array.isArray(raw.profiles) && raw.profiles.length > 0 ? raw.profiles : defaults.profiles;
  const activeProfileId = profiles.some((p) => p.id === raw.activeProfileId)
    ? (raw.activeProfileId as string)
    : profiles[0].id;

  return {
    themeMode: raw.themeMode === 'dark' ? 'dark' : 'light',
    providers:
      Array.isArray(raw.providers) && raw.providers.length > 0
        ? raw.providers
        : defaults.providers,
    profiles,
    activeProfileId,
    mcpBridgeStatus: raw.mcpBridgeStatus ?? defaults.mcpBridgeStatus,
    mcpServers: Array.isArray(raw.mcpServers) ? raw.mcpServers : defaults.mcpServers,
    security: raw.security ?? defaults.security,
    shortcuts: Array.isArray(raw.shortcuts) ? raw.shortcuts : defaults.shortcuts,
    scheduledTasks: Array.isArray(raw.scheduledTasks)
      ? raw.scheduledTasks
      : defaults.scheduledTasks
  };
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

export interface SettingsStoreState extends PersistedSettings {
  hydrated: boolean;
  hydrate: () => Promise<void>;
  setThemeMode: (mode: ThemeMode) => void;
  toggleThemeMode: () => void;

  // 服务商与模型管理
  addCustomProvider: (input?: {
    name?: string;
    baseUrl?: string;
    apiKey?: string;
  }) => string;
  updateProvider: (providerId: string, patch: Partial<ProviderConfig>) => void;
  removeProvider: (providerId: string) => void;
  toggleProviderEnabled: (providerId: string) => void;
  toggleModelEnabled: (providerId: string, modelId: string) => void;
  addManualModel: (
    providerId: string,
    modelId: string,
    capabilities?: ModelCapability[]
  ) => void;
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

  // Profile 与角色路由管理
  setActiveProfile: (profileId: string) => void;
  createProfile: (name?: string) => string;
  cloneActiveProfile: (customName?: string) => string;
  deleteProfile: (profileId: string) => void;
  updateActiveProfile: (patch: Partial<AgentProfile>) => void;
  setActiveProfilePermissionMode: (mode: PermissionMode) => void;
  updateActiveProfileRole: (
    role: 'navigator' | 'planner' | 'smallFast',
    ref: ModelRef
  ) => void;
  setPlannerThinking: (enabled: boolean) => void;
  updateActiveProfileAutoApprove: (
    key: keyof AutoApprovePolicy,
    value: boolean
  ) => void;

  // MCP 桥接配置
  setLocalMcpServerEnabled: (enabled: boolean) => void;
  toggleMcpServer: (serverId: string) => void;
  pingMcpServer: (serverId: string) => Promise<number>;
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
  removeShortcut: (shortcutId: string) => void;
  toggleScheduledTask: (taskId: string) => void;
}

const initialSnapshot = getDefaultSnapshot();
applyThemeToDocument(initialSnapshot.themeMode);

let storageListenerRegistered = false;

function extractPersisted(state: SettingsStoreState): PersistedSettings {
  return {
    themeMode: state.themeMode,
    providers: state.providers,
    profiles: state.profiles,
    activeProfileId: state.activeProfileId,
    mcpBridgeStatus: state.mcpBridgeStatus,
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

    hydrate: async () => {
      const loaded = await loadSnapshot();
      applyThemeToDocument(loaded.themeMode);
      set({ ...loaded, hydrated: true });

      if (!storageListenerRegistered && typeof window !== 'undefined') {
        storageListenerRegistered = true;
        if (hasChromeStorage() && chrome.storage.onChanged) {
          chrome.storage.onChanged.addListener((changes, areaName) => {
            if (areaName !== 'local' || !changes[STORAGE_KEY]?.newValue) return;
            const next = sanitizeSnapshot(
              changes[STORAGE_KEY].newValue as Partial<PersistedSettings>
            );
            applyThemeToDocument(next.themeMode);
            set({ ...next, hydrated: true });
          });
        }
        window.addEventListener('storage', (event) => {
          if (event.key !== STORAGE_KEY || !event.newValue) return;
          try {
            const next = sanitizeSnapshot(
              JSON.parse(event.newValue) as Partial<PersistedSettings>
            );
            applyThemeToDocument(next.themeMode);
            set({ ...next, hydrated: true });
          } catch {
            // 忽略异常 JSON
          }
        });
      }
    },

    setThemeMode: (mode) => commit(() => ({ themeMode: mode })),

    toggleThemeMode: () =>
      commit((s) => ({ themeMode: s.themeMode === 'light' ? 'dark' : 'light' })),

    addCustomProvider: (input) => {
      const id = `custom-openai-${Date.now().toString(36)}`;
      const customCount =
        get().providers.filter((p) => !p.isBuiltin).length + 1;
      const newProvider: ProviderConfig = {
        id,
        name: input?.name?.trim() || `自定义中转 #${customCount}`,
        protocol: 'openai-compat',
        enabled: true,
        isBuiltin: false,
        apiKey: input?.apiKey ?? '',
        baseUrl: input?.baseUrl?.trim() || 'https://api.example-relay.dev/v1',
        lastPingStatus: 'idle',
        models: [
          {
            id: 'gemini-2.5-pro',
            label: 'gemini-2.5-pro',
            enabled: true,
            capabilities: ['vision', 'thinking', 'tools']
          },
          {
            id: 'gemini-2.5-flash',
            label: 'gemini-2.5-flash',
            enabled: true,
            capabilities: ['vision', 'tools']
          }
        ]
      };
      commit((s) => ({ providers: [...s.providers, newProvider] }));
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

    addManualModel: (providerId, modelId, capabilities = ['vision', 'tools']) => {
      const cleanId = modelId.trim();
      if (!cleanId) return;
      commit((s) => ({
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
                capabilities
              }
            ]
          };
        })
      }));
    },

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
          const merged = [...p.models];
          for (const remote of res.models) {
            const existing = existingMap.get(remote.id);
            if (!existing) {
              merged.push({ ...remote, enabled: true });
              added += 1;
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
                lastPingStatus: res.ok ? 'ok' : 'error'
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
      commit((s) => ({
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
      commit((s) => ({
        profiles: [...s.profiles, cloned],
        activeProfileId: newId
      }));
      return newId;
    },

    deleteProfile: (profileId) => {
      if (get().profiles.length <= 1) return;
      commit((s) => {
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

    setLocalMcpServerEnabled: (enabled) =>
      commit((s) => ({
        mcpBridgeStatus: { ...s.mcpBridgeStatus, localServerEnabled: enabled }
      })),

    toggleMcpServer: (serverId) =>
      commit((s) => ({
        mcpServers: s.mcpServers.map((srv) =>
          srv.id === serverId
            ? {
                ...srv,
                enabled: !srv.enabled,
                status: !srv.enabled ? 'connected' : 'disconnected'
              }
            : srv
        )
      })),

    pingMcpServer: async (serverId) => {
      await new Promise((r) => setTimeout(r, 240));
      const ms = Math.floor(14 + Math.random() * 48);
      commit((s) => ({
        mcpServers: s.mcpServers.map((srv) =>
          srv.id === serverId
            ? {
                ...srv,
                enabled: true,
                status: 'connected',
                toolCount: srv.toolCount ?? 8,
                lastCheckedMs: ms
              }
            : srv
        )
      }));
      return ms;
    },

    replaceMcpServers: (servers) => commit(() => ({ mcpServers: servers })),

    addMcpServer: (entry) =>
      commit((s) => ({
        mcpServers: [...s.mcpServers, entry]
      })),

    addBlockedDomain: (pattern) => {
      const clean = pattern.trim();
      if (!clean) return;
      commit((s) => {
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
            id: `sc-${Date.now().toString(36)}`,
            runCount: 0
          }
        ]
      })),

    removeShortcut: (shortcutId) =>
      commit((s) => ({
        shortcuts: s.shortcuts.filter((item) => item.id !== shortcutId)
      })),

    toggleScheduledTask: (taskId) =>
      commit((s) => ({
        scheduledTasks: s.scheduledTasks.map((task) =>
          task.id === taskId ? { ...task, enabled: !task.enabled } : task
        )
      }))
  };
});
