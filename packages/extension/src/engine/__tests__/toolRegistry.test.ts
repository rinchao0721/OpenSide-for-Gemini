import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_AGENT_CONFIG,
  DEFAULT_SECURITY_CONFIG,
  type BrowserToolName
} from '@gemini-chrome/shared';
import { SETTINGS_STORAGE_KEY } from '../securityGuard';
import { cdpManager } from '../cdpManager';
import { ALL_ENGINE_TOOLS, ToolRegistry } from '../toolRegistry';

const ALL_EXPECTED_TOOLS: BrowserToolName[] = [
  'computer',
  'file_upload',
  'find',
  'form_input',
  'get_page_text',
  'gif_creator',
  'javascript_tool',
  'navigate',
  'read_console_messages',
  'read_network_requests',
  'read_page',
  'resize_window',
  'shortcuts_execute',
  'shortcuts_list',
  'tabs_close_mcp',
  'tabs_context',
  'tabs_context_mcp',
  'tabs_create',
  'tabs_create_mcp',
  'turn_answer_start',
  'update_plan',
  'upload_image',
  'browser_batch'
];

function createChromeMock() {
  const tabsState = new Map<number, chrome.tabs.Tab>([
    [
      1,
      {
        id: 1,
        index: 0,
        windowId: 100,
        highlighted: true,
        active: true,
        pinned: false,
        frozen: false,
        incognito: false,
        selected: true,
        discarded: false,
        autoDiscardable: true,
        groupId: -1,
        url: 'https://github.com/trending',
        title: 'GitHub Trending'
      }
    ],
    [
      2,
      {
        id: 2,
        index: 1,
        windowId: 100,
        highlighted: false,
        active: false,
        pinned: false,
        frozen: false,
        incognito: false,
        selected: false,
        discarded: false,
        autoDiscardable: true,
        groupId: -1,
        url: 'https://secure.bank.com/account',
        title: 'Online Banking'
      }
    ]
  ]);
  let nextTabId = 10;
  let nextGroupId = 500;

  const tabsUpdate = vi.fn(async (tabId: number, props: { url?: string }) => {
    const existing = tabsState.get(tabId);
    if (existing && props.url) {
      existing.url = props.url;
    }
    return existing;
  });

  const tabsCreate = vi.fn(async (props: { url?: string; active?: boolean }) => {
    const id = nextTabId++;
    const tab: chrome.tabs.Tab = {
      id,
      index: tabsState.size,
      windowId: 100,
      highlighted: true,
      active: props.active ?? true,
      pinned: false,
      frozen: false,
      incognito: false,
      selected: true,
      discarded: false,
      autoDiscardable: true,
      groupId: -1,
      url: props.url ?? 'about:blank',
      title: ''
    };
    tabsState.set(id, tab);
    return tab;
  });

  const tabsGroup = vi.fn(async (opts: { tabIds: number[]; groupId?: number }) => {
    const gid = opts.groupId ?? nextGroupId++;
    for (const tid of opts.tabIds) {
      const tab = tabsState.get(tid);
      if (tab) tab.groupId = gid;
    }
    return gid;
  });

  const tabsRemove = vi.fn(async (tabId: number) => {
    tabsState.delete(tabId);
  });

  const mockChrome = {
    runtime: {
      getURL: (path: string) => `chrome-extension://test-ext/${path}`
    },
    storage: {
      local: {
        get: vi.fn(async () => ({
          [SETTINGS_STORAGE_KEY]: {
            security: DEFAULT_SECURITY_CONFIG,
            agentConfig: {
              ...DEFAULT_AGENT_CONFIG,
              permissionMode: 'auto',
              autoApprove: {
                readPage: true,
                clickAndInput: true,
                formSubmit: false,
                executeJs: false
              }
            }
          }
        }))
      }
    },
    tabs: {
      get: vi.fn(async (tabId: number) => {
        const tab = tabsState.get(tabId);
        if (!tab) throw new Error('Tab not found');
        return tab;
      }),
      query: vi.fn(async (queryInfo: { groupId?: number; active?: boolean }) => {
        const all = Array.from(tabsState.values());
        return all.filter((t) => {
          if (typeof queryInfo.groupId === 'number' && t.groupId !== queryInfo.groupId) {
            return false;
          }
          if (typeof queryInfo.active === 'boolean' && t.active !== queryInfo.active) {
            return false;
          }
          return true;
        });
      }),
      update: tabsUpdate,
      create: tabsCreate,
      group: tabsGroup,
      remove: tabsRemove,
      sendMessage: vi.fn(async () => ({}))
    },
    tabGroups: {
      update: vi.fn(async () => ({}))
    },
    debugger: {
      attach: vi.fn(async () => {}),
      detach: vi.fn(async () => {}),
      sendCommand: vi.fn(async () => ({})),
      onEvent: { addListener: vi.fn() },
      onDetach: { addListener: vi.fn() }
    },
    scripting: {
      executeScript: vi.fn(async () => [{ result: { missing: false, payload: {} } }])
    }
  };

  return { mockChrome, tabsUpdate, tabsRemove };
}

describe('toolRegistry', () => {
  let registry: ToolRegistry;
  let mocks: ReturnType<typeof createChromeMock>;

  beforeEach(() => {
    registry = new ToolRegistry(ALL_ENGINE_TOOLS);
    mocks = createChromeMock();
    vi.stubGlobal('chrome', mocks.mockChrome);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('完整注册全部 23 个工具且 JSON Schema 合法无重复', () => {
    const defs = registry.listToolDefinitions();
    expect(defs.length).toBe(23);

    const names = new Set(defs.map((d) => d.name));
    expect(names.size).toBe(23);
    for (const expected of ALL_EXPECTED_TOOLS) {
      expect(names.has(expected)).toBe(true);
    }

    for (const def of defs) {
      expect(def.description.trim().length).toBeGreaterThan(4);
      expect(def.inputSchema.type).toBe('object');
      expect(typeof def.inputSchema.properties).toBe('object');
    }
  });

  it('高危站点 navigate 被拦截并返回 DOMAIN_BLOCKED 且跳转至 blocked.html', async () => {
    const res = await registry.executeTool({
      toolName: 'navigate',
      input: { url: 'https://my.bank.com/transfer' },
      tabId: 1,
      sessionId: 'sess-block-test'
    });

    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('DOMAIN_BLOCKED');
    expect(res.blockedDomain).toBe('my.bank.com');
    expect(mocks.tabsUpdate).toHaveBeenCalledTimes(1);
    expect(mocks.tabsUpdate.mock.calls[0][1].url).toContain('blocked.html');
  });

  it('tabs_create 自动加入蓝色 Gemini 标签组，tabs_close_mcp 禁止越权关闭未托管标签页', async () => {
    const createRes = await registry.executeTool({
      toolName: 'tabs_create',
      input: { url: 'https://github.com' },
      sessionId: 'sess-tab-iso'
    });
    expect(createRes.ok).toBe(true);
    const createdTabId = createRes.tabId!;
    expect(createdTabId).toBeGreaterThan(1);
    expect(mocks.mockChrome.tabGroups.update).toHaveBeenCalledWith(
      expect.any(Number),
      expect.objectContaining({ title: 'OpenSide', color: 'blue' })
    );

    // 尝试关闭非本会话创建的 tabId=1 应拒绝
    const illegalClose = await registry.executeTool({
      toolName: 'tabs_close_mcp',
      input: { tabId: 1 },
      sessionId: 'sess-tab-iso'
    });
    expect(illegalClose.ok).toBe(false);
    expect(illegalClose.errorCode).toBe('PERMISSION_DENIED');
    expect(mocks.tabsRemove).not.toHaveBeenCalled();

    // 关闭自己创建的托管标签页应成功
    const legalClose = await registry.executeTool({
      toolName: 'tabs_close_mcp',
      input: { tabId: createdTabId },
      sessionId: 'sess-tab-iso'
    });
    expect(legalClose.ok).toBe(true);
    expect(mocks.tabsRemove).toHaveBeenCalledWith(createdTabId);
  });

  it('browser_batch 支持多步串行执行及 AbortSignal 实时中断', async () => {
    const okBatch = await registry.executeTool({
      toolName: 'browser_batch',
      tabId: 1,
      sessionId: 'sess-batch-ok',
      input: {
        steps: [
          { toolName: 'update_plan', input: { steps: [{ title: '步骤1', status: 'done' }] } },
          { toolName: 'turn_answer_start', input: { summary: '准备回复' } }
        ]
      }
    });
    expect(okBatch.ok).toBe(true);
    expect(okBatch.text).toContain('共执行 2 步');

    const slowPromise = registry.executeTool({
      toolName: 'browser_batch',
      tabId: 1,
      sessionId: 'sess-abort',
      input: {
        steps: [
          { toolName: 'computer', input: { action: 'wait', duration: 10 } },
          { toolName: 'turn_answer_start', input: {} }
        ]
      }
    });

    setTimeout(() => {
      registry.abortSession('sess-abort');
    }, 30);

    const abortedRes = await slowPromise;
    expect(abortedRes.ok).toBe(false);
    expect(abortedRes.errorCode).toBe('ABORTED');
  });

  it('gif_creator 帧缓冲生命周期正常流转', async () => {
    const sessionId = 'sess-gif';
    const start = await registry.executeTool({
      toolName: 'gif_creator',
      input: { action: 'start_recording' },
      sessionId
    });
    expect(start.ok).toBe(true);

    const stop = await registry.executeTool({
      toolName: 'gif_creator',
      input: { action: 'stop_recording' },
      sessionId
    });
    expect(stop.ok).toBe(true);

    const exported = await registry.executeTool({
      toolName: 'gif_creator',
      input: { action: 'export' },
      sessionId
    });
    expect(exported.ok).toBe(true);
    expect(exported.text).toContain('GIF 编码器');

    const cleared = await registry.executeTool({
      toolName: 'gif_creator',
      input: { action: 'clear' },
      sessionId
    });
    expect(cleared.ok).toBe(true);
  });

  it('即使设置 skipPermissionCheck=true，黑名单页面依然强制拦截', async () => {
    const compRes = await registry.executeTool({
      toolName: 'computer',
      input: { action: 'screenshot' },
      tabId: 2,
      sessionId: 'sess-hard-block',
      skipPermissionCheck: true
    });
    expect(compRes.ok).toBe(false);
    expect(compRes.errorCode).toBe('DOMAIN_BLOCKED');

    const jsRes = await registry.executeTool({
      toolName: 'javascript_tool',
      input: { code: 'document.title' },
      tabId: 2,
      sessionId: 'sess-hard-block',
      skipPermissionCheck: true
    });
    expect(jsRes.ok).toBe(false);
    expect(jsRes.errorCode).toBe('DOMAIN_BLOCKED');

    const batchRes = await registry.executeTool({
      toolName: 'browser_batch',
      input: {
        steps: [
          { toolName: 'turn_answer_start', input: { summary: 'ok' } },
          { toolName: 'navigate', input: { url: 'https://checkout.paypal.com/' } }
        ]
      },
      tabId: 1,
      sessionId: 'sess-hard-block',
      skipPermissionCheck: true
    });
    expect(batchRes.ok).toBe(false);
    expect(batchRes.errorCode).toBe('DOMAIN_BLOCKED');
  });

  it('Console/Network 过滤传入非法正则时不崩溃并降级为子串匹配', () => {
    expect(() => cdpManager.getConsoleMessages(1, { pattern: '[unclosed' })).not.toThrow();
    expect(() => cdpManager.getNetworkRequests(1, { urlPattern: '(broken' })).not.toThrow();
  });
});
