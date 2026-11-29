import type {
  AgentRunCallbacks,
  ChatMessage,
  PermissionDecision,
  PermissionRequest,
  PlanStep,
  ToolCallRecord
} from '@gemini-chrome/shared';
import { getT } from '../../i18n/runtimeLocale';
import { sendRuntimeMessage } from '../../lib/chrome';
import { splitThinkingSteps } from './sessionMessageUtils';
import type { SessionSetFn } from './sessionTypes';

export interface AgentRunCallbackParams {
  sessionId: string;
  assistantMsgId: string;
  targetTabId: number | undefined;
  modelLabel: string;
  thinkingStartedAt: number;
  signal: AbortSignal;
  set: SessionSetFn;
  updateMessageById: (
    sessionId: string,
    messageId: string,
    updater: (msg: ChatMessage) => ChatMessage,
    skipPersist?: boolean
  ) => void;
  onRegisterPlanResolver: (
    resolver: (res: { decision: 'approved' | 'rejected'; feedback?: string }) => void
  ) => void;
  onClearPlanResolver: (
    resolver: (res: { decision: 'approved' | 'rejected'; feedback?: string }) => void
  ) => void;
  onRegisterPermissionResolver: (
    resolver: (decision: PermissionDecision) => void
  ) => void;
  onClearPermissionResolver: (
    resolver: (decision: PermissionDecision) => void
  ) => void;
  onWebConversationId?: (conversationId: string) => void;
  onEphemeralTabCreated?: (tabId: number) => void;
}

export function buildAgentRunCallbacks(params: AgentRunCallbackParams): AgentRunCallbacks {
  const {
    sessionId,
    assistantMsgId,
    targetTabId,
    modelLabel,
    thinkingStartedAt,
    signal,
    set,
    updateMessageById
  } = params;

  return {
    onStepChange: (step: number, maxSteps: number) => {
      set({ agentStepInfo: { step, maxSteps } });
      const t = getT();
      void sendRuntimeMessage({
        type: 'VISUAL_INDICATOR_STATE',
        tabId: targetTabId,
        phase: 'working',
        statusText:
          maxSteps > 0
            ? t('runtime.session.indicatorStep', { model: modelLabel, step, maxSteps })
            : t('runtime.session.indicatorStepUnlimited', { model: modelLabel, step })
      });
    },

    onThinkingDelta: (_delta: string, fullText: string) => {
      updateMessageById(
        sessionId,
        assistantMsgId,
        (msg) => ({
          ...msg,
          thinking: {
            durationLabel: getT()('runtime.session.thinking'),
            steps: splitThinkingSteps(fullText)
          }
        }),
        true
      );
    },

    onTextDelta: (_delta: string, fullText: string) => {
      const elapsedSec = ((Date.now() - thinkingStartedAt) / 1000).toFixed(1);
      updateMessageById(
        sessionId,
        assistantMsgId,
        (msg) => ({
          ...msg,
          text: fullText,
          thinking:
            msg.thinking && !/^\d+(\.\d+)?s$/.test(msg.thinking.durationLabel)
              ? { ...msg.thinking, durationLabel: `${elapsedSec}s` }
              : msg.thinking
        }),
        true
      );
    },

    onPlanUpdate: (steps: PlanStep[], state: 'pending' | 'approved' | 'rejected') => {
      updateMessageById(sessionId, assistantMsgId, (msg) => ({
        ...msg,
        plan: { steps, state }
      }));
    },

    onPlanApproval: async (steps: PlanStep[]) => {
      updateMessageById(sessionId, assistantMsgId, (msg) => ({
        ...msg,
        plan: { steps, state: 'pending' }
      }));
      void sendRuntimeMessage({
        type: 'VISUAL_INDICATOR_STATE',
        tabId: targetTabId,
        phase: 'waiting_permission',
        statusText: getT()('runtime.session.indicatorWaitingPlan')
      });

      const decisionResult = await new Promise<{
        decision: 'approved' | 'rejected';
        feedback?: string;
      }>((resolve) => {
        params.onRegisterPlanResolver(resolve);
        signal.addEventListener(
          'abort',
          () => {
            params.onClearPlanResolver(resolve);
          },
          { once: true }
        );
      });

      if (!signal.aborted) {
        void sendRuntimeMessage({
          type: 'VISUAL_INDICATOR_STATE',
          tabId: targetTabId,
          phase: 'working',
          statusText: getT()('runtime.session.indicatorOperating', { model: modelLabel })
        });
      }
      return decisionResult;
    },

    onToolCallStart: (record: ToolCallRecord) => {
      updateMessageById(sessionId, assistantMsgId, (msg) => {
        const existing = msg.toolCalls ?? [];
        if (existing.some((t) => t.id === record.id)) return msg;
        return {
          ...msg,
          toolCalls: [...existing, record]
        };
      });
    },

    onToolCallUpdate: (record: ToolCallRecord) => {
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

    onPermissionRequest: async (request: PermissionRequest) => {
      updateMessageById(sessionId, assistantMsgId, (msg) => ({
        ...msg,
        permissionRequest: { ...request, status: 'pending' }
      }));
      void sendRuntimeMessage({
        type: 'VISUAL_INDICATOR_STATE',
        tabId: targetTabId,
        phase: 'waiting_permission',
        statusText: getT()('runtime.session.indicatorWaitingConfirm')
      });

      const decision = await new Promise<PermissionDecision>((resolve) => {
        params.onRegisterPermissionResolver(resolve);
        signal.addEventListener(
          'abort',
          () => {
            params.onClearPermissionResolver(resolve);
          },
          { once: true }
        );
      });

      if (!signal.aborted) {
        void sendRuntimeMessage({
          type: 'VISUAL_INDICATOR_STATE',
          tabId: targetTabId,
          phase: 'working',
          statusText: getT()('runtime.session.indicatorOperating', { model: modelLabel })
        });
      }
      return decision;
    },

    onWebConversationId: params.onWebConversationId,
    onEphemeralTabCreated: params.onEphemeralTabCreated
  };
}
