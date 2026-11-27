import { BRIDGE_DEFAULT_WS_PORT, BRIDGE_HOST_NAME, type McpBridgeStatus } from '@gemini-chrome/shared';

export { BRIDGE_HOST_NAME };
export * from './nativeMessaging';
export * from './wsBridgeServer';
export * from './geminiCliRunner';
export * from './externalMcpManager';
export * from './host';
export * from './install-host';

export function getInitialBridgeInfo(port = BRIDGE_DEFAULT_WS_PORT): McpBridgeStatus {
  return {
    localServerEnabled: false,
    nativeMessagingReady: false,
    wsPort: port,
    connectedClients: []
  };
}
