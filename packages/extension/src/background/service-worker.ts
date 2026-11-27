import {
  BRIDGE_CLI_PORT_NAME,
  type ActiveTabInfo,
  type BridgeCliPortRequest,
  type BridgeCliPortResponse,
  type EngineRuntimeStatus,
  type ExtensionRuntimeMessage
} from '@gemini-chrome/shared';
import { cdpManager } from '../engine/cdpManager';
import { offscreenManager } from '../engine/offscreenManager';
import {
  extractDomain,
  isRestrictedBrowserUrl
} from '../engine/securityGuard';
import { tabGroupManager } from '../engine/tabGroupManager';
import { toolRegistry } from '../engine/toolRegistry';
import { nativeBridgeClient } from './nativeBridgeClient';

function isInjectableUrl(url?: string): boolean {
  if (!url) return false;
  return !isRestrictedBrowserUrl(url);
}

async function queryActiveTab(): Promise<chrome.tabs.Tab | null> {
  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      lastFocusedWindow: true
    });
    return tab ?? null;
  } catch {
    return null;
  }
}

async function buildActiveTabInfo(): Promise<ActiveTabInfo> {
  const tab = await queryActiveTab();
  const url = tab?.url ?? '';
  return {
    tabId: tab?.id ?? null,
    url,
    domain: extractDomain(url),
    title: tab?.title ?? '',
    injectable: isInjectableUrl(url)
  };
}

// 向目标标签页转发指示器消息，若历史标签页尚未注入脚本则尝试按需补注一次
async function forwardToTargetTab(
  explicitTabId: number | undefined,
  message: ExtensionRuntimeMessage
): Promise<void> {
  try {
    let tab: chrome.tabs.Tab | null = null;
    if (typeof explicitTabId === 'number') {
      tab = await chrome.tabs.get(explicitTabId).catch(() => null);
    } else {
      tab = await queryActiveTab();
    }

    if (!tab?.id || !isInjectableUrl(tab.url)) {
      return;
    }

    try {
      await chrome.tabs.sendMessage(tab.id, message);
    } catch {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content/visual-indicator.js']
      });
      await chrome.tabs.sendMessage(tab.id, message);
    }
  } catch {
    // 忽略受限页或已关闭标签页导致的投递失败
  }
}

function buildEngineStatus(): EngineRuntimeStatus {
  return {
    offscreenAlive: offscreenManager.isAlive(),
    lastHeartbeatAt: offscreenManager.getLastHeartbeatAt(),
    attachedTabIds: cdpManager.getAttachedTabIds(),
    managedGroupCount: tabGroupManager.getManagedGroupCount(),
    registeredToolCount: toolRegistry.getToolCount()
  };
}

let bridgeConnectAttempted = false;

function ensureBridgeConnectOnce(): void {
  if (bridgeConnectAttempted) return;
  bridgeConnectAttempted = true;
  nativeBridgeClient.connect();
}

function initBackgroundEngine(): void {
  cdpManager.init();
  void offscreenManager.ensureOffscreenDocument();
  bridgeConnectAttempted = true;
  nativeBridgeClient.connect();
}

// 顶层同步注册调试器事件监听，保证 MV3 Service Worker 冷启动唤醒首拍即捕获事件
cdpManager.init();

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  initBackgroundEngine();
});

chrome.runtime.onStartup?.addListener(() => {
  initBackgroundEngine();
});

chrome.runtime.onConnect?.addListener((port) => {
  if (port.name !== BRIDGE_CLI_PORT_NAME) {
    return;
  }

  const activeRunIds = new Set<string>();
  let portDisconnected = false;

  const postToPort = (payload: BridgeCliPortResponse) => {
    if (portDisconnected) return;
    try {
      port.postMessage(payload);
    } catch {
      // 忽略端口已关闭导致的发送异常
    }
  };

  const unsubscribeState = nativeBridgeClient.addStateListener((state) => {
    postToPort({ type: 'BRIDGE_STATE_EVENT', state });
  });

  port.onMessage.addListener((raw: unknown) => {
    if (!raw || typeof raw !== 'object') return;
    const msg = raw as BridgeCliPortRequest;

    if (msg.type === 'CLI_RUN_START') {
      bridgeConnectAttempted = true;
      activeRunIds.add(msg.runId);
      nativeBridgeClient.startCliRun(
        {
          runId: msg.runId,
          modelId: msg.modelId,
          prompt: msg.prompt,
          systemPrompt: msg.systemPrompt,
          cwd: msg.cwd
        },
        (event) => {
          postToPort({ type: 'CLI_STREAM_EVENT', event });
          if (event.kind === 'done' || event.kind === 'error') {
            activeRunIds.delete(msg.runId);
          }
        }
      );
      return;
    }

    if (msg.type === 'CLI_RUN_ABORT') {
      activeRunIds.delete(msg.runId);
      nativeBridgeClient.abortCliRun(msg.runId);
    }
  });

  port.onDisconnect.addListener(() => {
    portDisconnected = true;
    unsubscribeState();
    for (const runId of activeRunIds) {
      nativeBridgeClient.abortCliRun(runId);
    }
    activeRunIds.clear();
  });
});

chrome.tabs?.onRemoved?.addListener((tabId) => {
  cdpManager.cleanupTab(tabId);
});

chrome.tabGroups?.onRemoved?.addListener((group) => {
  tabGroupManager.handleGroupRemoved(group.id);
});

chrome.commands?.onCommand.addListener((command) => {
  if (command === 'toggle-side-panel') {
    void (async () => {
      const tab = await queryActiveTab();
      if (tab?.windowId !== undefined) {
        chrome.sidePanel?.open({ windowId: tab.windowId }).catch(() => {});
      }
    })();
    return;
  }

  if (command === 'stop-agent') {
    toolRegistry.abortAll();
    void forwardToTargetTab(undefined, { type: 'VISUAL_INDICATOR_STOP' });
    chrome.runtime.sendMessage({ type: 'USER_STOP_AGENT' }).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener(
  (message: ExtensionRuntimeMessage, sender, sendResponse) => {
    if (!message || typeof message !== 'object') {
      return false;
    }

    if (message.type === 'GET_ACTIVE_TAB') {
      void buildActiveTabInfo()
        .then((info) => sendResponse(info))
        .catch(() =>
          sendResponse({
            tabId: null,
            url: '',
            domain: '',
            title: '',
            injectable: false
          } satisfies ActiveTabInfo)
        );
      return true;
    }

    if (message.type === 'OPEN_OPTIONS_PAGE') {
      const targetTab = message.tab?.trim();
      if (targetTab && chrome.tabs?.create && chrome.runtime?.getURL) {
        chrome.tabs
          .create({
            url: chrome.runtime.getURL(`options.html?tab=${encodeURIComponent(targetTab)}`),
            active: true
          })
          .catch(() => {});
      } else {
        chrome.runtime.openOptionsPage().catch(() => {});
      }
      sendResponse({ ok: true });
      return false;
    }

    if (
      message.type === 'VISUAL_INDICATOR_START' ||
      message.type === 'VISUAL_INDICATOR_STOP' ||
      message.type === 'VISUAL_INDICATOR_STATE' ||
      message.type === 'CURSOR_DEMO_STEP' ||
      message.type === 'VISUAL_CAPTURE_HIDE' ||
      message.type === 'VISUAL_CAPTURE_RESTORE'
    ) {
      void forwardToTargetTab(message.tabId, message);
      return false;
    }

    if (message.type === 'USER_STOP_AGENT') {
      toolRegistry.abortAll();
      const tabId = sender.tab?.id ?? message.tabId;
      if (sender.tab?.id) {
        chrome.runtime
          .sendMessage({ type: 'USER_STOP_AGENT', tabId })
          .catch(() => {});
      }
      void forwardToTargetTab(tabId, { type: 'VISUAL_INDICATOR_STOP', tabId });
      return false;
    }

    if (message.type === 'OFFSCREEN_PING') {
      offscreenManager.recordHeartbeat(message.timestamp);
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'ENGINE_LIST_TOOLS') {
      const builtInTools = toolRegistry.listToolDefinitions();
      if (!nativeBridgeClient.isConnected()) {
        sendResponse({ ok: true, tools: builtInTools });
        return false;
      }
      void nativeBridgeClient
        .getCachedExternalToolsAsDefinitions()
        .then((externalTools) =>
          sendResponse({
            ok: true,
            tools: [...builtInTools, ...externalTools]
          })
        )
        .catch(() => sendResponse({ ok: true, tools: builtInTools }));
      return true;
    }

    if (message.type === 'ENGINE_GET_STATUS') {
      void offscreenManager
        .ensureOffscreenDocument()
        .then(() => sendResponse(buildEngineStatus()))
        .catch(() => sendResponse(buildEngineStatus()));
      return true;
    }

    if (message.type === 'ENGINE_DETACH_ALL') {
      void cdpManager
        .detachAll()
        .then(() => sendResponse({ ok: true }))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err)
          })
        );
      return true;
    }

    if (message.type === 'ENGINE_EXECUTE_TOOL') {
      void offscreenManager.ensureOffscreenDocument();
      const toolName = String(message.request?.toolName ?? '');
      if (toolName.startsWith('mcp__')) {
        void nativeBridgeClient
          .executeNamespacedMcpTool(message.request)
          .then((result) => sendResponse(result))
          .catch((err) =>
            sendResponse({
              ok: false,
              toolName: message.request?.toolName ?? 'computer',
              durationMs: 0,
              errorCode: 'UNKNOWN',
              error: err instanceof Error ? err.message : String(err)
            })
          );
        return true;
      }
      void toolRegistry
        .executeTool(message.request)
        .then((result) => sendResponse(result))
        .catch((err) =>
          sendResponse({
            ok: false,
            toolName: message.request?.toolName ?? 'computer',
            durationMs: 0,
            errorCode: 'UNKNOWN',
            error: err instanceof Error ? err.message : String(err)
          })
        );
      return true;
    }

    if (message.type === 'BRIDGE_GET_STATUS') {
      ensureBridgeConnectOnce();
      sendResponse(nativeBridgeClient.getRuntimeState());
      return false;
    }

    if (message.type === 'BRIDGE_RECONNECT') {
      bridgeConnectAttempted = true;
      void nativeBridgeClient
        .reconnect()
        .then((state) => sendResponse(state))
        .catch(() => sendResponse(nativeBridgeClient.getRuntimeState()));
      return true;
    }

    if (message.type === 'BRIDGE_UPDATE_CONFIG') {
      ensureBridgeConnectOnce();
      const ok = nativeBridgeClient.updateConfig(
        message.wsPort,
        message.localServerEnabled
      );
      sendResponse({ ok });
      return false;
    }

    if (message.type === 'BRIDGE_GET_PAIRING_INFO') {
      sendResponse({
        ok: true,
        pairing: nativeBridgeClient.getPairingInfo(message.requestId)
      });
      return false;
    }

    if (message.type === 'BRIDGE_PAIRING_DECISION') {
      const ok = nativeBridgeClient.resolvePairingDecision(
        message.requestId,
        message.approved
      );
      sendResponse(
        ok
          ? { ok: true }
          : { ok: false, error: '未连接到本地桥接宿主或配对请求已失效' }
      );
      return false;
    }

    if (message.type === 'BRIDGE_REVOKE_CLIENT') {
      const ok = nativeBridgeClient.revokeClient(message.clientId);
      sendResponse({ ok });
      return false;
    }

    if (message.type === 'BRIDGE_CLI_PING') {
      bridgeConnectAttempted = true;
      void nativeBridgeClient
        .pingCli()
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            type: 'CLI_PING_RESULT',
            requestId: '',
            installed: false,
            latencyMs: 0,
            error: err instanceof Error ? err.message : String(err)
          })
        );
      return true;
    }

    if (message.type === 'BRIDGE_EXTERNAL_MCP_PING') {
      bridgeConnectAttempted = true;
      void nativeBridgeClient
        .pingExternalMcp(message.server)
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            type: 'EXTERNAL_MCP_PING_RESULT',
            requestId: '',
            ok: false,
            latencyMs: 0,
            toolCount: 0,
            error: err instanceof Error ? err.message : String(err)
          })
        );
      return true;
    }

    if (message.type === 'BRIDGE_EXTERNAL_MCP_LIST_TOOLS') {
      bridgeConnectAttempted = true;
      void nativeBridgeClient
        .listExternalMcpTools(message.servers)
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            type: 'EXTERNAL_MCP_TOOLS_RESULT',
            requestId: '',
            ok: false,
            tools: [],
            errors: {
              bridge: err instanceof Error ? err.message : String(err)
            }
          })
        );
      return true;
    }

    if (message.type === 'BRIDGE_EXTERNAL_MCP_CALL_TOOL') {
      bridgeConnectAttempted = true;
      void nativeBridgeClient
        .callExternalMcpTool(message.server, message.toolName, message.args)
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            type: 'EXTERNAL_MCP_CALL_RESULT',
            requestId: '',
            ok: false,
            error: err instanceof Error ? err.message : String(err)
          })
        );
      return true;
    }

    return false;
  }
);
