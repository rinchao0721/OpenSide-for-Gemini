import { create } from 'zustand';
import type {
  ActiveTabInfo,
  ChatAttachment,
  ChatMessage,
  ChatSession,
  PermissionDecision,
  PlanApprovalState
} from '@gemini-chrome/shared';
import { getActiveTabInfo, sendRuntimeMessage } from '../lib/chrome';
import { useSettingsStore } from './settingsStore';

export type DemoRunStatus =
  | 'idle'
  | 'running'
  | 'waiting_permission'
  | 'stopped'
  | 'done';

const MOCK_SCREENSHOT_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg viewBox="0 0 280 76" xmlns="http://www.w3.org/2000/svg">' +
      '<rect width="280" height="76" fill="#F0F4F9"/>' +
      '<rect x="10" y="10" width="170" height="14" rx="4" fill="#FFFFFF"/>' +
      '<rect x="188" y="10" width="82" height="14" rx="4" fill="#FFFFFF"/>' +
      '<rect x="10" y="32" width="260" height="34" rx="6" fill="#FFFFFF" stroke="#1A73E8" stroke-width="1.2"/>' +
      '<rect x="18" y="40" width="130" height="7" rx="3" fill="#0B57D0"/>' +
      '<rect x="18" y="52" width="200" height="5" rx="2" fill="#9AA0A6"/>' +
    '</svg>'
  );

function createInitialSessions(): ChatSession[] {
  const now = Date.now();
  return [
    {
      id: 'session-default',
      title: 'GitHub Trending MCP 检索',
      updatedAt: now,
      messages: [
        {
          id: 'msg-init-user',
          role: 'user',
          text: '帮我读取当前榜单并分析哪个仓库与 MCP 浏览器桥接最相关。',
          createdAt: now - 120000
        },
        {
          id: 'msg-init-assistant',
          role: 'assistant',
          text: '已为你识别最契合的候选项目 google-gemini/gemini-mcp-browser：\n- 核心能力：通过标准 MCP 暴露标签页无障碍树读取与批处理动作。\n- 推荐动作：点击上方「运行页面交互演示」即可在真实网页上体验单色蓝呼吸边框、虚拟光标追踪与站点权限审批。',
          createdAt: now - 115000,
          thinking: {
            durationLabel: '1.4s',
            steps: [
              '检查当前标签页是否处于可安全注入域名范围；',
              '调用 read_page 提取无障碍节点，识别仓库标题与语言标签；',
              '匹配 MCP 关键词并生成结构化参考命令。'
            ]
          },
          toolCalls: [
            {
              id: 'tc-init-1',
              toolName: 'read_page',
              label: 'read_page',
              summary: '提取当前受控 DOM 无障碍树',
              status: 'success',
              durationMs: 210,
              outputPreview: '[ref_14] input "搜索仓库" · [ref_22] button "全部语言"'
            },
            {
              id: 'tc-init-2',
              toolName: 'find',
              label: 'find (Flash)',
              modelTag: 'small_fast',
              summary: '语义定位 MCP 相关候选仓库',
              status: 'success',
              durationMs: 164,
              outputPreview: '命中目标：google-gemini/gemini-mcp-browser (置信度 0.98)'
            },
            {
              id: 'tc-init-3',
              toolName: 'browser_batch',
              label: 'browser_batch',
              summary: '批量执行搜索聚焦与条件过滤',
              status: 'success',
              durationMs: 340,
              batchSteps: ['点击 [ref_14]', '输入 "gemini mcp"', '按键 Enter']
            },
            {
              id: 'tc-init-4',
              toolName: 'computer',
              label: 'computer (screenshot)',
              summary: '采样当前视口用于视觉确认',
              status: 'success',
              durationMs: 95,
              screenshotDataUrl: MOCK_SCREENSHOT_SVG
            }
          ],
          codeBlock: {
            lang: 'bash',
            code: 'npx gemini-chrome-mcp --port 39412 --group Gemini'
          }
        }
      ]
    },
    {
      id: 'session-release',
      title: '提取 AI Release Notes 表格',
      updatedAt: now - 86400000,
      messages: [
        {
          id: 'msg-rel-user',
          role: 'user',
          text: '/extract 提取 AI Release Notes 关键版本与延迟指标',
          createdAt: now - 86400000
        },
        {
          id: 'msg-rel-assistant',
          role: 'assistant',
          text: '已提取 2 条最新模型发布记录：\n- Gemini 2.5 Pro (v2.5.4)：支持超长上下文网页无障碍树解析与多步批处理规划。\n- Gemini 2.5 Flash (v2.5.2)：专为 find (Flash) 语义定位优化，单次检索平均延迟低于 180ms。',
          createdAt: now - 86395000
        }
      ]
    }
  ];
}

// 模块级控制器，避免在 Zustand 状态中存放不可序列化回调
let activeRunCounter = 0;
let pendingPermissionResolver: ((decision: PermissionDecision) => void) | null = null;

async function demoSleep(ms: number, runId: number): Promise<void> {
  const step = 40;
  let elapsed = 0;
  while (elapsed < ms) {
    if (activeRunCounter !== runId || useSessionStore.getState().demoStatus === 'stopped') {
      throw new Error('DEMO_ABORTED');
    }
    await new Promise((r) => setTimeout(r, step));
    elapsed += step;
  }
}

export interface SessionStoreState {
  sessions: ChatSession[];
  activeSessionId: string;
  demoStatus: DemoRunStatus;
  activeTabInfo: ActiveTabInfo | null;
  attachments: ChatAttachment[];
  voiceListening: boolean;
  recordingWorkflow: boolean;
  toastMessage: string | null;

  showToast: (msg: string) => void;
  refreshActiveTab: () => Promise<ActiveTabInfo>;
  selectSession: (sessionId: string) => void;
  createNewSession: () => void;
  addMockScreenshotAttachment: () => void;
  removeAttachment: (attachmentId: string) => void;
  toggleVoiceListening: () => string | null;
  toggleWorkflowRecording: () => void;
  sendUserPrompt: (text: string) => void;
  updatePlanState: (messageId: string, state: PlanApprovalState) => void;
  resolvePermissionDecision: (messageId: string, decision: PermissionDecision) => void;
  runPageDemo: () => Promise<void>;
  stopPageDemo: (reasonText?: string) => void;
  handleExternalUserStop: () => void;
}

let toastClearTimer: ReturnType<typeof setTimeout> | null = null;

export const useSessionStore = create<SessionStoreState>((set, get) => {
  const updateMessageById = (
    sessionId: string,
    messageId: string,
    updater: (msg: ChatMessage) => ChatMessage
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
  };

  return {
    sessions: createInitialSessions(),
    activeSessionId: 'session-default',
    demoStatus: 'idle',
    activeTabInfo: null,
    attachments: [],
    voiceListening: false,
    recordingWorkflow: false,
    toastMessage: null,

    showToast: (msg) => {
      set({ toastMessage: msg });
      if (toastClearTimer) clearTimeout(toastClearTimer);
      toastClearTimer = setTimeout(() => {
        set({ toastMessage: null });
      }, 2400);
    },

    refreshActiveTab: async () => {
      const info = await getActiveTabInfo();
      set({ activeTabInfo: info });
      return info;
    },

    selectSession: (sessionId) => {
      if (get().demoStatus === 'running' || get().demoStatus === 'waiting_permission') {
        get().stopPageDemo('已切换会话，当前演示已安全停止');
      }
      set({ activeSessionId: sessionId });
    },

    createNewSession: () => {
      if (get().demoStatus === 'running' || get().demoStatus === 'waiting_permission') {
        get().stopPageDemo();
      }
      const settings = useSettingsStore.getState();
      const activeProfile =
        settings.profiles.find((p) => p.id === settings.activeProfileId) ??
        settings.profiles[0];
      const newId = `session-${Date.now().toString(36)}`;
      const now = Date.now();
      const newSession: ChatSession = {
        id: newId,
        title: `新对话 · ${activeProfile.name}`,
        updatedAt: now,
        messages: [
          {
            id: `msg-welcome-${now}`,
            role: 'assistant',
            text: `新会话已就绪（Profile：${activeProfile.name}，主模型：${activeProfile.roles.navigator.providerId} · ${activeProfile.roles.navigator.modelId}）。你可以直接输入指令，或点击「运行页面交互演示」体验真实网页联动。`,
            createdAt: now
          }
        ]
      };
      set((s) => ({
        sessions: [newSession, ...s.sessions],
        activeSessionId: newId,
        demoStatus: 'idle'
      }));
    },

    addMockScreenshotAttachment: () => {
      const id = `att-${Date.now().toString(36)}`;
      set((s) => ({
        attachments: [
          ...s.attachments,
          {
            id,
            name: `viewport-${s.attachments.length + 1}.png`,
            previewUrl: MOCK_SCREENSHOT_SVG
          }
        ]
      }));
    },

    removeAttachment: (attachmentId) => {
      set((s) => ({
        attachments: s.attachments.filter((item) => item.id !== attachmentId)
      }));
    },

    toggleVoiceListening: () => {
      const next = !get().voiceListening;
      set({ voiceListening: next });
      if (next) {
        get().showToast('正在语音听写... 再次点击完成转写');
        return null;
      }
      return '帮我读取当前页面主体内容并提取关键操作按钮';
    },

    toggleWorkflowRecording: () => {
      const next = !get().recordingWorkflow;
      set({ recordingWorkflow: next });
      get().showToast(
        next ? '已开启 Record workflow 操作录制模式' : '操作录制已保存至快捷指令'
      );
    },

    sendUserPrompt: (rawText) => {
      const text = rawText.trim();
      if (!text) return;

      const sessionId = get().activeSessionId;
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
            ? { ...sess, title: text.slice(0, 22) }
            : sess
        )
      }));

      setTimeout(() => {
        const settings = useSettingsStore.getState();
        const profile =
          settings.profiles.find((p) => p.id === settings.activeProfileId) ??
          settings.profiles[0];
        const isSlash = text.startsWith('/');
        const commandName = isSlash ? text.split(/\s+/)[0] : '';
        const navLabel = `${profile.roles.navigator.providerId} · ${profile.roles.navigator.modelId}`;
        const replyText = isSlash
          ? `已触发快捷指令 ${commandName}，当前通过 Profile「${profile.name}」（${navLabel}）处理请求。真实推理引擎将在阶段 3 接入，当前可点击「运行页面交互演示」验证网页端联动。`
          : `已收到指令，当前路由至「${profile.name}」(${navLabel})。你可以点击顶部「运行页面交互演示」，观察真实标签页上的蓝微光呼吸边框、虚拟光标与权限审批链路。`;

        appendMessage(sessionId, {
          id: `msg-a-${Date.now()}`,
          role: 'assistant',
          text: replyText,
          createdAt: Date.now()
        });
      }, 240);
    },

    updatePlanState: (messageId, nextState) => {
      const sessionId = get().activeSessionId;
      updateMessageById(sessionId, messageId, (msg) =>
        msg.plan
          ? {
              ...msg,
              plan: { ...msg.plan, state: nextState }
            }
          : msg
      );
      if (nextState === 'approved') {
        get().showToast('已批准执行计划');
      } else if (nextState === 'rejected') {
        get().showToast('请在下方输入对计划的调整要求');
      }
    },

    resolvePermissionDecision: (messageId, decision) => {
      const sessionId = get().activeSessionId;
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
      if (pendingPermissionResolver) {
        const resolver = pendingPermissionResolver;
        pendingPermissionResolver = null;
        resolver(decision);
      }
    },

    stopPageDemo: (reasonText) => {
      activeRunCounter += 1;
      const prevStatus = get().demoStatus;
      set({ demoStatus: 'stopped' });

      if (pendingPermissionResolver) {
        const resolver = pendingPermissionResolver;
        pendingPermissionResolver = null;
        resolver('deny');
      }

      const tabId = get().activeTabInfo?.tabId ?? undefined;
      void sendRuntimeMessage({ type: 'VISUAL_INDICATOR_STOP', tabId });

      if (
        reasonText &&
        (prevStatus === 'running' || prevStatus === 'waiting_permission')
      ) {
        const sessionId = get().activeSessionId;
        appendMessage(sessionId, {
          id: `msg-stop-${Date.now()}`,
          role: 'assistant',
          text: reasonText,
          createdAt: Date.now(),
          toolCalls: [
            {
              id: `tc-stop-${Date.now()}`,
              toolName: 'turn_answer_start',
              label: '任务中断',
              summary: reasonText,
              status: 'denied'
            }
          ]
        });
      }
    },

    handleExternalUserStop: () => {
      const status = get().demoStatus;
      if (status === 'running' || status === 'waiting_permission') {
        get().stopPageDemo('已通过网页悬浮停止按钮安全中止当前操作');
      } else {
        set({ demoStatus: 'stopped' });
      }
    },

    runPageDemo: async () => {
      const currentStatus = get().demoStatus;
      if (currentStatus === 'running' || currentStatus === 'waiting_permission') {
        get().stopPageDemo('用户已手动停止页面交互演示');
        return;
      }

      const runId = ++activeRunCounter;
      const sessionId = get().activeSessionId;
      const settings = useSettingsStore.getState();
      const profile =
        settings.profiles.find((p) => p.id === settings.activeProfileId) ??
        settings.profiles[0];

      const tabInfo = await get().refreshActiveTab();
      const targetDomain = tabInfo.domain || 'github.com';
      const targetTabId = tabInfo.tabId ?? undefined;

      set({ demoStatus: 'running' });

      if (!tabInfo.injectable && tabInfo.tabId !== null) {
        get().showToast(`当前页面（${tabInfo.url.split('/')[0]}）受浏览器保护，已启用侧边栏离线演练`);
      }

      void sendRuntimeMessage({
        type: 'VISUAL_INDICATOR_START',
        tabId: targetTabId,
        statusText: 'Gemini 正在操作此页面'
      });

      const assistantMsgId = `msg-demo-${runId}`;

      try {
        // 1. 追加用户演示请求气泡
        appendMessage(sessionId, {
          id: `msg-demo-u-${runId}`,
          role: 'user',
          text: `在当前页面（${targetDomain}）检索关键输入框与操作按钮，并申请执行一次安全交互演示。`,
          createdAt: Date.now()
        });

        await demoSleep(320, runId);

        // 2. 流式输出 Thinking 与 Plan
        appendMessage(sessionId, {
          id: assistantMsgId,
          role: 'assistant',
          text: '',
          createdAt: Date.now(),
          thinking: {
            durationLabel: '推理中...',
            steps: [
              `使用 Planner（${profile.roles.planner.providerId} · ${profile.roles.planner.modelId}）制定安全操作步骤；`,
              `通过 read_page 探测 ${targetDomain} 可见输入控件与可点击按钮；`,
              '在执行实质点击前校验 Profile 自动放行策略与站点白名单。'
            ]
          },
          plan: {
            state: 'approved',
            steps: [
              { id: 'p1', title: 'read_page 采集页面可见交互节点', status: 'done' },
              { id: 'p2', title: 'find (small_fast) 定位页面输入控件', status: 'active' },
              { id: 'p3', title: 'browser_batch 定位目标操作按钮', status: 'pending' },
              { id: 'p4', title: '校验站点授权后触发点击涟漪演示', status: 'pending' }
            ]
          }
        });

        await demoSleep(480, runId);

        // 3. 驱动真实网页光标飞向输入控件
        void sendRuntimeMessage({
          type: 'CURSOR_DEMO_STEP',
          tabId: targetTabId,
          payload: { action: 'move_to_input', label: '定位输入控件' }
        });

        updateMessageById(sessionId, assistantMsgId, (msg) => ({
          ...msg,
          thinking: msg.thinking ? { ...msg.thinking, durationLabel: '1.1s' } : undefined,
          toolCalls: [
            {
              id: `tc-${runId}-1`,
              toolName: 'read_page',
              label: 'read_page',
              summary: `扫描 ${targetDomain} 视口内交互控件`,
              status: 'success',
              durationMs: 142,
              outputPreview: tabInfo.injectable
                ? '已定位当前页输入元素与操作按钮'
                : '受限页面已使用模拟视口坐标'
            },
            {
              id: `tc-${runId}-2`,
              toolName: 'find',
              label: 'find (Flash)',
              modelTag: `${profile.roles.smallFast.modelId}`,
              summary: '定位首个可见输入区域并计算弧线轨迹',
              status: 'running'
            }
          ]
        }));

        await demoSleep(680, runId);

        void sendRuntimeMessage({
          type: 'CURSOR_DEMO_STEP',
          tabId: targetTabId,
          payload: { action: 'click_ripple', label: '聚焦输入框' }
        });

        await demoSleep(360, runId);

        // 4. 光标高亮首个可见按钮
        void sendRuntimeMessage({
          type: 'CURSOR_DEMO_STEP',
          tabId: targetTabId,
          payload: { action: 'highlight_action', label: '高亮目标按钮' }
        });

        updateMessageById(sessionId, assistantMsgId, (msg) => ({
          ...msg,
          plan: msg.plan
            ? {
                ...msg.plan,
                steps: [
                  { id: 'p1', title: 'read_page 采集页面可见交互节点', status: 'done' },
                  { id: 'p2', title: 'find (small_fast) 定位页面输入控件', status: 'done' },
                  { id: 'p3', title: 'browser_batch 定位目标操作按钮', status: 'done' },
                  { id: 'p4', title: '校验站点授权后触发点击涟漪演示', status: 'active' }
                ]
              }
            : undefined,
          toolCalls: [
            {
              id: `tc-${runId}-1`,
              toolName: 'read_page',
              label: 'read_page',
              summary: `扫描 ${targetDomain} 视口内交互控件`,
              status: 'success',
              durationMs: 142,
              outputPreview: '已获取视口内可见交互元素边界框'
            },
            {
              id: `tc-${runId}-2`,
              toolName: 'find',
              label: 'find (Flash)',
              modelTag: profile.roles.smallFast.modelId,
              summary: '定位首个可见输入区域与主操作按钮',
              status: 'success',
              durationMs: 175,
              outputPreview: '二次贝塞尔弧线轨迹移动完成'
            },
            {
              id: `tc-${runId}-3`,
              toolName: 'browser_batch',
              label: 'browser_batch',
              summary: '准备执行目标按钮点击操作',
              status: 'waiting_permission',
              batchSteps: ['移动虚拟光标', '高亮目标区域', '等待站点点击授权']
            }
          ]
        }));

        await demoSleep(520, runId);

        // 5. 判断是否需要人工确认站点点击授权
        const latestSettings = useSettingsStore.getState();
        const isWhitelisted = latestSettings.security.allowedDomains.includes(
          targetDomain.toLowerCase()
        );
        const canAutoApprove =
          profile.permissionMode === 'auto' ||
          profile.autoApprove.clickAndInput ||
          isWhitelisted;

        let decision: PermissionDecision = 'allow_once';

        if (!canAutoApprove) {
          set({ demoStatus: 'waiting_permission' });
          void sendRuntimeMessage({
            type: 'VISUAL_INDICATOR_STATE',
            tabId: targetTabId,
            phase: 'waiting_permission',
            statusText: '等待您的确认'
          });

          updateMessageById(sessionId, assistantMsgId, (msg) => ({
            ...msg,
            permissionRequest: {
              id: `perm-${runId}`,
              domain: targetDomain,
              actionLabel: '请求模拟点击目标元素',
              targetLabel: `${targetDomain} 当前高亮交互控件`,
              riskLevel: 'normal',
              status: 'pending'
            }
          }));

          decision = await new Promise<PermissionDecision>((resolve) => {
            pendingPermissionResolver = resolve;
          });
        }

        if (activeRunCounter !== runId || decision === 'deny') {
          if (get().demoStatus !== 'stopped') {
            get().stopPageDemo('用户已拒绝站点操作授权，流程安全中止');
          }
          return;
        }

        if (decision === 'allow_domain') {
          useSettingsStore.getState().addAllowedDomain(targetDomain);
          get().showToast(`已将 ${targetDomain} 写入已授权站点白名单`);
        }

        set({ demoStatus: 'running' });
        void sendRuntimeMessage({
          type: 'VISUAL_INDICATOR_STATE',
          tabId: targetTabId,
          phase: 'working',
          statusText: 'Gemini 正在操作此页面'
        });

        // 6. 完成点击涟漪与收尾总结
        void sendRuntimeMessage({
          type: 'CURSOR_DEMO_STEP',
          tabId: targetTabId,
          payload: { action: 'click_ripple', label: '点击执行' }
        });

        await demoSleep(480, runId);

        updateMessageById(sessionId, assistantMsgId, (msg) => ({
          ...msg,
          text: `已完成 ${targetDomain} 页面交互视觉演示：\n- 虚拟光标已按二次贝塞尔弧线依次定位输入控件与可见操作按钮。\n- 当前生效策略：${profile.name}（${isWhitelisted || decision === 'allow_domain' ? '白名单已放行' : '单次授权通过'}）。`,
          plan: msg.plan
            ? {
                ...msg.plan,
                steps: msg.plan.steps.map((s) => ({ ...s, status: 'done' }))
              }
            : undefined,
          toolCalls: msg.toolCalls?.map((tc) =>
            tc.id === `tc-${runId}-3`
              ? { ...tc, status: 'success', durationMs: 280 }
              : tc
          ),
          codeBlock: {
            lang: 'json',
            code: JSON.stringify(
              {
                domain: targetDomain,
                profile: profile.name,
                injectable: tabInfo.injectable,
                decision,
                status: 'ok'
              },
              null,
              2
            )
          }
        }));

        void sendRuntimeMessage({
          type: 'CURSOR_DEMO_STEP',
          tabId: targetTabId,
          payload: { action: 'clear' }
        });
        void sendRuntimeMessage({
          type: 'VISUAL_INDICATOR_STOP',
          tabId: targetTabId
        });

        set({ demoStatus: 'done' });
      } catch (err) {
        if (!(err instanceof Error && err.message === 'DEMO_ABORTED')) {
          get().stopPageDemo('演示过程出现异常，已安全停止');
        }
      }
    }
  };
});
