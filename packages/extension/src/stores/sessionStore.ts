import { create } from 'zustand';
import type {
  ActiveTabInfo,
  ChatAttachment,
  ChatMessage,
  ChatSession,
  LlmContentPart,
  LlmMessage,
  PermissionDecision,
  PlanApprovalState,
  RecordedWorkflowStep,
  WorkflowRecordingState
} from '@gemini-chrome/shared';
import {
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
          text: '已为你识别最契合的候选项目 google-gemini/gemini-mcp-browser：\n- 核心能力：通过标准 MCP 暴露标签页无障碍树读取与批处理动作。\n- 推荐动作：配置好 API Key 后可直接输入指令开启多轮智能体操作，或点击「运行页面交互演示」体验离线联动。',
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

// 模块级运行时控制器，避免在 Zustand 状态中存放不可序列化对象
let activeRunCounter = 0;
let pendingDemoPermissionResolver: ((decision: PermissionDecision) => void) | null = null;
let activeAgentAbortController: AbortController | null = null;
let pendingPlanResolver:
  | ((res: { decision: 'approved' | 'rejected'; feedback?: string }) => void)
  | null = null;
let pendingAgentPermissionResolver: ((decision: PermissionDecision) => void) | null = null;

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
  demoStatus: DemoRunStatus;
  agentRunning: boolean;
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
  refreshActiveTab: () => Promise<ActiveTabInfo>;
  selectSession: (sessionId: string) => void;
  createNewSession: () => void;
  capturePageAttachment: () => Promise<void>;
  addMockScreenshotAttachment: () => void;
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
    agentRunning: false,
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

    refreshActiveTab: async () => {
      const info = await getActiveTabInfo();
      set({ activeTabInfo: info });
      return info;
    },

    selectSession: (sessionId) => {
      if (get().agentRunning) {
        get().stopAgentRun('已切换会话，当前推理任务已安全停止');
      }
      if (get().demoStatus === 'running' || get().demoStatus === 'waiting_permission') {
        get().stopPageDemo('已切换会话，当前演示已安全停止');
      }
      set({ activeSessionId: sessionId });
    },

    createNewSession: () => {
      if (get().agentRunning) {
        get().stopAgentRun();
      }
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
            text: `新会话已就绪（Profile：${activeProfile.name}，主模型：${activeProfile.roles.navigator.providerId} · ${activeProfile.roles.navigator.modelId}）。你可以直接输入指令执行真实多轮推理，或点击「运行页面交互演示」体验离线联动。`,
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

    capturePageAttachment: async () => {
      const tabInfo = await get().refreshActiveTab();
      if (hasChromeRuntime() && tabInfo.injectable) {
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
        get().showToast(res.error || '受限页面暂无法截屏，已附带占位预览图');
      } else {
        get().showToast('当前为预览或受限页，已附带占位截图');
      }
      get().addMockScreenshotAttachment();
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

      const tabId = get().activeTabInfo?.tabId ?? undefined;
      void sendRuntimeMessage({ type: 'USER_STOP_AGENT', tabId });
      void sendRuntimeMessage({ type: 'VISUAL_INDICATOR_STOP', tabId });

      const wasRunning = get().agentRunning;
      set({ agentRunning: false, agentStepInfo: null });

      if (reasonText && wasRunning) {
        get().showToast(reasonText);
      }
    },

    sendUserPrompt: async (rawText, options) => {
      const text = rawText.trim();
      if (!text || get().agentRunning) return false;

      if (get().demoStatus === 'running' || get().demoStatus === 'waiting_permission') {
        get().stopPageDemo();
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
        agentStepInfo: { step: 1, maxSteps: profile.maxSteps }
      });

      appendMessage(sessionId, {
        id: assistantMsgId,
        role: 'assistant',
        text: '',
        createdAt: Date.now()
      });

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
              updateMessageById(sessionId, assistantMsgId, (msg) => ({
                ...msg,
                thinking: {
                  durationLabel: '思考中...',
                  steps: splitThinkingSteps(fullText)
                }
              }));
            },
            onTextDelta: (_delta, fullText) => {
              const elapsedSec = ((Date.now() - thinkingStartedAt) / 1000).toFixed(1);
              updateMessageById(sessionId, assistantMsgId, (msg) => ({
                ...msg,
                text: fullText,
                thinking:
                  msg.thinking && msg.thinking.durationLabel === '思考中...'
                    ? { ...msg.thinking, durationLabel: `${elapsedSec}s` }
                    : msg.thinking
              }));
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
                thinking: nextThinking,
                text: msg.text || '任务已停止。'
              };
            }
            return {
              ...msg,
              thinking: nextThinking,
              text: msg.text
                ? `${msg.text}\n\n执行中断：${runResult.error ?? '未知错误'}`
                : `执行失败：${runResult.error ?? '请检查模型服务配置或网络连通性。'}`
            };
          }

          return {
            ...msg,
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
          text: msg.text || `推理过程中发生异常：${message}`
        }));
      } finally {
        if (activeAgentAbortController === controller) {
          activeAgentAbortController = null;
        }
        pendingPlanResolver = null;
        pendingAgentPermissionResolver = null;
        set({ agentRunning: false, agentStepInfo: null });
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
        get().showToast('请先在配置中心启用 Navigator 模型');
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
        get().showToast('会话上下文已压缩为精炼摘要');
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        get().showToast(`压缩摘要失败：${msg}`);
      } finally {
        set({ compactingSession: false });
      }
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
      if (pendingAgentPermissionResolver) {
        const resolver = pendingAgentPermissionResolver;
        pendingAgentPermissionResolver = null;
        resolver(decision);
        return;
      }
      if (pendingDemoPermissionResolver) {
        const resolver = pendingDemoPermissionResolver;
        pendingDemoPermissionResolver = null;
        resolver(decision);
      }
    },

    stopPageDemo: (reasonText) => {
      activeRunCounter += 1;
      const prevStatus = get().demoStatus;
      set({ demoStatus: 'stopped' });

      if (pendingDemoPermissionResolver) {
        const resolver = pendingDemoPermissionResolver;
        pendingDemoPermissionResolver = null;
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
      if (get().agentRunning) {
        get().stopAgentRun('已通过网页悬浮停止按钮中止当前推理');
        return;
      }
      const status = get().demoStatus;
      if (status === 'running' || status === 'waiting_permission') {
        get().stopPageDemo('已通过网页悬浮停止按钮安全中止当前操作');
      } else {
        set({ demoStatus: 'stopped' });
      }
    },

    runPageDemo: async () => {
      if (get().agentRunning) {
        get().showToast('当前正在执行真实推理任务，请先停止后再启动演示');
        return;
      }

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
            pendingDemoPermissionResolver = resolve;
          });
        }

        if (activeRunCounter !== runId || decision === 'deny') {
          if (get().demoStatus !== 'stopped') {
            get().stopPageDemo('用户已拒绝站点操作授权，流程安全中止');
          }
          return;
        }

        if (decision === 'allow_domain') {
          await useSettingsStore.getState().addAllowedDomain(targetDomain);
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
