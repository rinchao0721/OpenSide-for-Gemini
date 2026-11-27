import { useEffect, useState } from 'react';
import { Copy, Plus, RefreshCw, Trash2, Unplug } from 'lucide-react';
import { M3Dialog } from '../../components/M3Dialog';
import { M3Select } from '../../components/M3Select';
import { M3Switch } from '../../components/M3Switch';
import { useT } from '../../i18n';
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
  const { t } = useT();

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
  const [newCommand, setNewCommand] = useState(
    'npx -y @modelcontextprotocol/server-memory'
  );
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
            ? t('optionsMore.mcp.notify.connectedWithWs', { port: next.wsPort })
            : t('optionsMore.mcp.notify.connected')
        );
      } else {
        onNotify(next.lastError || t('optionsMore.mcp.notify.connectFailed'));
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
        onNotify(t('optionsMore.mcp.notify.permissionGranted'));
      } else {
        onNotify(res.error || t('optionsMore.mcp.notify.permissionDenied'));
      }
    } finally {
      setGrantingPermission(false);
    }
  };

  const handleApplyPort = async () => {
    if (applyingPort) return;
    const parsed = Number(portInput.trim());
    if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) {
      onNotify(t('optionsMore.mcp.notify.invalidPort'));
      return;
    }
    setApplyingPort(true);
    try {
      const res = await setBridgeWsPort(parsed);
      onNotify(
        res.ok
          ? t('optionsMore.mcp.notify.portUpdated', { port: parsed })
          : res.error || t('optionsMore.mcp.notify.portUpdateFailed')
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
        res.ok
          ? t('optionsMore.mcp.notify.clientDisconnected', { name: clientName })
          : res.error || t('optionsMore.mcp.notify.clientDisconnectFailed')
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
          t('optionsMore.mcp.notify.pingSuccess', {
            name: serverName,
            latency: res.latencyMs ?? 0,
            count: res.toolCount ?? 0
          })
        );
      } else {
        onNotify(
          t('optionsMore.mcp.notify.pingFailed', {
            name: serverName,
            error: res.error || t('optionsMore.mcp.notify.pingConnectError')
          })
        );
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
      onNotify(t('optionsMore.mcp.notify.jsonFormatted'));
    } catch {
      setJsonError(t('optionsMore.mcp.externalServers.jsonSyntaxError'));
    }
  };

  const handleApplyJson = () => {
    const res = parseMcpServersJson(jsonDraft, mcpServers);
    if (!res.ok) {
      setJsonError(res.error);
      onNotify(t('optionsMore.mcp.notify.jsonApplyFailed'));
      return;
    }
    replaceMcpServers(res.servers);
    setJsonError(null);
    setViewMode('card');
    onNotify(t('optionsMore.mcp.notify.jsonApplied'));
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
    onNotify(t('optionsMore.mcp.notify.serverAdded', { name: cleanName }));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-4">
      {/* Chrome 对外暴露 MCP Server */}
      <section
        className="flex flex-col gap-3 rounded-2xl p-4"
        style={{ backgroundColor: 'var(--m3-surface-low)' }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="m-0 text-[14px] font-semibold text-[var(--m3-text)]">
              {t('optionsMore.mcp.localServer.title')}
            </h2>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span
                className="rounded-full px-2.5 py-0.5 text-[11px] font-medium"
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
                  ? `${t('optionsMore.mcp.localServer.hostConnected')}${bridgeRuntime.hostVersion ? ` v${bridgeRuntime.hostVersion}` : ''}`
                  : t('optionsMore.mcp.localServer.hostDisconnected')}
              </span>
              <span
                className="rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium"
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
                  ? t('optionsMore.mcp.localServer.wsListening', { port: activePort })
                  : t('optionsMore.mcp.localServer.wsNotListening')}
              </span>
              <span
                className="rounded-full px-2.5 py-0.5 text-[11px] font-medium"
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
                    ? `${t('optionsMore.mcp.localServer.cliReady')}${bridgeRuntime.cliVersion ? ` (${bridgeRuntime.cliVersion})` : ''}`
                    : t('optionsMore.mcp.localServer.cliNotFound')
                  : t('optionsMore.mcp.localServer.cliPending')}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              disabled={reconnecting}
              onClick={() => void handleReconnect()}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border-0 px-4 text-[12.5px] font-medium disabled:opacity-60"
              style={{
                backgroundColor: 'var(--m3-surface-high)',
                color: 'var(--m3-text)'
              }}
            >
              <RefreshCw size={15} className={reconnecting ? 'animate-spin' : ''} />
              <span>
                {reconnecting
                  ? t('optionsMore.mcp.localServer.reconnecting')
                  : t('optionsMore.mcp.localServer.reconnect')}
              </span>
            </button>
            <M3Switch
              ariaLabel={t('optionsMore.mcp.localServer.toggleAria')}
              checked={mcpBridgeStatus.localServerEnabled}
              onCheckedChange={(val) => {
                void setLocalMcpServerEnabled(val).then((res) => {
                  if (res.ok) {
                    onNotify(
                      val
                        ? t('optionsMore.mcp.notify.localEnabled')
                        : t('optionsMore.mcp.notify.localPaused')
                    );
                  } else {
                    onNotify(res.error || t('optionsMore.mcp.notify.localToggleFailed'));
                  }
                });
              }}
            />
          </div>
        </div>

        {hasChromeRuntime() && !bridgeRuntime.nativePermissionGranted ? (
          <div
            className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl px-3.5 py-3"
            style={{ backgroundColor: 'var(--m3-bg)', color: 'var(--m3-text-2)' }}
          >
            <span className="min-w-0 flex-1 text-[12px] leading-relaxed">
              {t('optionsMore.mcp.localServer.permissionHint')}
            </span>
            <button
              type="button"
              disabled={grantingPermission}
              onClick={() => void handleGrantNativePermission()}
              className="h-9 shrink-0 cursor-pointer rounded-full border-0 px-4 text-[12.5px] font-medium disabled:opacity-60"
              style={{
                backgroundColor: 'var(--m3-primary)',
                color: 'var(--m3-on-primary)'
              }}
            >
              {grantingPermission
                ? t('optionsMore.mcp.localServer.grantingPermission')
                : t('optionsMore.mcp.localServer.grantPermission')}
            </button>
          </div>
        ) : null}

        {bridgeRuntime.lastError ? (
          <div
            className="rounded-xl px-3.5 py-2.5 text-[11.5px]"
            style={{ backgroundColor: 'var(--m3-err-bg)', color: 'var(--m3-err)' }}
          >
            {bridgeRuntime.lastError}
          </div>
        ) : null}

        <div
          className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl px-3.5 py-2.5"
          style={{ backgroundColor: 'var(--m3-bg)' }}
        >
          <span className="text-[12.5px] font-medium text-[var(--m3-text-2)]">
            {t('optionsMore.mcp.localServer.wsPortLabel')}
          </span>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={1024}
              max={65535}
              aria-label={t('optionsMore.mcp.localServer.wsPortAria')}
              value={portInput}
              onChange={(e) => setPortInput(e.target.value)}
              className="h-9 w-24 rounded-[10px] border border-transparent px-3 font-mono text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-surface-low)',
                color: 'var(--m3-text)'
              }}
            />
            <button
              type="button"
              disabled={applyingPort}
              onClick={() => void handleApplyPort()}
              className="h-9 cursor-pointer rounded-full border-0 px-4 text-[12.5px] font-medium disabled:opacity-60"
              style={{
                backgroundColor: 'var(--m3-primary-container)',
                color: 'var(--m3-on-primary-container)'
              }}
            >
              {applyingPort
                ? t('optionsMore.mcp.localServer.applyingPort')
                : t('optionsMore.mcp.localServer.applyPort')}
            </button>
          </div>
        </div>

        <div
          className="flex flex-col gap-2 rounded-xl px-3.5 py-3"
          style={{ backgroundColor: 'var(--m3-bg)' }}
        >
          <div className="flex items-center justify-between text-[12px]">
            <span className="font-medium text-[var(--m3-text-2)]">
              {t('optionsMore.mcp.localServer.connectedClients', {
                count: bridgeRuntime.connectedClients.length
              })}
            </span>
          </div>
          {bridgeRuntime.connectedClients.length === 0 ? (
            <div className="text-[11.5px] text-[var(--m3-text-3)]">
              {t('optionsMore.mcp.localServer.noConnectedClients')}
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              {bridgeRuntime.connectedClients.map((client) => (
                <div
                  key={client.clientId}
                  className="flex items-center justify-between gap-2 rounded-[10px] px-3 py-2"
                  style={{ backgroundColor: 'var(--m3-surface-low)' }}
                >
                  <div className="min-w-0">
                    <div className="truncate text-[12.5px] font-medium text-[var(--m3-text)]">
                      {client.clientName}
                    </div>
                    <div className="truncate font-mono text-[11px] text-[var(--m3-text-3)]">
                      {client.clientId}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={revokingClientId === client.clientId}
                    onClick={() =>
                      void handleRevokeClient(client.clientId, client.clientName)
                    }
                    className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border-0 px-3 text-[11.5px] font-medium disabled:opacity-60"
                    style={{
                      backgroundColor: 'var(--m3-err-bg)',
                      color: 'var(--m3-err)'
                    }}
                  >
                    <Unplug size={13} />
                    <span>
                      {revokingClientId === client.clientId
                        ? t('optionsMore.mcp.localServer.disconnecting')
                        : t('optionsMore.mcp.localServer.disconnect')}
                    </span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div
          className="overflow-hidden rounded-xl"
          style={{ backgroundColor: 'var(--m3-bg)' }}
        >
          <div
            className="flex items-center justify-between gap-2 px-3.5 py-2 text-[11.5px] text-[var(--m3-text-2)]"
            style={{ backgroundColor: 'var(--m3-surface)' }}
          >
            <span>{t('optionsMore.mcp.localServer.hostInstallTitle')}</span>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(hostInstallCommand).catch(() => {});
                onNotify(t('optionsMore.mcp.notify.hostCommandCopied'));
              }}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-[11.5px] font-medium text-[var(--m3-primary)]"
            >
              <Copy size={13} />
              <span>{t('optionsMore.mcp.localServer.copyOneClick')}</span>
            </button>
          </div>
          <pre className="m-0 overflow-x-auto px-3.5 py-2.5 font-mono text-[11.5px] leading-relaxed text-[var(--m3-text)]">
            <code>{hostInstallCommand}</code>
          </pre>
          {!extensionId ? (
            <div className="px-3.5 pb-2.5 text-[11px] text-[var(--m3-text-3)]">
              {t('optionsMore.mcp.localServer.previewIdHint')}
            </div>
          ) : null}
        </div>

        <div
          className="overflow-hidden rounded-xl"
          style={{ backgroundColor: 'var(--m3-bg)' }}
        >
          <div
            className="flex items-center justify-between gap-2 px-3.5 py-2 text-[11.5px] text-[var(--m3-text-2)]"
            style={{ backgroundColor: 'var(--m3-surface)' }}
          >
            <span>{t('optionsMore.mcp.localServer.bridgeSnippetTitle')}</span>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(bridgeSnippet).catch(() => {});
                onNotify(t('optionsMore.mcp.notify.bridgeSnippetCopied'));
              }}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-[11.5px] font-medium text-[var(--m3-primary)]"
            >
              <Copy size={13} />
              <span>{t('optionsMore.mcp.localServer.copyOneClick')}</span>
            </button>
          </div>
          <pre className="m-0 overflow-x-auto px-3.5 py-2.5 font-mono text-[11.5px] leading-relaxed text-[var(--m3-text)]">
            <code>{bridgeSnippet}</code>
          </pre>
        </div>
      </section>

      {/* 外部 MCP 服务器：卡片视图 / JSON 编辑双向同步 */}
      <section
        className="flex flex-col gap-3 rounded-2xl p-4"
        style={{ backgroundColor: 'var(--m3-surface-low)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="m-0 text-[14px] font-semibold text-[var(--m3-text)]">
              {t('optionsMore.mcp.externalServers.title')}
            </h2>
            <div className="mt-0.5 text-[11.5px] text-[var(--m3-text-2)]">
              {t('optionsMore.mcp.externalServers.subtitle')}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {viewMode === 'card' ? (
              <button
                type="button"
                onClick={() => setAddOpen(true)}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border-0 px-4 text-[12.5px] font-medium"
                style={{
                  backgroundColor: 'var(--m3-primary-container)',
                  color: 'var(--m3-on-primary-container)'
                }}
              >
                <Plus size={16} />
                <span>{t('optionsMore.mcp.externalServers.add')}</span>
              </button>
            ) : null}

            <div
              className="inline-flex gap-0.5 rounded-full p-1"
              style={{ backgroundColor: 'var(--m3-surface-high)' }}
            >
              <button
                type="button"
                onClick={() => setViewMode('card')}
                className="h-7 cursor-pointer rounded-full border-0 px-3 text-[11.5px] font-medium"
                style={{
                  backgroundColor:
                    viewMode === 'card' ? 'var(--m3-bg)' : 'transparent',
                  color:
                    viewMode === 'card'
                      ? 'var(--m3-primary)'
                      : 'var(--m3-text-2)'
                }}
              >
                {t('optionsMore.mcp.externalServers.cardView')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setJsonDraft(formatMcpServersToJson(mcpServers));
                  setJsonError(null);
                  setViewMode('json');
                }}
                className="h-7 cursor-pointer rounded-full border-0 px-3 text-[11.5px] font-medium"
                style={{
                  backgroundColor:
                    viewMode === 'json' ? 'var(--m3-bg)' : 'transparent',
                  color:
                    viewMode === 'json'
                      ? 'var(--m3-primary)'
                      : 'var(--m3-text-2)'
                }}
              >
                {t('optionsMore.mcp.externalServers.jsonEdit')}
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
                ? t('optionsMore.mcp.externalServers.statusPinging')
                : !srv.enabled
                  ? t('optionsMore.mcp.externalServers.statusDisabled')
                  : srv.status === 'connected'
                    ? `${t('optionsMore.mcp.externalServers.statusConnected', {
                        count: srv.toolCount ?? 0
                      })}${typeof srv.lastCheckedMs === 'number' ? ` · ${srv.lastCheckedMs} ms` : ''}`
                    : srv.status === 'error'
                      ? t('optionsMore.mcp.externalServers.statusError')
                      : t('optionsMore.mcp.externalServers.statusPending');

              return (
                <div
                  key={srv.id}
                  className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl px-3.5 py-3"
                  style={{ backgroundColor: 'var(--m3-bg)' }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[12.5px] font-semibold text-[var(--m3-text)]">
                        {srv.name}
                      </span>
                      <span
                        className="rounded-full px-2 py-0.5 text-[11px]"
                        style={{
                          backgroundColor: 'var(--m3-surface-high)',
                          color: 'var(--m3-text-2)'
                        }}
                      >
                        {srv.transport}
                      </span>
                      <span
                        className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                        style={{
                          backgroundColor: statusBg,
                          color: statusFg
                        }}
                      >
                        {statusLabel}
                      </span>
                    </div>
                    <div
                      className="mt-1 truncate font-mono text-[11px] text-[var(--m3-text-3)]"
                      title={endpointLabel}
                    >
                      {endpointLabel}
                    </div>
                    {srv.status === 'error' && serverError ? (
                      <div className="mt-1 text-[11px] text-[var(--m3-err)]">
                        {serverError}
                      </div>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      disabled={isPinging}
                      onClick={() => void handlePingServer(srv.id, srv.name)}
                      className="h-8 cursor-pointer rounded-full border-0 px-3.5 text-[11.5px] font-medium disabled:opacity-60"
                      style={{
                        backgroundColor: 'var(--m3-surface-high)',
                        color: 'var(--m3-text)'
                      }}
                    >
                      {isPinging
                        ? t('optionsMore.mcp.externalServers.pinging')
                        : t('optionsMore.mcp.externalServers.ping')}
                    </button>
                    <M3Switch
                      ariaLabel={t('optionsMore.mcp.externalServers.toggleAria', {
                        name: srv.name
                      })}
                      checked={srv.enabled}
                      onCheckedChange={() => toggleMcpServer(srv.id)}
                    />
                    <button
                      type="button"
                      aria-label={t('optionsMore.mcp.externalServers.deleteAria', {
                        name: srv.name
                      })}
                      onClick={() => {
                        removeMcpServer(srv.id);
                        onNotify(
                          t('optionsMore.mcp.notify.serverRemoved', { name: srv.name })
                        );
                      }}
                      className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0"
                      style={{
                        backgroundColor: 'var(--m3-surface-high)',
                        color: 'var(--m3-text-2)'
                      }}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            <textarea
              value={jsonDraft}
              onChange={(e) => {
                setJsonDraft(e.target.value);
                if (jsonError) setJsonError(null);
              }}
              spellCheck={false}
              className="h-48 w-full resize-y rounded-xl border border-transparent p-3.5 font-mono text-[12px] leading-relaxed outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-bg)',
                color: 'var(--m3-text)'
              }}
            />
            {jsonError ? (
              <div
                className="rounded-xl px-3 py-2 text-[11.5px]"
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
                className="h-9 cursor-pointer rounded-full border-0 px-4 text-[12.5px] font-medium"
                style={{
                  backgroundColor: 'var(--m3-surface-high)',
                  color: 'var(--m3-text)'
                }}
              >
                {t('optionsMore.mcp.externalServers.formatJson')}
              </button>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(jsonDraft).catch(() => {});
                  onNotify(t('optionsMore.mcp.notify.jsonCopied'));
                }}
                className="h-9 cursor-pointer rounded-full border-0 px-4 text-[12.5px] font-medium"
                style={{
                  backgroundColor: 'var(--m3-primary-container)',
                  color: 'var(--m3-on-primary-container)'
                }}
              >
                {t('optionsMore.mcp.externalServers.copyJson')}
              </button>
              <button
                type="button"
                onClick={handleApplyJson}
                className="h-9 cursor-pointer rounded-full border-0 px-5 text-[12.5px] font-medium"
                style={{
                  backgroundColor: 'var(--m3-primary)',
                  color: 'var(--m3-on-primary)'
                }}
              >
                {t('optionsMore.mcp.externalServers.applyJson')}
              </button>
            </div>
          </div>
        )}
      </section>

      <M3Dialog
        open={addOpen}
        onOpenChange={setAddOpen}
        title={t('optionsMore.mcp.addDialog.title')}
      >
        <div className="flex flex-col gap-3">
          <div>
            <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('optionsMore.mcp.addDialog.nameLabel')}
            </label>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={t('optionsMore.mcp.addDialog.namePlaceholder')}
              className="h-9 w-full rounded-[10px] border border-transparent px-3 text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-surface)',
                color: 'var(--m3-text)'
              }}
            />
          </div>
          <div>
            <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('optionsMore.mcp.addDialog.transportLabel')}
            </label>
            <M3Select
              ariaLabel={t('optionsMore.mcp.addDialog.transportLabel')}
              value={newTransport}
              onValueChange={(val) =>
                setNewTransport(val as 'stdio' | 'streamable-http')
              }
              options={[
                {
                  value: 'stdio',
                  label: t('optionsMore.mcp.addDialog.transportStdio')
                },
                {
                  value: 'streamable-http',
                  label: t('optionsMore.mcp.addDialog.transportHttp')
                }
              ]}
            />
          </div>
          {newTransport === 'stdio' ? (
            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
                {t('optionsMore.mcp.addDialog.commandLabel')}
              </label>
              <input
                type="text"
                value={newCommand}
                onChange={(e) => setNewCommand(e.target.value)}
                className="h-9 w-full rounded-[10px] border border-transparent px-3 font-mono text-[12px] outline-none focus:border-[var(--m3-primary)]"
                style={{
                  backgroundColor: 'var(--m3-surface)',
                  color: 'var(--m3-text)'
                }}
              />
            </div>
          ) : (
            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
                {t('optionsMore.mcp.addDialog.urlLabel')}
              </label>
              <input
                type="text"
                value={newUrl}
                onChange={(e) => setNewUrl(e.target.value)}
                className="h-9 w-full rounded-[10px] border border-transparent px-3 font-mono text-[12px] outline-none focus:border-[var(--m3-primary)]"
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
              onClick={handleAddServer}
              className="h-9 cursor-pointer rounded-full border-0 px-5 text-[12.5px] font-medium"
              style={{
                backgroundColor: 'var(--m3-primary)',
                color: 'var(--m3-on-primary)'
              }}
            >
              {t('optionsMore.mcp.addDialog.confirmAdd')}
            </button>
          </div>
        </div>
      </M3Dialog>
    </div>
  );
}
