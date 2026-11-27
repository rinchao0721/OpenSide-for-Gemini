import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ExternalLink,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Plus,
  RefreshCw,
  Search,
  Sliders,
  Trash2
} from 'lucide-react';
import {
  PROVIDER_PRESETS,
  type ModelCapability,
  type ProviderConfig,
  type ProviderPreset
} from '@gemini-chrome/shared';
import { M3Dialog } from '../../components/M3Dialog';
import { M3Select } from '../../components/M3Select';
import { M3Switch } from '../../components/M3Switch';
import { M3Tooltip } from '../../components/M3Tooltip';
import { useT, type TFunction } from '../../i18n';
import {
  hasChromeRuntime,
  requestNativeMessagingPermission
} from '../../lib/chrome';
import { isLocalhostUrl } from '../../llm/providers/shared';
import {
  useSettingsStore,
  type CustomProviderProtocol
} from '../../stores/settingsStore';

function getCapabilityLabel(t: TFunction, cap: ModelCapability): string {
  switch (cap) {
    case 'vision':
      return t('options.models.capabilities.vision');
    case 'thinking':
      return t('options.models.capabilities.thinking');
    case 'tools':
      return t('options.models.capabilities.tools');
  }
}

function getProtocolLabel(t: TFunction, protocol: ProviderConfig['protocol']): string {
  if (
    typeof __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ !== 'undefined' &&
    __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ === true &&
    protocol === 'gemini-web-experimental'
  ) {
    return t('options.models.protocols.webSession');
  }
  switch (protocol) {
    case 'gemini-api':
      return t('options.models.protocols.geminiApi');
    case 'vertex-ai':
      return t('options.models.protocols.vertexAi');
    case 'openai-compat':
      return t('options.models.protocols.openaiCompat');
    case 'anthropic-compat':
      return t('options.models.protocols.anthropicCompat');
    case 'gemini-cli':
      return t('options.models.protocols.geminiCli');
    case 'gemini-web-experimental':
      return t('options.models.protocols.custom');
  }
}

const CUSTOM_PROTOCOL_DEFAULTS: Record<
  CustomProviderProtocol,
  {
    baseUrl: string;
    modelPlaceholderKey:
      | 'options.models.placeholders.openaiModel'
      | 'options.models.placeholders.geminiModel'
      | 'options.models.placeholders.anthropicModel';
    keyPlaceholder: string;
  }
> = {
  'openai-compat': {
    baseUrl: 'https://api.openai.com/v1',
    modelPlaceholderKey: 'options.models.placeholders.openaiModel',
    keyPlaceholder: 'sk-...'
  },
  'gemini-api': {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    modelPlaceholderKey: 'options.models.placeholders.geminiModel',
    keyPlaceholder: 'AIza...'
  },
  'anthropic-compat': {
    baseUrl: 'https://api.anthropic.com/v1',
    modelPlaceholderKey: 'options.models.placeholders.anthropicModel',
    keyPlaceholder: 'sk-ant-...'
  }
};

const PROTOCOL_DEFAULT_BASE_SET = new Set(
  Object.values(CUSTOM_PROTOCOL_DEFAULTS).map((item) =>
    item.baseUrl.replace(/\/+$/, '')
  )
);

const PRESET_GROUPS: Array<{
  key: ProviderPreset['group'];
  titleKey:
    | 'options.models.presetGroups.china'
    | 'options.models.presetGroups.global'
    | 'options.models.presetGroups.local';
}> = [
  { key: 'china', titleKey: 'options.models.presetGroups.china' },
  { key: 'global', titleKey: 'options.models.presetGroups.global' },
  { key: 'local', titleKey: 'options.models.presetGroups.local' }
];

function getProviderShort(prov: ProviderConfig): string {
  switch (prov.protocol) {
    case 'gemini-api':
      return 'G';
    case 'vertex-ai':
      return 'V';
    case 'openai-compat':
      return prov.isBuiltin ? 'O' : 'OA';
    case 'anthropic-compat':
      return 'A';
    case 'gemini-cli':
      return 'C';
    case 'gemini-web-experimental':
      return typeof __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ !== 'undefined' &&
        __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ === true
        ? 'W'
        : 'G';
  }
}

function getEndpointPreview(prov: ProviderConfig): string {
  const cleanBase = (prov.baseUrl ?? '').replace(/\/+$/, '');
  if (prov.protocol === 'gemini-api') {
    return `${cleanBase}/models/{model}:streamGenerateContent`;
  }
  if (prov.protocol === 'anthropic-compat') {
    return `${cleanBase}/messages`;
  }
  return `${cleanBase}/chat/completions`;
}

function getHeaderSubtitle(prov: ProviderConfig, t: TFunction): string {
  if (prov.protocol === 'gemini-cli') {
    return prov.cliAccountHint || t('options.models.cli.defaultHint');
  }
  if (prov.protocol === 'vertex-ai') {
    return prov.baseUrl?.trim() || `${prov.gcpLocation ?? 'us-central1'}-aiplatform.googleapis.com`;
  }
  return prov.baseUrl?.trim() || getProtocolLabel(t, prov.protocol);
}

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
  const setProviderModelsEnabled = useSettingsStore(
    (s) => s.setProviderModelsEnabled
  );
  const addManualModel = useSettingsStore((s) => s.addManualModel);
  const removeModel = useSettingsStore((s) => s.removeModel);
  const fetchProviderModels = useSettingsStore((s) => s.fetchProviderModels);
  const pingProvider = useSettingsStore((s) => s.pingProvider);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>(providers[0]?.id ?? '');
  const [catalogViewOpen, setCatalogViewOpen] = useState(false);
  const [presetSearch, setPresetSearch] = useState('');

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
      const msg =
        res.added > 0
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

  const renderProviderCatalogItem = (prov: ProviderConfig) => {
    const isActive = !catalogViewOpen && selectedProvider?.id === prov.id;
    const enabledCount = prov.models.filter((m) => m.enabled).length;
    return (
      <button
        key={prov.id}
        type="button"
        onClick={() => handleSelectProvider(prov.id)}
        className={`flex w-full cursor-pointer items-center gap-2.5 rounded-[12px] border-0 px-2.5 py-2 text-left transition-colors ${
          !isActive ? 'hover:bg-[var(--m3-surface)]' : ''
        }`}
        style={{
          backgroundColor: isActive
            ? 'var(--m3-primary-container)'
            : 'transparent',
          color: isActive ? 'var(--m3-on-primary-container)' : 'var(--m3-text)'
        }}
      >
        <span
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-[11px] font-bold"
          style={{
            backgroundColor: 'var(--m3-bg)',
            color: 'var(--m3-primary)'
          }}
        >
          {getProviderShort(prov)}
        </span>
        <span className="min-w-0 flex-1">
          <div className="truncate text-[12.5px] font-semibold">{prov.name}</div>
          <div className="flex items-center gap-1.5 text-[11px] opacity-80">
            <span className="truncate">
              {t('options.models.sidebar.enabledCount', { n: enabledCount })}
            </span>
            {typeof __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ !== 'undefined' &&
            __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ === true &&
            prov.protocol === 'gemini-web-experimental' ? (
              <span
                className="shrink-0 rounded-full px-1.5 py-0.5 text-[11px] leading-none"
                style={{
                  backgroundColor: 'var(--m3-warn-bg)',
                  color: 'var(--m3-warn)'
                }}
              >
                {t('options.models.sidebar.experimentalBadge')}
              </span>
            ) : null}
          </div>
        </span>
        <span
          className="h-2 w-2 shrink-0 rounded-full"
          style={{
            backgroundColor: prov.enabled ? 'var(--m3-ok)' : 'var(--m3-text-3)'
          }}
        />
      </button>
    );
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

  const renderStatusBadge = (prov: ProviderConfig) => {
    if (prov.protocol === 'gemini-cli') {
      const ready = Boolean(prov.cliHostReady);
      return (
        <span
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium"
          style={{
            backgroundColor: ready ? 'var(--m3-ok-bg)' : 'var(--m3-warn-bg)',
            color: ready ? 'var(--m3-ok)' : 'var(--m3-warn)'
          }}
        >
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: ready ? 'var(--m3-ok)' : 'var(--m3-warn)' }}
          />
          <span>
            {ready
              ? typeof prov.lastPingMs === 'number'
                ? t('options.models.header.cliReadyWithMs', { ms: prov.lastPingMs })
                : t('options.models.header.cliReady')
              : t('options.models.header.cliDisconnected')}
          </span>
        </span>
      );
    }

    const status = prov.lastPingStatus;
    return (
      <span
        className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium"
        style={{
          backgroundColor:
            status === 'ok'
              ? 'var(--m3-ok-bg)'
              : status === 'error'
                ? 'var(--m3-err-bg)'
                : 'var(--m3-surface-high)',
          color:
            status === 'ok'
              ? 'var(--m3-ok)'
              : status === 'error'
                ? 'var(--m3-err)'
                : 'var(--m3-text-2)'
        }}
      >
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{
            backgroundColor:
              status === 'ok'
                ? 'var(--m3-ok)'
                : status === 'error'
                  ? 'var(--m3-err)'
                  : 'var(--m3-text-3)'
          }}
        />
        <span>
          {status === 'ok'
            ? t('options.models.header.statusOk', { ms: prov.lastPingMs ?? 0 })
            : status === 'error'
              ? t('options.models.header.statusError')
              : t('options.models.header.statusPending')}
        </span>
      </span>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
      {/* 左侧供应商列表（surface-low 底） */}
      <aside
        className="flex w-full shrink-0 flex-col gap-2.5 p-3 md:w-[220px]"
        style={{ backgroundColor: 'var(--m3-surface-low)' }}
      >
        <div className="relative flex items-center">
          <Search
            size={14}
            className="pointer-events-none absolute left-3 text-[var(--m3-text-3)]"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('options.models.placeholders.searchProviders')}
            className="h-9 w-full rounded-full border-0 pl-8.5 pr-3 text-[12px] outline-none"
            style={{
              backgroundColor: 'var(--m3-bg)',
              color: 'var(--m3-text)'
            }}
          />
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto">
          {builtinProviders.length > 0 ? (
            <div className="flex flex-col gap-0.5">
              <div className="px-2 py-1 text-[11px] font-semibold text-[var(--m3-text-3)]">
                {t('options.models.sidebar.coreProviders')}
              </div>
              {builtinProviders.map(renderProviderCatalogItem)}
            </div>
          ) : null}

          {addedProviders.length > 0 ? (
            <div className="flex flex-col gap-0.5">
              <div className="px-2 py-1 text-[11px] font-semibold text-[var(--m3-text-3)]">
                {t('options.models.sidebar.addedProviders')}
              </div>
              {addedProviders.map(renderProviderCatalogItem)}
            </div>
          ) : null}
        </div>

        <button
          type="button"
          onClick={() => setCatalogViewOpen(true)}
          className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-full border-0 text-[12.5px] font-medium transition-opacity hover:opacity-90"
          style={{
            backgroundColor: catalogViewOpen
              ? 'var(--m3-primary)'
              : 'var(--m3-primary-container)',
            color: catalogViewOpen
              ? 'var(--m3-on-primary)'
              : 'var(--m3-on-primary-container)'
          }}
        >
          <Plus size={15} />
          <span>{t('options.models.sidebar.addProvider')}</span>
        </button>
      </aside>

      {/* 右侧主区：预设目录视图 或 选中服务商配置详情 */}
      {catalogViewOpen ? (
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setCatalogViewOpen(false)}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border-0 px-3.5 text-[12.5px] font-medium"
                style={{
                  backgroundColor: 'var(--m3-surface)',
                  color: 'var(--m3-text)'
                }}
              >
                <ArrowLeft size={15} />
                <span>{t('options.models.catalog.backToConfig')}</span>
              </button>
              <span className="text-[15px] font-semibold text-[var(--m3-text)]">
                {t('options.models.catalog.title')}
              </span>
            </div>

            <div className="relative w-full sm:w-[250px]">
              <Search
                size={14}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--m3-text-3)]"
              />
              <input
                type="text"
                value={presetSearch}
                onChange={(e) => setPresetSearch(e.target.value)}
                placeholder={t('options.models.placeholders.searchPresets')}
                className="h-9 w-full rounded-full border-0 pl-8.5 pr-3 text-[12px] outline-none"
                style={{
                  backgroundColor: 'var(--m3-surface-low)',
                  color: 'var(--m3-text)'
                }}
              />
            </div>
          </div>

          {/* 首屏自定义供应商入口卡 */}
          <button
            type="button"
            onClick={handleOpenCustomDialog}
            className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-[16px] border-0 p-4 text-left transition-opacity hover:opacity-95"
            style={{
              backgroundColor: 'var(--m3-primary-container)',
              color: 'var(--m3-on-primary-container)'
            }}
          >
            <div className="flex min-w-0 items-center gap-3">
              <span
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px]"
                style={{
                  backgroundColor: 'var(--m3-bg)',
                  color: 'var(--m3-primary)'
                }}
              >
                <Sliders size={18} />
              </span>
              <div className="min-w-0">
                <div className="text-[14px] font-semibold">
                  {t('options.models.catalog.createCustomTitle')}
                </div>
                <div className="mt-0.5 truncate text-[11.5px] opacity-85">
                  {t('options.models.catalog.createCustomDesc')}
                </div>
              </div>
            </div>
            <span
              className="inline-flex h-9 shrink-0 items-center rounded-full px-4 text-[12.5px] font-medium"
              style={{
                backgroundColor: 'var(--m3-primary)',
                color: 'var(--m3-on-primary)'
              }}
            >
              {t('options.models.catalog.createNow')}
            </span>
          </button>

          {/* 按地域与部署类型分组的官方预设网格 */}
          {PRESET_GROUPS.map((group) => {
            const items = filteredPresets.filter((p) => p.group === group.key);
            if (items.length === 0) return null;
            return (
              <div key={group.key} className="flex flex-col gap-2">
                <div className="text-[12px] font-semibold text-[var(--m3-text-2)]">
                  {t(group.titleKey)}
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {items.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleSelectPreset(preset)}
                      className="flex cursor-pointer flex-col gap-1.5 rounded-[16px] border-0 p-3.5 text-left transition-colors hover:bg-[var(--m3-surface)]"
                      style={{
                        backgroundColor: 'var(--m3-surface-low)',
                        color: 'var(--m3-text)'
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[13px] font-semibold">
                          {preset.name}
                        </span>
                        <span
                          className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium"
                          style={{
                            backgroundColor: 'var(--m3-surface-high)',
                            color: 'var(--m3-text-2)'
                          }}
                        >
                          {preset.badge || getProtocolLabel(t, preset.protocol)}
                        </span>
                      </div>
                      <div className="truncate font-mono text-[11px] text-[var(--m3-text-3)]">
                        {preset.baseUrl}
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-[var(--m3-text-2)]">
                        <span>
                          {t('options.models.catalog.presetModelsCount', {
                            n: preset.defaultModels.length
                          })}
                        </span>
                        <span className="font-medium text-[var(--m3-primary)]">
                          {t('options.models.catalog.addPreset')}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ) : selectedProvider ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-5">
          {/* 详情头部：供应商图标、名称、端点与连通状态胶囊 */}
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <span
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-[14px] font-bold"
                style={{
                  backgroundColor: 'var(--m3-primary-container)',
                  color: 'var(--m3-on-primary-container)'
                }}
              >
                {getProviderShort(selectedProvider)}
              </span>

              {canEditProtocolAndName ? (
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={selectedProvider.name}
                    onChange={(e) =>
                      updateProvider(selectedProvider.id, { name: e.target.value })
                    }
                    aria-label={t('options.models.header.displayNameAria')}
                    className="h-9 min-w-[140px] flex-1 rounded-[10px] border border-transparent px-3 text-[13.5px] font-semibold outline-none focus:border-[var(--m3-primary)]"
                    style={{
                      backgroundColor: 'var(--m3-surface-low)',
                      color: 'var(--m3-text)'
                    }}
                  />
                  <div className="w-[164px] shrink-0">
                    <M3Select
                      ariaLabel={t('options.models.header.protocolAria')}
                      value={selectedProvider.protocol}
                      onValueChange={(val) => {
                        const nextProtocol = val as CustomProviderProtocol;
                        const currentBase = (selectedProvider.baseUrl ?? '')
                          .trim()
                          .replace(/\/+$/, '');
                        const shouldSyncDefaultBase =
                          !currentBase || PROTOCOL_DEFAULT_BASE_SET.has(currentBase);
                        const patch: Partial<ProviderConfig> = {
                          protocol: nextProtocol
                        };
                        if (shouldSyncDefaultBase) {
                          patch.baseUrl =
                            CUSTOM_PROTOCOL_DEFAULTS[nextProtocol].baseUrl;
                        }
                        if (nextProtocol === 'gemini-api') {
                          patch.allowEmptyApiKey = false;
                        }
                        updateProvider(selectedProvider.id, patch);
                      }}
                      options={[
                        {
                          value: 'openai-compat',
                          label: t('options.models.protocols.openaiCompat')
                        },
                        {
                          value: 'gemini-api',
                          label: t('options.models.protocols.geminiApi')
                        },
                        {
                          value: 'anthropic-compat',
                          label: t('options.models.protocols.anthropicCompat')
                        }
                      ]}
                    />
                  </div>
                </div>
              ) : (
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[15px] font-semibold text-[var(--m3-text)]">
                      {selectedProvider.name}
                    </span>
                    <span
                      className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium"
                      style={{
                        backgroundColor: 'var(--m3-surface)',
                        color: 'var(--m3-text-2)'
                      }}
                    >
                      {getProtocolLabel(t, selectedProvider.protocol)}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--m3-text-3)]">
                    {getHeaderSubtitle(selectedProvider, t)}
                  </div>
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {renderStatusBadge(selectedProvider)}
              {!selectedProvider.isBuiltin ? (
                <button
                  type="button"
                  onClick={() => {
                    removeProvider(selectedProvider.id);
                    setSelectedId(providers[0]?.id ?? '');
                    resetDetailTransientState();
                    onNotify(t('options.models.notify.removedProvider'));
                  }}
                  aria-label={t('options.models.header.deleteProviderAria')}
                  className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-err)] hover:bg-[var(--m3-err-bg)]"
                >
                  <Trash2 size={16} />
                </button>
              ) : null}
              <M3Switch
                ariaLabel={t('options.models.header.toggleProviderAria')}
                checked={selectedProvider.enabled}
                onCheckedChange={() => {
                  toggleProviderEnabled(selectedProvider.id);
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
            </div>
          </header>

          {/* 密钥与连接区块（surface-low 底、16px 圆角） */}
          {(selectedProvider.protocol === 'gemini-api' ||
            selectedProvider.protocol === 'openai-compat' ||
            selectedProvider.protocol === 'anthropic-compat') && (
            <section
              className="flex flex-col gap-3 rounded-[16px] p-4"
              style={{ backgroundColor: 'var(--m3-surface-low)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[14px] font-semibold text-[var(--m3-text)]">
                  {t('options.models.auth.sectionTitle')}
                </span>
                {selectedProvider.protocol === 'gemini-api' ? (
                  <a
                    href="https://aistudio.google.com/apikey"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11.5px] font-medium no-underline"
                    style={{
                      backgroundColor: 'var(--m3-primary-container)',
                      color: 'var(--m3-on-primary-container)'
                    }}
                  >
                    <span>{t('options.models.auth.getAiStudioKey')}</span>
                    <ExternalLink size={12} />
                  </a>
                ) : null}
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label className="text-[11.5px] font-medium text-[var(--m3-text-2)]">
                    {t('options.models.auth.apiKeyLabel')}
                    {supportsEmptyKeyHint ? (
                      <span className="ml-1.5 font-normal text-[var(--m3-ok)]">
                        {t('options.models.auth.localKeyOptionalHint')}
                      </span>
                    ) : null}
                  </label>
                  {selectedProvider.protocol !== 'gemini-api' ? (
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11.5px] text-[var(--m3-text-2)]">
                      <span>{t('options.models.auth.allowEmptyKey')}</span>
                      <M3Switch
                        ariaLabel={t('options.models.auth.allowEmptyKey')}
                        checked={Boolean(selectedProvider.allowEmptyApiKey)}
                        onCheckedChange={(v) =>
                          updateProvider(selectedProvider.id, {
                            allowEmptyApiKey: v
                          })
                        }
                      />
                    </label>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={selectedProvider.apiKey ?? ''}
                    onChange={(e) =>
                      updateProvider(selectedProvider.id, { apiKey: e.target.value })
                    }
                    placeholder={
                      supportsEmptyKeyHint
                        ? t('options.models.placeholders.apiKeyLocalOptional')
                        : CUSTOM_PROTOCOL_DEFAULTS[selectedProvider.protocol]
                            .keyPlaceholder
                    }
                    className="h-9 min-w-0 flex-1 rounded-[10px] border border-transparent px-3 font-mono text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
                    style={{
                      backgroundColor: 'var(--m3-bg)',
                      color: 'var(--m3-text)'
                    }}
                  />
                  <M3Tooltip
                    label={
                      showKey
                        ? t('options.models.auth.hideKey')
                        : t('options.models.auth.showKey')
                    }
                  >
                    <button
                      type="button"
                      aria-label={
                        showKey
                          ? t('options.models.auth.hideKey')
                          : t('options.models.auth.showKey')
                      }
                      onClick={() => setShowKey((v) => !v)}
                      className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 transition-colors hover:bg-[var(--m3-surface-highest)]"
                      style={{
                        backgroundColor: 'var(--m3-surface-high)',
                        color: 'var(--m3-text-2)'
                      }}
                    >
                      {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </M3Tooltip>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
                  {t('options.models.auth.baseUrlLabel')}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={selectedProvider.baseUrl ?? ''}
                    onChange={(e) =>
                      updateProvider(selectedProvider.id, { baseUrl: e.target.value })
                    }
                    placeholder={
                      CUSTOM_PROTOCOL_DEFAULTS[selectedProvider.protocol].baseUrl
                    }
                    className="h-9 min-w-0 flex-1 rounded-[10px] border border-transparent px-3 font-mono text-[12px] outline-none focus:border-[var(--m3-primary)]"
                    style={{
                      backgroundColor: 'var(--m3-bg)',
                      color: 'var(--m3-text)'
                    }}
                  />
                  <button
                    type="button"
                    disabled={pinging}
                    onClick={() => void handlePing(selectedProvider.id)}
                    className="inline-flex h-9 shrink-0 cursor-pointer items-center rounded-full border-0 px-4 text-[12.5px] font-medium disabled:opacity-60"
                    style={{
                      backgroundColor: 'var(--m3-surface-high)',
                      color: 'var(--m3-text)'
                    }}
                  >
                    {pinging
                      ? t('options.models.auth.testing')
                      : t('options.models.auth.testConnection')}
                  </button>
                </div>
              </div>

              <div
                className="break-all rounded-[10px] px-3 py-2 font-mono text-[11px] text-[var(--m3-text-2)]"
                style={{ backgroundColor: 'var(--m3-bg)' }}
              >
                {t('options.models.auth.endpointPreview', {
                  url: getEndpointPreview(selectedProvider)
                })}
              </div>

              {pingFeedback ? (
                <div
                  className="rounded-[10px] px-3 py-2 text-[11.5px] leading-relaxed break-words"
                  style={{
                    backgroundColor: pingFeedback.ok
                      ? 'var(--m3-ok-bg)'
                      : 'var(--m3-err-bg)',
                    color: pingFeedback.ok ? 'var(--m3-ok)' : 'var(--m3-err)'
                  }}
                >
                  {pingFeedback.text}
                </div>
              ) : null}
            </section>
          )}

          {selectedProvider.protocol === 'vertex-ai' && (
            <section
              className="flex flex-col gap-3 rounded-[16px] p-4"
              style={{ backgroundColor: 'var(--m3-surface-low)' }}
            >
              <div className="text-[14px] font-semibold text-[var(--m3-text)]">
                {t('options.models.vertex.sectionTitle')}
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
                    {t('options.models.vertex.projectIdLabel')}
                  </label>
                  <input
                    type="text"
                    value={selectedProvider.gcpProjectId ?? ''}
                    onChange={(e) =>
                      updateProvider(selectedProvider.id, {
                        gcpProjectId: e.target.value
                      })
                    }
                    className="h-9 w-full rounded-[10px] border border-transparent px-3 text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
                    style={{
                      backgroundColor: 'var(--m3-bg)',
                      color: 'var(--m3-text)'
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
                    {t('options.models.vertex.regionLabel')}
                  </label>
                  <M3Select
                    ariaLabel={t('options.models.vertex.regionAria')}
                    value={selectedProvider.gcpLocation ?? 'us-central1'}
                    onValueChange={(val) =>
                      updateProvider(selectedProvider.id, { gcpLocation: val })
                    }
                    options={[
                      { value: 'us-central1', label: 'us-central1' },
                      { value: 'asia-northeast1', label: 'asia-northeast1' },
                      { value: 'europe-west4', label: 'europe-west4' },
                      { value: 'global', label: 'global' }
                    ]}
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
                  {t('options.models.vertex.bearerTokenLabel')}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={selectedProvider.apiKey ?? ''}
                    onChange={(e) =>
                      updateProvider(selectedProvider.id, { apiKey: e.target.value })
                    }
                    placeholder={t('options.models.placeholders.gcpAccessToken')}
                    className="h-9 min-w-0 flex-1 rounded-[10px] border border-transparent px-3 font-mono text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
                    style={{
                      backgroundColor: 'var(--m3-bg)',
                      color: 'var(--m3-text)'
                    }}
                  />
                  <M3Tooltip
                    label={
                      showKey
                        ? t('options.models.auth.hideKey')
                        : t('options.models.auth.showKey')
                    }
                  >
                    <button
                      type="button"
                      aria-label={
                        showKey
                          ? t('options.models.auth.hideKey')
                          : t('options.models.auth.showKey')
                      }
                      onClick={() => setShowKey((v) => !v)}
                      className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 transition-colors hover:bg-[var(--m3-surface-highest)]"
                      style={{
                        backgroundColor: 'var(--m3-surface-high)',
                        color: 'var(--m3-text-2)'
                      }}
                    >
                      {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </M3Tooltip>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
                  {t('options.models.vertex.proxyBaseUrlLabel')}
                </label>
                <input
                  type="text"
                  value={selectedProvider.baseUrl ?? ''}
                  onChange={(e) =>
                    updateProvider(selectedProvider.id, { baseUrl: e.target.value })
                  }
                  placeholder={t('options.models.placeholders.vertexProxyUrl')}
                  className="h-9 w-full rounded-[10px] border border-transparent px-3 font-mono text-[12px] outline-none focus:border-[var(--m3-primary)]"
                  style={{
                    backgroundColor: 'var(--m3-bg)',
                    color: 'var(--m3-text)'
                  }}
                />
              </div>

              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="min-w-[180px] flex-1">
                  <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
                    {t('options.models.vertex.authModeLabel')}
                  </label>
                  <M3Select
                    ariaLabel={t('options.models.vertex.authModeAria')}
                    value={selectedProvider.vertexAuthMode ?? 'adc-proxy'}
                    onValueChange={(val) =>
                      updateProvider(selectedProvider.id, {
                        vertexAuthMode: val as 'adc-proxy' | 'bearer-token'
                      })
                    }
                    options={[
                      {
                        value: 'adc-proxy',
                        label: t('options.models.vertex.authModeAdcProxy')
                      },
                      {
                        value: 'bearer-token',
                        label: t('options.models.vertex.authModeBearerToken')
                      }
                    ]}
                  />
                </div>
                <button
                  type="button"
                  disabled={pinging}
                  onClick={() => void handlePing(selectedProvider.id)}
                  className="inline-flex h-9 shrink-0 cursor-pointer items-center rounded-full border-0 px-4 text-[12.5px] font-medium disabled:opacity-60"
                  style={{
                    backgroundColor: 'var(--m3-surface-high)',
                    color: 'var(--m3-text)'
                  }}
                >
                  {pinging
                    ? t('options.models.auth.testing')
                    : t('options.models.auth.testConnection')}
                </button>
              </div>

              {pingFeedback ? (
                <div
                  className="rounded-[10px] px-3 py-2 text-[11.5px] leading-relaxed break-words"
                  style={{
                    backgroundColor: pingFeedback.ok
                      ? 'var(--m3-ok-bg)'
                      : 'var(--m3-err-bg)',
                    color: pingFeedback.ok ? 'var(--m3-ok)' : 'var(--m3-err)'
                  }}
                >
                  {pingFeedback.text}
                </div>
              ) : null}
            </section>
          )}

          {selectedProvider.protocol === 'gemini-cli' && (
            <section
              className="flex flex-col gap-3 rounded-[16px] p-4"
              style={{ backgroundColor: 'var(--m3-surface-low)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[14px] font-semibold text-[var(--m3-text)]">
                    {t('options.models.cli.sectionTitle')}
                  </div>
                  <div className="mt-0.5 text-[11.5px] text-[var(--m3-text-2)]">
                    {selectedProvider.cliAccountHint ||
                      t('options.models.cli.defaultHint')}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={pinging}
                  onClick={() => void handlePing(selectedProvider.id)}
                  className="inline-flex h-9 shrink-0 cursor-pointer items-center rounded-full border-0 px-4 text-[12.5px] font-medium disabled:opacity-60"
                  style={{
                    backgroundColor: 'var(--m3-primary-container)',
                    color: 'var(--m3-on-primary-container)'
                  }}
                >
                  {pinging
                    ? t('options.models.cli.probing')
                    : t('options.models.cli.retest')}
                </button>
              </div>
              {hasChromeRuntime() && !bridgeRuntime.nativePermissionGranted ? (
                <div
                  className="flex flex-wrap items-center justify-between gap-2.5 rounded-[12px] px-3.5 py-2.5"
                  style={{
                    backgroundColor: 'var(--m3-bg)',
                    color: 'var(--m3-text-2)'
                  }}
                >
                  <span className="min-w-0 flex-1 text-[12px] leading-relaxed">
                    {t('options.models.cli.permissionHint')}
                  </span>
                  <button
                    type="button"
                    disabled={grantingPermission}
                    onClick={() => void handleGrantNativePermission()}
                    className="inline-flex h-9 shrink-0 cursor-pointer items-center rounded-full border-0 px-4 text-[12px] font-medium disabled:opacity-60"
                    style={{
                      backgroundColor: 'var(--m3-primary)',
                      color: 'var(--m3-on-primary)'
                    }}
                  >
                    {grantingPermission
                      ? t('options.models.cli.granting')
                      : t('options.models.cli.grantPermission')}
                  </button>
                </div>
              ) : null}
              {pingFeedback ? (
                <div
                  className="rounded-[10px] px-3 py-2 text-[11.5px] leading-relaxed break-words"
                  style={{
                    backgroundColor: pingFeedback.ok
                      ? 'var(--m3-ok-bg)'
                      : 'var(--m3-warn-bg)',
                    color: pingFeedback.ok ? 'var(--m3-ok)' : 'var(--m3-warn)'
                  }}
                >
                  {pingFeedback.text}
                </div>
              ) : null}
            </section>
          )}

          {typeof __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ !== 'undefined' &&
            __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ === true &&
            selectedProvider.protocol === 'gemini-web-experimental' && (
              <div
                className="rounded-[16px] p-3.5 text-[12px] leading-relaxed"
                style={{
                  backgroundColor: 'var(--m3-warn-bg)',
                  color: 'var(--m3-warn)'
                }}
              >
                {t('options.models.webBridgeNotice', { domain: 'gemini.google.com' })}
              </div>
            )}

          {/* 模型列表区块（surface-low 底、16px 圆角） */}
          <section
            className="flex flex-col gap-3 rounded-[16px] p-4"
            style={{ backgroundColor: 'var(--m3-surface-low)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[14px] font-semibold text-[var(--m3-text)]">
                  {t('options.models.list.sectionTitle')}
                </span>
                <span
                  className="rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                  style={{
                    backgroundColor: 'var(--m3-surface-high)',
                    color: 'var(--m3-text-2)'
                  }}
                >
                  {t('options.models.list.countSummary', {
                    enabled: enabledModelCount,
                    total: selectedProvider.models.length
                  })}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={fetching}
                  onClick={() => void handleFetchModels(selectedProvider.id)}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border-0 px-3.5 text-[12px] font-medium disabled:opacity-60"
                  style={{
                    backgroundColor: 'var(--m3-surface-high)',
                    color: 'var(--m3-text)'
                  }}
                >
                  <RefreshCw size={13} className={fetching ? 'animate-spin' : ''} />
                  <span>
                    {fetching
                      ? t('options.models.list.fetching')
                      : t('options.models.list.fetchModels')}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setManualModelOpen((v) => !v)}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border-0 px-3.5 text-[12px] font-medium"
                  style={{
                    backgroundColor: 'var(--m3-primary-container)',
                    color: 'var(--m3-on-primary-container)'
                  }}
                >
                  <Plus size={14} />
                  <span>{t('options.models.list.manualAdd')}</span>
                </button>
              </div>
            </div>

            {/* 搜索、仅看支持读图与批量操作条 */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[160px] flex-1">
                <Search
                  size={14}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--m3-text-3)]"
                />
                <input
                  type="text"
                  value={modelSearch}
                  onChange={(e) => setModelSearch(e.target.value)}
                  placeholder={t('options.models.placeholders.searchModels')}
                  className="h-8 w-full rounded-full border border-transparent pl-8.5 pr-3 text-[12px] outline-none focus:border-[var(--m3-primary)]"
                  style={{
                    backgroundColor: 'var(--m3-bg)',
                    color: 'var(--m3-text)'
                  }}
                />
              </div>

              <button
                type="button"
                onClick={() => setVisionOnly((v) => !v)}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border-0 px-3 text-[11.5px] font-medium transition-colors"
                style={{
                  backgroundColor: visionOnly
                    ? 'var(--m3-primary-container)'
                    : 'var(--m3-bg)',
                  color: visionOnly
                    ? 'var(--m3-on-primary-container)'
                    : 'var(--m3-text-2)'
                }}
              >
                <ImageIcon size={13} />
                <span>{t('options.models.list.visionOnly')}</span>
              </button>

              <button
                type="button"
                disabled={visibleModels.length === 0}
                onClick={() =>
                  setProviderModelsEnabled(
                    selectedProvider.id,
                    visibleModels.map((m) => m.id),
                    true
                  )
                }
                className="h-8 cursor-pointer rounded-full border-0 px-3 text-[11.5px] font-medium disabled:opacity-45"
                style={{
                  backgroundColor: 'var(--m3-bg)',
                  color: 'var(--m3-primary)'
                }}
              >
                {t('options.models.list.selectAllVisible')}
              </button>
              <button
                type="button"
                disabled={visibleModels.length === 0}
                onClick={() =>
                  setProviderModelsEnabled(
                    selectedProvider.id,
                    visibleModels.map((m) => m.id),
                    false
                  )
                }
                className="h-8 cursor-pointer rounded-full border-0 px-3 text-[11.5px] font-medium disabled:opacity-45"
                style={{
                  backgroundColor: 'var(--m3-bg)',
                  color: 'var(--m3-text-2)'
                }}
              >
                {t('options.models.list.deselectAllVisible')}
              </button>
            </div>

            {fetchFeedback ? (
              <div
                className="rounded-[10px] px-3 py-2 text-[11.5px] leading-relaxed break-words"
                style={{
                  backgroundColor: fetchFeedback.ok
                    ? 'var(--m3-ok-bg)'
                    : 'var(--m3-err-bg)',
                  color: fetchFeedback.ok ? 'var(--m3-ok)' : 'var(--m3-err)'
                }}
              >
                {fetchFeedback.text}
              </div>
            ) : null}

            {manualModelOpen ? (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={manualModelId}
                  onChange={(e) => setManualModelId(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleAddManualModel();
                  }}
                  placeholder={t('options.models.placeholders.manualModelId')}
                  className="h-9 min-w-0 flex-1 rounded-[10px] border border-transparent px-3 font-mono text-[12px] outline-none focus:border-[var(--m3-primary)]"
                  style={{
                    backgroundColor: 'var(--m3-bg)',
                    color: 'var(--m3-text)'
                  }}
                />
                <button
                  type="button"
                  onClick={handleAddManualModel}
                  className="h-9 cursor-pointer rounded-full border-0 px-4 text-[12.5px] font-medium"
                  style={{
                    backgroundColor: 'var(--m3-primary)',
                    color: 'var(--m3-on-primary)'
                  }}
                >
                  {t('common.action.confirm')}
                </button>
              </div>
            ) : null}

            {visibleModels.length === 0 ? (
              <div
                className="rounded-[10px] px-3 py-5 text-center text-[12px] text-[var(--m3-text-3)]"
                style={{ backgroundColor: 'var(--m3-bg)' }}
              >
                {t('options.models.list.empty')}
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                {visibleModels.map((model) => {
                  const hasVision = model.capabilities.includes('vision');
                  const extraCaps = model.capabilities.filter((c) => c !== 'vision');
                  return (
                    <div
                      key={model.id}
                      className="flex items-center justify-between gap-2.5 rounded-[10px] px-3 py-2"
                      style={{ backgroundColor: 'var(--m3-bg)' }}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-baseline gap-2">
                          <span className="truncate font-mono text-[12.5px] font-medium text-[var(--m3-text)]">
                            {model.id}
                          </span>
                          {model.label && model.label !== model.id ? (
                            <span className="truncate text-[11px] text-[var(--m3-text-3)]">
                              {model.label}
                            </span>
                          ) : null}
                        </div>
                        {extraCaps.length > 0 ? (
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            {extraCaps.map((cap) => (
                              <span
                                key={cap}
                                className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                                style={{
                                  backgroundColor: 'var(--m3-surface-high)',
                                  color: 'var(--m3-text-2)'
                                }}
                              >
                                {getCapabilityLabel(t, cap)}
                              </span>
                            ))}
                          </div>
                        ) : null}
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {hasVision ? (
                          <M3Tooltip label={t('options.models.list.supportsVision')}>
                            <span
                              className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--m3-primary)]"
                              aria-label={t('options.models.list.supportsVision')}
                            >
                              <ImageIcon size={16} />
                            </span>
                          </M3Tooltip>
                        ) : null}
                        <M3Switch
                          ariaLabel={t('options.models.list.toggleModelAria', {
                            id: model.id
                          })}
                          checked={model.enabled}
                          onCheckedChange={() =>
                            toggleModelEnabled(selectedProvider.id, model.id)
                          }
                        />
                        <button
                          type="button"
                          onClick={() => {
                            removeModel(selectedProvider.id, model.id);
                            onNotify(
                              t('options.models.notify.removedModel', { id: model.id })
                            );
                          }}
                          aria-label={t('options.models.list.removeModelAria', {
                            id: model.id
                          })}
                          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-text-3)] hover:bg-[var(--m3-err-bg)] hover:text-[var(--m3-err)]"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      ) : null}

      {/* 创建自定义供应商弹窗 */}
      <M3Dialog
        open={customDialogOpen}
        onOpenChange={setCustomDialogOpen}
        title={t('options.models.customDialog.title')}
        description={t('options.models.customDialog.description')}
      >
        <div className="flex flex-col gap-3">
          <div>
            <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('options.models.customDialog.protocolLabel')}
            </label>
            <M3Select
              ariaLabel={t('options.models.customDialog.protocolAria')}
              value={customProtocol}
              onValueChange={(val) =>
                handleCustomProtocolChange(val as CustomProviderProtocol)
              }
              options={[
                {
                  value: 'openai-compat',
                  label: t('options.models.protocols.openaiCompat')
                },
                {
                  value: 'gemini-api',
                  label: t('options.models.protocols.geminiApi')
                },
                {
                  value: 'anthropic-compat',
                  label: t('options.models.protocols.anthropicCompat')
                }
              ]}
            />
          </div>

          <div>
            <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('options.models.customDialog.nameLabel')}
            </label>
            <input
              type="text"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder={t('options.models.placeholders.customDefaultName')}
              className="h-9 w-full rounded-[10px] border border-transparent px-3 text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-surface)',
                color: 'var(--m3-text)'
              }}
            />
          </div>

          <div>
            <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('options.models.customDialog.baseUrlLabel')}
            </label>
            <input
              type="text"
              value={customBaseUrl}
              onChange={(e) => {
                setCustomBaseUrlTouched(true);
                setCustomBaseUrl(e.target.value);
              }}
              placeholder={CUSTOM_PROTOCOL_DEFAULTS[customProtocol].baseUrl}
              className="h-9 w-full rounded-[10px] border border-transparent px-3 font-mono text-[12px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-surface)',
                color: 'var(--m3-text)'
              }}
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label className="text-[11.5px] font-medium text-[var(--m3-text-2)]">
                {t('options.models.customDialog.apiKeyLabel')}
              </label>
              {customProtocol !== 'gemini-api' ? (
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11.5px] text-[var(--m3-text-2)]">
                  <span>{t('options.models.customDialog.allowEmptyKeyLocal')}</span>
                  <M3Switch
                    ariaLabel={t('options.models.customDialog.allowEmptyKeyLocal')}
                    checked={customAllowEmptyKey}
                    onCheckedChange={setCustomAllowEmptyKey}
                  />
                </label>
              ) : null}
            </div>
            <input
              type="password"
              value={customApiKey}
              onChange={(e) => setCustomApiKey(e.target.value)}
              placeholder={
                customProtocol !== 'gemini-api' && customAllowEmptyKey
                  ? t('options.models.placeholders.allowEmptyKey')
                  : CUSTOM_PROTOCOL_DEFAULTS[customProtocol].keyPlaceholder
              }
              className="h-9 w-full rounded-[10px] border border-transparent px-3 font-mono text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-surface)',
                color: 'var(--m3-text)'
              }}
            />
          </div>

          <div>
            <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('options.models.customDialog.initialModelLabel')}
            </label>
            <input
              type="text"
              value={customInitialModel}
              onChange={(e) => setCustomInitialModel(e.target.value)}
              placeholder={t(
                CUSTOM_PROTOCOL_DEFAULTS[customProtocol].modelPlaceholderKey
              )}
              className="h-9 w-full rounded-[10px] border border-transparent px-3 font-mono text-[12px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-surface)',
                color: 'var(--m3-text)'
              }}
            />
          </div>

          <div className="mt-1 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCustomDialogOpen(false)}
              className="h-9 cursor-pointer rounded-full border-0 px-4 text-[12.5px] font-medium"
              style={{
                backgroundColor: 'var(--m3-surface-high)',
                color: 'var(--m3-text)'
              }}
            >
              {t('common.action.cancel')}
            </button>
            <button
              type="button"
              onClick={handleCreateCustom}
              className="h-9 cursor-pointer rounded-full border-0 px-4 text-[12.5px] font-medium"
              style={{
                backgroundColor: 'var(--m3-primary)',
                color: 'var(--m3-on-primary)'
              }}
            >
              {t('options.models.customDialog.submit')}
            </button>
          </div>
        </div>
      </M3Dialog>
    </div>
  );
}
