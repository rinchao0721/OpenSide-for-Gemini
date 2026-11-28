import { useMemo, useState } from 'react';
import {
  PROVIDER_PRESETS,
  type ModelDescriptor,
  type ProviderPreset
} from '@gemini-chrome/shared';
import { useT } from '../../i18n';
import { requestNativeMessagingPermission } from '../../lib/chrome';
import { isLocalhostUrl } from '../../llm/providers/shared';
import {
  useSettingsStore,
  type CustomProviderProtocol
} from '../../stores/settingsStore';
import { CustomProviderDialog } from './models/CustomProviderDialog';
import { ModelConfigDialog } from './models/ModelConfigDialog';
import { ModelListSection } from './models/ModelListSection';
import { CUSTOM_PROTOCOL_DEFAULTS, getProtocolLabel } from './models/modelUtils';
import { PresetCatalogView } from './models/PresetCatalogView';
import { ProviderAuthSection } from './models/ProviderAuthSection';
import { ProviderDetailHeader } from './models/ProviderDetailHeader';
import { ProviderSidebar } from './models/ProviderSidebar';

export function ModelsTab({ onNotify }: { onNotify: (msg: string) => void }) {
  const { t } = useT();
  const providers = useSettingsStore((s) => s.providers);
  const bridgeRuntime = useSettingsStore((s) => s.bridgeRuntime);
  const refreshBridgeStatus = useSettingsStore((s) => s.refreshBridgeStatus);
  const reconnectBridge = useSettingsStore((s) => s.reconnectBridge);
  const addPresetProvider = useSettingsStore((s) => s.addPresetProvider);
  const addCustomProvider = useSettingsStore((s) => s.addCustomProvider);
  const updateProvider = useSettingsStore((s) => s.updateProvider);
  const removeProvider = useSettingsStore((s) => s.removeProvider);
  const toggleProviderEnabled = useSettingsStore((s) => s.toggleProviderEnabled);
  const toggleModelEnabled = useSettingsStore((s) => s.toggleModelEnabled);
  const updateModelConfig = useSettingsStore((s) => s.updateModelConfig);
  const resetModelOverrides = useSettingsStore((s) => s.resetModelOverrides);
  const setProviderModelsEnabled = useSettingsStore(
    (s) => s.setProviderModelsEnabled
  );
  const addManualModel = useSettingsStore((s) => s.addManualModel);
  const removeModel = useSettingsStore((s) => s.removeModel);
  const fetchProviderModels = useSettingsStore((s) => s.fetchProviderModels);
  const pingProvider = useSettingsStore((s) => s.pingProvider);
  const catalogUpdatedAt = useSettingsStore((s) => s.catalogUpdatedAt);
  const refreshModelCatalog = useSettingsStore((s) => s.refreshModelCatalog);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>(providers[0]?.id ?? '');
  const [catalogViewOpen, setCatalogViewOpen] = useState(false);
  const [presetSearch, setPresetSearch] = useState('');
  const [editingModelId, setEditingModelId] = useState<string | null>(null);
  const [catalogUpdating, setCatalogUpdating] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [showKey, setShowKey] = useState(false);
  const [manualModelOpen, setManualModelOpen] = useState(false);
  const [manualModelId, setManualModelId] = useState('');

  // 模型列表搜索与读图筛选状态
  const [modelSearch, setModelSearch] = useState('');
  const [visionOnly, setVisionOnly] = useState(false);

  // 自定义供应商弹窗状态
  const [customDialogOpen, setCustomDialogOpen] = useState(false);
  const [customProtocol, setCustomProtocol] =
    useState<CustomProviderProtocol>('openai-compat');
  const [customName, setCustomName] = useState(() =>
    t('options.models.placeholders.customDefaultName')
  );
  const [customBaseUrl, setCustomBaseUrl] = useState(
    CUSTOM_PROTOCOL_DEFAULTS['openai-compat'].baseUrl
  );
  const [customBaseUrlTouched, setCustomBaseUrlTouched] = useState(false);
  const [customApiKey, setCustomApiKey] = useState('');
  const [customAllowEmptyKey, setCustomAllowEmptyKey] = useState(false);
  const [customInitialModel, setCustomInitialModel] = useState('');

  const [pinging, setPinging] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [grantingPermission, setGrantingPermission] = useState(false);
  const [pingFeedback, setPingFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [fetchFeedback, setFetchFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const filteredProviders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return providers.filter((p) => !q || p.name.toLowerCase().includes(q));
  }, [providers, searchQuery]);

  const builtinProviders = filteredProviders.filter((p) => p.isBuiltin);
  const addedProviders = filteredProviders.filter((p) => !p.isBuiltin);

  const selectedProvider =
    providers.find((p) => p.id === selectedId) ??
    filteredProviders[0] ??
    providers[0];

  const filteredPresets = useMemo(() => {
    const q = presetSearch.trim().toLowerCase();
    if (!q) return PROVIDER_PRESETS;
    return PROVIDER_PRESETS.filter(
      (preset) =>
        preset.name.toLowerCase().includes(q) ||
        preset.baseUrl.toLowerCase().includes(q) ||
        (preset.badge ?? '').toLowerCase().includes(q) ||
        getProtocolLabel(t, preset.protocol).toLowerCase().includes(q)
    );
  }, [presetSearch, t]);

  const visibleModels = useMemo(() => {
    if (!selectedProvider) return [];
    const q = modelSearch.trim().toLowerCase();
    return selectedProvider.models.filter((m) => {
      if (visionOnly && !m.capabilities.includes('vision')) return false;
      if (!q) return true;
      return (
        m.id.toLowerCase().includes(q) ||
        (m.label ?? '').toLowerCase().includes(q)
      );
    });
  }, [selectedProvider, modelSearch, visionOnly]);

  const resetDetailTransientState = () => {
    setShowKey(false);
    setManualModelOpen(false);
    setModelSearch('');
    setVisionOnly(false);
    setPingFeedback(null);
    setFetchFeedback(null);
  };

  const handleSelectProvider = (providerId: string) => {
    setSelectedId(providerId);
    setCatalogViewOpen(false);
    resetDetailTransientState();
  };

  const handleSelectPreset = (preset: ProviderPreset) => {
    const newId = addPresetProvider(preset);
    setSelectedId(newId);
    setCatalogViewOpen(false);
    setPresetSearch('');
    resetDetailTransientState();
    onNotify(t('options.models.notify.addedProvider', { name: preset.name }));
  };

  const handleOpenCustomDialog = () => {
    setCustomProtocol('openai-compat');
    setCustomName(t('options.models.placeholders.customDefaultName'));
    setCustomBaseUrl(CUSTOM_PROTOCOL_DEFAULTS['openai-compat'].baseUrl);
    setCustomBaseUrlTouched(false);
    setCustomApiKey('');
    setCustomAllowEmptyKey(false);
    setCustomInitialModel('');
    setCustomDialogOpen(true);
  };

  const handleCustomProtocolChange = (nextProto: CustomProviderProtocol) => {
    setCustomProtocol(nextProto);
    if (nextProto === 'gemini-api') {
      setCustomAllowEmptyKey(false);
    }
    if (!customBaseUrlTouched) {
      setCustomBaseUrl(CUSTOM_PROTOCOL_DEFAULTS[nextProto].baseUrl);
    }
  };

  const handleCreateCustom = () => {
    const newId = addCustomProvider({
      name: customName,
      protocol: customProtocol,
      baseUrl: customBaseUrl,
      apiKey: customApiKey,
      allowEmptyApiKey: customAllowEmptyKey,
      initialModelId: customInitialModel
    });
    setSelectedId(newId);
    setCatalogViewOpen(false);
    setCustomDialogOpen(false);
    resetDetailTransientState();
    onNotify(
      t('options.models.notify.createdCustom', {
        protocol: getProtocolLabel(t, customProtocol)
      })
    );
  };

  const handleGrantNativePermission = async () => {
    if (grantingPermission) return;
    setGrantingPermission(true);
    try {
      const res = await requestNativeMessagingPermission();
      if (res.granted) {
        await refreshBridgeStatus();
        await reconnectBridge();
        onNotify(t('options.models.notify.nativeGranted'));
      } else {
        onNotify(res.error || t('options.models.notify.nativeDenied'));
      }
    } finally {
      setGrantingPermission(false);
    }
  };

  const handlePing = async (providerId: string) => {
    setPinging(true);
    setPingFeedback(null);
    const res = await pingProvider(providerId);
    setPinging(false);
    if (res.ok) {
      const msg = res.message || t('options.models.notify.pingOk', { ms: res.ms });
      setPingFeedback({ ok: true, text: msg });
      onNotify(msg);
    } else {
      const errText = res.error || t('options.models.notify.pingFailed');
      setPingFeedback({ ok: false, text: errText });
      onNotify(errText);
    }
  };

  const handleFetchModels = async (providerId: string) => {
    setFetching(true);
    setFetchFeedback(null);
    const res = await fetchProviderModels(providerId);
    setFetching(false);
    if (res.ok) {
      const msg = res.autoEnabled
        ? t('options.models.notify.fetchedAutoEnabled', {
            added: res.added,
            total: res.total
          })
        : res.added > 0
          ? t('options.models.notify.fetchedAdded', {
              added: res.added,
              total: res.total
            })
          : t('options.models.notify.fetchedSynced', { total: res.total });
      setFetchFeedback({ ok: true, text: msg });
      onNotify(msg);
    } else {
      const errText = res.error || t('options.models.notify.fetchFailed');
      setFetchFeedback({ ok: false, text: errText });
      onNotify(errText);
    }
  };

  const handleAddManualModel = () => {
    if (!selectedProvider || !manualModelId.trim()) return;
    const trimmed = manualModelId.trim();
    addManualModel(selectedProvider.id, manualModelId);
    onNotify(t('options.models.notify.addedModel', { id: trimmed }));
    setManualModelId('');
    setManualModelOpen(false);
  };

  const canEditProtocolAndName =
    Boolean(selectedProvider) &&
    (!selectedProvider.isBuiltin || selectedProvider.id === 'openai-compat-relay');

  const supportsEmptyKeyHint =
    Boolean(selectedProvider?.allowEmptyApiKey) ||
    isLocalhostUrl(selectedProvider?.baseUrl);

  const enabledModelCount = selectedProvider
    ? selectedProvider.models.filter((m) => m.enabled).length
    : 0;

  const editingModel: ModelDescriptor | null =
    selectedProvider && editingModelId
      ? selectedProvider.models.find((m) => m.id === editingModelId) ?? null
      : null;

  const handleRefreshModelCatalog = async () => {
    if (catalogUpdating) return;
    setCatalogUpdating(true);
    setCatalogError(null);
    try {
      const res = await refreshModelCatalog();
      if (res.ok) {
        onNotify(
          t('options.models.catalogUpdate.success', { count: res.modelCount ?? 0 })
        );
      } else if (res.denied) {
        const msg = t('options.models.catalogUpdate.denied');
        setCatalogError(msg);
        onNotify(msg);
      } else {
        const msg = t('options.models.catalogUpdate.failed', {
          error: res.error || 'Unknown error'
        });
        setCatalogError(msg);
        onNotify(msg);
      }
    } finally {
      setCatalogUpdating(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
      <ProviderSidebar
        t={t}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        builtinProviders={builtinProviders}
        addedProviders={addedProviders}
        selectedProviderId={selectedProvider?.id}
        catalogViewOpen={catalogViewOpen}
        onSelectProvider={handleSelectProvider}
        onOpenCatalog={() => setCatalogViewOpen(true)}
        catalogUpdating={catalogUpdating}
        catalogUpdatedAt={catalogUpdatedAt}
        catalogError={catalogError}
        onRefreshModelCatalog={() => void handleRefreshModelCatalog()}
      />

      {catalogViewOpen ? (
        <PresetCatalogView
          t={t}
          presetSearch={presetSearch}
          onPresetSearchChange={setPresetSearch}
          filteredPresets={filteredPresets}
          onBack={() => setCatalogViewOpen(false)}
          onOpenCustomDialog={handleOpenCustomDialog}
          onSelectPreset={handleSelectPreset}
        />
      ) : selectedProvider ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-5">
          <ProviderDetailHeader
            t={t}
            provider={selectedProvider}
            canEditProtocolAndName={canEditProtocolAndName}
            onUpdateProvider={updateProvider}
            onRemoveProvider={(id) => {
              removeProvider(id);
              setSelectedId(providers[0]?.id ?? '');
              resetDetailTransientState();
              onNotify(t('options.models.notify.removedProvider'));
            }}
            onToggleProviderEnabled={(id) => {
              toggleProviderEnabled(id);
              onNotify(
                selectedProvider.enabled
                  ? t('options.models.notify.providerDisabled', {
                      name: selectedProvider.name
                    })
                  : t('options.models.notify.providerEnabled', {
                      name: selectedProvider.name
                    })
              );
            }}
          />

          <ProviderAuthSection
            t={t}
            provider={selectedProvider}
            showKey={showKey}
            onToggleShowKey={() => setShowKey((v) => !v)}
            supportsEmptyKeyHint={supportsEmptyKeyHint}
            pinging={pinging}
            pingFeedback={pingFeedback}
            nativePermissionGranted={Boolean(bridgeRuntime.nativePermissionGranted)}
            grantingPermission={grantingPermission}
            onUpdateProvider={updateProvider}
            onPing={(id) => void handlePing(id)}
            onGrantNativePermission={() => void handleGrantNativePermission()}
          />

          <ModelListSection
            t={t}
            provider={selectedProvider}
            visibleModels={visibleModels}
            enabledModelCount={enabledModelCount}
            modelSearch={modelSearch}
            onModelSearchChange={setModelSearch}
            visionOnly={visionOnly}
            onToggleVisionOnly={() => setVisionOnly((v) => !v)}
            fetching={fetching}
            fetchFeedback={fetchFeedback}
            manualModelOpen={manualModelOpen}
            onToggleManualModelOpen={() => setManualModelOpen((v) => !v)}
            manualModelId={manualModelId}
            onManualModelIdChange={setManualModelId}
            onAddManualModel={handleAddManualModel}
            onFetchModels={(id) => void handleFetchModels(id)}
            onSetProviderModelsEnabled={setProviderModelsEnabled}
            onToggleModelEnabled={toggleModelEnabled}
            onEditModel={(model) => setEditingModelId(model.id)}
            onRemoveModel={(providerId, modelId) => {
              removeModel(providerId, modelId);
              onNotify(t('options.models.notify.removedModel', { id: modelId }));
            }}
          />
        </div>
      ) : null}

      <CustomProviderDialog
        t={t}
        open={customDialogOpen}
        onOpenChange={setCustomDialogOpen}
        protocol={customProtocol}
        onProtocolChange={handleCustomProtocolChange}
        name={customName}
        onNameChange={setCustomName}
        baseUrl={customBaseUrl}
        onBaseUrlChange={(val) => {
          setCustomBaseUrlTouched(true);
          setCustomBaseUrl(val);
        }}
        apiKey={customApiKey}
        onApiKeyChange={setCustomApiKey}
        allowEmptyKey={customAllowEmptyKey}
        onAllowEmptyKeyChange={setCustomAllowEmptyKey}
        initialModel={customInitialModel}
        onInitialModelChange={setCustomInitialModel}
        onSubmit={handleCreateCustom}
      />

      {selectedProvider ? (
        <ModelConfigDialog
          t={t}
          open={Boolean(editingModel)}
          onOpenChange={(open) => {
            if (!open) setEditingModelId(null);
          }}
          protocol={selectedProvider.protocol}
          model={editingModel}
          onSave={(modelId, patch) => {
            updateModelConfig(selectedProvider.id, modelId, patch);
            onNotify(t('options.models.editDialog.saved', { id: modelId }));
          }}
          onResetAuto={(modelId) => {
            resetModelOverrides(selectedProvider.id, modelId);
            onNotify(t('options.models.editDialog.resetDone', { id: modelId }));
          }}
        />
      ) : null}
    </div>
  );
}
