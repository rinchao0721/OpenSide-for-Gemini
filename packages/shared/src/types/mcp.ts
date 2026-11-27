// MCP 传输协议类型
export type McpTransport = 'stdio' | 'sse' | 'streamable-http';

// 外部 MCP 服务器配置条目
export interface McpServerEntry {
  id: string;
  name: string;
  enabled: boolean;
  transport: McpTransport;
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  toolCount?: number;
  status: 'connected' | 'disconnected' | 'error';
  lastCheckedMs?: number;
}

// 标准 Cline/Claude 兼容的 mcpServers JSON 结构
export interface McpServersJson {
  mcpServers: Record<
    string,
    {
      command?: string;
      args?: string[];
      url?: string;
      transport?: McpTransport;
      env?: Record<string, string>;
      disabled?: boolean;
    }
  >;
}

// Chrome 对外暴露 MCP 桥接运行状态
export interface McpBridgeStatus {
  localServerEnabled: boolean;
  nativeMessagingReady: boolean;
  wsPort: number;
  connectedClients: string[];
}
