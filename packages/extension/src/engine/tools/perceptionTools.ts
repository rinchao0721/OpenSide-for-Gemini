import type { AccessibilityTreeOptions, AccessibilityTreeResult } from '@gemini-chrome/shared';
import { cdpManager, EngineError } from '../cdpManager';
import type { SemanticSearchResult } from '../a11yCore';
import type { RegisteredTool } from './types';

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
      const tabId = ctx.tabId!;
      const query = typeof input.query === 'string' ? input.query.trim() : '';
      if (!query) {
        throw new EngineError('INVALID_INPUT', 'find 工具需要非空的 query 参数');
      }
      const limit = typeof input.limit === 'number' ? input.limit : 10;

      const result = await invokeA11yMethod<SemanticSearchResult>(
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
        result.matches.length === 0
          ? `未找到匹配 "${query}" 的页面元素`
          : result.matches
              .map(
                (m) =>
                  `[${m.refId}] ${m.role} "${m.name}" (score=${m.score}, ${m.reason})`
              )
              .join('\n');

      return {
        tabId,
        text: summary,
        data: result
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
      await cdpManager.attach(tabId);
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
      await cdpManager.attach(tabId);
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
