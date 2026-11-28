import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveModelMeta } from '@gemini-chrome/shared';
import * as llmModule from '../../llm';
import { useSettingsStore } from '../settingsStore';

describe('模型配置覆盖与拉取刷新保护', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('关闭智能配置并保存 overrides 后，重新拉取模型列表仅更新 autoMeta 不覆盖 overrides', async () => {
    const remote1 = {
      ok: true as const,
      latencyMs: 20,
      models: [
        {
          id: 'deepseek-flash',
          label: 'deepseek-flash',
          enabled: true,
          capabilities: ['tools' as const],
          autoMeta: {
            contextWindow: 32000,
            vision: false,
            reasoningLevels: [],
            extraParams: {},
            source: 'heuristic' as const
          },
          smartConfig: true
        }
      ]
    };
    const remote2 = {
      ok: true as const,
      latencyMs: 20,
      models: [
        {
          id: 'deepseek-flash',
          label: 'deepseek-flash-v2',
          enabled: true,
          capabilities: ['tools' as const],
          autoMeta: {
            contextWindow: 128000,
            vision: false,
            reasoningLevels: [],
            extraParams: {},
            source: 'provider' as const
          },
          smartConfig: true
        }
      ]
    };

    vi.spyOn(llmModule, 'fetchProviderModels')
      .mockResolvedValueOnce(remote1)
      .mockResolvedValueOnce(remote2);

    const store = useSettingsStore.getState();
    const providerId = store.providers[0].id;
    await store.fetchProviderModels(providerId);

    const findModel = () =>
      useSettingsStore
        .getState()
        .providers.find((p) => p.id === providerId)
        ?.models.find((m) => m.id === 'deepseek-flash');

    expect(findModel()?.capabilities).not.toContain('thinking');

    useSettingsStore.getState().updateModelConfig(providerId, 'deepseek-flash', {
      smartConfig: false,
      overrides: {
        contextWindow: 64000,
        vision: true,
        reasoningLevels: [{ id: 'enabled', params: { enable_thinking: true } }],
        defaultReasoningLevel: 'enabled',
        extraParams: { top_p: 0.9 }
      }
    });

    expect(findModel()?.smartConfig).toBe(false);
    expect(findModel()?.capabilities).toContain('thinking');
    expect(findModel()?.capabilities).toContain('vision');

    // 重新拉取远端模型：autoMeta 更新为 128000，但 overrides 与 smartConfig=false 保留
    await useSettingsStore.getState().fetchProviderModels(providerId);
    const afterFetch = findModel();
    expect(afterFetch?.smartConfig).toBe(false);
    expect(afterFetch?.autoMeta?.contextWindow).toBe(128000);
    expect(afterFetch?.overrides?.contextWindow).toBe(64000);
    expect(resolveModelMeta(afterFetch).contextWindow).toBe(64000);
    expect(resolveModelMeta(afterFetch).supportsThinking).toBe(true);

    // 恢复自动推断：清空 overrides 并恢复 smartConfig=true
    useSettingsStore.getState().resetModelOverrides(providerId, 'deepseek-flash');
    const afterReset = findModel();
    expect(afterReset?.smartConfig).toBe(true);
    expect(afterReset?.overrides).toBeUndefined();
    expect(resolveModelMeta(afterReset).contextWindow).toBe(128000);
    expect(resolveModelMeta(afterReset).supportsThinking).toBe(false);
  });

  it('按模型 key 分别记住选中的推理档位', () => {
    const store = useSettingsStore.getState();
    store.setModelReasoningLevel('google-ai-studio::gemini-2.5-pro', 'high');
    store.setModelReasoningLevel('openai-compat::gpt-5', 'low');

    const levels = useSettingsStore.getState().agentConfig.modelReasoningLevels;
    expect(levels?.['google-ai-studio::gemini-2.5-pro']).toBe('high');
    expect(levels?.['openai-compat::gpt-5']).toBe('low');
  });
});
