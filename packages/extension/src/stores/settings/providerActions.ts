import {
  createProviderFromPreset,
  deriveCapabilities,
  inferAutoModelMeta,
  resolveModelMeta,
  type ModelCapability,
  type ModelDescriptor,
  type ProviderConfig
} from '@gemini-chrome/shared';
import {
  fetchProviderModels as fetchProviderModelsRemote,
  pingProvider as pingProviderRemote
} from '../../llm';
import { getT } from '../../i18n/runtimeLocale';
import {
  getCachedModelCatalogSync,
  updateModelCatalogFromRemote
} from '../../lib/modelCatalogCache';
import { inferModelCapabilities } from '../../llm/providers/shared';
import {
  buildInitialModelsForCustom,
  buildUniqueId,
  buildUniqueName
} from './settingsHelpers';
import {
  DEFAULT_BASE_URL_BY_PROTOCOL,
  type CustomProviderProtocol,
  type SettingsCommitFn,
  type SettingsGetFn,
  type SettingsStoreState
} from './settingsTypes';

export function createProviderActions(
  set: (partial: Partial<SettingsStoreState>) => void,
  get: SettingsGetFn,
  commit: SettingsCommitFn
): Pick<
  SettingsStoreState,
  | 'addPresetProvider'
  | 'addCustomProvider'
  | 'updateProvider'
  | 'removeProvider'
  | 'toggleProviderEnabled'
  | 'toggleModelEnabled'
  | 'updateModelConfig'
  | 'resetModelOverrides'
  | 'setProviderModelsEnabled'
  | 'addManualModel'
  | 'removeModel'
  | 'fetchProviderModels'
  | 'pingProvider'
  | 'refreshModelCatalog'
> {
  return {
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
      const baseName =
        input?.name?.trim() || getT()('runtime.settings.customProviderName');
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

    updateModelConfig: (providerId, modelId, patch) =>
      commit((s) => ({
        providers: s.providers.map((p) =>
          p.id !== providerId
            ? p
            : {
                ...p,
                models: p.models.map((m) => {
                  if (m.id !== modelId) return m;
                  const nextModel: ModelDescriptor = {
                    ...m,
                    smartConfig: patch.smartConfig,
                    overrides: patch.overrides
                  };
                  const resolved = resolveModelMeta(nextModel);
                  return {
                    ...nextModel,
                    capabilities: deriveCapabilities(m.capabilities, resolved),
                    contextWindow: resolved.contextWindow
                  };
                })
              }
        )
      })),

    resetModelOverrides: (providerId, modelId) =>
      commit((s) => ({
        providers: s.providers.map((p) =>
          p.id !== providerId
            ? p
            : {
                ...p,
                models: p.models.map((m) => {
                  if (m.id !== modelId) return m;
                  const nextModel: ModelDescriptor = {
                    ...m,
                    smartConfig: true,
                    overrides: undefined
                  };
                  const resolved = resolveModelMeta(nextModel);
                  return {
                    ...nextModel,
                    capabilities: deriveCapabilities(m.capabilities, resolved),
                    contextWindow: resolved.contextWindow
                  };
                })
              }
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
      const cachedCatalog = getCachedModelCatalogSync()?.catalog ?? null;
      void commit((s) => ({
        providers: s.providers.map((p) => {
          if (p.id !== providerId) return p;
          if (p.models.some((m) => m.id === cleanId)) return p;
          const inferred = capabilities ?? inferModelCapabilities(cleanId);
          const baseCaps: ModelCapability[] =
            inferred.length > 0 ? inferred : ['tools'];
          const autoMeta = inferAutoModelMeta({
            modelId: cleanId,
            protocol: p.protocol,
            providerHints: capabilities
              ? {
                  vision: capabilities.includes('vision'),
                  thinking: capabilities.includes('thinking')
                }
              : undefined,
            catalog: cachedCatalog
          });
          const nextModel: ModelDescriptor = {
            id: cleanId,
            label: cleanId,
            enabled: true,
            capabilities: baseCaps,
            contextWindow: autoMeta.contextWindow,
            autoMeta,
            smartConfig: true
          };
          const resolved = resolveModelMeta(nextModel);
          nextModel.capabilities = deriveCapabilities(baseCaps, resolved);
          return {
            ...p,
            models: [...p.models, nextModel]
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
        return {
          ok: false,
          added: 0,
          total: 0,
          error: getT()('runtime.settings.providerNotFound')
        };
      }

      const res = await fetchProviderModelsRemote(prov);
      if (!res.ok) {
        return {
          ok: false,
          added: 0,
          total: prov.models.length,
          error: res.error || getT()('runtime.settings.fetchModelsFailed')
        };
      }

      let added = 0;
      let total = prov.models.length;
      let autoEnabled = false;
      let autoSelectedModelId: string | null = null;

      await commit((s) => {
        const nextProviders = s.providers.map((p) => {
          if (p.id !== providerId) return p;
          const isFirstFetch = !p.enabled && p.models.length === 0;
          const existingMap = new Map(p.models.map((m) => [m.id, m]));
          const remoteIds = new Set<string>();
          const merged: ModelDescriptor[] = [];

          for (const remote of res.models) {
            remoteIds.add(remote.id);
            const existing = existingMap.get(remote.id);
            if (existing) {
              // 仅重算 autoMeta，绝不覆盖用户 overrides 与 smartConfig
              const updatedModel: ModelDescriptor = {
                ...existing,
                label: remote.label || existing.label,
                autoMeta: remote.autoMeta ?? existing.autoMeta
              };
              const resolved = resolveModelMeta(updatedModel);
              updatedModel.capabilities = deriveCapabilities(
                remote.capabilities,
                resolved
              );
              updatedModel.contextWindow = resolved.contextWindow;
              merged.push(updatedModel);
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

          // 首次拉取（关闭状态且原模型为空）成功后自动启用服务商并勾选首个可用模型
          if (isFirstFetch && merged.length > 0) {
            const preferred =
              merged.find(
                (m) =>
                  m.capabilities.includes('vision') ||
                  m.capabilities.includes('tools')
              ) ?? merged[0];
            autoSelectedModelId = preferred.id;
            autoEnabled = true;
            return {
              ...p,
              enabled: true,
              models: merged.map((m) =>
                m.id === preferred.id ? { ...m, enabled: true } : m
              )
            };
          }

          return { ...p, models: merged };
        });

        if (!autoEnabled || !autoSelectedModelId) {
          return { providers: nextProviders };
        }

        const nav = s.agentConfig.roles.navigator;
        if (nav.providerId.trim() && nav.modelId.trim()) {
          return { providers: nextProviders };
        }

        return {
          providers: nextProviders,
          agentConfig: {
            ...s.agentConfig,
            roles: {
              ...s.agentConfig.roles,
              navigator: { providerId, modelId: autoSelectedModelId! }
            }
          }
        };
      });
      return { ok: true, added, total, autoEnabled };
    },

    pingProvider: async (providerId) => {
      const prov = get().providers.find((p) => p.id === providerId);
      if (!prov) {
        return {
          ok: false,
          ms: 0,
          error: getT()('runtime.settings.providerNotFound')
        };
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

    refreshModelCatalog: async () => {
      const res = await updateModelCatalogFromRemote();
      if (res.ok && res.updatedAt) {
        set({ catalogUpdatedAt: res.updatedAt });
      }
      return res;
    }
  };
}
