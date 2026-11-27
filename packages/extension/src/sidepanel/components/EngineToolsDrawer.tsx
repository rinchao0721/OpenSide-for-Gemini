import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  Unplug,
  X
} from 'lucide-react';
import type {
  BrowserToolName,
  EngineRuntimeStatus,
  ToolDefinition,
  ToolExecutionRequest,
  ToolExecutionResult
} from '@gemini-chrome/shared';
import { M3Select } from '../../components/M3Select';
import { useT, type TFunction } from '../../i18n';
import {
  detachAllEngineTabs,
  executeEngineTool,
  getEngineStatus,
  hasChromeRuntime,
  listEngineTools
} from '../../lib/chrome';
import { useSessionStore } from '../../stores/sessionStore';
import { useSettingsStore } from '../../stores/settingsStore';

interface EngineToolsDrawerProps {
  open: boolean;
  onClose: () => void;
}

interface QuickPreset {
  labelKey:
    | 'readPage'
    | 'screenshot'
    | 'getPageText'
    | 'newTab'
    | 'console'
    | 'network'
    | 'blacklistTest';
  toolName: BrowserToolName;
  input: Record<string, unknown>;
  tone?: 'default' | 'warn';
}

const QUICK_PRESETS: QuickPreset[] = [
  { labelKey: 'readPage', toolName: 'read_page', input: { filter: 'interactive' } },
  { labelKey: 'screenshot', toolName: 'computer', input: { action: 'screenshot' } },
  { labelKey: 'getPageText', toolName: 'get_page_text', input: {} },
  { labelKey: 'newTab', toolName: 'tabs_create', input: { url: 'https://example.com' } },
  { labelKey: 'console', toolName: 'read_console_messages', input: {} },
  { labelKey: 'network', toolName: 'read_network_requests', input: {} },
  {
    labelKey: 'blacklistTest',
    toolName: 'navigate',
    input: { url: 'https://paypal.com' },
    tone: 'warn'
  }
];

const CURATED_TOOL_DEFAULTS: Partial<Record<BrowserToolName, Record<string, unknown>>> = {
  read_page: { filter: 'interactive' },
  computer: { action: 'screenshot' },
  get_page_text: {},
  find: { query: 'search' },
  form_input: { ref: 'ref_1', value: 'gemini' },
  navigate: { url: 'https://example.com' },
  javascript_tool: { code: 'document.title' },
  resize_window: { width: 1280, height: 800 },
  file_upload: { paths: [] },
  upload_image: { imageBase64: '' },
  read_console_messages: {},
  read_network_requests: {},
  tabs_context: {},
  tabs_context_mcp: {},
  tabs_create: { url: 'https://example.com' },
  tabs_create_mcp: { url: 'https://example.com' },
  tabs_close_mcp: { tabId: 0 },
  shortcuts_list: {},
  shortcuts_execute: { command: '/summarize' },
  update_plan: {
    steps: [{ title: 'Read interactive tree', status: 'active' }]
  },
  turn_answer_start: { summary: 'Summary ready' },
  gif_creator: { action: 'start_recording' },
  browser_batch: {
    steps: [{ toolName: 'read_page', input: { filter: 'interactive' } }]
  }
};

function buildDefaultParamsForTool(tool?: ToolDefinition): Record<string, unknown> {
  if (!tool) return {};
  const curated = CURATED_TOOL_DEFAULTS[tool.name];
  if (curated) {
    return curated;
  }

  const output: Record<string, unknown> = {};
  const required = new Set(tool.inputSchema.required ?? []);
  for (const [key, prop] of Object.entries(tool.inputSchema.properties ?? {})) {
    if (prop.default !== undefined) {
      output[key] = prop.default;
      continue;
    }
    if (!required.has(key)) continue;
    if (prop.enum && prop.enum.length > 0) {
      output[key] = prop.enum[0];
    } else if (prop.type === 'number' || prop.type === 'integer') {
      output[key] = 0;
    } else if (prop.type === 'boolean') {
      output[key] = false;
    } else if (prop.type === 'array') {
      output[key] = [];
    } else if (prop.type === 'object') {
      output[key] = {};
    } else {
      output[key] = '';
    }
  }
  return output;
}

function formatHeartbeatTime(
  timestamp: number | null,
  locale: 'zh' | 'en',
  fallback: string
): string {
  if (!timestamp) return fallback;
  try {
    return new Date(timestamp).toLocaleTimeString(locale === 'zh' ? 'zh-CN' : 'en-US', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  } catch {
    return String(timestamp);
  }
}

function getRiskLabel(
  risk: ToolDefinition['riskLevel'],
  t: TFunction
): {
  label: string;
  bg: string;
  color: string;
} {
  switch (risk) {
    case 'high':
      return {
        label: t('sidepanel.engineTools.riskHigh'),
        bg: 'var(--m3-err-bg)',
        color: 'var(--m3-err)'
      };
    case 'interact':
      return {
        label: t('sidepanel.engineTools.riskInteract'),
        bg: 'var(--m3-warn-bg)',
        color: 'var(--m3-warn)'
      };
    default:
      return {
        label: t('sidepanel.engineTools.riskReadonly'),
        bg: 'var(--m3-ok-bg)',
        color: 'var(--m3-ok)'
      };
  }
}

export function EngineToolsDrawer({ open, onClose }: EngineToolsDrawerProps) {
  const { t, locale } = useT();
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const activeTabInfo = useSessionStore((s) => s.activeTabInfo);
  const refreshActiveTab = useSessionStore((s) => s.refreshActiveTab);
  const showToast = useSessionStore((s) => s.showToast);

  const [status, setStatus] = useState<EngineRuntimeStatus | null>(null);
  const [tools, setTools] = useState<ToolDefinition[]>([]);
  const [selectedTool, setSelectedTool] = useState<BrowserToolName>('read_page');
  const [paramsText, setParamsText] = useState<string>(
    JSON.stringify({ filter: 'interactive' }, null, 2)
  );
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [lastRequest, setLastRequest] = useState<ToolExecutionRequest | null>(null);
  const [result, setResult] = useState<ToolExecutionResult | null>(null);
  const [copiedText, setCopiedText] = useState(false);

  const isExtensionEnv = hasChromeRuntime();

  const refreshEngineState = useCallback(async () => {
    setLoadingStatus(true);
    const [nextStatus, toolsRes] = await Promise.all([
      getEngineStatus(),
      listEngineTools()
    ]);
    if (nextStatus) {
      setStatus(nextStatus);
    }
    if (toolsRes.tools.length > 0) {
      setTools(toolsRes.tools);
    }
    setLoadingStatus(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    void refreshEngineState();
    void refreshActiveTab();
  }, [open, refreshEngineState, refreshActiveTab]);

  const selectedToolDef = tools.find((item) => item.name === selectedTool);

  const handleSelectTool = (toolName: string) => {
    const typedName = toolName as BrowserToolName;
    setSelectedTool(typedName);
    const def = tools.find((item) => item.name === typedName);
    setParamsText(JSON.stringify(buildDefaultParamsForTool(def), null, 2));
    setJsonError(null);
  };

  const runToolRequest = async (request: ToolExecutionRequest) => {
    if (executing) return;
    setExecuting(true);
    setLastRequest(request);
    try {
      const execResult = await executeEngineTool(request);
      setResult(execResult);
      void refreshEngineState();
    } finally {
      setExecuting(false);
    }
  };

  const handleExecuteCurrent = async () => {
    let parsedInput: unknown;
    try {
      const trimmed = paramsText.trim();
      parsedInput = trimmed ? JSON.parse(trimmed) : {};
    } catch {
      setJsonError(t('sidepanel.engineTools.jsonSyntaxError'));
      return;
    }

    if (!parsedInput || typeof parsedInput !== 'object' || Array.isArray(parsedInput)) {
      setJsonError(t('sidepanel.engineTools.jsonObjectError'));
      return;
    }

    setJsonError(null);
    await runToolRequest({
      toolName: selectedTool,
      input: parsedInput as Record<string, unknown>,
      sessionId: activeSessionId,
      tabId: activeTabInfo?.tabId ?? undefined
    });
  };

  const handleRunPreset = async (preset: QuickPreset) => {
    if (executing) return;
    setSelectedTool(preset.toolName);
    setParamsText(JSON.stringify(preset.input, null, 2));
    setJsonError(null);
    await runToolRequest({
      toolName: preset.toolName,
      input: preset.input,
      sessionId: activeSessionId,
      tabId: activeTabInfo?.tabId ?? undefined
    });
  };

  const handleDetachAll = async () => {
    const res = await detachAllEngineTabs();
    if (res.ok) {
      showToast(t('sidepanel.engineTools.toastDetached'));
      void refreshEngineState();
    } else {
      showToast(res.error || t('sidepanel.engineTools.toastDetachFailed'));
    }
  };

  const handleAllowOnceAndRetry = async () => {
    if (!lastRequest || executing) return;
    await runToolRequest({
      ...lastRequest,
      skipPermissionCheck: true
    });
  };

  const handleAllowDomainAndRetry = async () => {
    if (!lastRequest || executing) return;
    const domain =
      result?.permissionRequest?.domain?.trim() ||
      activeTabInfo?.domain?.trim() ||
      '';
    if (domain) {
      await useSettingsStore.getState().addAllowedDomain(domain);
      showToast(t('sidepanel.engineTools.toastAllowedDomain', { domain }));
      await runToolRequest({ ...lastRequest });
    } else {
      await runToolRequest({
        ...lastRequest,
        skipPermissionCheck: true
      });
    }
  };

  const handleCopyText = (content: string) => {
    navigator.clipboard?.writeText(content).catch(() => {});
    setCopiedText(true);
    setTimeout(() => setCopiedText(false), 1400);
  };

  const riskMeta = selectedToolDef ? getRiskLabel(selectedToolDef.riskLevel, t) : null;
  const toolSelectOptions = tools.map((item) => ({
    value: item.name,
    label: `${item.name} · ${item.category}`
  }));

  return (
    <>
      <div
        onClick={onClose}
        className="fixed inset-x-0 bottom-0 top-[52px] z-30 transition-opacity duration-200"
        style={{
          backgroundColor: 'var(--m3-scrim)',
          opacity: open ? 1 : 0,
          pointerEvents: open ? 'auto' : 'none'
        }}
      />

      <aside
        aria-label={t('sidepanel.engineTools.ariaLabel')}
        className="fixed bottom-0 right-0 top-[52px] z-35 flex w-[92%] max-w-[360px] flex-col rounded-tl-[16px] transition-transform duration-200"
        style={{
          backgroundColor: 'var(--m3-bg)',
          boxShadow: 'var(--m3-shadow-pop)',
          transform: open ? 'translateX(0)' : 'translateX(102%)'
        }}
      >
        {/* 抽屉顶栏 */}
        <div className="flex shrink-0 items-center justify-between gap-2 px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-[14px] font-semibold text-[var(--m3-text)]">
              {t('sidepanel.engineTools.title')}
            </span>
            <span
              className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium"
              style={{
                backgroundColor: 'var(--m3-primary-container)',
                color: 'var(--m3-on-primary-container)'
              }}
            >
              {t('sidepanel.engineTools.toolCount', {
                count: status?.registeredToolCount ?? (tools.length || 23)
              })}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => void refreshEngineState()}
              disabled={loadingStatus}
              aria-label={t('sidepanel.engineTools.refreshAria')}
              title={t('sidepanel.engineTools.refreshAria')}
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-text-2)] hover:bg-[var(--m3-surface-high)] disabled:opacity-50"
            >
              <RefreshCw size={16} className={loadingStatus ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('sidepanel.engineTools.closeAria')}
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-text-2)] hover:bg-[var(--m3-surface-high)]"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* 主体滚动区 */}
        <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-3 pb-3">
          {!isExtensionEnv ? (
            <div
              className="rounded-[14px] px-3 py-2.5 text-[11.5px] leading-relaxed"
              style={{
                backgroundColor: 'var(--m3-warn-bg)',
                color: 'var(--m3-warn)'
              }}
            >
              {t('sidepanel.engineTools.previewWarning')}
            </div>
          ) : null}

          {/* 引擎运行状态条 */}
          <div
            className="flex flex-col gap-2.5 rounded-[16px] p-3"
            style={{ backgroundColor: 'var(--m3-surface-low)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5 text-[11.5px] font-medium text-[var(--m3-text)]">
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{
                    backgroundColor: status?.offscreenAlive
                      ? 'var(--m3-ok)'
                      : 'var(--m3-text-3)'
                  }}
                />
                <span className="truncate">
                  {t('sidepanel.engineTools.offscreenLabel', {
                    state: status?.offscreenAlive
                      ? t('sidepanel.engineTools.offscreenAlive')
                      : t('sidepanel.engineTools.offscreenIdle')
                  })}
                </span>
                <span className="shrink-0 font-mono text-[11px] text-[var(--m3-text-3)]">
                  {formatHeartbeatTime(
                    status?.lastHeartbeatAt ?? null,
                    locale,
                    t('sidepanel.engineTools.noHeartbeat')
                  )}
                </span>
              </div>

              <button
                type="button"
                onClick={() => void handleDetachAll()}
                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full border-0 px-2.5 text-[11px] font-medium transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: 'var(--m3-surface-high)',
                  color: 'var(--m3-text)'
                }}
              >
                <Unplug size={12} />
                <span>{t('sidepanel.engineTools.detachAll')}</span>
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1.5 text-center text-[11px]">
              <div
                className="rounded-[10px] px-2 py-1.5"
                style={{ backgroundColor: 'var(--m3-bg)' }}
              >
                <div className="text-[var(--m3-text-3)]">
                  {t('sidepanel.engineTools.statAttached')}
                </div>
                <div className="font-mono font-semibold text-[var(--m3-text)]">
                  {t('sidepanel.engineTools.statAttachedValue', {
                    count: status?.attachedTabIds.length ?? 0
                  })}
                </div>
              </div>
              <div
                className="rounded-[10px] px-2 py-1.5"
                style={{ backgroundColor: 'var(--m3-bg)' }}
              >
                <div className="text-[var(--m3-text-3)]">
                  {t('sidepanel.engineTools.statRegistered')}
                </div>
                <div className="font-mono font-semibold text-[var(--m3-text)]">
                  {status?.registeredToolCount ?? (tools.length || 23)}
                </div>
              </div>
              <div
                className="rounded-[10px] px-2 py-1.5"
                style={{ backgroundColor: 'var(--m3-bg)' }}
              >
                <div className="text-[var(--m3-text-3)]">
                  {t('sidepanel.engineTools.statManagedGroups')}
                </div>
                <div className="font-mono font-semibold text-[var(--m3-text)]">
                  {t('sidepanel.engineTools.statManagedGroupsValue', {
                    count: status?.managedGroupCount ?? 0
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* 快捷实机验证按钮组 */}
          <div
            className="flex flex-col gap-2 rounded-[16px] p-3"
            style={{ backgroundColor: 'var(--m3-surface-low)' }}
          >
            <div className="text-[11.5px] font-semibold text-[var(--m3-text-2)]">
              {t('sidepanel.engineTools.presetsTitle')}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_PRESETS.map((preset) => (
                <button
                  key={preset.labelKey}
                  type="button"
                  disabled={executing}
                  onClick={() => void handleRunPreset(preset)}
                  className="inline-flex h-7 cursor-pointer items-center rounded-full border-0 px-2.5 text-[11px] font-medium transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                  style={{
                    backgroundColor:
                      preset.tone === 'warn'
                        ? 'var(--m3-warn-bg)'
                        : 'var(--m3-surface-high)',
                    color:
                      preset.tone === 'warn'
                        ? 'var(--m3-warn)'
                        : 'var(--m3-text)'
                  }}
                >
                  {t(`sidepanel.engineTools.presets.${preset.labelKey}`)}
                </button>
              ))}
            </div>
          </div>

          {/* 通用工具调试器 */}
          <div
            className="flex flex-col gap-2 rounded-[16px] p-3"
            style={{ backgroundColor: 'var(--m3-surface-low)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11.5px] font-semibold text-[var(--m3-text-2)]">
                {t('sidepanel.engineTools.selectToolTitle')}
              </span>
              {riskMeta ? (
                <span
                  className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                  style={{ backgroundColor: riskMeta.bg, color: riskMeta.color }}
                >
                  {riskMeta.label}
                </span>
              ) : null}
            </div>

            <M3Select
              ariaLabel={t('sidepanel.engineTools.selectToolAria')}
              value={selectedTool}
              onValueChange={handleSelectTool}
              options={
                toolSelectOptions.length > 0
                  ? toolSelectOptions
                  : [{ value: selectedTool, label: selectedTool }]
              }
              placeholder={t('sidepanel.engineTools.loadingTools')}
            />

            {selectedToolDef ? (
              <div className="text-[11.5px] leading-relaxed text-[var(--m3-text-2)]">
                {selectedToolDef.description}
              </div>
            ) : null}

            <label
              htmlFor="engine-tool-params"
              className="text-[11.5px] font-semibold text-[var(--m3-text-2)]"
            >
              {t('sidepanel.engineTools.paramsLabel')}
            </label>
            <textarea
              id="engine-tool-params"
              value={paramsText}
              onChange={(e) => {
                setParamsText(e.target.value);
                if (jsonError) setJsonError(null);
              }}
              rows={5}
              spellCheck={false}
              className="w-full resize-y rounded-[10px] border border-transparent p-2.5 font-mono text-[11.5px] leading-relaxed outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-bg)',
                color: 'var(--m3-text)'
              }}
            />

            {jsonError ? (
              <div
                className="rounded-[10px] px-2.5 py-1.5 text-[11.5px]"
                style={{
                  backgroundColor: 'var(--m3-err-bg)',
                  color: 'var(--m3-err)'
                }}
              >
                {jsonError}
              </div>
            ) : null}

            <button
              type="button"
              disabled={executing}
              onClick={() => void handleExecuteCurrent()}
              className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-full border-0 text-[12.5px] font-medium transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
              style={{
                backgroundColor: 'var(--m3-primary)',
                color: 'var(--m3-on-primary)'
              }}
            >
              {executing ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  <span>
                    {t('sidepanel.engineTools.executingTool', {
                      tool: selectedTool
                    })}
                  </span>
                </>
              ) : (
                <>
                  <Play size={14} fill="currentColor" />
                  <span>{t('sidepanel.engineTools.executeBtn')}</span>
                </>
              )}
            </button>
          </div>

          {/* 结构化结果展示区 */}
          {result ? (
            <div
              className="flex flex-col gap-2 rounded-[16px] p-3"
              style={{ backgroundColor: 'var(--m3-surface-low)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5">
                  <span
                    className="rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold"
                    style={{
                      backgroundColor: result.ok
                        ? 'var(--m3-ok-bg)'
                        : result.errorCode === 'PERMISSION_REQUIRED'
                          ? 'var(--m3-warn-bg)'
                          : 'var(--m3-err-bg)',
                      color: result.ok
                        ? 'var(--m3-ok)'
                        : result.errorCode === 'PERMISSION_REQUIRED'
                          ? 'var(--m3-warn)'
                          : 'var(--m3-err)'
                    }}
                  >
                    {result.ok ? 'OK' : result.errorCode || 'ERROR'}
                  </span>
                  <span className="font-mono text-[11px] text-[var(--m3-text-2)]">
                    {result.durationMs} ms
                  </span>
                  {typeof result.tabId === 'number' ? (
                    <span
                      className="rounded-full px-2 py-0.5 font-mono text-[11px]"
                      style={{
                        backgroundColor: 'var(--m3-surface-high)',
                        color: 'var(--m3-text-2)'
                      }}
                    >
                      tab #{result.tabId}
                    </span>
                  ) : null}
                </div>

                {result.text || result.data !== undefined ? (
                  <button
                    type="button"
                    onClick={() =>
                      handleCopyText(
                        result.text || JSON.stringify(result.data, null, 2)
                      )
                    }
                    className="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-[11px] font-medium text-[var(--m3-primary)]"
                  >
                    {copiedText ? <Check size={12} /> : <Copy size={12} />}
                    <span>
                      {copiedText
                        ? t('common.action.copied')
                        : t('sidepanel.engineTools.copyOutput')}
                    </span>
                  </button>
                ) : null}
              </div>

              {/* 内联权限审批联动卡片 */}
              {!result.ok && result.errorCode === 'PERMISSION_REQUIRED' ? (
                <div
                  className="flex flex-col gap-2 rounded-[14px] p-2.5"
                  style={{ backgroundColor: 'var(--m3-warn-bg)' }}
                >
                  <div
                    className="flex items-center gap-1.5 text-[12px] font-semibold"
                    style={{ color: 'var(--m3-warn)' }}
                  >
                    <ShieldAlert size={14} className="shrink-0" />
                    <span>
                      {result.permissionRequest?.actionLabel ||
                        t('sidepanel.engineTools.permissionRequiredTitle')}
                      {result.permissionRequest?.domain
                        ? `：${result.permissionRequest.domain}`
                        : ''}
                    </span>
                  </div>
                  <div className="text-[11.5px] leading-relaxed text-[var(--m3-text)]">
                    {result.permissionRequest?.targetLabel || result.error}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={executing}
                      onClick={() => void handleAllowOnceAndRetry()}
                      className="inline-flex h-8 cursor-pointer items-center rounded-full border-0 px-3 text-[11.5px] font-medium disabled:opacity-50"
                      style={{
                        backgroundColor: 'var(--m3-primary)',
                        color: 'var(--m3-on-primary)'
                      }}
                    >
                      {t('sidepanel.engineTools.allowOnceRetry')}
                    </button>
                    <button
                      type="button"
                      disabled={executing}
                      onClick={() => void handleAllowDomainAndRetry()}
                      className="inline-flex h-8 cursor-pointer items-center rounded-full border-0 px-3 text-[11.5px] font-medium disabled:opacity-50"
                      style={{
                        backgroundColor: 'var(--m3-primary-container)',
                        color: 'var(--m3-on-primary-container)'
                      }}
                    >
                      {t('sidepanel.engineTools.allowDomainRetry')}
                    </button>
                  </div>
                </div>
              ) : null}

              {result.error && result.errorCode !== 'PERMISSION_REQUIRED' ? (
                <div
                  className="rounded-[10px] px-2.5 py-2 text-[11.5px] leading-relaxed break-words"
                  style={{
                    backgroundColor: 'var(--m3-err-bg)',
                    color: 'var(--m3-err)'
                  }}
                >
                  {result.error}
                </div>
              ) : null}

              {result.imageBase64 ? (
                <div
                  className="overflow-hidden rounded-[10px] p-1"
                  style={{ backgroundColor: 'var(--m3-bg)' }}
                >
                  <img
                    src={`data:${result.imageMimeType ?? 'image/png'};base64,${result.imageBase64}`}
                    alt={t('sidepanel.engineTools.screenshotAlt')}
                    className="block max-h-48 w-full rounded object-contain"
                  />
                </div>
              ) : null}

              {result.text ? (
                <div
                  className="max-h-44 overflow-auto rounded-[10px] p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words text-[var(--m3-text)]"
                  style={{ backgroundColor: 'var(--m3-bg)' }}
                >
                  {result.text}
                </div>
              ) : null}

              {result.data !== undefined ? (
                <pre
                  className="m-0 max-h-48 overflow-auto rounded-[10px] p-2.5 font-mono text-[11px] leading-relaxed text-[var(--m3-text-2)]"
                  style={{ backgroundColor: 'var(--m3-bg)' }}
                >
                  <code>{JSON.stringify(result.data, null, 2)}</code>
                </pre>
              ) : null}
            </div>
          ) : null}
        </div>
      </aside>
    </>
  );
}
