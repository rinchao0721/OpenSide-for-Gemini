export const SIDE_PANEL_PATH = 'sidepanel.html';
// tabs.group 返回后才登记扩展组，onUpdated 可能先到，留出登记时间再判定
export const GROUP_REGISTER_GRACE_MS = 600;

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
  private readonly syncSeq = new Map<number, number>();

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
    const seq = (this.syncSeq.get(tabId) ?? 0) + 1;
    this.syncSeq.set(tabId, seq);
    const hasGroup = typeof groupId === 'number' && groupId >= 0;
    const checkGroup = () =>
      hasGroup ? this.deps.isExtensionGroup(groupId).catch(() => false) : Promise.resolve(false);

    let inGroup = await checkGroup();
    // 已启用的标签页被移入尚未登记的新组（如在扩展组之间迁移），等待登记后再判定
    if (!inGroup && hasGroup && this.enabledTabs.has(tabId) && !this.pendingGroupTabs.has(tabId)) {
      await new Promise((resolve) => setTimeout(resolve, GROUP_REGISTER_GRACE_MS));
      if (this.syncSeq.get(tabId) !== seq) return;
      inGroup = await checkGroup();
    }
    if (this.syncSeq.get(tabId) !== seq) return;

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
    this.syncSeq.delete(tabId);
  }

  isEnabledForTesting(tabId: number): boolean {
    return this.enabledTabs.has(tabId);
  }
}
