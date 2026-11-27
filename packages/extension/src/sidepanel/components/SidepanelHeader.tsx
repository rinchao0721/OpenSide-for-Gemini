import { useState } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  Check,
  ChevronDown,
  History,
  Languages,
  Loader2,
  Minimize2,
  Moon,
  MoreHorizontal,
  Plus,
  Settings,
  SlidersHorizontal,
  Sun,
  Trash2,
  Wrench
} from 'lucide-react';
import { GeminiLogo } from '../../components/GeminiLogo';
import { M3Tooltip } from '../../components/M3Tooltip';
import { useT } from '../../i18n';
import { openExtensionOptionsPage } from '../../lib/chrome';
import { useSessionStore } from '../../stores/sessionStore';
import {
  useSettingsStore,
  type ThemeMode,
  type UiLanguagePreference
} from '../../stores/settingsStore';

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
  const { t } = useT();
  const [moreOpen, setMoreOpen] = useState(false);
  const [langExpanded, setLangExpanded] = useState(false);
  const [themeExpanded, setThemeExpanded] = useState(false);

  const themeMode = useSettingsStore((s) => s.themeMode);
  const setThemeMode = useSettingsStore((s) => s.setThemeMode);
  const uiLanguage = useSettingsStore((s) => s.uiLanguage);
  const setUiLanguage = useSettingsStore((s) => s.setUiLanguage);
  const developerMode = useSettingsStore((s) => s.developerMode);
  const bridgeRuntime = useSettingsStore((s) => s.bridgeRuntime);

  const clientCount = bridgeRuntime.connectedClients.length;
  const mcpStatusText =
    !bridgeRuntime.nativePermissionGranted && !bridgeRuntime.nativeMessagingReady
      ? t('sidepanel.header.mcpNotEnabled')
      : !bridgeRuntime.nativeMessagingReady
        ? t('sidepanel.header.mcpDisconnected')
        : !bridgeRuntime.wsListening
          ? t('sidepanel.header.mcpHostOnline')
          : clientCount > 0
            ? t('sidepanel.header.mcpConnectedCount', { n: clientCount })
            : t('sidepanel.header.mcpListening');

  const showMcpShortText =
    bridgeRuntime.nativePermissionGranted && !bridgeRuntime.nativeMessagingReady;

  const mcpDotColor =
    bridgeRuntime.nativeMessagingReady && bridgeRuntime.wsListening
      ? 'var(--m3-ok)'
      : bridgeRuntime.nativeMessagingReady
        ? 'var(--m3-primary)'
        : 'var(--m3-text-3)';

  const sessions = useSessionStore((s) => s.sessions);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const agentRunning = useSessionStore((s) => s.agentRunning);
  const compactingSession = useSessionStore((s) => s.compactingSession);
  const selectSession = useSessionStore((s) => s.selectSession);
  const createNewSession = useSessionStore((s) => s.createNewSession);
  const deleteSession = useSessionStore((s) => s.deleteSession);
  const compactActiveSession = useSessionStore((s) => s.compactActiveSession);

  const currentLangLabel =
    uiLanguage === 'zh'
      ? t('common.language.zh')
      : uiLanguage === 'en'
        ? t('common.language.en')
        : t('common.language.system');

  const themeOptions: { value: ThemeMode; label: string }[] = [
    { value: 'system', label: t('common.theme.system') },
    { value: 'light', label: t('common.theme.lightShort') },
    { value: 'dark', label: t('common.theme.darkShort') }
  ];
  const currentThemeLabel =
    themeOptions.find((opt) => opt.value === themeMode)?.label ?? t('common.theme.system');

  const languageOptions: { value: UiLanguagePreference; label: string }[] = [
    { value: 'system', label: t('common.language.system') },
    { value: 'zh', label: t('common.language.zh') },
    { value: 'en', label: t('common.language.en') }
  ];

  return (
    <header
      className="relative z-20 flex shrink-0 items-center justify-between gap-2 py-2.5 pl-3.5 pr-2"
      style={{ backgroundColor: 'var(--m3-bg)' }}
    >
      <div className="flex min-w-0 items-center gap-2">
        <GeminiLogo size={18} />
        <span className="text-[14px] font-semibold text-[var(--m3-text)]">
          {t('common.appName')}
        </span>

        <M3Tooltip label={t('sidepanel.header.mcpTooltip', { status: mcpStatusText })}>
          <button
            type="button"
            onClick={() => openExtensionOptionsPage('mcp')}
            aria-label={t('sidepanel.header.mcpTooltip', { status: mcpStatusText })}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border-0 bg-transparent px-1.5 py-1 text-[11px] font-medium text-[var(--m3-text-2)] transition-colors hover:bg-[var(--m3-surface-high)]"
          >
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: mcpDotColor }}
            />
            {showMcpShortText ? (
              <span className="whitespace-nowrap">
                {t('sidepanel.header.mcpDisconnectedShort')}
              </span>
            ) : null}
          </button>
        </M3Tooltip>
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        <M3Tooltip label={t('sidepanel.header.newChat')}>
          <button
            type="button"
            onClick={createNewSession}
            aria-label={t('sidepanel.header.newChat')}
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-text-2)] transition-colors hover:bg-[var(--m3-surface-high)] hover:text-[var(--m3-text)]"
          >
            <Plus size={18} />
          </button>
        </M3Tooltip>

        <DropdownMenu.Root>
          <M3Tooltip label={t('sidepanel.header.history')}>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                aria-label={t('sidepanel.header.history')}
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-text-2)] transition-colors hover:bg-[var(--m3-surface-high)] hover:text-[var(--m3-text)]"
              >
                <History size={18} />
              </button>
            </DropdownMenu.Trigger>
          </M3Tooltip>

          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              sideOffset={6}
              className="z-50 w-64 rounded-[14px] p-1.5 outline-none"
              style={{
                backgroundColor: 'var(--m3-bg)',
                color: 'var(--m3-text)',
                boxShadow: 'var(--m3-shadow-pop)'
              }}
            >
              <div className="px-2.5 py-1 text-[11px] font-semibold tracking-wide text-[var(--m3-text-3)]">
                {t('sidepanel.header.recentSessions')}
              </div>
              {sessions.map((sess) => {
                const isActive = sess.id === activeSessionId;
                return (
                  <DropdownMenu.Item
                    key={sess.id}
                    onSelect={() => selectSession(sess.id)}
                    className="flex cursor-pointer select-none items-center justify-between gap-2 rounded-[10px] px-2.5 py-2 text-[12.5px] outline-none data-[highlighted]:bg-[var(--m3-surface)]"
                    style={{
                      backgroundColor: isActive
                        ? 'var(--m3-primary-container)'
                        : undefined,
                      color: isActive
                        ? 'var(--m3-on-primary-container)'
                        : 'var(--m3-text)'
                    }}
                  >
                    <span className="min-w-0 flex-1 truncate font-medium">
                      {sess.title}
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      {sess.archived ? (
                        <span
                          className="rounded px-1.5 py-0.5 text-[10px]"
                          style={{
                            backgroundColor: 'var(--m3-surface-high)',
                            color: 'var(--m3-text-3)'
                          }}
                        >
                          {t('sidepanel.header.archived')}
                        </span>
                      ) : null}
                      {isActive ? (
                        <Check size={14} className="shrink-0" />
                      ) : (
                        <span className="shrink-0 text-[11px] text-[var(--m3-text-3)]">
                          {t('sidepanel.header.messageCount', {
                            n: sess.messages.length
                          })}
                        </span>
                      )}
                      <button
                        type="button"
                        aria-label={t('sidepanel.header.deleteSession', {
                          title: sess.title
                        })}
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteSession(sess.id);
                        }}
                        className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded border-0 bg-transparent text-[var(--m3-text-3)] hover:bg-[var(--m3-surface-high)] hover:text-[var(--m3-err)]"
                      >
                        <Trash2 size={12} />
                      </button>
                    </span>
                  </DropdownMenu.Item>
                );
              })}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>

        <DropdownMenu.Root
          open={moreOpen}
          onOpenChange={(nextOpen) => {
            setMoreOpen(nextOpen);
            if (!nextOpen) setLangExpanded(false);
          }}
        >
          <M3Tooltip label={t('sidepanel.header.more')}>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                aria-label={t('sidepanel.header.more')}
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 text-[var(--m3-text-2)] transition-colors hover:bg-[var(--m3-surface-high)] hover:text-[var(--m3-text)]"
                style={{
                  backgroundColor:
                    moreOpen || drawerOpen || toolsDrawerOpen
                      ? 'var(--m3-surface-high)'
                      : 'transparent'
                }}
              >
                <MoreHorizontal size={18} />
              </button>
            </DropdownMenu.Trigger>
          </M3Tooltip>

          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              sideOffset={6}
              className="z-50 w-56 max-w-[calc(100vw-20px)] rounded-[14px] p-1.5 outline-none"
              style={{
                backgroundColor: 'var(--m3-bg)',
                color: 'var(--m3-text)',
                boxShadow: 'var(--m3-shadow-pop)'
              }}
            >
              <DropdownMenu.Item
                disabled={compactingSession || agentRunning}
                onSelect={() => void compactActiveSession()}
                className="flex cursor-pointer select-none items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-[12.5px] outline-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-45 data-[highlighted]:bg-[var(--m3-surface)]"
              >
                {compactingSession ? (
                  <Loader2
                    size={16}
                    className="shrink-0 animate-spin text-[var(--m3-primary)]"
                  />
                ) : (
                  <Minimize2
                    size={16}
                    className="shrink-0 text-[var(--m3-text-2)]"
                  />
                )}
                <span className="truncate">
                  {compactingSession
                    ? t('sidepanel.header.compacting')
                    : t('sidepanel.header.compactContext')}
                </span>
              </DropdownMenu.Item>

              <DropdownMenu.Item
                onSelect={onToggleDrawer}
                className="flex cursor-pointer select-none items-center justify-between gap-2 rounded-[10px] px-2.5 py-2 text-[12.5px] outline-none data-[highlighted]:bg-[var(--m3-surface)]"
                style={{
                  backgroundColor: drawerOpen
                    ? 'var(--m3-primary-container)'
                    : undefined,
                  color: drawerOpen
                    ? 'var(--m3-on-primary-container)'
                    : 'var(--m3-text)'
                }}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <SlidersHorizontal
                    size={16}
                    className="shrink-0"
                    style={{
                      color: drawerOpen
                        ? 'var(--m3-on-primary-container)'
                        : 'var(--m3-text-2)'
                    }}
                  />
                  <span className="truncate">
                    {t('sidepanel.header.quickSettings')}
                  </span>
                </span>
                {drawerOpen ? <Check size={14} className="shrink-0" /> : null}
              </DropdownMenu.Item>

              {developerMode ? (
                <DropdownMenu.Item
                  onSelect={onToggleToolsDrawer}
                  className="flex cursor-pointer select-none items-center justify-between gap-2 rounded-[10px] px-2.5 py-2 text-[12.5px] outline-none data-[highlighted]:bg-[var(--m3-surface)]"
                  style={{
                    backgroundColor: toolsDrawerOpen
                      ? 'var(--m3-primary-container)'
                      : undefined,
                    color: toolsDrawerOpen
                      ? 'var(--m3-on-primary-container)'
                      : 'var(--m3-text)'
                  }}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Wrench
                      size={16}
                      className="shrink-0"
                      style={{
                        color: toolsDrawerOpen
                          ? 'var(--m3-on-primary-container)'
                          : 'var(--m3-text-2)'
                      }}
                    />
                    <span className="truncate">
                      {t('sidepanel.header.toolsDebugger')}
                    </span>
                  </span>
                  {toolsDrawerOpen ? (
                    <Check size={14} className="shrink-0" />
                  ) : null}
                </DropdownMenu.Item>
              ) : null}

              <DropdownMenu.Separator
                className="mx-2 my-1 h-px"
                style={{ backgroundColor: 'var(--m3-outline)' }}
              />

              <DropdownMenu.Item
                onSelect={(e) => {
                  e.preventDefault();
                  setThemeExpanded((v) => !v);
                }}
                className="flex cursor-pointer select-none items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-[12.5px] outline-none data-[highlighted]:bg-[var(--m3-surface)]"
                style={{
                  backgroundColor: themeExpanded ? 'var(--m3-surface)' : undefined
                }}
              >
                {themeMode === 'dark' ? (
                  <Moon size={16} className="shrink-0 text-[var(--m3-text-2)]" />
                ) : (
                  <Sun size={16} className="shrink-0 text-[var(--m3-text-2)]" />
                )}
                <span className="truncate">{t('common.theme.label')}</span>
                <span className="ml-auto shrink-0 text-[11px] text-[var(--m3-text-3)]">
                  {currentThemeLabel}
                </span>
                <ChevronDown
                  size={14}
                  className="shrink-0 text-[var(--m3-text-3)] transition-transform duration-150"
                  style={{
                    transform: themeExpanded ? 'rotate(180deg)' : 'rotate(0deg)'
                  }}
                />
              </DropdownMenu.Item>

              {themeExpanded ? (
                <DropdownMenu.RadioGroup
                  value={themeMode}
                  onValueChange={(val) => setThemeMode(val as ThemeMode)}
                >
                  {themeOptions.map((opt) => {
                    const selected = themeMode === opt.value;
                    return (
                      <DropdownMenu.RadioItem
                        key={opt.value}
                        value={opt.value}
                        className="flex cursor-pointer select-none items-center justify-between gap-2 rounded-[10px] py-1.5 pl-9 pr-2.5 text-[12px] outline-none data-[highlighted]:bg-[var(--m3-surface)]"
                        style={{
                          color: selected ? 'var(--m3-primary)' : 'var(--m3-text)',
                          fontWeight: selected ? 600 : 400
                        }}
                      >
                        <span>{opt.label}</span>
                        <DropdownMenu.ItemIndicator>
                          <Check size={14} className="shrink-0" />
                        </DropdownMenu.ItemIndicator>
                      </DropdownMenu.RadioItem>
                    );
                  })}
                </DropdownMenu.RadioGroup>
              ) : null}

              <DropdownMenu.Item
                onSelect={(e) => {
                  e.preventDefault();
                  setLangExpanded((v) => !v);
                }}
                className="flex cursor-pointer select-none items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-[12.5px] outline-none data-[highlighted]:bg-[var(--m3-surface)]"
                style={{
                  backgroundColor: langExpanded ? 'var(--m3-surface)' : undefined
                }}
              >
                <Languages
                  size={16}
                  className="shrink-0 text-[var(--m3-text-2)]"
                />
                <span className="truncate">{t('common.language.label')}</span>
                <span className="ml-auto shrink-0 text-[11px] text-[var(--m3-text-3)]">
                  {currentLangLabel}
                </span>
                <ChevronDown
                  size={14}
                  className="shrink-0 text-[var(--m3-text-3)] transition-transform duration-150"
                  style={{
                    transform: langExpanded ? 'rotate(180deg)' : 'rotate(0deg)'
                  }}
                />
              </DropdownMenu.Item>

              {langExpanded ? (
                <DropdownMenu.RadioGroup
                  value={uiLanguage}
                  onValueChange={(val) =>
                    setUiLanguage(val as UiLanguagePreference)
                  }
                >
                  {languageOptions.map((opt) => {
                    const selected = uiLanguage === opt.value;
                    return (
                      <DropdownMenu.RadioItem
                        key={opt.value}
                        value={opt.value}
                        className="flex cursor-pointer select-none items-center justify-between gap-2 rounded-[10px] py-1.5 pl-9 pr-2.5 text-[12px] outline-none data-[highlighted]:bg-[var(--m3-surface)]"
                        style={{
                          color: selected
                            ? 'var(--m3-primary)'
                            : 'var(--m3-text)',
                          fontWeight: selected ? 600 : 400
                        }}
                      >
                        <span>{opt.label}</span>
                        <DropdownMenu.ItemIndicator>
                          <Check size={14} className="shrink-0" />
                        </DropdownMenu.ItemIndicator>
                      </DropdownMenu.RadioItem>
                    );
                  })}
                </DropdownMenu.RadioGroup>
              ) : null}

              <DropdownMenu.Separator
                className="mx-2 my-1 h-px"
                style={{ backgroundColor: 'var(--m3-outline)' }}
              />

              <DropdownMenu.Item
                onSelect={() => openExtensionOptionsPage()}
                className="flex cursor-pointer select-none items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-[12.5px] outline-none data-[highlighted]:bg-[var(--m3-surface)]"
              >
                <Settings
                  size={16}
                  className="shrink-0 text-[var(--m3-text-2)]"
                />
                <span className="truncate">
                  {t('sidepanel.header.allSettings')}
                </span>
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </header>
  );
}
