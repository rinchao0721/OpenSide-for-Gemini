import { describe, expect, it, vi } from 'vitest';
import {
  BRIDGE_CHUNK_THRESHOLD_BYTES,
  type BridgeChunkFrame,
  type BridgePairingRequest,
  type CliStreamChunkEvent,
  type HostToBridgeMessage
} from '@gemini-chrome/shared';
import {
  BridgeChunkAssembler,
  NativeBridgeClient,
  splitIntoBridgeFrames
} from '../nativeBridgeClient';

interface MockNativePort {
  port: chrome.runtime.Port;
  postedMessages: unknown[];
  emitFromHost: (msg: unknown) => void;
  triggerDisconnect: () => void;
}

function createMockNativePort(): MockNativePort {
  const messageListeners: Array<(msg: unknown) => void> = [];
  const disconnectListeners: Array<() => void> = [];
  const postedMessages: unknown[] = [];

  const port = {
    name: 'com.gemini_chrome.browser_bridge',
    postMessage: vi.fn((msg: unknown) => {
      postedMessages.push(msg);
    }),
    disconnect: vi.fn(() => {
      for (const listener of [...disconnectListeners]) {
        listener();
      }
    }),
    onMessage: {
      addListener: vi.fn((fn: (msg: unknown) => void) => {
        messageListeners.push(fn);
      })
    },
    onDisconnect: {
      addListener: vi.fn((fn: () => void) => {
        disconnectListeners.push(fn);
      })
    }
  } as unknown as chrome.runtime.Port;

  return {
    port,
    postedMessages,
    emitFromHost: (msg: unknown) => {
      for (const listener of [...messageListeners]) {
        listener(msg);
      }
    },
    triggerDisconnect: () => {
      for (const listener of [...disconnectListeners]) {
        listener();
      }
    }
  };
}

describe('nativeBridgeClient', () => {
  it('超过 700 KiB 大载荷自动拆分为 BridgeChunkFrame，且入站分片完整重组还原', () => {
    const hugeText = 'A'.repeat(BRIDGE_CHUNK_THRESHOLD_BYTES + 120_000);
    const largeMessage: HostToBridgeMessage = {
      type: 'EXTERNAL_MCP_CALL_RESULT',
      requestId: 'req-big-1',
      ok: true,
      text: hugeText
    };

    const frames = splitIntoBridgeFrames(largeMessage);
    expect(frames.length).toBeGreaterThan(1);
    for (let i = 0; i < frames.length; i++) {
      const frame = frames[i] as BridgeChunkFrame;
      expect(frame.kind).toBe('bridge_chunk');
      expect(frame.index).toBe(i);
      expect(frame.total).toBe(frames.length);
    }

    const assembler = new BridgeChunkAssembler();
    let restored: unknown = null;
    // 乱序投递验证重组稳定性
    for (let i = frames.length - 1; i >= 0; i--) {
      restored = assembler.process(frames[i]);
      if (i > 0) {
        expect(restored).toBeNull();
      }
    }
    expect(restored).toEqual(largeMessage);
    expect(assembler.pendingGroupCount).toBe(0);
  });

  it('代理执行 BRIDGE_TOOL_CALL_REQUEST 并将大截图分片或完整回传 BRIDGE_TOOL_CALL_RESPONSE', async () => {
    const mockPort = createMockNativePort();
    const executeTool = vi.fn(async () => ({
      ok: true,
      toolName: 'computer' as const,
      durationMs: 18,
      text: '截图完成',
      imageBase64: 'B'.repeat(BRIDGE_CHUNK_THRESHOLD_BYTES + 50_000),
      imageMimeType: 'image/png' as const
    }));

    const client = new NativeBridgeClient({
      connectNative: () => mockPort.port,
      loadBridgeSettings: async () => ({ wsPort: 39412, localServerEnabled: true }),
      executeTool,
      onBroadcastRuntimeMessage: () => {},
      openPairingTab: async () => {}
    });

    expect(client.getRuntimeState().nativeMessagingReady).toBe(false);
    expect(client.connect()).toBe(true);

    // 宿主发来工具调用请求
    mockPort.emitFromHost({
      type: 'BRIDGE_TOOL_CALL_REQUEST',
      requestId: 'call-req-1',
      clientId: 'client-1',
      clientName: 'Antigravity',
      toolName: 'computer',
      args: { action: 'screenshot' }
    } satisfies HostToBridgeMessage);

    await vi.waitFor(() => {
      const chunkFrames = mockPort.postedMessages.filter(
        (m) => (m as BridgeChunkFrame)?.kind === 'bridge_chunk'
      );
      expect(chunkFrames.length).toBeGreaterThan(1);
    });

    expect(executeTool).toHaveBeenCalledWith({
      toolName: 'computer',
      input: { action: 'screenshot' },
      sessionId: 'mcp-client-1'
    });

    // 重组扩展发出的分片，验证内容为完整的 BRIDGE_TOOL_CALL_RESPONSE
    const assembler = new BridgeChunkAssembler();
    let reassembled: unknown = null;
    for (const msg of mockPort.postedMessages) {
      if ((msg as BridgeChunkFrame)?.kind === 'bridge_chunk') {
        reassembled = assembler.process(msg);
      }
    }
    expect(reassembled).toMatchObject({
      type: 'BRIDGE_TOOL_CALL_RESPONSE',
      requestId: 'call-req-1',
      result: {
        ok: true,
        toolName: 'computer',
        text: '截图完成'
      }
    });
  });

  it('缓存 BRIDGE_PAIRING_REQUEST 并提交审批决策，且正确处理 CLI_PING 超时与宿主断连', async () => {
    const mockPort = createMockNativePort();
    const openPairingTab = vi.fn(async () => {});
    const broadcasts: unknown[] = [];

    const client = new NativeBridgeClient({
      connectNative: () => mockPort.port,
      loadBridgeSettings: async () => ({ wsPort: 39412, localServerEnabled: true }),
      openPairingTab,
      onBroadcastRuntimeMessage: (m) => broadcasts.push(m),
      rpcTimeoutMs: 40,
      maxReconnectAttempts: 0
    });

    client.connect();

    const pairing: BridgePairingRequest = {
      requestId: 'pair-1',
      clientName: 'Gemini CLI',
      pairCode: 'GMC-4829',
      origin: 'stdio://local',
      createdAt: Date.now()
    };

    mockPort.emitFromHost({
      type: 'BRIDGE_PAIRING_REQUEST',
      pairing
    } satisfies HostToBridgeMessage);

    expect(openPairingTab).toHaveBeenCalledWith(pairing);
    expect(client.getPairingInfo('pair-1')).toEqual(pairing);
    expect(client.getPairingInfo()).toEqual(pairing);

    const resolved = client.resolvePairingDecision('pair-1', true);
    expect(resolved).toBe(true);
    expect(client.getPairingInfo('pair-1')).toBeNull();
    expect(mockPort.postedMessages).toContainEqual({
      type: 'BRIDGE_PAIRING_DECISION',
      requestId: 'pair-1',
      approved: true
    });

    // 测试 CLI_PING 超时
    await expect(client.pingCli()).rejects.toThrow('超时');

    // 测试活动中的 CLI 运行在宿主断连时收到 error 事件，不永久挂起
    const cliEvents: CliStreamChunkEvent[] = [];
    client.startCliRun(
      { runId: 'run-dc-1', modelId: 'gemini-3.5-flash', prompt: 'hi' },
      (ev) => cliEvents.push(ev)
    );
    mockPort.triggerDisconnect();

    expect(cliEvents).toHaveLength(1);
    expect(cliEvents[0].kind).toBe('error');
    expect(client.getRuntimeState().nativeMessagingReady).toBe(false);
    expect(client.getRuntimeState().wsListening).toBe(false);
    expect(broadcasts.length).toBeGreaterThan(0);
  });
});
