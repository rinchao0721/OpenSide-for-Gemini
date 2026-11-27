export const SIDE_PANEL_PATH = 'sidepanel.html';

interface SidePanelApi {
  setOptions: (options: chrome.sidePanel.PanelOptions) => Promise<void>;
  open: (options: chrome.sidePanel.OpenOptions) => Promise<void>;
  setPanelBehavior: (behavior: chrome.sidePanel.PanelBehavior) => Promise<void>;
}

export interface SidePanelScopeDeps {
  sidePanel: SidePanelApi | undefined;
  isExtensionGroup: (groupId: number) => Promise<boolean>;
  queryAllTabs: () => Promise<chrome.tabs.Tab[]>;
}

// 侧边栏只对扩展标签组内的标签页启用，组外标签页切换时由 Chrome 自动收起
export class SidePanelScope {
  private readonly enabledTabs = new Set<number>();
  // 用户已点开侧边栏、扩展组尚未建好的标签页，期间不因分组事件被收起
  private readonly pendingGroupTabs = new Set<number>();

  constructor(private readonly deps: SidePanelScopeDeps) {}

  async init(): Promise<void> {
    const api = this.deps.sidePanel;
    if (!api) return;
    await api.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
    await api.setOptions({ enabled: false }).catch(() => {});
    let tabs: chrome.tabs.Tab[] = [];
    try {
      tabs = await this.deps.queryAllTabs();
    } catch {
      return;
    }
    await Promise.all(
      tabs.map((tab) =>
        typeof tab.id === 'number' ? this.syncTab(tab.id, tab.groupId) : Promise.resolve()
      )
    );
  }

  async syncTab(tabId: number, groupId: number | undefined): Promise<void> {
    const inGroup =
      typeof groupId === 'number' && groupId >= 0
        ? await this.deps.isExtensionGroup(groupId).catch(() => false)
        : false;
    if (inGroup) {
      this.pendingGroupTabs.delete(tabId);
      await this.enableTab(tabId);
      return;
    }
    if (this.pendingGroupTabs.has(tabId)) return;
    await this.disableTab(tabId);
  }

  markTabGrouped(tabId: number): void {
    this.pendingGroupTabs.delete(tabId);
    void this.enableTab(tabId);
  }

  enableTab(tabId: number): Promise<void> {
    const api = this.deps.sidePanel;
    if (!api) return Promise.resolve();
    this.enabledTabs.add(tabId);
    return api
      .setOptions({ tabId, path: SIDE_PANEL_PATH, enabled: true })
      .catch(() => {});
  }

  async disableTab(tabId: number): Promise<void> {
    const api = this.deps.sidePanel;
    if (!api) return;
    this.enabledTabs.delete(tabId);
    await api.setOptions({ tabId, enabled: false }).catch(() => {});
  }

  // open 必须在用户手势的同步调用栈内发出，因此不在此之前 await 任何异步操作
  openForUserGesture(tabId: number): void {
    const api = this.deps.sidePanel;
    if (!api) return;
    this.pendingGroupTabs.add(tabId);
    void this.enableTab(tabId);
    api.open({ tabId }).catch(() => {});
  }

  forgetTab(tabId: number): void {
    this.enabledTabs.delete(tabId);
    this.pendingGroupTabs.delete(tabId);
  }

  isEnabledForTesting(tabId: number): boolean {
    return this.enabledTabs.has(tabId);
  }
}
