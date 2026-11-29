import type {
  ActiveTabInfo,
  ChatMessage,
  ChatSession,
  PermissionDecision,
  SidepanelLifecyclePortMessage
} from '@gemini-chrome/shared';
import {
  executeEngineTool,
  hasChromeRuntime,
  listEngineTools,
  sendRuntimeMessage
} from '../../lib/chrome';
import {
  buildHybridShortcutPrompt,
  checkShortcutDomainMatch,
  findMatchedShortcutByInput
} from '../../lib/shortcutWorkflow';
import {
  checkProviderCredentials,
  compactSessionHistory,
  resolveProviderAndModel,
  runAgentLoop
} from '../../llm';
import { getT } from '../../i18n/runtimeLocale';
import { useSettingsStore } from '../settingsStore';
import { buildAgentRunCallbacks } from './agentRunCallbacks';
import { convertChatMessagesToLlmMessages } from './sessionMessageUtils';
import {
  DRAFT_SESSION_ID,
  type SessionGetFn,
  type SessionSetFn,
  type SessionStoreState
} from './sessionTypes';

// 模块级运行时控制器，避免在 Zustand 状态中存放不可序列化对象
let activeAgentAbortController: AbortController | null = null;
let pendingPlanResolver:
  | ((res: { decision: 'approved' | 'rejected'; feedback?: string }) => void)
  | null = null;
let pendingAgentPermissionResolver: ((decision: PermissionDecision) => void) | null = null;

export function createAgentExecutionActions(params: {
  set: SessionSetFn;
  get: SessionGetFn;
  schedulePersist: () => void;
  updateMessageById: (
    sessionId: string,
    messageId: string,
    updater: (msg: ChatMessage) => ChatMessage,
    skipPersist?: boolean
  ) => void;
  appendMessage: (sessionId: string, message: ChatMessage) => void;
  ensureSessionBoundToActiveTab: (
    targetSessionId: string,
    tabInfo: ActiveTabInfo
  ) => Promise<number | null>;
  postLifecyclePortMessage: (msg: SidepanelLifecyclePortMessage) => void;
}): Pick<
  SessionStoreState,
  | 'stopAgentRun'
  | 'sendUserPrompt'
  | 'compactActiveSession'
  | 'updatePlanState'
  | 'resolvePermissionDecision'
  | 'handleExternalUserStop'
> {
  const {
    set,
    get,
    schedulePersist,
    updateMessageById,
    appendMessage,
    ensureSessionBoundToActiveTab,
    postLifecyclePortMessage
  } = params;

  return {
    stopAgentRun: (reasonText, options) => {
      const t = getT();
      if (activeAgentAbortController) {
        activeAgentAbortController.abort();
        activeAgentAbortController = null;
      }
      if (pendingPlanResolver) {
        const resolver = pendingPlanResolver;
        pendingPlanResolver = null;
        resolver({ decision: 'rejected', feedback: '用户已停止执行任务' });
      }
      if (pendingAgentPermissionResolver) {
        const resolver = pendingAgentPermissionResolver;
        pendingAgentPermissionResolver = null;
        resolver('deny');
      }

      const runningSessionId = get().runningSessionId;
      const tabId = get().runningTabId ?? get().activeTabInfo?.tabId ?? undefined;
      void sendRuntimeMessage({ type: 'USER_STOP_AGENT', tabId });
      void sendRuntimeMessage({ type: 'VISUAL_INDICATOR_STOP', tabId });
      if (runningSessionId) {
        postLifecyclePortMessage({
          type: 'SIDEPANEL_RUN_ENDED',
          sessionId: runningSessionId
        });
      }

      const wasRunning = get().agentRunning;
      set((state) => ({
        agentRunning: false,
        runningSessionId: null,
        runningTabId: null,
        agentStepInfo: null,
        sessions: runningSessionId
          ? state.sessions.map((sess) =>
              sess.id !== runningSessionId
                ? sess
                : {
                    ...sess,
                    messages: sess.messages.map((m) =>
                      m.role === 'assistant' && m.running
                        ? {
                            ...m,
                            running: false,
                            text:
                              m.text ||
                              (options?.useReasonAsMessageText && reasonText
                                ? reasonText
                                : t('runtime.session.taskStopped'))
                          }
                        : m
                    )
                  }
            )
          : state.sessions
      }));
      schedulePersist();

      if (reasonText && wasRunning) {
        get().showToast(reasonText);
      }
    },

    sendUserPrompt: async (rawText, options) => {
      const t = getT();
      const text = rawText.trim();
      if (!text) return false;
      if (get().agentRunning || get().runningSessionId !== null) {
        if (get().runningSessionId !== get().activeSessionId) {
          get().showToast(t('runtime.session.otherGroupRunning'));
        }
        return false;
      }

      const settings = useSettingsStore.getState();
      const matchedShortcut = findMatchedShortcutByInput(settings.shortcuts, text);
      const tabInfo = await get().refreshActiveTab();

      if (matchedShortcut) {
        const domainCheck = checkShortcutDomainMatch(
          matchedShortcut.shortcut,
          tabInfo.domain
        );
        if (!domainCheck.ok) {
          get().showToast(
            domainCheck.reason || t('runtime.session.shortcutDomainMismatch')
          );
          return false;
        }
        settings.incrementShortcutRunCount(matchedShortcut.shortcut.id);
      }

      let sessionId = get().activeSessionId;
      let existingSession = get().sessions.find((s) => s.id === sessionId);
      if (!existingSession || sessionId === DRAFT_SESSION_ID) {
        const createdId = `session-${Date.now().toString(36)}`;
        const created: ChatSession = {
          id: createdId,
          title: t('runtime.session.newChat'),
          updatedAt: Date.now(),
          messages: [],
          groupId: null,
          windowId: tabInfo.windowId ?? null,
          archived: false
        };
        set((s) => ({
          sessions: [created, ...s.sessions],
          activeSessionId: createdId
        }));
        sessionId = createdId;
        existingSession = created;
      }

      // 首次在组外发送消息或继续已归档会话时，为当前标签页建组并绑定
      let boundGroupId = existingSession.groupId ?? undefined;
      if (
        hasChromeRuntime() &&
        tabInfo.tabId !== null &&
        (existingSession.archived || !boundGroupId || !tabInfo.isExtensionGroup)
      ) {
        const gid = await ensureSessionBoundToActiveTab(sessionId, tabInfo);
        if (gid !== null) {
          boundGroupId = gid;
        }
      }

      const attachments = get().attachments;
      const now = Date.now();

      appendMessage(sessionId, {
        id: `msg-u-${now}`,
        role: 'user',
        text,
        createdAt: now,
        attachments: attachments.length > 0 ? [...attachments] : undefined
      });

      set((s) => ({
        attachments: [],
        sessions: s.sessions.map((sess) =>
          sess.id === sessionId && sess.messages.length <= 2
            ? { ...sess, title: text.slice(0, 22), archived: false }
            : sess
        )
      }));
      schedulePersist();

      // 用户消息入列并完成域名校验后立即通知编辑器清空输入，避免多轮推理期间文本框残留
      options?.onAccepted?.();

      const agentConfig = settings.agentConfig;

      const resolved = resolveProviderAndModel(
        settings.providers,
        agentConfig.roles.navigator
      );
      if (!resolved) {
        const guideId = `msg-guide-${Date.now()}`;
        appendMessage(sessionId, {
          id: guideId,
          role: 'assistant',
          text: t('runtime.session.modelUnavailableGuide'),
          createdAt: Date.now()
        });
        set((s) => ({
          credentialGuideMessageIds: [...s.credentialGuideMessageIds, guideId]
        }));
        return true;
      }

      const cred = checkProviderCredentials(resolved.provider);
      if (!cred.ok) {
        const guideId = `msg-guide-${Date.now()}`;
        appendMessage(sessionId, {
          id: guideId,
          role: 'assistant',
          text: t('runtime.session.credentialsGuide', {
            reason: cred.reason ?? t('runtime.session.credentialsNotReadyFallback')
          }),
          createdAt: Date.now()
        });
        set((s) => ({
          credentialGuideMessageIds: [...s.credentialGuideMessageIds, guideId]
        }));
        return true;
      }

      const targetTabId = tabInfo.tabId ?? undefined;
      const currentSession =
        get().sessions.find((s) => s.id === sessionId) ?? get().sessions[0];
      const baseLlmMessages = convertChatMessagesToLlmMessages(
        currentSession.messages,
        new Set(get().credentialGuideMessageIds)
      );
      const compiledShortcutPrompt = matchedShortcut
        ? buildHybridShortcutPrompt(matchedShortcut.shortcut, matchedShortcut.extraArgs)
        : null;
      const llmMessages =
        compiledShortcutPrompt && baseLlmMessages.length > 0
          ? baseLlmMessages.map((msg, idx) => {
              if (idx !== baseLlmMessages.length - 1 || msg.role !== 'user') {
                return msg;
              }
              const nonTextParts = msg.parts.filter((part) => part.type !== 'text');
              return {
                ...msg,
                parts: [
                  ...nonTextParts,
                  { type: 'text' as const, text: compiledShortcutPrompt }
                ]
              };
            })
          : baseLlmMessages;

      const controller = new AbortController();
      activeAgentAbortController = controller;
      const assistantMsgId = `msg-a-${Date.now()}`;
      const thinkingStartedAt = Date.now();
      const modelLabel = agentConfig.roles.navigator.modelId.trim() || 'OpenSide';

      set({
        agentRunning: true,
        runningSessionId: sessionId,
        runningTabId: targetTabId ?? null,
        agentStepInfo: {
          step: 1,
          maxSteps: agentConfig.maxSteps > 0 ? agentConfig.maxSteps : 0
        }
      });

      postLifecyclePortMessage({
        type: 'SIDEPANEL_RUN_STARTED',
        sessionId,
        tabIds: typeof targetTabId === 'number' ? [targetTabId] : [],
        groupId: boundGroupId
      });

      appendMessage(sessionId, {
        id: assistantMsgId,
        role: 'assistant',
        text: '',
        createdAt: Date.now(),
        running: true
      });
      await get().flushPersistence();

      void sendRuntimeMessage({
        type: 'VISUAL_INDICATOR_START',
        tabId: targetTabId,
        statusText: t('runtime.session.indicatorThinking', { model: modelLabel })
      });

      try {
        const toolsRes = await listEngineTools();
        const runResult = await runAgentLoop({
          agentConfig,
          providers: settings.providers,
          messages: llmMessages,
          tools: toolsRes.tools.length > 0 ? toolsRes.tools : undefined,
          promptContext: {
            activeTab: tabInfo,
            shortcuts: settings.shortcuts
          },
          sessionId,
          webConversationId: currentSession?.webBridgeConversationId,
          tabId: targetTabId,
          executeTool: (req) => executeEngineTool(req),
          onAllowDomain: async (domain) => {
            await useSettingsStore.getState().addAllowedDomain(domain);
            get().showToast(t('runtime.session.domainWhitelisted', { domain }));
          },
          signal: controller.signal,
          callbacks: buildAgentRunCallbacks({
            sessionId,
            assistantMsgId,
            targetTabId,
            modelLabel,
            thinkingStartedAt,
            signal: controller.signal,
            set,
            updateMessageById,
            onWebConversationId: (conversationId) => {
              const normalized = conversationId.trim();
              if (!normalized) return;
              set((state) => ({
                sessions: state.sessions.map((sess) =>
                  sess.id === sessionId
                    ? {
                        ...sess,
                        webBridgeConversationId: normalized,
                        updatedAt: Date.now()
                      }
                    : sess
                )
              }));
              schedulePersist();
            },
            onEphemeralTabCreated: (tabId) => {
              if (typeof tabId !== 'number' || !Number.isInteger(tabId) || tabId < 0) {
                return;
              }
              postLifecyclePortMessage({
                type: 'SIDEPANEL_TRACK_EPHEMERAL_TAB',
                sessionId,
                tabId
              });
            },
            onRegisterPlanResolver: (resolver) => {
              pendingPlanResolver = resolver;
            },
            onClearPlanResolver: (resolver) => {
              if (pendingPlanResolver === resolver) {
                pendingPlanResolver = null;
                resolver({ decision: 'rejected', feedback: '任务已中止' });
              }
            },
            onRegisterPermissionResolver: (resolver) => {
              pendingAgentPermissionResolver = resolver;
            },
            onClearPermissionResolver: (resolver) => {
              if (pendingAgentPermissionResolver === resolver) {
                pendingAgentPermissionResolver = null;
                resolver('deny');
              }
            }
          })
        });

        const elapsedSec = ((Date.now() - thinkingStartedAt) / 1000).toFixed(1);
        updateMessageById(sessionId, assistantMsgId, (msg) => {
          const nextThinking =
            msg.thinking && !/^\d+(\.\d+)?s$/.test(msg.thinking.durationLabel)
              ? { ...msg.thinking, durationLabel: `${elapsedSec}s` }
              : msg.thinking;

          if (!runResult.ok) {
            if (runResult.stopReason === 'aborted') {
              return {
                ...msg,
                running: false,
                thinking: nextThinking,
                text: msg.text || t('runtime.session.taskStopped')
              };
            }
            return {
              ...msg,
              running: false,
              thinking: nextThinking,
              text: msg.text
                ? t('runtime.session.executionInterrupted', {
                    prefix: msg.text,
                    error: runResult.error ?? t('runtime.session.unknownError')
                  })
                : t('runtime.session.executionFailed', {
                    error: runResult.error ?? t('runtime.session.checkConfigOrNetwork')
                  })
            };
          }

          return {
            ...msg,
            running: false,
            thinking: nextThinking,
            text: runResult.finalText || msg.text || t('runtime.session.taskCompleted')
          };
        });

        if (
          !runResult.ok &&
          runResult.stopReason === 'error' &&
          runResult.error &&
          /401|403|Key|凭证|credential|Token/i.test(runResult.error)
        ) {
          set((s) => ({
            credentialGuideMessageIds: [
              ...s.credentialGuideMessageIds,
              assistantMsgId
            ]
          }));
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        updateMessageById(sessionId, assistantMsgId, (msg) => ({
          ...msg,
          running: false,
          text: msg.text || t('runtime.session.executionException', { message })
        }));
      } finally {
        if (activeAgentAbortController === controller) {
          activeAgentAbortController = null;
        }
        pendingPlanResolver = null;
        pendingAgentPermissionResolver = null;
        postLifecyclePortMessage({ type: 'SIDEPANEL_RUN_ENDED', sessionId });
        set({
          agentRunning: false,
          runningSessionId: null,
          runningTabId: null,
          agentStepInfo: null
        });
        schedulePersist();
        void sendRuntimeMessage({
          type: 'VISUAL_INDICATOR_STOP',
          tabId: targetTabId
        });
      }
      return true;
    },

    compactActiveSession: async () => {
      const t = getT();
      if (get().compactingSession || get().agentRunning) return;
      const sessionId = get().activeSessionId;
      const currentSession = get().sessions.find((s) => s.id === sessionId);
      if (!currentSession || currentSession.messages.length === 0) {
        get().showToast(t('runtime.session.compactNoMessages'));
        return;
      }

      const settings = useSettingsStore.getState();
      const agentConfig = settings.agentConfig;
      const resolved = resolveProviderAndModel(
        settings.providers,
        agentConfig.roles.navigator
      );
      if (!resolved) {
        get().showToast(t('runtime.session.compactEnableModelFirst'));
        return;
      }
      const cred = checkProviderCredentials(resolved.provider);
      if (!cred.ok) {
        const guideId = `msg-compact-guide-${Date.now()}`;
        appendMessage(sessionId, {
          id: guideId,
          role: 'assistant',
          text: t('runtime.session.compactCredentialsGuide', {
            reason: cred.reason ?? t('runtime.session.compactCredentialsNotConfigured')
          }),
          createdAt: Date.now()
        });
        set((s) => ({
          credentialGuideMessageIds: [...s.credentialGuideMessageIds, guideId]
        }));
        return;
      }

      const llmMessages = convertChatMessagesToLlmMessages(
        currentSession.messages,
        new Set(get().credentialGuideMessageIds)
      );
      if (llmMessages.length === 0) {
        get().showToast(t('runtime.session.compactNoTextHistory'));
        return;
      }

      set({ compactingSession: true });
      try {
        const summary = await compactSessionHistory(
          llmMessages,
          resolved.provider,
          resolved.modelId
        );
        const now = Date.now();
        set((state) => ({
          sessions: state.sessions.map((sess) =>
            sess.id !== sessionId
              ? sess
              : {
                  ...sess,
                  updatedAt: now,
                  messages: [
                    {
                      id: `msg-compact-${now}`,
                      role: 'assistant',
                      text: t('runtime.session.compactSummaryPrefix', { summary }),
                      createdAt: now
                    }
                  ]
                }
          )
        }));
        schedulePersist();
        get().showToast(t('runtime.session.compactSuccess'));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        get().showToast(t('runtime.session.compactFailed', { message: msg }));
      } finally {
        set({ compactingSession: false });
      }
    },

    updatePlanState: (messageId, nextState) => {
      const t = getT();
      const sessionId = get().runningSessionId ?? get().activeSessionId;
      updateMessageById(sessionId, messageId, (msg) =>
        msg.plan
          ? {
              ...msg,
              plan: { ...msg.plan, state: nextState }
            }
          : msg
      );
      if (pendingPlanResolver) {
        const resolver = pendingPlanResolver;
        pendingPlanResolver = null;
        resolver({
          decision: nextState === 'approved' ? 'approved' : 'rejected',
          feedback:
            nextState === 'rejected' ? '用户要求调整或补充执行计划' : undefined
        });
      }
      if (nextState === 'approved') {
        get().showToast(t('runtime.session.planApprovedToast'));
      } else if (nextState === 'rejected') {
        get().showToast(t('runtime.session.planRejectedToast'));
      }
    },

    resolvePermissionDecision: (messageId, decision) => {
      const sessionId = get().runningSessionId ?? get().activeSessionId;
      updateMessageById(sessionId, messageId, (msg) =>
        msg.permissionRequest
          ? {
              ...msg,
              permissionRequest: {
                ...msg.permissionRequest,
                status: decision
              }
            }
          : msg
      );
      if (pendingAgentPermissionResolver) {
        const resolver = pendingAgentPermissionResolver;
        pendingAgentPermissionResolver = null;
        resolver(decision);
      }
    },

    handleExternalUserStop: () => {
      if (get().agentRunning) {
        get().stopAgentRun(getT()('runtime.session.abortedByFloatingStop'));
      }
    }
  };
}
