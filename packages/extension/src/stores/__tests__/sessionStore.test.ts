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
import {
  DRAFT_SESSION_ID,
  setSidepanelLifecyclePort,
  useSessionStore
} from '../sessionStore';
import { useSettingsStore } from '../settingsStore';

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
    setSidepanelLifecyclePort(null);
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

  it('持久化与加载应保留非空 webBridgeConversationId 并清理空白值', async () => {
    const storageMap: Record<string, unknown> = {};
    vi.stubGlobal('chrome', {
      runtime: { id: 'ext-id' },
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: storageMap[key] })),
          set: vi.fn(async (items: Record<string, unknown>) => {
            Object.assign(storageMap, items);
          })
        }
      }
    });

    await savePersistedSessions(
      [
        {
          id: 'sess-web-1',
          title: '桥接会话',
          updatedAt: 2000,
          messages: [],
          webBridgeConversationId: '  conv-abc-123  '
        },
        {
          id: 'sess-web-empty',
          title: '空白对话ID',
          updatedAt: 1000,
          messages: [],
          webBridgeConversationId: '   '
        }
      ],
      'sess-web-1'
    );

    const loaded = await loadPersistedSessions();
    expect(loaded?.sessions[0].webBridgeConversationId).toBe('conv-abc-123');
    expect(loaded?.sessions[1].webBridgeConversationId).toBeUndefined();
  });

  it('切换/新建/删除会话与组移除时释放空闲旧会话临时页，运行中会话切换不误关', () => {
    const posted: unknown[] = [];
    setSidepanelLifecyclePort({
      postMessage: (msg: unknown) => posted.push(msg)
    } as unknown as chrome.runtime.Port);

    useSessionStore.setState({
      sessions: [
        {
          id: 'sess-1',
          title: '会话 1',
          updatedAt: 3000,
          messages: [],
          groupId: 101,
          archived: false
        },
        {
          id: 'sess-2',
          title: '会话 2',
          updatedAt: 2000,
          messages: [],
          groupId: 102,
          archived: false
        },
        {
          id: 'sess-3',
          title: '会话 3',
          updatedAt: 1000,
          messages: [],
          groupId: 103,
          archived: false
        }
      ],
      activeSessionId: 'sess-1',
      agentRunning: false,
      runningSessionId: null
    });

    // 空闲时切换会话释放旧会话临时页
    useSessionStore.getState().selectSession('sess-2');
    expect(posted).toEqual([{ type: 'SIDEPANEL_RELEASE_EPHEMERAL_TAB', sessionId: 'sess-1' }]);

    // 空闲时新建会话释放先前非 draft 会话临时页
    posted.length = 0;
    useSessionStore.getState().createNewSession();
    expect(posted).toEqual([{ type: 'SIDEPANEL_RELEASE_EPHEMERAL_TAB', sessionId: 'sess-2' }]);

    // 运行中会话被切走查看其它会话时，不得误关运行中会话临时页
    posted.length = 0;
    useSessionStore.setState({
      activeSessionId: 'sess-1',
      agentRunning: true,
      runningSessionId: 'sess-1'
    });
    useSessionStore.getState().selectSession('sess-2');
    useSessionStore.getState().createNewSession();
    expect(posted).toContainEqual({
      type: 'SIDEPANEL_RELEASE_EPHEMERAL_TAB',
      sessionId: 'sess-2'
    });
    expect(posted).not.toContainEqual({
      type: 'SIDEPANEL_RELEASE_EPHEMERAL_TAB',
      sessionId: 'sess-1'
    });

    // 删除会话与标签组移除均释放对应会话临时页
    posted.length = 0;
    useSessionStore.setState({ agentRunning: false, runningSessionId: null });
    useSessionStore.getState().deleteSession('sess-3');
    expect(posted).toEqual([{ type: 'SIDEPANEL_RELEASE_EPHEMERAL_TAB', sessionId: 'sess-3' }]);

    posted.length = 0;
    useSessionStore.getState().handleTabGroupRemoved(102, 'sess-2');
    expect(posted).toEqual([{ type: 'SIDEPANEL_RELEASE_EPHEMERAL_TAB', sessionId: 'sess-2' }]);
  });

  it('sendUserPrompt 透传 webConversationId 并在回调时回写会话与追踪临时标签页', async () => {
    const posted: unknown[] = [];
    setSidepanelLifecyclePort({
      postMessage: (msg: unknown) => posted.push(msg)
    } as unknown as chrome.runtime.Port);

    const prevSettings = useSettingsStore.getState();
    useSettingsStore.setState({
      providers: [
        {
          id: 'google-ai-studio',
          name: 'Google AI Studio',
          protocol: 'gemini-api',
          enabled: true,
          apiKey: 'test-key',
          baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
          lastPingStatus: 'idle',
          models: [
            {
              id: 'gemini-2.5-pro',
              label: 'gemini-2.5-pro',
              enabled: true,
              capabilities: ['vision', 'tools']
            }
          ]
        }
      ],
      agentConfig: {
        ...prevSettings.agentConfig,
        roles: {
          ...prevSettings.agentConfig.roles,
          navigator: { providerId: 'google-ai-studio', modelId: 'gemini-2.5-pro' }
        }
      }
    });

    vi.spyOn(chromeLib, 'hasChromeRuntime').mockReturnValue(false);
    vi.spyOn(chromeLib, 'getActiveTabInfo').mockResolvedValue({
      tabId: 12,
      windowId: 1,
      url: 'https://example.com',
      domain: 'example.com',
      title: '示例',
      injectable: true
    });
    vi.spyOn(chromeLib, 'listEngineTools').mockResolvedValue({ ok: true, tools: [] });
    vi.spyOn(chromeLib, 'sendRuntimeMessage').mockResolvedValue(null);

    const runLoopSpy = vi
      .spyOn(llmModule, 'runAgentLoop')
      .mockImplementation(async (opts) => {
        expect(opts.webConversationId).toBe('conv-existing');
        opts.callbacks?.onEphemeralTabCreated?.(777);
        opts.callbacks?.onWebConversationId?.('conv-updated');
        return {
          ok: true,
          stopReason: 'end_turn',
          finalText: '完成',
          stepsUsed: 1,
          totalUsage: {}
        };
      });

    try {
      useSessionStore.setState({
        sessions: [
          {
            id: 'sess-bridge',
            title: '桥接会话',
            updatedAt: 1000,
            messages: [],
            webBridgeConversationId: 'conv-existing'
          }
        ],
        activeSessionId: 'sess-bridge'
      });

      const ok = await useSessionStore.getState().sendUserPrompt('继续上轮对话');
      expect(ok).toBe(true);
      expect(runLoopSpy).toHaveBeenCalledTimes(1);
      expect(
        useSessionStore.getState().sessions.find((s) => s.id === 'sess-bridge')
          ?.webBridgeConversationId
      ).toBe('conv-updated');
      expect(posted).toContainEqual({
        type: 'SIDEPANEL_TRACK_EPHEMERAL_TAB',
        sessionId: 'sess-bridge',
        tabId: 777
      });
      expect(posted).not.toContainEqual({
        type: 'SIDEPANEL_RELEASE_EPHEMERAL_TAB',
        sessionId: 'sess-bridge'
      });
    } finally {
      useSettingsStore.setState({
        providers: prevSettings.providers,
        agentConfig: prevSettings.agentConfig
      });
    }
  });
});
