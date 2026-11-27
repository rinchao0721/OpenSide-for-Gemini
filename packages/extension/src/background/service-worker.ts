import {
  BRIDGE_CLI_PORT_NAME,
  type ActiveTabInfo,
  type BridgeCliPortRequest,
  type BridgeCliPortResponse,
  type EngineRuntimeStatus,
  type ExtensionRuntimeMessage
} from '@gemini-chrome/shared';
import { cdpManager } from '../engine/cdpManager';
import { gifRecorder } from '../engine/gifRecorder';
import { offscreenManager } from '../engine/offscreenManager';
import {
  extractDomain,
  isRestrictedBrowserUrl,
  loadSecurityAndProfile,
  SETTINGS_STORAGE_KEY
} from '../engine/securityGuard';
import type { SecurityConfig } from '@gemini-chrome/shared';
import { formatTabGroupTitle, tabGroupManager } from '../engine/tabGroupManager';
import { toolRegistry } from '../engine/toolRegistry';
import { registerLocalCliBridgeAdapter } from '../llm/providers/geminiCliProvider';
import { getT, initBackgroundLocale } from '../i18n/runtimeLocale';
import { authorizeRuntimeMessage } from './messageSecurity';
import {
  MCP_PERMISSION_NOTIFICATION_PREFIX,
  nativeBridgeClient
} from './nativeBridgeClient';
import { schedulerManager } from './schedulerManager';
import { SidePanelScope } from './sidePanelScope';
import { attachSidepanelLifecyclePort, createDefaultLifecycleDeps, trackSessionTabForLifecycle } from './sidepanelLifecycle';
import { workflowRecorderManager } from './workflowRecorderManager';

function isInjectableUrl(url?: string, security?: SecurityConfig): boolean {
  if (!url) return false;
  return !isRestrictedBrowserUrl(url, security);
}

async function queryActiveTab(windowId?: number): Promise<chrome.tabs.Tab | null> {
  try {
    const [tab] = await chrome.tabs.query(
      typeof windowId === 'number'
        ? { active: true, windowId }
        : { active: true, lastFocusedWindow: true }
    );
    return tab ?? null;
  } catch {
    return null;
  }
}

async function buildActiveTabInfo(windowId?: number): Promise<ActiveTabInfo> {
  const [tab, { security }] = await Promise.all([
    queryActiveTab(windowId),
    loadSecurityAndProfile()
  ]);
  const groupState = await tabGroupManager.resolveTabGroupState(tab);
  const url = tab?.url ?? '';
  return {
    tabId: tab?.id ?? null,
    url,
    domain: extractDomain(url),
    title: tab?.title ?? '',
    injectable: isInjectableUrl(url, security),
    windowId: tab?.windowId,
    groupId: groupState.groupId,
    isExtensionGroup: groupState.isExtensionGroup,
    boundSessionId: groupState.boundSessionId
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

    const { security } = await loadSecurityAndProfile();
    if (!tab?.id || !isInjectableUrl(tab.url, security)) {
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
  void nativeBridgeClient.syncPermissionAndConnect(true);
}

function initBackgroundEngine(): void {
  cdpManager.init();
  void offscreenManager.ensureOffscreenDocument();
  bridgeConnectAttempted = true;
  void nativeBridgeClient.syncPermissionAndConnect(true);
  void schedulerManager.syncAllAlarms();
}

const sidePanelScope = new SidePanelScope({
  sidePanel: typeof chrome !== 'undefined' ? chrome.sidePanel : undefined,
  isExtensionGroup: (groupId) => tabGroupManager.isExtensionGroupLoaded(groupId),
  queryAllTabs: () => chrome.tabs.query({})
});
tabGroupManager.setTabGroupedListener((tabId) => sidePanelScope.markTabGrouped(tabId));
// Service Worker 每次唤醒都重放一次，保证全局禁用与按标签启用状态一致
void sidePanelScope.init();

// 注册 Service Worker 本地 CLI 直连适配器，支持定时任务后台免 Port 运行 local-gemini-cli
void initBackgroundLocale({ mirror: true });
registerLocalCliBridgeAdapter({
  startCliRun: (req, onEvent) => {
    ensureBridgeConnectOnce();
    nativeBridgeClient.startCliRun(req, onEvent);
  },
  abortCliRun: (runId) => {
    nativeBridgeClient.abortCliRun(runId);
  },
  pingCli: () => {
    ensureBridgeConnectOnce();
    return nativeBridgeClient.pingCli();
  }
});

// 顶层同步注册调试器、可选权限变更、定时闹钟与系统通知监听，确保 MV3 冷启动唤醒首拍即捕获事件
cdpManager.init();

chrome.permissions?.onAdded?.addListener((permissions) => {
  if (permissions.permissions?.includes('nativeMessaging')) {
    bridgeConnectAttempted = true;
    void nativeBridgeClient.syncPermissionAndConnect(true);
  }
});

chrome.permissions?.onRemoved?.addListener((permissions) => {
  if (permissions.permissions?.includes('nativeMessaging')) {
    void nativeBridgeClient.syncPermissionAndConnect(false);
  }
});

chrome.alarms?.onAlarm?.addListener((alarm) => {
  void schedulerManager.handleAlarm(alarm);
});

chrome.notifications?.onClicked?.addListener((notificationId) => {
  if (notificationId.startsWith(MCP_PERMISSION_NOTIFICATION_PREFIX)) {
    void nativeBridgeClient.handleNotificationClicked(notificationId);
    return;
  }
  void schedulerManager.handleNotificationClicked(notificationId);
});

chrome.notifications?.onButtonClicked?.addListener(
  (notificationId, buttonIndex) => {
    nativeBridgeClient.handleNotificationButtonClicked(notificationId, buttonIndex);
  }
);

chrome.runtime.onInstalled.addListener(() => {
  void sidePanelScope.init();
  initBackgroundEngine();
});

chrome.action?.onClicked?.addListener((tab) => {
  if (typeof tab.id !== 'number') return;
  sidePanelScope.openForUserGesture(tab.id);
  if (typeof tab.windowId === 'number') {
    chrome.runtime
      .sendMessage({ type: 'SIDEPANEL_TRIGGERED', windowId: tab.windowId })
      .catch(() => {});
  }
});

chrome.runtime.onStartup?.addListener(() => {
  initBackgroundEngine();
});

chrome.tabs?.onRemoved?.addListener((tabId) => {
  cdpManager.cleanupTab(tabId);
  sidePanelScope.forgetTab(tabId);
});

chrome.tabs?.onCreated?.addListener((tab) => {
  if (typeof tab.id === 'number') {
    void sidePanelScope.syncTab(tab.id, tab.groupId);
  }
});

chrome.tabs?.onUpdated?.addListener((tabId, changeInfo, tab) => {
  void workflowRecorderManager.handleTabUpdated(tabId, changeInfo, tab);
  if (changeInfo.groupId !== undefined) {
    void sidePanelScope.syncTab(tabId, changeInfo.groupId);
  }
});

chrome.tabGroups?.onRemoved?.addListener((group) => {
  const removedSessionId = tabGroupManager.handleGroupRemoved(group.id);
  if (removedSessionId) {
    toolRegistry.abortSession(removedSessionId);
  }
  chrome.runtime
    .sendMessage({
      type: 'TAB_GROUP_REMOVED_EVENT',
      groupId: group.id,
      sessionId: removedSessionId
    })
    .catch(() => {});
});

chrome.storage?.onChanged?.addListener((changes, areaName) => {
  if (areaName !== 'local' || !changes[SETTINGS_STORAGE_KEY]?.newValue) return;
  const snapshot = changes[SETTINGS_STORAGE_KEY].newValue as {
    providers?: Parameters<typeof formatTabGroupTitle>[0];
    profiles?: Array<Parameters<typeof formatTabGroupTitle>[1] & { id?: string }>;
    activeProfileId?: string;
  };
  if (snapshot.providers && Array.isArray(snapshot.profiles)) {
    const activeProfile =
      snapshot.profiles.find((p) => p.id === snapshot.activeProfileId) ??
      snapshot.profiles[0];
    const nextTitle = formatTabGroupTitle(snapshot.providers, activeProfile);
    void tabGroupManager.updateAllGroupTitles(nextTitle);
  }
});

const sidepanelLifecycleDeps = createDefaultLifecycleDeps((tabId) =>
  forwardToTargetTab(tabId, { type: 'VISUAL_INDICATOR_STOP', tabId })
);

chrome.runtime.onConnect?.addListener((port) => {
  if (attachSidepanelLifecyclePort(port, sidepanelLifecycleDeps)) {
    return;
  }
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
          systemPrompt: msg.systemPrompt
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

chrome.commands?.onCommand.addListener((command, commandTab) => {
  if (command === 'toggle-side-panel') {
    // 快捷键回调自带标签页，直接同步打开以保留用户手势
    if (typeof commandTab?.id === 'number') {
      sidePanelScope.openForUserGesture(commandTab.id);
      if (typeof commandTab.windowId === 'number') {
        chrome.runtime
          .sendMessage({ type: 'SIDEPANEL_TRIGGERED', windowId: commandTab.windowId })
          .catch(() => {});
      }
      return;
    }
    void (async () => {
      const tab = await queryActiveTab();
      if (typeof tab?.id === 'number') {
        sidePanelScope.openForUserGesture(tab.id);
        chrome.runtime
          .sendMessage({ type: 'SIDEPANEL_TRIGGERED', windowId: tab.windowId })
          .catch(() => {});
      }
    })();
    return;
  }

  if (command === 'stop-agent') {
    toolRegistry.abortAll();
    schedulerManager.abortAllRuns();
    if (workflowRecorderManager.getState().recording) {
      void workflowRecorderManager.stopRecording();
    }
    void forwardToTargetTab(undefined, { type: 'VISUAL_INDICATOR_STOP' });
    chrome.runtime.sendMessage({ type: 'USER_STOP_AGENT' }).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener(
  (message: ExtensionRuntimeMessage, sender, sendResponse) => {
    if (!message || typeof message !== 'object') {
      return false;
    }

    const auth = authorizeRuntimeMessage(sender, message.type, chrome.runtime?.id);
    if (!auth.allowed) {
      sendResponse({ ok: false, error: getT()('runtime.background.invalidSender') });
      return false;
    }

    if (message.type === 'GET_ACTIVE_TAB') {
      void buildActiveTabInfo(
        typeof message.windowId === 'number' ? message.windowId : undefined
      )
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
      schedulerManager.abortAllRuns();
      if (workflowRecorderManager.getState().recording) {
        void workflowRecorderManager.stopRecording();
      }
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
        .then((result) => {
          if (message.request?.sessionId && typeof result.tabId === 'number') {
            trackSessionTabForLifecycle(message.request.sessionId, result.tabId);
          }
          sendResponse(result);
        })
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

    if (message.type === 'WORKFLOW_RECORD_START') {
      void workflowRecorderManager
        .startRecording(message.tabId)
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err)
          })
        );
      return true;
    }

    if (message.type === 'WORKFLOW_RECORD_STOP') {
      void workflowRecorderManager
        .stopRecording()
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            ok: false,
            steps: [],
            compiledPrompt: '',
            suggestedTitle: '',
            suggestedCommand: '/workflow',
            error: err instanceof Error ? err.message : String(err)
          })
        );
      return true;
    }

    if (message.type === 'WORKFLOW_RECORD_GET_STATUS') {
      sendResponse({
        ok: true,
        state: workflowRecorderManager.getState()
      });
      return false;
    }

    if (message.type === 'WORKFLOW_RECORD_STEP_CAPTURED') {
      workflowRecorderManager.recordStep(message.step, sender.tab?.id);
      return false;
    }

    if (message.type === 'GIF_EXPORT_OPEN') {
      void gifRecorder
        .exportGif(message.sessionId)
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err)
          })
        );
      return true;
    }

    if (message.type === 'SCHEDULED_TASKS_SYNC') {
      void schedulerManager
        .syncAllAlarms()
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err)
          })
        );
      return true;
    }

    if (message.type === 'SCHEDULED_TASK_RUN_NOW') {
      void schedulerManager
        .runTaskById(message.taskId)
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err)
          })
        );
      return true;
    }

    if (message.type === 'TEST_NOTIFICATION_SOUND') {
      void schedulerManager
        .playNotificationSound(message.tone)
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err)
          })
        );
      return true;
    }

    if (message.type === 'BRIDGE_GET_STATUS') {
      bridgeConnectAttempted = true;
      void nativeBridgeClient
        .syncPermissionAndConnect(true)
        .then((state) => sendResponse(state))
        .catch(() => sendResponse(nativeBridgeClient.getRuntimeState()));
      return true;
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
      const pairing = nativeBridgeClient.getPairingInfo(message.requestId);
      // 配对码只能由用户从客户端终端手动转录，绝不下发给页面
      sendResponse({
        ok: true,
        pairing: pairing ? { ...pairing, pairCode: '' } : null
      });
      return false;
    }

    if (message.type === 'BRIDGE_PAIRING_DECISION') {
      const ok = nativeBridgeClient.resolvePairingDecision(
        message.requestId,
        message.approved,
        message.pairCode
      );
      if (ok) {
        sendResponse({ ok: true });
      } else if (
        nativeBridgeClient.wasPairingRejectedForAttempts(message.requestId)
      ) {
        sendResponse({
          ok: false,
          locked: true,
          error: getT()('runtime.background.pairingLocked')
        });
      } else {
        sendResponse({
          ok: false,
          error: message.approved
            ? getT()('runtime.background.pairingCodeInvalid')
            : getT()('runtime.background.pairingHostDisconnected')
        });
      }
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

    if (message.type === 'MCP_PERMISSION_DECISION') {
      const handled = nativeBridgeClient.resolveMcpPermissionDecision(
        message.requestId,
        message.decision
      );
      sendResponse({ ok: handled });
      return false;
    }

    if (message.type === 'GET_PENDING_MCP_PERMISSIONS') {
      sendResponse({
        ok: true,
        items: nativeBridgeClient.getPendingMcpPermissions()
      });
      return false;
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

    if (message.type === 'TAB_GROUP_ENSURE_FOR_ACTIVE_TAB') {
      void (async () => {
        const targetTabId =
          typeof message.tabId === 'number'
            ? message.tabId
            : (await queryActiveTab())?.id;
        if (typeof targetTabId !== 'number') {
          sendResponse({ ok: false, error: getT()('runtime.background.noActiveTab') });
          return;
        }
        const result = await tabGroupManager.ensureGroupForActiveTab(
          message.sessionId,
          targetTabId,
          message.title
        );
        sendResponse({ ok: true, ...result, tabId: targetTabId });
      })().catch((err) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err)
        })
      );
      return true;
    }

    if (message.type === 'TAB_GROUP_UPDATE_TITLES') {
      void tabGroupManager
        .updateAllGroupTitles(message.title)
        .then(() => sendResponse({ ok: true }))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err)
          })
        );
      return true;
    }

    return false;
  }
);
