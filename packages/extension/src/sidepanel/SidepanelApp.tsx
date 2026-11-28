import { useEffect, useRef, useState } from 'react';
import { Circle, Globe, Loader2, Lock, Square } from 'lucide-react';
import {
  SIDEPANEL_LIFECYCLE_PORT_NAME,
  type ExtensionRuntimeMessage,
  type ExternalMcpPermissionItem,
  type PermissionDecision
} from '@gemini-chrome/shared';
import { M3Dialog } from '../components/M3Dialog';
import { M3TooltipProvider } from '../components/M3Tooltip';
import { getT, useDocumentLocale, useT } from '../i18n';
import {
  consumePendingTaskPrefill,
  getOwnWindowId,
  hasChromeRuntime,
  openExtensionOptionsPage
} from '../lib/chrome';
import { normalizeSlashCommand } from '../lib/shortcutWorkflow';
import { checkProviderCredentials, resolveProviderAndModel } from '../llm';
import {
  DRAFT_SESSION_ID,
  setSidepanelLifecyclePort,
  useSessionStore
} from '../stores/sessionStore';
import { getEnabledModelOptions, useSettingsStore } from '../stores/settingsStore';
import { ComposerBar, type ComposerHandle } from './components/ComposerBar';
import { EngineToolsDrawer } from './components/EngineToolsDrawer';
import { MessageTimeline } from './components/MessageTimeline';
import { QuickSettingsDrawer } from './components/QuickSettingsDrawer';
import { SidepanelHeader } from './components/SidepanelHeader';

export function SidepanelApp() {
  useDocumentLocale('common.pageTitle.sidepanel');
  const { t } = useT();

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
  const [externalPermissions, setExternalPermissions] = useState<
    ExternalMcpPermissionItem[]
  >([]);

  useEffect(() => {
    if (!pendingRecordedDraft) return;
    setDraftCommand(pendingRecordedDraft.suggestedCommand || '/workflow');
    setDraftTitle(
      pendingRecordedDraft.suggestedTitle ||
        getT()('sidepanel.app.defaultRecordedTitle')
    );
    setDraftDomain(pendingRecordedDraft.domain ?? '');
    setDraftPrompt(pendingRecordedDraft.compiledPrompt || '');
  }, [pendingRecordedDraft]);

  useEffect(() => {
    void hydrate().then(() => hydrateSessions({ ensureGroupOnLoad: true }));
    void refreshWorkflowRecordingStatus();
    void consumePendingTaskPrefill().then((prefill) => {
      if (prefill?.prompt) {
        setPendingComposerPrefill(prefill.prompt);
        showToast(
          getT()('sidepanel.app.toastScheduledLoaded', { title: prefill.title })
        );
      }
    });

    const onPageHide = () => {
      const store = useSessionStore.getState();
      if (store.agentRunning) {
        store.stopAgentRun(getT()('runtime.session.interruptedByPanelClose'), {
          useReasonAsMessageText: true
        });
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
        const boundPort = lifecyclePort;
        void getOwnWindowId().then((windowId) => {
          if (windowId === null) return;
          try {
            boundPort.postMessage({ type: 'SIDEPANEL_BIND_WINDOW', windowId });
          } catch {
            // 面板已关闭
          }
        });
      }

      chrome.runtime
        .sendMessage({ type: 'GET_PENDING_MCP_PERMISSIONS' })
        .then((resp: { ok?: boolean; items?: ExternalMcpPermissionItem[] } | undefined) => {
          if (resp?.ok && Array.isArray(resp.items) && resp.items.length > 0) {
            setExternalPermissions((prev) => {
              const existingIds = new Set(prev.map((item) => item.requestId));
              const incoming = resp.items!.filter(
                (item) => !existingIds.has(item.requestId)
              );
              return incoming.length > 0 ? [...prev, ...incoming] : prev;
            });
          }
        })
        .catch(() => {});

      const onMsg = (message: ExtensionRuntimeMessage) => {
        if (message?.type === 'USER_STOP_AGENT') {
          handleExternalUserStop();
          return;
        }
        if (message?.type === 'SIDEPANEL_TRIGGERED') {
          // 隐藏状态的面板属于其它标签页，不响应，避免多个面板同时为新标签页建组
          if (document.visibilityState === 'hidden') return;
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
          showToast(
            getT()('sidepanel.app.toastScheduledLoaded', { title: message.title })
          );
          return;
        }
        if (message?.type === 'MCP_PERMISSION_REQUEST') {
          setExternalPermissions((prev) => {
            const exists = prev.some((item) => item.requestId === message.requestId);
            if (exists) return prev;
            return [
              ...prev,
              {
                requestId: message.requestId,
                clientName: message.clientName,
                permissionRequest: {
                  ...message.permissionRequest,
                  status: 'pending'
                },
                status: 'pending'
              }
            ];
          });
          return;
        }
        if (message?.type === 'MCP_PERMISSION_RESOLVED') {
          setExternalPermissions((prev) =>
            prev.map((item) =>
              item.requestId === message.requestId
                ? { ...item, status: message.decision }
                : item
            )
          );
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
      showToast(t('sidepanel.app.toastInvalidCommand'));
      return;
    }
    if (!title) {
      showToast(t('sidepanel.app.toastInvalidTitle'));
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
    showToast(t('sidepanel.app.toastShortcutSaved', { cmd }));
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
          title: t('runtime.session.newChat'),
          updatedAt: 0,
          messages: []
        }
      : (sessions.find((s) => s.id === activeSessionId) ?? {
          id: DRAFT_SESSION_ID,
          title: t('runtime.session.newChat'),
          updatedAt: 0,
          messages: []
        });
  const activeProfile =
    profiles.find((p) => p.id === activeProfileId) ?? profiles[0];
  const enabledModelOptions = getEnabledModelOptions(providers);
  const mainModelRef = activeProfile?.roles.navigator;
  const mainProvider = mainModelRef
    ? providers.find((p) => p.id === mainModelRef.providerId)
    : undefined;
  const resolvedMainModel = mainModelRef
    ? resolveProviderAndModel(providers, mainModelRef)
    : null;
  const credStatus = mainProvider
    ? checkProviderCredentials(mainProvider)
    : { ok: false, reason: t('sidepanel.app.setupEnableModel') };
  const cliNeedsPermission =
    mainProvider?.protocol === 'gemini-cli' &&
    hasChromeRuntime() &&
    !bridgeRuntime.nativePermissionGranted;
  const needsModelSetup =
    enabledModelOptions.length === 0 ||
    !resolvedMainModel ||
    !credStatus.ok ||
    cliNeedsPermission;
  const setupHint = cliNeedsPermission
    ? t('sidepanel.app.setupCliPermission')
    : !credStatus.ok
      ? 'code' in credStatus && credStatus.code
        ? t(`sidepanel.credential.${credStatus.code}`, {
            name: credStatus.providerName ?? ''
          })
        : credStatus.reason
      : t('sidepanel.app.setupEnableModel');

  const isRestrictedPage =
    Boolean(activeTabInfo) && activeTabInfo?.injectable === false;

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
        {isRestrictedPage ? (
          <div
            className="mx-3 flex shrink-0 items-center gap-2 rounded-[12px] px-2.5 py-2 text-[11.5px]"
            style={{
              backgroundColor: 'var(--m3-warn-bg)',
              color: 'var(--m3-warn)'
            }}
          >
            <Lock size={14} className="shrink-0" />
            <span className="min-w-0 flex-1 leading-snug">
              {t('sidepanel.app.restrictedPage')}
            </span>
          </div>
        ) : (
          <div
            className="mx-3 flex shrink-0 items-center gap-1.5 rounded-[12px] px-2.5 py-1.5 text-[11.5px] text-[var(--m3-text-2)]"
            style={{ backgroundColor: 'var(--m3-surface-low)' }}
          >
            <Globe size={14} className="shrink-0 text-[var(--m3-primary)]" />
            <span className="truncate font-mono">
              {activeTabInfo?.domain || t('sidepanel.app.currentTab')}
            </span>
          </div>
        )}

        {/* 推理运行进度条 */}
        {agentRunning && agentStepInfo ? (
          <div
            className="mx-3 mt-1.5 flex shrink-0 items-center justify-between gap-2 rounded-[12px] px-2.5 py-1.5 text-[11.5px]"
            style={{
              backgroundColor: 'var(--m3-primary-container)',
              color: 'var(--m3-on-primary-container)'
            }}
          >
            <div className="flex min-w-0 items-center gap-1.5 font-medium">
              <Loader2 size={14} className="shrink-0 animate-spin" />
              <span className="truncate">
                {agentStepInfo.maxSteps > 0
                  ? t('sidepanel.app.stepProgress', {
                      step: agentStepInfo.step,
                      maxSteps: agentStepInfo.maxSteps
                    })
                  : t('sidepanel.app.stepProgressUnlimited', {
                      step: agentStepInfo.step
                    })}
              </span>
            </div>
            <button
              type="button"
              onClick={() => stopAgentRun(t('sidepanel.app.stopReasonUser'))}
              className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full border-0 px-2.5 text-[11px] font-medium"
              style={{
                backgroundColor: 'var(--m3-err-bg)',
                color: 'var(--m3-err)'
              }}
            >
              <Square size={10} fill="currentColor" />
              <span>{t('sidepanel.app.stop')}</span>
            </button>
          </div>
        ) : null}

        {/* 工作流录制提示条 */}
        {workflowRecordingState?.recording ? (
          <div
            className="mx-3 mt-1.5 flex shrink-0 items-center justify-between gap-2 rounded-[12px] px-2.5 py-1.5 text-[11.5px]"
            style={{
              backgroundColor: 'var(--m3-err-bg)',
              color: 'var(--m3-err)'
            }}
          >
            <div className="flex min-w-0 items-center gap-1.5 font-medium">
              <Circle size={8} fill="currentColor" className="shrink-0 animate-pulse" />
              <span className="truncate">
                {t('sidepanel.app.recordingStatus', {
                  count: workflowRecordingState.stepCount
                })}
                {workflowRecordingState.domain
                  ? ` (${workflowRecordingState.domain})`
                  : ''}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void stopWorkflowRecording()}
              className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full border-0 px-2.5 text-[11px] font-medium"
              style={{
                backgroundColor: 'var(--m3-err)',
                color: '#FFFFFF'
              }}
            >
              <Square size={10} fill="currentColor" />
              <span>{t('sidepanel.app.stopAndSave')}</span>
            </button>
          </div>
        ) : null}

        <MessageTimeline
          messages={activeSession.messages}
          credentialGuideMessageIds={credentialGuideMessageIds}
          needsModelSetup={needsModelSetup}
          setupHint={setupHint}
          externalPermissions={externalPermissions}
          onPlanDecision={updatePlanState}
          onPermissionDecision={resolvePermissionDecision}
          onExternalPermissionDecision={(requestId, decision: PermissionDecision) => {
            setExternalPermissions((prev) =>
              prev.map((item) =>
                item.requestId === requestId ? { ...item, status: decision } : item
              )
            );
            if (hasChromeRuntime() && chrome.runtime.sendMessage) {
              chrome.runtime
                .sendMessage({
                  type: 'MCP_PERMISSION_DECISION',
                  requestId,
                  decision
                })
                .catch(() => {});
            }
          }}
          onFocusComposerForAdjust={() => composerRef.current?.focusWithPlaceholder()}
          onApplySuggestion={(prompt) => {
            void useSessionStore.getState().sendUserPrompt(prompt);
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
          title={t('sidepanel.app.recordDialog.title')}
          description={
            pendingRecordedDraft
              ? t('sidepanel.app.recordDialog.description', {
                  count: pendingRecordedDraft.steps.length
                })
              : undefined
          }
        >
          <div className="flex flex-col gap-3">
            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
                {t('sidepanel.app.recordDialog.commandLabel')}
              </label>
              <input
                type="text"
                value={draftCommand}
                onChange={(e) => setDraftCommand(e.target.value)}
                className="h-9 w-full rounded-[10px] border border-transparent px-3 font-mono text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
                style={{
                  backgroundColor: 'var(--m3-surface)',
                  color: 'var(--m3-text)'
                }}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
                {t('sidepanel.app.recordDialog.titleLabel')}
              </label>
              <input
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                className="h-9 w-full rounded-[10px] border border-transparent px-3 text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
                style={{
                  backgroundColor: 'var(--m3-surface)',
                  color: 'var(--m3-text)'
                }}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
                {t('sidepanel.app.recordDialog.domainLabel')}
              </label>
              <input
                type="text"
                value={draftDomain}
                onChange={(e) => setDraftDomain(e.target.value)}
                placeholder={t('sidepanel.app.recordDialog.domainPlaceholder')}
                className="h-9 w-full rounded-[10px] border border-transparent px-3 font-mono text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
                style={{
                  backgroundColor: 'var(--m3-surface)',
                  color: 'var(--m3-text)'
                }}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
                {t('sidepanel.app.recordDialog.promptLabel')}
              </label>
              <textarea
                rows={4}
                value={draftPrompt}
                onChange={(e) => setDraftPrompt(e.target.value)}
                className="w-full resize-y rounded-[10px] border border-transparent p-2.5 text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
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
                className="h-9 cursor-pointer rounded-full border-0 px-4 text-[12.5px] font-medium"
                style={{
                  backgroundColor: 'var(--m3-surface-high)',
                  color: 'var(--m3-text)'
                }}
              >
                {t('sidepanel.app.recordDialog.discard')}
              </button>
              <button
                type="button"
                onClick={handleSaveRecordedShortcut}
                className="h-9 cursor-pointer rounded-full border-0 px-4 text-[12.5px] font-medium"
                style={{
                  backgroundColor: 'var(--m3-primary)',
                  color: 'var(--m3-on-primary)'
                }}
              >
                {t('sidepanel.app.recordDialog.save')}
              </button>
            </div>
          </div>
        </M3Dialog>

        {toastMessage ? (
          <div
            className="pointer-events-none fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-full px-3.5 py-1.5 text-[11.5px] font-medium whitespace-nowrap"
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
