import type { AgentProfile, ProviderConfig } from './types/provider';
import type { McpBridgeStatus, McpServerEntry } from './types/mcp';
import type { ScheduledTaskItem, SecurityConfig, ShortcutItem } from './types/security';

export const DEFAULT_PROVIDERS: ProviderConfig[] = [
  {
    id: 'google-ai-studio',
    name: 'Google AI Studio',
    protocol: 'gemini-api',
    enabled: true,
    isBuiltin: true,
    apiKey: '',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    lastPingStatus: 'idle',
    models: [
      {
        id: 'gemini-3.5-flash',
        label: 'gemini-3.5-flash',
        enabled: true,
        capabilities: ['vision', 'thinking', 'tools'],
        contextWindow: 1000000
      },
      {
        id: 'gemini-3.1-pro-preview',
        label: 'gemini-3.1-pro-preview',
        enabled: true,
        capabilities: ['vision', 'thinking', 'tools'],
        contextWindow: 1000000
      },
      {
        id: 'gemini-3.5-flash-lite',
        label: 'gemini-3.5-flash-lite',
        enabled: true,
        capabilities: ['vision', 'tools'],
        contextWindow: 1000000
      }
    ]
  },
  {
    id: 'google-vertex-ai',
    name: 'Google Vertex AI',
    protocol: 'vertex-ai',
    enabled: false,
    isBuiltin: true,
    gcpProjectId: 'my-gcp-project',
    gcpLocation: 'us-central1',
    vertexAuthMode: 'adc-proxy',
    lastPingStatus: 'idle',
    models: [
      {
        id: 'gemini-3.5-flash',
        label: 'gemini-3.5-flash (Vertex)',
        enabled: true,
        capabilities: ['vision', 'thinking', 'tools'],
        contextWindow: 1000000
      },
      {
        id: 'gemini-3.1-pro-preview',
        label: 'gemini-3.1-pro-preview (Vertex)',
        enabled: true,
        capabilities: ['vision', 'thinking', 'tools'],
        contextWindow: 1000000
      }
    ]
  },
  {
    id: 'openai-compat-relay',
    name: '自定义',
    protocol: 'openai-compat',
    enabled: true,
    isBuiltin: true,
    apiKey: '',
    baseUrl: 'https://api.openai.com/v1',
    lastPingStatus: 'idle',
    models: [
      {
        id: 'gpt-4o',
        label: 'gpt-4o',
        enabled: true,
        capabilities: ['vision', 'tools']
      },
      {
        id: 'gemini-3.5-flash',
        label: 'gemini-3.5-flash',
        enabled: true,
        capabilities: ['vision', 'thinking', 'tools']
      }
    ]
  },
  {
    id: 'local-gemini-cli',
    name: '本地 Gemini CLI',
    protocol: 'gemini-cli',
    enabled: true,
    isBuiltin: true,
    cliHostReady: false,
    cliAccountHint: '通过 Native Messaging 复用本机 Gemini CLI 宿主',
    lastPingStatus: 'idle',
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
  },
  {
    id: 'gemini-web-bridge',
    name: 'Gemini 网页桥接',
    protocol: 'gemini-web-experimental',
    enabled: false,
    isBuiltin: true,
    lastPingStatus: 'idle',
    models: [
      {
        id: 'gemini-web-session',
        label: '官方网页版会话（实验）',
        enabled: true,
        capabilities: ['vision']
      }
    ]
  }
];

export const DEFAULT_PROFILES: AgentProfile[] = [
  {
    id: 'profile-daily-aistudio',
    name: '日常 · AI Studio',
    description: '高性价比组合：主模型驱动日常推理与定位，支持按需启用分角色路由',
    permissionMode: 'ask',
    roles: {
      useSeparateRoleModels: false,
      navigator: { providerId: 'google-ai-studio', modelId: 'gemini-3.5-flash' },
      navigatorThinking: 'medium',
      planner: { providerId: 'google-ai-studio', modelId: 'gemini-3.1-pro-preview' },
      plannerThinking: true,
      plannerThinkingLevel: 'medium',
      smallFast: { providerId: 'google-ai-studio', modelId: 'gemini-3.5-flash-lite' }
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
    id: 'profile-local-cli',
    name: '免 Key · 本地 CLI',
    description: '通过 Native Messaging 复用本机 Gemini CLI 账号额度',
    permissionMode: 'ask',
    roles: {
      useSeparateRoleModels: false,
      navigator: { providerId: 'local-gemini-cli', modelId: 'gemini-3.5-flash' },
      navigatorThinking: 'medium',
      planner: { providerId: 'local-gemini-cli', modelId: 'gemini-3.5-flash' },
      plannerThinking: true,
      plannerThinkingLevel: 'medium',
      smallFast: { providerId: 'local-gemini-cli', modelId: 'gemini-3.5-flash' }
    },
    autoApprove: {
      readPage: true,
      clickAndInput: false,
      formSubmit: false,
      executeJs: false
    },
    temperature: 0.2,
    maxSteps: 30,
    maxRetries: 2
  },
  {
    id: 'profile-relay-auto',
    name: '自定义 · 自动托管',
    description: '非敏感站点自动托管执行，适合批量筛选与信息整理',
    permissionMode: 'auto',
    roles: {
      useSeparateRoleModels: false,
      navigator: { providerId: 'openai-compat-relay', modelId: 'gemini-3.5-flash' },
      navigatorThinking: 'medium',
      planner: { providerId: 'openai-compat-relay', modelId: 'gemini-3.5-flash' },
      plannerThinking: false,
      plannerThinkingLevel: 'off',
      smallFast: { providerId: 'openai-compat-relay', modelId: 'gemini-3.5-flash' }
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
];

export const DEFAULT_MCP_BRIDGE_STATUS: McpBridgeStatus = {
  localServerEnabled: true,
  nativeMessagingReady: false,
  wsPort: 39412,
  connectedClients: []
};

export const DEFAULT_MCP_SERVERS: McpServerEntry[] = [
  {
    id: 'filesystem',
    name: 'filesystem',
    enabled: false,
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-filesystem', '/path/to/workspace'],
    status: 'disconnected'
  },
  {
    id: 'github',
    name: 'github',
    enabled: false,
    transport: 'streamable-http',
    url: 'https://api.githubcopilot.com/mcp/',
    status: 'disconnected'
  }
];

export const DEFAULT_SECURITY_CONFIG: SecurityConfig = {
  blockedDomains: [
    '*.bank.*',
    '*.alipay.com',
    'paypal.com',
    '1password.com',
    'bitwarden.com',
    'chrome://*'
  ],
  allowedDomains: ['github.com', 'developer.chrome.com'],
  redactSensitiveFields: true
};

export const DEFAULT_SHORTCUTS: ShortcutItem[] = [
  {
    id: 'sc-summarize',
    command: '/summarize',
    title: '摘要当前页面',
    prompt: '请读取当前网页主体内容并提炼 3-5 条核心结论。',
    enabled: true,
    runCount: 0
  },
  {
    id: 'sc-extract',
    command: '/extract',
    title: '提取结构化列表',
    prompt: '提取页面中的核心表格或列表字段，并以 Markdown 表格输出。',
    boundDomain: 'github.com',
    enabled: true,
    runCount: 0
  },
  {
    id: 'sc-debug-console',
    command: '/debug',
    title: '排查页面报错',
    prompt: '读取当前标签页的 Console 日志与失败的网络请求，总结可能原因。',
    enabled: true,
    runCount: 0
  }
];

export const DEFAULT_SCHEDULED_TASKS: ScheduledTaskItem[] = [
  {
    id: 'task-gh-trending',
    title: '每日 09:00 抓取 GitHub Trending 摘要',
    cronLabel: '每天 09:00',
    prompt: '打开 github.com/trending，筛选 TypeScript 与 AI 相关仓库并生成简报。',
    enabled: false,
    lastRunAt: '尚未执行',
    scheduleType: 'daily',
    timeOfDay: '09:00',
    executionMode: 'silent',
    playSound: true
  }
];
