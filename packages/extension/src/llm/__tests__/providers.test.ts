import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getT } from '../../i18n';
import {
  createProviderFromPreset,
  DEFAULT_AGENT_CONFIG,
  DEFAULT_SECURITY_CONFIG,
  PROVIDER_PRESETS,
  type LlmStreamEvent,
  type ProviderConfig
} from '@gemini-chrome/shared';
import { SETTINGS_STORAGE_KEY } from '../../engine/securityGuard';
import { ALL_ENGINE_TOOLS, ToolRegistry } from '../../engine/toolRegistry';
import { inferModelCapabilities, isLocalhostUrl } from '../providers/shared';
import {
  checkProviderCredentials,
  fetchProviderModels,
  pingProvider,
  resolveProviderAndModel,
  streamCompletion
} from '../providerHub';

function createSseResponse(lines: string[], status = 200): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const line of lines) {
        controller.enqueue(encoder.encode(line));
      }
      controller.close();
    }
  });
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/event-stream' }
  });
}

function createJsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

const GEMINI_PROVIDER: ProviderConfig = {
  id: 'google-ai-studio',
  name: 'Google AI Studio',
  protocol: 'gemini-api',
  enabled: true,
  apiKey: 'test-gemini-key',
  baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  models: [
    {
      id: 'gemini-2.5-pro',
      label: 'gemini-2.5-pro',
      enabled: true,
      capabilities: ['vision', 'thinking', 'tools']
    }
  ]
};

const VERTEX_PROVIDER: ProviderConfig = {
  id: 'google-vertex-ai',
  name: 'Google Vertex AI',
  protocol: 'vertex-ai',
  enabled: true,
  apiKey: 'vertex-bearer-token',
  gcpProjectId: 'proj-123',
  gcpLocation: 'global',
  vertexAuthMode: 'bearer-token',
  models: [
    {
      id: 'gemini-2.5-pro',
      label: 'gemini-2.5-pro',
      enabled: true,
      capabilities: ['vision', 'thinking', 'tools']
    }
  ]
};

const OPENAI_PROVIDER: ProviderConfig = {
  id: 'openai-compat-relay',
  name: 'OpenAI 兼容中转',
  protocol: 'openai-compat',
  enabled: true,
  apiKey: 'sk-relay-key',
  baseUrl: 'https://relay.example.com/v1/',
  models: [
    {
      id: 'gemini-2.5-pro',
      label: 'gemini-2.5-pro',
      enabled: true,
      capabilities: ['vision', 'thinking', 'tools']
    }
  ]
};

describe('providers & providerHub', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('Gemini API 流式解析 thinking + text + functionCall，并把工具截图作为 inlineData 回传', async () => {
    let capturedBody: Record<string, unknown> = {};
    let capturedUrl = '';
    let capturedHeaders: HeadersInit | undefined;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = init?.headers;
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return createSseResponse([
        `data: ${JSON.stringify({
          candidates: [{ content: { parts: [{ thought: true, text: '先查看页面。' }] } }]
        })}\n\n`,
        `data: ${JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  { text: '准备调用工具' },
                  { functionCall: { name: 'read_page', args: { filter: 'interactive' } } }
                ]
              },
              finishReason: 'STOP'
            }
          ],
          usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 30, totalTokenCount: 150 }
        })}\n\n`,
        'data: [DONE]\n\n'
      ]);
    });
    vi.stubGlobal('fetch', fetchMock);

    const events: LlmStreamEvent[] = [];
    const res = await streamCompletion(
      {
        provider: GEMINI_PROVIDER,
        modelId: 'gemini-2.5-pro',
        systemPrompt: '系统提示',
        reasoningParams: {
          generationConfig: {
            thinkingConfig: { includeThoughts: true, thinkingBudget: 8192 }
          }
        },
        messages: [
          { role: 'user', parts: [{ type: 'text', text: '截图并读取页面' }] },
          {
            role: 'assistant',
            parts: [
              {
                type: 'tool_call',
                call: { id: 'c1', name: 'computer', args: { action: 'screenshot' } }
              }
            ]
          },
          {
            role: 'tool',
            parts: [
              {
                type: 'tool_result',
                toolCallId: 'c1',
                toolName: 'computer',
                ok: true,
                text: '已截图',
                imageBase64: 'AAAA',
                imageMimeType: 'image/png'
              }
            ]
          }
        ]
      },
      (ev) => events.push(ev)
    );

    expect(capturedUrl).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse'
    );
    expect((capturedHeaders as Record<string, string>)['x-goog-api-key']).toBe(
      'test-gemini-key'
    );
    expect(
      (
        capturedBody?.generationConfig as {
          thinkingConfig?: { includeThoughts?: boolean; thinkingBudget?: number };
        }
      )?.thinkingConfig
    ).toEqual({ includeThoughts: true, thinkingBudget: 8192 });

    // 验证 tool_result 截图紧跟 functionResponse 回传
    const contents = capturedBody?.contents as Array<{
      role: string;
      parts: Array<Record<string, unknown>>;
    }>;
    const lastUserParts = contents[contents.length - 1].parts;
    expect(lastUserParts[0]).toHaveProperty('functionResponse');
    expect(lastUserParts[1]).toEqual({
      inlineData: { mimeType: 'image/png', data: 'AAAA' }
    });

    expect(res.thinking).toBe('先查看页面。');
    expect(res.text).toBe('准备调用工具');
    expect(res.toolCalls).toHaveLength(1);
    expect(res.toolCalls[0].name).toBe('read_page');
    expect(res.stopReason).toBe('tool_use');
    expect(res.usage?.totalTokens).toBe(150);
    expect(events.some((e) => e.type === 'thinking_delta')).toBe(true);
    expect(events.some((e) => e.type === 'done' && e.stopReason === 'tool_use')).toBe(true);
  });

  it('Vertex AI 正确拼接 global 与区域端点并校验凭证', async () => {
    let capturedUrl = '';
    let capturedHeaders: Record<string, string> = {};
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        capturedUrl = String(input);
        capturedHeaders = (init?.headers as Record<string, string>) ?? {};
        return createSseResponse([
          `data: ${JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'Vertex ok' }] }, finishReason: 'STOP' }]
          })}\n\n`
        ]);
      })
    );

    const res = await streamCompletion(
      {
        provider: VERTEX_PROVIDER,
        modelId: 'gemini-2.5-pro',
        messages: [{ role: 'user', parts: [{ type: 'text', text: 'hi' }] }]
      },
      () => {}
    );

    expect(capturedUrl).toBe(
      'https://aiplatform.googleapis.com/v1/projects/proj-123/locations/global/publishers/google/models/gemini-2.5-pro:streamGenerateContent?alt=sse'
    );
    expect(capturedHeaders.Authorization).toBe('Bearer vertex-bearer-token');
    expect(res.text).toBe('Vertex ok');

    // 直连模式缺少 Bearer Token 报错
    const noTokenDirect: ProviderConfig = {
      ...VERTEX_PROVIDER,
      apiKey: '',
      baseUrl: ''
    };
    const cred = checkProviderCredentials(noTokenDirect);
    expect(cred.ok).toBe(false);
    expect(cred.reason).toContain('Bearer Token');

    // adc-proxy 且配了自定义代理 baseUrl 允许透传
    const adcWithProxy: ProviderConfig = {
      ...VERTEX_PROVIDER,
      apiKey: '',
      vertexAuthMode: 'adc-proxy',
      baseUrl: 'http://127.0.0.1:8080/vertex'
    };
    expect(checkProviderCredentials(adcWithProxy).ok).toBe(true);
  });

  it('OpenAI 兼容流式增量拼接分片 tool_calls 并安全降级非 JSON 参数', async () => {
    let capturedUrl = '';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        capturedUrl = String(input);
        return createSseResponse([
          `data: ${JSON.stringify({
            choices: [{ delta: { reasoning_content: '思考中' } }]
          })}\n\n`,
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  content: '即将查找',
                  tool_calls: [
                    { index: 0, id: 'call_a', function: { name: 'find', arguments: '{"que' } },
                    { index: 1, id: 'call_b', function: { name: 'read_page', arguments: '{broken' } }
                  ]
                }
              }
            ]
          })}\n\n`,
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    { index: 0, function: { arguments: 'ry":"登录"}' } }
                  ]
                },
                finish_reason: 'tool_calls'
              }
            ]
          })}\n\n`,
          'data: [DONE]\n\n'
        ]);
      })
    );

    const res = await streamCompletion(
      {
        provider: OPENAI_PROVIDER,
        modelId: 'gemini-2.5-pro',
        messages: [{ role: 'user', parts: [{ type: 'text', text: '找登录按钮' }] }]
      },
      () => {}
    );

    expect(capturedUrl).toBe('https://relay.example.com/v1/chat/completions');
    expect(res.thinking).toBe('思考中');
    expect(res.text).toBe('即将查找');
    expect(res.stopReason).toBe('tool_use');
    expect(res.toolCalls).toHaveLength(2);
    expect(res.toolCalls[0]).toEqual({
      id: 'call_a',
      name: 'find',
      args: { query: '登录' }
    });
    expect(res.toolCalls[1]).toEqual({
      id: 'call_b',
      name: 'read_page',
      args: { _raw: '{broken' }
    });
  });

  it('pingProvider 与 fetchProviderModels 处理正常模型拉取、错误码与未激活协议提示', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        // Gemini 拉取模型列表
        .mockResolvedValueOnce(
          createJsonResponse({
            models: [
              {
                name: 'models/gemini-2.5-pro',
                displayName: 'Gemini 2.5 Pro',
                supportedGenerationMethods: ['generateContent'],
                inputTokenLimit: 1000000
              },
              {
                name: 'models/text-embedding-004',
                supportedGenerationMethods: ['embedContent']
              }
            ]
          })
        )
        // Gemini ping 401
        .mockResolvedValueOnce(
          createJsonResponse({ error: { message: 'API key not valid' } }, 401)
        )
        // OpenAI ping 200
        .mockResolvedValueOnce(createJsonResponse({ data: [{ id: 'gpt-4o' }] }, 200))
    );

    const modelsRes = await fetchProviderModels(GEMINI_PROVIDER);
    expect(modelsRes.ok).toBe(true);
    // 保留完整模型列表，但非 generateContent 模型不标记 tools/vision/thinking
    expect(modelsRes.models).toHaveLength(2);
    expect(modelsRes.models[0].id).toBe('gemini-2.5-pro');
    expect(modelsRes.models[0].capabilities).toContain('thinking');
    expect(modelsRes.models[1].id).toBe('text-embedding-004');
    expect(modelsRes.models[1].capabilities).toEqual([]);

    const badPing = await pingProvider(GEMINI_PROVIDER);
    expect(badPing.ok).toBe(false);
    expect(badPing.statusCode).toBe(401);
    expect(badPing.error).toContain('凭证无效');

    const okOpenAiPing = await pingProvider(OPENAI_PROVIDER);
    expect(okOpenAiPing.ok).toBe(true);

    // 未激活协议返回自然中文提示
    const cliPing = await pingProvider({
      id: 'cli',
      name: 'CLI',
      protocol: 'gemini-cli',
      enabled: true,
      models: []
    });
    expect(cliPing.ok).toBe(false);
    expect(cliPing.error).toContain('本地 Gemini CLI 桥接');

    const webProviderDisabledBuild: ProviderConfig = {
      id: 'web',
      name: 'Web',
      protocol: 'gemini-web-experimental',
      enabled: true,
      models: []
    };
    const webPing = await pingProvider(webProviderDisabledBuild);
    expect(webPing.ok).toBe(false);
    expect(webPing.error).toBe(getT()('runtime.provider.experimentalWebDisabled'));

    const webFetch = await fetchProviderModels(webProviderDisabledBuild);
    expect(webFetch.ok).toBe(false);
    expect(webFetch.error).toBe(getT()('runtime.provider.experimentalWebDisabled'));

    expect(
      resolveProviderAndModel([GEMINI_PROVIDER], {
        providerId: 'google-ai-studio',
        modelId: 'gemini-2.5-pro'
      })?.modelId
    ).toBe('gemini-2.5-pro');
  });

  it('find 工具单主模型优先跟随 navigator，并校验真实 ref 与失败降级 local_fallback', async () => {
    const smallFastProvider: ProviderConfig = {
      ...GEMINI_PROVIDER,
      models: [
        {
          id: 'gemini-3.5-flash',
          label: 'gemini-3.5-flash',
          enabled: true,
          capabilities: ['vision', 'thinking', 'tools']
        },
        {
          id: 'gemini-3.5-flash-lite',
          label: 'gemini-3.5-flash-lite',
          enabled: true,
          capabilities: ['vision', 'tools']
        }
      ]
    };

    const executeScriptMock = vi.fn(async (_opts: unknown, ..._rest: unknown[]) => [
      {
        result: {
          missing: false,
          payload: {
            pageContent: '- button "立即登录" [ref=ref_2] (x=320, y=480)\n- link "忘记密码" [ref=ref_3] (x=400, y=520)',
            viewport: { width: 1280, height: 800, devicePixelRatio: 1, scrollX: 0, scrollY: 0 },
            truncated: false,
            totalChars: 80,
            refCount: 2,
            fileInputRefs: [],
            // 供降级调用 localSemanticSearch 时复用
            query: '登录',
            matches: [
              {
                refId: 'ref_2',
                role: 'button',
                name: '立即登录',
                score: 90,
                reason: '本地匹配',
                center: { x: 320, y: 480 }
              }
            ],
            rerankPending: false,
            rerankHookNote: 'local'
          }
        }
      }
    ]);

    const testConfig = {
      ...DEFAULT_AGENT_CONFIG,
      roles: {
        ...DEFAULT_AGENT_CONFIG.roles,
        navigator: { providerId: 'google-ai-studio', modelId: 'gemini-3.5-flash' }
      }
    };

    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn(async () => ({
            [SETTINGS_STORAGE_KEY]: {
              security: DEFAULT_SECURITY_CONFIG,
              agentConfig: testConfig,
              providers: [smallFastProvider]
            }
          }))
        }
      },
      tabs: {
        get: vi.fn(async () => ({
          id: 1,
          url: 'https://github.com/login',
          title: 'Sign in',
          windowId: 1,
          groupId: 10
        })),
        query: vi.fn(async () => [])
      },
      scripting: {
        executeScript: executeScriptMock
      }
    });

    // 模型返回包含 1 个真实 ref_2 和 1 个幻觉 ref_999，应自动剔除 ref_999
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          createSseResponse([
            `data: ${JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: '```json\n[{"refId":"ref_999","reason":"幻觉"},{"refId":"ref_2","reason":"匹配登录按钮"}]\n```'
                      }
                    ]
                  }
                }
              ]
            })}\n\n`
          ])
        )
        // 第二次请求模拟模型超时/异常，触发 local_fallback
        .mockRejectedValueOnce(new Error('network timeout'))
    );

    const registry = new ToolRegistry(ALL_ENGINE_TOOLS);
    const llmRes = await registry.executeTool({
      toolName: 'find',
      input: { query: '登录按钮' },
      tabId: 1,
      sessionId: 'sess-find-llm'
    });
    expect(llmRes.ok).toBe(true);
    const llmData = llmRes.data as {
      mode: string;
      modelId: string;
      matches: Array<{ refId: string }>;
    };
    expect(llmData.mode).toBe('llm_small_fast');
    expect(llmData.modelId).toBe('gemini-3.5-flash');
    expect(llmData.matches.map((m) => m.refId)).toEqual(['ref_2']);

    const fallbackRes = await registry.executeTool({
      toolName: 'find',
      input: { query: '登录' },
      tabId: 1,
      sessionId: 'sess-find-fallback'
    });
    expect(fallbackRes.ok).toBe(true);
    expect((fallbackRes.data as { mode: string }).mode).toBe('local_fallback');
  });

  it('Gemini 多轮函数调用提取并透传 thoughtSignature，且非 SSE 坏 JSON 抛出 LlmProviderError', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async (_url: RequestInfo | URL, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return createSseResponse([
          `data: ${JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      functionCall: { name: 'read_page', args: { filter: 'interactive' } },
                      thoughtSignature: 'sig_abc_123'
                    }
                  ]
                },
                finishReason: 'STOP'
              }
            ]
          })}\n\n`
        ]);
      })
      .mockImplementationOnce(async (_url: RequestInfo | URL, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return createSseResponse([
          `data: ${JSON.stringify({
            candidates: [{ content: { parts: [{ text: '已完成' }] }, finishReason: 'STOP' }]
          })}\n\n`
        ]);
      })
      .mockResolvedValueOnce(
        new Response('not-valid-json', {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    const firstRes = await streamCompletion(
      {
        provider: GEMINI_PROVIDER,
        modelId: 'gemini-2.5-pro',
        messages: [{ role: 'user', parts: [{ type: 'text', text: '读取页面' }] }]
      },
      () => {}
    );
    expect(firstRes.toolCalls[0].thoughtSignature).toBe('sig_abc_123');

    // 下一轮把上一轮 toolCall 原样放入 assistant 历史，验证请求体中保留 thoughtSignature
    const secondRes = await streamCompletion(
      {
        provider: GEMINI_PROVIDER,
        modelId: 'gemini-2.5-pro',
        messages: [
          { role: 'user', parts: [{ type: 'text', text: '读取页面' }] },
          { role: 'assistant', parts: [{ type: 'tool_call', call: firstRes.toolCalls[0] }] },
          {
            role: 'tool',
            parts: [
              {
                type: 'tool_result',
                toolCallId: firstRes.toolCalls[0].id,
                toolName: 'read_page',
                ok: true,
                text: 'page tree'
              }
            ]
          }
        ]
      },
      () => {}
    );
    expect(secondRes.text).toBe('已完成');
    const secondContents = bodies[1].contents as Array<{
      role: string;
      parts: Array<Record<string, unknown>>;
    }>;
    const assistantPart = secondContents[1].parts[0];
    expect(assistantPart.thoughtSignature).toBe('sig_abc_123');

    await expect(
      streamCompletion(
        {
          provider: GEMINI_PROVIDER,
          modelId: 'gemini-2.5-pro',
          messages: [{ role: 'user', parts: [{ type: 'text', text: '触发坏 JSON' }] }]
        },
        () => {}
      )
    ).rejects.toThrow('响应 JSON 解析失败');
  });

  it('支持 Ollama/localhost 免 Key 放行并透传 modalities 推断跨厂商读图能力', async () => {
    expect(isLocalhostUrl('http://127.0.0.1:11434/v1')).toBe(true);
    expect(isLocalhostUrl('http://localhost:8000/v1')).toBe(true);
    expect(isLocalhostUrl('https://api.openai.com/v1')).toBe(false);

    const ollamaPreset = PROVIDER_PRESETS.find((p) => p.id === 'ollama')!;
    const ollamaProvider = createProviderFromPreset(ollamaPreset, []);
    expect(checkProviderCredentials(ollamaProvider).ok).toBe(true);

    // 重名预设自动生成无冲突 ID
    const secondOllama = createProviderFromPreset(ollamaPreset, ['ollama', 'ollama-2']);
    expect(secondOllama.id).toBe('ollama-3');
    expect(secondOllama.presetId).toBe('ollama');
    expect(PROVIDER_PRESETS).toHaveLength(12);

    let capturedHeaders: Record<string, string> = {};
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        capturedHeaders = (init?.headers as Record<string, string>) ?? {};
        return createJsonResponse({
          data: [
            {
              id: 'custom-multimodal',
              architecture: { input_modalities: ['text', 'image'] }
            },
            { id: 'qwen2.5:14b' }
          ]
        });
      })
    );

    const modelsRes = await fetchProviderModels(ollamaProvider);
    expect(modelsRes.ok).toBe(true);
    expect(capturedHeaders.Authorization).toBeUndefined();
    expect(modelsRes.models[0].capabilities).toContain('vision');

    // 跨厂商读图与纯非对话模型能力推断校验
    expect(inferModelCapabilities('gemini-3.5-flash')).toContain('vision');
    expect(inferModelCapabilities('gpt-4o')).toContain('vision');
    expect(inferModelCapabilities('anthropic/claude-sonnet-4')).toContain('vision');
    expect(inferModelCapabilities('qwen-vl-max')).toContain('vision');
    expect(inferModelCapabilities('glm-4.5v')).toContain('vision');
    expect(inferModelCapabilities('kimi-k2.5')).toContain('vision');

    expect(inferModelCapabilities('deepseek-chat')).not.toContain('vision');
    expect(inferModelCapabilities('deepseek-reasoner')).not.toContain('vision');
    expect(inferModelCapabilities('deepseek-reasoner')).toContain('thinking');

    expect(inferModelCapabilities('gemini-3.5-flash-image')).toEqual([]);
    expect(inferModelCapabilities('imagen-3.0-generate')).toEqual([]);
    expect(inferModelCapabilities('gemini-2.5-flash-tts')).toEqual([]);
    expect(inferModelCapabilities('text-embedding-004')).toEqual([]);
  });

  it('实验模式开关激活后，gemini-web-experimental 未开启时即可探测与拉取模型，但运行前仍校验开启状态', async () => {
    const webProvider: ProviderConfig = {
      id: 'gemini-web-bridge',
      name: 'Gemini 网页桥接',
      protocol: 'gemini-web-experimental',
      enabled: false,
      models: [
        {
          id: 'gemini-web-session',
          label: '网页会话（实验）',
          enabled: true,
          capabilities: ['vision', 'tools']
        }
      ]
    };

    try {
      vi.stubGlobal('__ENABLE_EXPERIMENTAL_WEB_BRIDGE__', true);

      // 开关未手动打开时，凭证校验与发起对话仍被拒绝
      const disabledCred = checkProviderCredentials(webProvider);
      expect(disabledCred.ok).toBe(false);
      expect(disabledCred.code).toBe('disabled');
      await expect(
        streamCompletion(
          {
            provider: webProvider,
            modelId: 'gemini-web-session',
            messages: [{ role: 'user', parts: [{ type: 'text', text: 'hi' }] }]
          },
          () => {}
        )
      ).rejects.toThrow(
        getT()('runtime.provider.disabled', { name: webProvider.name })
      );

      // 未开启时允许先拉取模型列表与探测网页连接状态（兼容不含 tabs.create 的精简 mock）
      const disabledModelsRes = await fetchProviderModels(webProvider);
      expect(disabledModelsRes.ok).toBe(true);
      expect(disabledModelsRes.models[0].id).toBe('gemini-web-session');

      vi.stubGlobal('chrome', {
        tabs: {
          query: vi.fn(async () => [])
        }
      });
      const disabledNoTabPing = await pingProvider(webProvider);
      expect(disabledNoTabPing.ok).toBe(false);
      expect(disabledNoTabPing.error).toContain('未检测到已打开的网页会话标签页');

      vi.stubGlobal('chrome', {
        tabs: {
          query: vi.fn(async () => [{ id: 10, active: true }])
        },
        scripting: {
          executeScript: vi.fn(async () => [{ result: { ready: true } }])
        }
      });
      const disabledReadyPing = await pingProvider(webProvider);
      expect(disabledReadyPing.ok).toBe(true);

      // 用户显式启用后放行凭证校验，也可正常拉取与探测
      const enabledWebProvider: ProviderConfig = { ...webProvider, enabled: true };
      expect(checkProviderCredentials(enabledWebProvider).ok).toBe(true);

      const modelsRes = await fetchProviderModels(enabledWebProvider);
      expect(modelsRes.ok).toBe(true);
      expect(modelsRes.models[0].id).toBe('gemini-web-session');

      vi.stubGlobal('chrome', {
        tabs: {
          query: vi.fn(async () => [])
        }
      });
      const noTabPing = await pingProvider(enabledWebProvider);
      expect(noTabPing.ok).toBe(false);
      expect(noTabPing.error).toContain('未检测到已打开的网页会话标签页');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('gemini-api 与 vertex-ai 深合并 extraParams 与 reasoningParams，后者优先覆盖', async () => {
    const captureBodyFor = async (
      provider: ProviderConfig,
      modelId: string,
      extraParams?: Record<string, unknown>,
      reasoningParams?: Record<string, unknown>
    ) => {
      let capturedBody: Record<string, unknown> = {};
      vi.stubGlobal(
        'fetch',
        vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
          capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
          return createSseResponse([
            `data: ${JSON.stringify({
              candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }]
            })}\n\n`,
            'data: [DONE]\n\n'
          ]);
        })
      );
      await streamCompletion(
        {
          provider,
          modelId,
          maxOutputTokens: 8192,
          extraParams,
          reasoningParams,
          messages: [{ role: 'user', parts: [{ type: 'text', text: 'hi' }] }]
        },
        () => {}
      );
      return capturedBody;
    };

    for (const prov of [GEMINI_PROVIDER, VERTEX_PROVIDER]) {
      const mergedBody = await captureBodyFor(
        prov,
        'gemini-2.5-pro',
        {
          generationConfig: {
            topP: 0.9,
            thinkingConfig: { thinkingBudget: 1024 }
          }
        },
        {
          generationConfig: {
            thinkingConfig: { includeThoughts: true, thinkingBudget: 16384 }
          }
        }
      );
      expect(mergedBody.generationConfig).toEqual({
        maxOutputTokens: 8192,
        topP: 0.9,
        thinkingConfig: {
          includeThoughts: true,
          thinkingBudget: 16384
        }
      });

      const plainBody = await captureBodyFor(prov, 'gemini-2.5-flash-lite');
      expect(
        (plainBody.generationConfig as { thinkingConfig?: unknown } | undefined)
          ?.thinkingConfig
      ).toBeUndefined();
    }
  });

  it('openai-compat 深合并 extraParams 与 reasoningParams，后者优先覆盖', async () => {
    const captureOpenAiBody = async (
      extraParams?: Record<string, unknown>,
      reasoningParams?: Record<string, unknown>
    ) => {
      let capturedBody: Record<string, unknown> = {};
      vi.stubGlobal(
        'fetch',
        vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
          capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
          return createSseResponse([
            `data: ${JSON.stringify({
              choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }]
            })}\n\n`,
            'data: [DONE]\n\n'
          ]);
        })
      );
      await streamCompletion(
        {
          provider: OPENAI_PROVIDER,
          modelId: 'gpt-5',
          maxOutputTokens: 4096,
          extraParams,
          reasoningParams,
          messages: [{ role: 'user', parts: [{ type: 'text', text: 'hi' }] }]
        },
        () => {}
      );
      return capturedBody;
    };

    const merged = await captureOpenAiBody(
      { reasoning_effort: 'low', seed: 42 },
      { reasoning_effort: 'high' }
    );
    expect(merged.max_tokens).toBe(4096);
    expect(merged.seed).toBe(42);
    expect(merged.reasoning_effort).toBe('high');
  });
});
