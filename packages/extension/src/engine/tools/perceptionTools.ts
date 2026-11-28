import type {
  AccessibilityTreeOptions,
  AccessibilityTreeResult,
  AgentConfig,
  ProviderConfig
} from '@gemini-chrome/shared';
import {
  checkProviderCredentials,
  completeOnce,
  resolveProviderAndModel
} from '../../llm/providerHub';
import { cdpManager, EngineError } from '../cdpManager';
import type { SemanticSearchMatch, SemanticSearchResult } from '../a11yCore';
import { SETTINGS_STORAGE_KEY } from '../securityGuard';
import { throwIfAborted, type RegisteredTool } from './types';

interface A11yInvokeResult<T> {
  missing?: boolean;
  payload?: T;
}

async function invokeA11yMethod<T>(
  tabId: number,
  func: (...args: unknown[]) => A11yInvokeResult<T>,
  args: unknown[]
): Promise<T> {
  if (typeof chrome === 'undefined' || !chrome.scripting?.executeScript) {
    throw new EngineError('CDP_COMMAND_FAILED', 'chrome.scripting.executeScript 不可用');
  }

  const execOnce = async (): Promise<A11yInvokeResult<T> | undefined> => {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: false },
      func: func as (...a: never[]) => A11yInvokeResult<T>,
      args: args as never[]
    });
    return results[0]?.result;
  };

  let res = await execOnce().catch(() => undefined);
  if (!res || res.missing) {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ['content/accessibility-tree.js']
    });
    res = await execOnce();
  }

  if (!res || res.missing || res.payload === undefined) {
    throw new EngineError('CDP_COMMAND_FAILED', '无法在目标页面初始化无障碍树脚本');
  }
  return res.payload;
}

const SMALL_FAST_TIMEOUT_MS = 8000;
const TREE_LINE_RE =
  /^\s*-\s+([^\s"]+)\s+"((?:[^"\\]|\\.)*)"\s+\[ref=(ref_\d+)\](?:\s+\((.*)\))?/;
const REF_ID_RE = /^ref_\d+$/;

interface StoredSmallFastSettings {
  providers?: ProviderConfig[];
  agentConfig?: AgentConfig;
  profiles?: Array<AgentConfig & { id?: string }>;
  activeProfileId?: string;
}

interface ParsedRefInfo {
  refId: string;
  role: string;
  name: string;
  center: { x: number; y: number };
}

function parseAccessibilityRefs(pageContent: string): Map<string, ParsedRefInfo> {
  const map = new Map<string, ParsedRefInfo>();
  for (const line of pageContent.split('\n')) {
    const match = TREE_LINE_RE.exec(line);
    if (!match) continue;
    const role = match[1];
    const name = match[2].replace(/\\"/g, '"');
    const refId = match[3];
    const attrs = match[4] ?? '';
    const xMatch = /\bx=(-?\d+)/.exec(attrs);
    const yMatch = /\by=(-?\d+)/.exec(attrs);
    map.set(refId, {
      refId,
      role,
      name,
      center: {
        x: xMatch ? Number(xMatch[1]) : 0,
        y: yMatch ? Number(yMatch[1]) : 0
      }
    });
  }
  return map;
}

function parseSmallFastJson(rawText: string): Array<{ refId: string; reason: string }> {
  const trimmed = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const start = trimmed.indexOf('[');
  const end = trimmed.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) return [];

  try {
    const parsed = JSON.parse(trimmed.slice(start, end + 1)) as unknown;
    if (!Array.isArray(parsed)) return [];
    const items: Array<{ refId: string; reason: string }> = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      const refId = typeof obj.refId === 'string' ? obj.refId.trim() : '';
      if (!REF_ID_RE.test(refId)) continue;
      const reason =
        typeof obj.reason === 'string' && obj.reason.trim()
          ? obj.reason.trim()
          : '快速定位语义匹配';
      items.push({ refId, reason });
    }
    return items;
  } catch {
    return [];
  }
}

async function resolveSmallFastTarget(fallbackConfig: AgentConfig): Promise<{
  provider: ProviderConfig;
  modelId: string;
} | null> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return null;
  }
  try {
    const stored = await chrome.storage.local.get(SETTINGS_STORAGE_KEY);
    const raw = stored?.[SETTINGS_STORAGE_KEY] as StoredSmallFastSettings | undefined;
    const providers = Array.isArray(raw?.providers) ? raw.providers : [];
    if (providers.length === 0) return null;

    const profiles = Array.isArray(raw?.profiles) ? raw.profiles : [];
    const agentConfig =
      raw?.agentConfig ??
      profiles.find((p) => p.id === raw?.activeProfileId) ??
      profiles[0] ??
      fallbackConfig;

    const useSeparate = agentConfig.roles.useSeparateRoleModels === true;
    const primaryRef = useSeparate
      ? agentConfig.roles.smallFast
      : agentConfig.roles.navigator;

    let resolved = resolveProviderAndModel(providers, primaryRef);
    if (
      (!resolved || !checkProviderCredentials(resolved.provider).ok) &&
      useSeparate
    ) {
      resolved = resolveProviderAndModel(providers, agentConfig.roles.navigator);
    }

    if (!resolved || !checkProviderCredentials(resolved.provider).ok) {
      return null;
    }
    return resolved;
  } catch {
    return null;
  }
}

async function trySmallFastSemanticFind(
  tabId: number,
  query: string,
  limit: number,
  ctx: Parameters<RegisteredTool['execute']>[1]
): Promise<(SemanticSearchResult & { mode: 'llm_small_fast'; modelId: string }) | null> {
  const target = await resolveSmallFastTarget(ctx.agentConfig);
  if (!target) return null;

  const tree = await invokeA11yMethod<AccessibilityTreeResult>(
    tabId,
    (optsArg: unknown) => {
      const bridge = (
        window as unknown as {
          __geminiA11y?: {
            buildTree: (opts: AccessibilityTreeOptions) => AccessibilityTreeResult;
          };
        }
      ).__geminiA11y;
      if (!bridge) return { missing: true };
      return {
        missing: false,
        payload: bridge.buildTree(optsArg as AccessibilityTreeOptions)
      };
    },
    [
      {
        filter: 'interactive',
        maxDepth: 15,
        maxChars: 18000,
        redactSensitive: ctx.security.redactSensitiveFields
      } satisfies AccessibilityTreeOptions
    ]
  );

  const refMap = parseAccessibilityRefs(tree.pageContent);
  if (refMap.size === 0) return null;

  const timeoutController = new AbortController();
  const onCtxAbort = () => timeoutController.abort();
  if (ctx.signal.aborted) {
    timeoutController.abort();
  } else {
    ctx.signal.addEventListener('abort', onCtxAbort, { once: true });
  }
  const timer = setTimeout(() => timeoutController.abort(), SMALL_FAST_TIMEOUT_MS);

  try {
    const completion = await completeOnce({
      provider: target.provider,
      modelId: target.modelId,
      temperature: 0,
      maxOutputTokens: 512,
      thinkingLevel: 'off',
      signal: timeoutController.signal,
      systemPrompt:
        '你是网页交互元素语义定位器。只能从给定无障碍树中选择真实存在的 [ref=ref_x]，禁止编造不存在的 refId。仅返回 JSON 数组，不要输出多余说明。',
      messages: [
        {
          role: 'user',
          parts: [
            {
              type: 'text',
              text: `检索目标：${query}\n最多返回 ${limit} 个最匹配的交互元素，严格输出 JSON 数组格式：[{"refId":"ref_1","reason":"简短匹配理由"}]\n\n页面交互元素树：\n${tree.pageContent}`
            }
          ]
        }
      ]
    });

    const parsed = parseSmallFastJson(completion.text);
    const seen = new Set<string>();
    const matches: SemanticSearchMatch[] = [];

    for (const item of parsed) {
      if (seen.has(item.refId)) continue;
      const realNode = refMap.get(item.refId);
      if (!realNode) continue;
      seen.add(item.refId);
      matches.push({
        refId: realNode.refId,
        role: realNode.role,
        name: realNode.name,
        score: Math.max(10, 100 - matches.length * 5),
        reason: item.reason,
        center: realNode.center
      });
      if (matches.length >= limit) break;
    }

    if (matches.length === 0) return null;

    return {
      query,
      matches,
      rerankPending: false,
      rerankHookNote: `已通过 ${target.modelId} 完成语义定位`,
      mode: 'llm_small_fast',
      modelId: target.modelId
    };
  } catch {
    throwIfAborted(ctx.signal);
    return null;
  } finally {
    clearTimeout(timer);
    ctx.signal.removeEventListener('abort', onCtxAbort);
  }
}

export const perceptionTools: RegisteredTool[] = [
  {
    definition: {
      name: 'read_page',
      description:
        '提取当前标签页的无障碍语义树与交互元素引用（ref_x），支持交互过滤、子树聚焦与敏感输入自动脱敏。',
      category: 'perception',
      riskLevel: 'read',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: '目标标签页 ID，省略则自动解析当前会话活动页' },
          filter: {
            type: 'string',
            enum: ['interactive', 'all'],
            default: 'interactive',
            description: 'interactive 仅保留可交互节点，all 返回完整语义骨架'
          },
          maxDepth: { type: 'integer', default: 15, description: '最大 DOM 遍历深度' },
          maxChars: { type: 'integer', default: 50000, description: '输出字符上限，按行边界截断' },
          refId: { type: 'string', description: '仅聚焦读取指定 ref_x 节点及其子树' }
        }
      }
    },
    requiresTab: true,
    execute: async (input, ctx) => {
      const tabId = ctx.tabId!;
      const options: AccessibilityTreeOptions = {
        filter: input.filter === 'all' ? 'all' : 'interactive',
        maxDepth: typeof input.maxDepth === 'number' ? input.maxDepth : 15,
        maxChars: typeof input.maxChars === 'number' ? input.maxChars : 50000,
        refId: typeof input.refId === 'string' ? input.refId : undefined,
        redactSensitive: ctx.security.redactSensitiveFields
      };

      const tree = await invokeA11yMethod<AccessibilityTreeResult>(
        tabId,
        (optsArg: unknown) => {
          const bridge = (
            window as unknown as {
              __geminiA11y?: {
                buildTree: (opts: AccessibilityTreeOptions) => AccessibilityTreeResult;
              };
            }
          ).__geminiA11y;
          if (!bridge) return { missing: true };
          return {
            missing: false,
            payload: bridge.buildTree(optsArg as AccessibilityTreeOptions)
          };
        },
        [options]
      );

      return {
        tabId,
        text: tree.pageContent,
        data: tree
      };
    }
  },
  {
    definition: {
      name: 'get_page_text',
      description: '提取当前网页主体文本内容（优先读取 article / main 区域）。',
      category: 'perception',
      riskLevel: 'read',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: '目标标签页 ID' },
          maxChars: { type: 'integer', default: 50000, description: '文本最大字符数' }
        }
      }
    },
    requiresTab: true,
    execute: async (input, ctx) => {
      const tabId = ctx.tabId!;
      const maxChars = typeof input.maxChars === 'number' ? input.maxChars : 50000;
      const result = await invokeA11yMethod<{
        text: string;
        truncated: boolean;
        totalChars: number;
      }>(
        tabId,
        (limitArg: unknown) => {
          const bridge = (
            window as unknown as {
              __geminiA11y?: {
                extractPageText: (limit?: number) => {
                  text: string;
                  truncated: boolean;
                  totalChars: number;
                };
              };
            }
          ).__geminiA11y;
          if (!bridge) return { missing: true };
          return {
            missing: false,
            payload: bridge.extractPageText(limitArg as number)
          };
        },
        [maxChars]
      );

      return {
        tabId,
        text: result.text,
        data: result
      };
    }
  },
  {
    definition: {
      name: 'find',
      description: '根据自然语言描述在页面中语义检索匹配的交互元素，返回带 ref_x 的候选列表。',
      category: 'perception',
      riskLevel: 'read',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: '目标标签页 ID' },
          query: { type: 'string', description: '自然语言检索词，如“登录按钮”或“搜索输入框”' },
          limit: { type: 'integer', default: 10, description: '返回最大候选条数' }
        },
        required: ['query']
      }
    },
    requiresTab: true,
    execute: async (input, ctx) => {
      throwIfAborted(ctx.signal);
      const tabId = ctx.tabId!;
      const query = typeof input.query === 'string' ? input.query.trim() : '';
      if (!query) {
        throw new EngineError('INVALID_INPUT', 'find 工具需要非空的 query 参数');
      }
      const limit = Math.max(1, typeof input.limit === 'number' ? input.limit : 10);

      const llmResult = await trySmallFastSemanticFind(tabId, query, limit, ctx);
      if (llmResult) {
        const summary = llmResult.matches
          .map(
            (m) => `[${m.refId}] ${m.role} "${m.name}" (score=${m.score}, ${m.reason})`
          )
          .join('\n');
        return {
          tabId,
          text: summary,
          data: llmResult
        };
      }

      const localResult = await invokeA11yMethod<SemanticSearchResult>(
        tabId,
        (qArg: unknown, limitArg: unknown) => {
          const bridge = (
            window as unknown as {
              __geminiA11y?: {
                localSemanticSearch: (q: string, l?: number) => SemanticSearchResult;
              };
            }
          ).__geminiA11y;
          if (!bridge) return { missing: true };
          return {
            missing: false,
            payload: bridge.localSemanticSearch(qArg as string, limitArg as number)
          };
        },
        [query, limit]
      );

      const summary =
        localResult.matches.length === 0
          ? `未找到匹配 "${query}" 的页面元素`
          : localResult.matches
              .map(
                (m) =>
                  `[${m.refId}] ${m.role} "${m.name}" (score=${m.score}, ${m.reason})`
              )
              .join('\n');

      return {
        tabId,
        text: summary,
        data: {
          ...localResult,
          mode: 'local_fallback'
        }
      };
    }
  },
  {
    definition: {
      name: 'read_console_messages',
      description: '读取目标标签页最近缓冲的 Console 日志与异常信息（最多保留 300 条）。',
      category: 'debug',
      riskLevel: 'read',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: '目标标签页 ID' },
          level: {
            type: 'string',
            enum: ['all', 'log', 'info', 'warn', 'error', 'debug', 'exception'],
            default: 'all',
            description: '按日志级别过滤'
          },
          pattern: { type: 'string', description: '按正则表达式过滤日志内容或来源 URL' },
          clear: { type: 'boolean', default: false, description: '读取后是否清空缓冲区' }
        }
      }
    },
    requiresTab: true,
    execute: async (input, ctx) => {
      const tabId = ctx.tabId!;
      await cdpManager.attach(tabId, { keepAlive: true });
      const entries = cdpManager.getConsoleMessages(tabId, {
        level: typeof input.level === 'string' ? input.level : undefined,
        pattern: typeof input.pattern === 'string' ? input.pattern : undefined,
        clear: input.clear === true
      });
      return {
        tabId,
        text:
          entries.length === 0
            ? '暂无匹配的 Console 日志'
            : entries
                .map((e) => `[${e.level}] ${e.text}${e.url ? ` (${e.url})` : ''}`)
                .join('\n'),
        data: entries
      };
    }
  },
  {
    definition: {
      name: 'read_network_requests',
      description: '读取目标标签页最近缓冲的网络请求与状态码记录（最多保留 300 条）。',
      category: 'debug',
      riskLevel: 'read',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: '目标标签页 ID' },
          urlPattern: { type: 'string', description: '按 URL 正则过滤请求' },
          failedOnly: { type: 'boolean', default: false, description: '仅返回失败或 >=400 状态请求' },
          clear: { type: 'boolean', default: false, description: '读取后是否清空缓冲区' }
        }
      }
    },
    requiresTab: true,
    execute: async (input, ctx) => {
      const tabId = ctx.tabId!;
      await cdpManager.attach(tabId, { keepAlive: true });
      const entries = cdpManager.getNetworkRequests(tabId, {
        urlPattern: typeof input.urlPattern === 'string' ? input.urlPattern : undefined,
        failedOnly: input.failedOnly === true,
        clear: input.clear === true
      });
      return {
        tabId,
        text:
          entries.length === 0
            ? '暂无匹配的网络请求记录'
            : entries
                .map(
                  (r) =>
                    `${r.method} ${r.url} -> ${r.failed ? `FAILED (${r.errorText ?? 'error'})` : r.status ?? 'pending'}`
                )
                .join('\n'),
        data: entries
      };
    }
  }
];
