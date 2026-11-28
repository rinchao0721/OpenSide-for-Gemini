import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EXTENSION_GROUP_IDS_SESSION_KEY,
  SESSIONS_STORAGE_KEY,
  type ChatSession
} from '@gemini-chrome/shared';
import { getT } from '../../i18n';
import * as chromeLib from '../../lib/chrome';
import * as llmModule from '../../llm';
import {
  MAX_MESSAGES_PER_SESSION,
  MAX_PERSISTED_SESSIONS,
  getAttachmentPreviewOmittedPlaceholder,
  getInterruptedByCloseNote,
  getScreenshotOmittedPlaceholder,
  loadPersistedSessions,
  prepareSessionsForStorage,
  savePersistedSessions
} from '../sessionPersistence';
import { DRAFT_SESSION_ID, useSessionStore } from '../sessionStore';

function resetSessionStore() {
  useSessionStore.setState({
    sessions: [
      {
        id: 'session-default',
        title: '新对话',
        updatedAt: Date.now(),
        messages: [],
        groupId: null,
        windowId: null,
        archived: false
      }
    ],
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
    toastMessage: null
  });
}

describe('sessionStore 纯净会话、持久化与标签组绑定', () => {
  beforeEach(() => {
    resetSessionStore();
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('面板加载与点击图标并发触发时只新建一个会话并只建一次组', async () => {
    useSessionStore.setState((state) => ({
      sessions: state.sessions.map((sess) => ({ ...sess, groupId: 3 }))
    }));
    vi.spyOn(chromeLib, 'hasChromeRuntime').mockReturnValue(true);
    vi.spyOn(chromeLib, 'getActiveTabInfo').mockResolvedValue({
      tabId: 42,
      windowId: 1,
      url: 'https://example.com',
      domain: 'example.com',
      title: '示例',
      injectable: true,
      groupId: -1,
      isExtensionGroup: false,
      boundSessionId: null
    });
    const ensureSpy = vi
      .spyOn(chromeLib, 'ensureTabGroupForActiveTab')
      .mockResolvedValue({ ok: true, groupId: 9, windowId: 1, reused: false });

    const before = useSessionStore.getState().sessions.length;
    await Promise.all([
      useSessionStore.getState().handlePanelTriggered(),
      useSessionStore.getState().handlePanelTriggered()
    ]);

    expect(ensureSpy).toHaveBeenCalledTimes(1);
    expect(useSessionStore.getState().sessions.length).toBe(before + 1);
  });

  it('初始默认会话与 createNewSession 均返回空白消息列表', () => {
    const initial = useSessionStore.getState();
    expect(initial.sessions).toHaveLength(1);
    expect(initial.sessions[0].id).toBe('session-default');
    expect(initial.sessions[0].messages).toEqual([]);

    initial.createNewSession();
    const afterCreate = useSessionStore.getState();
    const active = afterCreate.sessions.find(
      (s) => s.id === afterCreate.activeSessionId
    );
    expect(active).toBeDefined();
    expect(active?.messages).toEqual([]);
  });

  it('capturePageAttachment 在受限页面或非扩展环境不应注入假截图', async () => {
    vi.spyOn(chromeLib, 'getActiveTabInfo').mockResolvedValue({
      tabId: 1,
      url: 'chrome://settings',
      domain: 'settings',
      title: '设置',
      injectable: false
    });

    await useSessionStore.getState().capturePageAttachment();
    const state = useSessionStore.getState();
    expect(state.attachments).toEqual([]);
    expect(state.toastMessage).toBe(getT()('runtime.session.screenshotRestricted'));
  });

  it('持久化应剥离截图与附件 data URL、限制 50 会话与 200 消息', () => {
    const manySessions: ChatSession[] = Array.from({ length: 60 }, (_, idx) => ({
      id: `sess-${idx}`,
      title: `会话 ${idx}`,
      updatedAt: 1000 + idx,
      messages: Array.from({ length: idx === 59 ? 250 : 1 }, (__, mIdx) => ({
        id: `m-${idx}-${mIdx}`,
        role: mIdx % 2 === 0 ? 'user' : 'assistant',
        text: `msg-${mIdx}`,
        createdAt: mIdx,
        attachments:
          mIdx === 249
            ? [{ id: 'a1', name: 'snap.png', previewUrl: 'data:image/png;base64,AAAA' }]
            : undefined,
        toolCalls:
          mIdx === 249
            ? [
                {
                  id: 'tc-1',
                  toolName: 'computer',
                  label: '截屏',
                  summary: 'ok',
                  status: 'success',
                  screenshotDataUrl: 'data:image/png;base64,BBBB'
                }
              ]
            : undefined
      }))
    }));

    const prepared = prepareSessionsForStorage(manySessions);
    expect(prepared).toHaveLength(MAX_PERSISTED_SESSIONS);
    expect(prepared[0].id).toBe('sess-59');
    expect(prepared[0].messages).toHaveLength(MAX_MESSAGES_PER_SESSION);

    const lastMsg = prepared[0].messages[prepared[0].messages.length - 1];
    expect(lastMsg.attachments?.[0].previewUrl).toBe(
      getAttachmentPreviewOmittedPlaceholder()
    );
    expect(lastMsg.toolCalls?.[0].screenshotDataUrl).toBe(
      getScreenshotOmittedPlaceholder()
    );
  });

  it('持久化写入支持 500ms 防抖并在配额错误时淘汰最旧会话重试', async () => {
    vi.useFakeTimers();
    const storageMap: Record<string, unknown> = {};
    let attempt = 0;
    const setMock = vi.fn(async (items: Record<string, unknown>) => {
      attempt++;
      if (attempt === 1) {
        throw new Error('QUOTA_BYTES quota exceeded');
      }
      Object.assign(storageMap, items);
    });

    vi.stubGlobal('chrome', {
      runtime: { id: 'ext-id' },
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: storageMap[key] })),
          set: setMock
        }
      }
    });

    const sessions: ChatSession[] = [
      { id: 'new-sess', title: '新', updatedAt: 200, messages: [] },
      { id: 'old-sess', title: '旧', updatedAt: 100, messages: [] }
    ];
    await savePersistedSessions(sessions, 'new-sess');
    expect(setMock).toHaveBeenCalledTimes(2);
    const saved = storageMap[SESSIONS_STORAGE_KEY] as { sessions: ChatSession[] };
    expect(saved.sessions.map((s) => s.id)).toEqual(['new-sess']);

    // 防抖测试：连续创建会话仅触发一次写入
    setMock.mockClear();
    setMock.mockImplementation(async (items: Record<string, unknown>) => {
      Object.assign(storageMap, items);
    });
    useSessionStore.getState().createNewSession();
    useSessionStore.getState().createNewSession();
    expect(setMock).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(500);
    expect(setMock).toHaveBeenCalledTimes(1);
  });

  it('恢复持久化会话时将运行中助手消息标注中断并归档失效 groupId', async () => {
    const persistedPayload = {
      version: 1,
      activeSessionId: 'sess-stale',
      sessions: [
        {
          id: 'sess-stale',
          title: '旧窗口会话',
          updatedAt: 2000,
          groupId: 888,
          archived: false,
          messages: [
            { id: 'u1', role: 'user', text: 'hi', createdAt: 1 },
            { id: 'a1', role: 'assistant', text: '正在执行', createdAt: 2, running: true }
          ]
        },
        {
          id: 'sess-alive',
          title: '当前组会话',
          updatedAt: 1500,
          groupId: 300,
          archived: false,
          messages: []
        }
      ]
    };

    vi.stubGlobal('chrome', {
      runtime: { id: 'ext-id' },
      storage: {
        local: {
          get: vi.fn(async () => ({ [SESSIONS_STORAGE_KEY]: persistedPayload })),
          set: vi.fn(async () => {})
        },
        session: {
          get: vi.fn(async () => ({
            [EXTENSION_GROUP_IDS_SESSION_KEY]: { extensionGroupIds: [300] }
          }))
        }
      },
      tabGroups: {
        query: vi.fn(async () => [{ id: 300 }])
      }
    });

    const loaded = await loadPersistedSessions();
    expect(loaded?.sessions[0].messages[1].running).toBe(false);
    expect(loaded?.sessions[0].messages[1].text).toContain(getInterruptedByCloseNote());

    await useSessionStore.getState().hydrateSessions({ ensureGroupOnLoad: false });
    const sessions = useSessionStore.getState().sessions;
    const stale = sessions.find((s) => s.id === 'sess-stale');
    const alive = sessions.find((s) => s.id === 'sess-alive');
    expect(stale?.archived).toBe(true);
    expect(stale?.groupId).toBeNull();
    expect(alive?.archived).toBe(false);
    expect(alive?.groupId).toBe(300);
  });

  it('组移除时将绑定会话归档并中止正在运行的任务', async () => {
    const stopSpy = vi.spyOn(useSessionStore.getState(), 'stopAgentRun');
    useSessionStore.setState({
      sessions: [
        {
          id: 'sess-g1',
          title: '组1会话',
          updatedAt: 1000,
          messages: [],
          groupId: 501,
          archived: false
        }
      ],
      activeSessionId: 'sess-g1',
      agentRunning: true,
      runningSessionId: 'sess-g1',
      runningTabId: 10
    });

    useSessionStore.getState().handleTabGroupRemoved(501, 'sess-g1');
    expect(stopSpy).toHaveBeenCalledTimes(1);

    const state = useSessionStore.getState();
    expect(state.sessions[0].archived).toBe(true);
    expect(state.sessions[0].groupId).toBeNull();
    expect(state.activeSessionId).toBe(DRAFT_SESSION_ID);
  });

  it('运行中切换到其它组或组外标签页时禁止发送消息并提示', async () => {
    const runLoopSpy = vi.spyOn(llmModule, 'runAgentLoop');
    useSessionStore.setState({
      sessions: [
        {
          id: 'sess-running',
          title: '运行中',
          updatedAt: 2000,
          messages: [],
          groupId: 601,
          archived: false
        },
        {
          id: 'sess-other',
          title: '另一组',
          updatedAt: 1000,
          messages: [],
          groupId: 602,
          archived: false
        }
      ],
      activeSessionId: 'sess-other',
      agentRunning: true,
      runningSessionId: 'sess-running',
      runningTabId: 20
    });

    const accepted = await useSessionStore.getState().sendUserPrompt('帮我打开网页');
    expect(accepted).toBe(false);
    expect(runLoopSpy).not.toHaveBeenCalled();
    expect(useSessionStore.getState().toastMessage).toBe(
      getT()('runtime.session.otherGroupRunning')
    );
  });
});
