import { deriveCapabilities, inferAutoModelMeta, resolveModelMeta } from './modelMeta';
import type { ProviderConfig, ProviderPreset } from './types/provider';

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    group: 'china',
    protocol: 'openai-compat',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKeyPlaceholder: 'sk-...',
    docsUrl: 'https://api-docs.deepseek.com/',
    badge: 'OpenAI 兼容',
    defaultModels: [
      { id: 'deepseek-chat', capabilities: ['tools'], contextWindow: 64000 },
      { id: 'deepseek-reasoner', capabilities: ['thinking', 'tools'], contextWindow: 64000 }
    ]
  },
  {
    id: 'kimi-cn',
    name: 'Kimi（国内）',
    group: 'china',
    protocol: 'openai-compat',
    baseUrl: 'https://api.moonshot.cn/v1',
    apiKeyPlaceholder: 'sk-...',
    docsUrl: 'https://platform.moonshot.cn/docs',
    badge: 'OpenAI 兼容',
    defaultModels: [
      { id: 'kimi-k2.5', capabilities: ['vision', 'thinking', 'tools'], contextWindow: 256000 },
      { id: 'moonshot-v1-auto', capabilities: ['tools'], contextWindow: 128000 }
    ]
  },
  {
    id: 'kimi-intl',
    name: 'Kimi（国际）',
    group: 'global',
    protocol: 'openai-compat',
    baseUrl: 'https://api.moonshot.ai/v1',
    apiKeyPlaceholder: 'sk-...',
    docsUrl: 'https://platform.moonshot.ai/docs',
    badge: 'OpenAI 兼容',
    defaultModels: [
      { id: 'kimi-k2.5', capabilities: ['vision', 'thinking', 'tools'], contextWindow: 256000 }
    ]
  },
  {
    id: 'zhipu-cn',
    name: '智谱 BigModel',
    group: 'china',
    protocol: 'openai-compat',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    apiKeyPlaceholder: '输入智谱 API Key',
    docsUrl: 'https://docs.bigmodel.cn/',
    badge: 'OpenAI 兼容',
    defaultModels: [
      { id: 'glm-4.5', capabilities: ['thinking', 'tools'], contextWindow: 128000 },
      { id: 'glm-4.5v', capabilities: ['vision', 'thinking', 'tools'], contextWindow: 64000 },
      { id: 'glm-4-plus', capabilities: ['tools'], contextWindow: 128000 }
    ]
  },
  {
    id: 'zhipu-intl',
    name: 'Z.ai（国际）',
    group: 'global',
    protocol: 'openai-compat',
    baseUrl: 'https://api.z.ai/api/paas/v4',
    apiKeyPlaceholder: '输入 Z.ai API Key',
    docsUrl: 'https://docs.z.ai/',
    badge: 'OpenAI 兼容',
    defaultModels: [
      { id: 'glm-4.5', capabilities: ['thinking', 'tools'], contextWindow: 128000 },
      { id: 'glm-4.5v', capabilities: ['vision', 'thinking', 'tools'], contextWindow: 64000 }
    ]
  },
  {
    id: 'bailian-cn',
    name: '阿里云百炼（国内）',
    group: 'china',
    protocol: 'openai-compat',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    apiKeyPlaceholder: 'sk-...',
    docsUrl: 'https://help.aliyun.com/zh/model-studio/',
    badge: 'OpenAI 兼容',
    defaultModels: [
      { id: 'qwen-max', capabilities: ['tools'], contextWindow: 128000 },
      { id: 'qwen-plus', capabilities: ['tools'], contextWindow: 128000 },
      { id: 'qwen-vl-max', capabilities: ['vision', 'tools'], contextWindow: 32000 }
    ]
  },
  {
    id: 'bailian-intl',
    name: '阿里云百炼（国际）',
    group: 'global',
    protocol: 'openai-compat',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    apiKeyPlaceholder: 'sk-...',
    docsUrl: 'https://www.alibabacloud.com/help/en/model-studio/',
    badge: 'OpenAI 兼容',
    defaultModels: [
      { id: 'qwen-max', capabilities: ['tools'], contextWindow: 128000 },
      { id: 'qwen-plus', capabilities: ['tools'], contextWindow: 128000 },
      { id: 'qwen-vl-max', capabilities: ['vision', 'tools'], contextWindow: 32000 }
    ]
  },
  {
    id: 'minimax-cn',
    name: 'MiniMax（国内）',
    group: 'china',
    protocol: 'openai-compat',
    baseUrl: 'https://api.minimaxi.com/v1',
    apiKeyPlaceholder: '输入 MiniMax API Key',
    docsUrl: 'https://platform.minimaxi.com/document',
    badge: 'OpenAI 兼容',
    defaultModels: [
      {
        id: 'MiniMax-M3.1-Flash',
        capabilities: ['vision', 'thinking', 'tools'],
        contextWindow: 128000
      },
      { id: 'MiniMax-M3', capabilities: ['vision', 'thinking', 'tools'], contextWindow: 128000 }
    ]
  },
  {
    id: 'minimax-intl',
    name: 'MiniMax（国际）',
    group: 'global',
    protocol: 'openai-compat',
    baseUrl: 'https://api.minimax.io/v1',
    apiKeyPlaceholder: '输入 MiniMax API Key',
    docsUrl: 'https://platform.minimax.io/docs',
    badge: 'OpenAI 兼容',
    defaultModels: [
      {
        id: 'MiniMax-M3.1-Flash',
        capabilities: ['vision', 'thinking', 'tools'],
        contextWindow: 128000
      },
      { id: 'MiniMax-M3', capabilities: ['vision', 'thinking', 'tools'], contextWindow: 128000 }
    ]
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    group: 'global',
    protocol: 'openai-compat',
    baseUrl: 'https://openrouter.ai/api/v1',
    apiKeyPlaceholder: 'sk-or-v1-...',
    docsUrl: 'https://openrouter.ai/docs',
    badge: '聚合路由',
    defaultModels: [
      {
        id: 'google/gemini-3.5-flash',
        capabilities: ['vision', 'thinking', 'tools'],
        contextWindow: 1000000
      },
      { id: 'openai/gpt-4.1', capabilities: ['vision', 'tools'], contextWindow: 1000000 },
      {
        id: 'anthropic/claude-sonnet-4',
        capabilities: ['vision', 'thinking', 'tools'],
        contextWindow: 200000
      }
    ]
  },
  {
    id: 'ollama',
    name: 'Ollama（本地）',
    group: 'local',
    protocol: 'openai-compat',
    baseUrl: 'http://127.0.0.1:11434/v1',
    allowEmptyApiKey: true,
    apiKeyPlaceholder: '本地服务无需填写（可留空）',
    docsUrl: 'https://ollama.com/',
    badge: '本地免 Key',
    defaultModels: [
      { id: 'qwen2.5:14b', capabilities: ['tools'], contextWindow: 32768 },
      { id: 'llama3.2-vision:11b', capabilities: ['vision', 'tools'], contextWindow: 128000 }
    ]
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    group: 'global',
    protocol: 'anthropic-compat',
    baseUrl: 'https://api.anthropic.com/v1',
    apiKeyPlaceholder: 'sk-ant-...',
    docsUrl: 'https://docs.anthropic.com/',
    badge: 'Anthropic 兼容',
    defaultModels: [
      {
        id: 'claude-sonnet-4-20250514',
        capabilities: ['vision', 'thinking', 'tools'],
        contextWindow: 200000
      },
      {
        id: 'claude-3-7-sonnet-20250219',
        capabilities: ['vision', 'thinking', 'tools'],
        contextWindow: 200000
      }
    ]
  }
];

/**
 * 基于官方预设创建不与现有 ID 冲突的服务商配置实例。
 */
export function createProviderFromPreset(
  preset: ProviderPreset,
  existingIds: string[]
): ProviderConfig {
  const existingSet = new Set(existingIds);
  let id = preset.id;
  if (existingSet.has(id)) {
    let suffix = 2;
    while (existingSet.has(`${preset.id}-${suffix}`)) {
      suffix += 1;
    }
    id = `${preset.id}-${suffix}`;
  }

  return {
    id,
    name: preset.name,
    protocol: preset.protocol,
    enabled: true,
    isBuiltin: false,
    presetId: preset.id,
    apiKey: '',
    baseUrl: preset.baseUrl,
    allowEmptyApiKey: preset.allowEmptyApiKey,
    lastPingStatus: 'idle',
    models: preset.defaultModels.map((m) => {
      const autoMeta = inferAutoModelMeta({
        modelId: m.id,
        protocol: preset.protocol,
        providerHints: {
          contextWindow: m.contextWindow,
          vision: m.capabilities.includes('vision'),
          thinking: m.capabilities.includes('thinking')
        }
      });
      const baseDescriptor = {
        id: m.id,
        label: m.label ?? m.id,
        enabled: true,
        capabilities: [...m.capabilities],
        contextWindow: autoMeta.contextWindow ?? m.contextWindow,
        autoMeta,
        smartConfig: true
      };
      return {
        ...baseDescriptor,
        capabilities: deriveCapabilities(m.capabilities, resolveModelMeta(baseDescriptor))
      };
    })
  };
}
