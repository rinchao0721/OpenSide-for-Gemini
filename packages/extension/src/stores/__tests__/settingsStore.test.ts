import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROVIDER_PRESETS, type ProviderConfig } from '@gemini-chrome/shared';
import { getT } from '../../i18n';
import * as chromeLib from '../../lib/chrome';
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

    expect(migrated.agentConfig.roles.useSeparateRoleModels).toBe(false);
    expect(migrated.agentConfig.roles.navigator.modelId).toBe('gemini-3.5-flash');
    expect(migrated.agentConfig.roles.planner.modelId).toBe('gemini-3.5-flash');
    expect(migrated.agentConfig.roles.smallFast.modelId).toBe('gemini-3.5-flash');
    expect(migrated.agentConfig.maxSteps).toBe(0);
    expect('profiles' in migrated).toBe(false);
    expect('activeProfileId' in migrated).toBe(false);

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

  it('fetchProviderModels 首次拉取自动启用服务商与首个可用模型并指向默认方案，非首次拉取新增模型默认未启用', async () => {
    vi.spyOn(llmModule, 'fetchProviderModels')
      .mockResolvedValueOnce({
        ok: true,
        latencyMs: 85,
        models: [
          {
            id: 'text-embedding-004',
            label: 'text-embedding-004',
            enabled: true,
            capabilities: []
          },
          {
            id: 'gemini-3.5-flash',
            label: 'Gemini 3.5 Flash (Latest)',
            enabled: true,
            capabilities: ['vision', 'thinking', 'tools'],
            contextWindow: 1000000
          }
        ]
      })
      .mockResolvedValueOnce({
        ok: true,
        latencyMs: 70,
        models: [
          {
            id: 'gemini-3.5-flash',
            label: 'Gemini 3.5 Flash (Latest)',
            enabled: true,
            capabilities: ['vision', 'thinking', 'tools'],
            contextWindow: 1000000
          },
          {
            id: 'gemini-4-preview',
            label: 'gemini-4-preview',
            enabled: true,
            capabilities: ['vision', 'thinking', 'tools']
          }
        ]
      });

    // 首次拉取：服务商原为关闭且无模型，应自动启用服务商并优先勾选带 vision/tools 的模型
    const firstRes = await useSettingsStore
      .getState()
      .fetchProviderModels('google-ai-studio');

    expect(firstRes.ok).toBe(true);
    expect(firstRes.added).toBe(2);
    expect(firstRes.autoEnabled).toBe(true);

    let studio = useSettingsStore
      .getState()
      .providers.find((p) => p.id === 'google-ai-studio')!;
    expect(studio.enabled).toBe(true);
    expect(studio.models.find((m) => m.id === 'gemini-3.5-flash')?.enabled).toBe(true);
    expect(studio.models.find((m) => m.id === 'text-embedding-004')?.enabled).toBe(false);

    const agentConfig = useSettingsStore.getState().agentConfig;
    expect(agentConfig.roles.navigator).toEqual({
      providerId: 'google-ai-studio',
      modelId: 'gemini-3.5-flash'
    });

    // 非首次拉取：关闭服务商后再次拉取，不应改变开关状态，新增模型默认不启用
    useSettingsStore.getState().toggleProviderEnabled('google-ai-studio');
    expect(
      useSettingsStore
        .getState()
        .providers.find((p) => p.id === 'google-ai-studio')?.enabled
    ).toBe(false);

    const secondRes = await useSettingsStore
      .getState()
      .fetchProviderModels('google-ai-studio');
    expect(secondRes.ok).toBe(true);
    expect(secondRes.added).toBe(1);
    expect(secondRes.autoEnabled).toBe(false);

    studio = useSettingsStore
      .getState()
      .providers.find((p) => p.id === 'google-ai-studio')!;
    expect(studio.enabled).toBe(false);
    expect(studio.models.find((m) => m.id === 'gemini-4-preview')?.enabled).toBe(false);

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

  it('全新安装默认全部关闭且模型为空，空引用在解析与回退时安全返回不可用', () => {
    const fresh = sanitizeSnapshot(null);
    expect(fresh.providers.length).toBeGreaterThan(0);
    for (const prov of fresh.providers) {
      expect(prov.enabled).toBe(false);
      expect(prov.models).toEqual([]);
    }
    expect(fresh.agentConfig.roles.navigator).toEqual({ providerId: '', modelId: '' });
    expect(fresh.agentConfig.roles.planner).toEqual({ providerId: '', modelId: '' });
    expect(fresh.agentConfig.roles.smallFast).toEqual({ providerId: '', modelId: '' });
    expect(fresh.agentConfig.maxSteps).toBe(0);
    expect(fresh.agentConfig.permissionMode).toBe('ask');
    expect(getEnabledModelOptions(fresh.providers)).toEqual([]);
    expect(
      llmModule.resolveProviderAndModel(fresh.providers, fresh.agentConfig.roles.navigator)
    ).toBeNull();
    expect(
      llmModule.resolveProviderAndModel(fresh.providers, null)
    ).toBeNull();
  });

  it('首次拉取无 vision/tools 能力模型时兜底勾选第一个模型', async () => {
    vi.spyOn(llmModule, 'fetchProviderModels').mockResolvedValueOnce({
      ok: true,
      latencyMs: 50,
      models: [
        {
          id: 'plain-model-1',
          label: 'plain-model-1',
          enabled: false,
          capabilities: []
        },
        {
          id: 'plain-model-2',
          label: 'plain-model-2',
          enabled: false,
          capabilities: []
        }
      ]
    });

    // 先重置为全新默认快照
    useSettingsStore.setState(sanitizeSnapshot(null));
    const res = await useSettingsStore
      .getState()
      .fetchProviderModels('openai-compat-relay');

    expect(res.ok).toBe(true);
    expect(res.autoEnabled).toBe(true);
    const relay = useSettingsStore
      .getState()
      .providers.find((p) => p.id === 'openai-compat-relay')!;
    expect(relay.enabled).toBe(true);
    expect(relay.models[0]?.id).toBe('plain-model-1');
    expect(relay.models[0]?.enabled).toBe(true);
    expect(relay.models[1]?.enabled).toBe(false);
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

  it('sanitizeSnapshot 应清洗历史伪连接 bridge 字段并保留合法端口与开关', () => {
    const legacy = sanitizeSnapshot({
      mcpBridgeStatus: {
        localServerEnabled: false,
        nativeMessagingReady: true,
        wsPort: 41234,
        connectedClients: ['fake-client']
      }
    });
    expect(legacy.mcpBridgeStatus.localServerEnabled).toBe(false);
    expect(legacy.mcpBridgeStatus.nativeMessagingReady).toBe(false);
    expect(legacy.mcpBridgeStatus.wsPort).toBe(41234);
    expect(legacy.mcpBridgeStatus.connectedClients).toEqual([]);

    const invalidPort = sanitizeSnapshot({
      mcpBridgeStatus: {
        localServerEnabled: true,
        nativeMessagingReady: true,
        wsPort: 80,
        connectedClients: ['fake-client']
      }
    });
    expect(invalidPort.mcpBridgeStatus.wsPort).toBe(39412);
    expect(invalidPort.mcpBridgeStatus.nativeMessagingReady).toBe(false);
    expect(invalidPort.mcpBridgeStatus.connectedClients).toEqual([]);
  });

  it('pingMcpServer 应写入真实测活成功与失败结果及错误原因', async () => {
    useSettingsStore.getState().replaceMcpServers([
      {
        id: 'srv-test',
        name: 'srv-test',
        enabled: true,
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-memory'],
        status: 'disconnected'
      }
    ]);

    const spy = vi
      .spyOn(chromeLib, 'pingExternalMcpServer')
      .mockResolvedValueOnce({
        ok: true,
        latencyMs: 42,
        toolCount: 5
      })
      .mockResolvedValueOnce({
        ok: false,
        latencyMs: 0,
        toolCount: 0,
        error: '连接超时'
      });

    const okRes = await useSettingsStore.getState().pingMcpServer('srv-test');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(okRes).toEqual({
      ok: true,
      latencyMs: 42,
      toolCount: 5,
      error: undefined
    });
    const connectedSrv = useSettingsStore
      .getState()
      .mcpServers.find((s) => s.id === 'srv-test');
    expect(connectedSrv?.status).toBe('connected');
    expect(connectedSrv?.toolCount).toBe(5);
    expect(connectedSrv?.lastCheckedMs).toBe(42);
    expect(useSettingsStore.getState().mcpServerErrors['srv-test']).toBeUndefined();

    const failRes = await useSettingsStore.getState().pingMcpServer('srv-test');
    expect(failRes.ok).toBe(false);
    expect(failRes.error).toBe('连接超时');
    const errorSrv = useSettingsStore
      .getState()
      .mcpServers.find((s) => s.id === 'srv-test');
    expect(errorSrv?.status).toBe('error');
    expect(useSettingsStore.getState().mcpServerErrors['srv-test']).toBe('连接超时');
  });

  it('refreshBridgeStatus 应同步更新 bridgeRuntime 与 local-gemini-cli 探测状态', async () => {
    vi.spyOn(chromeLib, 'getBridgeStatus')
      .mockResolvedValueOnce({
        nativeMessagingReady: true,
        hostVersion: '0.1.0',
        wsListening: true,
        wsPort: 40123,
        connectedClients: [
          {
            clientId: 'cli-1',
            clientName: 'Gemini CLI',
            connectedAt: 1000,
            lastSeenAt: 2000
          }
        ],
        pendingPairings: [],
        cliInstalled: true,
        cliVersion: '1.2.3'
      })
      .mockResolvedValueOnce({
        nativeMessagingReady: false,
        hostVersion: '',
        wsListening: false,
        wsPort: 40123,
        connectedClients: [],
        pendingPairings: [],
        cliInstalled: false
      });

    await useSettingsStore.getState().refreshBridgeStatus();
    let state = useSettingsStore.getState();
    expect(state.bridgeRuntime.nativeMessagingReady).toBe(true);
    expect(state.bridgeRuntime.wsListening).toBe(true);
    expect(state.bridgeRuntime.wsPort).toBe(40123);
    expect(state.mcpBridgeStatus.connectedClients).toEqual(['Gemini CLI']);
    let localCli = state.providers.find((p) => p.id === 'local-gemini-cli');
    expect(localCli?.cliHostReady).toBe(true);
    expect(localCli?.cliAccountHint).toContain('1.2.3');

    await useSettingsStore.getState().refreshBridgeStatus();
    state = useSettingsStore.getState();
    expect(state.bridgeRuntime.nativeMessagingReady).toBe(false);
    localCli = state.providers.find((p) => p.id === 'local-gemini-cli');
    expect(localCli?.cliHostReady).toBe(false);
  });

  it('sanitizeSnapshot 应兼容迁移旧版 scheduledTasks 并清洗过时机制标签', () => {
    const migrated = sanitizeSnapshot({
      scheduledTasks: [
        {
          id: 'legacy-task',
          title: '旧版巡检',
          cronLabel: '每天 09:00 · chrome.alarms',
          prompt: '读取页面状态',
          enabled: true,
          intervalMinutes: 0,
          timeOfDay: 'invalid-time',
          weekdays: [9, 3, 1, 3]
        }
      ]
    });

    const task = migrated.scheduledTasks[0];
    expect(task.scheduleType).toBe('daily');
    expect(task.intervalMinutes).toBe(1);
    expect(task.timeOfDay).toBe('09:00');
    expect(task.weekdays).toEqual([1, 3]);
    expect(task.executionMode).toBe('silent');
    expect(task.playSound).toBe(false);
    expect(task.cronLabel).toBe(getT()('runtime.shortcut.dailyAt', { time: '09:00' }));
    expect(task.cronLabel).not.toContain('chrome.alarms');
  });

  it('Shortcuts CRUD 与定时任务 CRUD 应正确增删改并同步状态', () => {
    const store = useSettingsStore.getState();
    store.addShortcut({
      command: 'check-orders',
      title: '巡检订单页',
      prompt: '检查待处理订单',
      boundDomain: 'shop.example.com',
      enabled: true,
      recordedSteps: [
        { type: 'click', timestamp: 1, selector: '#orders', label: '订单Tab' }
      ]
    });

    const addedSc = useSettingsStore
      .getState()
      .shortcuts.find((s) => s.command === '/check-orders');
    expect(addedSc).toBeDefined();
    expect(addedSc?.recordedSteps).toHaveLength(1);

    useSettingsStore.getState().updateShortcut(addedSc!.id, {
      command: 'orders-v2',
      title: '巡检订单页 v2'
    });
    useSettingsStore.getState().incrementShortcutRunCount(addedSc!.id);

    const updatedSc = useSettingsStore
      .getState()
      .shortcuts.find((s) => s.id === addedSc!.id);
    expect(updatedSc?.command).toBe('/orders-v2');
    expect(updatedSc?.title).toBe('巡检订单页 v2');
    expect(updatedSc?.runCount).toBe(1);

    useSettingsStore.getState().removeShortcut(addedSc!.id);
    expect(
      useSettingsStore.getState().shortcuts.some((s) => s.id === addedSc!.id)
    ).toBe(false);

    const taskId = useSettingsStore.getState().addScheduledTask({
      title: '每周一早报',
      cronLabel: '',
      prompt: '整理本周工单',
      enabled: true,
      scheduleType: 'weekly',
      timeOfDay: '08:45',
      weekdays: [1],
      executionMode: 'notify_only',
      playSound: true
    });

    let createdTask = useSettingsStore
      .getState()
      .scheduledTasks.find((t) => t.id === taskId);
    const t = getT();
    expect(createdTask?.cronLabel).toBe(
      t('runtime.shortcut.weeklyAt', {
        days: t('runtime.shortcut.weekdays.mon'),
        time: '08:45'
      })
    );
    expect(createdTask?.executionMode).toBe('notify_only');

    useSettingsStore.getState().updateScheduledTask(taskId, {
      scheduleType: 'interval',
      intervalMinutes: 15,
      executionMode: 'silent'
    });
    useSettingsStore.getState().recordScheduledTaskRun(taskId, {
      status: 'ok',
      summary: '已生成 3 条摘要',
      timestamp: 1700000000000
    });

    createdTask = useSettingsStore
      .getState()
      .scheduledTasks.find((t) => t.id === taskId);
    expect(createdTask?.cronLabel).toBe(
      getT()('runtime.shortcut.everyMinutes', { minutes: 15 })
    );
    expect(createdTask?.lastRunStatus).toBe('ok');
    expect(createdTask?.lastRunSummary).toBe('已生成 3 条摘要');

    useSettingsStore.getState().removeScheduledTask(taskId);
    expect(
      useSettingsStore.getState().scheduledTasks.some((t) => t.id === taskId)
    ).toBe(false);
  });

  it('developerMode 默认关闭，支持切换并在快照清洗中安全兼容', () => {
    const fallback = sanitizeSnapshot({});
    expect(fallback.developerMode).toBe(false);

    useSettingsStore.getState().setDeveloperMode(true);
    expect(useSettingsStore.getState().developerMode).toBe(true);

    const preserved = sanitizeSnapshot({ developerMode: true });
    expect(preserved.developerMode).toBe(true);
  });

  it('uiLanguage 默认跟随系统，非法值回落 system，切换后写入持久化快照', () => {
    expect(sanitizeSnapshot({}).uiLanguage).toBe('system');
    expect(sanitizeSnapshot({ uiLanguage: 'en' }).uiLanguage).toBe('en');
    expect(
      sanitizeSnapshot({ uiLanguage: 'fr' as unknown as 'en' }).uiLanguage
    ).toBe('system');

    useSettingsStore.getState().setUiLanguage('zh');
    expect(useSettingsStore.getState().uiLanguage).toBe('zh');
    useSettingsStore.getState().setUiLanguage('system');
    expect(useSettingsStore.getState().uiLanguage).toBe('system');
  });

  it('纯净模式下应过滤 gemini-web-experimental 并平滑回退方案模型，实验模式下保留且默认禁用', () => {
    const legacySnapshot = {
      providers: [
        {
          id: 'google-ai-studio',
          name: 'Google AI Studio',
          protocol: 'gemini-api' as const,
          enabled: true,
          isBuiltin: true,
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
          id: 'gemini-web-bridge',
          name: '网页会话桥接',
          protocol: 'gemini-web-experimental' as const,
          enabled: true,
          isBuiltin: true,
          models: [
            {
              id: 'gemini-web-session',
              label: 'web-session',
              enabled: true,
              capabilities: ['vision'] as const
            }
          ]
        }
      ] as unknown as ProviderConfig[],
      profiles: [
        {
          id: 'profile-web',
          name: '网页会话方案',
          permissionMode: 'ask' as const,
          roles: {
            useSeparateRoleModels: false,
            navigator: {
              providerId: 'gemini-web-bridge',
              modelId: 'gemini-web-session'
            },
            planner: {
              providerId: 'gemini-web-bridge',
              modelId: 'gemini-web-session'
            },
            smallFast: {
              providerId: 'gemini-web-bridge',
              modelId: 'gemini-web-session'
            },
            plannerThinking: false
          },
          autoApprove: {
            readPage: true,
            clickAndInput: false,
            formSubmit: false,
            executeJs: false
          },
          temperature: 0.2,
          maxSteps: 20,
          maxRetries: 2
        }
      ],
      activeProfileId: 'profile-web'
    };

    vi.stubGlobal('__ENABLE_EXPERIMENTAL_WEB_BRIDGE__', false);
    try {
      const clean = sanitizeSnapshot(legacySnapshot);
      expect(
        clean.providers.some((p) => p.protocol === 'gemini-web-experimental')
      ).toBe(false);
      expect(clean.agentConfig.roles.navigator.providerId).toBe(
        'google-ai-studio'
      );
      expect(clean.agentConfig.roles.navigator.modelId).toBe('gemini-3.5-flash');
    } finally {
      vi.unstubAllGlobals();
    }

    vi.stubGlobal('__ENABLE_EXPERIMENTAL_WEB_BRIDGE__', true);
    try {
      const experimentalDefaults = sanitizeSnapshot(null);
      const webProv = experimentalDefaults.providers.find(
        (p) => p.protocol === 'gemini-web-experimental'
      );
      expect(webProv).toBeDefined();
      expect(webProv?.enabled).toBe(false);
      expect(webProv?.isBuiltin).toBe(true);
      expect(webProv?.models).toEqual([
        {
          id: 'gemini-web-session',
          label: '网页会话（实验）',
          enabled: true,
          capabilities: ['vision', 'tools']
        }
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('实验模式下老配置缺失 gemini-web-bridge 时自动补回且默认禁用，已有空模型时补齐预置模型；纯净模式下仍完全剔除', () => {
    const oldSnapshotWithoutWebBridge = {
      providers: [
        {
          id: 'google-ai-studio',
          name: 'Google AI Studio',
          protocol: 'gemini-api' as const,
          enabled: false,
          isBuiltin: true,
          models: []
        }
      ] as ProviderConfig[]
    };

    vi.stubGlobal('__ENABLE_EXPERIMENTAL_WEB_BRIDGE__', true);
    try {
      const migrated = sanitizeSnapshot(oldSnapshotWithoutWebBridge);
      const webProv = migrated.providers.find((p) => p.id === 'gemini-web-bridge');
      expect(webProv).toBeDefined();
      expect(webProv?.protocol).toBe('gemini-web-experimental');
      expect(webProv?.enabled).toBe(false);
      expect(webProv?.isBuiltin).toBe(true);
      expect(webProv?.models).toEqual([
        {
          id: 'gemini-web-session',
          label: '网页会话（实验）',
          enabled: true,
          capabilities: ['vision', 'tools']
        }
      ]);
      // 全部服务商未启用时，不应误将禁用的网页桥接写入默认角色
      expect(migrated.agentConfig.roles.navigator).toEqual({
        providerId: '',
        modelId: ''
      });

      // 已存在但 models 为空时补齐默认模型，并保留原有的 enabled 与其他已有模型场景
      const existingEmptyModels = sanitizeSnapshot({
        providers: [
          {
            id: 'gemini-web-bridge',
            name: 'Gemini 网页桥接',
            protocol: 'gemini-web-experimental' as const,
            enabled: true,
            isBuiltin: true,
            models: []
          }
        ]
      });
      const repairedWeb = existingEmptyModels.providers.find(
        (p) => p.id === 'gemini-web-bridge'
      );
      expect(repairedWeb?.enabled).toBe(true);
      expect(repairedWeb?.models).toEqual([
        {
          id: 'gemini-web-session',
          label: '网页会话（实验）',
          enabled: true,
          capabilities: ['vision', 'tools']
        }
      ]);

      const existingCustomModels = sanitizeSnapshot({
        providers: [
          {
            id: 'gemini-web-bridge',
            name: 'Gemini 网页桥接',
            protocol: 'gemini-web-experimental' as const,
            enabled: true,
            isBuiltin: true,
            models: [
              {
                id: 'custom-web-model',
                label: '自定义网页模型',
                enabled: true,
                capabilities: ['tools']
              }
            ]
          }
        ]
      });
      const preservedWeb = existingCustomModels.providers.find(
        (p) => p.id === 'gemini-web-bridge'
      );
      expect(preservedWeb?.enabled).toBe(true);
      expect(preservedWeb?.models.map((m) => m.id)).toEqual(['custom-web-model']);
    } finally {
      vi.unstubAllGlobals();
    }

    vi.stubGlobal('__ENABLE_EXPERIMENTAL_WEB_BRIDGE__', false);
    try {
      const clean = sanitizeSnapshot(oldSnapshotWithoutWebBridge);
      expect(
        clean.providers.some(
          (p) =>
            p.id === 'gemini-web-bridge' ||
            p.protocol === 'gemini-web-experimental'
        )
      ).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('sanitizeSnapshot 迁移旧版 manualThinking、contextWindow 与角色思考强度', () => {
    const migrated = sanitizeSnapshot({
      providers: [
        {
          id: 'google-ai-studio',
          name: 'Google AI Studio',
          protocol: 'gemini-api',
          enabled: true,
          models: [
            {
              id: 'gemini-2.5-pro',
              label: 'gemini-2.5-pro',
              enabled: true,
              capabilities: ['vision', 'tools'],
              contextWindow: 1000000,
              manualThinking: true
            },
            {
              id: 'gemini-2.5-flash',
              label: 'gemini-2.5-flash',
              enabled: true,
              capabilities: ['vision', 'thinking', 'tools'],
              manualThinking: false
            }
          ]
        }
      ],
      profiles: [
        {
          id: 'p-legacy',
          name: '旧版思考字段',
          permissionMode: 'ask',
          roles: {
            navigator: { providerId: 'google-ai-studio', modelId: 'gemini-2.5-pro' },
            navigatorThinking: 'high',
            planner: { providerId: 'google-ai-studio', modelId: 'gemini-2.5-pro' },
            plannerThinking: false,
            smallFast: { providerId: 'google-ai-studio', modelId: 'gemini-2.5-flash' }
          } as never,
          autoApprove: {
            readPage: true,
            clickAndInput: false,
            formSubmit: false,
            executeJs: false
          },
          temperature: 0.2,
          maxSteps: 20,
          maxRetries: 2
        }
      ]
    });

    const proModel = migrated.providers[0].models.find((m) => m.id === 'gemini-2.5-pro');
    expect(proModel?.smartConfig).toBe(false);
    expect(proModel?.capabilities).toContain('thinking');
    expect(proModel?.autoMeta?.contextWindow).toBe(1000000);

    const flashModel = migrated.providers[0].models.find((m) => m.id === 'gemini-2.5-flash');
    expect(flashModel?.smartConfig).toBe(false);
    expect(flashModel?.capabilities).not.toContain('thinking');
    expect(flashModel?.overrides?.reasoningLevels).toEqual([]);

    expect(
      migrated.agentConfig.modelReasoningLevels?.['google-ai-studio::gemini-2.5-pro']
    ).toBe('high');
  });

  it('setModelReasoningLevel 按模型 key 更新推理档位', () => {
    const store = useSettingsStore.getState();
    store.setModelReasoningLevel('google-ai-studio::gemini-2.5-pro', 'low');
    expect(
      useSettingsStore.getState().agentConfig.modelReasoningLevels?.[
        'google-ai-studio::gemini-2.5-pro'
      ]
    ).toBe('low');
  });

  it('sanitizeSnapshot 迁移多方案到单一 agentConfig：取激活方案、无效 id 取第一个、旧默认步数归零、非法字段回落默认', () => {
    const baseRoles = {
      navigator: { providerId: 'google-ai-studio', modelId: 'gemini-3.5-flash' },
      planner: { providerId: 'google-ai-studio', modelId: 'gemini-3.5-flash' },
      plannerThinking: true,
      smallFast: { providerId: 'google-ai-studio', modelId: 'gemini-3.5-flash' }
    };
    const baseAutoApprove = {
      readPage: true,
      clickAndInput: false,
      formSubmit: false,
      executeJs: false
    };

    // 1. 多方案时取 activeProfileId 对应的方案，并将旧内置默认 maxSteps 归零
    const pickedActive = sanitizeSnapshot({
      activeProfileId: 'profile-relay-auto',
      profiles: [
        {
          id: 'profile-daily-aistudio',
          name: '日常 · AI Studio',
          permissionMode: 'ask',
          roles: baseRoles,
          autoApprove: baseAutoApprove,
          temperature: 0.2,
          maxSteps: 25,
          maxRetries: 2
        },
        {
          id: 'profile-relay-auto',
          name: '自定义 · 自动托管',
          permissionMode: 'auto',
          roles: baseRoles,
          autoApprove: { ...baseAutoApprove, clickAndInput: true },
          temperature: 0.1,
          maxSteps: 40,
          maxRetries: 3
        }
      ]
    });
    expect(pickedActive.agentConfig.permissionMode).toBe('auto');
    expect(pickedActive.agentConfig.autoApprove.clickAndInput).toBe(true);
    expect(pickedActive.agentConfig.temperature).toBe(0.1);
    expect(pickedActive.agentConfig.maxSteps).toBe(0);
    expect(pickedActive.agentConfig.maxRetries).toBe(3);
    expect('profiles' in pickedActive).toBe(false);
    expect('activeProfileId' in pickedActive).toBe(false);

    // 2. activeProfileId 无效时回落取第一个方案
    const fallbackFirst = sanitizeSnapshot({
      activeProfileId: 'non-existent-id',
      profiles: [
        {
          id: 'profile-local-cli',
          name: '免 Key · 本地 CLI',
          permissionMode: 'full',
          roles: baseRoles,
          autoApprove: baseAutoApprove,
          temperature: 0.4,
          maxSteps: 30,
          maxRetries: 1
        },
        {
          id: 'profile-custom',
          name: '其他方案',
          permissionMode: 'ask',
          roles: baseRoles,
          autoApprove: baseAutoApprove,
          temperature: 0.2,
          maxSteps: 25,
          maxRetries: 2
        }
      ]
    });
    expect(fallbackFirst.agentConfig.permissionMode).toBe('full');
    expect(fallbackFirst.agentConfig.temperature).toBe(0.4);
    expect(fallbackFirst.agentConfig.maxSteps).toBe(0);

    // 3. 用户自定义 maxSteps 保留，非内置 id 的 25 不归零
    const customMaxSteps = sanitizeSnapshot({
      activeProfileId: 'profile-custom',
      profiles: [
        {
          id: 'profile-custom',
          name: '用户自定义方案',
          permissionMode: 'ask',
          roles: baseRoles,
          autoApprove: baseAutoApprove,
          temperature: 0.2,
          maxSteps: 25,
          maxRetries: 2
        }
      ]
    });
    expect(customMaxSteps.agentConfig.maxSteps).toBe(25);

    // 4. 已迁移过的配置不再归零
    const alreadyMigrated = sanitizeSnapshot({
      maxStepsLimitMigrated: true,
      profiles: [
        {
          id: 'profile-daily-aistudio',
          name: '日常 · AI Studio',
          permissionMode: 'ask',
          roles: baseRoles,
          autoApprove: baseAutoApprove,
          temperature: 0.2,
          maxSteps: 25,
          maxRetries: 2
        }
      ]
    });
    expect(alreadyMigrated.agentConfig.maxSteps).toBe(25);
    expect(alreadyMigrated.maxStepsLimitMigrated).toBe(true);

    // 5. agentConfig 非法字段逐一校验回落默认
    const invalidFields = sanitizeSnapshot({
      agentConfig: {
        permissionMode: 'invalid' as never,
        roles: null as never,
        autoApprove: {
          readPage: 'yes' as never,
          clickAndInput: 1 as never,
          formSubmit: undefined as never,
          executeJs: true
        },
        temperature: -5,
        maxSteps: Number.NaN,
        maxRetries: 99
      }
    });
    expect(invalidFields.agentConfig.permissionMode).toBe('ask');
    expect(invalidFields.agentConfig.autoApprove).toEqual({
      readPage: true,
      clickAndInput: false,
      formSubmit: false,
      executeJs: true
    });
    expect(invalidFields.agentConfig.temperature).toBe(0.2);
    expect(invalidFields.agentConfig.maxSteps).toBe(0);
    expect(invalidFields.agentConfig.maxRetries).toBe(2);
  });
});
