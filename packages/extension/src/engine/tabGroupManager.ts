import {
  EXTENSION_GROUP_IDS_SESSION_KEY,
  type AgentConfig,
  type ManagedTabInfo,
  type ProviderConfig
} from '@gemini-chrome/shared';
import { resolveModelFamilyName } from '../llm/modelFamily';
import { resolveProviderAndModel } from '../llm/providerHub';
import { EngineError } from './cdpManager';
import {
  checkUrlAccess,
  isRestrictedBrowserUrl,
  SETTINGS_STORAGE_KEY
} from './securityGuard';

const DEFAULT_TAB_GROUP_TITLE = 'OpenSide';
const MAX_TAB_GROUP_TITLE_LENGTH = 24;
const GEMINI_TAB_GROUP_COLOR: chrome.tabGroups.ColorEnum = 'blue';

interface PersistedSessionGroupState {
  extensionGroupIds?: number[];
  sessionGroupMap?: Record<string, number>;
}

export function truncateTabGroupTitle(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return DEFAULT_TAB_GROUP_TITLE;
  return trimmed.length > MAX_TAB_GROUP_TITLE_LENGTH
    ? trimmed.slice(0, MAX_TAB_GROUP_TITLE_LENGTH)
    : trimmed;
}

export function formatTabGroupTitle(
  providers: ProviderConfig[],
  agentConfig?: Pick<AgentConfig, 'roles'>
): string {
  if (!agentConfig) return DEFAULT_TAB_GROUP_TITLE;
  const resolved = resolveProviderAndModel(providers, agentConfig.roles.navigator);
  if (!resolved) return DEFAULT_TAB_GROUP_TITLE;
  const matched = resolved.provider.models.find((m) => m.id === resolved.modelId);
  const label = matched?.label?.trim() || resolved.modelId;
  return truncateTabGroupTitle(resolveModelFamilyName(resolved.modelId, label) ?? label);
}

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
  private extensionGroupIds = new Set<number>();
  private sessionLoaded = false;
  private sessionLoadPromise: Promise<void> | null = null;
  private tabGroupedListener: ((tabId: number) => void) | null = null;

  // 标签页进入扩展组后的回调，避免 tabs.onUpdated 早于组登记导致误判
  setTabGroupedListener(listener: ((tabId: number) => void) | null): void {
    this.tabGroupedListener = listener;
  }

  private notifyTabGrouped(tabId: number): void {
    try {
      this.tabGroupedListener?.(tabId);
    } catch {
      // 回调异常不影响分组流程
    }
  }

  resetForTesting(): void {
    this.sessionGroupIds.clear();
    this.extensionGroupIds.clear();
    this.sessionLoaded = false;
    this.sessionLoadPromise = null;
  }

  private async ensureSessionStateLoaded(): Promise<void> {
    if (this.sessionLoaded) return;
    if (this.sessionLoadPromise) {
      await this.sessionLoadPromise;
      return;
    }

    this.sessionLoadPromise = (async () => {
      try {
        if (typeof chrome !== 'undefined' && chrome.storage?.session) {
          const data = await chrome.storage.session.get(EXTENSION_GROUP_IDS_SESSION_KEY);
          const raw = data?.[EXTENSION_GROUP_IDS_SESSION_KEY] as
            | PersistedSessionGroupState
            | undefined;
          if (raw) {
            if (Array.isArray(raw.extensionGroupIds)) {
              for (const gid of raw.extensionGroupIds) {
                if (typeof gid === 'number' && gid >= 0) {
                  this.extensionGroupIds.add(gid);
                }
              }
            }
            if (raw.sessionGroupMap && typeof raw.sessionGroupMap === 'object') {
              for (const [sid, gid] of Object.entries(raw.sessionGroupMap)) {
                if (typeof gid === 'number' && gid >= 0) {
                  this.sessionGroupIds.set(sid, gid);
                  this.extensionGroupIds.add(gid);
                }
              }
            }
          }
        }
      } catch {
        // 忽略 session storage 读取异常
      } finally {
        this.sessionLoaded = true;
      }
    })();

    await this.sessionLoadPromise;
  }

  private async saveSessionState(): Promise<void> {
    if (typeof chrome === 'undefined' || !chrome.storage?.session) return;
    const sessionGroupMap: Record<string, number> = {};
    for (const [sid, gid] of this.sessionGroupIds.entries()) {
      sessionGroupMap[sid] = gid;
    }
    const payload: PersistedSessionGroupState = {
      extensionGroupIds: Array.from(this.extensionGroupIds),
      sessionGroupMap
    };
    await chrome.storage.session
      .set({ [EXTENSION_GROUP_IDS_SESSION_KEY]: payload })
      .catch(() => {});
  }

  async resolveConfiguredGroupTitle(): Promise<string> {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        const data = await chrome.storage.local.get(SETTINGS_STORAGE_KEY);
        const snapshot = data?.[SETTINGS_STORAGE_KEY] as
          | {
              providers?: ProviderConfig[];
              agentConfig?: AgentConfig;
              profiles?: Array<AgentConfig & { id?: string }>;
              activeProfileId?: string;
            }
          | undefined;
        if (snapshot?.providers) {
          const config =
            snapshot.agentConfig ??
            (Array.isArray(snapshot.profiles)
              ? (snapshot.profiles.find((p) => p.id === snapshot.activeProfileId) ??
                snapshot.profiles[0])
              : undefined);
          return formatTabGroupTitle(snapshot.providers, config);
        }
      }
    } catch {
      // 忽略读取异常，使用默认标题
    }
    return DEFAULT_TAB_GROUP_TITLE;
  }

  getManagedGroupCount(): number {
    return this.sessionGroupIds.size;
  }

  getManagedGroupIds(): number[] {
    return Array.from(this.extensionGroupIds);
  }

  async isExtensionGroupLoaded(groupId: number): Promise<boolean> {
    await this.ensureSessionStateLoaded();
    return this.isExtensionGroup(groupId);
  }

  isExtensionGroup(groupId: number): boolean {
    return groupId >= 0 && this.extensionGroupIds.has(groupId);
  }

  getSessionIdByGroupId(groupId: number): string | null {
    for (const [sessionId, gid] of this.sessionGroupIds.entries()) {
      if (gid === groupId) return sessionId;
    }
    return null;
  }

  getGroupIdBySessionId(sessionId: string): number | null {
    return this.sessionGroupIds.get(sessionId) ?? null;
  }

  async resolveTabGroupState(tab?: chrome.tabs.Tab | null): Promise<{
    groupId: number;
    isExtensionGroup: boolean;
    boundSessionId: string | null;
  }> {
    await this.ensureSessionStateLoaded();
    const groupId = typeof tab?.groupId === 'number' ? tab.groupId : -1;
    const isExtensionGroup = this.isExtensionGroup(groupId);
    const boundSessionId = isExtensionGroup ? this.getSessionIdByGroupId(groupId) : null;
    return {
      groupId,
      isExtensionGroup,
      boundSessionId
    };
  }

  handleGroupRemoved(groupId: number): string | null {
    let removedSessionId: string | null = null;
    this.extensionGroupIds.delete(groupId);
    for (const [sessionId, gid] of this.sessionGroupIds.entries()) {
      if (gid === groupId) {
        this.sessionGroupIds.delete(sessionId);
        removedSessionId = sessionId;
      }
    }
    void this.saveSessionState();
    return removedSessionId;
  }

  private async verifyGroupAlive(sessionId: string): Promise<number | null> {
    await this.ensureSessionStateLoaded();
    const groupId = this.sessionGroupIds.get(sessionId);
    if (groupId === undefined) return null;

    try {
      const tabs = await chrome.tabs.query({ groupId });
      if (tabs.length === 0) {
        this.sessionGroupIds.delete(sessionId);
        this.extensionGroupIds.delete(groupId);
        void this.saveSessionState();
        return null;
      }
      return groupId;
    } catch {
      this.sessionGroupIds.delete(sessionId);
      this.extensionGroupIds.delete(groupId);
      void this.saveSessionState();
      return null;
    }
  }

  private async createAndRegisterGroup(
    sessionId: string,
    tabId: number,
    explicitTitle?: string
  ): Promise<number> {
    const newGroupId = await chrome.tabs.group({ tabIds: [tabId] });
    this.sessionGroupIds.set(sessionId, newGroupId);
    this.extensionGroupIds.add(newGroupId);
    this.notifyTabGrouped(tabId);
    await this.saveSessionState();

    const title = explicitTitle?.trim()
      ? truncateTabGroupTitle(explicitTitle)
      : await this.resolveConfiguredGroupTitle();

    if (chrome.tabGroups?.update) {
      await chrome.tabGroups
        .update(newGroupId, {
          title,
          color: GEMINI_TAB_GROUP_COLOR
        })
        .catch(() => {});
    }
    return newGroupId;
  }

  async ensureGroupForActiveTab(
    sessionId: string,
    tabId: number,
    explicitTitle?: string
  ): Promise<{ groupId: number; windowId?: number; reused: boolean }> {
    await this.ensureSessionStateLoaded();
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab || typeof tab.id !== 'number') {
      throw new EngineError('TAB_NOT_FOUND', `目标标签页 ${tabId} 不存在`);
    }

    const currentGroupId = typeof tab.groupId === 'number' ? tab.groupId : -1;
    if (this.isExtensionGroup(currentGroupId)) {
      const boundSessionId = this.getSessionIdByGroupId(currentGroupId);
      if (boundSessionId === sessionId || boundSessionId === null) {
        this.sessionGroupIds.set(sessionId, currentGroupId);
        await this.saveSessionState();
        this.notifyTabGrouped(tabId);
        return {
          groupId: currentGroupId,
          windowId: tab.windowId,
          reused: true
        };
      }
    }

    const existingGroupId = await this.verifyGroupAlive(sessionId);
    if (existingGroupId !== null) {
      try {
        await chrome.tabs.group({ tabIds: [tabId], groupId: existingGroupId });
        this.notifyTabGrouped(tabId);
        return {
          groupId: existingGroupId,
          windowId: tab.windowId,
          reused: true
        };
      } catch {
        this.sessionGroupIds.delete(sessionId);
        this.extensionGroupIds.delete(existingGroupId);
      }
    }

    const newGroupId = await this.createAndRegisterGroup(
      sessionId,
      tabId,
      explicitTitle
    );
    return {
      groupId: newGroupId,
      windowId: tab.windowId,
      reused: false
    };
  }

  private async ensureGroupForTab(sessionId: string, tabId: number): Promise<number> {
    const existingGroupId = await this.verifyGroupAlive(sessionId);

    if (existingGroupId !== null) {
      try {
        await chrome.tabs.group({ tabIds: [tabId], groupId: existingGroupId });
        this.notifyTabGrouped(tabId);
        return existingGroupId;
      } catch {
        // 原分组可能已被外部关闭，降级重建分组
        this.sessionGroupIds.delete(sessionId);
        this.extensionGroupIds.delete(existingGroupId);
      }
    }

    return this.createAndRegisterGroup(sessionId, tabId);
  }

  async updateAllGroupTitles(title: string): Promise<void> {
    await this.ensureSessionStateLoaded();
    if (!chrome.tabGroups?.update) return;
    const safeTitle = truncateTabGroupTitle(title);

    for (const groupId of Array.from(this.extensionGroupIds)) {
      try {
        await chrome.tabGroups.update(groupId, { title: safeTitle });
      } catch {
        this.handleGroupRemoved(groupId);
      }
    }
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

  async dissolveActiveGroup(windowId: number): Promise<void> {
    await this.ensureSessionStateLoaded();
    const [active] = await chrome.tabs.query({ active: true, windowId }).catch(() => []);
    const groupId = typeof active?.groupId === 'number' ? active.groupId : -1;
    if (!this.isExtensionGroup(groupId)) return;

    const tabs = await chrome.tabs.query({ groupId }).catch(() => []);
    const tabIds = tabs.map((t) => t.id).filter((id): id is number => typeof id === 'number');
    // 分组清空后由 tabGroups.onRemoved 统一回收会话映射
    if (tabIds.length > 0) {
      await chrome.tabs.ungroup(tabIds).catch(() => {});
    }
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
