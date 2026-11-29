import { create } from 'zustand';
import type {
  ActiveTabInfo,
  ChatMessage,
  ChatSession,
  SidepanelLifecyclePortMessage
} from '@gemini-chrome/shared';
import { getT } from '../i18n/runtimeLocale';
import { getActiveTabInfo } from '../lib/chrome';
import { createAgentExecutionActions } from './session/agentExecutionActions';
import {
  bindSessionToActiveTab,
  validateBoundGroupsOnHydrate
} from './session/sessionGroupHelpers';
import {
  convertChatMessagesToLlmMessages,
  createInitialSessions
} from './session/sessionMessageUtils';
import {
  DRAFT_SESSION_ID,
  type AgentStepProgress,
  type RecordedWorkflowDraft,
  type SessionStoreState
} from './session/sessionTypes';
import { createWorkflowAndMediaActions } from './session/workflowAndMediaActions';
import {
  loadPersistedSessions,
  PERSIST_DEBOUNCE_MS,
  savePersistedSessions
} from './sessionPersistence';

export {
  convertChatMessagesToLlmMessages,
  DRAFT_SESSION_ID,
  type AgentStepProgress,
  type RecordedWorkflowDraft,
  type SessionStoreState
};

let lifecyclePortRef: chrome.runtime.Port | null = null;
// 面板加载与点击图标的消息几乎同时触发，合并为一次，避免各建一个会话导致重复建组
let panelTriggerInFlight: Promise<void> | null = null;
let persistDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let toastClearTimer: ReturnType<typeof setTimeout> | null = null;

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

  const runPanelTriggered = async (): Promise<void> => {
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
        title: getT()('runtime.session.newChat'),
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

  const ensureSessionBoundToActiveTab = (
    targetSessionId: string,
    tabInfo: ActiveTabInfo
  ): Promise<number | null> =>
    bindSessionToActiveTab({
      targetSessionId,
      tabInfo,
      set,
      get,
      schedulePersist
    });

  const isSessionRunning = (targetSessionId: string): boolean => {
    const state = get();
    if (!state.agentRunning) return false;
    return state.runningSessionId === null || state.runningSessionId === targetSessionId;
  };

  const releaseIdleSessionEphemeralTabs = (targetSessionId?: string | null): void => {
    if (!targetSessionId || targetSessionId === DRAFT_SESSION_ID) return;
    if (isSessionRunning(targetSessionId)) return;
    postLifecyclePortMessage({
      type: 'SIDEPANEL_RELEASE_EPHEMERAL_TAB',
      sessionId: targetSessionId
    });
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

    handlePanelTriggered: () => {
      if (!panelTriggerInFlight) {
        panelTriggerInFlight = runPanelTriggered().finally(() => {
          panelTriggerInFlight = null;
        });
      }
      return panelTriggerInFlight;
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
        get().stopAgentRun(getT()('runtime.session.abortedByGroupClose'), {
          useReasonAsMessageText: true
        });
      }

      for (const matchedId of matchedIds) {
        if (matchedId !== DRAFT_SESSION_ID) {
          postLifecyclePortMessage({
            type: 'SIDEPANEL_RELEASE_EPHEMERAL_TAB',
            sessionId: matchedId
          });
        }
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
      const prevSessionId = get().activeSessionId;
      if (prevSessionId && prevSessionId !== sessionId) {
        releaseIdleSessionEphemeralTabs(prevSessionId);
      }
      // 运行中切换查看其它会话不得中止原任务，仅切换视图
      set({ activeSessionId: sessionId });
    },

    createNewSession: () => {
      const prevSessionId = get().activeSessionId;
      releaseIdleSessionEphemeralTabs(prevSessionId);
      const newId = `session-${Date.now().toString(36)}`;
      const newSession: ChatSession = {
        id: newId,
        title: getT()('runtime.session.newChat'),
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
        get().stopAgentRun(getT()('runtime.session.abortedBySessionDelete'));
      }
      if (sessionId && sessionId !== DRAFT_SESSION_ID) {
        postLifecyclePortMessage({
          type: 'SIDEPANEL_RELEASE_EPHEMERAL_TAB',
          sessionId
        });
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

    setPendingComposerPrefill: (text) => {
      set({ pendingComposerPrefill: text });
    },

    ...createWorkflowAndMediaActions(set, get),
    ...createAgentExecutionActions({
      set,
      get,
      schedulePersist,
      updateMessageById,
      appendMessage,
      ensureSessionBoundToActiveTab,
      postLifecyclePortMessage
    })
  };
});
