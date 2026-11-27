import {
  BRIDGE_DEFAULT_WS_PORT,
  type AgentProfile,
  type BridgeRuntimeState
} from '@gemini-chrome/shared';
import {
  getBridgeStatus,
  hasChromeRuntime,
  hasNativeMessagingPermission,
  pingExternalMcpServer,
  reconnectBridge as reconnectBridgeRuntime,
  revokeBridgeClient as revokeBridgeClientRuntime,
  updateBridgeConfig
} from '../../lib/chrome';
import { getT } from '../../i18n/runtimeLocale';
import { buildBridgeStatePatch } from './settingsPersistence';
import type {
  SettingsCommitFn,
  SettingsGetFn,
  SettingsSetFn,
  SettingsStoreState
} from './settingsTypes';

export function createProfileAndBridgeActions(
  set: SettingsSetFn,
  get: SettingsGetFn,
  commit: SettingsCommitFn
): Pick<
  SettingsStoreState,
  | 'setActiveProfile'
  | 'createProfile'
  | 'cloneActiveProfile'
  | 'deleteProfile'
  | 'updateActiveProfile'
  | 'setActiveProfilePermissionMode'
  | 'setUseSeparateRoleModels'
  | 'updateActiveProfileRole'
  | 'setNavigatorThinkingLevel'
  | 'setPlannerThinkingLevel'
  | 'updateActiveProfileAutoApprove'
  | 'refreshBridgeStatus'
  | 'reconnectBridge'
  | 'setLocalMcpServerEnabled'
  | 'setBridgeWsPort'
  | 'revokeBridgeClient'
  | 'toggleMcpServer'
  | 'removeMcpServer'
  | 'pingMcpServer'
  | 'replaceMcpServers'
  | 'addMcpServer'
> {
  return {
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
        name: name?.trim() || getT()('runtime.settings.customProfileName', { count })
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
        name:
          customName?.trim() ||
          getT()('runtime.settings.profileCopyName', { name: base.name })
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

    setNavigatorThinkingLevel: (level) =>
      commit((s) => ({
        profiles: s.profiles.map((p) =>
          p.id === s.activeProfileId
            ? { ...p, roles: { ...p.roles, navigatorThinking: level } }
            : p
        )
      })),

    setPlannerThinkingLevel: (level) =>
      commit((s) => ({
        profiles: s.profiles.map((p) =>
          p.id === s.activeProfileId
            ? {
                ...p,
                roles: {
                  ...p.roles,
                  plannerThinking: level !== 'off',
                  plannerThinkingLevel: level
                }
              }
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
        return { ok: false, error: getT()('runtime.settings.invalidWsPort') };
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
        return {
          ok: false,
          latencyMs: 0,
          error: getT()('runtime.settings.mcpServerNotFound')
        };
      }

      const res = await pingExternalMcpServer(target);
      await commit((s) => {
        const nextErrors = { ...s.mcpServerErrors };
        if (res.ok) {
          delete nextErrors[serverId];
        } else {
          nextErrors[serverId] = res.error || getT()('runtime.settings.mcpConnectFailed');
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
      }))
  };
}
