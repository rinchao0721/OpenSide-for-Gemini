import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import * as Popover from '@radix-ui/react-popover';
import {
  Check,
  History,
  Loader2,
  Minimize2,
  Moon,
  Plus,
  Settings,
  SlidersHorizontal,
  Sun,
  Wrench
} from 'lucide-react';
import { GeminiLogo } from '../../components/GeminiLogo';
import { M3Tooltip } from '../../components/M3Tooltip';
import { openExtensionOptionsPage } from '../../lib/chrome';
import { useSessionStore } from '../../stores/sessionStore';
import { useSettingsStore } from '../../stores/settingsStore';

interface SidepanelHeaderProps {
  drawerOpen: boolean;
  toolsDrawerOpen: boolean;
  onToggleDrawer: () => void;
  onToggleToolsDrawer: () => void;
}

export function SidepanelHeader({
  drawerOpen,
  toolsDrawerOpen,
  onToggleDrawer,
  onToggleToolsDrawer
}: SidepanelHeaderProps) {
  const themeMode = useSettingsStore((s) => s.themeMode);
  const toggleThemeMode = useSettingsStore((s) => s.toggleThemeMode);
  const mcpBridgeStatus = useSettingsStore((s) => s.mcpBridgeStatus);

  const sessions = useSessionStore((s) => s.sessions);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const agentRunning = useSessionStore((s) => s.agentRunning);
  const compactingSession = useSessionStore((s) => s.compactingSession);
  const selectSession = useSessionStore((s) => s.selectSession);
  const createNewSession = useSessionStore((s) => s.createNewSession);
  const compactActiveSession = useSessionStore((s) => s.compactActiveSession);

  return (
    <header
      className="relative z-20 flex shrink-0 items-center justify-between gap-1.5 px-3 py-2.5"
      style={{
        backgroundColor: 'var(--m3-bg)',
        borderBottom: '1px solid var(--m3-outline)'
      }}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <GeminiLogo size={16} />
        <span className="text-[13.5px] font-semibold text-[var(--m3-text)]">
          Gemini
        </span>

        <Popover.Root>
          <Popover.Trigger asChild>
            <button
              type="button"
              className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border-0 px-2 py-0.5 text-[10.5px] font-medium transition-colors hover:bg-[var(--m3-surface-high)]"
              style={{
                backgroundColor: 'var(--m3-surface)',
                color: 'var(--m3-text-2)'
              }}
              title="查看 MCP 双向桥接状态"
            >
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{
                  backgroundColor: mcpBridgeStatus.localServerEnabled
                    ? 'var(--m3-ok)'
                    : 'var(--m3-text-3)'
                }}
              />
              <span>
                {mcpBridgeStatus.localServerEnabled ? 'MCP 已就绪' : 'MCP 已暂停'}
              </span>
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              align="start"
              sideOffset={6}
              className="z-50 w-[290px] rounded-[14px] p-3 text-[11px] leading-relaxed outline-none"
              style={{
                backgroundColor: 'var(--m3-bg)',
                color: 'var(--m3-text-2)',
                border: '1px solid var(--m3-outline)',
                boxShadow: 'var(--m3-shadow-pop)'
              }}
            >
              <div className="mb-1 flex items-center justify-between">
                <span className="font-semibold text-[var(--m3-text)]">
                  MCP 双向桥接状态
                </span>
                <span
                  className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                  style={{
                    backgroundColor: mcpBridgeStatus.localServerEnabled
                      ? 'var(--m3-ok-bg)'
                      : 'var(--m3-surface-high)',
                    color: mcpBridgeStatus.localServerEnabled
                      ? 'var(--m3-ok)'
                      : 'var(--m3-text-2)'
                  }}
                >
                  {mcpBridgeStatus.localServerEnabled ? '运行中' : '未开启'}
                </span>
              </div>
              <div>
                Native Messaging：
                <span className="font-mono text-[var(--m3-primary)]">
                  {mcpBridgeStatus.nativeMessagingReady ? '已挂载' : '待连接'}
                </span>
              </div>
              <div>
                本地 WebSocket 端口：
                <span className="font-mono text-[var(--m3-primary)]">
                  :{mcpBridgeStatus.wsPort}
                </span>
              </div>
              <div className="mt-1 text-[10.5px] text-[var(--m3-text-3)]">
                已接入客户端：{mcpBridgeStatus.connectedClients.join(' · ') || '暂无'}
              </div>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        <M3Tooltip label={compactingSession ? '正在压缩摘要...' : '压缩摘要（精简上下文）'}>
          <button
            type="button"
            disabled={compactingSession || agentRunning}
            onClick={() => void compactActiveSession()}
            aria-label="压缩会话摘要"
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-text-2)] transition-colors hover:bg-[var(--m3-surface-high)] hover:text-[var(--m3-text)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {compactingSession ? (
              <Loader2 size={13} className="animate-spin text-[var(--m3-primary)]" />
            ) : (
              <Minimize2 size={13} />
            )}
          </button>
        </M3Tooltip>

        <M3Tooltip label="工具调试台 (23 个引擎工具)">
          <button
            type="button"
            onClick={onToggleToolsDrawer}
            aria-label="工具调试台"
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0 transition-colors"
            style={{
              backgroundColor: toolsDrawerOpen
                ? 'var(--m3-primary-container)'
                : 'transparent',
              color: toolsDrawerOpen
                ? 'var(--m3-on-primary-container)'
                : 'var(--m3-text-2)'
            }}
          >
            <Wrench size={14} />
          </button>
        </M3Tooltip>

        <M3Tooltip label="快捷 Profile 与审批抽屉">
          <button
            type="button"
            onClick={onToggleDrawer}
            aria-label="快捷配置抽屉"
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0 transition-colors"
            style={{
              backgroundColor: drawerOpen
                ? 'var(--m3-primary-container)'
                : 'transparent',
              color: drawerOpen
                ? 'var(--m3-on-primary-container)'
                : 'var(--m3-text-2)'
            }}
          >
            <SlidersHorizontal size={14} />
          </button>
        </M3Tooltip>

        <DropdownMenu.Root>
          <M3Tooltip label="会话历史">
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                aria-label="会话历史"
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-text-2)] transition-colors hover:bg-[var(--m3-surface-high)] hover:text-[var(--m3-text)]"
              >
                <History size={14} />
              </button>
            </DropdownMenu.Trigger>
          </M3Tooltip>

          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              sideOffset={6}
              className="z-50 w-60 rounded-[14px] p-1.5 outline-none"
              style={{
                backgroundColor: 'var(--m3-bg)',
                color: 'var(--m3-text)',
                border: '1px solid var(--m3-outline)',
                boxShadow: 'var(--m3-shadow-pop)'
              }}
            >
              <div className="px-2 py-1 text-[10px] font-semibold tracking-wide text-[var(--m3-text-3)]">
                近期会话
              </div>
              {sessions.map((sess) => {
                const isActive = sess.id === activeSessionId;
                return (
                  <DropdownMenu.Item
                    key={sess.id}
                    onSelect={() => selectSession(sess.id)}
                    className="flex cursor-pointer select-none items-center justify-between gap-2 rounded-[9px] px-2 py-1.5 text-[11.5px] outline-none data-[highlighted]:bg-[var(--m3-surface)]"
                    style={{
                      backgroundColor: isActive
                        ? 'var(--m3-primary-container)'
                        : undefined,
                      color: isActive
                        ? 'var(--m3-on-primary-container)'
                        : 'var(--m3-text)'
                    }}
                  >
                    <span className="truncate font-medium">{sess.title}</span>
                    {isActive ? (
                      <Check size={13} className="shrink-0" />
                    ) : (
                      <span className="shrink-0 text-[10px] text-[var(--m3-text-3)]">
                        {sess.messages.length} 条
                      </span>
                    )}
                  </DropdownMenu.Item>
                );
              })}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>

        <M3Tooltip label="新建对话">
          <button
            type="button"
            onClick={createNewSession}
            aria-label="新建对话"
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-text-2)] transition-colors hover:bg-[var(--m3-surface-high)] hover:text-[var(--m3-text)]"
          >
            <Plus size={15} />
          </button>
        </M3Tooltip>

        <M3Tooltip label={themeMode === 'light' ? '切换到深色模式' : '切换到浅色模式'}>
          <button
            type="button"
            onClick={toggleThemeMode}
            aria-label="切换主题"
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-text-2)] transition-colors hover:bg-[var(--m3-surface-high)] hover:text-[var(--m3-text)]"
          >
            {themeMode === 'light' ? <Moon size={14} /> : <Sun size={14} />}
          </button>
        </M3Tooltip>

        <M3Tooltip label="打开完整设置中心">
          <button
            type="button"
            onClick={openExtensionOptionsPage}
            aria-label="打开完整设置"
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-text-2)] transition-colors hover:bg-[var(--m3-surface-high)] hover:text-[var(--m3-text)]"
          >
            <Settings size={14} />
          </button>
        </M3Tooltip>
      </div>
    </header>
  );
}
