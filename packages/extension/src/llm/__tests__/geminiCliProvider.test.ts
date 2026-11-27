import { describe, expect, it, vi } from 'vitest';
import type {
  BridgeCliPortResponse,
  LlmStreamEvent,
  ProviderConfig
} from '@gemini-chrome/shared';
import { ALL_ENGINE_TOOLS } from '../../engine/toolRegistry';
import {
  buildCliPrompt,
  extractCliToolCalls,
  fetchGeminiCliModels,
  pingGeminiCliProvider,
  streamGeminiCliCompletion
} from '../providers/geminiCliProvider';

const CLI_PROVIDER: ProviderConfig = {
  id: 'local-gemini-cli',
  name: '本地 Gemini CLI',
  protocol: 'gemini-cli',
  enabled: true,
  models: [
    {
      id: 'gemini-3.5-flash',
      label: 'gemini-3.5-flash',
      enabled: true,
      capabilities: ['vision', 'thinking', 'tools']
    }
  ]
};

function createMockCliPort() {
  const messageListeners: Array<(msg: unknown) => void> = [];
  const disconnectListeners: Array<() => void> = [];
  const posted: unknown[] = [];

  const port = {
    name: 'gemini-cli-stream',
    postMessage: vi.fn((msg: unknown) => {
      posted.push(msg);
    }),
    disconnect: vi.fn(),
    onMessage: {
      addListener: vi.fn((fn: (msg: unknown) => void) => {
        messageListeners.push(fn);
      })
    },
    onDisconnect: {
      addListener: vi.fn((fn: () => void) => {
        disconnectListeners.push(fn);
      })
    }
  } as unknown as chrome.runtime.Port;

  return {
    port,
    posted,
    emitResponse: (msg: BridgeCliPortResponse) => {
      for (const fn of [...messageListeners]) {
        fn(msg);
      }
    },
    triggerDisconnect: () => {
      for (const fn of [...disconnectListeners]) {
        fn();
      }
    }
  };
}

describe('geminiCliProvider', () => {
  it('buildCliPrompt 正确序列化多轮 tool_result 与工具调用协议说明', () => {
    const { systemPrompt, prompt } = buildCliPrompt({
      provider: CLI_PROVIDER,
      modelId: 'gemini-3.5-flash',
      systemPrompt: '主系统指令',
      tools: ALL_ENGINE_TOOLS.slice(0, 2).map((t) => t.definition),
      messages: [
        { role: 'user', parts: [{ type: 'text', text: '读取当前页' }] },
        {
          role: 'assistant',
          parts: [
            {
              type: 'tool_call',
              call: { id: 'c1', name: 'read_page', args: { filter: 'interactive' } }
            }
          ]
        },
        {
          role: 'tool',
          parts: [
            {
              type: 'tool_result',
              toolCallId: 'c1',
              toolName: 'read_page',
              ok: true,
              text: '- button "提交" [ref=ref_1]'
            }
          ]
        }
      ]
    });

    expect(systemPrompt).toContain('主系统指令');
    expect(systemPrompt).toContain('```gemini_tool_call');
    expect(systemPrompt).toContain('read_page');
    expect(prompt).toContain('[用户]\n读取当前页');
    expect(prompt).toContain('[助手]');
    expect(prompt).toContain('[工具执行结果]\n[read_page (成功)]');
  });

  it('extractCliToolCalls 解析结构化调用块并剥离原始 JSON 块，且容错非法 JSON', () => {
    const raw = [
      '我先查看页面交互元素。',
      '```gemini_tool_call',
      '{"name": "read_page", "args": {"filter": "interactive"}}',
      '```',
      '```gemini_tool_call',
      '{not-valid-json',
      '```',
      '请稍等。'
    ].join('\n');

    const { cleanText, toolCalls } = extractCliToolCalls(raw);
    expect(toolCalls).toHaveLength(1);
    expect(toolCalls[0].name).toBe('read_page');
    expect(toolCalls[0].args).toEqual({ filter: 'interactive' });
    expect(cleanText).toContain('我先查看页面交互元素。');
    expect(cleanText).not.toContain('"name": "read_page"');
    // 非法块保留而不抛异常
    expect(cleanText).toContain('{not-valid-json');
  });

  it('streamGeminiCliCompletion 支持流式输出、tool_use 解析及 AbortSignal 发送 CLI_RUN_ABORT', async () => {
    const mockPort = createMockCliPort();
    const events: LlmStreamEvent[] = [];

    const runPromise = streamGeminiCliCompletion(
      {
        provider: CLI_PROVIDER,
        modelId: 'gemini-3.5-flash',
        messages: [{ role: 'user', parts: [{ type: 'text', text: '点击登录' }] }]
      },
      (ev) => events.push(ev),
      { portFactory: () => mockPort.port }
    );

    expect(mockPort.posted).toHaveLength(1);
    const startReq = mockPort.posted[0] as { type: string; runId: string; modelId: string };
    expect(startReq.type).toBe('CLI_RUN_START');
    expect(startReq.modelId).toBe('gemini-3.5-flash');

    mockPort.emitResponse({
      type: 'CLI_STREAM_EVENT',
      event: { runId: startReq.runId, kind: 'thinking_delta', text: '准备定位按钮' }
    });
    mockPort.emitResponse({
      type: 'CLI_STREAM_EVENT',
      event: {
        runId: startReq.runId,
        kind: 'text_delta',
        text: '正在查找\n```gemini_tool_call\n{"name":"find","args":{"query":"登录"}}\n```'
      }
    });
    mockPort.emitResponse({
      type: 'CLI_STREAM_EVENT',
      event: {
        runId: startReq.runId,
        kind: 'done',
        usage: { inputTokens: 80, outputTokens: 25, totalTokens: 105 }
      }
    });

    const result = await runPromise;
    expect(result.thinking).toBe('准备定位按钮');
    expect(result.text).toBe('正在查找');
    expect(result.stopReason).toBe('tool_use');
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls[0].name).toBe('find');
    expect(result.usage?.totalTokens).toBe(105);
    expect(events.some((e) => e.type === 'tool_call')).toBe(true);

    // AbortSignal 中断场景
    const abortPort = createMockCliPort();
    const abortCtrl = new AbortController();
    const abortedPromise = streamGeminiCliCompletion(
      {
        provider: CLI_PROVIDER,
        modelId: 'gemini-3.5-flash',
        messages: [{ role: 'user', parts: [{ type: 'text', text: '取消测试' }] }],
        signal: abortCtrl.signal
      },
      () => {},
      { portFactory: () => abortPort.port }
    );

    const abortStart = abortPort.posted[0] as { runId: string };
    abortCtrl.abort();
    const abortedRes = await abortedPromise;
    expect(abortedRes.stopReason).toBe('aborted');
    expect(abortPort.posted).toContainEqual({
      type: 'CLI_RUN_ABORT',
      runId: abortStart.runId
    });
  });

  it('pingGeminiCliProvider 与 fetchGeminiCliModels 返回真实 CLI 状态与模型列表', async () => {
    const pingOk = await pingGeminiCliProvider(CLI_PROVIDER, {
      sendRuntimeMessage: async () => ({
        installed: true,
        version: '0.51.0',
        latencyMs: 32
      })
    });
    expect(pingOk.ok).toBe(true);
    expect(pingOk.latencyMs).toBe(32);
    expect(pingOk.message).toContain('0.51.0');

    const modelsRes = await fetchGeminiCliModels(CLI_PROVIDER, {
      sendRuntimeMessage: async () => ({
        installed: true,
        version: '0.51.0',
        latencyMs: 28
      })
    });
    expect(modelsRes.ok).toBe(true);
    expect(modelsRes.models.some((m) => m.id === 'gemini-3.5-flash')).toBe(true);
    expect(modelsRes.models.some((m) => m.id === 'gemini-3.1-pro-preview')).toBe(true);
  });

  it('流式分片切开 gemini_tool_call 与普通代码块时隐藏工具 JSON 且正常透传普通代码', async () => {
    const mockPort = createMockCliPort();
    const streamedDeltas: string[] = [];

    const runPromise = streamGeminiCliCompletion(
      {
        provider: CLI_PROVIDER,
        modelId: 'gemini-3.5-flash',
        messages: [{ role: 'user', parts: [{ type: 'text', text: '分析并点击' }] }]
      },
      (ev) => {
        if (ev.type === 'text_delta') {
          streamedDeltas.push(ev.text);
        }
      },
      { portFactory: () => mockPort.port }
    );

    const startReq = mockPort.posted[0] as { runId: string };
    const chunks = [
      '先看一段示例代码：\n```ts\nconst ok = ',
      'true;\n```\n接下来读取页面\n`',
      '``gem',
      'ini_tool_call\n{"name":"read_page",',
      '"args":{"filter":"interactive"}}\n```',
      '\n已完成解析。'
    ];

    for (const chunk of chunks) {
      mockPort.emitResponse({
        type: 'CLI_STREAM_EVENT',
        event: { runId: startReq.runId, kind: 'text_delta', text: chunk }
      });
    }
    mockPort.emitResponse({
      type: 'CLI_STREAM_EVENT',
      event: { runId: startReq.runId, kind: 'done' }
    });

    const res = await runPromise;
    const streamedJoined = streamedDeltas.join('');

    expect(streamedJoined).toContain('```ts\nconst ok = true;\n```');
    expect(streamedJoined).toContain('已完成解析。');
    expect(streamedJoined).not.toContain('gemini_tool_call');
    expect(streamedJoined).not.toContain('"read_page"');
    expect(res.toolCalls).toHaveLength(1);
    expect(res.toolCalls[0].name).toBe('read_page');
    expect(res.stopReason).toBe('tool_use');
  });

  it('gemini-cli 忽略 thinkingLevel 参数且不向宿主透传思考配置', async () => {
    const mockPort = createMockCliPort();

    const runPromise = streamGeminiCliCompletion(
      {
        provider: CLI_PROVIDER,
        modelId: 'gemini-3.5-flash',
        thinkingLevel: 'high',
        messages: [{ role: 'user', parts: [{ type: 'text', text: '测试' }] }]
      },
      () => {},
      { portFactory: () => mockPort.port }
    );

    const startReq = mockPort.posted[0] as Record<string, unknown>;
    expect(startReq).not.toHaveProperty('thinkingLevel');
    expect(startReq).not.toHaveProperty('thinkingConfig');

    mockPort.emitResponse({
      type: 'CLI_STREAM_EVENT',
      event: { runId: String(startReq.runId), kind: 'text_delta', text: 'ok' }
    });
    mockPort.emitResponse({
      type: 'CLI_STREAM_EVENT',
      event: { runId: String(startReq.runId), kind: 'done' }
    });

    const result = await runPromise;
    expect(result.text).toBe('ok');
  });
});
