import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  deepMergeParams,
  extractModelCatalogFromApiJson,
  getActiveReasoningLevel,
  inferAutoModelMeta,
  lookupCatalogModel,
  normalizeModelId,
  renderReasoningTemplate,
  resolveEffectiveReasoningParams,
  resolveModelMeta,
  type AgentConfig,
  type ModelDescriptor,
  type ProviderConfig
} from '@gemini-chrome/shared';
import { DEFAULT_AGENT_CONFIG } from '@gemini-chrome/shared';
import { fetchProviderModels } from '../../llm';
import { sanitizeSnapshot } from '../settings/settingsPersistence';

describe('modelMeta & modelCatalog 推断与解析', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('resolveModelMeta 在 smartConfig=true 时忽略 overrides，false 时叠加 overrides', () => {
    const model: ModelDescriptor = {
      id: 'gpt-5',
      label: 'gpt-5',
      enabled: true,
      capabilities: ['vision', 'thinking', 'tools'],
      autoMeta: {
        contextWindow: 400000,
        maxOutputTokens: 128000,
        vision: true,
        reasoningLevels: [
          { id: 'low', params: { reasoning_effort: 'low' } },
          { id: 'medium', params: { reasoning_effort: 'medium' } }
        ],
        defaultReasoningLevel: 'medium',
        extraParams: {},
        source: 'catalog'
      },
      overrides: {
        contextWindow: 200000,
        vision: false,
        reasoningLevels: [{ id: 'high', params: { reasoning_effort: 'high' } }],
        defaultReasoningLevel: 'high',
        extraParams: { seed: 7 }
      },
      smartConfig: true
    };

    const smartResolved = resolveModelMeta(model);
    expect(smartResolved.smartConfig).toBe(true);
    expect(smartResolved.contextWindow).toBe(400000);
    expect(smartResolved.vision).toBe(true);
    expect(smartResolved.reasoningLevels.map((l) => l.id)).toEqual(['low', 'medium']);
    expect(smartResolved.defaultReasoningLevel).toBe('medium');
    expect(smartResolved.extraParams).toEqual({});

    const customResolved = resolveModelMeta({ ...model, smartConfig: false });
    expect(customResolved.smartConfig).toBe(false);
    expect(customResolved.contextWindow).toBe(200000);
    expect(customResolved.maxOutputTokens).toBe(128000);
    expect(customResolved.vision).toBe(false);
    expect(customResolved.reasoningLevels).toEqual([
      { id: 'high', params: { reasoning_effort: 'high' } }
    ]);
    expect(customResolved.defaultReasoningLevel).toBe('high');
    expect(customResolved.extraParams).toEqual({ seed: 7 });
  });

  it('normalizeModelId 与 lookupCatalogModel 支持 vendor 前缀、日期后缀与前缀匹配', () => {
    expect(normalizeModelId('anthropic/claude-sonnet-4-20250514')).toBe('claude-sonnet-4');
    expect(normalizeModelId('OpenAI/GPT-4o-2024-08-06')).toBe('gpt-4o');
    expect(normalizeModelId('qwen/qwen3-coder:free')).toBe('qwen3-coder');

    const catalog = {
      source: 'models.dev',
      license: 'MIT',
      updatedAt: '2026-01-01T00:00:00.000Z',
      models: {
        'claude-sonnet-4': { c: 200000, o: 64000, v: 1 as const, r: 1 as const },
        'gpt-4o': { c: 128000, o: 16384, v: 1 as const }
      }
    };

    expect(lookupCatalogModel('anthropic/claude-sonnet-4-20250514', catalog)).toEqual({
      c: 200000,
      o: 64000,
      v: 1,
      r: 1
    });
    expect(lookupCatalogModel('gpt-4o-mini-custom', catalog)).toEqual({
      c: 128000,
      o: 16384,
      v: 1
    });
  });

  it('extractModelCatalogFromApiJson 从固定样例数据抽取精简目录并忽略非主流 provider', () => {
    const sample = {
      openai: {
        models: {
          'gpt-5-2025-08-07': {
            id: 'gpt-5-2025-08-07',
            reasoning: true,
            modalities: { input: ['text', 'image'], output: ['text'] },
            limit: { context: 400000, output: 128000 }
          }
        }
      },
      deepseek: {
        models: {
          'deepseek-reasoner': {
            id: 'deepseek-reasoner',
            reasoning: true,
            modalities: { input: ['text'], output: ['text'] },
            limit: { context: 64000, output: 8192 }
          }
        }
      },
      'unknown-vendor': {
        models: {
          'foo-model': {
            id: 'foo-model',
            limit: { context: 1000, output: 100 }
          }
        }
      }
    };

    const extracted = extractModelCatalogFromApiJson(sample, '2026-02-01T00:00:00.000Z');
    expect(extracted.source).toBe('models.dev');
    expect(extracted.license).toBe('MIT');
    expect(extracted.models['gpt-5']).toEqual({
      c: 400000,
      o: 128000,
      v: 1,
      r: 1
    });
    expect(extracted.models['deepseek-reasoner']).toEqual({
      c: 64000,
      o: 8192,
      r: 1
    });
    expect(extracted.models['foo-model']).toBeUndefined();
  });

  it('inferAutoModelMeta 遵循服务商 > 模型数据表 > 名称推断优先级并生成协议对应档位', () => {
    const catalog = {
      source: 'models.dev',
      license: 'MIT',
      updatedAt: '2026-01-01T00:00:00.000Z',
      models: {
        'gpt-5': { c: 400000, o: 128000, v: 1 as const, r: 1 as const }
      }
    };

    const fromProvider = inferAutoModelMeta({
      modelId: 'gpt-5',
      protocol: 'openai-compat',
      providerHints: { contextWindow: 500000, maxOutputTokens: 64000, thinking: true },
      catalog
    });
    expect(fromProvider.source).toBe('provider');
    expect(fromProvider.contextWindow).toBe(500000);
    expect(fromProvider.maxOutputTokens).toBe(64000);
    expect(fromProvider.reasoningTemplate).toEqual({ reasoning_effort: '{{level}}' });
    expect(fromProvider.defaultReasoningLevel).toBe('medium');
    expect(fromProvider.reasoningLevels).toEqual([
      { id: 'low' },
      { id: 'medium' },
      { id: 'high' }
    ]);

    const fromCatalog = inferAutoModelMeta({
      modelId: 'gpt-5',
      protocol: 'openai-compat',
      catalog
    });
    expect(fromCatalog.source).toBe('catalog');
    expect(fromCatalog.contextWindow).toBe(400000);

    const claudeMeta = inferAutoModelMeta({
      modelId: 'claude-sonnet-4-20250514',
      protocol: 'anthropic-compat'
    });
    expect(claudeMeta.reasoningTemplate).toBeUndefined();
    expect(claudeMeta.defaultReasoningLevel).toBe('low');
    expect(claudeMeta.reasoningLevels).toEqual([
      { id: 'disabled', params: { thinking: { type: 'disabled' } } },
      { id: 'low', params: { thinking: { type: 'enabled', budget_tokens: 4096 } } },
      { id: 'high', params: { thinking: { type: 'enabled', budget_tokens: 16384 } } }
    ]);

    const gemini3Meta = inferAutoModelMeta({
      modelId: 'gemini-3-pro',
      protocol: 'gemini-api'
    });
    expect(gemini3Meta.reasoningTemplate).toEqual({
      generationConfig: {
        thinkingConfig: { includeThoughts: true, thinkingLevel: '{{level}}' }
      }
    });
    expect(gemini3Meta.reasoningLevels).toEqual([{ id: 'low' }, { id: 'high' }]);

    const gemini25Meta = inferAutoModelMeta({
      modelId: 'gemini-2.5-pro',
      protocol: 'gemini-api'
    });
    expect(gemini25Meta.reasoningTemplate).toBeUndefined();
    expect(gemini25Meta.reasoningLevels).toEqual([
      { id: 'disabled', params: { generationConfig: { thinkingConfig: { thinkingBudget: 0 } } } },
      { id: 'low', params: { generationConfig: { thinkingConfig: { includeThoughts: true, thinkingBudget: 4096 } } } },
      { id: 'high', params: { generationConfig: { thinkingConfig: { includeThoughts: true, thinkingBudget: 16384 } } } }
    ]);

    const deepseekMeta = inferAutoModelMeta({
      modelId: 'deepseek-reasoner',
      protocol: 'openai-compat'
    });
    expect(deepseekMeta.reasoningTemplate).toBeUndefined();
    expect(deepseekMeta.defaultReasoningLevel).toBe('enabled');
    expect(deepseekMeta.reasoningLevels).toEqual([
      { id: 'disabled', params: { enable_thinking: false } },
      { id: 'enabled', params: { enable_thinking: true } }
    ]);
  });

  it('OpenAI 兼容 /models 解析 OpenRouter 元数据（context_length/max_completion_tokens/modalities/supported_parameters）', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            data: [
              {
                id: 'deepseek/deepseek-r1',
                name: 'DeepSeek R1',
                context_length: 163840,
                top_provider: { max_completion_tokens: 32768 },
                architecture: { input_modalities: ['text'] },
                supported_parameters: ['temperature', 'reasoning']
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
    );

    const provider: ProviderConfig = {
      id: 'openrouter',
      name: 'OpenRouter',
      protocol: 'openai-compat',
      enabled: true,
      apiKey: 'sk-test',
      baseUrl: 'https://openrouter.ai/api/v1',
      models: []
    };

    const res = await fetchProviderModels(provider);
    expect(res.ok).toBe(true);
    expect(res.models).toHaveLength(1);
    const model = res.models[0];
    expect(model.autoMeta?.source).toBe('provider');
    expect(model.autoMeta?.contextWindow).toBe(163840);
    expect(model.autoMeta?.maxOutputTokens).toBe(32768);
    expect(model.capabilities).toContain('thinking');
    expect(model.capabilities).not.toContain('vision');
  });

  it('getActiveReasoningLevel 未记录时回落 defaultReasoningLevel', () => {
    const model: ModelDescriptor = {
      id: 'claude-sonnet-4',
      label: 'claude-sonnet-4',
      enabled: true,
      capabilities: ['thinking', 'tools'],
      autoMeta: {
        reasoningLevels: [
          { id: 'disabled', params: { thinking: { type: 'disabled' } } },
          { id: 'low', params: { thinking: { type: 'enabled', budget_tokens: 4096 } } },
          { id: 'high', params: { thinking: { type: 'enabled', budget_tokens: 16384 } } }
        ],
        defaultReasoningLevel: 'low',
        source: 'heuristic'
      },
      smartConfig: true
    };
    const cfg: AgentConfig = {
      ...DEFAULT_AGENT_CONFIG,
      modelReasoningLevels: {
        'other::model': 'high'
      }
    };

    expect(getActiveReasoningLevel(model, cfg, 'anthropic::claude-sonnet-4')?.id).toBe('low');
    expect(
      getActiveReasoningLevel(
        model,
        {
          ...cfg,
          modelReasoningLevels: { 'anthropic::claude-sonnet-4': 'high' }
        },
        'anthropic::claude-sonnet-4'
      )?.id
    ).toBe('high');
  });

  it('deepMergeParams 深合并且忽略原型相关键', () => {
    const userJson = JSON.parse('{"__proto__":{"polluted":true},"thinking":{"type":"enabled"}}');
    const merged = deepMergeParams({ thinking: { budget_tokens: 1024 }, model: 'm' }, userJson);
    expect(merged).toEqual({ thinking: { budget_tokens: 1024, type: 'enabled' }, model: 'm' });
    expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('renderReasoningTemplate 支持嵌套/多处占位/整串替换/非字符串不变并跳过原型键', () => {
    const template = JSON.parse(
      '{"effort":"{{level}}","nested":{"tag":"mode-{{level}}-{{level}}","count":42,"flag":true,"arr":["{{level}}",123]},"__proto__":{"polluted":true}}'
    ) as Record<string, unknown>;

    const rendered = renderReasoningTemplate(template, 'xhigh');
    expect(rendered).toEqual({
      effort: 'xhigh',
      nested: {
        tag: 'mode-xhigh-xhigh',
        count: 42,
        flag: true,
        arr: ['xhigh', 123]
      }
    });
    expect(Object.prototype.hasOwnProperty.call(rendered, '__proto__')).toBe(false);
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
    expect(renderReasoningTemplate({}, 'low')).toBeUndefined();
  });

  it('resolveEffectiveReasoningParams 档位覆盖完全替换模板且可与 extraParams 合并', () => {
    const template = {
      generationConfig: {
        thinkingConfig: { includeThoughts: true, thinkingLevel: '{{level}}' }
      }
    };

    const templated = resolveEffectiveReasoningParams({ id: 'high' }, template);
    expect(templated).toEqual({
      generationConfig: {
        thinkingConfig: { includeThoughts: true, thinkingLevel: 'high' }
      }
    });

    const overridden = resolveEffectiveReasoningParams(
      { id: 'custom', params: { thinking: { type: 'enabled', budget_tokens: 8192 } } },
      template
    );
    expect(overridden).toEqual({
      thinking: { type: 'enabled', budget_tokens: 8192 }
    });

    expect(resolveEffectiveReasoningParams({ id: 'plain' }, undefined)).toBeUndefined();

    const mergedBody = deepMergeParams(
      { model: 'gpt-5', temperature: 0.2 },
      { reasoning_effort: 'low', seed: 9 },
      resolveEffectiveReasoningParams({ id: 'xhigh' }, { reasoning_effort: '{{level}}' })
    );
    expect(mergedBody).toEqual({
      model: 'gpt-5',
      temperature: 0.2,
      seed: 9,
      reasoning_effort: 'xhigh'
    });
  });

  it('sanitizeSnapshot 将旧版 params: {} 迁移为无自定义并校验 reasoningTemplate', () => {
    const migrated = sanitizeSnapshot({
      providers: [
        {
          id: 'openai-compat-relay',
          name: '自定义',
          protocol: 'openai-compat',
          enabled: true,
          models: [
            {
              id: 'gpt-5',
              label: 'gpt-5',
              enabled: true,
              capabilities: ['thinking', 'tools'],
              smartConfig: false,
              overrides: {
                reasoningTemplate: { reasoning_effort: '{{level}}' },
                reasoningLevels: [
                  { id: 'low', params: {} },
                  { id: 'custom', params: { reasoning_effort: 'high' } }
                ],
                defaultReasoningLevel: 'low'
              }
            },
            {
              id: 'bad-tpl-model',
              label: 'bad-tpl-model',
              enabled: true,
              capabilities: ['tools'],
              smartConfig: false,
              overrides: {
                reasoningTemplate: ['not-an-object'] as never,
                reasoningLevels: []
              }
            }
          ]
        }
      ]
    });

    const gpt5 = migrated.providers[0].models.find((m) => m.id === 'gpt-5');
    expect(gpt5?.overrides?.reasoningTemplate).toEqual({ reasoning_effort: '{{level}}' });
    expect(gpt5?.overrides?.reasoningLevels).toEqual([
      { id: 'low' },
      { id: 'custom', params: { reasoning_effort: 'high' } }
    ]);

    const badTpl = migrated.providers[0].models.find((m) => m.id === 'bad-tpl-model');
    expect(badTpl?.overrides?.reasoningTemplate).toBeUndefined();
  });
});
