import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_AGENT_CONFIG,
  DEFAULT_PROVIDERS,
  EXTENSION_GROUP_IDS_SESSION_KEY,
  type ProviderConfig
} from '@gemini-chrome/shared';
import {
  formatTabGroupTitle,
  tabGroupManager,
  truncateTabGroupTitle
} from '../tabGroupManager';
import { resolveModelFamilyName } from '../../llm/modelFamily';

function createChromeTabGroupMock() {
  const tabsState = new Map<number, chrome.tabs.Tab>([
    [
      1,
      {
        id: 1,
        index: 0,
        windowId: 10,
        highlighted: true,
        active: true,
        pinned: false,
        frozen: false,
        incognito: false,
        selected: true,
        discarded: false,
        autoDiscardable: true,
        groupId: -1,
        url: 'https://example.com',
        title: 'Example'
      }
    ],
    [
      2,
      {
        id: 2,
        index: 1,
        windowId: 10,
        highlighted: false,
        active: false,
        pinned: false,
        frozen: false,
        incognito: false,
        selected: false,
        discarded: false,
        autoDiscardable: true,
        groupId: 99,
        url: 'https://user-group.example.com',
        title: 'User Grouped'
      }
    ]
  ]);

  const groupsState = new Map<
    number,
    { id: number; title?: string; color?: chrome.tabGroups.ColorEnum }
  >([[99, { id: 99, title: 'User Group', color: 'grey' }]]);
  const sessionStorage: Record<string, unknown> = {};
  let nextGroupId = 200;

  const tabsGroup = vi.fn(
    async (opts: { tabIds: number | number[]; groupId?: number }) => {
      const ids = Array.isArray(opts.tabIds) ? opts.tabIds : [opts.tabIds];
      const gid = opts.groupId ?? nextGroupId++;
      if (!groupsState.has(gid)) {
        groupsState.set(gid, { id: gid });
      }
      for (const id of ids) {
        const tab = tabsState.get(id);
        if (tab) {
          tab.groupId = gid;
        }
      }
      return gid;
    }
  );

  const tabGroupsUpdate = vi.fn(
    async (
      groupId: number,
      props: { title?: string; color?: chrome.tabGroups.ColorEnum }
    ) => {
      const existing = groupsState.get(groupId) ?? { id: groupId };
      if (props.title !== undefined) existing.title = props.title;
      if (props.color !== undefined) existing.color = props.color;
      groupsState.set(groupId, existing);
      return existing;
    }
  );

  vi.stubGlobal('chrome', {
    tabs: {
      get: vi.fn(async (tabId: number) => tabsState.get(tabId) ?? null),
      query: vi.fn(async (queryInfo: { groupId?: number }) => {
        if (typeof queryInfo.groupId === 'number') {
          return Array.from(tabsState.values()).filter(
            (t) => t.groupId === queryInfo.groupId
          );
        }
        return Array.from(tabsState.values());
      }),
      group: tabsGroup
    },
    tabGroups: {
      update: tabGroupsUpdate
    },
    storage: {
      session: {
        get: vi.fn(async (key: string) => ({ [key]: sessionStorage[key] })),
        set: vi.fn(async (items: Record<string, unknown>) => {
          Object.assign(sessionStorage, items);
        })
      },
      local: {
        get: vi.fn(async () => ({}))
      }
    }
  });

  return { tabsState, groupsState, sessionStorage, tabsGroup, tabGroupsUpdate };
}

describe('tabGroupManager 标签组绑定与模型标题', () => {
  beforeEach(() => {
    tabGroupManager.resetForTesting();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('组标题使用当前主模型 label 且超过 24 字符时截断', () => {
    expect(truncateTabGroupTitle('gemini-3.5-flash')).toBe('gemini-3.5-flash');
    expect(
      truncateTabGroupTitle('anthropic/claude-3-7-sonnet-20250219-extended')
    ).toBe('anthropic/claude-3-7-son');
    expect(
      truncateTabGroupTitle('anthropic/claude-3-7-sonnet-20250219-extended').length
    ).toBe(24);

    const providers: ProviderConfig[] = [
      {
        ...DEFAULT_PROVIDERS[0],
        enabled: true,
        models: [
          {
            id: 'very-long-model-id',
            label: 'My-Super-Long-Model-Display-Label',
            enabled: true,
            capabilities: ['tools']
          }
        ]
      }
    ];
    const title = formatTabGroupTitle(providers, {
      roles: {
        ...DEFAULT_AGENT_CONFIG.roles,
        navigator: {
          providerId: providers[0].id,
          modelId: 'very-long-model-id'
        }
      }
    });
    expect(title).toBe('My-Super-Long-Model-Disp');
    expect(title.length).toBe(24);
  });

  it('组标题识别模型系列名而非具体型号', () => {
    expect(resolveModelFamilyName('deepseek-flash')).toBe('DeepSeek');
    expect(resolveModelFamilyName('gemini-3.5-flash')).toBe('Gemini');
    expect(resolveModelFamilyName('anthropic/claude-3-7-sonnet')).toBe('Claude');
    expect(resolveModelFamilyName('gpt-5-mini')).toBe('GPT');
    expect(resolveModelFamilyName('openai/o3-mini')).toBe('GPT');
    expect(resolveModelFamilyName('qwen3-max')).toBe('Qwen');
    expect(resolveModelFamilyName('ep-2025', 'Doubao Pro')).toBe('Doubao');
    expect(resolveModelFamilyName('pro-model')).toBeNull();
    expect(resolveModelFamilyName('very-long-model-id')).toBeNull();

    const providers: ProviderConfig[] = [
      {
        ...DEFAULT_PROVIDERS[0],
        enabled: true,
        models: [
          {
            id: 'deepseek-flash',
            label: 'deepseek-flash',
            enabled: true,
            capabilities: ['tools']
          }
        ]
      }
    ];
    expect(
      formatTabGroupTitle(providers, {
        roles: {
          ...DEFAULT_AGENT_CONFIG.roles,
          navigator: { providerId: providers[0].id, modelId: 'deepseek-flash' }
        }
      })
    ).toBe('DeepSeek');
  });

  it('未分组标签页与用户自建组标签页均创建扩展组并设置蓝色与模型标题', async () => {
    const mock = createChromeTabGroupMock();

    // 未分组标签页 -> 新建扩展组
    const res1 = await tabGroupManager.ensureGroupForActiveTab(
      'sess-1',
      1,
      'gemini-3.5-flash'
    );
    expect(res1.reused).toBe(false);
    expect(res1.groupId).toBe(200);
    expect(mock.tabsState.get(1)?.groupId).toBe(200);
    expect(mock.groupsState.get(200)).toEqual({
      id: 200,
      title: 'gemini-3.5-flash',
      color: 'blue'
    });

    // 用户自建组 (groupId=99) 标签页 -> 移出原组并放入新扩展组
    const res2 = await tabGroupManager.ensureGroupForActiveTab(
      'sess-2',
      2,
      'gemini-3.5-flash'
    );
    expect(res2.reused).toBe(false);
    expect(res2.groupId).toBe(201);
    expect(mock.tabsState.get(2)?.groupId).toBe(201);
    expect(tabGroupManager.isExtensionGroup(99)).toBe(false);
    expect(tabGroupManager.isExtensionGroup(201)).toBe(true);

    // 已在扩展组内的标签页 -> 复用会话与组
    const res3 = await tabGroupManager.ensureGroupForActiveTab(
      'sess-1',
      1,
      'gemini-3.5-flash'
    );
    expect(res3.reused).toBe(true);
    expect(res3.groupId).toBe(200);

    // session storage 记录了扩展组集合
    expect(mock.sessionStorage[EXTENSION_GROUP_IDS_SESSION_KEY]).toMatchObject({
      extensionGroupIds: [200, 201]
    });
  });

  it('updateAllGroupTitles 更新全部扩展组标题且不影响用户自建组', async () => {
    const mock = createChromeTabGroupMock();
    await tabGroupManager.ensureGroupForActiveTab('sess-1', 1, 'gemini-3.5-flash');
    await tabGroupManager.updateAllGroupTitles('gemini-3.1-pro-preview');

    expect(mock.groupsState.get(200)?.title).toBe('gemini-3.1-pro-preview');
    expect(mock.groupsState.get(99)?.title).toBe('User Group');
  });
});
