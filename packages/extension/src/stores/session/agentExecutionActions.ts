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
    stopAgentRun: (reasonText) => {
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
                              (reasonText && reasonText.includes('关闭')
                                ? reasonText
                                : '任务已停止。')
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
      const text = rawText.trim();
      if (!text) return false;
      if (get().agentRunning || get().runningSessionId !== null) {
        if (get().runningSessionId !== get().activeSessionId) {
          get().showToast('另一个标签组的任务正在运行，可先停止后再发起');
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
          get().showToast(domainCheck.reason || '当前站点与该快捷指令绑定域名不匹配');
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
          title: '新对话',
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

      const profile =
        settings.profiles.find((p) => p.id === settings.activeProfileId) ??
        settings.profiles[0];

      const resolved = resolveProviderAndModel(
        settings.providers,
        profile.roles.navigator
      );
      if (!resolved) {
        const guideId = `msg-guide-${Date.now()}`;
        appendMessage(sessionId, {
          id: guideId,
          role: 'assistant',
          text: `当前方案「${profile.name}」绑定的模型尚未启用或不可用。\n请在配置中心启用对应服务商与模型后再发起对话。`,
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
          text: `${cred.reason ?? '服务商凭证未就绪'}。\n请先在配置中心填写有效 API Key 或代理地址后重试。`,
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

      set({
        agentRunning: true,
        runningSessionId: sessionId,
        runningTabId: targetTabId ?? null,
        agentStepInfo: { step: 1, maxSteps: profile.maxSteps }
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
        statusText: 'Gemini 正在思考与规划'
      });

      try {
        const toolsRes = await listEngineTools();
        const runResult = await runAgentLoop({
          profile,
          providers: settings.providers,
          messages: llmMessages,
          tools: toolsRes.tools.length > 0 ? toolsRes.tools : undefined,
          promptContext: {
            activeTab: tabInfo,
            shortcuts: settings.shortcuts
          },
          sessionId,
          tabId: targetTabId,
          executeTool: (req) => executeEngineTool(req),
          onAllowDomain: async (domain) => {
            await useSettingsStore.getState().addAllowedDomain(domain);
            get().showToast(`已将 ${domain} 写入站点白名单`);
          },
          signal: controller.signal,
          callbacks: buildAgentRunCallbacks({
            sessionId,
            assistantMsgId,
            targetTabId,
            thinkingStartedAt,
            signal: controller.signal,
            set,
            updateMessageById,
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
            msg.thinking && msg.thinking.durationLabel === '思考中...'
              ? { ...msg.thinking, durationLabel: `${elapsedSec}s` }
              : msg.thinking;

          if (!runResult.ok) {
            if (runResult.stopReason === 'aborted') {
              return {
                ...msg,
                running: false,
                thinking: nextThinking,
                text: msg.text || '任务已停止。'
              };
            }
            return {
              ...msg,
              running: false,
              thinking: nextThinking,
              text: msg.text
                ? `${msg.text}\n\n执行中断：${runResult.error ?? '未知错误'}`
                : `执行失败：${runResult.error ?? '请检查模型服务配置或网络连通性。'}`
            };
          }

          return {
            ...msg,
            running: false,
            thinking: nextThinking,
            text: runResult.finalText || msg.text || '任务已执行完成。'
          };
        });

        if (
          !runResult.ok &&
          runResult.stopReason === 'error' &&
          runResult.error &&
          /401|403|Key|凭证|Token/i.test(runResult.error)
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
          text: msg.text || `推理过程中发生异常：${message}`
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
      if (get().compactingSession || get().agentRunning) return;
      const sessionId = get().activeSessionId;
      const currentSession = get().sessions.find((s) => s.id === sessionId);
      if (!currentSession || currentSession.messages.length === 0) {
        get().showToast('当前会话暂无可压缩的消息');
        return;
      }

      const settings = useSettingsStore.getState();
      const profile =
        settings.profiles.find((p) => p.id === settings.activeProfileId) ??
        settings.profiles[0];
      const resolved = resolveProviderAndModel(
        settings.providers,
        profile.roles.navigator
      );
      if (!resolved) {
        get().showToast('请先在配置中心启用主模型');
        return;
      }
      const cred = checkProviderCredentials(resolved.provider);
      if (!cred.ok) {
        const guideId = `msg-compact-guide-${Date.now()}`;
        appendMessage(sessionId, {
          id: guideId,
          role: 'assistant',
          text: `无法压缩对话历史：${cred.reason ?? '服务商凭证未配置'}。\n请前往配置中心完成配置后重试。`,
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
        get().showToast('当前会话暂无有效文本历史');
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
                      text: `【会话上下文已压缩摘要】\n${summary}`,
                      createdAt: now
                    }
                  ]
                }
          )
        }));
        schedulePersist();
        get().showToast('会话上下文已压缩为精炼摘要');
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        get().showToast(`压缩摘要失败：${msg}`);
      } finally {
        set({ compactingSession: false });
      }
    },

    updatePlanState: (messageId, nextState) => {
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
        get().showToast('已批准执行计划');
      } else if (nextState === 'rejected') {
        get().showToast('请在下方输入对计划的调整要求');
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
        get().stopAgentRun('已通过网页悬浮停止按钮中止当前推理');
      }
    }
  };
}
