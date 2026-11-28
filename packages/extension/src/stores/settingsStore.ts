import { create } from 'zustand';
import type { ExtensionRuntimeMessage } from '@gemini-chrome/shared';
import {
  getDefaultBridgeRuntimeState,
  hasChromeRuntime,
  hasChromeStorage,
  hasNativeMessagingPermission
} from '../lib/chrome';
import { loadCachedModelCatalog } from '../lib/modelCatalogCache';
import { createProfileAndBridgeActions } from './settings/profileAndBridgeActions';
import { createProviderActions } from './settings/providerActions';
import { createSecurityAndScheduleActions } from './settings/securityAndScheduleActions';
import {
  applyThemeToDocument,
  buildBridgeStatePatch,
  extractPersisted,
  getDefaultSnapshot,
  loadSnapshot,
  persistSnapshot,
  sanitizeSnapshot
} from './settings/settingsPersistence';
import {
  getEnabledModelOptions,
  keyToModelRef,
  modelRefToKey,
  STORAGE_KEY,
  type AddCustomProviderInput,
  type CustomProviderProtocol,
  type EnabledModelOption,
  type PersistedSettings,
  type SettingsCommitFn,
  type SettingsStoreState,
  type ThemeMode,
  type UiLanguagePreference
} from './settings/settingsTypes';

export {
  getEnabledModelOptions,
  keyToModelRef,
  modelRefToKey,
  sanitizeSnapshot,
  type AddCustomProviderInput,
  type CustomProviderProtocol,
  type EnabledModelOption,
  type PersistedSettings,
  type SettingsStoreState,
  type ThemeMode,
  type UiLanguagePreference
};

const initialSnapshot = getDefaultSnapshot();
applyThemeToDocument(initialSnapshot.themeMode);

let storageListenerRegistered = false;
let bridgeListenerRegistered = false;

export const useSettingsStore = create<SettingsStoreState>((set, get) => {
  const commit: SettingsCommitFn = (updater) => {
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
    catalogUpdatedAt: null,
    bridgeRuntime: getDefaultBridgeRuntimeState(initialSnapshot.mcpBridgeStatus.wsPort),
    mcpServerErrors: {},

    hydrate: async () => {
      const [cachedCatalog, nativePermissionGranted] = await Promise.all([
        loadCachedModelCatalog(),
        hasNativeMessagingPermission()
      ]);
      const loaded = await loadSnapshot();
      applyThemeToDocument(loaded.themeMode);
      set({
        ...loaded,
        hydrated: true,
        catalogUpdatedAt: cachedCatalog?.updatedAt ?? null,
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

    setUiLanguage: (lang) => commit(() => ({ uiLanguage: lang })),

    setDeveloperMode: (enabled) => commit(() => ({ developerMode: enabled })),

    ...createProviderActions(set, get, commit),
    ...createProfileAndBridgeActions(set, get, commit),
    ...createSecurityAndScheduleActions(get, commit)
  };
});
