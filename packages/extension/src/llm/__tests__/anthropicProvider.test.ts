import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LlmStreamEvent, ProviderConfig } from '@gemini-chrome/shared';
import { ALL_ENGINE_TOOLS } from '../../engine/toolRegistry';
import {
  checkProviderCredentials,
  fetchProviderModels,
  pingProvider,
  streamCompletion
} from '../providerHub';

function createSseResponse(lines: string[], status = 200): Response {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const line of lines) {
          controller.enqueue(encoder.encode(line));
        }
        controller.close();
      }
    }),
    { status, headers: { 'Content-Type': 'text/event-stream' } }
  );
}

function createJsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

const ANTHROPIC_PROVIDER: ProviderConfig = {
  id: 'anthropic',
  name: 'Anthropic',
  protocol: 'anthropic-compat',
  enabled: true,
  apiKey: 'sk-ant-test-123',
  baseUrl: 'https://api.anthropic.com/v1',
  models: [
    {
      id: 'claude-sonnet-4-20250514',
      label: 'claude-sonnet-4-20250514',
      enabled: true,
      capabilities: ['vision', 'thinking', 'tools']
    }
  ]
};

describe('anthropicProvider', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('发送规范 Anthropic 请求头并构建交替消息、工具与图片块，正确解析 thinking/text/input_json_delta 流', async () => {
    let capturedUrl = '';
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        capturedUrl = String(input);
        capturedHeaders = (init?.headers as Record<string, string>) ?? {};
        capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return createSseResponse([
          `event: message_start\ndata: ${JSON.stringify({
            type: 'message_start',
            message: { usage: { input_tokens: 100 } }
          })}\n\n`,
          `event: content_block_start\ndata: ${JSON.stringify({
            type: 'content_block_start',
            index: 0,
            content_block: { type: 'thinking', thinking: '' }
          })}\n\n`,
          `event: content_block_delta\ndata: ${JSON.stringify({
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'thinking_delta', thinking: '先核查页面元素。' }
          })}\n\n`,
          `event: content_block_stop\ndata: ${JSON.stringify({
            type: 'content_block_stop',
            index: 0
          })}\n\n`,
          `event: content_block_start\ndata: ${JSON.stringify({
            type: 'content_block_start',
            index: 1,
            content_block: { type: 'text', text: '' }
          })}\n\n`,
          `event: content_block_delta\ndata: ${JSON.stringify({
            type: 'content_block_delta',
            index: 1,
            delta: { type: 'text_delta', text: '正在定位按钮' }
          })}\n\n`,
          `event: content_block_stop\ndata: ${JSON.stringify({
            type: 'content_block_stop',
            index: 1
          })}\n\n`,
          `event: content_block_start\ndata: ${JSON.stringify({
            type: 'content_block_start',
            index: 2,
            content_block: { type: 'tool_use', id: 'toolu_1', name: 'find', input: {} }
          })}\n\n`,
          `event: content_block_delta\ndata: ${JSON.stringify({
            type: 'content_block_delta',
            index: 2,
            delta: { type: 'input_json_delta', partial_json: '{"que' }
          })}\n\n`,
          `event: content_block_delta\ndata: ${JSON.stringify({
            type: 'content_block_delta',
            index: 2,
            delta: { type: 'input_json_delta', partial_json: 'ry":"提交"}' }
          })}\n\n`,
          `event: content_block_stop\ndata: ${JSON.stringify({
            type: 'content_block_stop',
            index: 2
          })}\n\n`,
          `event: message_delta\ndata: ${JSON.stringify({
            type: 'message_delta',
            delta: { stop_reason: 'tool_use' },
            usage: { output_tokens: 45 }
          })}\n\n`,
          `event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`
        ]);
      })
    );

    const events: LlmStreamEvent[] = [];
    const res = await streamCompletion(
      {
        provider: ANTHROPIC_PROVIDER,
        modelId: 'claude-sonnet-4-20250514',
        systemPrompt: '主系统指令',
        reasoningParams: { thinking: { type: 'enabled', budget_tokens: 4096 } },
        temperature: 0.2,
        tools: ALL_ENGINE_TOOLS.slice(0, 2).map((t) => t.definition),
        messages: [
          { role: 'system', parts: [{ type: 'text', text: '补充约束' }] },
          {
            role: 'user',
            parts: [
              { type: 'text', text: '看图分析' },
              { type: 'image', mimeType: 'image/png', dataBase64: 'USER_IMG' }
            ]
          },
          {
            role: 'assistant',
            parts: [
              {
                type: 'tool_call',
                call: { id: 'toolu_prev', name: 'computer', args: { action: 'screenshot' } }
              }
            ]
          },
          {
            role: 'tool',
            parts: [
              {
                type: 'tool_result',
                toolCallId: 'toolu_prev',
                toolName: 'computer',
                ok: true,
                text: '截图成功',
                imageBase64: 'TOOL_IMG',
                imageMimeType: 'image/jpeg'
              }
            ]
          }
        ]
      },
      (ev) => events.push(ev)
    );

    expect(capturedUrl).toBe('https://api.anthropic.com/v1/messages');
    expect(capturedHeaders['x-api-key']).toBe('sk-ant-test-123');
    expect(capturedHeaders['anthropic-version']).toBe('2023-06-01');
    expect(capturedHeaders['anthropic-dangerous-direct-browser-access']).toBe('true');

    expect(capturedBody.system).toBe('主系统指令\n\n补充约束');
    // 启用 thinking 时应省略 temperature 并保证 max_tokens > budget_tokens
    expect(capturedBody.temperature).toBeUndefined();
    expect(capturedBody.thinking).toEqual({ type: 'enabled', budget_tokens: 4096 });
    expect(Number(capturedBody.max_tokens)).toBeGreaterThan(4096);

    const sentTools = capturedBody.tools as Array<{ input_schema?: unknown }>;
    expect(sentTools).toHaveLength(2);
    expect(sentTools[0]).toHaveProperty('input_schema');

    const sentMsgs = capturedBody.messages as Array<{
      role: string;
      content: Array<Record<string, unknown>>;
    }>;
    expect(sentMsgs.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(sentMsgs[0].content[1]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: 'USER_IMG' }
    });
    expect(sentMsgs[2].content[0]).toEqual({
      type: 'tool_result',
      tool_use_id: 'toolu_prev',
      is_error: false,
      content: [
        { type: 'text', text: '截图成功' },
        {
          type: 'image',
          source: { type: 'base64', media_type: 'image/jpeg', data: 'TOOL_IMG' }
        }
      ]
    });

    expect(res.thinking).toBe('先核查页面元素。');
    expect(res.text).toBe('正在定位按钮');
    expect(res.stopReason).toBe('tool_use');
    expect(res.toolCalls).toEqual([
      { id: 'toolu_1', name: 'find', args: { query: '提交' } }
    ]);
    expect(res.usage).toEqual({
      inputTokens: 100,
      outputTokens: 45,
      totalTokens: 145
    });
    expect(events.some((e) => e.type === 'thinking_delta')).toBe(true);
    expect(events.some((e) => e.type === 'done' && e.stopReason === 'tool_use')).toBe(true);
  });

  it('pingAnthropicProvider 与 fetchAnthropicModels 正确解析模型列表与中转 404 错误提示', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          createJsonResponse({
            data: [
              { id: 'claude-sonnet-4-20250514', display_name: 'Claude Sonnet 4' },
              { id: 'claude-3-5-haiku-20241022' }
            ]
          })
        )
        .mockResolvedValueOnce(createJsonResponse({}, 200))
        .mockResolvedValueOnce(createJsonResponse({ error: { message: 'Not Found' } }, 404))
    );

    const modelsRes = await fetchProviderModels(ANTHROPIC_PROVIDER);
    expect(modelsRes.ok).toBe(true);
    expect(modelsRes.models).toHaveLength(2);
    expect(modelsRes.models[0].capabilities).toContain('vision');
    expect(modelsRes.models[0].capabilities).toContain('thinking');

    const okPing = await pingProvider(ANTHROPIC_PROVIDER);
    expect(okPing.ok).toBe(true);

    const relay404 = await fetchProviderModels({
      ...ANTHROPIC_PROVIDER,
      name: '自建中转',
      baseUrl: 'https://relay.example.com/v1'
    });
    expect(relay404.ok).toBe(false);
    expect(relay404.error).toContain('/models');

    expect(
      checkProviderCredentials({ ...ANTHROPIC_PROVIDER, apiKey: '' }).ok
    ).toBe(false);
  });

  it('anthropic-compat 深合并 extraParams 与 reasoningParams，启用 thinking 时自动抬高 max_tokens 并移除 temperature', async () => {
    const captureAnthropicBody = async (options: {
      maxOutputTokens?: number;
      extraParams?: Record<string, unknown>;
      reasoningParams?: Record<string, unknown>;
    }) => {
      let capturedBody: Record<string, unknown> = {};
      vi.stubGlobal(
        'fetch',
        vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
          capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
          return createSseResponse([
            `event: message_delta\ndata: ${JSON.stringify({
              type: 'message_delta',
              delta: { stop_reason: 'end_turn' }
            })}\n\n`,
            `event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`
          ]);
        })
      );
      await streamCompletion(
        {
          provider: ANTHROPIC_PROVIDER,
          modelId: 'claude-sonnet-4-20250514',
          temperature: 0.3,
          maxOutputTokens: options.maxOutputTokens,
          extraParams: options.extraParams,
          reasoningParams: options.reasoningParams,
          messages: [{ role: 'user', parts: [{ type: 'text', text: 'hi' }] }]
        },
        () => {}
      );
      return capturedBody;
    };

    const disabledBody = await captureAnthropicBody({
      extraParams: { metadata: { user_id: 'u1' } },
      reasoningParams: { thinking: { type: 'disabled' } }
    });
    expect(disabledBody.thinking).toEqual({ type: 'disabled' });
    expect(disabledBody.temperature).toBe(0.3);
    expect(disabledBody.metadata).toEqual({ user_id: 'u1' });

    const lowBody = await captureAnthropicBody({
      maxOutputTokens: 2048,
      extraParams: { thinking: { type: 'enabled', budget_tokens: 1024 } },
      reasoningParams: { thinking: { type: 'enabled', budget_tokens: 4096 } }
    });
    expect(lowBody.thinking).toEqual({ type: 'enabled', budget_tokens: 4096 });
    expect(lowBody).not.toHaveProperty('temperature');
    expect(Number(lowBody.max_tokens)).toBeGreaterThan(4096);

    const highBody = await captureAnthropicBody({
      maxOutputTokens: 8192,
      reasoningParams: { thinking: { type: 'enabled', budget_tokens: 16384 } }
    });
    expect(highBody.thinking).toEqual({ type: 'enabled', budget_tokens: 16384 });
    expect(Number(highBody.max_tokens)).toBe(20480);
  });
});
