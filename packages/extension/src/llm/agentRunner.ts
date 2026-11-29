import {
  getActiveReasoningLevel,
  resolveEffectiveReasoningParams,
  resolveModelMeta,
  type AgentConfig,
  type AgentRunCallbacks,
  type AgentRunResult,
  type LlmCompletionRequest,
  type LlmCompletionResponse,
  type LlmContentPart,
  type LlmMessage,
  type LlmToolCall,
  type LlmUsage,
  type PlanStep,
  type ProviderConfig,
  type ReasoningLevel,
  type ResolvedModelMeta,
  type ToolCallRecord,
  type ToolDefinition,
  type ToolExecutionRequest,
  type ToolExecutionResult
} from '@gemini-chrome/shared';
import { pruneMessagesForContext } from './contextManager';
import {
  checkProviderCredentials,
  resolveProviderAndModel,
  streamCompletion,
  type ResolvedModelTarget
} from './providerHub';
import { abortableSleep, LlmProviderError } from './providers/shared';
import {
  buildBrowserAgentSystemPrompt,
  type BrowserAgentPromptContext
} from './systemPrompt';

export interface RunAgentLoopOptions {
  agentConfig: AgentConfig;
  providers: ProviderConfig[];
  messages: LlmMessage[];
  systemPrompt?: string;
  promptContext?: BrowserAgentPromptContext;
  tools?: ToolDefinition[];
  sessionId: string;
  webConversationId?: string;
  tabId?: number;
  executeTool: (req: ToolExecutionRequest) => Promise<ToolExecutionResult>;
  callbacks?: AgentRunCallbacks;
  onAllowDomain?: (domain: string) => Promise<void> | void;
  signal?: AbortSignal;
  retryBaseDelayMs?: number;
}

function mergeUsage(acc: LlmUsage, delta?: LlmUsage): void {
  if (!delta) return;
  if (typeof delta.inputTokens === 'number') {
    acc.inputTokens = (acc.inputTokens ?? 0) + delta.inputTokens;
  }
  if (typeof delta.outputTokens === 'number') {
    acc.outputTokens = (acc.outputTokens ?? 0) + delta.outputTokens;
  }
  if (typeof delta.totalTokens === 'number') {
    acc.totalTokens = (acc.totalTokens ?? 0) + delta.totalTokens;
  }
}

function parsePlanSteps(args: Record<string, unknown>): PlanStep[] {
  const rawSteps = Array.isArray(args.steps) ? args.steps : [];
  const validStatuses = new Set<PlanStep['status']>([
    'pending',
    'active',
    'done',
    'skipped'
  ]);
  return rawSteps
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item, idx) => {
      const rawStatus = typeof item.status === 'string' ? item.status : 'pending';
      const status = validStatuses.has(rawStatus as PlanStep['status'])
        ? (rawStatus as PlanStep['status'])
        : 'pending';
      return {
        id: typeof item.id === 'string' && item.id.trim() ? item.id : `step-${idx + 1}`,
        title: typeof item.title === 'string' ? item.title : `步骤 ${idx + 1}`,
        status
      };
    });
}

function summarizeToolInput(input: Record<string, unknown>): string {
  try {
    const text = JSON.stringify(input);
    return text.length > 180 ? `${text.slice(0, 177)}...` : text;
  } catch {
    return '{}';
  }
}

function summarizeToolOutput(result: ToolExecutionResult): string {
  const raw = result.ok
    ? result.text ?? '执行成功'
    : result.error ?? result.errorCode ?? '执行失败';
  return raw.length > 200 ? `${raw.slice(0, 197)}...` : raw;
}

function resolveStepRoute(
  stepIndex: number,
  agentConfig: AgentConfig,
  navigatorTarget: ResolvedModelTarget,
  plannerTarget: ResolvedModelTarget | null
): {
  target: ResolvedModelTarget;
  resolvedMeta: ResolvedModelMeta;
  activeLevel?: ReasoningLevel;
} {
  const target =
    agentConfig.roles.useSeparateRoleModels === true &&
    stepIndex === 1 &&
    plannerTarget
      ? plannerTarget
      : navigatorTarget;

  const model = target.provider.models.find((m) => m.id === target.modelId);
  const resolvedMeta = resolveModelMeta(model);
  const modelKey = `${target.provider.id}::${target.modelId}`;
  const activeLevel = getActiveReasoningLevel(model, agentConfig, modelKey);

  return {
    target,
    resolvedMeta,
    activeLevel
  };
}

function isRetryableError(err: unknown): boolean {
  if (err instanceof LlmProviderError) {
    return err.retryable;
  }
  return false;
}

async function callModelWithRetry(
  req: LlmCompletionRequest,
  maxRetries: number,
  retryBaseDelayMs: number,
  onThinkingDelta: (delta: string) => void,
  onTextDelta: (delta: string) => void
): Promise<LlmCompletionResponse> {
  let attempt = 0;
  while (true) {
    if (req.signal?.aborted) {
      return { text: '', toolCalls: [], stopReason: 'aborted' };
    }

    try {
      return await streamCompletion(req, (event) => {
        if (event.type === 'thinking_delta') {
          onThinkingDelta(event.text);
        } else if (event.type === 'text_delta') {
          onTextDelta(event.text);
        }
      });
    } catch (err) {
      if (req.signal?.aborted) {
        return { text: '', toolCalls: [], stopReason: 'aborted' };
      }
      if (!isRetryableError(err) || attempt >= maxRetries) {
        throw err;
      }
      attempt += 1;
      const delayMs = retryBaseDelayMs * Math.pow(2, attempt - 1);
      await abortableSleep(delayMs, req.signal);
    }
  }
}

export async function runAgentLoop(
  options: RunAgentLoopOptions
): Promise<AgentRunResult> {
  const {
    agentConfig,
    providers,
    tools,
    sessionId,
    tabId,
    executeTool,
    callbacks,
    onAllowDomain,
    signal
  } = options;

  const maxSteps =
    Number.isFinite(agentConfig.maxSteps) && agentConfig.maxSteps > 0
      ? Math.max(1, Math.floor(agentConfig.maxSteps))
      : 0;
  const maxRetries = Math.max(0, agentConfig.maxRetries);
  const retryBaseDelayMs = Math.max(0, options.retryBaseDelayMs ?? 400);
  const totalUsage: LlmUsage = {};
  let totalThinking = '';
  let lastFinalText = '';
  let currentWebConversationId = options.webConversationId?.trim() || undefined;

  const navigatorTarget = resolveProviderAndModel(providers, agentConfig.roles.navigator);
  if (!navigatorTarget) {
    const errMsg = '未找到已启用的当前模型配置，请先在设置中检查模型与服务商状态';
    callbacks?.onError?.(errMsg);
    return {
      ok: false,
      stopReason: 'error',
      finalText: '',
      stepsUsed: 0,
      totalUsage,
      error: errMsg
    };
  }

  const navCred = checkProviderCredentials(navigatorTarget.provider);
  if (!navCred.ok) {
    const errMsg = navCred.reason ?? '所选模型服务商凭证无效';
    callbacks?.onError?.(errMsg);
    return {
      ok: false,
      stopReason: 'error',
      finalText: '',
      stepsUsed: 0,
      totalUsage,
      error: errMsg
    };
  }

  const rawPlanner = resolveProviderAndModel(providers, agentConfig.roles.planner);
  const plannerTarget =
    rawPlanner && checkProviderCredentials(rawPlanner.provider).ok
      ? rawPlanner
      : null;

  const systemPrompt =
    options.systemPrompt ??
    buildBrowserAgentSystemPrompt({
      agentConfig,
      ...options.promptContext
    });

  const workingMessages: LlmMessage[] = options.messages.map((m) => ({
    role: m.role,
    parts: [...m.parts]
  }));

  for (let stepIndex = 1; maxSteps <= 0 || stepIndex <= maxSteps; stepIndex++) {
    if (signal?.aborted) {
      return {
        ok: false,
        stopReason: 'aborted',
        finalText: lastFinalText,
        thinking: totalThinking || undefined,
        stepsUsed: stepIndex - 1,
        totalUsage
      };
    }

    callbacks?.onStepChange?.(stepIndex, maxSteps);

    const route = resolveStepRoute(
      stepIndex,
      agentConfig,
      navigatorTarget,
      plannerTarget
    );
    const prunedMessages = pruneMessagesForContext(workingMessages, {
      contextWindow: route.resolvedMeta.contextWindow
    });

    let stepText = '';
    let response: LlmCompletionResponse;
    try {
      response = await callModelWithRetry(
        {
          provider: route.target.provider,
          modelId: route.target.modelId,
          systemPrompt,
          messages: prunedMessages,
          tools,
          sessionId,
          webConversationId: currentWebConversationId,
          onEphemeralTabCreated: callbacks?.onEphemeralTabCreated,
          temperature: agentConfig.temperature,
          maxOutputTokens: route.resolvedMeta.maxOutputTokens,
          extraParams: route.resolvedMeta.extraParams,
          reasoningParams: resolveEffectiveReasoningParams(
            route.activeLevel,
            route.resolvedMeta.reasoningTemplate
          ),
          signal
        },
        maxRetries,
        retryBaseDelayMs,
        (delta) => {
          totalThinking += delta;
          callbacks?.onThinkingDelta?.(delta, totalThinking);
        },
        (delta) => {
          stepText += delta;
          lastFinalText = stepText;
          callbacks?.onTextDelta?.(delta, stepText);
        }
      );
    } catch (err) {
      if (signal?.aborted) {
        return {
          ok: false,
          stopReason: 'aborted',
          finalText: lastFinalText,
          thinking: totalThinking || undefined,
          stepsUsed: stepIndex,
          totalUsage
        };
      }
      const errMsg = err instanceof Error ? err.message : String(err);
      callbacks?.onError?.(errMsg);
      return {
        ok: false,
        stopReason: 'error',
        finalText: lastFinalText,
        thinking: totalThinking || undefined,
        stepsUsed: stepIndex,
        totalUsage,
        error: errMsg
      };
    }

    mergeUsage(totalUsage, response.usage);
    const nextWebConversationId = response.webConversationId?.trim();
    if (nextWebConversationId && nextWebConversationId !== currentWebConversationId) {
      currentWebConversationId = nextWebConversationId;
      callbacks?.onWebConversationId?.(nextWebConversationId);
    }
    if (response.text) {
      lastFinalText = response.text;
    }

    if (response.stopReason === 'aborted' || signal?.aborted) {
      return {
        ok: false,
        stopReason: 'aborted',
        finalText: lastFinalText,
        thinking: totalThinking || undefined,
        stepsUsed: stepIndex,
        totalUsage
      };
    }

    const assistantParts: LlmContentPart[] = [];
    if (response.text) {
      assistantParts.push({ type: 'text', text: response.text });
    }
    for (const call of response.toolCalls) {
      assistantParts.push({ type: 'tool_call', call });
    }
    if (assistantParts.length > 0) {
      workingMessages.push({ role: 'assistant', parts: assistantParts });
    }

    if (response.toolCalls.length === 0) {
      return {
        ok: true,
        stopReason: response.stopReason,
        finalText: response.text || lastFinalText,
        thinking: totalThinking || undefined,
        stepsUsed: stepIndex,
        totalUsage
      };
    }

    const toolResultParts: LlmContentPart[] = [];

    for (const call of response.toolCalls) {
      if (signal?.aborted) {
        return {
          ok: false,
          stopReason: 'aborted',
          finalText: lastFinalText,
          thinking: totalThinking || undefined,
          stepsUsed: stepIndex,
          totalUsage
        };
      }

      const record: ToolCallRecord = {
        id: call.id,
        toolName: call.name,
        label: call.name,
        summary: `正在执行 ${call.name}`,
        modelTag: route.target.modelId,
        status: 'running',
        inputPreview: summarizeToolInput(call.args)
      };
      callbacks?.onToolCallStart?.({ ...record }, call);

      const resultPart = await handleSingleToolCall(call, record, {
        sessionId,
        tabId,
        agentConfig,
        executeTool,
        callbacks,
        onAllowDomain,
        signal
      });

      if (signal?.aborted) {
        return {
          ok: false,
          stopReason: 'aborted',
          finalText: lastFinalText,
          thinking: totalThinking || undefined,
          stepsUsed: stepIndex,
          totalUsage
        };
      }

      toolResultParts.push(resultPart);
    }

    workingMessages.push({
      role: 'tool',
      parts: toolResultParts
    });
  }

  return {
    ok: false,
    stopReason: 'max_steps',
    finalText: lastFinalText,
    thinking: totalThinking || undefined,
    stepsUsed: maxSteps,
    totalUsage,
    error: `已达到最大推理步数上限 (${maxSteps})`
  };
}

async function handleSingleToolCall(
  call: LlmToolCall,
  record: ToolCallRecord,
  ctx: {
    sessionId: string;
    tabId?: number;
    agentConfig: AgentConfig;
    executeTool: (req: ToolExecutionRequest) => Promise<ToolExecutionResult>;
    callbacks?: AgentRunCallbacks;
    onAllowDomain?: (domain: string) => Promise<void> | void;
    signal?: AbortSignal;
  }
): Promise<Extract<LlmContentPart, { type: 'tool_result' }>> {
  const { sessionId, tabId, agentConfig, executeTool, callbacks, onAllowDomain, signal } =
    ctx;

  let result = await executeTool({
    toolName: call.name,
    input: call.args,
    tabId,
    sessionId
  });

  if (signal?.aborted) {
    return {
      type: 'tool_result',
      toolCallId: call.id,
      toolName: call.name,
      ok: false,
      text: '任务已被用户中断'
    };
  }

  // 计划更新工具：非自动模式下支持挂起等待用户审批或收集拒绝修改意见
  if (call.name === 'update_plan' && result.ok) {
    const steps = parsePlanSteps(call.args);
    if (agentConfig.permissionMode === 'ask' && callbacks?.onPlanApproval) {
      callbacks.onPlanUpdate?.(steps, 'pending');
      const approval = await callbacks.onPlanApproval(steps);
      if (approval.decision === 'approved') {
        callbacks.onPlanUpdate?.(steps, 'approved');
        const updatedRecord: ToolCallRecord = {
          ...record,
          status: 'success',
          durationMs: result.durationMs,
          summary: `计划已批准（${steps.length} 步）`,
          outputPreview: '用户已批准执行计划'
        };
        callbacks.onToolCallUpdate?.(updatedRecord, result);
        return {
          type: 'tool_result',
          toolCallId: call.id,
          toolName: call.name,
          ok: true,
          text: `${result.text ?? '计划已更新'}。用户已批准执行计划，请按步骤继续。`
        };
      }

      callbacks.onPlanUpdate?.(steps, 'rejected');
      const feedback = approval.feedback?.trim();
      const rejectText = feedback
        ? `用户拒绝了当前计划，修改意见：${feedback}。请根据意见重新调用 update_plan 调整方案。`
        : '用户拒绝了当前计划，请向用户确认或重新规划步骤。';
      const rejectedResult: ToolExecutionResult = {
        ...result,
        ok: false,
        errorCode: 'PERMISSION_DENIED',
        error: rejectText
      };
      const updatedRecord: ToolCallRecord = {
        ...record,
        status: 'denied',
        durationMs: result.durationMs,
        summary: '用户要求调整执行计划',
        outputPreview: rejectText
      };
      callbacks.onToolCallUpdate?.(updatedRecord, rejectedResult);
      return {
        type: 'tool_result',
        toolCallId: call.id,
        toolName: call.name,
        ok: false,
        text: rejectText
      };
    }

    callbacks?.onPlanUpdate?.(steps, 'approved');
  }

  // 敏感操作需人工确认：挂起等待用户选择 allow_once / allow_domain / deny
  let deniedByUser = false;
  if (
    !result.ok &&
    result.errorCode === 'PERMISSION_REQUIRED' &&
    result.permissionRequest &&
    callbacks?.onPermissionRequest
  ) {
    const waitingRecord: ToolCallRecord = {
      ...record,
      status: 'waiting_permission',
      summary: `等待用户授权：${result.permissionRequest.domain}`
    };
    callbacks.onToolCallUpdate?.(waitingRecord, result);

    const decision = await callbacks.onPermissionRequest(
      result.permissionRequest,
      call
    );

    if (signal?.aborted) {
      return {
        type: 'tool_result',
        toolCallId: call.id,
        toolName: call.name,
        ok: false,
        text: '任务已被用户中断'
      };
    }

    if (decision === 'allow_once') {
      result = await executeTool({
        toolName: call.name,
        input: call.args,
        tabId,
        sessionId,
        skipPermissionCheck: true
      });
    } else if (decision === 'allow_domain') {
      if (onAllowDomain) {
        await onAllowDomain(result.permissionRequest.domain);
      }
      result = await executeTool({
        toolName: call.name,
        input: call.args,
        tabId,
        sessionId,
        skipPermissionCheck: true
      });
    } else {
      deniedByUser = true;
      result = {
        ...result,
        ok: false,
        errorCode: 'PERMISSION_DENIED',
        error: '用户拒绝了本次操作授权，请调整执行方案或向用户说明原因。'
      };
    }
  }

  const finalRecord: ToolCallRecord = {
    ...record,
    status: result.ok ? 'success' : deniedByUser ? 'denied' : 'error',
    durationMs: result.durationMs,
    summary: summarizeToolOutput(result),
    outputPreview: result.text ?? result.error,
    screenshotDataUrl: result.imageBase64
      ? `data:${result.imageMimeType ?? 'image/png'};base64,${result.imageBase64}`
      : undefined
  };
  callbacks?.onToolCallUpdate?.(finalRecord, result);

  return {
    type: 'tool_result',
    toolCallId: call.id,
    toolName: call.name,
    ok: result.ok,
    text: result.ok
      ? result.text ?? '执行成功'
      : result.error ?? result.text ?? `工具执行失败 (${result.errorCode ?? 'UNKNOWN'})`,
    imageBase64: result.imageBase64,
    imageMimeType: result.imageMimeType
  };
}
