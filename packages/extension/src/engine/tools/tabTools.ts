import { EngineError } from '../cdpManager';
import { checkUrlAccess } from '../securityGuard';
import { tabGroupManager } from '../tabGroupManager';
import type { RegisteredTool } from './types';

export const tabTools: RegisteredTool[] = [
  {
    definition: {
      name: 'tabs_context',
      description: '获取当前会话的托管标签页上下文列表（含标签组 ID、激活状态与安全状态）。',
      category: 'tabs',
      riskLevel: 'read',
      inputSchema: {
        type: 'object',
        properties: {}
      }
    },
    requiresTab: false,
    execute: async (_input, ctx) => {
      const info = await tabGroupManager.getTabsContext(ctx.sessionId);
      return {
        tabId: info.activeTabId ?? undefined,
        text: `共 ${info.tabs.length} 个标签页（groupId=${info.groupId ?? '未分组'}）`,
        data: info
      };
    }
  },
  {
    definition: {
      name: 'tabs_context_mcp',
      description: 'MCP 协议兼容的会话标签页上下文查询入口。',
      category: 'tabs',
      riskLevel: 'read',
      inputSchema: {
        type: 'object',
        properties: {}
      }
    },
    requiresTab: false,
    execute: async (_input, ctx) => {
      const info = await tabGroupManager.getTabsContext(ctx.sessionId);
      return {
        tabId: info.activeTabId ?? undefined,
        text: `共 ${info.tabs.length} 个标签页（groupId=${info.groupId ?? '未分组'}）`,
        data: info
      };
    }
  },
  {
    definition: {
      name: 'tabs_create',
      description: '创建新标签页并自动纳入当前会话专属的蓝色 Gemini 标签组。',
      category: 'tabs',
      riskLevel: 'interact',
      inputSchema: {
        type: 'object',
        properties: {
          url: { type: 'string', description: '可选初始打开的 URL，默认 about:blank' }
        }
      }
    },
    requiresTab: false,
    execute: async (input, ctx) => {
      const url = typeof input.url === 'string' ? input.url.trim() : undefined;
      if (url && url !== 'about:blank') {
        const access = checkUrlAccess(url, ctx.security);
        if (!access.allowed) {
          throw new EngineError(
            access.reason === 'blocked' ? 'DOMAIN_BLOCKED' : 'RESTRICTED_URL',
            `目标地址被安全策略禁止打开: ${url}`
          );
        }
      }
      const created = await tabGroupManager.createManagedTab(ctx.sessionId, url);
      return {
        tabId: created.tabId,
        text: `已在 Gemini 标签组 (${created.groupId}) 中创建标签页 ${created.tabId}`,
        data: created
      };
    }
  },
  {
    definition: {
      name: 'tabs_create_mcp',
      description: 'MCP 协议兼容的托管标签页创建入口，自动归入 Gemini 蓝色标签组。',
      category: 'tabs',
      riskLevel: 'interact',
      inputSchema: {
        type: 'object',
        properties: {
          url: { type: 'string', description: '可选初始打开的 URL，默认 about:blank' }
        }
      }
    },
    requiresTab: false,
    execute: async (input, ctx) => {
      const url = typeof input.url === 'string' ? input.url.trim() : undefined;
      if (url && url !== 'about:blank') {
        const access = checkUrlAccess(url, ctx.security);
        if (!access.allowed) {
          throw new EngineError(
            access.reason === 'blocked' ? 'DOMAIN_BLOCKED' : 'RESTRICTED_URL',
            `目标地址被安全策略禁止打开: ${url}`
          );
        }
      }
      const created = await tabGroupManager.createManagedTab(ctx.sessionId, url);
      return {
        tabId: created.tabId,
        text: `已在 Gemini 标签组 (${created.groupId}) 中创建标签页 ${created.tabId}`,
        data: created
      };
    }
  },
  {
    definition: {
      name: 'tabs_close_mcp',
      description: '关闭指定标签页，严格校验仅允许关闭本会话托管标签组内的标签页。',
      category: 'tabs',
      riskLevel: 'interact',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: '待关闭的托管标签页 ID' }
        },
        required: ['tabId']
      }
    },
    requiresTab: false,
    execute: async (input, ctx) => {
      const tabId = Number(input.tabId);
      if (!Number.isInteger(tabId) || tabId <= 0) {
        throw new EngineError('INVALID_INPUT', 'tabs_close_mcp 需要有效的整数 tabId');
      }
      await tabGroupManager.closeManagedTab(ctx.sessionId, tabId);
      return {
        tabId,
        text: `已安全关闭托管标签页 ${tabId}`
      };
    }
  }
];
