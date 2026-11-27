import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as llmModule from '../../llm';
import { applyManualThinking } from '../settings/providerActions';
import { useSettingsStore } from '../settingsStore';

describe('模型思考能力手动标记', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('applyManualThinking 未设置时沿用推断，设置后强制开启或关闭且不重复', () => {
    expect(applyManualThinking(['tools'], undefined)).toEqual(['tools']);
    expect(applyManualThinking(['tools'], true)).toEqual(['tools', 'thinking']);
    expect(applyManualThinking(['tools', 'thinking'], true)).toEqual(['tools', 'thinking']);
    expect(applyManualThinking(['thinking', 'vision'], false)).toEqual(['vision']);
  });

  it('手动开启思考后重新拉取模型列表仍保留标记', async () => {
    const remote = {
      ok: true as const,
      latencyMs: 20,
      models: [
        {
          id: 'deepseek-flash',
          label: 'deepseek-flash',
          enabled: true,
          capabilities: ['tools' as const]
        }
      ]
    };
    vi.spyOn(llmModule, 'fetchProviderModels')
      .mockResolvedValueOnce(remote)
      .mockResolvedValueOnce(remote);

    const store = useSettingsStore.getState();
    const providerId = store.providers[0].id;
    await store.fetchProviderModels(providerId);

    const findModel = () =>
      useSettingsStore
        .getState()
        .providers.find((p) => p.id === providerId)
        ?.models.find((m) => m.id === 'deepseek-flash');

    expect(findModel()?.capabilities).not.toContain('thinking');

    useSettingsStore.getState().toggleModelThinking(providerId, 'deepseek-flash');
    expect(findModel()?.capabilities).toContain('thinking');
    expect(findModel()?.manualThinking).toBe(true);

    await useSettingsStore.getState().fetchProviderModels(providerId);
    expect(findModel()?.capabilities).toContain('thinking');

    useSettingsStore.getState().toggleModelThinking(providerId, 'deepseek-flash');
    expect(findModel()?.capabilities).not.toContain('thinking');
    expect(findModel()?.manualThinking).toBe(false);
  });
});
