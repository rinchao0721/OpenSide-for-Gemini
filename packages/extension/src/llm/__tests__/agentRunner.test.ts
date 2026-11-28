import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_AGENT_CONFIG,
  type AgentConfig,
  type ProviderConfig,
  type ToolExecutionRequest,
  type ToolExecutionResult
} from '@gemini-chrome/shared';
import { runAgentLoop } from '../agentRunner';
import { buildBrowserAgentSystemPrompt } from '../systemPrompt';

function createGeminiSseResponse(parts: unknown[]): Response {
  const encoder = new TextEncoder();
  const payload = JSON.stringify({
    candidates: [{ content: { parts }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 20, totalTokenCount: 70 }
  });
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(`data: ${payload}\n\n`));
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      }
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
  );
}

const TEST_PROVIDER: ProviderConfig = {
  id: 'google-ai-studio',
  name: 'Google AI Studio',
  protocol: 'gemini-api',
  enabled: true,
  apiKey: 'test-key',
  baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  models: [
    {
      id: 'gemini-2.5-pro',
      label: 'gemini-2.5-pro',
      enabled: true,
      capabilities: ['vision', 'thinking', 'tools']
    },
    {
      id: 'gemini-2.5-flash-lite',
      label: 'gemini-2.5-flash-lite',
      enabled: true,
      capabilities: ['vision', 'tools']
    }
  ]
};

const TEST_CONFIG: AgentConfig = {
  ...DEFAULT_AGENT_CONFIG,
  roles: {
    useSeparateRoleModels: false,
    navigator: { providerId: 'google-ai-studio', modelId: 'gemini-2.5-pro' },
    planner: { providerId: 'google-ai-studio', modelId: 'gemini-2.5-pro' },
    plannerThinking: true,
    smallFast: { providerId: 'google-ai-studio', modelId: 'gemini-2.5-flash-lite' }
  }
};

describe('agentRunner', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('完成 tool_use -> PERMISSION_REQUIRED 挂起 -> allow_once 重试 -> 最终回答闭环', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        createGeminiSseResponse([
          { thought: true, text: '我需要先点击按钮。' },
          { functionCall: { name: 'computer', args: { action: 'left_click', ref: 'ref_1' } } }
        ])
      )
      .mockResolvedValueOnce(
        createGeminiSseResponse([{ text: '已完成按钮点击。' }])
      );
    vi.stubGlobal('fetch', fetchMock);

    const executeCalls: ToolExecutionRequest[] = [];
    const executeTool = vi.fn(
      async (req: ToolExecutionRequest): Promise<ToolExecutionResult> => {
        executeCalls.push(req);
        if (!req.skipPermissionCheck) {
          return {
            ok: false,
            toolName: req.toolName,
            durationMs: 5,
            errorCode: 'PERMISSION_REQUIRED',
            error: '需要授权',
            permissionRequest: {
              id: 'perm-1',
              domain: 'example.com',
              actionLabel: 'computer',
              targetLabel: 'ref_1',
              riskLevel: 'normal',
              status: 'pending'
            }
          };
        }
        return {
          ok: true,
          toolName: req.toolName,
          durationMs: 12,
          text: '点击成功'
        };
      }
    );

    const onPermissionRequest = vi.fn(async () => 'allow_once' as const);
    const onStepChange = vi.fn();
    const onTextDelta = vi.fn();
    const onThinkingDelta = vi.fn();

    const result = await runAgentLoop({
      agentConfig: TEST_CONFIG,
      providers: [TEST_PROVIDER],
      messages: [{ role: 'user', parts: [{ type: 'text', text: '帮我点击登录' }] }],
      sessionId: 'sess-perm-loop',
      tabId: 1,
      executeTool,
      callbacks: {
        onPermissionRequest,
        onStepChange,
        onTextDelta,
        onThinkingDelta
      }
    });

    expect(result.ok).toBe(true);
    expect(result.finalText).toBe('已完成按钮点击。');
    expect(result.thinking).toBe('我需要先点击按钮。');
    expect(result.stepsUsed).toBe(2);
    expect(result.totalUsage.totalTokens).toBe(140);
    expect(onPermissionRequest).toHaveBeenCalledTimes(1);
    expect(executeCalls).toHaveLength(2);
    expect(executeCalls[0].skipPermissionCheck).toBeUndefined();
    expect(executeCalls[1].skipPermissionCheck).toBe(true);
    expect(onStepChange).toHaveBeenNthCalledWith(1, 1, 0);
    expect(onStepChange).toHaveBeenNthCalledWith(2, 2, 0);
    expect(onThinkingDelta).toHaveBeenCalled();
    expect(onTextDelta).toHaveBeenCalled();
  });

  it('update_plan 被用户拒绝时把修改意见回传模型重新规划并批准后结束', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        createGeminiSseResponse([
          {
            functionCall: {
              name: 'update_plan',
              args: { steps: [{ id: 's1', title: '直接提交', status: 'pending' }] }
            }
          }
        ])
      )
      .mockResolvedValueOnce(
        createGeminiSseResponse([
          {
            functionCall: {
              name: 'update_plan',
              args: { steps: [{ id: 's1', title: '先预览再提交', status: 'active' }] }
            }
          }
        ])
      )
      .mockResolvedValueOnce(createGeminiSseResponse([{ text: '计划已按您的要求执行完毕。' }]));
    vi.stubGlobal('fetch', fetchMock);

    const onPlanApproval = vi
      .fn()
      .mockResolvedValueOnce({ decision: 'rejected', feedback: '先只预览不要提交' })
      .mockResolvedValueOnce({ decision: 'approved' });
    const onPlanUpdate = vi.fn();

    const result = await runAgentLoop({
      agentConfig: TEST_CONFIG,
      providers: [TEST_PROVIDER],
      messages: [{ role: 'user', parts: [{ type: 'text', text: '帮我处理表单' }] }],
      sessionId: 'sess-plan-reject',
      executeTool: async (req) => ({
        ok: true,
        toolName: req.toolName,
        durationMs: 2,
        text: '已更新计划'
      }),
      callbacks: {
        onPlanApproval,
        onPlanUpdate
      }
    });

    expect(result.ok).toBe(true);
    expect(result.stepsUsed).toBe(3);
    expect(onPlanApproval).toHaveBeenCalledTimes(2);
    expect(onPlanUpdate).toHaveBeenCalledWith(
      expect.any(Array),
      'rejected'
    );
    expect(onPlanUpdate).toHaveBeenCalledWith(
      expect.any(Array),
      'approved'
    );
  });

  it('达到 maxSteps 上限时安全停止，且支持瞬间 AbortSignal 中断与瞬时异常重试', async () => {
    const limitedConfig: AgentConfig = {
      ...TEST_CONFIG,
      maxSteps: 2,
      maxRetries: 1
    };

    // 第一次请求 429 重试后返回 tool_call，第二步继续 tool_call 触发 maxSteps
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('rate limit', { status: 429 }))
      .mockResolvedValueOnce(
        createGeminiSseResponse([
          { functionCall: { name: 'read_page', args: { filter: 'interactive' } } }
        ])
      )
      .mockResolvedValueOnce(
        createGeminiSseResponse([
          { functionCall: { name: 'read_page', args: { filter: 'all' } } }
        ])
      );
    vi.stubGlobal('fetch', fetchMock);

    const maxStepRes = await runAgentLoop({
      agentConfig: limitedConfig,
      providers: [TEST_PROVIDER],
      messages: [{ role: 'user', parts: [{ type: 'text', text: '死循环测试' }] }],
      sessionId: 'sess-max-steps',
      retryBaseDelayMs: 5,
      executeTool: async (req) => ({
        ok: true,
        toolName: req.toolName,
        durationMs: 2,
        text: 'ok'
      })
    });

    expect(maxStepRes.ok).toBe(false);
    expect(maxStepRes.stopReason).toBe('max_steps');
    expect(maxStepRes.stepsUsed).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // AbortSignal 中断测试
    const abortCtrl = new AbortController();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        abortCtrl.abort();
        throw new DOMException('Aborted', 'AbortError');
      })
    );

    const abortRes = await runAgentLoop({
      agentConfig: limitedConfig,
      providers: [TEST_PROVIDER],
      messages: [{ role: 'user', parts: [{ type: 'text', text: '立即中断' }] }],
      sessionId: 'sess-abort',
      signal: abortCtrl.signal,
      executeTool: async (req) => ({
        ok: true,
        toolName: req.toolName,
        durationMs: 1
      })
    });

    expect(abortRes.ok).toBe(false);
    expect(abortRes.stopReason).toBe('aborted');
  });

  it('单主模型优先：useSeparateRoleModels 为 false 时第 1 步严格请求主模型，仅开启后才走 planner', async () => {
    const multiModelProvider: ProviderConfig = {
      ...TEST_PROVIDER,
      models: [
        {
          id: 'gemini-3.5-flash',
          label: 'gemini-3.5-flash',
          enabled: true,
          capabilities: ['vision', 'thinking', 'tools']
        },
        {
          id: 'gemini-3.1-pro-preview',
          label: 'gemini-3.1-pro-preview',
          enabled: true,
          capabilities: ['vision', 'thinking', 'tools']
        }
      ]
    };

    const requestedUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockImplementation(async (input: RequestInfo | URL) => {
          requestedUrls.push(String(input));
          if (requestedUrls.length === 1 || requestedUrls.length === 3) {
            return createGeminiSseResponse([
              { functionCall: { name: 'read_page', args: { filter: 'interactive' } } }
            ]);
          }
          return createGeminiSseResponse([{ text: '完成' }]);
        })
    );

    const baseConfig: AgentConfig = {
      ...DEFAULT_AGENT_CONFIG,
      roles: {
        useSeparateRoleModels: false,
        navigator: { providerId: 'google-ai-studio', modelId: 'gemini-3.5-flash' },
        planner: { providerId: 'google-ai-studio', modelId: 'gemini-3.1-pro-preview' },
        plannerThinking: true,
        smallFast: { providerId: 'google-ai-studio', modelId: 'gemini-3.5-flash-lite' }
      }
    };

    await runAgentLoop({
      agentConfig: baseConfig,
      providers: [multiModelProvider],
      messages: [{ role: 'user', parts: [{ type: 'text', text: '测试单主模型' }] }],
      sessionId: 'sess-single-main',
      executeTool: async (req) => ({ ok: true, toolName: req.toolName, durationMs: 1, text: 'ok' })
    });

    expect(requestedUrls[0]).toContain('gemini-3.5-flash:streamGenerateContent');
    expect(requestedUrls[1]).toContain('gemini-3.5-flash:streamGenerateContent');

    requestedUrls.length = 0;
    await runAgentLoop({
      agentConfig: {
        ...baseConfig,
        roles: { ...baseConfig.roles, useSeparateRoleModels: true }
      },
      providers: [multiModelProvider],
      messages: [{ role: 'user', parts: [{ type: 'text', text: '测试分角色路由' }] }],
      sessionId: 'sess-separate-roles',
      executeTool: async (req) => ({ ok: true, toolName: req.toolName, durationMs: 1, text: 'ok' })
    });

    expect(requestedUrls[0]).toContain('gemini-3.1-pro-preview:streamGenerateContent');
    expect(requestedUrls[1]).toContain('gemini-3.5-flash:streamGenerateContent');
  });

  it('maxSteps 为 0（无上限）时可超过旧默认上限步数正常结束，且支持 AbortSignal 中断', async () => {
    const unlimitedConfig: AgentConfig = {
      ...TEST_CONFIG,
      maxSteps: 0
    };

    let callCount = 0;
    const fetchMock = vi.fn(async () => {
      callCount += 1;
      if (callCount <= 30) {
        return createGeminiSseResponse([
          { functionCall: { name: 'read_page', args: { filter: 'interactive' } } }
        ]);
      }
      return createGeminiSseResponse([{ text: '第 31 步完成任务。' }]);
    });
    vi.stubGlobal('fetch', fetchMock);

    const onStepChange = vi.fn();
    const res = await runAgentLoop({
      agentConfig: unlimitedConfig,
      providers: [TEST_PROVIDER],
      messages: [{ role: 'user', parts: [{ type: 'text', text: '长流程任务' }] }],
      sessionId: 'sess-unlimited',
      executeTool: async (req) => ({
        ok: true,
        toolName: req.toolName,
        durationMs: 1,
        text: 'ok'
      }),
      callbacks: { onStepChange }
    });

    expect(res.ok).toBe(true);
    expect(res.stepsUsed).toBe(31);
    expect(res.finalText).toBe('第 31 步完成任务。');
    expect(onStepChange).toHaveBeenLastCalledWith(31, 0);

    // 无上限模式下通过 AbortSignal 中断
    const abortCtrl = new AbortController();
    let abortCallCount = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        abortCallCount += 1;
        if (abortCallCount >= 3) {
          abortCtrl.abort();
          throw new DOMException('Aborted', 'AbortError');
        }
        return createGeminiSseResponse([
          { functionCall: { name: 'read_page', args: { filter: 'interactive' } } }
        ]);
      })
    );

    const abortRes = await runAgentLoop({
      agentConfig: unlimitedConfig,
      providers: [TEST_PROVIDER],
      messages: [{ role: 'user', parts: [{ type: 'text', text: '中断无上限任务' }] }],
      sessionId: 'sess-unlimited-abort',
      signal: abortCtrl.signal,
      executeTool: async (req) => ({
        ok: true,
        toolName: req.toolName,
        durationMs: 1,
        text: 'ok'
      })
    });

    expect(abortRes.ok).toBe(false);
    expect(abortRes.stopReason).toBe('aborted');
    expect(abortRes.stepsUsed).toBe(3);

    // systemPrompt 在 maxSteps<=0 时不输出步数上限行，>0 时输出
    const unlimitedPrompt = buildBrowserAgentSystemPrompt({ agentConfig: unlimitedConfig });
    expect(unlimitedPrompt).not.toContain('推理步数上限');
    const limitedPrompt = buildBrowserAgentSystemPrompt({
      agentConfig: { ...TEST_CONFIG, maxSteps: 50 }
    });
    expect(limitedPrompt).toContain('推理步数上限：50 步');
  });
});
