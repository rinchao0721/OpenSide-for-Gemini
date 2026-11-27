import { useEffect, useRef, useState } from 'react';
import { Globe, Play, Square } from 'lucide-react';
import type { ExtensionRuntimeMessage } from '@gemini-chrome/shared';
import { M3TooltipProvider } from '../components/M3Tooltip';
import { hasChromeRuntime } from '../lib/chrome';
import { useSessionStore } from '../stores/sessionStore';
import { useSettingsStore } from '../stores/settingsStore';
import { ComposerBar, type ComposerHandle } from './components/ComposerBar';
import { EngineToolsDrawer } from './components/EngineToolsDrawer';
import { MessageTimeline } from './components/MessageTimeline';
import { QuickSettingsDrawer } from './components/QuickSettingsDrawer';
import { SidepanelHeader } from './components/SidepanelHeader';

export function SidepanelApp() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [toolsDrawerOpen, setToolsDrawerOpen] = useState(false);
  const composerRef = useRef<ComposerHandle>(null);

  const hydrate = useSettingsStore((s) => s.hydrate);
  const sessions = useSessionStore((s) => s.sessions);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const demoStatus = useSessionStore((s) => s.demoStatus);
  const activeTabInfo = useSessionStore((s) => s.activeTabInfo);
  const toastMessage = useSessionStore((s) => s.toastMessage);
  const refreshActiveTab = useSessionStore((s) => s.refreshActiveTab);
  const runPageDemo = useSessionStore((s) => s.runPageDemo);
  const stopPageDemo = useSessionStore((s) => s.stopPageDemo);
  const updatePlanState = useSessionStore((s) => s.updatePlanState);
  const resolvePermissionDecision = useSessionStore(
    (s) => s.resolvePermissionDecision
  );
  const handleExternalUserStop = useSessionStore((s) => s.handleExternalUserStop);

  useEffect(() => {
    void hydrate();
    void refreshActiveTab();

    if (hasChromeRuntime() && chrome.runtime.onMessage) {
      const onMsg = (message: ExtensionRuntimeMessage) => {
        if (message?.type === 'USER_STOP_AGENT') {
          handleExternalUserStop();
        }
      };
      chrome.runtime.onMessage.addListener(onMsg);

      const onTabActivated = () => {
        void refreshActiveTab();
      };
      const onTabUpdated = (_tabId: number, changeInfo: { status?: string }) => {
        if (changeInfo.status === 'complete') {
          void refreshActiveTab();
        }
      };

      chrome.tabs?.onActivated?.addListener(onTabActivated);
      chrome.tabs?.onUpdated?.addListener(onTabUpdated);

      return () => {
        chrome.runtime.onMessage.removeListener(onMsg);
        chrome.tabs?.onActivated?.removeListener(onTabActivated);
        chrome.tabs?.onUpdated?.removeListener(onTabUpdated);
      };
    }
    return undefined;
  }, [hydrate, refreshActiveTab, handleExternalUserStop]);

  const activeSession =
    sessions.find((s) => s.id === activeSessionId) ?? sessions[0];
  const isDemoBusy =
    demoStatus === 'running' || demoStatus === 'waiting_permission';

  return (
    <M3TooltipProvider>
      <div
        className="relative flex h-full w-full flex-col overflow-hidden"
        style={{ backgroundColor: 'var(--m3-bg)', color: 'var(--m3-text)' }}
      >
        <SidepanelHeader
          drawerOpen={drawerOpen}
          toolsDrawerOpen={toolsDrawerOpen}
          onToggleDrawer={() => {
            setDrawerOpen((v) => {
              const next = !v;
              if (next) setToolsDrawerOpen(false);
              return next;
            });
          }}
          onToggleToolsDrawer={() => {
            setToolsDrawerOpen((v) => {
              const next = !v;
              if (next) setDrawerOpen(false);
              return next;
            });
          }}
        />

        {/* 实机页面交互演示触发条 */}
        <div
          className="flex shrink-0 items-center justify-between gap-2 px-3 py-1.5"
          style={{
            backgroundColor: 'var(--m3-surface-low)',
            borderBottom: '1px solid var(--m3-outline)'
          }}
        >
          <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-[var(--m3-text-2)]">
            <Globe size={12} className="shrink-0 text-[var(--m3-primary)]" />
            <span className="truncate font-mono">
              {activeTabInfo?.domain || '当前标签页'}
            </span>
            {activeTabInfo && !activeTabInfo.injectable ? (
              <span
                className="shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px]"
                style={{
                  backgroundColor: 'var(--m3-surface-high)',
                  color: 'var(--m3-text-3)'
                }}
              >
                受限页
              </span>
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => {
              if (isDemoBusy) {
                stopPageDemo('用户已手动停止页面交互演示');
              } else {
                void runPageDemo();
              }
            }}
            className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full border-0 px-2.5 text-[11px] font-medium transition-opacity hover:opacity-90"
            style={{
              backgroundColor: isDemoBusy
                ? 'var(--m3-err-bg)'
                : 'var(--m3-primary)',
              color: isDemoBusy ? 'var(--m3-err)' : 'var(--m3-on-primary)'
            }}
          >
            {isDemoBusy ? (
              <>
                <Square size={10} fill="currentColor" />
                <span>停止演示</span>
              </>
            ) : (
              <>
                <Play size={10} fill="currentColor" />
                <span>运行页面交互演示</span>
              </>
            )}
          </button>
        </div>

        <MessageTimeline
          messages={activeSession.messages}
          onPlanDecision={updatePlanState}
          onPermissionDecision={resolvePermissionDecision}
          onFocusComposerForAdjust={() => composerRef.current?.focusWithPlaceholder()}
        />

        <QuickSettingsDrawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
        />

        <EngineToolsDrawer
          open={toolsDrawerOpen}
          onClose={() => setToolsDrawerOpen(false)}
        />

        <ComposerBar ref={composerRef} />

        {toastMessage ? (
          <div
            className="pointer-events-none fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-full px-3.5 py-1.5 text-[11px] font-medium whitespace-nowrap"
            style={{
              backgroundColor: 'var(--m3-text)',
              color: 'var(--m3-bg)',
              boxShadow: 'var(--m3-shadow-pop)'
            }}
          >
            {toastMessage}
          </div>
        ) : null}
      </div>
    </M3TooltipProvider>
  );
}
