import type { McpBridgeStatus } from '@gemini-chrome/shared';

// 阶段 4 将在此实现 Chrome Native Messaging 宿主与本地 MCP Server/Client 双向桥接
export const BRIDGE_HOST_NAME = 'com.gemini_chrome.browser_bridge';

export function getInitialBridgeInfo(port = 39412): McpBridgeStatus {
  return {
    localServerEnabled: false,
    nativeMessagingReady: false,
    wsPort: port,
    connectedClients: []
  };
}
