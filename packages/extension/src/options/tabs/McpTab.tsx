import { useEffect, useState } from 'react';
import { Copy, Plus } from 'lucide-react';
import { M3Dialog } from '../../components/M3Dialog';
import { M3Select } from '../../components/M3Select';
import { M3Switch } from '../../components/M3Switch';
import {
  buildChromeBridgeSnippet,
  formatMcpServersToJson,
  parseMcpServersJson
} from '../../lib/mcpJson';
import { useSettingsStore } from '../../stores/settingsStore';

export function McpTab({ onNotify }: { onNotify: (msg: string) => void }) {
  const mcpBridgeStatus = useSettingsStore((s) => s.mcpBridgeStatus);
  const mcpServers = useSettingsStore((s) => s.mcpServers);
  const setLocalMcpServerEnabled = useSettingsStore(
    (s) => s.setLocalMcpServerEnabled
  );
  const toggleMcpServer = useSettingsStore((s) => s.toggleMcpServer);
  const pingMcpServer = useSettingsStore((s) => s.pingMcpServer);
  const replaceMcpServers = useSettingsStore((s) => s.replaceMcpServers);
  const addMcpServer = useSettingsStore((s) => s.addMcpServer);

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

  useEffect(() => {
    if (viewMode === 'card') {
      setJsonDraft(formatMcpServersToJson(mcpServers));
      setJsonError(null);
    }
  }, [mcpServers, viewMode]);

  const bridgeSnippet = buildChromeBridgeSnippet(mcpBridgeStatus.wsPort);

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
        className="flex flex-col gap-2.5 rounded-[14px] p-3.5"
        style={{ backgroundColor: 'var(--m3-surface)' }}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[12.5px] font-semibold text-[var(--m3-text)]">
              Chrome 本地 MCP Server（被外部 Agent 驱动）
            </div>
            <div className="mt-0.5 text-[11px] text-[var(--m3-text-2)]">
              Native Messaging（
              {mcpBridgeStatus.nativeMessagingReady ? '已就绪' : '待挂载'}）+ WS 端口{' '}
              <span className="font-mono text-[var(--m3-primary)]">
                :{mcpBridgeStatus.wsPort}
              </span>{' '}
              · 已连接客户端：{mcpBridgeStatus.connectedClients.join('、') || '暂无'}
            </div>
          </div>
          <M3Switch
            ariaLabel="启停本地 MCP Bridge Server"
            checked={mcpBridgeStatus.localServerEnabled}
            onCheckedChange={(val) => {
              setLocalMcpServerEnabled(val);
              onNotify(val ? '已启用本地 MCP 桥接服务' : '已暂停本地 MCP 桥接服务');
            }}
          />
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
                          backgroundColor:
                            srv.enabled && srv.status === 'connected'
                              ? 'var(--m3-ok-bg)'
                              : 'var(--m3-surface-high)',
                          color:
                            srv.enabled && srv.status === 'connected'
                              ? 'var(--m3-ok)'
                              : 'var(--m3-text-2)'
                        }}
                      >
                        {srv.enabled
                          ? `${srv.toolCount ?? 8} 个工具${srv.lastCheckedMs ? ` · ${srv.lastCheckedMs} ms` : ''}`
                          : '未启用'}
                      </span>
                    </div>
                    <div className="mt-1 truncate font-mono text-[10.5px] text-[var(--m3-text-3)]">
                      {endpointLabel}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        void pingMcpServer(srv.id).then((ms) => {
                          onNotify(`${srv.name} 测活通过：${ms} ms`);
                        });
                      }}
                      className="h-7 cursor-pointer rounded-full border-0 px-3 text-[11px] font-medium"
                      style={{
                        backgroundColor: 'var(--m3-surface-high)',
                        color: 'var(--m3-text)'
                      }}
                    >
                      测活
                    </button>
                    <M3Switch
                      ariaLabel={`启停 MCP 服务器 ${srv.name}`}
                      checked={srv.enabled}
                      onCheckedChange={() => toggleMcpServer(srv.id)}
                    />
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
