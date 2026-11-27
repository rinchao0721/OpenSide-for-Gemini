import path from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import {
  BRIDGE_DEFAULT_WS_PORT,
  type BridgeRuntimeState,
  type BridgeToHostMessage,
  type HostToBridgeMessage
} from '@gemini-chrome/shared';
import { ExternalMcpManager } from './externalMcpManager';
import { detectGeminiCli, GeminiCliRunner } from './geminiCliRunner';
import {
  BridgeChunkAssembler,
  encodeNativeFrame,
  NativeMessageReader,
  splitIntoBridgeFrames
} from './nativeMessaging';
import { WsBridgeServer } from './wsBridgeServer';

const HOST_VERSION = '0.1.0';

export interface StartNativeHostOptions {
  stdin?: Readable;
  stdout?: Writable;
  defaultWsPort?: number;
  registerProcessSignals?: boolean;
}

export interface NativeHostController {
  getState: () => BridgeRuntimeState;
  stop: () => Promise<void>;
}

// 启动 Chrome Native Messaging 宿主，串联 WS 桥、本地 Gemini CLI 与外部 MCP 管理器
export function startNativeHost(
  options: StartNativeHostOptions = {}
): NativeHostController {
  const stdin = options.stdin ?? process.stdin;
  const stdout = options.stdout ?? process.stdout;

  let cliInstalled = false;
  let cliVersion: string | undefined;
  let lastError: string | undefined;
  let stopped = false;

  const chunkAssembler = new BridgeChunkAssembler();
  const cliRunner = new GeminiCliRunner();
  const mcpManager = new ExternalMcpManager();

  const sendMessage = (message: HostToBridgeMessage) => {
    if (stopped) {
      return;
    }
    try {
      const frames = splitIntoBridgeFrames(message);
      for (const frame of frames) {
        stdout.write(encodeNativeFrame(frame));
      }
    } catch (err) {
      console.error('[gemini-chrome-host] 发送 Native Messaging 帧失败:', err);
    }
  };

  let wsServer: WsBridgeServer;

  const getState = (): BridgeRuntimeState => ({
    nativeMessagingReady: !stopped,
    hostVersion: HOST_VERSION,
    wsListening: wsServer.isListening,
    wsPort: wsServer.port,
    connectedClients: wsServer.getConnectedClients(),
    pendingPairings: wsServer.getPendingPairings(),
    cliInstalled,
    cliVersion,
    lastError
  });

  const broadcastState = () => {
    sendMessage({
      type: 'BRIDGE_STATE_EVENT',
      state: getState()
    });
  };

  wsServer = new WsBridgeServer({
    port: options.defaultWsPort ?? BRIDGE_DEFAULT_WS_PORT,
    callbacks: {
      onPairingRequest: (pairing) => {
        sendMessage({
          type: 'BRIDGE_PAIRING_REQUEST',
          pairing
        });
      },
      onToolListRequest: (requestId) => {
        sendMessage({
          type: 'BRIDGE_TOOL_LIST_REQUEST',
          requestId
        });
      },
      onToolCallRequest: (payload) => {
        sendMessage({
          type: 'BRIDGE_TOOL_CALL_REQUEST',
          requestId: payload.requestId,
          clientId: payload.clientId,
          clientName: payload.clientName,
          toolName: payload.toolName,
          args: payload.args
        });
      },
      onStateChange: () => {
        broadcastState();
      },
      onError: (err) => {
        lastError = err.message;
        console.error('[gemini-chrome-host] WS 服务异常:', err);
        broadcastState();
      }
    }
  });

  const refreshCliStatus = async () => {
    const info = await detectGeminiCli();
    cliInstalled = info.installed;
    cliVersion = info.version;
    return info;
  };

  const handleBridgeMessage = async (raw: unknown) => {
    const assembled = chunkAssembler.process(raw);
    if (assembled === null) {
      return;
    }

    if (!assembled || typeof assembled !== 'object' || Array.isArray(assembled)) {
      return;
    }

    const msg = assembled as BridgeToHostMessage;

    switch (msg.type) {
      case 'BRIDGE_HELLO': {
        await refreshCliStatus();
        broadcastState();
        break;
      }
      case 'BRIDGE_CONFIGURE': {
        try {
          lastError = undefined;
          await wsServer.reconfigure(msg.wsPort, msg.localServerEnabled);
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
        }
        broadcastState();
        break;
      }
      case 'BRIDGE_GET_STATE': {
        broadcastState();
        break;
      }
      case 'BRIDGE_PAIRING_DECISION': {
        wsServer.resolvePairing(msg.requestId, msg.approved);
        break;
      }
      case 'BRIDGE_REVOKE_CLIENT': {
        wsServer.revokeClient(msg.clientId);
        break;
      }
      case 'BRIDGE_TOOL_LIST_RESPONSE': {
        wsServer.resolveToolList(msg.requestId, msg.tools, msg.error);
        break;
      }
      case 'BRIDGE_TOOL_CALL_RESPONSE': {
        wsServer.resolveToolCall(msg.requestId, msg.result, msg.error);
        break;
      }
      case 'CLI_PING': {
        const result = await refreshCliStatus();
        sendMessage({
          type: 'CLI_PING_RESULT',
          requestId: msg.requestId,
          installed: result.installed,
          version: result.version,
          cliPath: result.cliPath,
          latencyMs: result.latencyMs,
          error: result.error
        });
        broadcastState();
        break;
      }
      case 'CLI_RUN_START': {
        void cliRunner.startRun(
          {
            runId: msg.runId,
            modelId: msg.modelId,
            prompt: msg.prompt,
            systemPrompt: msg.systemPrompt,
            cwd: msg.cwd
          },
          (event) => {
            sendMessage({
              type: 'CLI_STREAM_EVENT',
              event
            });
          }
        );
        break;
      }
      case 'CLI_RUN_ABORT': {
        cliRunner.abortRun(msg.runId);
        break;
      }
      case 'EXTERNAL_MCP_PING': {
        const result = await mcpManager.pingServer(msg.server);
        sendMessage({
          type: 'EXTERNAL_MCP_PING_RESULT',
          requestId: msg.requestId,
          ok: result.ok,
          latencyMs: result.latencyMs,
          toolCount: result.toolCount,
          toolNames: result.toolNames,
          error: result.error
        });
        break;
      }
      case 'EXTERNAL_MCP_LIST_TOOLS': {
        const result = await mcpManager.listTools(msg.servers);
        sendMessage({
          type: 'EXTERNAL_MCP_TOOLS_RESULT',
          requestId: msg.requestId,
          ok: result.ok,
          tools: result.tools,
          errors: result.errors
        });
        break;
      }
      case 'EXTERNAL_MCP_CALL_TOOL': {
        const result = await mcpManager.callTool(
          msg.server,
          msg.toolName,
          msg.args
        );
        sendMessage({
          type: 'EXTERNAL_MCP_CALL_RESULT',
          requestId: msg.requestId,
          ok: result.ok,
          text: result.text,
          imageBase64: result.imageBase64,
          imageMimeType: result.imageMimeType,
          error: result.error
        });
        break;
      }
      default: {
        console.error('[gemini-chrome-host] 收到未识别消息类型:', msg);
      }
    }
  };

  const reader = new NativeMessageReader({
    onMessage: (message) => {
      void handleBridgeMessage(message).catch((err) => {
        console.error('[gemini-chrome-host] 处理指令失败:', err);
      });
    },
    onError: (err) => {
      lastError = err.message;
      console.error('[gemini-chrome-host] 解码输入帧失败:', err);
    }
  });

  const stop = async () => {
    if (stopped) {
      return;
    }
    stopped = true;
    stdin.off('data', onStdinData);
    stdin.off('end', onStdinEnd);
    stdin.off('close', onStdinEnd);
    cliRunner.abortAll();
    chunkAssembler.clear();
    await Promise.all([wsServer.stop(), mcpManager.closeAll()]);
  };

  const onStdinData = (chunk: Buffer) => {
    reader.feed(chunk);
  };

  const onStdinEnd = () => {
    void stop();
  };

  stdin.on('data', onStdinData);
  stdin.on('end', onStdinEnd);
  stdin.on('close', onStdinEnd);

  if (options.registerProcessSignals !== false) {
    const onSignal = () => {
      void stop().finally(() => process.exit(0));
    };
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);
  }

  return {
    getState,
    stop
  };
}

function isMainModule(): boolean {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  startNativeHost();
}
