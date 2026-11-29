import type { AgentConfig, ProviderConfig } from './types/provider';
import type { McpBridgeStatus, McpServerEntry } from './types/mcp';
import type { ScheduledTaskItem, SecurityConfig, ShortcutItem } from './types/security';

export const DEFAULT_PROVIDERS: ProviderConfig[] = [
  {
    id: 'google-ai-studio',
    name: 'Google AI Studio',
    protocol: 'gemini-api',
    enabled: false,
    isBuiltin: true,
    apiKey: '',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    lastPingStatus: 'idle',
    models: []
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
    models: []
  },
  {
    id: 'openai-compat-relay',
    name: '自定义',
    protocol: 'openai-compat',
    enabled: false,
    isBuiltin: true,
    apiKey: '',
    baseUrl: 'https://api.openai.com/v1',
    lastPingStatus: 'idle',
    models: []
  },
  {
    id: 'local-gemini-cli',
    name: '本地 Gemini CLI',
    protocol: 'gemini-cli',
    enabled: false,
    isBuiltin: true,
    cliHostReady: false,
    cliAccountHint: '通过 Native Messaging 复用本机 Gemini CLI 宿主',
    lastPingStatus: 'idle',
    models: []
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
        label: '网页会话（实验）',
        enabled: true,
        capabilities: ['vision', 'tools']
      }
    ]
  }
];

export const DEFAULT_AGENT_CONFIG: AgentConfig = {
  permissionMode: 'ask',
  roles: {
    useSeparateRoleModels: false,
    navigator: { providerId: '', modelId: '' },
    planner: { providerId: '', modelId: '' },
    smallFast: { providerId: '', modelId: '' }
  },
  modelReasoningLevels: {},
  autoApprove: {
    readPage: true,
    clickAndInput: false,
    formSubmit: false,
    executeJs: false
  },
  temperature: 0.2,
  maxSteps: 0,
  maxRetries: 2
};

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
