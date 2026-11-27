import { useEffect, useState } from 'react';
import { Copy, Plus, RefreshCw, Trash2, Unplug } from 'lucide-react';
import { M3Dialog } from '../../components/M3Dialog';
import { M3Select } from '../../components/M3Select';
import { M3Switch } from '../../components/M3Switch';
import {
  getExtensionId,
  hasChromeRuntime,
  requestNativeMessagingPermission
} from '../../lib/chrome';
import {
  buildChromeBridgeSnippet,
  formatMcpServersToJson,
  parseMcpServersJson
} from '../../lib/mcpJson';
import { useSettingsStore } from '../../stores/settingsStore';

export function McpTab({ onNotify }: { onNotify: (msg: string) => void }) {
  const mcpBridgeStatus = useSettingsStore((s) => s.mcpBridgeStatus);
  const bridgeRuntime = useSettingsStore((s) => s.bridgeRuntime);
  const mcpServers = useSettingsStore((s) => s.mcpServers);
  const mcpServerErrors = useSettingsStore((s) => s.mcpServerErrors);
  const refreshBridgeStatus = useSettingsStore((s) => s.refreshBridgeStatus);
  const reconnectBridge = useSettingsStore((s) => s.reconnectBridge);
  const setLocalMcpServerEnabled = useSettingsStore(
    (s) => s.setLocalMcpServerEnabled
  );
  const setBridgeWsPort = useSettingsStore((s) => s.setBridgeWsPort);
  const revokeBridgeClient = useSettingsStore((s) => s.revokeBridgeClient);
  const toggleMcpServer = useSettingsStore((s) => s.toggleMcpServer);
  const removeMcpServer = useSettingsStore((s) => s.removeMcpServer);
  const pingMcpServer = useSettingsStore((s) => s.pingMcpServer);
  const replaceMcpServers = useSettingsStore((s) => s.replaceMcpServers);
  const addMcpServer = useSettingsStore((s) => s.addMcpServer);

  const activePort = bridgeRuntime.wsPort || mcpBridgeStatus.wsPort;

  const [viewMode, setViewMode] = useState<'card' | 'json'>('card');
  const [jsonDraft, setJsonDraft] = useState(() =>
    formatMcpServersToJson(mcpServers)
  );
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newTransport, setNewTransport] = useState<'stdio' | 'streamable-http'>(
    'stdio'
  );
  const [newCommand, setNewCommand] = useState('npx -y @modelcontextprotocol/server-memory');
  const [newUrl, setNewUrl] = useState('https://mcp.example.local/sse');

  const [portInput, setPortInput] = useState(String(activePort));
  const [reconnecting, setReconnecting] = useState(false);
  const [grantingPermission, setGrantingPermission] = useState(false);
  const [applyingPort, setApplyingPort] = useState(false);
  const [revokingClientId, setRevokingClientId] = useState<string | null>(null);
  const [pingingIds, setPingingIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    void refreshBridgeStatus();
  }, [refreshBridgeStatus]);

  useEffect(() => {
    setPortInput(String(activePort));
  }, [activePort]);

  useEffect(() => {
    if (viewMode === 'card') {
      setJsonDraft(formatMcpServersToJson(mcpServers));
      setJsonError(null);
    }
  }, [mcpServers, viewMode]);

  const extensionId = getExtensionId();
  const hostInstallCommand = `pnpm --filter @gemini-chrome/mcp-bridge run install-host -- --extension-id ${extensionId || '<YOUR_EXTENSION_ID>'}`;
  const bridgeSnippet = buildChromeBridgeSnippet(activePort);

  const handleReconnect = async () => {
    if (reconnecting) return;
    setReconnecting(true);
    try {
      const next = await reconnectBridge();
      if (next.nativeMessagingReady) {
        onNotify(
          next.wsListening
            ? `已连接本地宿主，WebSocket 监听于 :${next.wsPort}`
            : '已连接本地宿主'
        );
      } else {
        onNotify(next.lastError || '未能连接到本地宿主');
      }
    } finally {
      setReconnecting(false);
    }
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

  const handleApplyPort = async () => {
    if (applyingPort) return;
    const parsed = Number(portInput.trim());
    if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) {
      onNotify('端口号须为 1024 至 65535 之间的整数');
      return;
    }
    setApplyingPort(true);
    try {
      const res = await setBridgeWsPort(parsed);
      onNotify(
        res.ok
          ? `本地 WebSocket 端口已更新为 :${parsed}`
          : res.error || '端口更新失败'
      );
    } finally {
      setApplyingPort(false);
    }
  };

  const handleRevokeClient = async (clientId: string, clientName: string) => {
    if (revokingClientId) return;
    setRevokingClientId(clientId);
    try {
      const res = await revokeBridgeClient(clientId);
      onNotify(
        res.ok ? `已断开客户端：${clientName}` : res.error || '断开客户端失败'
      );
    } finally {
      setRevokingClientId(null);
    }
  };

  const handlePingServer = async (serverId: string, serverName: string) => {
    if (pingingIds[serverId]) return;
    setPingingIds((prev) => ({ ...prev, [serverId]: true }));
    try {
      const res = await pingMcpServer(serverId);
      if (res.ok) {
        onNotify(
          `${serverName} 测活通过：${res.latencyMs} ms（${res.toolCount ?? 0} 个工具）`
        );
      } else {
        onNotify(`${serverName} 测活失败：${res.error || '连接失败'}`);
      }
    } finally {
      setPingingIds((prev) => {
        const next = { ...prev };
        delete next[serverId];
        return next;
      });
    }
  };

  const handleFormatJson = () => {
    try {
      const formatted = JSON.stringify(JSON.parse(jsonDraft), null, 2);
      setJsonDraft(formatted);
      setJsonError(null);
      onNotify('JSON 格式化完成');
    } catch {
      setJsonError('JSON 语法有误，请检查括号与引号');
    }
  };

  const handleApplyJson = () => {
    const res = parseMcpServersJson(jsonDraft, mcpServers);
    if (!res.ok) {
      setJsonError(res.error);
      onNotify('应用失败：请修正 JSON 校验错误');
      return;
    }
    replaceMcpServers(res.servers);
    setJsonError(null);
    setViewMode('card');
    onNotify('已从 mcpServers.json 同步更新卡片列表');
  };

  const handleAddServer = () => {
    const cleanName = newName.trim();
    if (!cleanName) return;
    if (newTransport === 'stdio') {
      const parts = newCommand.trim().split(/\s+/).filter(Boolean);
      addMcpServer({
        id: cleanName,
        name: cleanName,
        enabled: true,
        transport: 'stdio',
        command: parts[0] || 'npx',
        args: parts.slice(1),
        status: 'disconnected'
      });
    } else {
      addMcpServer({
        id: cleanName,
        name: cleanName,
        enabled: true,
        transport: 'streamable-http',
        url: newUrl.trim(),
        status: 'disconnected'
      });
    }
    setNewName('');
    setAddOpen(false);
    onNotify(`已添加外部 MCP Server：${cleanName}`);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      {/* Chrome 对外暴露 MCP Server */}
      <div
        className="flex flex-col gap-3 rounded-[14px] p-3.5"
        style={{ backgroundColor: 'var(--m3-surface)' }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-[12.5px] font-semibold text-[var(--m3-text)]">
              Chrome 本地 MCP Server
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <span
                className="rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                style={{
                  backgroundColor: bridgeRuntime.nativeMessagingReady
                    ? 'var(--m3-ok-bg)'
                    : 'var(--m3-surface-high)',
                  color: bridgeRuntime.nativeMessagingReady
                    ? 'var(--m3-ok)'
                    : 'var(--m3-text-2)'
                }}
              >
                {bridgeRuntime.nativeMessagingReady
                  ? `宿主已连接${bridgeRuntime.hostVersion ? ` v${bridgeRuntime.hostVersion}` : ''}`
                  : '宿主未连接'}
              </span>
              <span
                className="rounded-full px-2 py-0.5 font-mono text-[10.5px] font-medium"
                style={{
                  backgroundColor: bridgeRuntime.wsListening
                    ? 'var(--m3-ok-bg)'
                    : 'var(--m3-surface-high)',
                  color: bridgeRuntime.wsListening
                    ? 'var(--m3-ok)'
                    : 'var(--m3-text-2)'
                }}
              >
                {bridgeRuntime.wsListening
                  ? `WS 监听中 :${activePort}`
                  : 'WS 未监听'}
              </span>
              <span
                className="rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                style={{
                  backgroundColor:
                    bridgeRuntime.nativeMessagingReady && bridgeRuntime.cliInstalled
                      ? 'var(--m3-ok-bg)'
                      : 'var(--m3-surface-high)',
                  color:
                    bridgeRuntime.nativeMessagingReady && bridgeRuntime.cliInstalled
                      ? 'var(--m3-ok)'
                      : 'var(--m3-text-2)'
                }}
              >
                {bridgeRuntime.nativeMessagingReady
                  ? bridgeRuntime.cliInstalled
                    ? `Gemini CLI 就绪${bridgeRuntime.cliVersion ? ` (${bridgeRuntime.cliVersion})` : ''}`
                    : '未检测到 Gemini CLI'
                  : 'CLI 待检测'}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              disabled={reconnecting}
              onClick={() => void handleReconnect()}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border-0 px-3 text-[11px] font-medium disabled:opacity-60"
              style={{
                backgroundColor: 'var(--m3-surface-high)',
                color: 'var(--m3-text)'
              }}
            >
              <RefreshCw size={11} className={reconnecting ? 'animate-spin' : ''} />
              <span>{reconnecting ? '重连中' : '重连'}</span>
            </button>
            <M3Switch
              ariaLabel="启停本地 MCP Bridge Server"
              checked={mcpBridgeStatus.localServerEnabled}
              onCheckedChange={(val) => {
                void setLocalMcpServerEnabled(val).then((res) => {
                  if (res.ok) {
                    onNotify(val ? '已启用本地 MCP 桥接服务' : '已暂停本地 MCP 桥接服务');
                  } else {
                    onNotify(res.error || '同步本地服务开关失败');
                  }
                });
              }}
            />
          </div>
        </div>

        {hasChromeRuntime() && !bridgeRuntime.nativePermissionGranted ? (
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] px-3 py-2.5"
            style={{ backgroundColor: 'var(--m3-bg)', color: 'var(--m3-text-2)' }}
          >
            <span className="min-w-0 flex-1 text-[11px] leading-relaxed">
              连接本地 MCP 宿主与外部 MCP 服务需一次性授予本机进程通信权限。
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

        {bridgeRuntime.lastError ? (
          <div
            className="rounded-[10px] px-3 py-2 text-[11px]"
            style={{ backgroundColor: 'var(--m3-err-bg)', color: 'var(--m3-err)' }}
          >
            {bridgeRuntime.lastError}
          </div>
        ) : null}

        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] px-3 py-2"
          style={{ backgroundColor: 'var(--m3-bg)' }}
        >
          <span className="text-[11.5px] font-medium text-[var(--m3-text-2)]">
            本地 WebSocket 端口（1024 - 65535）
          </span>
          <div className="flex items-center gap-1.5">
            <input
              type="number"
              min={1024}
              max={65535}
              aria-label="本地 WebSocket 端口"
              value={portInput}
              onChange={(e) => setPortInput(e.target.value)}
              className="h-7 w-24 rounded-lg px-2.5 font-mono text-[11.5px] outline-none"
              style={{
                backgroundColor: 'var(--m3-surface-low)',
                color: 'var(--m3-text)',
                border: '1px solid var(--m3-outline)'
              }}
            />
            <button
              type="button"
              disabled={applyingPort}
              onClick={() => void handleApplyPort()}
              className="h-7 cursor-pointer rounded-full border-0 px-3 text-[11px] font-medium disabled:opacity-60"
              style={{
                backgroundColor: 'var(--m3-primary-container)',
                color: 'var(--m3-on-primary-container)'
              }}
            >
              {applyingPort ? '应用中' : '应用端口'}
            </button>
          </div>
        </div>

        <div
          className="flex flex-col gap-1.5 rounded-[10px] px-3 py-2.5"
          style={{ backgroundColor: 'var(--m3-bg)' }}
        >
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-medium text-[var(--m3-text-2)]">
              已连接客户端 ({bridgeRuntime.connectedClients.length})
            </span>
          </div>
          {bridgeRuntime.connectedClients.length === 0 ? (
            <div className="text-[11px] text-[var(--m3-text-3)]">
              暂无已配对的外部客户端连接
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              {bridgeRuntime.connectedClients.map((client) => (
                <div
                  key={client.clientId}
                  className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5"
                  style={{ backgroundColor: 'var(--m3-surface-low)' }}
                >
                  <div className="min-w-0">
                    <div className="truncate text-[11.5px] font-medium text-[var(--m3-text)]">
                      {client.clientName}
                    </div>
                    <div className="truncate font-mono text-[10px] text-[var(--m3-text-3)]">
                      {client.clientId}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={revokingClientId === client.clientId}
                    onClick={() =>
                      void handleRevokeClient(client.clientId, client.clientName)
                    }
                    className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full border-0 px-2.5 text-[10.5px] font-medium disabled:opacity-60"
                    style={{
                      backgroundColor: 'var(--m3-err-bg)',
                      color: 'var(--m3-err)'
                    }}
                  >
                    <Unplug size={10} />
                    <span>{revokingClientId === client.clientId ? '断开中' : '断开'}</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div
          className="overflow-hidden rounded-[10px]"
          style={{ backgroundColor: 'var(--m3-surface-low)' }}
        >
          <div
            className="flex items-center justify-between px-3 py-1.5 text-[10.5px] text-[var(--m3-text-3)]"
            style={{ backgroundColor: 'var(--m3-surface-high)' }}
          >
            <span>本地宿主安装命令（Native Messaging Host）</span>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(hostInstallCommand).catch(() => {});
                onNotify('已复制本地宿主安装命令');
              }}
              className="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-[11px] font-medium text-[var(--m3-primary)]"
            >
              <Copy size={11} />
              <span>一键复制</span>
            </button>
          </div>
          <pre className="m-0 overflow-x-auto px-3 py-2 font-mono text-[11px] leading-relaxed text-[var(--m3-text)]">
            <code>{hostInstallCommand}</code>
          </pre>
          {!extensionId ? (
            <div className="px-3 pb-2 text-[10.5px] text-[var(--m3-text-3)]">
              当前处于预览环境，实机安装时请将占位符替换为 chrome://extensions 中显示的扩展 ID。
            </div>
          ) : null}
        </div>

        <div
          className="overflow-hidden rounded-[10px]"
          style={{ backgroundColor: 'var(--m3-surface-low)' }}
        >
          <div
            className="flex items-center justify-between px-3 py-1.5 font-mono text-[10.5px] text-[var(--m3-text-3)]"
            style={{ backgroundColor: 'var(--m3-surface-high)' }}
          >
            <span>外部客户端接入配置片段 (mcpServers.json)</span>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(bridgeSnippet).catch(() => {});
                onNotify('已复制 Chrome MCP 接入配置');
              }}
              className="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-[11px] font-medium text-[var(--m3-primary)]"
            >
              <Copy size={11} />
              <span>一键复制</span>
            </button>
          </div>
          <pre className="m-0 overflow-x-auto px-3 py-2.5 font-mono text-[11px] leading-relaxed text-[var(--m3-text)]">
            <code>{bridgeSnippet}</code>
          </pre>
        </div>
      </div>

      {/* 外部 MCP 服务器：卡片视图 / JSON 编辑双向同步 */}
      <div
        className="flex flex-col gap-2.5 rounded-[14px] p-3.5"
        style={{ backgroundColor: 'var(--m3-surface)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[12.5px] font-semibold text-[var(--m3-text)]">
              外部 MCP 服务器（供扩展调用）
            </div>
            <div className="text-[11px] text-[var(--m3-text-2)]">
              支持 GUI 卡片管理或直接编辑标准 mcpServers JSON 并实时双向同步。
            </div>
          </div>

          <div className="flex items-center gap-2">
            {viewMode === 'card' ? (
              <button
                type="button"
                onClick={() => setAddOpen(true)}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border-0 px-3 text-[11px] font-medium"
                style={{
                  backgroundColor: 'var(--m3-primary-container)',
                  color: 'var(--m3-on-primary-container)'
                }}
              >
                <Plus size={11} />
                <span>添加</span>
              </button>
            ) : null}

            <div
              className="inline-flex gap-0.5 rounded-full p-0.5"
              style={{ backgroundColor: 'var(--m3-surface-high)' }}
            >
              <button
                type="button"
                onClick={() => setViewMode('card')}
                className="cursor-pointer rounded-full border-0 px-3 py-1 text-[11px] font-medium"
                style={{
                  backgroundColor:
                    viewMode === 'card' ? 'var(--m3-bg)' : 'transparent',
                  color:
                    viewMode === 'card'
                      ? 'var(--m3-primary)'
                      : 'var(--m3-text-2)'
                }}
              >
                卡片视图
              </button>
              <button
                type="button"
                onClick={() => {
                  setJsonDraft(formatMcpServersToJson(mcpServers));
                  setJsonError(null);
                  setViewMode('json');
                }}
                className="cursor-pointer rounded-full border-0 px-3 py-1 text-[11px] font-medium"
                style={{
                  backgroundColor:
                    viewMode === 'json' ? 'var(--m3-bg)' : 'transparent',
                  color:
                    viewMode === 'json'
                      ? 'var(--m3-primary)'
                      : 'var(--m3-text-2)'
                }}
              >
                JSON 编辑
              </button>
            </div>
          </div>
        </div>

        {viewMode === 'card' ? (
          <div className="flex flex-col gap-2">
            {mcpServers.map((srv) => {
              const endpointLabel =
                srv.transport === 'stdio'
                  ? `${srv.command ?? ''} ${(srv.args ?? []).join(' ')}`.trim()
                  : srv.url ?? '';
              const isPinging = Boolean(pingingIds[srv.id]);
              const serverError = mcpServerErrors[srv.id];

              const statusBg = isPinging
                ? 'var(--m3-primary-container)'
                : !srv.enabled
                  ? 'var(--m3-surface-high)'
                  : srv.status === 'connected'
                    ? 'var(--m3-ok-bg)'
                    : srv.status === 'error'
                      ? 'var(--m3-err-bg)'
                      : 'var(--m3-surface-high)';

              const statusFg = isPinging
                ? 'var(--m3-on-primary-container)'
                : !srv.enabled
                  ? 'var(--m3-text-2)'
                  : srv.status === 'connected'
                    ? 'var(--m3-ok)'
                    : srv.status === 'error'
                      ? 'var(--m3-err)'
                      : 'var(--m3-text-2)';

              const statusLabel = isPinging
                ? '探测中...'
                : !srv.enabled
                  ? '未启用'
                  : srv.status === 'connected'
                    ? `${srv.toolCount ?? 0} 个工具${typeof srv.lastCheckedMs === 'number' ? ` · ${srv.lastCheckedMs} ms` : ''}`
                    : srv.status === 'error'
                      ? '连接异常'
                      : '待测活';

              return (
                <div
                  key={srv.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] px-3 py-2.5"
                  style={{ backgroundColor: 'var(--m3-bg)' }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[11.5px] font-semibold text-[var(--m3-text)]">
                        {srv.name}
                      </span>
                      <span
                        className="rounded-full px-2 py-0.5 text-[10px]"
                        style={{
                          backgroundColor: 'var(--m3-surface-high)',
                          color: 'var(--m3-text-2)'
                        }}
                      >
                        {srv.transport}
                      </span>
                      <span
                        className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                        style={{
                          backgroundColor: statusBg,
                          color: statusFg
                        }}
                      >
                        {statusLabel}
                      </span>
                    </div>
                    <div className="mt-1 truncate font-mono text-[10.5px] text-[var(--m3-text-3)]">
                      {endpointLabel}
                    </div>
                    {srv.status === 'error' && serverError ? (
                      <div className="mt-1 text-[10.5px] text-[var(--m3-err)]">
                        {serverError}
                      </div>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      disabled={isPinging}
                      onClick={() => void handlePingServer(srv.id, srv.name)}
                      className="h-7 cursor-pointer rounded-full border-0 px-3 text-[11px] font-medium disabled:opacity-60"
                      style={{
                        backgroundColor: 'var(--m3-surface-high)',
                        color: 'var(--m3-text)'
                      }}
                    >
                      {isPinging ? '测活中' : '测活'}
                    </button>
                    <M3Switch
                      ariaLabel={`启停 MCP 服务器 ${srv.name}`}
                      checked={srv.enabled}
                      onCheckedChange={() => toggleMcpServer(srv.id)}
                    />
                    <button
                      type="button"
                      aria-label={`删除 MCP 服务器 ${srv.name}`}
                      onClick={() => {
                        removeMcpServer(srv.id);
                        onNotify(`已移除 MCP 服务器：${srv.name}`);
                      }}
                      className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0"
                      style={{
                        backgroundColor: 'var(--m3-surface-high)',
                        color: 'var(--m3-text-2)'
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <textarea
              value={jsonDraft}
              onChange={(e) => {
                setJsonDraft(e.target.value);
                if (jsonError) setJsonError(null);
              }}
              spellCheck={false}
              className="h-48 w-full resize-y rounded-[10px] border border-transparent p-3 font-mono text-[11px] leading-relaxed outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-bg)',
                color: 'var(--m3-text)'
              }}
            />
            {jsonError ? (
              <div
                className="rounded-lg px-2.5 py-1.5 text-[11px]"
                style={{
                  backgroundColor: 'var(--m3-err-bg)',
                  color: 'var(--m3-err)'
                }}
              >
                {jsonError}
              </div>
            ) : null}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={handleFormatJson}
                className="h-7 cursor-pointer rounded-full border-0 px-3 text-[11px] font-medium"
                style={{
                  backgroundColor: 'var(--m3-surface-high)',
                  color: 'var(--m3-text)'
                }}
              >
                格式化
              </button>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(jsonDraft).catch(() => {});
                  onNotify('已复制 mcpServers JSON');
                }}
                className="h-7 cursor-pointer rounded-full border-0 px-3 text-[11px] font-medium"
                style={{
                  backgroundColor: 'var(--m3-primary-container)',
                  color: 'var(--m3-on-primary-container)'
                }}
              >
                复制 JSON
              </button>
              <button
                type="button"
                onClick={handleApplyJson}
                className="h-7 cursor-pointer rounded-full border-0 px-3.5 text-[11px] font-medium"
                style={{
                  backgroundColor: 'var(--m3-primary)',
                  color: 'var(--m3-on-primary)'
                }}
              >
                应用同步回卡片
              </button>
            </div>
          </div>
        )}
      </div>

      <M3Dialog
        open={addOpen}
        onOpenChange={setAddOpen}
        title="添加外部 MCP 服务器"
      >
        <div className="flex flex-col gap-2.5">
          <div>
            <label className="mb-1 block text-[10.5px] font-semibold text-[var(--m3-text-2)]">
              服务器标识名称
            </label>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="例如：memory"
              className="h-8 w-full rounded-[10px] border border-transparent px-2.5 text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-surface)',
                color: 'var(--m3-text)'
              }}
            />
          </div>
          <div>
            <label className="mb-1 block text-[10.5px] font-semibold text-[var(--m3-text-2)]">
              传输协议
            </label>
            <M3Select
              ariaLabel="传输协议"
              value={newTransport}
              onValueChange={(val) =>
                setNewTransport(val as 'stdio' | 'streamable-http')
              }
              options={[
                { value: 'stdio', label: 'stdio 本地命令行' },
                { value: 'streamable-http', label: 'streamable-http 远程端点' }
              ]}
            />
          </div>
          {newTransport === 'stdio' ? (
            <div>
              <label className="mb-1 block text-[10.5px] font-semibold text-[var(--m3-text-2)]">
                启动命令及参数
              </label>
              <input
                type="text"
                value={newCommand}
                onChange={(e) => setNewCommand(e.target.value)}
                className="h-8 w-full rounded-[10px] border border-transparent px-2.5 font-mono text-[11px] outline-none focus:border-[var(--m3-primary)]"
                style={{
                  backgroundColor: 'var(--m3-surface)',
                  color: 'var(--m3-text)'
                }}
              />
            </div>
          ) : (
            <div>
              <label className="mb-1 block text-[10.5px] font-semibold text-[var(--m3-text-2)]">
                服务端点 URL
              </label>
              <input
                type="text"
                value={newUrl}
                onChange={(e) => setNewUrl(e.target.value)}
                className="h-8 w-full rounded-[10px] border border-transparent px-2.5 font-mono text-[11px] outline-none focus:border-[var(--m3-primary)]"
                style={{
                  backgroundColor: 'var(--m3-surface)',
                  color: 'var(--m3-text)'
                }}
              />
            </div>
          )}
          <div className="mt-1 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setAddOpen(false)}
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
              onClick={handleAddServer}
              className="h-8 cursor-pointer rounded-full border-0 px-4 text-[11.5px] font-medium"
              style={{
                backgroundColor: 'var(--m3-primary)',
                color: 'var(--m3-on-primary)'
              }}
            >
              确认添加
            </button>
          </div>
        </div>
      </M3Dialog>
    </div>
  );
}
