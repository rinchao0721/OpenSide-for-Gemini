import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ExternalLink,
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
import {
  hasChromeRuntime,
  requestNativeMessagingPermission
} from '../../lib/chrome';
import { isLocalhostUrl } from '../../llm/providers/shared';
import {
  useSettingsStore,
  type CustomProviderProtocol
} from '../../stores/settingsStore';

const CAPABILITY_LABELS: Record<ModelCapability, string> = {
  vision: '支持读图',
  thinking: '思考',
  tools: '工具'
};

const PROTOCOL_LABELS: Record<
  Exclude<ProviderConfig['protocol'], 'gemini-web-experimental'>,
  string
> = {
  'gemini-api': 'Gemini 原生',
  'vertex-ai': 'Vertex AI',
  'openai-compat': 'OpenAI 兼容',
  'anthropic-compat': 'Anthropic 兼容',
  'gemini-cli': 'Native Messaging'
};

function getProtocolLabel(protocol: ProviderConfig['protocol']): string {
  if (
    typeof __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ !== 'undefined' &&
    __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ === true &&
    protocol === 'gemini-web-experimental'
  ) {
    return 'Web Session';
  }
  if (protocol === 'gemini-web-experimental') {
    return '自定义';
  }
  return PROTOCOL_LABELS[protocol];
}

const CUSTOM_PROTOCOL_DEFAULTS: Record<
  CustomProviderProtocol,
  { baseUrl: string; modelPlaceholder: string; keyPlaceholder: string }
> = {
  'openai-compat': {
    baseUrl: 'https://api.openai.com/v1',
    modelPlaceholder: '例如：gpt-4o 或 gemini-3.5-flash',
    keyPlaceholder: 'sk-...'
  },
  'gemini-api': {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    modelPlaceholder: '例如：gemini-3.5-flash',
    keyPlaceholder: 'AIza...'
  },
  'anthropic-compat': {
    baseUrl: 'https://api.anthropic.com/v1',
    modelPlaceholder: '例如：claude-sonnet-4-20250514',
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
  title: string;
}> = [
  { key: 'china', title: '国内常用' },
  { key: 'global', title: '国际与聚合' },
  { key: 'local', title: '本地部署' }
];

function getProviderShort(prov: ProviderConfig): string {
  switch (prov.protocol) {
    case 'gemini-api':
      return 'AI';
    case 'vertex-ai':
      return 'VX';
    case 'openai-compat':
      return prov.isBuiltin ? '自' : 'OA';
    case 'anthropic-compat':
      return 'AN';
    case 'gemini-cli':
      return 'CL';
    case 'gemini-web-experimental':
      return typeof __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ !== 'undefined' &&
        __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ === true
        ? 'WB'
        : 'AI';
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

export function ModelsTab({ onNotify }: { onNotify: (msg: string) => void }) {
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
  const [customName, setCustomName] = useState('自定义');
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
        getProtocolLabel(preset.protocol).toLowerCase().includes(q)
    );
  }, [presetSearch]);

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
    onNotify(`已添加供应商：${preset.name}`);
  };

  const handleOpenCustomDialog = () => {
    setCustomProtocol('openai-compat');
    setCustomName('自定义');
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
    onNotify(`已创建自定义供应商（${getProtocolLabel(customProtocol)}）`);
  };

  const handleGrantNativePermission = async () => {
    if (grantingPermission) return;
    setGrantingPermission(true);
    try {
      const res = await requestNativeMessagingPermission();
      if (res.granted) {
        await refreshBridgeStatus();
        await reconnectBridge();
        onNotify('已授予本机通信权限，正在连接本地宿主');
      } else {
        onNotify(res.error || '未授予本机通信权限');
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
      const msg = res.message || `连通性检测通过：${res.ms} ms`;
      setPingFeedback({ ok: true, text: msg });
      onNotify(msg);
    } else {
      const errText = res.error || '连通性检测失败，请检查密钥与网络配置';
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
          ? `已拉取远端完整列表，新增 ${res.added} 个默认未启用模型（共 ${res.total} 个）`
          : `远端列表已同步，共 ${res.total} 个模型`;
      setFetchFeedback({ ok: true, text: msg });
      onNotify(msg);
    } else {
      const errText = res.error || '拉取模型列表失败';
      setFetchFeedback({ ok: false, text: errText });
      onNotify(errText);
    }
  };

  const handleAddManualModel = () => {
    if (!selectedProvider || !manualModelId.trim()) return;
    addManualModel(selectedProvider.id, manualModelId);
    onNotify(`已添加模型：${manualModelId.trim()}`);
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
        className="flex w-full cursor-pointer items-center gap-2 rounded-[10px] border-0 px-2 py-2 text-left transition-colors"
        style={{
          backgroundColor: isActive
            ? 'var(--m3-primary-container)'
            : 'transparent',
          color: isActive ? 'var(--m3-on-primary-container)' : 'var(--m3-text)'
        }}
      >
        <span
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] text-[11px] font-bold"
          style={{
            backgroundColor: 'var(--m3-bg)',
            color: 'var(--m3-primary)'
          }}
        >
          {getProviderShort(prov)}
        </span>
        <span className="min-w-0 flex-1">
          <div className="truncate text-[11.5px] font-semibold">{prov.name}</div>
          <div className="flex items-center gap-1 text-[10px] opacity-80">
            <span>{enabledCount} 个已启用</span>
            {typeof __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ !== 'undefined' &&
            __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ === true &&
            prov.protocol === 'gemini-web-experimental' ? (
              <span
                className="rounded-full px-1.5 text-[9.5px]"
                style={{
                  backgroundColor: 'var(--m3-warn-bg)',
                  color: 'var(--m3-warn)'
                }}
              >
                实验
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

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
      {/* 左侧服务商目录 */}
      <aside
        className="flex w-full shrink-0 flex-col gap-2 p-2.5 md:w-[224px]"
        style={{
          backgroundColor: 'var(--m3-surface)',
          borderRight: '1px solid var(--m3-outline)'
        }}
      >
        <div className="relative flex items-center">
          <Search
            size={13}
            className="pointer-events-none absolute left-2.5 text-[var(--m3-text-3)]"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索服务商..."
            className="h-8 w-full rounded-full border-0 pl-8 pr-3 text-[11.5px] outline-none"
            style={{
              backgroundColor: 'var(--m3-bg)',
              color: 'var(--m3-text)'
            }}
          />
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
          {builtinProviders.length > 0 ? (
            <div className="flex flex-col gap-0.5">
              <div className="px-2 py-0.5 text-[10px] font-semibold text-[var(--m3-text-3)]">
                核心服务商
              </div>
              {builtinProviders.map(renderProviderCatalogItem)}
            </div>
          ) : null}

          {addedProviders.length > 0 ? (
            <div className="flex flex-col gap-0.5">
              <div className="px-2 py-0.5 text-[10px] font-semibold text-[var(--m3-text-3)]">
                已添加供应商
              </div>
              {addedProviders.map(renderProviderCatalogItem)}
            </div>
          ) : null}
        </div>

        <button
          type="button"
          onClick={() => setCatalogViewOpen(true)}
          className="inline-flex h-8 w-full cursor-pointer items-center justify-center gap-1 rounded-full border-0 text-[11.5px] font-medium transition-opacity hover:opacity-90"
          style={{
            backgroundColor: catalogViewOpen
              ? 'var(--m3-primary)'
              : 'var(--m3-primary-container)',
            color: catalogViewOpen
              ? 'var(--m3-on-primary)'
              : 'var(--m3-on-primary-container)'
          }}
        >
          <Plus size={13} />
          <span>添加供应商</span>
        </button>
      </aside>

      {/* 右侧主区：预设目录视图 或 选中服务商配置详情 */}
      {catalogViewOpen ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCatalogViewOpen(false)}
                className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border-0 px-3 text-[11.5px] font-medium"
                style={{
                  backgroundColor: 'var(--m3-surface)',
                  color: 'var(--m3-text)'
                }}
              >
                <ArrowLeft size={13} />
                <span>返回配置</span>
              </button>
              <span className="text-[14px] font-semibold text-[var(--m3-text)]">
                添加供应商
              </span>
            </div>

            <div className="relative w-full sm:w-[240px]">
              <Search
                size={13}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--m3-text-3)]"
              />
              <input
                type="text"
                value={presetSearch}
                onChange={(e) => setPresetSearch(e.target.value)}
                placeholder="搜索预设厂商、协议或域名..."
                className="h-8 w-full rounded-full border-0 pl-8 pr-3 text-[11.5px] outline-none"
                style={{
                  backgroundColor: 'var(--m3-surface)',
                  color: 'var(--m3-text)'
                }}
              />
            </div>
          </div>

          {/* 首屏自定义供应商入口卡 */}
          <button
            type="button"
            onClick={handleOpenCustomDialog}
            className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-[14px] border-0 p-3.5 text-left transition-colors hover:bg-[var(--m3-surface-high)]"
            style={{
              backgroundColor: 'var(--m3-primary-container)',
              color: 'var(--m3-on-primary-container)'
            }}
          >
            <div className="flex min-w-0 items-center gap-3">
              <span
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                style={{
                  backgroundColor: 'var(--m3-bg)',
                  color: 'var(--m3-primary)'
                }}
              >
                <Sliders size={16} />
              </span>
              <div className="min-w-0">
                <div className="text-[13px] font-semibold">
                  创建自定义供应商
                </div>
                <div className="mt-0.5 truncate text-[11px] opacity-85">
                  支持 OpenAI 兼容、Gemini 原生与 Anthropic 兼容三协议及本地免 Key 服务
                </div>
              </div>
            </div>
            <span
              className="shrink-0 rounded-full px-3 py-1 text-[11px] font-medium"
              style={{
                backgroundColor: 'var(--m3-primary)',
                color: 'var(--m3-on-primary)'
              }}
            >
              立即创建
            </span>
          </button>

          {/* 按地域与部署类型分组的官方预设网格 */}
          {PRESET_GROUPS.map((group) => {
            const items = filteredPresets.filter((p) => p.group === group.key);
            if (items.length === 0) return null;
            return (
              <div key={group.key} className="flex flex-col gap-2">
                <div className="text-[11.5px] font-semibold text-[var(--m3-text-2)]">
                  {group.title}
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {items.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleSelectPreset(preset)}
                      className="flex cursor-pointer flex-col gap-1.5 rounded-[14px] border-0 p-3 text-left transition-colors hover:bg-[var(--m3-surface-high)]"
                      style={{
                        backgroundColor: 'var(--m3-surface)',
                        color: 'var(--m3-text)'
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[12.5px] font-semibold">
                          {preset.name}
                        </span>
                        <span
                          className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium"
                          style={{
                            backgroundColor: 'var(--m3-surface-high)',
                            color: 'var(--m3-text-2)'
                          }}
                        >
                          {preset.badge || getProtocolLabel(preset.protocol)}
                        </span>
                      </div>
                      <div className="truncate font-mono text-[10.5px] text-[var(--m3-text-3)]">
                        {preset.baseUrl}
                      </div>
                      <div className="flex items-center justify-between text-[10.5px] text-[var(--m3-text-2)]">
                        <span>预设 {preset.defaultModels.length} 个模型</span>
                        <span className="font-medium text-[var(--m3-primary)]">
                          + 添加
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
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
          {/* 服务商顶部信息与协议切换 */}
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] px-3.5 py-3"
            style={{ backgroundColor: 'var(--m3-surface)' }}
          >
            {canEditProtocolAndName ? (
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={selectedProvider.name}
                  onChange={(e) =>
                    updateProvider(selectedProvider.id, { name: e.target.value })
                  }
                  aria-label="供应商显示名称"
                  className="h-8 min-w-[140px] flex-1 rounded-[10px] border border-transparent px-2.5 text-[12.5px] font-semibold outline-none focus:border-[var(--m3-primary)]"
                  style={{
                    backgroundColor: 'var(--m3-bg)',
                    color: 'var(--m3-text)'
                  }}
                />
                <div className="w-[148px] shrink-0">
                  <M3Select
                    ariaLabel="接口协议"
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
                      { value: 'openai-compat', label: 'OpenAI 兼容' },
                      { value: 'gemini-api', label: 'Gemini 原生' },
                      { value: 'anthropic-compat', label: 'Anthropic 兼容' }
                    ]}
                  />
                </div>
              </div>
            ) : (
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate text-[13px] font-semibold text-[var(--m3-text)]">
                  {selectedProvider.name}
                </span>
                <span
                  className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium"
                  style={{
                    backgroundColor: 'var(--m3-surface-high)',
                    color: 'var(--m3-text-2)'
                  }}
                >
                  {getProtocolLabel(selectedProvider.protocol)}
                </span>
              </div>
            )}

            <div className="flex shrink-0 items-center gap-2">
              {!selectedProvider.isBuiltin ? (
                <button
                  type="button"
                  onClick={() => {
                    removeProvider(selectedProvider.id);
                    setSelectedId(providers[0]?.id ?? '');
                    resetDetailTransientState();
                    onNotify('已删除供应商');
                  }}
                  aria-label="删除供应商"
                  className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-err)] hover:bg-[var(--m3-err-bg)]"
                >
                  <Trash2 size={14} />
                </button>
              ) : null}
              <M3Switch
                ariaLabel="启停服务商"
                checked={selectedProvider.enabled}
                onCheckedChange={() => {
                  toggleProviderEnabled(selectedProvider.id);
                  onNotify(
                    `${selectedProvider.name} 已${selectedProvider.enabled ? '停用' : '启用'}`
                  );
                }}
              />
            </div>
          </div>

          {/* 三协议通用连接与鉴权表单 */}
          {(selectedProvider.protocol === 'gemini-api' ||
            selectedProvider.protocol === 'openai-compat' ||
            selectedProvider.protocol === 'anthropic-compat') && (
            <div
              className="flex flex-col gap-2.5 rounded-[14px] p-3.5"
              style={{ backgroundColor: 'var(--m3-surface)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold text-[var(--m3-text)]">
                  连接鉴权与接口地址
                </span>
                {selectedProvider.protocol === 'gemini-api' ? (
                  <a
                    href="https://aistudio.google.com/apikey"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium no-underline"
                    style={{
                      backgroundColor: 'var(--m3-primary-container)',
                      color: 'var(--m3-on-primary-container)'
                    }}
                  >
                    <span>去 AI Studio 获取 Key</span>
                    <ExternalLink size={11} />
                  </a>
                ) : null}
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label className="text-[10.5px] font-semibold text-[var(--m3-text-2)]">
                    API Key
                    {supportsEmptyKeyHint ? (
                      <span className="ml-1.5 font-normal text-[var(--m3-ok)]">
                        （本地服务可留空）
                      </span>
                    ) : null}
                  </label>
                  {selectedProvider.protocol !== 'gemini-api' ? (
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-[10.5px] text-[var(--m3-text-2)]">
                      <span>允许免填 Key</span>
                      <M3Switch
                        ariaLabel="允许免填 Key"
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
                        ? '本地服务可留空，或填写访问令牌'
                        : CUSTOM_PROTOCOL_DEFAULTS[selectedProvider.protocol]
                            .keyPlaceholder
                    }
                    className="h-8 min-w-0 flex-1 rounded-[10px] border border-transparent px-2.5 text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
                    style={{
                      backgroundColor: 'var(--m3-bg)',
                      color: 'var(--m3-text)'
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    className="h-8 cursor-pointer rounded-full border-0 px-3 text-[11px] font-medium"
                    style={{
                      backgroundColor: 'var(--m3-surface-high)',
                      color: 'var(--m3-text)'
                    }}
                  >
                    {showKey ? '隐藏' : '显示'}
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[10.5px] font-semibold text-[var(--m3-text-2)]">
                  API Host / Base URL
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
                    className="h-8 min-w-0 flex-1 rounded-[10px] border border-transparent px-2.5 text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
                    style={{
                      backgroundColor: 'var(--m3-bg)',
                      color: 'var(--m3-text)'
                    }}
                  />
                  <button
                    type="button"
                    disabled={pinging}
                    onClick={() => void handlePing(selectedProvider.id)}
                    className="h-8 cursor-pointer rounded-full border-0 px-3.5 text-[11px] font-medium disabled:opacity-60"
                    style={{
                      backgroundColor: 'var(--m3-primary)',
                      color: 'var(--m3-on-primary)'
                    }}
                  >
                    {pinging ? '检测中...' : '检测'}
                  </button>
                </div>
              </div>

              <div
                className="break-all rounded-lg px-2.5 py-1.5 font-mono text-[10.5px] text-[var(--m3-text-2)]"
                style={{ backgroundColor: 'var(--m3-surface-low)' }}
              >
                拼接端点：{getEndpointPreview(selectedProvider)}
              </div>

              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--m3-text-2)]">最近连通性状态</span>
                <span
                  className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                  style={{
                    backgroundColor:
                      selectedProvider.lastPingStatus === 'ok'
                        ? 'var(--m3-ok-bg)'
                        : selectedProvider.lastPingStatus === 'error'
                          ? 'var(--m3-err-bg)'
                          : 'var(--m3-surface-high)',
                    color:
                      selectedProvider.lastPingStatus === 'ok'
                        ? 'var(--m3-ok)'
                        : selectedProvider.lastPingStatus === 'error'
                          ? 'var(--m3-err)'
                          : 'var(--m3-text-2)'
                  }}
                >
                  {selectedProvider.lastPingStatus === 'ok'
                    ? `${selectedProvider.lastPingMs ?? 0} ms · 正常`
                    : selectedProvider.lastPingStatus === 'error'
                      ? '连接异常'
                      : '待检测'}
                </span>
              </div>

              {pingFeedback ? (
                <div
                  className="rounded-lg px-2.5 py-2 text-[11px] leading-relaxed break-words"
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
            </div>
          )}

          {selectedProvider.protocol === 'vertex-ai' && (
            <div
              className="flex flex-col gap-2.5 rounded-[14px] p-3.5"
              style={{ backgroundColor: 'var(--m3-surface)' }}
            >
              <div className="text-[12px] font-semibold text-[var(--m3-text)]">
                Vertex AI 企业配置
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[10.5px] font-semibold text-[var(--m3-text-2)]">
                    GCP Project ID
                  </label>
                  <input
                    type="text"
                    value={selectedProvider.gcpProjectId ?? ''}
                    onChange={(e) =>
                      updateProvider(selectedProvider.id, {
                        gcpProjectId: e.target.value
                      })
                    }
                    className="h-8 w-full rounded-[10px] border border-transparent px-2.5 text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
                    style={{
                      backgroundColor: 'var(--m3-bg)',
                      color: 'var(--m3-text)'
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[10.5px] font-semibold text-[var(--m3-text-2)]">
                    Region 区域
                  </label>
                  <M3Select
                    ariaLabel="选择 GCP 区域"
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
                <label className="mb-1 block text-[10.5px] font-semibold text-[var(--m3-text-2)]">
                  Bearer Token（直连时必填）
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={selectedProvider.apiKey ?? ''}
                    onChange={(e) =>
                      updateProvider(selectedProvider.id, { apiKey: e.target.value })
                    }
                    placeholder="输入 OAuth2 Access Token"
                    className="h-8 min-w-0 flex-1 rounded-[10px] border border-transparent px-2.5 text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
                    style={{
                      backgroundColor: 'var(--m3-bg)',
                      color: 'var(--m3-text)'
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    className="h-8 cursor-pointer rounded-full border-0 px-3 text-[11px] font-medium"
                    style={{
                      backgroundColor: 'var(--m3-surface-high)',
                      color: 'var(--m3-text)'
                    }}
                  >
                    {showKey ? '隐藏' : '显示'}
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[10.5px] font-semibold text-[var(--m3-text-2)]">
                  自定义 ADC 代理 Base URL（可选）
                </label>
                <input
                  type="text"
                  value={selectedProvider.baseUrl ?? ''}
                  onChange={(e) =>
                    updateProvider(selectedProvider.id, { baseUrl: e.target.value })
                  }
                  placeholder="例如 http://127.0.0.1:8080/v1（留空则直连 Vertex AI 官方端点）"
                  className="h-8 w-full rounded-[10px] border border-transparent px-2.5 text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
                  style={{
                    backgroundColor: 'var(--m3-bg)',
                    color: 'var(--m3-text)'
                  }}
                />
              </div>

              <div className="flex items-end justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <label className="mb-1 block text-[10.5px] font-semibold text-[var(--m3-text-2)]">
                    鉴权模式
                  </label>
                  <M3Select
                    ariaLabel="选择 Vertex 鉴权模式"
                    value={selectedProvider.vertexAuthMode ?? 'adc-proxy'}
                    onValueChange={(val) =>
                      updateProvider(selectedProvider.id, {
                        vertexAuthMode: val as 'adc-proxy' | 'bearer-token'
                      })
                    }
                    options={[
                      { value: 'adc-proxy', label: '本地 ADC 代理通道' },
                      { value: 'bearer-token', label: 'Bearer Access Token' }
                    ]}
                  />
                </div>
                <button
                  type="button"
                  disabled={pinging}
                  onClick={() => void handlePing(selectedProvider.id)}
                  className="h-8 shrink-0 cursor-pointer rounded-full border-0 px-3.5 text-[11px] font-medium disabled:opacity-60"
                  style={{
                    backgroundColor: 'var(--m3-primary)',
                    color: 'var(--m3-on-primary)'
                  }}
                >
                  {pinging ? '检测中...' : '检测连通性'}
                </button>
              </div>

              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--m3-text-2)]">最近连通性状态</span>
                <span
                  className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                  style={{
                    backgroundColor:
                      selectedProvider.lastPingStatus === 'ok'
                        ? 'var(--m3-ok-bg)'
                        : selectedProvider.lastPingStatus === 'error'
                          ? 'var(--m3-err-bg)'
                          : 'var(--m3-surface-high)',
                    color:
                      selectedProvider.lastPingStatus === 'ok'
                        ? 'var(--m3-ok)'
                        : selectedProvider.lastPingStatus === 'error'
                          ? 'var(--m3-err)'
                          : 'var(--m3-text-2)'
                  }}
                >
                  {selectedProvider.lastPingStatus === 'ok'
                    ? `${selectedProvider.lastPingMs ?? 0} ms · 正常`
                    : selectedProvider.lastPingStatus === 'error'
                      ? '连接异常'
                      : '待检测'}
                </span>
              </div>

              {pingFeedback ? (
                <div
                  className="rounded-lg px-2.5 py-2 text-[11px] leading-relaxed break-words"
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
            </div>
          )}

          {selectedProvider.protocol === 'gemini-cli' && (
            <div
              className="flex flex-col gap-2.5 rounded-[14px] p-3.5"
              style={{ backgroundColor: 'var(--m3-surface)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[12px] font-semibold text-[var(--m3-text)]">
                    Native Messaging 本地宿主
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--m3-text-2)]">
                    {selectedProvider.cliAccountHint ||
                      '通过 Native Messaging 复用本机已登录的 Gemini CLI 额度'}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={pinging}
                  onClick={() => void handlePing(selectedProvider.id)}
                  className="h-7 shrink-0 cursor-pointer rounded-full border-0 px-3 text-[11px] font-medium disabled:opacity-60"
                  style={{
                    backgroundColor: 'var(--m3-primary-container)',
                    color: 'var(--m3-on-primary-container)'
                  }}
                >
                  {pinging ? '探测中...' : '重测连接'}
                </button>
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--m3-text-2)]">本地宿主状态</span>
                <span
                  className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                  style={{
                    backgroundColor: selectedProvider.cliHostReady
                      ? 'var(--m3-ok-bg)'
                      : 'var(--m3-warn-bg)',
                    color: selectedProvider.cliHostReady
                      ? 'var(--m3-ok)'
                      : 'var(--m3-warn)'
                  }}
                >
                  {selectedProvider.cliHostReady
                    ? typeof selectedProvider.lastPingMs === 'number'
                      ? `已就绪 · ${selectedProvider.lastPingMs} ms`
                      : '已就绪'
                    : '未连接本地宿主'}
                </span>
              </div>
              {hasChromeRuntime() && !bridgeRuntime.nativePermissionGranted ? (
                <div
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2.5"
                  style={{
                    backgroundColor: 'var(--m3-bg)',
                    color: 'var(--m3-text-2)'
                  }}
                >
                  <span className="min-w-0 flex-1 text-[11px] leading-relaxed">
                    连接本机 Gemini CLI 需一次性授予本机进程通信权限。
                  </span>
                  <button
                    type="button"
                    disabled={grantingPermission}
                    onClick={() => void handleGrantNativePermission()}
                    className="h-7 shrink-0 cursor-pointer rounded-full border-0 px-3 text-[11px] font-medium disabled:opacity-60"
                    style={{
                      backgroundColor: 'var(--m3-primary)',
                      color: 'var(--m3-on-primary)'
                    }}
                  >
                    {grantingPermission ? '授权中...' : '授予本机通信权限'}
                  </button>
                </div>
              ) : null}
              {pingFeedback ? (
                <div
                  className="rounded-lg px-2.5 py-2 text-[11px] leading-relaxed break-words"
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
            </div>
          )}

          {typeof __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ !== 'undefined' &&
            __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ === true &&
            selectedProvider.protocol === 'gemini-web-experimental' && (
            <div
              className="rounded-xl p-3 text-[11.5px] leading-relaxed"
              style={{
                backgroundColor: 'var(--m3-warn-bg)',
                color: 'var(--m3-warn)'
              }}
            >
              实验性网页桥接将复用当前 Chrome 已登录的{' '}
              <span className="font-mono font-semibold">gemini.google.com</span>{' '}
              会话执行轻量对话；该通道无官方接口保障，页面改版时可能短暂不可用。
            </div>
          )}

          {/* 完整模型列表管理与搜索筛选 */}
          <div
            className="flex flex-col gap-2.5 rounded-[14px] p-3.5"
            style={{ backgroundColor: 'var(--m3-surface)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[12px] font-semibold text-[var(--m3-text)]">
                  模型列表管理
                </span>
                <span
                  className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                  style={{
                    backgroundColor: 'var(--m3-surface-high)',
                    color: 'var(--m3-text-2)'
                  }}
                >
                  已启用 {enabledModelCount} / 共 {selectedProvider.models.length}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={fetching}
                  onClick={() => void handleFetchModels(selectedProvider.id)}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border-0 px-3 text-[11px] font-medium disabled:opacity-60"
                  style={{
                    backgroundColor: 'var(--m3-surface-high)',
                    color: 'var(--m3-text)'
                  }}
                >
                  <RefreshCw size={11} className={fetching ? 'animate-spin' : ''} />
                  <span>{fetching ? '拉取中...' : '拉取模型'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setManualModelOpen((v) => !v)}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border-0 px-3 text-[11px] font-medium"
                  style={{
                    backgroundColor: 'var(--m3-primary-container)',
                    color: 'var(--m3-on-primary-container)'
                  }}
                >
                  <Plus size={11} />
                  <span>手动添加</span>
                </button>
              </div>
            </div>

            {/* 搜索、仅看支持读图与批量操作条 */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[160px] flex-1">
                <Search
                  size={12}
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--m3-text-3)]"
                />
                <input
                  type="text"
                  value={modelSearch}
                  onChange={(e) => setModelSearch(e.target.value)}
                  placeholder="搜索模型 ID 或名称..."
                  className="h-7.5 w-full rounded-full border border-transparent pl-7 pr-3 text-[11px] outline-none focus:border-[var(--m3-primary)]"
                  style={{
                    backgroundColor: 'var(--m3-bg)',
                    color: 'var(--m3-text)'
                  }}
                />
              </div>

              <button
                type="button"
                onClick={() => setVisionOnly((v) => !v)}
                className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border-0 px-2.5 text-[10.5px] font-medium transition-colors"
                style={{
                  backgroundColor: visionOnly
                    ? 'var(--m3-primary-container)'
                    : 'var(--m3-bg)',
                  color: visionOnly
                    ? 'var(--m3-on-primary-container)'
                    : 'var(--m3-text-2)'
                }}
              >
                <ImageIcon size={11} />
                <span>仅看支持读图</span>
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
                className="h-7.5 cursor-pointer rounded-full border-0 px-2.5 text-[10.5px] font-medium disabled:opacity-45"
                style={{
                  backgroundColor: 'var(--m3-bg)',
                  color: 'var(--m3-primary)'
                }}
              >
                全选当前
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
                className="h-7.5 cursor-pointer rounded-full border-0 px-2.5 text-[10.5px] font-medium disabled:opacity-45"
                style={{
                  backgroundColor: 'var(--m3-bg)',
                  color: 'var(--m3-text-2)'
                }}
              >
                取消当前
              </button>
            </div>

            {fetchFeedback ? (
              <div
                className="rounded-lg px-2.5 py-2 text-[11px] leading-relaxed break-words"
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
                  placeholder="输入模型 ID，如 gemini-3.5-flash"
                  className="h-8 min-w-0 flex-1 rounded-[10px] border border-transparent px-2.5 text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
                  style={{
                    backgroundColor: 'var(--m3-bg)',
                    color: 'var(--m3-text)'
                  }}
                />
                <button
                  type="button"
                  onClick={handleAddManualModel}
                  className="h-8 cursor-pointer rounded-full border-0 px-3.5 text-[11px] font-medium"
                  style={{
                    backgroundColor: 'var(--m3-primary)',
                    color: 'var(--m3-on-primary)'
                  }}
                >
                  确认
                </button>
              </div>
            ) : null}

            {visibleModels.length === 0 ? (
              <div
                className="rounded-[10px] px-3 py-4 text-center text-[11px] text-[var(--m3-text-3)]"
                style={{ backgroundColor: 'var(--m3-bg)' }}
              >
                暂无匹配的模型条目
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                {visibleModels.map((model) => {
                  const hasVision = model.capabilities.includes('vision');
                  const extraCaps = model.capabilities.filter((c) => c !== 'vision');
                  return (
                    <div
                      key={model.id}
                      className="flex items-center justify-between gap-2 rounded-[10px] px-2.5 py-2"
                      style={{ backgroundColor: 'var(--m3-bg)' }}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-baseline gap-2">
                          <span className="truncate font-mono text-[11.5px] font-semibold text-[var(--m3-text)]">
                            {model.id}
                          </span>
                          {model.label && model.label !== model.id ? (
                            <span className="truncate text-[10.5px] text-[var(--m3-text-3)]">
                              {model.label}
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          {hasVision ? (
                            <span
                              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[9.5px] font-medium"
                              style={{
                                backgroundColor: 'var(--m3-primary-container)',
                                color: 'var(--m3-on-primary-container)'
                              }}
                            >
                              <ImageIcon size={10} />
                              <span>支持读图</span>
                            </span>
                          ) : (
                            <span
                              className="rounded-full px-2 py-0.5 text-[9.5px] font-medium"
                              style={{
                                backgroundColor: 'var(--m3-surface-high)',
                                color: 'var(--m3-text-2)'
                              }}
                            >
                              仅文本
                            </span>
                          )}
                          {extraCaps.map((cap) => (
                            <span
                              key={cap}
                              className="rounded-full px-1.5 py-0.5 text-[9.5px] font-medium"
                              style={{
                                backgroundColor: 'var(--m3-surface-high)',
                                color: 'var(--m3-text-2)'
                              }}
                            >
                              {CAPABILITY_LABELS[cap]}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <M3Switch
                          ariaLabel={`启停模型 ${model.id}`}
                          checked={model.enabled}
                          onCheckedChange={() =>
                            toggleModelEnabled(selectedProvider.id, model.id)
                          }
                        />
                        <button
                          type="button"
                          onClick={() => {
                            removeModel(selectedProvider.id, model.id);
                            onNotify(`已移除模型：${model.id}`);
                          }}
                          aria-label={`移除模型 ${model.id}`}
                          className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-text-3)] hover:bg-[var(--m3-err-bg)] hover:text-[var(--m3-err)]"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* 创建自定义供应商弹窗 */}
      <M3Dialog
        open={customDialogOpen}
        onOpenChange={setCustomDialogOpen}
        title="创建自定义供应商"
        description="支持三类主流协议，适用于代理网关、开源兼容服务与本地推理。"
      >
        <div className="flex flex-col gap-2.5">
          <div>
            <label className="mb-1 block text-[10.5px] font-semibold text-[var(--m3-text-2)]">
              接口协议
            </label>
            <M3Select
              ariaLabel="选择接口协议"
              value={customProtocol}
              onValueChange={(val) =>
                handleCustomProtocolChange(val as CustomProviderProtocol)
              }
              options={[
                { value: 'openai-compat', label: 'OpenAI 兼容' },
                { value: 'gemini-api', label: 'Gemini 原生' },
                { value: 'anthropic-compat', label: 'Anthropic 兼容' }
              ]}
            />
          </div>

          <div>
            <label className="mb-1 block text-[10.5px] font-semibold text-[var(--m3-text-2)]">
              供应商名称
            </label>
            <input
              type="text"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="自定义"
              className="h-8 w-full rounded-[10px] border border-transparent px-2.5 text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-surface)',
                color: 'var(--m3-text)'
              }}
            />
          </div>

          <div>
            <label className="mb-1 block text-[10.5px] font-semibold text-[var(--m3-text-2)]">
              Base URL
            </label>
            <input
              type="text"
              value={customBaseUrl}
              onChange={(e) => {
                setCustomBaseUrlTouched(true);
                setCustomBaseUrl(e.target.value);
              }}
              placeholder={CUSTOM_PROTOCOL_DEFAULTS[customProtocol].baseUrl}
              className="h-8 w-full rounded-[10px] border border-transparent px-2.5 font-mono text-[11px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-surface)',
                color: 'var(--m3-text)'
              }}
            />
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <label className="text-[10.5px] font-semibold text-[var(--m3-text-2)]">
                API Key
              </label>
              {customProtocol !== 'gemini-api' ? (
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[10.5px] text-[var(--m3-text-2)]">
                  <span>本地服务允许免填 Key</span>
                  <M3Switch
                    ariaLabel="本地服务允许免填 Key"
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
                  ? '可留空'
                  : CUSTOM_PROTOCOL_DEFAULTS[customProtocol].keyPlaceholder
              }
              className="h-8 w-full rounded-[10px] border border-transparent px-2.5 text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-surface)',
                color: 'var(--m3-text)'
              }}
            />
          </div>

          <div>
            <label className="mb-1 block text-[10.5px] font-semibold text-[var(--m3-text-2)]">
              初始模型 ID（可选）
            </label>
            <input
              type="text"
              value={customInitialModel}
              onChange={(e) => setCustomInitialModel(e.target.value)}
              placeholder={CUSTOM_PROTOCOL_DEFAULTS[customProtocol].modelPlaceholder}
              className="h-8 w-full rounded-[10px] border border-transparent px-2.5 font-mono text-[11px] outline-none focus:border-[var(--m3-primary)]"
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
              className="h-8 cursor-pointer rounded-full border-0 px-3.5 text-[11.5px]"
              style={{
                backgroundColor: 'var(--m3-surface-high)',
                color: 'var(--m3-text)'
              }}
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleCreateCustom}
              className="h-8 cursor-pointer rounded-full border-0 px-4 text-[11.5px] font-medium"
              style={{
                backgroundColor: 'var(--m3-primary)',
                color: 'var(--m3-on-primary)'
              }}
            >
              创建供应商
            </button>
          </div>
        </div>
      </M3Dialog>
    </div>
  );
}
