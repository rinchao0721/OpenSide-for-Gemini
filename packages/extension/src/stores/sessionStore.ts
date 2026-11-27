import { create } from 'zustand';
import {
  EXTENSION_GROUP_IDS_SESSION_KEY,
  type ActiveTabInfo,
  type ChatAttachment,
  type ChatMessage,
  type ChatSession,
  type LlmContentPart,
  type LlmMessage,
  type PermissionDecision,
  type PlanApprovalState,
  type RecordedWorkflowStep,
  type SidepanelLifecyclePortMessage,
  type WorkflowRecordingState
} from '@gemini-chrome/shared';
import { formatTabGroupTitle } from '../engine/tabGroupManager';
import {
  ensureTabGroupForActiveTab,
  executeEngineTool,
  exportSessionGif,
  getActiveTabInfo,
  getWorkflowRecordingStatus,
  hasChromeRuntime,
  listEngineTools,
  sendRuntimeMessage,
  startWorkflowRecording as startWorkflowRecordingRuntime,
  stopWorkflowRecording as stopWorkflowRecordingRuntime
} from '../lib/chrome';
import {
  buildHybridShortcutPrompt,
  checkShortcutDomainMatch,
  findMatchedShortcutByInput
} from '../lib/shortcutWorkflow';
import {
  checkProviderCredentials,
  compactSessionHistory,
  resolveProviderAndModel,
  runAgentLoop
} from '../llm';
import {
  loadPersistedSessions,
  PERSIST_DEBOUNCE_MS,
  savePersistedSessions
} from './sessionPersistence';
import { useSettingsStore } from './settingsStore';

export const DRAFT_SESSION_ID = 'session-draft';

function createInitialSessions(): ChatSession[] {
  return [
    {
      id: 'session-default',
      title: '新对话',
      updatedAt: Date.now(),
      messages: [],
      groupId: null,
      windowId: null,
      archived: false
    }
  ];
}

function getCurrentModelGroupTitle(): string {
  const settings = useSettingsStore.getState();
  const profile =
    settings.profiles.find((p) => p.id === settings.activeProfileId) ??
    settings.profiles[0];
  return formatTabGroupTitle(settings.providers, profile);
}

// 模块级运行时控制器，避免在 Zustand 状态中存放不可序列化对象
let activeAgentAbortController: AbortController | null = null;
let pendingPlanResolver:
  | ((res: { decision: 'approved' | 'rejected'; feedback?: string }) => void)
  | null = null;
let pendingAgentPermissionResolver: ((decision: PermissionDecision) => void) | null = null;
let lifecyclePortRef: chrome.runtime.Port | null = null;
let persistDebounceTimer: ReturnType<typeof setTimeout> | null = null;

export function setSidepanelLifecyclePort(port: chrome.runtime.Port | null): void {
  lifecyclePortRef = port;
}

function postLifecyclePortMessage(msg: SidepanelLifecyclePortMessage): void {
  if (!lifecyclePortRef) return;
  try {
    lifecyclePortRef.postMessage(msg);
  } catch {
    // 忽略端口已断开导致的发送异常
  }
}

function parseImageAttachmentPart(att: ChatAttachment): LlmContentPart {
  if (att.previewUrl) {
    const match = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/i.exec(
      att.previewUrl
    );
    if (match) {
      return {
        type: 'image',
        mimeType: match[1].toLowerCase() as 'image/png' | 'image/jpeg' | 'image/webp',
        dataBase64: match[2]
      };
    }
  }
  return {
    type: 'text',
    text: `[附带页面预览图: ${att.name}]`
  };
}

export function convertChatMessagesToLlmMessages(
  messages: ChatMessage[],
  excludedIds?: ReadonlySet<string>
): LlmMessage[] {
  const filtered = excludedIds
    ? messages.filter((m) => !excludedIds.has(m.id))
    : messages;

  const firstUserIdx = filtered.findIndex((m) => m.role === 'user');
  if (firstUserIdx === -1) return [];

  const result: LlmMessage[] = [];

  // 保留压缩摘要作为首条上下文，避免切片跳过前序 assistant 摘要消息
  const compactText = filtered
    .slice(0, firstUserIdx)
    .filter((m) => m.id.startsWith('msg-compact-'))
    .map((m) => m.text.trim())
    .filter(Boolean)
    .join('\n\n');

  if (compactText) {
    result.push({
      role: 'user',
      parts: [
        {
          type: 'text',
          text: `以下是先前对话的压缩摘要，请在此上下文基础上继续协助：\n${compactText}`
        }
      ]
    });
  }

  const sliced = filtered.slice(firstUserIdx);

  for (const msg of sliced) {
    const parts: LlmContentPart[] = [];
    if (msg.role === 'user' && msg.attachments && msg.attachments.length > 0) {
      for (const att of msg.attachments) {
        parts.push(parseImageAttachmentPart(att));
      }
    }

    let text = msg.text.trim();
    if (msg.role === 'assistant' && msg.codeBlock?.code) {
      const codeSnippet = `\`\`\`${msg.codeBlock.lang}\n${msg.codeBlock.code}\n\`\`\``;
      text = text ? `${text}\n\n${codeSnippet}` : codeSnippet;
    }

    if (text) {
      parts.push({ type: 'text', text });
    }

    if (parts.length === 0) continue;

    const last = result[result.length - 1];
    if (last && last.role === msg.role) {
      last.parts.push(...parts);
    } else {
      result.push({ role: msg.role, parts });
    }
  }

  return result;
}

function splitThinkingSteps(fullText: string): string[] {
  const lines = fullText
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.length > 0 ? lines : [fullText];
}

export interface AgentStepProgress {
  step: number;
  maxSteps: number;
}

export interface RecordedWorkflowDraft {
  steps: RecordedWorkflowStep[];
  compiledPrompt: string;
  suggestedTitle: string;
  suggestedCommand: string;
  domain?: string;
}

export interface SessionStoreState {
  sessions: ChatSession[];
  activeSessionId: string;
  hydrated: boolean;
  agentRunning: boolean;
  runningSessionId: string | null;
  runningTabId: number | null;
  agentStepInfo: AgentStepProgress | null;
  compactingSession: boolean;
  credentialGuideMessageIds: string[];
  activeTabInfo: ActiveTabInfo | null;
  attachments: ChatAttachment[];
  voiceListening: boolean;
  recordingWorkflow: boolean;
  workflowRecordingState: WorkflowRecordingState | null;
  pendingRecordedDraft: RecordedWorkflowDraft | null;
  pendingComposerPrefill: string | null;
  toastMessage: string | null;

  showToast: (msg: string) => void;
  hydrateSessions: (options?: { ensureGroupOnLoad?: boolean }) => Promise<void>;
  flushPersistence: () => Promise<void>;
  handlePanelTriggered: () => Promise<void>;
  handleTabChanged: () => Promise<void>;
  handleTabGroupRemoved: (groupId: number, sessionId?: string | null) => void;
  refreshActiveTab: () => Promise<ActiveTabInfo>;
  selectSession: (sessionId: string) => void;
  createNewSession: () => void;
  deleteSession: (sessionId: string) => void;
  capturePageAttachment: () => Promise<void>;
  removeAttachment: (attachmentId: string) => void;
  setVoiceListening: (active: boolean) => void;
  refreshWorkflowRecordingStatus: () => Promise<WorkflowRecordingState | null>;
  startWorkflowRecording: (tabId?: number) => Promise<{ ok: boolean; error?: string }>;
  stopWorkflowRecording: () => Promise<{
    ok: boolean;
    steps: RecordedWorkflowStep[];
    compiledPrompt: string;
    suggestedTitle: string;
    suggestedCommand: string;
    domain?: string;
    error?: string;
  }>;
  dismissRecordedDraft: () => void;
  setWorkflowRecordingState: (state: WorkflowRecordingState | null) => void;
  exportRecordedGif: (sessionId?: string) => Promise<boolean>;
  setPendingComposerPrefill: (text: string | null) => void;
  sendUserPrompt: (
    text: string,
    options?: { onAccepted?: () => void }
  ) => Promise<boolean>;
  stopAgentRun: (reasonText?: string) => void;
  compactActiveSession: () => Promise<void>;
  updatePlanState: (messageId: string, state: PlanApprovalState) => void;
  resolvePermissionDecision: (messageId: string, decision: PermissionDecision) => void;
  handleExternalUserStop: () => void;
}

let toastClearTimer: ReturnType<typeof setTimeout> | null = null;

async function validateBoundGroupsOnHydrate(
  sessions: ChatSession[]
): Promise<ChatSession[]> {
  if (typeof chrome === 'undefined' || !chrome.storage?.session) {
    return sessions;
  }

  let extensionGroupIds = new Set<number>();
  try {
    const data = await chrome.storage.session.get(EXTENSION_GROUP_IDS_SESSION_KEY);
    const raw = data?.[EXTENSION_GROUP_IDS_SESSION_KEY] as
      | { extensionGroupIds?: number[] }
      | undefined;
    if (Array.isArray(raw?.extensionGroupIds)) {
      extensionGroupIds = new Set(raw.extensionGroupIds);
    }
  } catch {
    extensionGroupIds = new Set();
  }

  let aliveGroupIds: Set<number> | null = null;
  if (chrome.tabGroups?.query) {
    try {
      const groups = await chrome.tabGroups.query({});
      aliveGroupIds = new Set(groups.map((g) => g.id));
    } catch {
      aliveGroupIds = null;
    }
  }

  return sessions.map((sess) => {
    if (sess.archived || sess.groupId === null || sess.groupId === undefined) {
      return sess;
    }
    const isExtGroup = extensionGroupIds.has(sess.groupId);
    const isAlive = aliveGroupIds === null ? true : aliveGroupIds.has(sess.groupId);
    if (!isExtGroup || !isAlive) {
      return {
        ...sess,
        archived: true,
        groupId: null
      };
    }
    return sess;
  });
}

export const useSessionStore = create<SessionStoreState>((set, get) => {
  const schedulePersist = () => {
    if (persistDebounceTimer) {
      clearTimeout(persistDebounceTimer);
    }
    persistDebounceTimer = setTimeout(() => {
      persistDebounceTimer = null;
      const { sessions, activeSessionId } = get();
      void savePersistedSessions(sessions, activeSessionId);
    }, PERSIST_DEBOUNCE_MS);
  };

  const updateMessageById = (
    sessionId: string,
    messageId: string,
    updater: (msg: ChatMessage) => ChatMessage,
    skipPersist = false
  ) => {
    set((state) => ({
      sessions: state.sessions.map((sess) =>
        sess.id !== sessionId
          ? sess
          : {
              ...sess,
              updatedAt: Date.now(),
              messages: sess.messages.map((m) => (m.id === messageId ? updater(m) : m))
            }
      )
    }));
    if (!skipPersist) {
      schedulePersist();
    }
  };

  const appendMessage = (sessionId: string, message: ChatMessage) => {
    set((state) => ({
      sessions: state.sessions.map((sess) =>
        sess.id !== sessionId
          ? sess
          : {
              ...sess,
              updatedAt: Date.now(),
              messages: [...sess.messages, message]
            }
      )
    }));
    schedulePersist();
  };

  const ensureSessionBoundToActiveTab = async (
    targetSessionId: string,
    tabInfo: ActiveTabInfo
  ): Promise<number | null> => {
    if (!hasChromeRuntime() || tabInfo.tabId === null) {
      return null;
    }
    const res = await ensureTabGroupForActiveTab(
      targetSessionId,
      getCurrentModelGroupTitle(),
      tabInfo.tabId
    );
    if (!res.ok || typeof res.groupId !== 'number') {
      return null;
    }
    set((state) => ({
      sessions: state.sessions.map((sess) =>
        sess.id === targetSessionId
          ? {
              ...sess,
              archived: false,
              groupId: res.groupId ?? null,
              windowId: res.windowId ?? tabInfo.windowId ?? null,
              updatedAt: Date.now()
            }
          : sess
      )
    }));
    schedulePersist();
    await get().refreshActiveTab();
    return res.groupId;
  };

  return {
    sessions: createInitialSessions(),
    activeSessionId: 'session-default',
    hydrated: false,
    agentRunning: false,
    runningSessionId: null,
    runningTabId: null,
    agentStepInfo: null,
    compactingSession: false,
    credentialGuideMessageIds: [],
    activeTabInfo: null,
    attachments: [],
    voiceListening: false,
    recordingWorkflow: false,
    workflowRecordingState: null,
    pendingRecordedDraft: null,
    pendingComposerPrefill: null,
    toastMessage: null,

    showToast: (msg) => {
      set({ toastMessage: msg });
      if (toastClearTimer) clearTimeout(toastClearTimer);
      toastClearTimer = setTimeout(() => {
        set({ toastMessage: null });
      }, 2400);
    },

    flushPersistence: async () => {
      if (persistDebounceTimer) {
        clearTimeout(persistDebounceTimer);
        persistDebounceTimer = null;
      }
      const { sessions, activeSessionId } = get();
      await savePersistedSessions(sessions, activeSessionId);
    },

    hydrateSessions: async (options) => {
      const loaded = await loadPersistedSessions();
      if (loaded && loaded.sessions.length > 0) {
        const validated = await validateBoundGroupsOnHydrate(loaded.sessions);
        const preferredActive =
          loaded.activeSessionId &&
          validated.some((s) => s.id === loaded.activeSessionId)
            ? loaded.activeSessionId
            : validated[0].id;
        set({
          sessions: validated,
          activeSessionId: preferredActive,
          hydrated: true
        });
        void savePersistedSessions(validated, preferredActive);
      } else {
        set({ hydrated: true });
      }

      if (options?.ensureGroupOnLoad) {
        await get().handlePanelTriggered();
      }
    },

    handlePanelTriggered: async () => {
      const tabInfo = await get().refreshActiveTab();
      if (tabInfo.tabId === null) return;

      if (tabInfo.isExtensionGroup) {
        const matched = get().sessions.find(
          (s) =>
            !s.archived &&
            ((tabInfo.boundSessionId && s.id === tabInfo.boundSessionId) ||
              (typeof tabInfo.groupId === 'number' && s.groupId === tabInfo.groupId))
        );
        if (matched) {
          set({ activeSessionId: matched.id });
          return;
        }
      }

      // 未分组或用户自建组标签页：立即新建扩展组并创建/复用空白会话与之绑定
      const emptyDefault = get().sessions.find(
        (s) =>
          s.id === 'session-default' &&
          s.messages.length === 0 &&
          !s.archived &&
          s.groupId == null
      );
      const targetId = emptyDefault?.id ?? `session-${Date.now().toString(36)}`;
      if (!emptyDefault) {
        const newSession: ChatSession = {
          id: targetId,
          title: '新对话',
          updatedAt: Date.now(),
          messages: [],
          groupId: null,
          windowId: tabInfo.windowId ?? null,
          archived: false
        };
        set((s) => ({
          sessions: [newSession, ...s.sessions],
          activeSessionId: targetId
        }));
      } else {
        set({ activeSessionId: targetId });
      }

      await ensureSessionBoundToActiveTab(targetId, tabInfo);
    },

    handleTabChanged: async () => {
      const tabInfo = await get().refreshActiveTab();
      if (tabInfo.isExtensionGroup) {
        const matched = get().sessions.find(
          (s) =>
            !s.archived &&
            ((tabInfo.boundSessionId && s.id === tabInfo.boundSessionId) ||
              (typeof tabInfo.groupId === 'number' && s.groupId === tabInfo.groupId))
        );
        if (matched) {
          set({ activeSessionId: matched.id });
          return;
        }
      }

      // 切换到扩展组外标签页：显示新会话引导，暂不建组
      set({ activeSessionId: DRAFT_SESSION_ID });
    },

    handleTabGroupRemoved: (groupId, sessionId) => {
      const state = get();
      const matchedIds = state.sessions
        .filter(
          (s) =>
            s.groupId === groupId || (Boolean(sessionId) && s.id === sessionId)
        )
        .map((s) => s.id);
      if (matchedIds.length === 0) return;

      if (state.runningSessionId && matchedIds.includes(state.runningSessionId)) {
        get().stopAgentRun('标签组已关闭，当前任务已中止');
      }

      set((s) => ({
        sessions: s.sessions.map((sess) =>
          matchedIds.includes(sess.id)
            ? { ...sess, archived: true, groupId: null, updatedAt: Date.now() }
            : sess
        ),
        activeSessionId: matchedIds.includes(s.activeSessionId)
          ? DRAFT_SESSION_ID
          : s.activeSessionId
      }));
      schedulePersist();
    },

    refreshActiveTab: async () => {
      const info = await getActiveTabInfo();
      set({ activeTabInfo: info });
      return info;
    },

    selectSession: (sessionId) => {
      // 运行中切换查看其它会话不得中止原任务，仅切换视图
      set({ activeSessionId: sessionId });
    },

    createNewSession: () => {
      const newId = `session-${Date.now().toString(36)}`;
      const newSession: ChatSession = {
        id: newId,
        title: '新对话',
        updatedAt: Date.now(),
        messages: [],
        groupId: null,
        windowId: null,
        archived: false
      };
      set((s) => ({
        sessions: [newSession, ...s.sessions],
        activeSessionId: newId
      }));
      schedulePersist();
    },

    deleteSession: (sessionId) => {
      if (get().runningSessionId === sessionId) {
        get().stopAgentRun('已删除当前会话，推理任务已中止');
      }
      set((s) => {
        const remaining = s.sessions.filter((sess) => sess.id !== sessionId);
        const nextSessions =
          remaining.length > 0 ? remaining : createInitialSessions();
        const nextActive =
          s.activeSessionId === sessionId
            ? nextSessions[0].id
            : s.activeSessionId;
        return {
          sessions: nextSessions,
          activeSessionId: nextActive
        };
      });
      schedulePersist();
    },

    capturePageAttachment: async () => {
      const tabInfo = await get().refreshActiveTab();
      if (!hasChromeRuntime() || !tabInfo.injectable) {
        get().showToast('当前页面受限或暂不支持截屏，无法附加截图');
        return;
      }

      const res = await executeEngineTool({
        toolName: 'computer',
        input: { action: 'screenshot' },
        sessionId: get().activeSessionId,
        tabId: tabInfo.tabId ?? undefined,
        skipPermissionCheck: true
      });
      if (res.ok && res.imageBase64) {
        const mime = res.imageMimeType ?? 'image/png';
        const id = `att-${Date.now().toString(36)}`;
        set((s) => ({
          attachments: [
            ...s.attachments,
            {
              id,
              name: `${tabInfo.domain || 'page'}-${s.attachments.length + 1}.png`,
              previewUrl: `data:${mime};base64,${res.imageBase64}`
            }
          ]
        }));
        get().showToast('已捕获当前标签页真实截图');
        return;
      }

      get().showToast(res.error || '当前页面受限或暂不支持截屏，无法附加截图');
    },

    removeAttachment: (attachmentId) => {
      set((s) => ({
        attachments: s.attachments.filter((item) => item.id !== attachmentId)
      }));
    },

    setVoiceListening: (active) => {
      set({ voiceListening: active });
    },

    setWorkflowRecordingState: (state) => {
      set({
        workflowRecordingState: state,
        recordingWorkflow: Boolean(state?.recording)
      });
    },

    refreshWorkflowRecordingStatus: async () => {
      const res = await getWorkflowRecordingStatus();
      if (res.ok && res.state) {
        set({
          workflowRecordingState: res.state,
          recordingWorkflow: res.state.recording
        });
        return res.state;
      }
      return null;
    },

    startWorkflowRecording: async (tabId) => {
      const targetTabId = tabId ?? get().activeTabInfo?.tabId ?? undefined;
      const res = await startWorkflowRecordingRuntime(targetTabId);
      if (res.ok) {
        const nextState: WorkflowRecordingState = res.state ?? {
          recording: true,
          tabId: targetTabId ?? null,
          startedAt: Date.now(),
          stepCount: 0,
          steps: []
        };
        set({
          workflowRecordingState: nextState,
          recordingWorkflow: true,
          pendingRecordedDraft: null
        });
        get().showToast('已开始录制页面操作流程');
        return { ok: true };
      }
      const errMsg = res.error || '无法启动操作录制';
      get().showToast(errMsg);
      return { ok: false, error: errMsg };
    },

    stopWorkflowRecording: async () => {
      const res = await stopWorkflowRecordingRuntime();
      const stoppedState: WorkflowRecordingState = {
        recording: false,
        tabId: null,
        startedAt: null,
        domain: res.domain,
        stepCount: res.steps.length,
        steps: res.steps
      };
      set({
        workflowRecordingState: stoppedState,
        recordingWorkflow: false
      });

      if (!res.ok) {
        get().showToast(res.error || '停止操作录制失败');
        return res;
      }

      if (res.steps.length > 0) {
        set({
          pendingRecordedDraft: {
            steps: res.steps,
            compiledPrompt: res.compiledPrompt,
            suggestedTitle: res.suggestedTitle,
            suggestedCommand: res.suggestedCommand,
            domain: res.domain
          }
        });
      } else {
        set({ pendingRecordedDraft: null });
        get().showToast('已停止录制，未捕获到可保存的操作步骤');
      }
      return res;
    },

    dismissRecordedDraft: () => {
      set({ pendingRecordedDraft: null });
    },

    exportRecordedGif: async (sessionId) => {
      const res = await exportSessionGif(sessionId ?? get().activeSessionId);
      if (res.ok) {
        get().showToast('已生成操作回放 GIF 并在新标签页打开');
        return true;
      }
      get().showToast(
        res.error || '暂无可导出的录制帧，请先执行操作或使用 GIF 工具录制帧'
      );
      return false;
    },

    setPendingComposerPrefill: (text) => {
      set({ pendingComposerPrefill: text });
    },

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
          callbacks: {
            onStepChange: (step, maxSteps) => {
              set({ agentStepInfo: { step, maxSteps } });
              void sendRuntimeMessage({
                type: 'VISUAL_INDICATOR_STATE',
                tabId: targetTabId,
                phase: 'working',
                statusText: `Gemini 正在执行 (${step}/${maxSteps})`
              });
            },
            onThinkingDelta: (_delta, fullText) => {
              updateMessageById(
                sessionId,
                assistantMsgId,
                (msg) => ({
                  ...msg,
                  thinking: {
                    durationLabel: '思考中...',
                    steps: splitThinkingSteps(fullText)
                  }
                }),
                true
              );
            },
            onTextDelta: (_delta, fullText) => {
              const elapsedSec = ((Date.now() - thinkingStartedAt) / 1000).toFixed(1);
              updateMessageById(
                sessionId,
                assistantMsgId,
                (msg) => ({
                  ...msg,
                  text: fullText,
                  thinking:
                    msg.thinking && msg.thinking.durationLabel === '思考中...'
                      ? { ...msg.thinking, durationLabel: `${elapsedSec}s` }
                      : msg.thinking
                }),
                true
              );
            },
            onPlanUpdate: (steps, state) => {
              updateMessageById(sessionId, assistantMsgId, (msg) => ({
                ...msg,
                plan: { steps, state }
              }));
            },
            onPlanApproval: async (steps) => {
              updateMessageById(sessionId, assistantMsgId, (msg) => ({
                ...msg,
                plan: { steps, state: 'pending' }
              }));
              void sendRuntimeMessage({
                type: 'VISUAL_INDICATOR_STATE',
                tabId: targetTabId,
                phase: 'waiting_permission',
                statusText: '等待批准执行计划'
              });

              const decisionResult = await new Promise<{
                decision: 'approved' | 'rejected';
                feedback?: string;
              }>((resolve) => {
                pendingPlanResolver = resolve;
                controller.signal.addEventListener(
                  'abort',
                  () => {
                    if (pendingPlanResolver === resolve) {
                      pendingPlanResolver = null;
                      resolve({ decision: 'rejected', feedback: '任务已中止' });
                    }
                  },
                  { once: true }
                );
              });

              if (!controller.signal.aborted) {
                void sendRuntimeMessage({
                  type: 'VISUAL_INDICATOR_STATE',
                  tabId: targetTabId,
                  phase: 'working',
                  statusText: 'Gemini 正在操作此页面'
                });
              }
              return decisionResult;
            },
            onToolCallStart: (record) => {
              updateMessageById(sessionId, assistantMsgId, (msg) => {
                const existing = msg.toolCalls ?? [];
                if (existing.some((t) => t.id === record.id)) return msg;
                return {
                  ...msg,
                  toolCalls: [...existing, record]
                };
              });
            },
            onToolCallUpdate: (record) => {
              updateMessageById(sessionId, assistantMsgId, (msg) => {
                const existing = msg.toolCalls ?? [];
                const exists = existing.some((t) => t.id === record.id);
                return {
                  ...msg,
                  toolCalls: exists
                    ? existing.map((t) => (t.id === record.id ? record : t))
                    : [...existing, record]
                };
              });
            },
            onPermissionRequest: async (request) => {
              updateMessageById(sessionId, assistantMsgId, (msg) => ({
                ...msg,
                permissionRequest: { ...request, status: 'pending' }
              }));
              void sendRuntimeMessage({
                type: 'VISUAL_INDICATOR_STATE',
                tabId: targetTabId,
                phase: 'waiting_permission',
                statusText: '等待您的确认'
              });

              const decision = await new Promise<PermissionDecision>((resolve) => {
                pendingAgentPermissionResolver = resolve;
                controller.signal.addEventListener(
                  'abort',
                  () => {
                    if (pendingAgentPermissionResolver === resolve) {
                      pendingAgentPermissionResolver = null;
                      resolve('deny');
                    }
                  },
                  { once: true }
                );
              });

              if (!controller.signal.aborted) {
                void sendRuntimeMessage({
                  type: 'VISUAL_INDICATOR_STATE',
                  tabId: targetTabId,
                  phase: 'working',
                  statusText: 'Gemini 正在操作此页面'
                });
              }
              return decision;
            }
          }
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
});
