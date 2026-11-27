import { useState } from 'react';
import { ExternalLink, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import type { ModelCapability, ProviderConfig } from '@gemini-chrome/shared';
import { M3Dialog } from '../../components/M3Dialog';
import { M3Select } from '../../components/M3Select';
import { M3Switch } from '../../components/M3Switch';
import { useSettingsStore } from '../../stores/settingsStore';

const CAPABILITY_LABELS: Record<ModelCapability, string> = {
  vision: '视觉',
  thinking: '思考',
  tools: '工具'
};

const PROTOCOL_LABELS: Record<ProviderConfig['protocol'], string> = {
  'gemini-api': 'Gemini REST',
  'vertex-ai': 'Vertex AI',
  'openai-compat': 'OpenAI Chat',
  'anthropic-compat': 'Anthropic 兼容',
  'gemini-cli': 'Native Messaging',
  'gemini-web-experimental': 'Web Session'
};

function getProviderShort(prov: ProviderConfig): string {
  switch (prov.protocol) {
    case 'gemini-api':
      return 'AI';
    case 'vertex-ai':
      return 'VX';
    case 'openai-compat':
      return prov.isBuiltin ? 'OA' : '自';
    case 'anthropic-compat':
      return 'AN';
    case 'gemini-cli':
      return 'CL';
    case 'gemini-web-experimental':
      return 'WB';
  }
}

export function ModelsTab({ onNotify }: { onNotify: (msg: string) => void }) {
  const providers = useSettingsStore((s) => s.providers);
  const addCustomProvider = useSettingsStore((s) => s.addCustomProvider);
  const updateProvider = useSettingsStore((s) => s.updateProvider);
  const removeProvider = useSettingsStore((s) => s.removeProvider);
  const toggleProviderEnabled = useSettingsStore((s) => s.toggleProviderEnabled);
  const toggleModelEnabled = useSettingsStore((s) => s.toggleModelEnabled);
  const addManualModel = useSettingsStore((s) => s.addManualModel);
  const fetchProviderModels = useSettingsStore((s) => s.fetchProviderModels);
  const pingProvider = useSettingsStore((s) => s.pingProvider);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>(providers[0]?.id ?? '');
  const [showKey, setShowKey] = useState(false);
  const [manualModelOpen, setManualModelOpen] = useState(false);
  const [manualModelId, setManualModelId] = useState('');
  const [customDialogOpen, setCustomDialogOpen] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customBaseUrl, setCustomBaseUrl] = useState('https://api.example-relay.dev/v1');
  const [customApiKey, setCustomApiKey] = useState('');
  const [pinging, setPinging] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [pingFeedback, setPingFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [fetchFeedback, setFetchFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const filtered = providers.filter((p) =>
    p.name.toLowerCase().includes(searchQuery.trim().toLowerCase())
  );
  const selectedProvider =
    providers.find((p) => p.id === selectedId) ?? filtered[0] ?? providers[0];

  const handleCreateCustom = () => {
    const newId = addCustomProvider({
      name: customName,
      baseUrl: customBaseUrl,
      apiKey: customApiKey
    });
    setSelectedId(newId);
    setCustomName('');
    setCustomApiKey('');
    setPingFeedback(null);
    setFetchFeedback(null);
    setCustomDialogOpen(false);
    onNotify('已添加自定义 OpenAI 兼容服务商');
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
          ? `已拉取远端列表并新增 ${res.added} 个模型（共 ${res.total} 个）`
          : `远端同步完成，当前 ${res.total} 个模型已是最新`;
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

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
      {/* 左侧服务商目录 */}
      <aside
        className="flex w-full shrink-0 flex-col gap-2 p-2.5 md:w-[216px]"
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

        <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
          {filtered.map((prov) => {
            const isActive = selectedProvider?.id === prov.id;
            const enabledCount = prov.models.filter((m) => m.enabled).length;
            return (
              <button
                key={prov.id}
                type="button"
                onClick={() => {
                  setSelectedId(prov.id);
                  setShowKey(false);
                  setManualModelOpen(false);
                  setPingFeedback(null);
                  setFetchFeedback(null);
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-[10px] border-0 px-2 py-2 text-left transition-colors"
                style={{
                  backgroundColor: isActive
                    ? 'var(--m3-primary-container)'
                    : 'transparent',
                  color: isActive
                    ? 'var(--m3-on-primary-container)'
                    : 'var(--m3-text)'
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
                  <div className="truncate text-[11.5px] font-semibold">
                    {prov.name}
                  </div>
                  <div className="flex items-center gap-1 text-[10px] opacity-80">
                    <span>{enabledCount} 个已启用</span>
                    {prov.protocol === 'gemini-web-experimental' ? (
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
                    backgroundColor: prov.enabled
                      ? 'var(--m3-ok)'
                      : 'var(--m3-text-3)'
                  }}
                />
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setCustomDialogOpen(true)}
          className="inline-flex h-8 w-full cursor-pointer items-center justify-center gap-1 rounded-full border-0 text-[11.5px] font-medium transition-opacity hover:opacity-90"
          style={{
            backgroundColor: 'var(--m3-primary-container)',
            color: 'var(--m3-on-primary-container)'
          }}
        >
          <Plus size={13} />
          <span>添加自定义服务商</span>
        </button>
      </aside>

      {/* 右侧动态协议配置与模型列表 */}
      {selectedProvider ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
          <div
            className="flex items-center justify-between gap-3 rounded-[14px] px-3.5 py-3"
            style={{ backgroundColor: 'var(--m3-surface)' }}
          >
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
                {PROTOCOL_LABELS[selectedProvider.protocol]}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {!selectedProvider.isBuiltin ? (
                <button
                  type="button"
                  onClick={() => {
                    removeProvider(selectedProvider.id);
                    setSelectedId(providers[0]?.id ?? '');
                    setPingFeedback(null);
                    setFetchFeedback(null);
                    onNotify('已删除自定义服务商');
                  }}
                  aria-label="删除服务商"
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

          {/* 协议专属表单 */}
          {(selectedProvider.protocol === 'gemini-api' ||
            selectedProvider.protocol === 'openai-compat') && (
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
                <label className="mb-1 block text-[10.5px] font-semibold text-[var(--m3-text-2)]">
                  API Key
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={selectedProvider.apiKey ?? ''}
                    onChange={(e) =>
                      updateProvider(selectedProvider.id, { apiKey: e.target.value })
                    }
                    placeholder={
                      selectedProvider.protocol === 'gemini-api'
                        ? '输入 AIza... 密钥'
                        : '输入兼容 API 密钥'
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
                拼接端点：
                {(selectedProvider.baseUrl ?? '').replace(/\/+$/, '')}
                {selectedProvider.protocol === 'gemini-api'
                  ? '/models/{model}:generateContent'
                  : '/chat/completions'}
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
                    placeholder="输入 OAuth2 Access Token（gcloud auth print-access-token）"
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
                    ? `已就绪 · ${selectedProvider.lastPingMs ?? 24} ms`
                    : '待安装宿主（阶段 4 激活）'}
                </span>
              </div>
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

          {selectedProvider.protocol === 'gemini-web-experimental' && (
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

          {/* 模型列表管理 */}
          <div
            className="flex flex-col gap-2.5 rounded-[14px] p-3.5"
            style={{ backgroundColor: 'var(--m3-surface)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-[var(--m3-text)]">
                模型列表管理
              </span>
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
                  placeholder="输入模型 ID，如 gemini-2.5-pro-002"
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

            <div className="flex flex-col gap-1.5">
              {selectedProvider.models.map((model) => (
                <div
                  key={model.id}
                  className="flex items-center justify-between gap-2 rounded-[10px] px-2.5 py-2"
                  style={{ backgroundColor: 'var(--m3-bg)' }}
                >
                  <div className="min-w-0">
                    <div className="truncate font-mono text-[11.5px] font-semibold text-[var(--m3-text)]">
                      {model.label || model.id}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      {model.capabilities.map((cap) => (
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
                  <M3Switch
                    ariaLabel={`启停模型 ${model.id}`}
                    checked={model.enabled}
                    onCheckedChange={() =>
                      toggleModelEnabled(selectedProvider.id, model.id)
                    }
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      <M3Dialog
        open={customDialogOpen}
        onOpenChange={setCustomDialogOpen}
        title="添加自定义 OpenAI 兼容服务商"
        description="支持各类中转站、本地 Ollama 或自托管代理接口。"
      >
        <div className="flex flex-col gap-2.5">
          <div>
            <label className="mb-1 block text-[10.5px] font-semibold text-[var(--m3-text-2)]">
              服务商名称
            </label>
            <input
              type="text"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="例如：公司内部中转站"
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
              onChange={(e) => setCustomBaseUrl(e.target.value)}
              className="h-8 w-full rounded-[10px] border border-transparent px-2.5 text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-surface)',
                color: 'var(--m3-text)'
              }}
            />
          </div>
          <div>
            <label className="mb-1 block text-[10.5px] font-semibold text-[var(--m3-text-2)]">
              API Key（可选）
            </label>
            <input
              type="password"
              value={customApiKey}
              onChange={(e) => setCustomApiKey(e.target.value)}
              placeholder="sk-..."
              className="h-8 w-full rounded-[10px] border border-transparent px-2.5 text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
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
              创建服务商
            </button>
          </div>
        </div>
      </M3Dialog>
    </div>
  );
}
