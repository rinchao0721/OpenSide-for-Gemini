import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROVIDER_PRESETS, type ProviderConfig } from '@gemini-chrome/shared';
import * as llmModule from '../../llm';
import {
  getEnabledModelOptions,
  sanitizeSnapshot,
  useSettingsStore
} from '../settingsStore';

describe('settingsStore 与旧配置迁移', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sanitizeSnapshot 应平滑迁移旧版配置并完整保留密钥、模型与白名单', () => {
    const legacySnapshot = {
      themeMode: 'dark' as const,
      providers: [
        {
          id: 'google-ai-studio',
          name: 'Google AI Studio',
          protocol: 'gemini-api' as const,
          enabled: true,
          isBuiltin: true,
          apiKey: 'AIza-user-secret-key',
          baseUrl: 'https://custom-gemini-proxy.example/v1beta',
          models: [
            {
              id: 'gemini-3.5-flash',
              label: 'gemini-3.5-flash',
              enabled: true,
              capabilities: ['vision', 'thinking', 'tools'] as const
            }
          ]
        },
        {
          id: 'openai-compat-relay',
          name: 'OpenAI 兼容中转',
          protocol: 'openai-compat' as const,
          enabled: true,
          isBuiltin: true,
          apiKey: 'sk-user-relay-key',
          baseUrl: 'https://relay.example.com/v1',
          models: [
            {
              id: 'gpt-4o',
              label: 'gpt-4o',
              enabled: true,
              capabilities: ['vision', 'tools'] as const
            }
          ]
        }
      ] as unknown as ProviderConfig[],
      profiles: [
        {
          id: 'profile-daily-aistudio',
          name: '日常 · AI Studio',
          permissionMode: 'ask' as const,
          roles: {
            navigator: { providerId: 'google-ai-studio', modelId: 'gemini-3.5-flash' },
            planner: { providerId: 'google-ai-studio', modelId: 'gemini-2.5-pro' },
            plannerThinking: true,
            smallFast: { providerId: 'google-ai-studio', modelId: 'gemini-2.5-flash-lite' }
          },
          autoApprove: {
            readPage: true,
            clickAndInput: false,
            formSubmit: false,
            executeJs: false
          },
          temperature: 0.2,
          maxSteps: 25,
          maxRetries: 2
        },
        {
          id: 'profile-relay-auto',
          name: '中转 · 自动托管',
          permissionMode: 'auto' as const,
          roles: {
            navigator: { providerId: 'openai-compat-relay', modelId: 'gpt-4o' },
            planner: { providerId: 'openai-compat-relay', modelId: 'gpt-4o' },
            plannerThinking: false,
            smallFast: { providerId: 'openai-compat-relay', modelId: 'gpt-4o' }
          },
          autoApprove: {
            readPage: true,
            clickAndInput: true,
            formSubmit: false,
            executeJs: false
          },
          temperature: 0.1,
          maxSteps: 40,
          maxRetries: 3
        }
      ],
      activeProfileId: 'profile-daily-aistudio',
      security: {
        blockedDomains: ['*.bank.*'],
        allowedDomains: ['github.com', 'internal.example.com'],
        redactSensitiveFields: true
      }
    };

    const migrated = sanitizeSnapshot(legacySnapshot);

    const customRelay = migrated.providers.find(
      (p) => p.id === 'openai-compat-relay'
    );
    expect(customRelay?.name).toBe('自定义');
    expect(customRelay?.apiKey).toBe('sk-user-relay-key');
    expect(customRelay?.baseUrl).toBe('https://relay.example.com/v1');

    const studio = migrated.providers.find((p) => p.id === 'google-ai-studio');
    expect(studio?.apiKey).toBe('AIza-user-secret-key');

    const dailyProfile = migrated.profiles.find(
      (p) => p.id === 'profile-daily-aistudio'
    );
    expect(dailyProfile?.roles.useSeparateRoleModels).toBe(false);
    expect(dailyProfile?.roles.planner.modelId).toBe('gemini-3.5-flash');
    expect(dailyProfile?.roles.smallFast.modelId).toBe('gemini-3.5-flash');

    const relayProfile = migrated.profiles.find(
      (p) => p.id === 'profile-relay-auto'
    );
    expect(relayProfile?.name).toBe('自定义 · 自动托管');
    expect(relayProfile?.roles.useSeparateRoleModels).toBe(false);

    expect(migrated.security.allowedDomains).toEqual([
      'github.com',
      'internal.example.com'
    ]);
  });

  it('addPresetProvider 应防止 ID 与名称冲突，addCustomProvider 应支持三种协议', () => {
    const deepseek = PROVIDER_PRESETS.find((p) => p.id === 'deepseek')!;
    const store = useSettingsStore.getState();

    const firstId = store.addPresetProvider(deepseek);
    const secondId = useSettingsStore.getState().addPresetProvider(deepseek);
    expect(firstId).toBe('deepseek');
    expect(secondId).toBe('deepseek-2');

    const providersAfterPreset = useSettingsStore.getState().providers;
    expect(providersAfterPreset.find((p) => p.id === secondId)?.name).toBe(
      'DeepSeek #2'
    );

    const openAiId = useSettingsStore.getState().addCustomProvider({
      protocol: 'openai-compat',
      name: '网关测试'
    });
    const geminiId = useSettingsStore.getState().addCustomProvider({
      protocol: 'gemini-api',
      name: '网关测试',
      initialModelId: 'gemini-3.5-flash'
    });
    const anthropicId = useSettingsStore.getState().addCustomProvider({
      protocol: 'anthropic-compat',
      name: '消息网关',
      allowEmptyApiKey: true,
      baseUrl: 'http://127.0.0.1:8080/v1',
      initialModelId: 'claude-sonnet-4-20250514'
    });

    const latestProviders = useSettingsStore.getState().providers;
    const pOpenAi = latestProviders.find((p) => p.id === openAiId)!;
    const pGemini = latestProviders.find((p) => p.id === geminiId)!;
    const pAnthropic = latestProviders.find((p) => p.id === anthropicId)!;

    expect(pOpenAi.baseUrl).toBe('https://api.openai.com/v1');
    expect(pGemini.name).toBe('网关测试 #2');
    expect(pGemini.baseUrl).toBe('https://generativelanguage.googleapis.com/v1beta');
    expect(pAnthropic.protocol).toBe('anthropic-compat');
    expect(pAnthropic.allowEmptyApiKey).toBe(true);
    expect(pAnthropic.models[0]?.id).toBe('claude-sonnet-4-20250514');
  });

  it('fetchProviderModels 应保留完整列表且新增模型默认未启用，并支持批量启停', async () => {
    vi.spyOn(llmModule, 'fetchProviderModels').mockResolvedValue({
      ok: true,
      latencyMs: 85,
      models: [
        {
          id: 'gemini-3.5-flash',
          label: 'Gemini 3.5 Flash (Latest)',
          enabled: true,
          capabilities: ['vision', 'thinking', 'tools'],
          contextWindow: 1000000
        },
        {
          id: 'text-embedding-004',
          label: 'text-embedding-004',
          enabled: true,
          capabilities: []
        },
        {
          id: 'gemini-4-preview',
          label: 'gemini-4-preview',
          enabled: true,
          capabilities: ['vision', 'thinking', 'tools']
        }
      ]
    });

    const res = await useSettingsStore
      .getState()
      .fetchProviderModels('google-ai-studio');

    expect(res.ok).toBe(true);
    expect(res.added).toBe(2);

    const studio = useSettingsStore
      .getState()
      .providers.find((p) => p.id === 'google-ai-studio')!;

    const existing = studio.models.find((m) => m.id === 'gemini-3.5-flash');
    expect(existing?.enabled).toBe(true);
    expect(existing?.label).toBe('Gemini 3.5 Flash (Latest)');

    const newlyAddedEmbed = studio.models.find((m) => m.id === 'text-embedding-004');
    const newlyAddedPreview = studio.models.find((m) => m.id === 'gemini-4-preview');
    expect(newlyAddedEmbed?.enabled).toBe(false);
    expect(newlyAddedPreview?.enabled).toBe(false);

    useSettingsStore
      .getState()
      .setProviderModelsEnabled(
        'google-ai-studio',
        ['text-embedding-004', 'gemini-4-preview'],
        true
      );

    const updatedStudio = useSettingsStore
      .getState()
      .providers.find((p) => p.id === 'google-ai-studio')!;
    expect(
      updatedStudio.models.find((m) => m.id === 'gemini-4-preview')?.enabled
    ).toBe(true);

    useSettingsStore
      .getState()
      .setProviderModelsEnabled('google-ai-studio', ['text-embedding-004'], false);
    expect(
      useSettingsStore
        .getState()
        .providers.find((p) => p.id === 'google-ai-studio')
        ?.models.find((m) => m.id === 'text-embedding-004')?.enabled
    ).toBe(false);
  });

  it('getEnabledModelOptions 应正确输出 supportsVision 视觉能力标识', () => {
    const providers: ProviderConfig[] = [
      {
        id: 'test-prov',
        name: '测试厂商',
        protocol: 'openai-compat',
        enabled: true,
        models: [
          {
            id: 'vision-model',
            label: 'vision-model',
            enabled: true,
            capabilities: ['vision', 'tools']
          },
          {
            id: 'text-only-model',
            label: 'text-only-model',
            enabled: true,
            capabilities: ['tools']
          },
          {
            id: 'disabled-model',
            label: 'disabled-model',
            enabled: false,
            capabilities: ['vision']
          }
        ]
      }
    ];

    const options = getEnabledModelOptions(providers);
    expect(options).toHaveLength(2);
    expect(options.find((o) => o.modelId === 'vision-model')?.supportsVision).toBe(
      true
    );
    expect(
      options.find((o) => o.modelId === 'text-only-model')?.supportsVision
    ).toBe(false);
  });
});
