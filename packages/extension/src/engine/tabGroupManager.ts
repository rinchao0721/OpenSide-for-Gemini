import type { ManagedTabInfo } from '@gemini-chrome/shared';
import { checkUrlAccess, isRestrictedBrowserUrl } from './securityGuard';
import { EngineError } from './cdpManager';

const GEMINI_TAB_GROUP_TITLE = 'Gemini';
const GEMINI_TAB_GROUP_COLOR: chrome.tabGroups.ColorEnum = 'blue';

function toManagedTabInfo(tab: chrome.tabs.Tab): ManagedTabInfo {
  const url = tab.url ?? tab.pendingUrl ?? '';
  const access = checkUrlAccess(url, {
    blockedDomains: [],
    allowedDomains: [],
    redactSensitiveFields: true
  });
  return {
    tabId: tab.id ?? -1,
    windowId: tab.windowId,
    title: tab.title ?? '',
    url,
    active: Boolean(tab.active),
    groupId: tab.groupId ?? -1,
    blocked: !access.allowed && access.reason === 'blocked',
    injectable: Boolean(url) && !isRestrictedBrowserUrl(url)
  };
}

export class TabGroupManager {
  private sessionGroupIds = new Map<string, number>();

  getManagedGroupCount(): number {
    return this.sessionGroupIds.size;
  }

  handleGroupRemoved(groupId: number): void {
    for (const [sessionId, gid] of this.sessionGroupIds.entries()) {
      if (gid === groupId) {
        this.sessionGroupIds.delete(sessionId);
      }
    }
  }

  private async verifyGroupAlive(sessionId: string): Promise<number | null> {
    const groupId = this.sessionGroupIds.get(sessionId);
    if (groupId === undefined) return null;

    try {
      const tabs = await chrome.tabs.query({ groupId });
      if (tabs.length === 0) {
        this.sessionGroupIds.delete(sessionId);
        return null;
      }
      return groupId;
    } catch {
      this.sessionGroupIds.delete(sessionId);
      return null;
    }
  }

  private async ensureGroupForTab(sessionId: string, tabId: number): Promise<number> {
    const existingGroupId = await this.verifyGroupAlive(sessionId);

    if (existingGroupId !== null) {
      try {
        await chrome.tabs.group({ tabIds: [tabId], groupId: existingGroupId });
        return existingGroupId;
      } catch {
        // 原分组可能已被外部关闭，降级重建分组
        this.sessionGroupIds.delete(sessionId);
      }
    }

    const newGroupId = await chrome.tabs.group({ tabIds: [tabId] });
    this.sessionGroupIds.set(sessionId, newGroupId);

    if (chrome.tabGroups?.update) {
      await chrome.tabGroups
        .update(newGroupId, {
          title: GEMINI_TAB_GROUP_TITLE,
          color: GEMINI_TAB_GROUP_COLOR
        })
        .catch(() => {});
    }
    return newGroupId;
  }

  async getTabsContext(sessionId: string): Promise<{
    groupId: number | null;
    tabs: ManagedTabInfo[];
    activeTabId: number | null;
  }> {
    const groupId = await this.verifyGroupAlive(sessionId);
    let tabs: chrome.tabs.Tab[] = [];

    if (groupId !== null) {
      tabs = await chrome.tabs.query({ groupId });
    } else {
      tabs = await chrome.tabs.query({ currentWindow: true }).catch(() => []);
    }

    const managedTabs = tabs
      .filter((t) => typeof t.id === 'number')
      .map(toManagedTabInfo);
    const active = managedTabs.find((t) => t.active) ?? managedTabs[0] ?? null;

    return {
      groupId,
      tabs: managedTabs,
      activeTabId: active?.tabId ?? null
    };
  }

  async createManagedTab(sessionId: string, url?: string): Promise<ManagedTabInfo> {
    const targetUrl = url?.trim() || 'about:blank';
    const created = await chrome.tabs.create({
      url: targetUrl,
      active: true
    });

    if (typeof created.id !== 'number') {
      throw new EngineError('TAB_NOT_FOUND', '创建托管标签页失败');
    }

    const groupId = await this.ensureGroupForTab(sessionId, created.id);
    const latest = await chrome.tabs.get(created.id).catch(() => created);
    return {
      ...toManagedTabInfo(latest),
      groupId
    };
  }

  async closeManagedTab(sessionId: string, tabId: number): Promise<void> {
    const groupId = await this.verifyGroupAlive(sessionId);
    if (groupId === null) {
      throw new EngineError(
        'PERMISSION_DENIED',
        `当前会话尚未拥有托管标签组，禁止关闭标签页 ${tabId}`
      );
    }

    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) {
      throw new EngineError('TAB_NOT_FOUND', `标签页 ${tabId} 不存在`);
    }

    if (tab.groupId !== groupId) {
      throw new EngineError(
        'PERMISSION_DENIED',
        `越权操作：标签页 ${tabId} 不属于当前会话的托管标签组`
      );
    }

    await chrome.tabs.remove(tabId);
  }

  async resolveTargetTab(
    sessionId: string,
    explicitTabId?: number
  ): Promise<chrome.tabs.Tab> {
    if (typeof explicitTabId === 'number') {
      const tab = await chrome.tabs.get(explicitTabId).catch(() => null);
      if (!tab || typeof tab.id !== 'number') {
        throw new EngineError('TAB_NOT_FOUND', `目标标签页 ${explicitTabId} 不存在`);
      }
      return tab;
    }

    const groupId = await this.verifyGroupAlive(sessionId);
    if (groupId !== null) {
      const groupTabs = await chrome.tabs.query({ groupId });
      const activeInGroup = groupTabs.find((t) => t.active && typeof t.id === 'number');
      if (activeInGroup) return activeInGroup;
      const lastInGroup = [...groupTabs]
        .reverse()
        .find((t) => typeof t.id === 'number');
      if (lastInGroup) return lastInGroup;
    }

    const [activeTab] = await chrome.tabs.query({
      active: true,
      lastFocusedWindow: true
    });
    if (!activeTab || typeof activeTab.id !== 'number') {
      throw new EngineError('TAB_NOT_FOUND', '未找到可用的活动标签页');
    }
    return activeTab;
  }
}

export const tabGroupManager = new TabGroupManager();
