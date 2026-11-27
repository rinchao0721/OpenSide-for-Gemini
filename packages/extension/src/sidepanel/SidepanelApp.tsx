import { useEffect, useRef, useState } from 'react';
import { Circle, Globe, Loader2, Square } from 'lucide-react';
import {
  SIDEPANEL_LIFECYCLE_PORT_NAME,
  type ExtensionRuntimeMessage
} from '@gemini-chrome/shared';
import { M3Dialog } from '../components/M3Dialog';
import { M3TooltipProvider } from '../components/M3Tooltip';
import {
  consumePendingTaskPrefill,
  getOwnWindowId,
  hasChromeRuntime,
  openExtensionOptionsPage
} from '../lib/chrome';
import { normalizeSlashCommand } from '../lib/shortcutWorkflow';
import { checkProviderCredentials } from '../llm';
import {
  DRAFT_SESSION_ID,
  setSidepanelLifecyclePort,
  useSessionStore
} from '../stores/sessionStore';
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
  const developerMode = useSettingsStore((s) => s.developerMode);
  const providers = useSettingsStore((s) => s.providers);
  const profiles = useSettingsStore((s) => s.profiles);
  const activeProfileId = useSettingsStore((s) => s.activeProfileId);
  const bridgeRuntime = useSettingsStore((s) => s.bridgeRuntime);
  const sessions = useSessionStore((s) => s.sessions);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const agentRunning = useSessionStore((s) => s.agentRunning);
  const agentStepInfo = useSessionStore((s) => s.agentStepInfo);
  const credentialGuideMessageIds = useSessionStore(
    (s) => s.credentialGuideMessageIds
  );
  const activeTabInfo = useSessionStore((s) => s.activeTabInfo);
  const toastMessage = useSessionStore((s) => s.toastMessage);
  const hydrateSessions = useSessionStore((s) => s.hydrateSessions);
  const handlePanelTriggered = useSessionStore((s) => s.handlePanelTriggered);
  const handleTabChanged = useSessionStore((s) => s.handleTabChanged);
  const handleTabGroupRemoved = useSessionStore((s) => s.handleTabGroupRemoved);
  const stopAgentRun = useSessionStore((s) => s.stopAgentRun);
  const updatePlanState = useSessionStore((s) => s.updatePlanState);
  const resolvePermissionDecision = useSessionStore(
    (s) => s.resolvePermissionDecision
  );
  const handleExternalUserStop = useSessionStore((s) => s.handleExternalUserStop);
  const workflowRecordingState = useSessionStore((s) => s.workflowRecordingState);
  const pendingRecordedDraft = useSessionStore((s) => s.pendingRecordedDraft);
  const refreshWorkflowRecordingStatus = useSessionStore(
    (s) => s.refreshWorkflowRecordingStatus
  );
  const stopWorkflowRecording = useSessionStore(
    (s) => s.stopWorkflowRecording
  );
  const dismissRecordedDraft = useSessionStore((s) => s.dismissRecordedDraft);
  const setWorkflowRecordingState = useSessionStore(
    (s) => s.setWorkflowRecordingState
  );
  const setPendingComposerPrefill = useSessionStore(
    (s) => s.setPendingComposerPrefill
  );
  const showToast = useSessionStore((s) => s.showToast);

  const addShortcut = useSettingsStore((s) => s.addShortcut);
  const [draftCommand, setDraftCommand] = useState('');
  const [draftTitle, setDraftTitle] = useState('');
  const [draftDomain, setDraftDomain] = useState('');
  const [draftPrompt, setDraftPrompt] = useState('');

  useEffect(() => {
    if (!pendingRecordedDraft) return;
    setDraftCommand(pendingRecordedDraft.suggestedCommand || '/workflow');
    setDraftTitle(pendingRecordedDraft.suggestedTitle || '录制工作流');
    setDraftDomain(pendingRecordedDraft.domain ?? '');
    setDraftPrompt(pendingRecordedDraft.compiledPrompt || '');
  }, [pendingRecordedDraft]);

  useEffect(() => {
    void hydrate().then(() => hydrateSessions({ ensureGroupOnLoad: true }));
    void refreshWorkflowRecordingStatus();
    void consumePendingTaskPrefill().then((prefill) => {
      if (prefill?.prompt) {
        setPendingComposerPrefill(prefill.prompt);
        showToast(`已载入定时任务：${prefill.title}`);
      }
    });

    const onPageHide = () => {
      const store = useSessionStore.getState();
      if (store.agentRunning) {
        store.stopAgentRun('任务因面板关闭而中断');
      }
      void store.flushPersistence();
    };
    window.addEventListener('pagehide', onPageHide);

    if (hasChromeRuntime() && chrome.runtime.onMessage) {
      let lifecyclePort: chrome.runtime.Port | null = null;
      if (chrome.runtime.connect) {
        lifecyclePort = chrome.runtime.connect({
          name: SIDEPANEL_LIFECYCLE_PORT_NAME
        });
        setSidepanelLifecyclePort(lifecyclePort);
      }

      const onMsg = (message: ExtensionRuntimeMessage) => {
        if (message?.type === 'USER_STOP_AGENT') {
          handleExternalUserStop();
          return;
        }
        if (message?.type === 'SIDEPANEL_TRIGGERED') {
          void (async () => {
            const ownWindowId = await getOwnWindowId();
            if (
              typeof message.windowId === 'number' &&
              ownWindowId !== null &&
              message.windowId !== ownWindowId
            ) {
              return;
            }
            await handlePanelTriggered();
          })();
          return;
        }
        if (message?.type === 'TAB_GROUP_REMOVED_EVENT') {
          handleTabGroupRemoved(message.groupId, message.sessionId);
          return;
        }
        if (message?.type === 'WORKFLOW_RECORD_STATE_BROADCAST' && message.state) {
          setWorkflowRecordingState(message.state);
          return;
        }
        if (message?.type === 'SCHEDULED_TASK_PREFILL' && message.prompt) {
          setPendingComposerPrefill(message.prompt);
          showToast(`已载入定时任务：${message.title}`);
        }
      };
      chrome.runtime.onMessage.addListener(onMsg);

      // 只响应面板所在窗口的事件，避免多窗口时互相切换会话
      const runIfOwnWindow = (windowId: number | undefined) => {
        void getOwnWindowId().then((ownWindowId) => {
          if (ownWindowId !== null && windowId !== ownWindowId) return;
          void handleTabChanged();
        });
      };
      const onTabActivated = (activeInfo: { windowId: number }) => {
        runIfOwnWindow(activeInfo.windowId);
      };
      const onTabUpdated = (
        _tabId: number,
        changeInfo: { status?: string; groupId?: number },
        tab?: { windowId?: number }
      ) => {
        if (changeInfo.status === 'complete' || changeInfo.groupId !== undefined) {
          runIfOwnWindow(tab?.windowId);
        }
      };
      const onWindowFocusChanged = (windowId: number) => {
        if (windowId !== -1) {
          runIfOwnWindow(windowId);
        }
      };

      chrome.tabs?.onActivated?.addListener(onTabActivated);
      chrome.tabs?.onUpdated?.addListener(onTabUpdated);
      chrome.windows?.onFocusChanged?.addListener(onWindowFocusChanged);

      return () => {
        window.removeEventListener('pagehide', onPageHide);
        setSidepanelLifecyclePort(null);
        lifecyclePort?.disconnect();
        chrome.runtime.onMessage.removeListener(onMsg);
        chrome.tabs?.onActivated?.removeListener(onTabActivated);
        chrome.tabs?.onUpdated?.removeListener(onTabUpdated);
        chrome.windows?.onFocusChanged?.removeListener(onWindowFocusChanged);
      };
    }
    return () => {
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [
    hydrate,
    hydrateSessions,
    handlePanelTriggered,
    handleTabChanged,
    handleTabGroupRemoved,
    handleExternalUserStop,
    refreshWorkflowRecordingStatus,
    setWorkflowRecordingState,
    setPendingComposerPrefill,
    showToast
  ]);

  const handleSaveRecordedShortcut = () => {
    if (!pendingRecordedDraft) return;
    const cmd = normalizeSlashCommand(draftCommand);
    const title = draftTitle.trim();
    const prompt = draftPrompt.trim();
    if (!cmd || cmd === '/') {
      showToast('请输入有效的斜杠指令名称');
      return;
    }
    if (!title) {
      showToast('请输入快捷指令标题');
      return;
    }
    addShortcut({
      command: cmd,
      title,
      boundDomain: draftDomain.trim() || undefined,
      prompt: prompt || pendingRecordedDraft.compiledPrompt,
      enabled: true,
      recordedSteps: pendingRecordedDraft.steps
    });
    dismissRecordedDraft();
    showToast(`已保存工作流快捷指令：${cmd}`);
  };

  useEffect(() => {
    if (!developerMode) {
      setToolsDrawerOpen(false);
    }
  }, [developerMode]);

  const activeSession =
    activeSessionId === DRAFT_SESSION_ID
      ? {
          id: DRAFT_SESSION_ID,
          title: '新对话',
          updatedAt: 0,
          messages: []
        }
      : (sessions.find((s) => s.id === activeSessionId) ?? {
          id: DRAFT_SESSION_ID,
          title: '新对话',
          updatedAt: 0,
          messages: []
        });
  const activeProfile =
    profiles.find((p) => p.id === activeProfileId) ?? profiles[0];
  const mainModelRef = activeProfile?.roles.navigator;
  const mainProvider = mainModelRef
    ? providers.find((p) => p.id === mainModelRef.providerId)
    : undefined;
  const credStatus = mainProvider
    ? checkProviderCredentials(mainProvider)
    : { ok: false, reason: '请先在配置中心启用主模型' };
  const cliNeedsPermission =
    mainProvider?.protocol === 'gemini-cli' &&
    hasChromeRuntime() &&
    !bridgeRuntime.nativePermissionGranted;
  const needsModelSetup = !credStatus.ok || cliNeedsPermission;
  const setupHint = cliNeedsPermission
    ? '使用本机 Gemini CLI 需先授予本机通信权限'
    : credStatus.reason;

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

        {/* 当前标签页上下文栏 */}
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
          </div>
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

        {/* 真实推理运行进度条 */}
        {agentRunning && agentStepInfo ? (
          <div
            className="flex shrink-0 items-center justify-between gap-2 px-3 py-1.5 text-[11px]"
            style={{
              backgroundColor: 'var(--m3-primary-container)',
              color: 'var(--m3-on-primary-container)',
              borderBottom: '1px solid var(--m3-outline)'
            }}
          >
            <div className="flex min-w-0 items-center gap-1.5 font-medium">
              <Loader2 size={12} className="shrink-0 animate-spin" />
              <span className="truncate">
                步骤 {agentStepInfo.step} / {agentStepInfo.maxSteps} · 推理中
              </span>
            </div>
            <button
              type="button"
              onClick={() => stopAgentRun('用户已中止推理任务')}
              className="inline-flex h-5 shrink-0 cursor-pointer items-center gap-1 rounded-full border-0 px-2 text-[10.5px] font-medium"
              style={{
                backgroundColor: 'var(--m3-err-bg)',
                color: 'var(--m3-err)'
              }}
            >
              <Square size={9} fill="currentColor" />
              <span>停止</span>
            </button>
          </div>
        ) : null}

        {/* 真实工作流操作录制提示条 */}
        {workflowRecordingState?.recording ? (
          <div
            className="flex shrink-0 items-center justify-between gap-2 px-3 py-1.5 text-[11px]"
            style={{
              backgroundColor: 'var(--m3-err-bg)',
              color: 'var(--m3-err)',
              borderBottom: '1px solid var(--m3-outline)'
            }}
          >
            <div className="flex min-w-0 items-center gap-1.5 font-medium">
              <Circle size={8} fill="currentColor" className="shrink-0 animate-pulse" />
              <span className="truncate">
                正在录制操作流程 · 已捕获 {workflowRecordingState.stepCount} 步
                {workflowRecordingState.domain ? ` (${workflowRecordingState.domain})` : ''}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void stopWorkflowRecording()}
              className="inline-flex h-5 shrink-0 cursor-pointer items-center gap-1 rounded-full border-0 px-2.5 text-[10.5px] font-medium"
              style={{
                backgroundColor: 'var(--m3-err)',
                color: '#FFFFFF'
              }}
            >
              <Square size={9} fill="currentColor" />
              <span>停止并保存</span>
            </button>
          </div>
        ) : null}

        <MessageTimeline
          messages={activeSession.messages}
          credentialGuideMessageIds={credentialGuideMessageIds}
          activeModelLabel={mainModelRef?.modelId}
          activeProviderName={mainProvider?.name}
          needsModelSetup={needsModelSetup}
          setupHint={setupHint}
          onPlanDecision={updatePlanState}
          onPermissionDecision={resolvePermissionDecision}
          onFocusComposerForAdjust={() => composerRef.current?.focusWithPlaceholder()}
          onApplySuggestion={(prompt) => {
            setPendingComposerPrefill(prompt);
            composerRef.current?.focusWithPlaceholder(prompt);
          }}
          onOpenOptions={() => openExtensionOptionsPage('models')}
        />

        <QuickSettingsDrawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
        />

        {developerMode ? (
          <EngineToolsDrawer
            open={toolsDrawerOpen}
            onClose={() => setToolsDrawerOpen(false)}
          />
        ) : null}

        <ComposerBar ref={composerRef} />

        {/* 停止录制后的快捷指令保存弹窗 */}
        <M3Dialog
          open={Boolean(pendingRecordedDraft)}
          onOpenChange={(open) => {
            if (!open) dismissRecordedDraft();
          }}
          title="保存录制的工作流快捷指令"
          description={
            pendingRecordedDraft
              ? `已捕获 ${pendingRecordedDraft.steps.length} 个交互步骤，保存后可通过斜杠指令快速复用。`
              : undefined
          }
        >
          <div className="flex flex-col gap-2.5">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--m3-text-2)]">
                斜杠命令
              </label>
              <input
                type="text"
                value={draftCommand}
                onChange={(e) => setDraftCommand(e.target.value)}
                className="h-8 w-full rounded-[10px] border border-transparent px-2.5 font-mono text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
                style={{
                  backgroundColor: 'var(--m3-surface)',
                  color: 'var(--m3-text)'
                }}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--m3-text-2)]">
                标题
              </label>
              <input
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                className="h-8 w-full rounded-[10px] border border-transparent px-2.5 text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
                style={{
                  backgroundColor: 'var(--m3-surface)',
                  color: 'var(--m3-text)'
                }}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--m3-text-2)]">
                绑定域名（可选）
              </label>
              <input
                type="text"
                value={draftDomain}
                onChange={(e) => setDraftDomain(e.target.value)}
                placeholder="留空则在全部受控站点生效"
                className="h-8 w-full rounded-[10px] border border-transparent px-2.5 font-mono text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
                style={{
                  backgroundColor: 'var(--m3-surface)',
                  color: 'var(--m3-text)'
                }}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--m3-text-2)]">
                工作流提示词模板
              </label>
              <textarea
                rows={4}
                value={draftPrompt}
                onChange={(e) => setDraftPrompt(e.target.value)}
                className="w-full resize-y rounded-[10px] border border-transparent p-2.5 text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
                style={{
                  backgroundColor: 'var(--m3-surface)',
                  color: 'var(--m3-text)'
                }}
              />
            </div>

            <div className="mt-1 flex justify-end gap-2">
              <button
                type="button"
                onClick={dismissRecordedDraft}
                className="h-8 cursor-pointer rounded-full border-0 px-3.5 text-[11.5px] font-medium"
                style={{
                  backgroundColor: 'var(--m3-surface-high)',
                  color: 'var(--m3-text)'
                }}
              >
                放弃
              </button>
              <button
                type="button"
                onClick={handleSaveRecordedShortcut}
                className="h-8 cursor-pointer rounded-full border-0 px-4 text-[11.5px] font-medium"
                style={{
                  backgroundColor: 'var(--m3-primary)',
                  color: 'var(--m3-on-primary)'
                }}
              >
                保存指令
              </button>
            </div>
          </div>
        </M3Dialog>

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
