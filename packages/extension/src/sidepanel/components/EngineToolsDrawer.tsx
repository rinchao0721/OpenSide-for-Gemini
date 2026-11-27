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
  label: string;
  toolName: BrowserToolName;
  input: Record<string, unknown>;
  tone?: 'default' | 'warn';
}

const QUICK_PRESETS: QuickPreset[] = [
  { label: '读取无障碍树', toolName: 'read_page', input: { filter: 'interactive' } },
  { label: '真实截屏', toolName: 'computer', input: { action: 'screenshot' } },
  { label: '提取正文', toolName: 'get_page_text', input: {} },
  { label: '新建蓝组标签', toolName: 'tabs_create', input: { url: 'https://example.com' } },
  { label: '读取 Console', toolName: 'read_console_messages', input: {} },
  { label: '读取 Network', toolName: 'read_network_requests', input: {} },
  {
    label: '黑名单拦截测试',
    toolName: 'navigate',
    input: { url: 'https://paypal.com' },
    tone: 'warn'
  }
];

const CURATED_TOOL_DEFAULTS: Partial<Record<BrowserToolName, Record<string, unknown>>> = {
  read_page: { filter: 'interactive' },
  computer: { action: 'screenshot' },
  get_page_text: {},
  find: { query: '搜索框或按钮' },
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
    steps: [{ title: '读取当前页面交互树', status: 'active' }]
  },
  turn_answer_start: { summary: '准备汇总操作结果' },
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

function formatHeartbeatTime(timestamp: number | null): string {
  if (!timestamp) return '暂无心跳';
  try {
    return new Date(timestamp).toLocaleTimeString('zh-CN', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  } catch {
    return String(timestamp);
  }
}

function getRiskLabel(risk: ToolDefinition['riskLevel']): {
  label: string;
  bg: string;
  color: string;
} {
  switch (risk) {
    case 'high':
      return {
        label: '高风险',
        bg: 'var(--m3-err-bg)',
        color: 'var(--m3-err)'
      };
    case 'interact':
      return {
        label: '交互',
        bg: 'var(--m3-warn-bg)',
        color: 'var(--m3-warn)'
      };
    default:
      return {
        label: '只读',
        bg: 'var(--m3-ok-bg)',
        color: 'var(--m3-ok)'
      };
  }
}

export function EngineToolsDrawer({ open, onClose }: EngineToolsDrawerProps) {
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

  const selectedToolDef = tools.find((t) => t.name === selectedTool);

  const handleSelectTool = (toolName: string) => {
    const typedName = toolName as BrowserToolName;
    setSelectedTool(typedName);
    const def = tools.find((t) => t.name === typedName);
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
      setJsonError('参数 JSON 语法有误，请检查引号或括号');
      return;
    }

    if (!parsedInput || typeof parsedInput !== 'object' || Array.isArray(parsedInput)) {
      setJsonError('参数根节点必须为 JSON 对象（例如 {}）');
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
      showToast('已释放全部 CDP Debugger 会话');
      void refreshEngineState();
    } else {
      showToast(res.error || '释放 Debugger 失败');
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
      showToast(`已将 ${domain} 写入站点白名单`);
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

  const riskMeta = selectedToolDef ? getRiskLabel(selectedToolDef.riskLevel) : null;
  const toolSelectOptions = tools.map((t) => ({
    value: t.name,
    label: `${t.name} · ${t.category}`
  }));

  return (
    <>
      <div
        onClick={onClose}
        className="fixed inset-x-0 bottom-0 top-[47px] z-30 transition-opacity duration-200"
        style={{
          backgroundColor: 'var(--m3-scrim)',
          opacity: open ? 1 : 0,
          pointerEvents: open ? 'auto' : 'none'
        }}
      />

      <aside
        aria-label="引擎工具调试台"
        className="fixed bottom-0 right-0 top-[47px] z-35 flex w-[92%] max-w-[360px] flex-col transition-transform duration-200"
        style={{
          backgroundColor: 'var(--m3-bg)',
          borderLeft: '1px solid var(--m3-outline)',
          boxShadow: 'var(--m3-shadow-pop)',
          transform: open ? 'translateX(0)' : 'translateX(102%)'
        }}
      >
        {/* 抽屉顶栏 */}
        <div
          className="flex shrink-0 items-center justify-between gap-2 px-3 py-2.5"
          style={{ borderBottom: '1px solid var(--m3-outline)' }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-[12.5px] font-semibold text-[var(--m3-text)]">
              实机工具调试台
            </span>
            <span
              className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium"
              style={{
                backgroundColor: 'var(--m3-primary-container)',
                color: 'var(--m3-on-primary-container)'
              }}
            >
              {status?.registeredToolCount ?? (tools.length || 23)} 工具
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => void refreshEngineState()}
              disabled={loadingStatus}
              aria-label="刷新引擎状态"
              title="刷新引擎状态"
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-text-2)] hover:bg-[var(--m3-surface-high)] disabled:opacity-50"
            >
              <RefreshCw size={13} className={loadingStatus ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭工具调试台"
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-text-2)] hover:bg-[var(--m3-surface-high)]"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        {/* 主体滚动区 */}
        <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3">
          {!isExtensionEnv ? (
            <div
              className="rounded-xl px-3 py-2 text-[11px] leading-relaxed"
              style={{
                backgroundColor: 'var(--m3-warn-bg)',
                color: 'var(--m3-warn)'
              }}
            >
              当前处于普通网页预览环境，未连接到 Chrome MV3 Service Worker。加载扩展后即可实机调用全部 23 个引擎工具。
            </div>
          ) : null}

          {/* 顶部引擎运行状态条 */}
          <div
            className="flex flex-col gap-2 rounded-xl p-2.5"
            style={{ backgroundColor: 'var(--m3-surface)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--m3-text)]">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{
                    backgroundColor: status?.offscreenAlive
                      ? 'var(--m3-ok)'
                      : 'var(--m3-text-3)'
                  }}
                />
                <span>
                  Offscreen：{status?.offscreenAlive ? '存活' : '未唤醒'}
                </span>
                <span className="font-mono text-[10px] text-[var(--m3-text-3)]">
                  {formatHeartbeatTime(status?.lastHeartbeatAt ?? null)}
                </span>
              </div>

              <button
                type="button"
                onClick={() => void handleDetachAll()}
                className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border-0 px-2.5 text-[10.5px] font-medium transition-colors hover:opacity-90"
                style={{
                  backgroundColor: 'var(--m3-surface-high)',
                  color: 'var(--m3-text)'
                }}
              >
                <Unplug size={11} />
                <span>释放 Debugger</span>
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1.5 text-center text-[10.5px]">
              <div
                className="rounded-lg px-2 py-1"
                style={{ backgroundColor: 'var(--m3-surface-low)' }}
              >
                <div className="text-[var(--m3-text-3)]">CDP 挂载</div>
                <div className="font-mono font-semibold text-[var(--m3-text)]">
                  {status?.attachedTabIds.length ?? 0} 页
                </div>
              </div>
              <div
                className="rounded-lg px-2 py-1"
                style={{ backgroundColor: 'var(--m3-surface-low)' }}
              >
                <div className="text-[var(--m3-text-3)]">已注册工具</div>
                <div className="font-mono font-semibold text-[var(--m3-text)]">
                  {status?.registeredToolCount ?? (tools.length || 23)}
                </div>
              </div>
              <div
                className="rounded-lg px-2 py-1"
                style={{ backgroundColor: 'var(--m3-surface-low)' }}
              >
                <div className="text-[var(--m3-text-3)]">受控分组</div>
                <div className="font-mono font-semibold text-[var(--m3-text)]">
                  {status?.managedGroupCount ?? 0} 组
                </div>
              </div>
            </div>
          </div>

          {/* 快捷实机验证按钮组 */}
          <div
            className="flex flex-col gap-2 rounded-xl p-2.5"
            style={{ backgroundColor: 'var(--m3-surface)' }}
          >
            <div className="text-[10.5px] font-semibold text-[var(--m3-text-2)]">
              快捷实机验证（点击即填参执行）
            </div>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  disabled={executing}
                  onClick={() => void handleRunPreset(preset)}
                  className="inline-flex h-6.5 cursor-pointer items-center rounded-full border-0 px-2.5 text-[10.5px] font-medium transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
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
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* 通用 23 工具调试器 */}
          <div
            className="flex flex-col gap-2 rounded-xl p-2.5"
            style={{ backgroundColor: 'var(--m3-surface)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-semibold text-[var(--m3-text-2)]">
                选择引擎工具
              </span>
              {riskMeta ? (
                <span
                  className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                  style={{ backgroundColor: riskMeta.bg, color: riskMeta.color }}
                >
                  {riskMeta.label}
                </span>
              ) : null}
            </div>

            <M3Select
              ariaLabel="选择待调试的引擎工具"
              value={selectedTool}
              onValueChange={handleSelectTool}
              options={
                toolSelectOptions.length > 0
                  ? toolSelectOptions
                  : [{ value: selectedTool, label: selectedTool }]
              }
              placeholder="加载工具列表中..."
            />

            {selectedToolDef ? (
              <div className="text-[10.5px] leading-relaxed text-[var(--m3-text-2)]">
                {selectedToolDef.description}
              </div>
            ) : null}

            <label
              htmlFor="engine-tool-params"
              className="text-[10.5px] font-semibold text-[var(--m3-text-2)]"
            >
              调用参数 (JSON)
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
              className="w-full resize-y rounded-[10px] border border-transparent p-2 font-mono text-[11px] leading-relaxed outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-bg)',
                color: 'var(--m3-text)'
              }}
            />

            {jsonError ? (
              <div
                className="rounded-lg px-2 py-1 text-[10.5px]"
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
              className="inline-flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-full border-0 text-[11.5px] font-medium transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
              style={{
                backgroundColor: 'var(--m3-primary)',
                color: 'var(--m3-on-primary)'
              }}
            >
              {executing ? (
                <>
                  <Loader2 size={13} className="animate-spin" />
                  <span>正在执行 {selectedTool}...</span>
                </>
              ) : (
                <>
                  <Play size={12} fill="currentColor" />
                  <span>执行工具</span>
                </>
              )}
            </button>
          </div>

          {/* 结构化结果展示区 */}
          {result ? (
            <div
              className="flex flex-col gap-2 rounded-xl p-2.5"
              style={{ backgroundColor: 'var(--m3-surface)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5">
                  <span
                    className="rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold"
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
                  <span className="font-mono text-[10.5px] text-[var(--m3-text-2)]">
                    {result.durationMs} ms
                  </span>
                  {typeof result.tabId === 'number' ? (
                    <span
                      className="rounded-full px-1.5 py-0.5 font-mono text-[10px]"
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
                    className="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-[10.5px] font-medium text-[var(--m3-primary)]"
                  >
                    {copiedText ? <Check size={11} /> : <Copy size={11} />}
                    <span>{copiedText ? '已复制' : '复制输出'}</span>
                  </button>
                ) : null}
              </div>

              {/* 内联权限审批联动卡片 */}
              {!result.ok && result.errorCode === 'PERMISSION_REQUIRED' ? (
                <div
                  className="flex flex-col gap-2 rounded-xl p-2.5"
                  style={{ backgroundColor: 'var(--m3-warn-bg)' }}
                >
                  <div
                    className="flex items-center gap-1.5 text-[11px] font-semibold"
                    style={{ color: 'var(--m3-warn)' }}
                  >
                    <ShieldAlert size={13} />
                    <span>
                      {result.permissionRequest?.actionLabel || '需要站点操作授权'}
                      {result.permissionRequest?.domain
                        ? `：${result.permissionRequest.domain}`
                        : ''}
                    </span>
                  </div>
                  <div className="text-[11px] leading-relaxed text-[var(--m3-text)]">
                    {result.permissionRequest?.targetLabel || result.error}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={executing}
                      onClick={() => void handleAllowOnceAndRetry()}
                      className="inline-flex h-7 cursor-pointer items-center rounded-full border-0 px-3 text-[10.5px] font-medium disabled:opacity-50"
                      style={{
                        backgroundColor: 'var(--m3-primary)',
                        color: 'var(--m3-on-primary)'
                      }}
                    >
                      允许本次并重试
                    </button>
                    <button
                      type="button"
                      disabled={executing}
                      onClick={() => void handleAllowDomainAndRetry()}
                      className="inline-flex h-7 cursor-pointer items-center rounded-full border-0 px-3 text-[10.5px] font-medium disabled:opacity-50"
                      style={{
                        backgroundColor: 'var(--m3-primary-container)',
                        color: 'var(--m3-on-primary-container)'
                      }}
                    >
                      本站始终允许并重试
                    </button>
                  </div>
                </div>
              ) : null}

              {result.error && result.errorCode !== 'PERMISSION_REQUIRED' ? (
                <div
                  className="rounded-lg px-2.5 py-2 text-[11px] leading-relaxed break-words"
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
                  className="overflow-hidden rounded-lg p-1"
                  style={{ backgroundColor: 'var(--m3-bg)' }}
                >
                  <img
                    src={`data:${result.imageMimeType ?? 'image/png'};base64,${result.imageBase64}`}
                    alt="引擎真实截屏预览"
                    className="block max-h-48 w-full rounded object-contain"
                  />
                </div>
              ) : null}

              {result.text ? (
                <div
                  className="max-h-44 overflow-auto rounded-lg p-2 font-mono text-[10.5px] leading-relaxed whitespace-pre-wrap break-words text-[var(--m3-text)]"
                  style={{ backgroundColor: 'var(--m3-bg)' }}
                >
                  {result.text}
                </div>
              ) : null}

              {result.data !== undefined ? (
                <pre
                  className="m-0 max-h-48 overflow-auto rounded-lg p-2 font-mono text-[10.5px] leading-relaxed text-[var(--m3-text-2)]"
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
