import type {
  LlmCompletionRequest,
  LlmCompletionResponse,
  LlmMessage,
  LlmStopReason,
  LlmStreamEvent,
  ModelCapability,
  ModelDescriptor,
  ProviderConfig,
  ProviderFetchModelsResult,
  ProviderPingResult,
  ToolDefinition
} from '@gemini-chrome/shared';
import {
  computeSafeStreamPrefix,
  extractPromptToolCalls,
  serializeConversationPrompt
} from './promptToolProtocol';
import { abortableSleep, LlmProviderError } from './shared';

const WEB_BRIDGE_TAB_URL_PATTERNS = ['https://gemini.google.com/*'];
const WEB_BRIDGE_ENTRY_URL = 'https://gemini.google.com/';
const WEB_BRIDGE_APP_URL = 'https://gemini.google.com/app';
const WEB_BRIDGE_POLL_INTERVAL_MS = 350;
const WEB_BRIDGE_TIMEOUT_MS = 90_000;
const WEB_BRIDGE_WAIT_TAB_LOAD_MS = 30_000;
const WEB_BRIDGE_LOAD_POLL_INTERVAL_MS = 150;
const WEB_BRIDGE_MAX_GENERATION_MS = 180_000;
const WEB_BRIDGE_STALL_WAKEUP_MS = 10_000;
const WEB_BRIDGE_STALL_RECOVERY_MS = 30_000;
const WEB_BRIDGE_WAKEUP_HOLD_MS = 350;
const WEB_BRIDGE_CDP_VERSION = '1.3';
const WEB_BRIDGE_DEBUGGER_IDLE_DETACH_MS = 25_000;
const WEB_PROMPT_MAX_CHARS = 24_000;
const WEB_MAX_IMAGES_PER_TURN = 3;

export type WebBridgeCompletionRequest = LlmCompletionRequest & {
  sessionId?: string;
  webConversationId?: string;
  onEphemeralTabCreated?: (tabId: number) => void;
};

export type WebBridgeCompletionResponse = LlmCompletionResponse & {
  webConversationId?: string;
};

export interface WebBridgeDeps {
  queryTabs?: (queryInfo: chrome.tabs.QueryInfo) => Promise<chrome.tabs.Tab[]>;
  getTab?: (tabId: number) => Promise<chrome.tabs.Tab | undefined>;
  createTab?: (
    createProperties: chrome.tabs.CreateProperties
  ) => Promise<chrome.tabs.Tab | undefined>;
  updateTab?: (
    tabId: number,
    updateProperties: chrome.tabs.UpdateProperties
  ) => Promise<chrome.tabs.Tab | undefined>;
  removeTab?: (tabId: number) => Promise<void>;
  reloadTab?: (tabId: number) => Promise<void>;
  updateWindow?: (
    windowId: number,
    updateInfo: chrome.windows.UpdateInfo
  ) => Promise<chrome.windows.Window | undefined>;
  executeScript?: <T>(
    tabId: number,
    func: (...args: unknown[]) => T | Promise<T>,
    args?: unknown[]
  ) => Promise<T | undefined>;
  executeMainWorldScript?: (
    tabId: number,
    func: () => unknown
  ) => Promise<unknown>;
  attachDebugger?: (tabId: number, version: string) => Promise<void>;
  sendDebuggerCommand?: (
    tabId: number,
    method: string,
    params?: Record<string, unknown>
  ) => Promise<unknown>;
  detachDebugger?: (tabId: number) => Promise<void>;
  debuggerIdleDetachMs?: number;
  pollIntervalMs?: number;
  maxPollTimeoutMs?: number;
  waitForTabLoadMs?: number;
  loadPollIntervalMs?: number;
  maxGenerationMs?: number;
  stallWakeupMs?: number;
  stallRecoveryMs?: number;
  wakeupHoldMs?: number;
  guideLogin?: boolean;
}

interface ProbePageResult {
  ready: boolean;
  reason?: 'not_logged_in' | 'no_editor';
  baselineCount?: number;
  pageUrl?: string;
}

interface WebImageAttachment {
  dataBase64: string;
  mimeType: string;
  name: string;
}

interface SubmitPromptResult {
  ok: boolean;
  reason?: 'not_logged_in' | 'no_editor' | 'submit_failed';
  baselineCount?: number;
  baselineLastText?: string;
}

interface PollResponseResult {
  text: string;
  generating: boolean;
  count: number;
  pageUrl?: string;
}

interface WebTabSessionState {
  baselineCount: number;
  toolsSignature: string;
  syncedMessageCount: number;
  systemSignature: string;
  firstMessageKey: string;
}

type WaitTabReadyResult =
  | { ready: true; tab?: chrome.tabs.Tab; baselineCount?: number }
  | {
      ready: false;
      reason: 'not_logged_in' | 'timeout' | 'tab_closed' | 'tab_discarded' | 'aborted';
      tab?: chrome.tabs.Tab;
    };

let lastGuidedLoginTabId: number | null = null;
let tabSessionCache: Map<number, WebTabSessionState> | null = null;
let sessionBridgeTabs: Map<string, number> | null = null;
let ephemeralCreatedTabIds: Set<number> | null = null;
let tabMutexQueue: Map<number, Promise<void>> | null = null;
let sessionResolveQueue: Map<string, Promise<void>> | null = null;
let debuggerAttachedTabIds: Set<number> | null = null;
let debuggerActiveRuns: Map<number, number> | null = null;
let debuggerIdleTimers: Map<number, ReturnType<typeof setTimeout>> | null = null;
let debuggerMutexQueue: Map<number, Promise<void>> | null = null;
let debuggerListenersRegistered = false;

function getTabSessionCache(): Map<number, WebTabSessionState> {
  if (!tabSessionCache) {
    tabSessionCache = new Map();
  }
  return tabSessionCache;
}

function getSessionBridgeTabs(): Map<string, number> {
  if (!sessionBridgeTabs) {
    sessionBridgeTabs = new Map();
  }
  return sessionBridgeTabs;
}

function getEphemeralCreatedTabIds(): Set<number> {
  if (!ephemeralCreatedTabIds) {
    ephemeralCreatedTabIds = new Set();
  }
  return ephemeralCreatedTabIds;
}

function getTabMutexQueue(): Map<number, Promise<void>> {
  if (!tabMutexQueue) {
    tabMutexQueue = new Map();
  }
  return tabMutexQueue;
}

function getSessionResolveQueue(): Map<string, Promise<void>> {
  if (!sessionResolveQueue) {
    sessionResolveQueue = new Map();
  }
  return sessionResolveQueue;
}

/**
 * 清理模块内缓存的引导标签页 ID、临时会话标签与增量状态（仅用于单元测试隔离）。
 */
export function resetWebBridgeStateForTesting(): void {
  lastGuidedLoginTabId = null;
  tabSessionCache?.clear();
  sessionBridgeTabs?.clear();
  ephemeralCreatedTabIds?.clear();
  tabMutexQueue?.clear();
  sessionResolveQueue?.clear();
  if (debuggerIdleTimers) {
    for (const timer of debuggerIdleTimers.values()) {
      clearTimeout(timer);
    }
    debuggerIdleTimers.clear();
  }
  debuggerAttachedTabIds?.clear();
  debuggerActiveRuns?.clear();
  debuggerMutexQueue?.clear();
}

function getDebuggerAttachedTabIds(): Set<number> {
  if (!debuggerAttachedTabIds) {
    debuggerAttachedTabIds = new Set<number>();
  }
  return debuggerAttachedTabIds;
}

function getDebuggerActiveRuns(): Map<number, number> {
  if (!debuggerActiveRuns) {
    debuggerActiveRuns = new Map<number, number>();
  }
  return debuggerActiveRuns;
}

function getDebuggerIdleTimers(): Map<number, ReturnType<typeof setTimeout>> {
  if (!debuggerIdleTimers) {
    debuggerIdleTimers = new Map<number, ReturnType<typeof setTimeout>>();
  }
  return debuggerIdleTimers;
}

function getDebuggerMutexQueue(): Map<number, Promise<void>> {
  if (!debuggerMutexQueue) {
    debuggerMutexQueue = new Map<number, Promise<void>>();
  }
  return debuggerMutexQueue;
}

function clearDebuggerIdleTimer(tabId: number): void {
  const timers = getDebuggerIdleTimers();
  const existing = timers.get(tabId);
  if (existing !== undefined) {
    clearTimeout(existing);
    timers.delete(tabId);
  }
}

function ensureDebuggerListeners(): void {
  if (debuggerListenersRegistered) return;
  debuggerListenersRegistered = true;
  if (typeof chrome === 'undefined') return;

  chrome.debugger?.onDetach?.addListener((source) => {
    if (typeof source?.tabId === 'number') {
      clearDebuggerIdleTimer(source.tabId);
      getDebuggerAttachedTabIds().delete(source.tabId);
    }
  });

  chrome.tabs?.onRemoved?.addListener((tabId) => {
    clearDebuggerIdleTimer(tabId);
    getDebuggerAttachedTabIds().delete(tabId);
    getDebuggerActiveRuns().delete(tabId);
  });
}

function resolveAttachDebugger(
  deps: WebBridgeDeps
): ((tabId: number, version: string) => Promise<void>) | undefined {
  if (deps.attachDebugger) return deps.attachDebugger;
  if (typeof chrome !== 'undefined' && chrome.debugger?.attach) {
    return (tabId, version) => chrome.debugger.attach({ tabId }, version);
  }
  return undefined;
}

function resolveSendDebuggerCommand(
  deps: WebBridgeDeps
):
  | ((
      tabId: number,
      method: string,
      params?: Record<string, unknown>
    ) => Promise<unknown>)
  | undefined {
  if (deps.sendDebuggerCommand) return deps.sendDebuggerCommand;
  if (typeof chrome !== 'undefined' && chrome.debugger?.sendCommand) {
    return (tabId, method, params) =>
      chrome.debugger.sendCommand({ tabId }, method, params);
  }
  return undefined;
}

function resolveDetachDebugger(
  deps: WebBridgeDeps
): ((tabId: number) => Promise<void>) | undefined {
  if (deps.detachDebugger) return deps.detachDebugger;
  if (typeof chrome !== 'undefined' && chrome.debugger?.detach) {
    return (tabId) => chrome.debugger.detach({ tabId });
  }
  return undefined;
}

function withDebuggerMutex<T>(
  tabId: number,
  task: () => Promise<T>
): Promise<T> {
  return withQueuedMutex(getDebuggerMutexQueue(), tabId, task) as Promise<T>;
}

/**
 * 附着 CDP 调试器并开启焦点模拟与活跃生命周期状态，防止后台标签页被 Chromium 节流冻结。
 */
async function ensureBridgeDebuggerKeepalive(
  tabId: number,
  deps: WebBridgeDeps
): Promise<boolean> {
  ensureDebuggerListeners();
  return withDebuggerMutex(tabId, async () => {
    clearDebuggerIdleTimer(tabId);
    const attach = resolveAttachDebugger(deps);
    const send = resolveSendDebuggerCommand(deps);
    if (!attach || !send) return false;

    const attachedIds = getDebuggerAttachedTabIds();
    if (!attachedIds.has(tabId)) {
      try {
        await attach(tabId, WEB_BRIDGE_CDP_VERSION);
        attachedIds.add(tabId);
      } catch {
        // 外部调试器已占用或目标不可附着时不写入集合，避免后续误调用 detach
        return false;
      }
    }

    const isDetachedErr = (msg: string) =>
      /not attached|no target|detached|cannot access/i.test(msg);

    const applyKeepaliveCommands = async (): Promise<boolean> => {
      let anySucceeded = false;
      for (const [method, params] of [
        ['Emulation.setFocusEmulationEnabled', { enabled: true }],
        ['Page.setWebLifecycleState', { state: 'active' }]
      ] as const) {
        try {
          await send(tabId, method, params);
          anySucceeded = true;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (isDetachedErr(msg)) {
            throw err;
          }
        }
      }
      return anySucceeded;
    };

    try {
      return await applyKeepaliveCommands();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (isDetachedErr(msg)) {
        attachedIds.delete(tabId);
        try {
          await attach(tabId, WEB_BRIDGE_CDP_VERSION);
          attachedIds.add(tabId);
          return await applyKeepaliveCommands();
        } catch {
          attachedIds.delete(tabId);
          return false;
        }
      }
      return false;
    }
  });
}

async function detachBridgeDebugger(
  tabId: number,
  deps: WebBridgeDeps
): Promise<void> {
  await withDebuggerMutex(tabId, async () => {
    clearDebuggerIdleTimer(tabId);
    const attachedIds = getDebuggerAttachedTabIds();
    if (!attachedIds.has(tabId)) return;
    attachedIds.delete(tabId);
    const detach = resolveDetachDebugger(deps);
    if (!detach) return;
    await detach(tabId).catch(() => undefined);
  });
}

function beginDebuggerActivity(tabId: number): void {
  clearDebuggerIdleTimer(tabId);
  const runs = getDebuggerActiveRuns();
  runs.set(tabId, (runs.get(tabId) ?? 0) + 1);
}

function endDebuggerActivity(tabId: number, deps: WebBridgeDeps): void {
  const runs = getDebuggerActiveRuns();
  const remaining = (runs.get(tabId) ?? 0) - 1;
  if (remaining > 0) {
    runs.set(tabId, remaining);
    return;
  }
  runs.delete(tabId);
  if (!getDebuggerAttachedTabIds().has(tabId)) return;

  const delayMs = deps.debuggerIdleDetachMs ?? WEB_BRIDGE_DEBUGGER_IDLE_DETACH_MS;
  if (delayMs <= 0) {
    void detachBridgeDebugger(tabId, deps);
    return;
  }

  clearDebuggerIdleTimer(tabId);
  const timer = setTimeout(() => {
    getDebuggerIdleTimers().delete(tabId);
    if ((getDebuggerActiveRuns().get(tabId) ?? 0) === 0) {
      void detachBridgeDebugger(tabId, deps);
    }
  }, delayMs);
  getDebuggerIdleTimers().set(tabId, timer);
}

/**
 * 构建指定会话 ID 或新对话的网页端目标 URL。
 */
export function buildWebBridgeConversationUrl(conversationId?: string): string {
  const cleaned = conversationId?.trim();
  return cleaned
    ? `https://gemini.google.com/app/${encodeURIComponent(cleaned)}`
    : WEB_BRIDGE_APP_URL;
}

/**
 * 从网页会话 URL 中提取 `/app/<id>` 会话标识，不匹配时返回 undefined。
 */
export function extractWebConversationId(url?: string): string | undefined {
  if (!url) return undefined;
  const match = url.match(
    /^https:\/\/gemini\.google\.com\/(?:u\/\d+\/)?app\/([a-zA-Z0-9_-]{4,})(?:[/?#]|$)/i
  );
  return match?.[1];
}

function resolveQueryTabs(
  deps: WebBridgeDeps
): (queryInfo: chrome.tabs.QueryInfo) => Promise<chrome.tabs.Tab[]> {
  if (deps.queryTabs) return deps.queryTabs;
  if (typeof chrome !== 'undefined' && typeof chrome.tabs?.query === 'function') {
    return (queryInfo) => chrome.tabs.query(queryInfo);
  }
  return async () => [];
}

function resolveGetTab(deps: WebBridgeDeps): WebBridgeDeps['getTab'] | undefined {
  if (deps.getTab) return deps.getTab;
  if (typeof chrome !== 'undefined' && typeof chrome.tabs?.get === 'function') {
    return (tabId) => chrome.tabs.get(tabId);
  }
  return undefined;
}

function resolveCreateTab(deps: WebBridgeDeps): WebBridgeDeps['createTab'] | undefined {
  if (deps.createTab) return deps.createTab;
  if (typeof chrome !== 'undefined' && typeof chrome.tabs?.create === 'function') {
    return (props) => chrome.tabs.create(props);
  }
  return undefined;
}

function resolveUpdateTab(deps: WebBridgeDeps): WebBridgeDeps['updateTab'] | undefined {
  if (deps.updateTab) return deps.updateTab;
  if (typeof chrome !== 'undefined' && typeof chrome.tabs?.update === 'function') {
    return (tabId, props) => chrome.tabs.update(tabId, props);
  }
  return undefined;
}

function resolveRemoveTab(deps: WebBridgeDeps): WebBridgeDeps['removeTab'] | undefined {
  if (deps.removeTab) return deps.removeTab;
  if (typeof chrome !== 'undefined' && typeof chrome.tabs?.remove === 'function') {
    return (tabId) => chrome.tabs.remove(tabId);
  }
  return undefined;
}

function resolveReloadTab(deps: WebBridgeDeps): WebBridgeDeps['reloadTab'] | undefined {
  if (deps.reloadTab) return deps.reloadTab;
  if (typeof chrome !== 'undefined' && typeof chrome.tabs?.reload === 'function') {
    return (tabId) => chrome.tabs.reload(tabId);
  }
  return undefined;
}

function resolveUpdateWindow(
  deps: WebBridgeDeps
): WebBridgeDeps['updateWindow'] | undefined {
  if (deps.updateWindow) return deps.updateWindow;
  if (typeof chrome !== 'undefined' && typeof chrome.windows?.update === 'function') {
    return (windowId, info) => chrome.windows.update(windowId, info);
  }
  return undefined;
}

async function defaultExecuteScript<T>(
  tabId: number,
  func: (...args: unknown[]) => T | Promise<T>,
  args: unknown[] = []
): Promise<T | undefined> {
  if (typeof chrome === 'undefined' || !chrome.scripting?.executeScript) {
    throw new LlmProviderError('当前环境不支持脚本注入，无法访问已打开的网页标签页', {
      retryable: false
    });
  }
  const results = await chrome.scripting.executeScript({
    target: { tabId, allFrames: false },
    func: func as (...a: never[]) => T | Promise<T>,
    args: args as never[]
  });
  return results[0]?.result as T | undefined;
}

async function defaultExecuteMainWorldScript(
  tabId: number,
  func: () => unknown
): Promise<unknown> {
  if (typeof chrome === 'undefined' || !chrome.scripting?.executeScript) {
    return undefined;
  }
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: false },
      world: 'MAIN',
      injectImmediately: true,
      func: func as () => unknown
    });
    return results[0]?.result;
  } catch {
    return undefined;
  }
}

async function preventTabAutoDiscard(
  tabId: number,
  tab: chrome.tabs.Tab | undefined,
  deps: WebBridgeDeps
): Promise<void> {
  if (tab?.autoDiscardable === false) return;
  const updateTab = resolveUpdateTab(deps);
  if (!updateTab) return;
  await updateTab(tabId, { autoDiscardable: false }).catch(() => undefined);
}

function isAccountsLoginUrl(url?: string): boolean {
  return Boolean(url && /accounts\.google\.com/i.test(url));
}

function isExpectedBridgeOrLoginUrl(url?: string): boolean {
  if (!url) return true;
  return /gemini\.google\.com|accounts\.google\.com/i.test(url);
}

function isTabDiscarded(tab?: chrome.tabs.Tab | null): boolean {
  return Boolean((tab as (chrome.tabs.Tab & { discarded?: boolean }) | null)?.discarded);
}

function cleanupTabBindings(tabId: number, sessionId?: string): void {
  clearDebuggerIdleTimer(tabId);
  getTabSessionCache().delete(tabId);
  getEphemeralCreatedTabIds().delete(tabId);
  if (lastGuidedLoginTabId === tabId) {
    lastGuidedLoginTabId = null;
  }
  const sessionTabs = getSessionBridgeTabs();
  if (sessionId && sessionTabs.get(sessionId) === tabId) {
    sessionTabs.delete(sessionId);
  }
  for (const [sid, boundId] of Array.from(sessionTabs.entries())) {
    if (boundId === tabId) {
      sessionTabs.delete(sid);
    }
  }
}

/**
 * 释放指定侧边栏会话或标签页关联的后台临时页；仅关闭由本桥接器自主新建的临时标签页。
 */
export async function releaseWebBridgeSessionTab(
  sessionIdOrTabId: string | number,
  deps: WebBridgeDeps = {}
): Promise<boolean> {
  const sessionTabs = getSessionBridgeTabs();
  const ephemeralIds = getEphemeralCreatedTabIds();
  const cache = getTabSessionCache();

  let targetTabId: number | undefined;
  if (typeof sessionIdOrTabId === 'string') {
    targetTabId = sessionTabs.get(sessionIdOrTabId);
    sessionTabs.delete(sessionIdOrTabId);
  } else if (typeof sessionIdOrTabId === 'number') {
    targetTabId = sessionIdOrTabId;
    for (const [sid, boundId] of Array.from(sessionTabs.entries())) {
      if (boundId === targetTabId) {
        sessionTabs.delete(sid);
      }
    }
  }

  if (typeof targetTabId !== 'number') {
    return false;
  }

  cache.delete(targetTabId);
  if (!ephemeralIds.has(targetTabId)) {
    return false;
  }

  ephemeralIds.delete(targetTabId);
  getDebuggerActiveRuns().delete(targetTabId);
  await detachBridgeDebugger(targetTabId, deps);
  const removeTab = resolveRemoveTab(deps);
  if (!removeTab) {
    return false;
  }

  try {
    await removeTab(targetTabId);
    return true;
  } catch {
    return false;
  }
}

async function withQueuedMutex<K>(
  queues: Map<K, Promise<void>>,
  key: K,
  fn: () => Promise<void> | Promise<unknown>
): Promise<unknown> {
  const prev = queues.get(key) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = prev.then(
    () => gate,
    () => gate
  );
  queues.set(key, tail);

  await prev.catch(() => undefined);
  try {
    return await fn();
  } finally {
    release();
    if (queues.get(key) === tail) {
      queues.delete(key);
    }
  }
}

function withTabMutex<T>(tabId: number, fn: () => Promise<T>): Promise<T> {
  return withQueuedMutex(getTabMutexQueue(), tabId, fn) as Promise<T>;
}

function withSessionResolveMutex<T>(
  sessionId: string,
  fn: () => Promise<T>
): Promise<T> {
  return withQueuedMutex(getSessionResolveQueue(), sessionId, fn) as Promise<T>;
}

async function findWebBridgeTab(
  deps: WebBridgeDeps
): Promise<chrome.tabs.Tab | null> {
  const queryTabs = resolveQueryTabs(deps);
  const tabs = await queryTabs({ url: WEB_BRIDGE_TAB_URL_PATTERNS }).catch(() => []);
  const validTabs = tabs.filter((tab) => typeof tab.id === 'number');

  if (validTabs.length > 0) {
    // 非登录跳转页优先，同级下激活标签页优先
    const sorted = [...validTabs].sort((a, b) => {
      const aLogin = isAccountsLoginUrl(a.url) ? 1 : 0;
      const bLogin = isAccountsLoginUrl(b.url) ? 1 : 0;
      if (aLogin !== bLogin) return aLogin - bLogin;
      return (b.active ? 1 : 0) - (a.active ? 1 : 0);
    });
    return sorted[0];
  }

  if (lastGuidedLoginTabId !== null) {
    const getTab = resolveGetTab(deps);
    if (getTab) {
      const guidedTab = await getTab(lastGuidedLoginTabId).catch(() => undefined);
      if (
        guidedTab &&
        typeof guidedTab.id === 'number' &&
        isExpectedBridgeOrLoginUrl(guidedTab.url)
      ) {
        return guidedTab;
      }
      lastGuidedLoginTabId = null;
    }
  }

  return null;
}

async function focusTab(
  tab: Pick<chrome.tabs.Tab, 'id' | 'windowId'>,
  deps: WebBridgeDeps
): Promise<boolean> {
  if (typeof tab.id !== 'number') return false;
  const updateTab = resolveUpdateTab(deps);
  const updateWindow = resolveUpdateWindow(deps);
  let focused = false;

  if (updateTab) {
    try {
      await updateTab(tab.id, { active: true });
      focused = true;
    } catch {
      return false;
    }
  }
  if (typeof tab.windowId === 'number' && updateWindow) {
    await updateWindow(tab.windowId, { focused: true }).catch(() => undefined);
  }
  return focused;
}

async function tryFocusGuidedTabWithoutGetTab(
  deps: WebBridgeDeps
): Promise<chrome.tabs.Tab | null> {
  if (lastGuidedLoginTabId === null || resolveGetTab(deps)) return null;
  const updateTab = resolveUpdateTab(deps);
  if (!updateTab) return null;

  try {
    const updated = await updateTab(lastGuidedLoginTabId, { active: true });
    if (updated && typeof updated.id === 'number') {
      if (!isExpectedBridgeOrLoginUrl(updated.url)) {
        lastGuidedLoginTabId = null;
        return null;
      }
      const updateWindow = resolveUpdateWindow(deps);
      if (typeof updated.windowId === 'number' && updateWindow) {
        await updateWindow(updated.windowId, { focused: true }).catch(() => undefined);
      }
      return updated;
    }
    return { id: lastGuidedLoginTabId } as chrome.tabs.Tab;
  } catch {
    lastGuidedLoginTabId = null;
    return null;
  }
}

async function openLoginGuideTab(
  deps: WebBridgeDeps
): Promise<chrome.tabs.Tab | null> {
  const createTab = resolveCreateTab(deps);
  if (!createTab) return null;

  const created = await createTab({
    url: WEB_BRIDGE_ENTRY_URL,
    active: true
  }).catch(() => undefined);
  if (created && typeof created.id === 'number') {
    lastGuidedLoginTabId = created.id;
    const updateWindow = resolveUpdateWindow(deps);
    if (typeof created.windowId === 'number' && updateWindow) {
      await updateWindow(created.windowId, { focused: true }).catch(() => undefined);
    }
    return created;
  }
  return null;
}

function computeToolsSignature(tools?: ToolDefinition[]): string {
  if (!tools || tools.length === 0) return '';
  return tools
    .map((t) => `${t.name}:${t.description}:${JSON.stringify(t.inputSchema ?? {})}`)
    .sort()
    .join('|');
}

function computeSystemSignature(req: LlmCompletionRequest): string {
  const sysMsgText = req.messages
    .filter((m) => m.role === 'system')
    .flatMap((m) => m.parts)
    .filter((p) => p.type === 'text')
    .map((p) => (p as { text: string }).text.trim())
    .join('\n');
  return `${req.systemPrompt?.trim() ?? ''}\n${sysMsgText}`;
}

function computeFirstMessageKey(messages: LlmMessage[]): string {
  const firstNonSys = messages.find((m) => m.role !== 'system');
  if (!firstNonSys) return '';
  return JSON.stringify(firstNonSys);
}

function collectImagesFromMessages(messages: LlmMessage[]): WebImageAttachment[] {
  const collected: WebImageAttachment[] = [];
  let seq = 0;

  for (const msg of messages) {
    for (const part of msg.parts) {
      if (part.type === 'image' && part.dataBase64?.trim()) {
        seq += 1;
        const ext = part.mimeType.includes('jpeg')
          ? 'jpg'
          : part.mimeType.includes('webp')
            ? 'webp'
            : 'png';
        collected.push({
          dataBase64: part.dataBase64,
          mimeType: part.mimeType,
          name: `user-image-${seq}.${ext}`
        });
      } else if (part.type === 'tool_result' && part.imageBase64?.trim()) {
        seq += 1;
        const mime = part.imageMimeType ?? 'image/png';
        const ext = mime.includes('jpeg') ? 'jpg' : 'png';
        collected.push({
          dataBase64: part.imageBase64,
          mimeType: mime,
          name: `${part.toolName}-${seq}.${ext}`
        });
      }
    }
  }

  return collected.slice(-WEB_MAX_IMAGES_PER_TURN);
}

function collectCurrentTurnImages(
  req: LlmCompletionRequest,
  startIndex?: number
): WebImageAttachment[] {
  if (typeof startIndex === 'number') {
    return collectImagesFromMessages(req.messages.slice(startIndex));
  }

  // 完整模式仅提取尾部当前待发送轮次（最后一个 assistant 之后）的图片，避免重复上传历史截图
  const tailMessages: LlmMessage[] = [];
  for (let i = req.messages.length - 1; i >= 0; i--) {
    const msg = req.messages[i];
    if (msg.role === 'assistant' || msg.role === 'system') {
      break;
    }
    tailMessages.unshift(msg);
  }
  return collectImagesFromMessages(tailMessages);
}

function isSimpleSingleTurnUserText(req: LlmCompletionRequest): string | null {
  const hasSystem =
    Boolean(req.systemPrompt?.trim()) || req.messages.some((m) => m.role === 'system');
  if (hasSystem || (req.tools && req.tools.length > 0)) {
    return null;
  }
  const nonSystem = req.messages.filter((m) => m.role !== 'system');
  if (nonSystem.length !== 1 || nonSystem[0].role !== 'user') {
    return null;
  }
  const texts: string[] = [];
  for (const part of nonSystem[0].parts) {
    if (part.type === 'tool_call' || part.type === 'tool_result') {
      return null;
    }
    if (part.type === 'text' && part.text.trim()) {
      texts.push(part.text.trim());
    }
  }
  return texts.join('\n').trim();
}

function findLastAssistantIndex(messages: LlmMessage[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'assistant') {
      return i;
    }
  }
  return -1;
}

function buildWebPromptPayload(
  req: WebBridgeCompletionRequest,
  cachedState: WebTabSessionState | undefined,
  currentBaselineCount?: number
): {
  promptText: string;
  images: WebImageAttachment[];
} {
  const toolsSig = computeToolsSignature(req.tools);
  const sysSig = computeSystemSignature(req);
  const firstKey = computeFirstMessageKey(req.messages);

  const canUseIncremental = Boolean(
    cachedState &&
      typeof currentBaselineCount === 'number' &&
      currentBaselineCount === cachedState.baselineCount &&
      toolsSig === cachedState.toolsSignature &&
      sysSig === cachedState.systemSignature &&
      firstKey === cachedState.firstMessageKey &&
      req.messages.length > cachedState.syncedMessageCount
  );

  if (canUseIncremental && cachedState) {
    const deltaMessages = req.messages.slice(cachedState.syncedMessageCount);
    const hasTools = Boolean(req.tools && req.tools.length > 0);
    const hasNonTextControl = deltaMessages.some(
      (m) =>
        m.role === 'tool' ||
        m.parts.some((p) => p.type === 'tool_result' || p.type === 'tool_call')
    );

    const images = collectCurrentTurnImages(req, cachedState.syncedMessageCount);
    const continuationHint =
      hasTools || hasNonTextControl
        ? '请根据以上最新工具结果或补充信息继续执行任务；如需继续调用工具请输出 ```gemini_tool_call 代码块并停止等待结果，若已完成请直接答复用户。'
        : undefined;

    const { prompt } = serializeConversationPrompt(req, {
      startIndex: cachedState.syncedMessageCount,
      skipLeadingAssistant: true,
      includeSystemPrompt: false,
      includeToolsProtocol: false,
      maxTotalChars: WEB_PROMPT_MAX_CHARS,
      continuationHint
    });

    if (prompt.trim()) {
      // 无工具纯文本追问时去掉 [用户] 前缀，贴近自然网页对话
      const effectiveSlice = deltaMessages.filter((m) => m.role !== 'assistant');
      if (
        !hasTools &&
        !hasNonTextControl &&
        effectiveSlice.length === 1 &&
        effectiveSlice[0].role === 'user'
      ) {
        const plainDelta = effectiveSlice[0].parts
          .filter((p) => p.type === 'text')
          .map((p) => (p as { text: string }).text.trim())
          .filter(Boolean)
          .join('\n')
          .trim();
        if (plainDelta) {
          return { promptText: plainDelta, images };
        }
      }
      return { promptText: prompt, images };
    }
  }

  // 通过 webConversationId 重新接入已载入历史对话的 /app/<id> 页面时，仅注入系统/工具协议与最新尾部消息
  const hasConversationId = Boolean(req.webConversationId?.trim());
  if (!cachedState && hasConversationId) {
    const lastAssistantIdx = findLastAssistantIndex(req.messages);
    const tailStartIndex = lastAssistantIdx >= 0 ? lastAssistantIdx + 1 : 0;
    if (tailStartIndex > 0 && tailStartIndex < req.messages.length) {
      const tailImages = collectCurrentTurnImages(req, tailStartIndex);
      const tailSlice = req.messages.slice(tailStartIndex);
      const hasTools = Boolean(req.tools && req.tools.length > 0);
      const hasSystem =
        Boolean(req.systemPrompt?.trim()) || req.messages.some((m) => m.role === 'system');
      const hasToolParts = tailSlice.some(
        (m) =>
          m.role === 'tool' ||
          m.parts.some((p) => p.type === 'tool_result' || p.type === 'tool_call')
      );

      if (!hasSystem && !hasTools && !hasToolParts && tailSlice.length === 1 && tailSlice[0].role === 'user') {
        const plainTail = tailSlice[0].parts
          .filter((p) => p.type === 'text')
          .map((p) => (p as { text: string }).text.trim())
          .filter(Boolean)
          .join('\n')
          .trim();
        if (plainTail) {
          return { promptText: plainTail, images: tailImages };
        }
        if (tailImages.length > 0) {
          return { promptText: '请结合附带图片进行分析和回答。', images: tailImages };
        }
      }

      const { systemPrompt, prompt } = serializeConversationPrompt(req, {
        startIndex: tailStartIndex,
        skipLeadingAssistant: true,
        includeSystemPrompt: true,
        includeToolsProtocol: true,
        maxTotalChars: WEB_PROMPT_MAX_CHARS
      });

      const sections: string[] = [];
      if (systemPrompt) {
        sections.push(`[系统指令与工具协议]\n${systemPrompt}`);
      }
      if (prompt) {
        sections.push(systemPrompt ? `[当前待处理消息]\n${prompt}` : prompt);
      } else if (tailImages.length > 0) {
        sections.push('请结合附带图片进行分析和回答。');
      }
      const resumedCombined = sections.join('\n\n').trim();
      if (resumedCombined) {
        return { promptText: resumedCombined, images: tailImages };
      }
    }
  }

  // 单轮纯文本直发路径，保持与轻量对话一致
  const images = collectCurrentTurnImages(req);
  const simpleText = isSimpleSingleTurnUserText(req);
  if (simpleText !== null) {
    if (simpleText) {
      return { promptText: simpleText, images };
    }
    if (images.length > 0) {
      return { promptText: '请结合附带图片进行分析和回答。', images };
    }
  }

  const { systemPrompt, prompt } = serializeConversationPrompt(req, {
    maxTotalChars: WEB_PROMPT_MAX_CHARS
  });

  const sections: string[] = [];
  if (systemPrompt) {
    sections.push(`[系统指令与工具协议]\n${systemPrompt}`);
  }
  if (prompt) {
    sections.push(systemPrompt ? `[对话上下文]\n${prompt}` : prompt);
  } else if (images.length > 0) {
    sections.push('请结合附带图片进行分析和回答。');
  }

  const combined = sections.join('\n\n').trim();
  if (!combined) {
    throw new LlmProviderError(
      '请输入文本消息或附带图片后再通过实验性网页桥接发送。',
      { retryable: false }
    );
  }

  return { promptText: combined, images };
}

// 注入目标页面执行：检测是否已登录且输入框可用（必须完全自包含）
function probePageInTab(): ProbePageResult {
  const href = window.location?.href ?? '';
  if (/accounts\.google\.com/i.test(href)) {
    return { ready: false, reason: 'not_logged_in', pageUrl: href };
  }
  const signInLink = document.querySelector(
    'a[href*="accounts.google.com"], button[aria-label*="Sign in" i]'
  );
  const editor = document.querySelector(
    'rich-textarea [contenteditable="true"], div[contenteditable="true"][role="textbox"], textarea'
  );
  if (!editor) {
    return {
      ready: false,
      reason: signInLink ? 'not_logged_in' : 'no_editor',
      pageUrl: href
    };
  }
  const responseNodes = document.querySelectorAll(
    'model-response, [data-message-author-role="model"], .model-response-text, .response-container-content'
  );
  return { ready: true, baselineCount: responseNodes.length, pageUrl: href };
}

// 注入目标页面执行：附带图片（可选）与文本提示词并触发发送（必须完全自包含）
async function submitPromptInTab(
  promptArg: unknown,
  imagesArg?: unknown
): Promise<SubmitPromptResult> {
  const promptText = String(promptArg ?? '');
  const href = window.location?.href ?? '';
  if (/accounts\.google\.com/i.test(href)) {
    return { ok: false, reason: 'not_logged_in' };
  }

  const editor = document.querySelector(
    'rich-textarea [contenteditable="true"], div[contenteditable="true"][role="textbox"], textarea'
  ) as HTMLElement | HTMLTextAreaElement | null;
  if (!editor) {
    const signInLink = document.querySelector(
      'a[href*="accounts.google.com"], button[aria-label*="Sign in" i]'
    );
    return { ok: false, reason: signInLink ? 'not_logged_in' : 'no_editor' };
  }

  const convertNodeToMd = (node: Node): string => {
    const normalizeBlockText = (raw: string): string =>
      raw
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();

    const extractCodeText = (el: Element): string => {
      const readRaw = (n: Node): string => {
        if (n.nodeType === 3) return n.nodeValue ?? '';
        if (n.nodeType !== 1) return '';
        const childEl = n as Element;
        if (childEl.tagName === 'BR') return '\n';
        let buf = '';
        for (let i = 0; i < childEl.childNodes.length; i++) {
          buf += readRaw(childEl.childNodes[i]);
        }
        return buf;
      };
      return readRaw(el)
        .replace(/^\r?\n/, '')
        .replace(/\r?\n+$/, '');
    };

    const walk = (n: Node): string => {
      if (n.nodeType === 3) {
        return (n.nodeValue ?? '').replace(/[ \t\r\n]+/g, ' ');
      }
      if (n.nodeType !== 1) return '';
      const el = n as Element;
      const tag = el.tagName.toUpperCase();

      if (
        tag === 'BUTTON' ||
        tag === 'SCRIPT' ||
        tag === 'STYLE' ||
        tag === 'NOSCRIPT' ||
        tag === 'SVG' ||
        el.matches?.(
          'button, [role="button"], [aria-label*="Copy" i], [aria-label*="复制" i], .response-container-footer, .response-footer, .message-actions, .feedback-buttons'
        )
      ) {
        return '';
      }

      if (tag === 'CODE-BLOCK' || tag === 'PRE') {
        const preEl = tag === 'PRE' ? el : el.querySelector('pre');
        const codeEl = (preEl ?? el).querySelector('code') ?? preEl ?? el;
        let lang = '';
        const classSources = [codeEl.className, preEl?.className ?? '', el.className];
        for (const cls of classSources) {
          const m = String(cls ?? '').match(/(?:^|\s)(?:language-|lang-)([a-zA-Z0-9_+#.-]+)/i);
          if (m?.[1]) {
            lang = m[1];
            break;
          }
        }
        if (!lang) {
          const dataLang =
            el.getAttribute('data-language') ||
            el.getAttribute('data-lang') ||
            codeEl.getAttribute('data-language') ||
            codeEl.getAttribute('data-lang') ||
            '';
          if (dataLang.trim()) lang = dataLang.trim();
        }
        if (!lang && tag === 'CODE-BLOCK') {
          const headerEl = el.querySelector(
            '.code-block-decoration, .code-header, .header-formatted, [class*="code-block-decoration"]'
          );
          if (headerEl) {
            const headerClone = headerEl.cloneNode(true) as Element;
            headerClone
              .querySelectorAll('button, [role="button"], svg')
              .forEach((btn) => btn.remove());
            const rawHeader = (headerClone.textContent ?? '')
              .replace(/copy\s*code|复制代码|复制|copy/gi, '')
              .trim();
            if (/^[a-zA-Z0-9_+#.-]{1,32}$/.test(rawHeader)) {
              lang = rawHeader;
            }
          }
        }
        const codeText = extractCodeText(codeEl);
        return `\n\n\`\`\`${lang}\n${codeText}\n\`\`\`\n\n`;
      }

      let children = '';
      for (let i = 0; i < el.childNodes.length; i++) {
        children += walk(el.childNodes[i]);
      }

      if (tag === 'BR') return '\n';
      if (tag === 'HR') return '\n\n---\n\n';
      if (tag === 'P') {
        const body = children.trim();
        return body ? `\n\n${body}\n\n` : '';
      }
      if (/^H[1-6]$/.test(tag)) {
        const level = Number(tag.slice(1));
        const body = children.trim();
        return body ? `\n\n${'#'.repeat(level)} ${body}\n\n` : '';
      }
      if (tag === 'CODE') {
        const inline = children.trim();
        return inline ? `\`${inline}\`` : '';
      }
      if (tag === 'STRONG' || tag === 'B') {
        const inner = children.trim();
        if (!inner) return '';
        const lead = /^\s/.test(children) ? ' ' : '';
        const trail = /\s$/.test(children) ? ' ' : '';
        return `${lead}**${inner}**${trail}`;
      }
      if (tag === 'EM' || tag === 'I') {
        const inner = children.trim();
        if (!inner) return '';
        const lead = /^\s/.test(children) ? ' ' : '';
        const trail = /\s$/.test(children) ? ' ' : '';
        return `${lead}*${inner}*${trail}`;
      }
      if (tag === 'A') {
        const anchorHref = el.getAttribute('href')?.trim() ?? '';
        const label = children.trim();
        if (!anchorHref || /^javascript:/i.test(anchorHref)) return label;
        return `[${label || anchorHref}](${anchorHref})`;
      }
      if (tag === 'BLOCKQUOTE') {
        const quoted = children
          .trim()
          .split('\n')
          .map((line) => `> ${line}`)
          .join('\n');
        return quoted ? `\n\n${quoted}\n\n` : '';
      }
      if (tag === 'UL' || tag === 'OL') {
        return `\n\n${children.trim()}\n\n`;
      }
      if (tag === 'LI') {
        const parentTag = el.parentElement?.tagName.toUpperCase();
        let prefix = '- ';
        if (parentTag === 'OL') {
          let index = 1;
          let prev = el.previousElementSibling;
          while (prev) {
            if (prev.tagName.toUpperCase() === 'LI') index += 1;
            prev = prev.previousElementSibling;
          }
          prefix = `${index}. `;
        }
        const itemText = children.trim().replace(/\n/g, '\n  ');
        return itemText ? `${prefix}${itemText}\n` : '';
      }
      if (tag === 'DIV' || tag === 'SECTION' || tag === 'ARTICLE') {
        const trimmed = children.trim();
        return trimmed ? `\n${trimmed}\n` : '';
      }
      return children;
    };

    return normalizeBlockText(walk(node));
  };

  const responseNodes = document.querySelectorAll(
    'model-response, [data-message-author-role="model"], .model-response-text, .response-container-content'
  );
  const baselineCount = responseNodes.length;
  const baselineLastText =
    baselineCount > 0 ? convertNodeToMd(responseNodes[baselineCount - 1]) : '';

  const sendBtnSelector =
    'button[aria-label*="Send" i], button[aria-label*="发送" i], button.send-button, button[data-test-id="send-button"]';
  const attachmentSelector =
    'img[src^="blob:"], img[src^="data:"], [data-test-id*="image"], [class*="image-preview"], [class*="attachment"], .file-preview, [aria-label*="Remove" i], [aria-label*="移除" i]';

  try {
    const rawImages = Array.isArray(imagesArg) ? imagesArg : [];
    const files: File[] = [];
    for (let i = 0; i < Math.min(rawImages.length, 3); i++) {
      const item = rawImages[i] as {
        dataBase64?: string;
        mimeType?: string;
        name?: string;
      } | null;
      if (!item || typeof item.dataBase64 !== 'string' || !item.dataBase64.trim()) {
        continue;
      }
      const cleanB64 = item.dataBase64.replace(/^data:[^;]+;base64,/i, '').trim();
      const binary = atob(cleanB64);
      const bytes = new Uint8Array(binary.length);
      for (let j = 0; j < binary.length; j++) {
        bytes[j] = binary.charCodeAt(j);
      }
      const mimeType =
        typeof item.mimeType === 'string' && item.mimeType.trim()
          ? item.mimeType.trim()
          : 'image/png';
      const ext = mimeType.includes('jpeg')
        ? 'jpg'
        : mimeType.includes('webp')
          ? 'webp'
          : 'png';
      const fileName =
        typeof item.name === 'string' && item.name.trim()
          ? item.name.trim()
          : `attachment-${i + 1}.${ext}`;
      files.push(new File([bytes], fileName, { type: mimeType }));
    }

    if (files.length > 0 && typeof DataTransfer !== 'undefined') {
      const dt = new DataTransfer();
      for (const file of files) {
        dt.items.add(file);
      }

      const initialChipCount = document.querySelectorAll(attachmentSelector).length;
      editor.focus();
      if (typeof ClipboardEvent !== 'undefined') {
        try {
          const pasteEvent = new ClipboardEvent('paste', {
            bubbles: true,
            cancelable: true,
            clipboardData: dt
          });
          if (!pasteEvent.clipboardData) {
            Object.defineProperty(pasteEvent, 'clipboardData', { value: dt });
          }
          editor.dispatchEvent(pasteEvent);
        } catch {
          // 忽略部分环境构造 ClipboardEvent 异常，继续尝试文件输入兜底
        }
      }

      await new Promise((r) => setTimeout(r, 60));
      let hasChip = document.querySelectorAll(attachmentSelector).length > initialChipCount;

      if (!hasChip) {
        const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement | null;
        if (fileInput) {
          try {
            fileInput.files = dt.files;
          } catch {
            try {
              Object.defineProperty(fileInput, 'files', {
                configurable: true,
                value: dt.files
              });
            } catch {
              // 忽略受限只读赋值失败
            }
          }
          fileInput.dispatchEvent(new Event('input', { bubbles: true }));
          fileInput.dispatchEvent(new Event('change', { bubbles: true }));
          await new Promise((r) => setTimeout(r, 60));
          hasChip = document.querySelectorAll(attachmentSelector).length > initialChipCount;
        }
      }

      // 若页面存在上传阻塞态（发送按钮禁用）则短轮询等待就绪
      for (let step = 0; step < 12; step++) {
        const btn = document.querySelector(sendBtnSelector) as HTMLButtonElement | null;
        if (!btn?.disabled && (hasChip || step >= 1)) {
          break;
        }
        await new Promise((r) => setTimeout(r, 100));
        hasChip = document.querySelectorAll(attachmentSelector).length > initialChipCount;
      }
    }

    editor.focus();
    if (editor instanceof HTMLTextAreaElement) {
      editor.value = promptText;
    } else {
      editor.textContent = promptText;
    }
    try {
      editor.dispatchEvent(new InputEvent('input', { bubbles: true, data: promptText }));
    } catch {
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    }

    const isStopControl = (el: Element): boolean => {
      const aria = el.getAttribute('aria-label') ?? '';
      const title = el.getAttribute('title') ?? '';
      const testId = el.getAttribute('data-test-id') ?? '';
      const cls = String((el as HTMLElement).className ?? '');
      const meta = `${aria} ${title} ${testId}`;
      if (/stop|停止|cancel|中断/i.test(meta)) return true;
      if (/(?:^|\s)(?:stop|stop-button)(?:\s|$)/i.test(cls)) return true;
      const iconEl = el.querySelector(
        'mat-icon, .mat-icon, [fonticon], [data-mat-icon-name], .stop-icon'
      );
      if (iconEl) {
        const iconText = `${iconEl.getAttribute('fonticon') ?? ''} ${iconEl.getAttribute('data-mat-icon-name') ?? ''} ${String((iconEl as HTMLElement).className ?? '')} ${iconEl.textContent ?? ''}`;
        if (/stop|stop_circle|stop-icon/i.test(iconText)) return true;
      }
      return false;
    };

    const pickSendBtn = (): HTMLButtonElement | null => {
      const candidates = document.querySelectorAll(sendBtnSelector);
      for (let i = 0; i < candidates.length; i++) {
        const btn = candidates[i] as HTMLButtonElement;
        if (btn.getAttribute('aria-hidden') === 'true') continue;
        if (isStopControl(btn)) continue;
        return btn;
      }
      return null;
    };

    let sendBtn = pickSendBtn();
    if (!sendBtn || sendBtn.disabled) {
      await new Promise((r) => setTimeout(r, 80));
      sendBtn = pickSendBtn();
    }

    if (sendBtn && !sendBtn.disabled) {
      sendBtn.click();
    } else {
      editor.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          keyCode: 13,
          bubbles: true
        })
      );
    }

    return { ok: true, baselineCount, baselineLastText };
  } catch {
    return { ok: false, reason: 'submit_failed' };
  }
}

// 注入目标页面执行：读取最新助手回复并做轻量 DOM → Markdown 还原（必须完全自包含）
function pollResponseInTab(_baselineArg: unknown): PollResponseResult {
  const pageUrl = window.location?.href ?? '';
  const responseNodes = document.querySelectorAll(
    'model-response, [data-message-author-role="model"], .model-response-text, .response-container-content'
  );
  const count = responseNodes.length;
  const stopCandidates = document.querySelectorAll(
    'button[aria-label*="Stop" i], button[aria-label*="停止" i], button[aria-label*="Cancel" i], button[title*="Stop" i], button[title*="停止" i], button[data-test-id*="stop" i], button.stop-button, button.send-button, [role="button"][aria-label*="Stop" i], [role="button"][aria-label*="停止" i], [role="button"].stop-button'
  );
  let generating = false;
  for (let i = 0; i < stopCandidates.length; i++) {
    const btn = stopCandidates[i] as HTMLButtonElement;
    if (btn.disabled || btn.getAttribute('aria-hidden') === 'true') continue;
    const meta = `${btn.getAttribute('aria-label') ?? ''} ${btn.getAttribute('title') ?? ''} ${btn.getAttribute('data-test-id') ?? ''}`;
    const cls = String((btn as HTMLElement).className ?? '');
    if (/stop|停止|cancel|中断/i.test(meta) || /(?:^|\s)(?:stop|stop-button)(?:\s|$)/i.test(cls)) {
      generating = true;
      break;
    }
    const iconEl = btn.querySelector(
      'mat-icon, .mat-icon, [fonticon], [data-mat-icon-name], .stop-icon'
    );
    if (iconEl) {
      const iconText = `${iconEl.getAttribute('fonticon') ?? ''} ${iconEl.getAttribute('data-mat-icon-name') ?? ''} ${String((iconEl as HTMLElement).className ?? '')} ${iconEl.textContent ?? ''}`;
      if (/stop|stop_circle|stop-icon/i.test(iconText)) {
        generating = true;
        break;
      }
    }
  }

  if (count === 0) {
    return { text: '', generating, count: 0, pageUrl };
  }

  const targetNode = responseNodes[count - 1];
  if (typeof Node === 'undefined' || !targetNode.childNodes) {
    return {
      text: (targetNode.textContent ?? '').trim(),
      generating,
      count,
      pageUrl
    };
  }

  const extractCodeText = (el: Element): string => {
    const readRaw = (n: Node): string => {
      if (n.nodeType === 3) return n.nodeValue ?? '';
      if (n.nodeType !== 1) return '';
      const childEl = n as Element;
      if (childEl.tagName === 'BR') return '\n';
      let buf = '';
      for (let i = 0; i < childEl.childNodes.length; i++) {
        buf += readRaw(childEl.childNodes[i]);
      }
      return buf;
    };
    return readRaw(el)
      .replace(/^\r?\n/, '')
      .replace(/\r?\n+$/, '');
  };

  const walk = (n: Node): string => {
    if (n.nodeType === 3) {
      return (n.nodeValue ?? '').replace(/[ \t\r\n]+/g, ' ');
    }
    if (n.nodeType !== 1) return '';
    const el = n as Element;
    const tag = el.tagName.toUpperCase();

    if (
      tag === 'BUTTON' ||
      tag === 'SCRIPT' ||
      tag === 'STYLE' ||
      tag === 'NOSCRIPT' ||
      tag === 'SVG' ||
      el.matches?.(
        'button, [role="button"], [aria-label*="Copy" i], [aria-label*="复制" i], .response-container-footer, .response-footer, .message-actions, .feedback-buttons'
      )
    ) {
      return '';
    }

    if (tag === 'CODE-BLOCK' || tag === 'PRE') {
      const preEl = tag === 'PRE' ? el : el.querySelector('pre');
      const codeEl = (preEl ?? el).querySelector('code') ?? preEl ?? el;
      let lang = '';
      const classSources = [codeEl.className, preEl?.className ?? '', el.className];
      for (const cls of classSources) {
        const m = String(cls ?? '').match(/(?:^|\s)(?:language-|lang-)([a-zA-Z0-9_+#.-]+)/i);
        if (m?.[1]) {
          lang = m[1];
          break;
        }
      }
      if (!lang) {
        const dataLang =
          el.getAttribute('data-language') ||
          el.getAttribute('data-lang') ||
          codeEl.getAttribute('data-language') ||
          codeEl.getAttribute('data-lang') ||
          '';
        if (dataLang.trim()) lang = dataLang.trim();
      }
      if (!lang && tag === 'CODE-BLOCK') {
        const headerEl = el.querySelector(
          '.code-block-decoration, .code-header, .header-formatted, [class*="code-block-decoration"]'
        );
        if (headerEl) {
          const headerClone = headerEl.cloneNode(true) as Element;
          headerClone
            .querySelectorAll('button, [role="button"], svg')
            .forEach((btn) => btn.remove());
          const rawHeader = (headerClone.textContent ?? '')
            .replace(/copy\s*code|复制代码|复制|copy/gi, '')
            .trim();
          if (/^[a-zA-Z0-9_+#.-]{1,32}$/.test(rawHeader)) {
            lang = rawHeader;
          }
        }
      }
      const codeText = extractCodeText(codeEl);
      return `\n\n\`\`\`${lang}\n${codeText}\n\`\`\`\n\n`;
    }

    let children = '';
    for (let i = 0; i < el.childNodes.length; i++) {
      children += walk(el.childNodes[i]);
    }

    if (tag === 'BR') return '\n';
    if (tag === 'HR') return '\n\n---\n\n';
    if (tag === 'P') {
      const body = children.trim();
      return body ? `\n\n${body}\n\n` : '';
    }
    if (/^H[1-6]$/.test(tag)) {
      const level = Number(tag.slice(1));
      const body = children.trim();
      return body ? `\n\n${'#'.repeat(level)} ${body}\n\n` : '';
    }
    if (tag === 'CODE') {
      const inline = children.trim();
      return inline ? `\`${inline}\`` : '';
    }
    if (tag === 'STRONG' || tag === 'B') {
      const inner = children.trim();
      if (!inner) return '';
      const lead = /^\s/.test(children) ? ' ' : '';
      const trail = /\s$/.test(children) ? ' ' : '';
      return `${lead}**${inner}**${trail}`;
    }
    if (tag === 'EM' || tag === 'I') {
      const inner = children.trim();
      if (!inner) return '';
      const lead = /^\s/.test(children) ? ' ' : '';
      const trail = /\s$/.test(children) ? ' ' : '';
      return `${lead}*${inner}*${trail}`;
    }
    if (tag === 'A') {
      const anchorHref = el.getAttribute('href')?.trim() ?? '';
      const label = children.trim();
      if (!anchorHref || /^javascript:/i.test(anchorHref)) return label;
      return `[${label || anchorHref}](${anchorHref})`;
    }
    if (tag === 'BLOCKQUOTE') {
      const quoted = children
        .trim()
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n');
      return quoted ? `\n\n${quoted}\n\n` : '';
    }
    if (tag === 'UL' || tag === 'OL') {
      return `\n\n${children.trim()}\n\n`;
    }
    if (tag === 'LI') {
      const parentTag = el.parentElement?.tagName.toUpperCase();
      let prefix = '- ';
      if (parentTag === 'OL') {
        let index = 1;
        let prev = el.previousElementSibling;
        while (prev) {
          if (prev.tagName.toUpperCase() === 'LI') index += 1;
          prev = prev.previousElementSibling;
        }
        prefix = `${index}. `;
      }
      const itemText = children.trim().replace(/\n/g, '\n  ');
      return itemText ? `${prefix}${itemText}\n` : '';
    }
    if (tag === 'DIV' || tag === 'SECTION' || tag === 'ARTICLE') {
      const trimmed = children.trim();
      return trimmed ? `\n${trimmed}\n` : '';
    }
    return children;
  };

  const text = walk(targetNode)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { text, generating, count, pageUrl };
}

// 注入目标页面执行：触发网页端“停止生成”按钮以同步控制台停止操作（必须完全自包含）
function stopResponseInTab(): { clicked: boolean } {
  const candidates = document.querySelectorAll(
    'button[aria-label*="Stop" i], button[aria-label*="停止" i], button[aria-label*="Cancel" i], button[title*="Stop" i], button[title*="停止" i], button[data-test-id*="stop" i], button.stop-button, button.send-button, [role="button"][aria-label*="Stop" i], [role="button"][aria-label*="停止" i], [role="button"].stop-button'
  );
  for (let i = 0; i < candidates.length; i++) {
    const btn = candidates[i] as HTMLButtonElement;
    if (btn.disabled || btn.getAttribute('aria-hidden') === 'true') continue;
    const meta = `${btn.getAttribute('aria-label') ?? ''} ${btn.getAttribute('title') ?? ''} ${btn.getAttribute('data-test-id') ?? ''}`;
    const cls = String((btn as HTMLElement).className ?? '');
    let matched =
      /stop|停止|cancel|中断/i.test(meta) ||
      /(?:^|\s)(?:stop|stop-button)(?:\s|$)/i.test(cls);
    if (!matched && !/\bsend\b|发送/i.test(meta)) {
      const iconEl = btn.querySelector(
        'mat-icon, .mat-icon, [fonticon], [data-mat-icon-name], .stop-icon'
      );
      if (iconEl) {
        const iconText = `${iconEl.getAttribute('fonticon') ?? ''} ${iconEl.getAttribute('data-mat-icon-name') ?? ''} ${String((iconEl as HTMLElement).className ?? '')} ${iconEl.textContent ?? ''}`;
        matched = /stop|stop_circle|stop-icon/i.test(iconText);
      }
      if (!matched && btn.querySelector('svg rect')) {
        matched = true;
      }
    }
    if (matched) {
      btn.click();
      return { clicked: true };
    }
  }
  return { clicked: false };
}

// 注入目标页面 MAIN 世界执行：保持前台可见性语义并拦截真实切后台事件（必须完全自包含）
function installVisibilityKeepaliveInMainWorld(): { installed: boolean; pulsed: boolean } {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { installed: false, pulsed: false };
  }

  const stateKey = '__geminiBridgeVisibilityKeepalive__';
  const win = window as unknown as Record<string, unknown>;
  type KeepaliveState = {
    installed: boolean;
    allowSyntheticDepth: number;
    pulse: () => void;
  };

  const existing = win[stateKey] as KeepaliveState | undefined;
  if (existing?.installed) {
    existing.pulse();
    return { installed: true, pulsed: true };
  }

  const state: KeepaliveState = {
    installed: true,
    allowSyntheticDepth: 0,
    pulse: () => {
      state.allowSyntheticDepth += 1;
      try {
        document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
        window.dispatchEvent(new Event('focus'));
      } finally {
        state.allowSyntheticDepth = Math.max(0, state.allowSyntheticDepth - 1);
      }
    }
  };

  try {
    Object.defineProperty(win, stateKey, {
      value: state,
      configurable: true,
      writable: false,
      enumerable: false
    });
  } catch {
    win[stateKey] = state;
  }

  const defineVisibleProp = (prop: string, value: unknown) => {
    try {
      Object.defineProperty(document, prop, {
        configurable: true,
        get: () => value
      });
    } catch {
      try {
        const proto = Object.getPrototypeOf(document);
        if (proto) {
          Object.defineProperty(proto, prop, {
            configurable: true,
            get: () => value
          });
        }
      } catch {
        // 忽略宿主只读可见性属性覆盖失败
      }
    }
  };

  defineVisibleProp('visibilityState', 'visible');
  defineVisibleProp('hidden', false);
  defineVisibleProp('webkitVisibilityState', 'visible');
  defineVisibleProp('webkitHidden', false);

  try {
    Object.defineProperty(document, 'hasFocus', {
      configurable: true,
      writable: true,
      value: () => true
    });
  } catch {
    try {
      document.hasFocus = () => true;
    } catch {
      // 忽略 hasFocus 重写失败
    }
  }

  // 仅拦截切后台与冻结事件；不拦截 blur 或元素 focus，以免破坏富文本编辑焦点
  const blockBackgroundEvent = (ev: Event) => {
    if (state.allowSyntheticDepth > 0) return;
    ev.stopImmediatePropagation();
  };

  for (const type of ['visibilitychange', 'webkitvisibilitychange', 'freeze']) {
    document.addEventListener(type, blockBackgroundEvent, true);
    window.addEventListener(type, blockBackgroundEvent, true);
  }

  state.pulse();
  return { installed: true, pulsed: true };
}

async function ensureVisibilityKeepaliveInTab(
  tabId: number,
  deps: WebBridgeDeps
): Promise<void> {
  const execMain = deps.executeMainWorldScript ?? defaultExecuteMainWorldScript;
  try {
    await execMain(tabId, installVisibilityKeepaliveInMainWorld);
  } catch {
    // 保活注入失败不阻断主对话流程
  }
}

/**
 * 等待新建或加载中的网页标签页完成导航并挂载输入编辑器。
 */
async function waitForWebTabReady(
  tabId: number,
  deps: WebBridgeDeps,
  signal?: AbortSignal
): Promise<WaitTabReadyResult> {
  const getTab = resolveGetTab(deps);
  const executeScript = deps.executeScript ?? defaultExecuteScript;
  const waitForTabLoadMs = deps.waitForTabLoadMs ?? WEB_BRIDGE_WAIT_TAB_LOAD_MS;
  const loadPollIntervalMs = deps.loadPollIntervalMs ?? WEB_BRIDGE_LOAD_POLL_INTERVAL_MS;
  const startedAt = Date.now();
  let ensuredKeepalive = false;
  let refreshedForGeminiUrl = false;

  beginDebuggerActivity(tabId);
  try {
    await ensureBridgeDebuggerKeepalive(tabId, deps);

    while (true) {
      if (signal?.aborted) {
        return { ready: false, reason: 'aborted' };
      }

      let latestTab: chrome.tabs.Tab | undefined;
      if (getTab) {
        latestTab = await getTab(tabId).catch(() => undefined);
        if (!latestTab) {
          return { ready: false, reason: 'tab_closed' };
        }
        if (isTabDiscarded(latestTab)) {
          return { ready: false, reason: 'tab_discarded', tab: latestTab };
        }
        if (isAccountsLoginUrl(latestTab.url)) {
          return { ready: false, reason: 'not_logged_in', tab: latestTab };
        }
        if (latestTab.status === 'loading') {
          // 从 about:blank 刚跳转进入目标站点时立即刷新 CDP 与 MAIN 保活，避免首屏加载被节流
          if (
            !refreshedForGeminiUrl &&
            latestTab.url &&
            /gemini\.google\.com/i.test(latestTab.url)
          ) {
            refreshedForGeminiUrl = true;
            await preventTabAutoDiscard(tabId, latestTab, deps);
            await ensureBridgeDebuggerKeepalive(tabId, deps);
            await ensureVisibilityKeepaliveInTab(tabId, deps);
          }
          if (Date.now() - startedAt >= waitForTabLoadMs) {
            return { ready: false, reason: 'timeout', tab: latestTab };
          }
          try {
            await abortableSleep(loadPollIntervalMs, signal);
          } catch {
            return { ready: false, reason: 'aborted', tab: latestTab };
          }
          continue;
        }
      }

      if (!ensuredKeepalive) {
        await ensureBridgeDebuggerKeepalive(tabId, deps);
        await ensureVisibilityKeepaliveInTab(tabId, deps);
        ensuredKeepalive = true;
      }

      try {
        const probe = await executeScript(tabId, probePageInTab);
        if (probe?.ready) {
          return {
            ready: true,
            tab: latestTab,
            baselineCount: probe.baselineCount
          };
        }
        if (probe?.reason === 'not_logged_in') {
          return { ready: false, reason: 'not_logged_in', tab: latestTab };
        }
      } catch (err) {
        if (
          err instanceof LlmProviderError &&
          err.message.includes('不支持脚本注入')
        ) {
          return { ready: false, reason: 'timeout', tab: latestTab };
        }
        if (getTab) {
          const recheck = await getTab(tabId).catch(() => undefined);
          if (!recheck) {
            return { ready: false, reason: 'tab_closed' };
          }
          if (isTabDiscarded(recheck)) {
            return { ready: false, reason: 'tab_discarded', tab: recheck };
          }
          if (isAccountsLoginUrl(recheck.url)) {
            return { ready: false, reason: 'not_logged_in', tab: recheck };
          }
        }
      }

      if (Date.now() - startedAt >= waitForTabLoadMs) {
        return { ready: false, reason: 'timeout', tab: latestTab };
      }

      try {
        await abortableSleep(loadPollIntervalMs, signal);
      } catch {
        return { ready: false, reason: 'aborted', tab: latestTab };
      }
    }
  } finally {
    endDebuggerActivity(tabId, deps);
  }
}

/**
 * 返回实验性网页桥接本地预置模型列表，声明支持视觉与结构化工具能力。
 */
export async function fetchGeminiWebBridgeModels(
  provider: ProviderConfig
): Promise<ProviderFetchModelsResult> {
  const ensureCapabilities = (caps: ModelCapability[] | undefined): ModelCapability[] =>
    Array.from(new Set<ModelCapability>([...(caps ?? []), 'vision', 'tools']));

  const models: ModelDescriptor[] =
    provider.models.length > 0
      ? provider.models.map((m) => ({
          ...m,
          capabilities: ensureCapabilities(m.capabilities)
        }))
      : [
          {
            id: 'gemini-web-session',
            label: '网页会话（实验 · 工具与读图）',
            enabled: true,
            capabilities: ['vision', 'tools']
          }
        ];

  return {
    ok: true,
    models,
    latencyMs: 0
  };
}

/**
 * 打开或聚焦网页会话引导标签页，内置防重复开页与登录态检测。
 */
export async function openOrFocusWebBridgeTab(
  deps: WebBridgeDeps = {}
): Promise<{ tabId: number | null; opened: boolean; state: 'ready' | 'needs_login' | 'opened' }> {
  const executeScript = deps.executeScript ?? defaultExecuteScript;
  let tab = await findWebBridgeTab(deps);

  if (!tab) {
    tab = await tryFocusGuidedTabWithoutGetTab(deps);
    if (tab?.id) {
      lastGuidedLoginTabId = tab.id;
      return { tabId: tab.id, opened: false, state: 'needs_login' };
    }
  }

  if (tab?.id) {
    // 用户显式前置查看的标签页不再纳入后台自动关闭名单
    getEphemeralCreatedTabIds().delete(tab.id);
    await focusTab(tab, deps);
    if (isAccountsLoginUrl(tab.url)) {
      lastGuidedLoginTabId = tab.id;
      return { tabId: tab.id, opened: false, state: 'needs_login' };
    }
    try {
      const probe = await executeScript(tab.id, probePageInTab);
      if (probe?.ready) {
        return { tabId: tab.id, opened: false, state: 'ready' };
      }
    } catch {
      // 页面跳转登录或未就绪时视为需登录态
    }
    lastGuidedLoginTabId = tab.id;
    return { tabId: tab.id, opened: false, state: 'needs_login' };
  }

  const created = await openLoginGuideTab(deps);
  if (created?.id) {
    return { tabId: created.id, opened: true, state: 'opened' };
  }
  return { tabId: null, opened: false, state: 'needs_login' };
}

/**
 * 检测网页会话可用性：优先复用已有页面，否则后台静默临时开页探测并在完成后自动清理。
 */
export async function pingGeminiWebBridgeProvider(
  _provider?: ProviderConfig,
  deps: WebBridgeDeps = {}
): Promise<ProviderPingResult> {
  const startedAt = Date.now();
  const executeScript = deps.executeScript ?? defaultExecuteScript;
  const shouldGuide = deps.guideLogin !== false;

  const tab = await findWebBridgeTab(deps);
  if (!tab?.id && shouldGuide) {
    const reusedGuided = await tryFocusGuidedTabWithoutGetTab(deps);
    if (reusedGuided?.id) {
      return {
        ok: false,
        latencyMs: Date.now() - startedAt,
        error: '检测到网页标签页尚未登录，已切换至该标签页引导登录，请完成登录后再试。'
      };
    }

    const createTab = resolveCreateTab(deps);
    if (createTab) {
      const created = await createTab({
        url: WEB_BRIDGE_APP_URL,
        active: false
      }).catch(() => undefined);

      if (created && typeof created.id === 'number') {
        const probeTabId = created.id;
        const removeTab = resolveRemoveTab(deps);
        try {
          const waitRes = await waitForWebTabReady(probeTabId, deps);
          if (waitRes.ready) {
            await detachBridgeDebugger(probeTabId, deps);
            await removeTab?.(probeTabId).catch(() => undefined);
            return {
              ok: true,
              latencyMs: Date.now() - startedAt,
              message: '已验证网页会话可用，对话时将按需在后台静默运行'
            };
          }
          if (waitRes.reason === 'not_logged_in') {
            await detachBridgeDebugger(probeTabId, deps);
            lastGuidedLoginTabId = probeTabId;
            await focusTab(waitRes.tab ?? created, deps);
            return {
              ok: false,
              latencyMs: Date.now() - startedAt,
              error: '检测到网页标签页尚未登录，已切换至该标签页引导登录，请完成登录后再试。'
            };
          }
          await detachBridgeDebugger(probeTabId, deps);
          if (waitRes.reason !== 'tab_closed') {
            await removeTab?.(probeTabId).catch(() => undefined);
          }
          return {
            ok: false,
            latencyMs: Date.now() - startedAt,
            error:
              waitRes.reason === 'tab_discarded'
                ? '网页标签页已被浏览器休眠释放，请重试。'
                : '网页标签页输入框未就绪，请刷新标签页后重试。'
          };
        } finally {
          await detachBridgeDebugger(probeTabId, deps);
        }
      }
    }
  }

  const latencyMs = Date.now() - startedAt;
  if (!tab?.id) {
    return {
      ok: false,
      latencyMs,
      error: '未检测到已打开的网页会话标签页，请先在浏览器标签页手动打开并登录。'
    };
  }

  if (isAccountsLoginUrl(tab.url)) {
    lastGuidedLoginTabId = tab.id;
    const focused = shouldGuide ? await focusTab(tab, deps) : false;
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: focused
        ? '检测到网页标签页尚未登录，已切换至该标签页引导登录，请完成登录后再试。'
        : '检测到网页标签页尚未登录，请先手动完成登录后再试。'
    };
  }

  try {
    const probe = await executeScript(tab.id, probePageInTab);
    const totalLatency = Date.now() - startedAt;
    if (probe?.ready) {
      return {
        ok: true,
        latencyMs: totalLatency,
        message: '已检测到就绪的网页会话标签页'
      };
    }
    if (probe?.reason === 'not_logged_in') {
      lastGuidedLoginTabId = tab.id;
      const focused = shouldGuide ? await focusTab(tab, deps) : false;
      return {
        ok: false,
        latencyMs: totalLatency,
        error: focused
          ? '检测到网页标签页尚未登录，已切换至该标签页引导登录，请完成登录后再试。'
          : '检测到网页标签页尚未登录，请先手动完成登录后再试。'
      };
    }
    return {
      ok: false,
      latencyMs: totalLatency,
      error: '网页标签页输入框未就绪，请刷新标签页后重试。'
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: `探测网页标签页失败：${err instanceof Error ? err.message : String(err)}`
    };
  }
}

async function resolveTargetTabForCompletion(
  req: WebBridgeCompletionRequest,
  deps: WebBridgeDeps,
  shouldGuide: boolean
): Promise<
  | { kind: 'aborted' }
  | {
      kind: 'ready';
      tab: chrome.tabs.Tab;
      skipProbeForNewlyOpened: boolean;
      probedBaselineCount?: number;
    }
> {
  const sessionId = req.sessionId?.trim();
  const getTab = resolveGetTab(deps);
  const cache = getTabSessionCache();

  if (!sessionId) {
    const tab = await findWebBridgeTab(deps);
    if (!tab?.id) {
      if (shouldGuide) {
        const reusedGuided = await tryFocusGuidedTabWithoutGetTab(deps);
        if (reusedGuided?.id) {
          throw new LlmProviderError(
            '网页会话尚未登录，已切换至该标签页引导登录，请完成登录后再试。',
            { statusCode: 401, retryable: false }
          );
        }
        const created = await openLoginGuideTab(deps);
        if (created?.id) {
          throw new LlmProviderError(
            '未检测到已打开的网页会话标签页，已为你打开登录引导标签页，请完成登录后再试。',
            { retryable: false }
          );
        }
      }
      throw new LlmProviderError(
        '未检测到已打开的网页会话标签页，请先在浏览器标签页手动打开并登录。',
        { retryable: false }
      );
    }

    if (isAccountsLoginUrl(tab.url)) {
      lastGuidedLoginTabId = tab.id;
      cache.delete(tab.id);
      const focused = shouldGuide ? await focusTab(tab, deps) : false;
      throw new LlmProviderError(
        focused
          ? '网页会话尚未登录，已切换至该标签页引导登录，请完成登录后再试。'
          : '网页会话尚未登录，请先在标签页手动完成登录后再试。',
        { statusCode: 401, retryable: false }
      );
    }

    await preventTabAutoDiscard(tab.id, tab, deps);
    return { kind: 'ready', tab, skipProbeForNewlyOpened: false };
  }

  return withSessionResolveMutex(sessionId, async () => {
    const sessionTabs = getSessionBridgeTabs();
    const ephemeralIds = getEphemeralCreatedTabIds();
    const requestedConvId = req.webConversationId?.trim();

    const handleWaitFailure = async (
      waitRes: Exclude<WaitTabReadyResult, { ready: true }>,
      tabObj: chrome.tabs.Tab,
      isEphemeral: boolean
    ): Promise<{ kind: 'aborted' }> => {
      const targetId = tabObj.id!;
      if (waitRes.reason === 'aborted') {
        if (isEphemeral) {
          await releaseWebBridgeSessionTab(targetId, deps);
        }
        return { kind: 'aborted' };
      }
      if (waitRes.reason === 'not_logged_in') {
        // 转为登录引导页时立即移出临时托管并分离调试器，避免登录页残留调试提示条或误关页面
        cleanupTabBindings(targetId, sessionId);
        await detachBridgeDebugger(targetId, deps);
        lastGuidedLoginTabId = targetId;
        const focused = shouldGuide ? await focusTab(waitRes.tab ?? tabObj, deps) : false;
        throw new LlmProviderError(
          focused
            ? '网页会话尚未登录，已切换至该标签页引导登录，请完成登录后再试。'
            : '网页会话尚未登录，请先在标签页手动完成登录后再试。',
          { statusCode: 401, retryable: false }
        );
      }

      if (isEphemeral && waitRes.reason !== 'tab_closed') {
        await releaseWebBridgeSessionTab(targetId, deps);
      } else {
        cleanupTabBindings(targetId, sessionId);
        await detachBridgeDebugger(targetId, deps);
      }

      if (waitRes.reason === 'tab_closed') {
        throw new LlmProviderError('网页桥接临时标签页已被关闭，请重新发送。', {
          retryable: false
        });
      }
      if (waitRes.reason === 'tab_discarded') {
        throw new LlmProviderError(
          '网页桥接标签页已被浏览器休眠释放（discarded），请重新发送。',
          { retryable: false }
        );
      }
      throw new LlmProviderError(
        '等待网页后台会话标签页加载超时，请确认网络正常且已完成登录。',
        { retryable: false }
      );
    };

    // 1. 优先复用该 sessionId 已绑定的存活标签页（策略 B：同会话连续追问不重新加载）
    const existingTabId = sessionTabs.get(sessionId);
    if (typeof existingTabId === 'number') {
      if (getTab) {
        const existing = await getTab(existingTabId).catch(() => undefined);
        if (!existing || isTabDiscarded(existing)) {
          cleanupTabBindings(existingTabId, sessionId);
        } else if (isAccountsLoginUrl(existing.url)) {
          cleanupTabBindings(existingTabId, sessionId);
          lastGuidedLoginTabId = existingTabId;
          const focused = shouldGuide ? await focusTab(existing, deps) : false;
          throw new LlmProviderError(
            focused
              ? '网页会话尚未登录，已切换至该标签页引导登录，请完成登录后再试。'
              : '网页会话尚未登录，请先在标签页手动完成登录后再试。',
            { statusCode: 401, retryable: false }
          );
        } else {
          const actualConvId = extractWebConversationId(existing.url);
          const hasCache = cache.has(existingTabId);
          const matchesConv =
            !requestedConvId ||
            actualConvId === requestedConvId ||
            (!actualConvId && (hasCache || !existing.url));
          if (matchesConv) {
            await preventTabAutoDiscard(existingTabId, existing, deps);
            await ensureBridgeDebuggerKeepalive(existingTabId, deps);
            return {
              kind: 'ready',
              tab: existing,
              skipProbeForNewlyOpened: false
            };
          }
          if (ephemeralIds.has(existingTabId)) {
            await releaseWebBridgeSessionTab(existingTabId, deps);
          } else {
            sessionTabs.delete(sessionId);
          }
        }
      } else {
        await preventTabAutoDiscard(existingTabId, undefined, deps);
        await ensureBridgeDebuggerKeepalive(existingTabId, deps);
        return {
          kind: 'ready',
          tab: { id: existingTabId } as chrome.tabs.Tab,
          skipProbeForNewlyOpened: false
        };
      }
    }

    // 2. 若指定了 webConversationId，匹配已有对应 /app/<id> 页面后台复用
    if (requestedConvId) {
      const queryTabs = resolveQueryTabs(deps);
      const tabs = await queryTabs({ url: WEB_BRIDGE_TAB_URL_PATTERNS }).catch(() => []);
      const matched = tabs.find(
        (t) =>
          typeof t.id === 'number' &&
          !isTabDiscarded(t) &&
          !isAccountsLoginUrl(t.url) &&
          extractWebConversationId(t.url) === requestedConvId
      );
      if (matched?.id) {
        sessionTabs.set(sessionId, matched.id);
        await preventTabAutoDiscard(matched.id, matched, deps);
        await ensureBridgeDebuggerKeepalive(matched.id, deps);
        if (matched.status === 'loading') {
          const waitRes = await waitForWebTabReady(matched.id, deps, req.signal);
          if (!waitRes.ready) {
            return handleWaitFailure(waitRes, matched, false);
          }
        }
        return { kind: 'ready', tab: matched, skipProbeForNewlyOpened: false };
      }
    }

    // 3. 后台按需静默创建临时页、关闭自动休眠并预注入可见性保活
    const createTab = resolveCreateTab(deps);
    if (createTab) {
      const targetUrl = buildWebBridgeConversationUrl(requestedConvId);
      const created = await createTab({
        url: targetUrl,
        active: false
      }).catch(() => undefined);
      if (created && typeof created.id === 'number') {
        const newTabId = created.id;
        ephemeralIds.add(newTabId);
        sessionTabs.set(sessionId, newTabId);
        req.onEphemeralTabCreated?.(newTabId);

        await preventTabAutoDiscard(newTabId, created, deps);
        await ensureBridgeDebuggerKeepalive(newTabId, deps);
        await ensureVisibilityKeepaliveInTab(newTabId, deps);

        const waitRes = await waitForWebTabReady(newTabId, deps, req.signal);
        if (!waitRes.ready) {
          return handleWaitFailure(waitRes, created, true);
        }
        return {
          kind: 'ready',
          tab: waitRes.tab ?? created,
          skipProbeForNewlyOpened: true,
          probedBaselineCount: waitRes.baselineCount
        };
      }
    }

    // 4. 无 createTab（如精简单测）时平滑回退到现有标签页查找
    const fallbackTab = await findWebBridgeTab(deps);
    if (fallbackTab?.id) {
      if (isAccountsLoginUrl(fallbackTab.url)) {
        lastGuidedLoginTabId = fallbackTab.id;
        cache.delete(fallbackTab.id);
        const focused = shouldGuide ? await focusTab(fallbackTab, deps) : false;
        throw new LlmProviderError(
          focused
            ? '网页会话尚未登录，已切换至该标签页引导登录，请完成登录后再试。'
            : '网页会话尚未登录，请先在标签页手动完成登录后再试。',
          { statusCode: 401, retryable: false }
        );
      }
      sessionTabs.set(sessionId, fallbackTab.id);
      await preventTabAutoDiscard(fallbackTab.id, fallbackTab, deps);
      await ensureBridgeDebuggerKeepalive(fallbackTab.id, deps);
      return { kind: 'ready', tab: fallbackTab, skipProbeForNewlyOpened: false };
    }

    throw new LlmProviderError(
      '未检测到已打开的网页会话标签页，请先在浏览器标签页手动打开并登录。',
      { retryable: false }
    );
  });
}

async function pulseActivateWebBridgeTab(
  tabId: number,
  knownTab: chrome.tabs.Tab | undefined,
  deps: WebBridgeDeps,
  signal?: AbortSignal
): Promise<void> {
  const updateTab = resolveUpdateTab(deps);
  const queryTabs = resolveQueryTabs(deps);
  const getTab = resolveGetTab(deps);
  const wakeupHoldMs = deps.wakeupHoldMs ?? WEB_BRIDGE_WAKEUP_HOLD_MS;

  if (!updateTab) {
    await ensureVisibilityKeepaliveInTab(tabId, deps);
    return;
  }

  let targetTab = knownTab;
  if (!targetTab && getTab) {
    targetTab = await getTab(tabId).catch(() => undefined);
  }

  // 仅在同一窗口内切换 tab 激活状态，绝不调用 windows.update 抢占其他应用焦点
  let previousActiveTab: chrome.tabs.Tab | undefined;
  try {
    const windowQuery: chrome.tabs.QueryInfo =
      typeof targetTab?.windowId === 'number'
        ? { active: true, windowId: targetTab.windowId }
        : { active: true, lastFocusedWindow: true };
    const activeTabs = await queryTabs(windowQuery).catch(() => []);
    previousActiveTab = activeTabs.find(
      (t) => typeof t.id === 'number' && t.active !== false && t.id !== tabId
    );
  } catch {
    previousActiveTab = undefined;
  }

  let activatedTarget = false;
  try {
    if (!targetTab?.active) {
      await updateTab(tabId, { active: true }).catch(() => undefined);
      activatedTarget = true;
    }
    await ensureVisibilityKeepaliveInTab(tabId, deps);
    if (!signal?.aborted && wakeupHoldMs > 0) {
      await abortableSleep(wakeupHoldMs, signal).catch(() => undefined);
    }
  } finally {
    if (
      activatedTarget &&
      previousActiveTab?.id &&
      previousActiveTab.id !== tabId &&
      !signal?.aborted
    ) {
      await updateTab(previousActiveTab.id, { active: true }).catch(() => undefined);
    }
  }
}

interface CompletionRunOptions {
  req: WebBridgeCompletionRequest;
  onEvent: (event: LlmStreamEvent) => void;
  deps: WebBridgeDeps;
  shouldGuide: boolean;
  skipInitialCacheProbe: boolean;
  probedBaselineCount?: number;
  stage1Attempted: boolean;
  stage2Attempted: boolean;
  overrideConversationId?: string;
}

async function runCompletionCycleOnTab(
  tabId: number,
  targetTab: chrome.tabs.Tab,
  opts: CompletionRunOptions
): Promise<WebBridgeCompletionResponse> {
  const { req, onEvent, deps, shouldGuide } = opts;

  if (req.signal?.aborted) {
    onEvent({ type: 'done', stopReason: 'aborted' });
    return { text: '', toolCalls: [], stopReason: 'aborted' };
  }

  beginDebuggerActivity(tabId);
  try {
    await ensureBridgeDebuggerKeepalive(tabId, deps);
    return await runCompletionCycleOnTabInner(tabId, targetTab, opts);
  } finally {
    endDebuggerActivity(tabId, deps);
  }
}

async function runCompletionCycleOnTabInner(
  tabId: number,
  targetTab: chrome.tabs.Tab,
  opts: CompletionRunOptions
): Promise<WebBridgeCompletionResponse> {
  const { req, onEvent, deps, shouldGuide } = opts;

  const executeScript = deps.executeScript ?? defaultExecuteScript;
  const getTab = resolveGetTab(deps);
  const pollIntervalMs = deps.pollIntervalMs ?? WEB_BRIDGE_POLL_INTERVAL_MS;
  const idleSilenceMs = deps.maxPollTimeoutMs ?? WEB_BRIDGE_TIMEOUT_MS;
  const maxGenerationMs =
    deps.maxGenerationMs ?? Math.max(WEB_BRIDGE_MAX_GENERATION_MS, idleSilenceMs);
  const hasExplicitStallConfig =
    deps.stallWakeupMs !== undefined || deps.stallRecoveryMs !== undefined;
  const stallRecoveryMs = deps.stallRecoveryMs ?? WEB_BRIDGE_STALL_RECOVERY_MS;
  const stallWakeupMs =
    deps.stallWakeupMs ?? Math.min(WEB_BRIDGE_STALL_WAKEUP_MS, stallRecoveryMs);
  const allowStallRecovery =
    hasExplicitStallConfig ||
    deps.maxPollTimeoutMs === undefined ||
    deps.maxPollTimeoutMs >= WEB_BRIDGE_STALL_WAKEUP_MS;
  const cache = getTabSessionCache();

  let activeTab = targetTab;
  let stage1Attempted = opts.stage1Attempted;
  let stage2Attempted = opts.stage2Attempted;

  // 仅当存在同标签历史缓存或阶段 2 刚恢复重建时探测当前基线数
  const cachedState = cache.get(tabId);
  let probedBaselineCount = opts.probedBaselineCount;
  if ((cachedState && !opts.skipInitialCacheProbe) || opts.overrideConversationId !== undefined) {
    const probe = await executeScript(tabId, probePageInTab);
    if (probe && probe.ready === false) {
      cache.delete(tabId);
      if (probe.reason === 'not_logged_in') {
        cleanupTabBindings(tabId, req.sessionId);
        lastGuidedLoginTabId = tabId;
        const focused = shouldGuide ? await focusTab(activeTab, deps) : false;
        throw new LlmProviderError(
          focused
            ? '网页会话尚未登录，已切换至该标签页引导登录，请完成登录后再试。'
            : '网页会话尚未登录，请先在标签页手动完成登录后再试。',
          { statusCode: 401, retryable: false }
        );
      }
      throw new LlmProviderError(
        '未在网页标签页中找到输入框，页面结构可能已变更或尚未加载完成。',
        { retryable: false }
      );
    }
    if (typeof probe?.baselineCount === 'number') {
      probedBaselineCount = probe.baselineCount;
    }
  }

  const effectiveReq: WebBridgeCompletionRequest =
    opts.overrideConversationId && !req.webConversationId
      ? { ...req, webConversationId: opts.overrideConversationId }
      : req;

  const { promptText, images } = buildWebPromptPayload(
    effectiveReq,
    cachedState,
    probedBaselineCount
  );

  await ensureVisibilityKeepaliveInTab(tabId, deps);

  // 无图片时保持单参数传递，兼容仅校验字符串首参的轻量调用与测试
  const submitArgs = images.length > 0 ? [promptText, images] : [promptText];
  const submitRes = await executeScript(tabId, submitPromptInTab, submitArgs);

  if (!submitRes?.ok) {
    cache.delete(tabId);
    if (submitRes?.reason === 'not_logged_in') {
      cleanupTabBindings(tabId, req.sessionId);
      lastGuidedLoginTabId = tabId;
      const focused = shouldGuide ? await focusTab(activeTab, deps) : false;
      throw new LlmProviderError(
        focused
          ? '网页会话尚未登录，已切换至该标签页引导登录，请完成登录后再试。'
          : '网页会话尚未登录，请先在标签页手动完成登录后再试。',
        { statusCode: 401, retryable: false }
      );
    }
    throw new LlmProviderError(
      submitRes?.reason === 'no_editor'
        ? '未在网页标签页中找到输入框，页面结构可能已变更或尚未加载完成。'
        : '向网页标签页填充消息失败，请刷新页面后重试。',
      { retryable: false }
    );
  }

  let submittedAt = Date.now();
  let baselineCount = submitRes.baselineCount ?? 0;
  let baselineLastText = submitRes.baselineLastText ?? '';
  const allowedToolNames =
    req.tools && req.tools.length > 0
      ? new Set<string>(req.tools.map((t) => t.name))
      : undefined;

  const startedAt = submittedAt;
  let lastProgressAt = submittedAt;
  let zeroOutputSince: number | null = submittedAt;
  let rawMarkdown = '';
  let emittedVisibleText = '';
  let lastPolledCount = baselineCount;
  let lastPolledUrl = activeTab.url;
  let detectedConversationId =
    extractWebConversationId(activeTab.url) ?? opts.overrideConversationId;
  let stableEmptyPolls = 0;
  let stableDonePolls = 0;

  // 仅在观察到有效会话 ID 时覆盖既有地址，避免测试沙箱或瞬态无 ID 路径抹掉已解析会话
  const recordObservedUrl = (candidateUrl: string | undefined) => {
    if (!candidateUrl) return;
    const candidateId = extractWebConversationId(candidateUrl);
    if (candidateId) {
      detectedConversationId = candidateId;
      lastPolledUrl = candidateUrl;
    } else if (!detectedConversationId) {
      lastPolledUrl = candidateUrl;
    }
  };

  const emitVisibleDelta = (safeVisible: string) => {
    if (
      safeVisible.length > emittedVisibleText.length &&
      safeVisible.startsWith(emittedVisibleText)
    ) {
      const delta = safeVisible.slice(emittedVisibleText.length);
      emittedVisibleText = safeVisible;
      onEvent({ type: 'text_delta', text: delta });
      return;
    }
    if (safeVisible && safeVisible !== emittedVisibleText) {
      let commonPrefixLen = 0;
      const minLen = Math.min(emittedVisibleText.length, safeVisible.length);
      while (
        commonPrefixLen < minLen &&
        emittedVisibleText.charCodeAt(commonPrefixLen) ===
          safeVisible.charCodeAt(commonPrefixLen)
      ) {
        commonPrefixLen += 1;
      }
      const delta = safeVisible.slice(commonPrefixLen);
      emittedVisibleText = safeVisible;
      if (delta) {
        onEvent({ type: 'text_delta', text: delta });
      }
    }
  };

  const resolveCurrentConversationId = async (): Promise<string | undefined> => {
    let webConversationId =
      extractWebConversationId(lastPolledUrl) ??
      detectedConversationId ??
      extractWebConversationId(activeTab.url);
    if (!webConversationId && getTab) {
      const latestTab = await getTab(tabId).catch(() => undefined);
      webConversationId = extractWebConversationId(latestTab?.url);
    }
    if (!webConversationId && req.webConversationId?.trim()) {
      webConversationId = req.webConversationId.trim();
    }
    return webConversationId;
  };

  const finalizeAborted = async (): Promise<WebBridgeCompletionResponse> => {
    cache.delete(tabId);
    try {
      const stopRes = (await executeScript(tabId, stopResponseInTab)) as
        | { clicked?: boolean }
        | undefined;
      // 刚点击发送时网页端停止按钮可能稍晚几十毫秒挂载，未点到时短暂补试一次
      if (
        stopRes &&
        typeof stopRes === 'object' &&
        'clicked' in stopRes &&
        !stopRes.clicked &&
        Date.now() - submittedAt < 1500
      ) {
        await new Promise((r) => setTimeout(r, 120));
        await executeScript(tabId, stopResponseInTab).catch(() => undefined);
      }
    } catch {
      // 忽略标签页已关闭或不可注入导致的中止同步异常
    }

    const webConversationId = await resolveCurrentConversationId();
    const { cleanText } = extractPromptToolCalls(rawMarkdown, {
      allowedToolNames,
      idPrefix: 'web_call',
      enableFallbackBlocks: Boolean(allowedToolNames && allowedToolNames.size > 0)
    });
    onEvent({ type: 'done', stopReason: 'aborted' });
    return {
      text: cleanText,
      toolCalls: [],
      stopReason: 'aborted',
      ...(webConversationId ? { webConversationId } : {})
    };
  };

  if (req.signal?.aborted) {
    return finalizeAborted();
  }

  const finalizeSuccess = async (): Promise<WebBridgeCompletionResponse> => {
    const { cleanText, toolCalls } = extractPromptToolCalls(rawMarkdown, {
      allowedToolNames,
      idPrefix: 'web_call',
      enableFallbackBlocks: Boolean(allowedToolNames && allowedToolNames.size > 0)
    });

    if (
      cleanText.startsWith(emittedVisibleText) &&
      cleanText.length > emittedVisibleText.length
    ) {
      const tailDelta = cleanText.slice(emittedVisibleText.length);
      emittedVisibleText = cleanText;
      onEvent({ type: 'text_delta', text: tailDelta });
    }

    cache.set(tabId, {
      baselineCount: lastPolledCount,
      toolsSignature: computeToolsSignature(req.tools),
      syncedMessageCount: req.messages.length,
      systemSignature: computeSystemSignature(req),
      firstMessageKey: computeFirstMessageKey(req.messages)
    });

    const webConversationId = await resolveCurrentConversationId();

    const finalStop: LlmStopReason = toolCalls.length > 0 ? 'tool_use' : 'end_turn';
    for (const call of toolCalls) {
      onEvent({ type: 'tool_call', call });
    }
    onEvent({ type: 'done', stopReason: finalStop });
    return {
      text: cleanText,
      toolCalls,
      stopReason: finalStop,
      ...(webConversationId ? { webConversationId } : {})
    };
  };

  const attemptStage2Recovery = async (): Promise<
    | { outcome: 'reloaded' }
    | { outcome: 'aborted' }
    | { outcome: 'replaced'; response: WebBridgeCompletionResponse }
  > => {
    await executeScript(tabId, stopResponseInTab).catch(() => undefined);
    if (req.signal?.aborted) {
      return { outcome: 'aborted' };
    }

    const convIdBeforeReload = await resolveCurrentConversationId();
    cache.delete(tabId);

    const reloadTab = resolveReloadTab(deps);
    const updateTab = resolveUpdateTab(deps);
    const createTab = resolveCreateTab(deps);

    let tabAlive = true;
    if (getTab) {
      const current = await getTab(tabId).catch(() => undefined);
      if (!current || isTabDiscarded(current)) {
        tabAlive = false;
      } else {
        activeTab = current;
      }
    }

    let reloadSucceeded = false;
    if (tabAlive && (reloadTab || updateTab)) {
      try {
        if (reloadTab) {
          await reloadTab(tabId);
        } else if (updateTab) {
          await updateTab(tabId, {
            url: buildWebBridgeConversationUrl(convIdBeforeReload)
          });
        }
        // Chrome reload/update 解析时标签状态常滞后数十毫秒才切为 loading，短暂确认过渡防止误探测旧 DOM
        if (getTab) {
          const stepMs = Math.min(deps.loadPollIntervalMs ?? WEB_BRIDGE_LOAD_POLL_INTERVAL_MS, 50);
          for (let tick = 0; tick < 3 && !req.signal?.aborted; tick++) {
            const transitioning = await getTab(tabId).catch(() => undefined);
            if (!transitioning || transitioning.status === 'loading') break;
            await abortableSleep(stepMs, req.signal).catch(() => undefined);
          }
        }
        if (req.signal?.aborted) {
          return { outcome: 'aborted' };
        }
        const waitRes = await waitForWebTabReady(tabId, deps, req.signal);
        if (req.signal?.aborted || (!waitRes.ready && waitRes.reason === 'aborted')) {
          return { outcome: 'aborted' };
        }
        if (!waitRes.ready && waitRes.reason === 'not_logged_in') {
          cleanupTabBindings(tabId, req.sessionId);
          lastGuidedLoginTabId = tabId;
          const focused = shouldGuide ? await focusTab(waitRes.tab ?? activeTab, deps) : false;
          throw new LlmProviderError(
            focused
              ? '网页会话尚未登录，已切换至该标签页引导登录，请完成登录后再试。'
              : '网页会话尚未登录，请先在标签页手动完成登录后再试。',
            { statusCode: 401, retryable: false }
          );
        }
        if (waitRes.ready) {
          activeTab = waitRes.tab ?? activeTab;
          await preventTabAutoDiscard(tabId, activeTab, deps);
          await ensureBridgeDebuggerKeepalive(tabId, deps);
          await ensureVisibilityKeepaliveInTab(tabId, deps);
          reloadSucceeded = true;
        }
      } catch (err) {
        if (err instanceof LlmProviderError && err.statusCode === 401) {
          throw err;
        }
        reloadSucceeded = false;
      }
    }

    if (reloadSucceeded) {
      const reProbe = await executeScript(tabId, probePageInTab);
      if (req.signal?.aborted) {
        return { outcome: 'aborted' };
      }
      if (reProbe && reProbe.ready === false) {
        if (reProbe.reason === 'not_logged_in') {
          cleanupTabBindings(tabId, req.sessionId);
          lastGuidedLoginTabId = tabId;
          const focused = shouldGuide ? await focusTab(activeTab, deps) : false;
          throw new LlmProviderError(
            focused
              ? '网页会话尚未登录，已切换至该标签页引导登录，请完成登录后再试。'
              : '网页会话尚未登录，请先在标签页手动完成登录后再试。',
            { statusCode: 401, retryable: false }
          );
        }
        throw new LlmProviderError(
          '未在网页标签页中找到输入框，页面结构可能已变更或尚未加载完成。',
          { retryable: false }
        );
      }

      const recoveryReq: WebBridgeCompletionRequest =
        convIdBeforeReload && !req.webConversationId
          ? { ...req, webConversationId: convIdBeforeReload }
          : req;
      const resendPayload = buildWebPromptPayload(
        recoveryReq,
        undefined,
        reProbe?.baselineCount
      );

      await ensureVisibilityKeepaliveInTab(tabId, deps);
      const resendArgs =
        resendPayload.images.length > 0
          ? [resendPayload.promptText, resendPayload.images]
          : [resendPayload.promptText];
      const resendRes = await executeScript(tabId, submitPromptInTab, resendArgs);

      if (req.signal?.aborted) {
        return { outcome: 'aborted' };
      }
      if (!resendRes?.ok) {
        if (resendRes?.reason === 'not_logged_in') {
          cleanupTabBindings(tabId, req.sessionId);
          lastGuidedLoginTabId = tabId;
          const focused = shouldGuide ? await focusTab(activeTab, deps) : false;
          throw new LlmProviderError(
            focused
              ? '网页会话尚未登录，已切换至该标签页引导登录，请完成登录后再试。'
              : '网页会话尚未登录，请先在标签页手动完成登录后再试。',
            { statusCode: 401, retryable: false }
          );
        }
        throw new LlmProviderError(
          resendRes?.reason === 'no_editor'
            ? '未在网页标签页中找到输入框，页面结构可能已变更或尚未加载完成。'
            : '向网页标签页填充消息失败，请刷新页面后重试。',
          { retryable: false }
        );
      }

      submittedAt = Date.now();
      baselineCount = resendRes.baselineCount ?? reProbe?.baselineCount ?? 0;
      baselineLastText = resendRes.baselineLastText ?? '';
      lastPolledCount = baselineCount;
      rawMarkdown = '';
      emittedVisibleText = '';
      stableEmptyPolls = 0;
      stableDonePolls = 0;
      lastProgressAt = submittedAt;
      zeroOutputSince = submittedAt;
      return { outcome: 'reloaded' };
    }

    // 重载失败或原标签不可用时，仅允许在带 sessionId 时关闭自建临时页并重建替换页
    const sessionId = req.sessionId?.trim();
    if (createTab && sessionId) {
      const ephemeralIds = getEphemeralCreatedTabIds();
      const sessionTabs = getSessionBridgeTabs();
      if (ephemeralIds.has(tabId)) {
        await releaseWebBridgeSessionTab(tabId, deps);
      } else {
        cache.delete(tabId);
        await detachBridgeDebugger(tabId, deps);
        if (sessionTabs.get(sessionId) === tabId) {
          sessionTabs.delete(sessionId);
        }
      }

      const created = await createTab({
        url: buildWebBridgeConversationUrl(convIdBeforeReload),
        active: false
      }).catch(() => undefined);

      if (created && typeof created.id === 'number') {
        const newTabId = created.id;
        ephemeralIds.add(newTabId);
        sessionTabs.set(sessionId, newTabId);
        req.onEphemeralTabCreated?.(newTabId);

        await preventTabAutoDiscard(newTabId, created, deps);
        await ensureBridgeDebuggerKeepalive(newTabId, deps);
        await ensureVisibilityKeepaliveInTab(newTabId, deps);

        const waitRes = await waitForWebTabReady(newTabId, deps, req.signal);
        if (req.signal?.aborted || (!waitRes.ready && waitRes.reason === 'aborted')) {
          await releaseWebBridgeSessionTab(newTabId, deps);
          onEvent({ type: 'done', stopReason: 'aborted' });
          return {
            outcome: 'replaced',
            response: {
              text: '',
              toolCalls: [],
              stopReason: 'aborted',
              ...(convIdBeforeReload ? { webConversationId: convIdBeforeReload } : {})
            }
          };
        }
        if (!waitRes.ready && waitRes.reason === 'not_logged_in') {
          cleanupTabBindings(newTabId, sessionId);
          lastGuidedLoginTabId = newTabId;
          const focused = shouldGuide ? await focusTab(waitRes.tab ?? created, deps) : false;
          throw new LlmProviderError(
            focused
              ? '网页会话尚未登录，已切换至该标签页引导登录，请完成登录后再试。'
              : '网页会话尚未登录，请先在标签页手动完成登录后再试。',
            { statusCode: 401, retryable: false }
          );
        }
        if (!waitRes.ready) {
          if (waitRes.reason !== 'tab_closed') {
            await releaseWebBridgeSessionTab(newTabId, deps);
          } else {
            cleanupTabBindings(newTabId, sessionId);
          }
          throw new LlmProviderError(
            '网页会话卡死后重建后台标签页失败，请确认网络正常并重试。',
            { retryable: false }
          );
        }

        const replacementTab = waitRes.tab ?? created;
        const response = await withTabMutex(newTabId, () =>
          runCompletionCycleOnTab(newTabId, replacementTab, {
            req,
            onEvent,
            deps,
            shouldGuide,
            skipInitialCacheProbe: false,
            probedBaselineCount: waitRes.baselineCount,
            stage1Attempted: true,
            stage2Attempted: true,
            overrideConversationId: convIdBeforeReload
          })
        );
        return { outcome: 'replaced', response };
      }
    }

    throw new LlmProviderError(
      '等待网页会话返回超时，自动恢复重建失败，请确认网页标签页已登录且网络正常。',
      { retryable: false }
    );
  };

  while (
    Date.now() - lastProgressAt < idleSilenceMs &&
    Date.now() - startedAt < maxGenerationMs
  ) {
    if (req.signal?.aborted) {
      return finalizeAborted();
    }

    try {
      await abortableSleep(pollIntervalMs, req.signal);
    } catch {
      return finalizeAborted();
    }

    if (getTab) {
      const currentTab = await getTab(tabId).catch(() => undefined);
      if (!currentTab) {
        cleanupTabBindings(tabId, req.sessionId);
        throw new LlmProviderError('网页桥接临时标签页已被关闭，请重新发送。', {
          retryable: false
        });
      }
      if (isTabDiscarded(currentTab)) {
        cleanupTabBindings(tabId, req.sessionId);
        throw new LlmProviderError(
          '网页桥接标签页已被浏览器休眠释放（discarded），请重新发送。',
          { retryable: false }
        );
      }
      activeTab = currentTab;
      recordObservedUrl(currentTab.url);
      const isFrozen = Boolean(
        (currentTab as chrome.tabs.Tab & { frozen?: boolean }).frozen
      );
      if (isFrozen) {
        lastProgressAt = Date.now();
        continue;
      }
    }

    const polled = await executeScript(tabId, pollResponseInTab, [baselineCount]);
    if (!polled) continue;

    recordObservedUrl(polled.pageUrl);
    lastPolledCount = Math.max(lastPolledCount, polled.count);
    const hasNewNode = polled.count > baselineCount;
    const candidateText =
      hasNewNode || polled.text !== baselineLastText ? polled.text : '';

    if (candidateText !== rawMarkdown) {
      rawMarkdown = candidateText;
      stableDonePolls = 0;
      lastProgressAt = Date.now();
      if (rawMarkdown.length > 0) {
        zeroOutputSince = null;
      }
      const safeVisible = computeSafeStreamPrefix(rawMarkdown, { allowedToolNames });
      emitVisibleDelta(safeVisible);
    } else if (polled.generating && rawMarkdown.length > 0) {
      lastProgressAt = Date.now();
    }

    if (!polled.generating && rawMarkdown.length > 0) {
      stableDonePolls += 1;
      if (stableDonePolls >= 2) {
        return finalizeSuccess();
      }
    } else if (!polled.generating && !rawMarkdown) {
      stableEmptyPolls += 1;
      const canFinishOnEmptyPolls =
        !allowStallRecovery ||
        stage2Attempted ||
        (!hasExplicitStallConfig && idleSilenceMs < stallRecoveryMs);
      if (canFinishOnEmptyPolls && stableEmptyPolls >= 40) {
        break;
      }
    }

    // 零输出卡死两阶段自愈：阶段 1 无损瞬时激活唤醒，阶段 2 停止挂死并重载/重建补发
    if (allowStallRecovery && rawMarkdown.length === 0 && zeroOutputSince !== null) {
      const zeroOutputElapsed = Date.now() - zeroOutputSince;
      if (!stage1Attempted && zeroOutputElapsed >= stallWakeupMs) {
        stage1Attempted = true;
        await pulseActivateWebBridgeTab(tabId, activeTab, deps, req.signal);
        if (req.signal?.aborted) {
          return finalizeAborted();
        }
        lastProgressAt = Date.now();
      } else if (
        stage1Attempted &&
        !stage2Attempted &&
        zeroOutputElapsed >= stallRecoveryMs
      ) {
        stage2Attempted = true;
        const recovery = await attemptStage2Recovery();
        if (recovery.outcome === 'aborted') {
          return finalizeAborted();
        }
        if (recovery.outcome === 'replaced') {
          return recovery.response;
        }
      }
    }
  }

  if (req.signal?.aborted) {
    return finalizeAborted();
  }

  if (!rawMarkdown) {
    cache.delete(tabId);
    throw new LlmProviderError(
      '等待网页会话返回超时，请确认网页标签页已登录且网络正常。',
      { retryable: false }
    );
  }

  return finalizeSuccess();
}

/**
 * 通过后台 DOM 交互复用或按需创建网页会话执行多轮对话、图片注入与结构化工具调用流式闭环。
 */
export async function streamGeminiWebBridgeCompletion(
  req: WebBridgeCompletionRequest,
  onEvent: (event: LlmStreamEvent) => void,
  deps: WebBridgeDeps = {}
): Promise<WebBridgeCompletionResponse> {
  if (req.signal?.aborted) {
    onEvent({ type: 'done', stopReason: 'aborted' });
    return { text: '', toolCalls: [], stopReason: 'aborted' };
  }

  const shouldGuide = deps.guideLogin !== false;
  const resolved = await resolveTargetTabForCompletion(req, deps, shouldGuide);
  if (resolved.kind === 'aborted') {
    onEvent({ type: 'done', stopReason: 'aborted' });
    return { text: '', toolCalls: [], stopReason: 'aborted' };
  }

  const targetTab = resolved.tab;
  const tabId = targetTab.id!;

  return withTabMutex(tabId, () =>
    runCompletionCycleOnTab(tabId, targetTab, {
      req,
      onEvent,
      deps,
      shouldGuide,
      skipInitialCacheProbe: resolved.skipProbeForNewlyOpened,
      probedBaselineCount: resolved.probedBaselineCount,
      stage1Attempted: false,
      stage2Attempted: false
    })
  );
}
