import { describe, expect, it, vi } from 'vitest';
import { getT } from '../../i18n';
import {
  BRIDGE_CHUNK_THRESHOLD_BYTES,
  type BridgeChunkFrame,
  type BridgePairingRequest,
  type CliStreamChunkEvent,
  type HostToBridgeMessage
} from '@gemini-chrome/shared';
import { SETTINGS_STORAGE_KEY } from '../../engine/securityGuard';
import {
  BridgeChunkAssembler,
  MCP_PERMISSION_NOTIFICATION_PREFIX,
  MCP_PERMISSION_WAIT_TIMEOUT_MS,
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
    expect(client.getPairingInfo()).toBeNull();
    expect(client.getPairingInfo('   ')).toBeNull();

    // 对外广播的运行时状态不得携带配对码
    const exposed = client.getRuntimeState().pendingPairings;
    expect(exposed.map((p) => p.requestId)).toContain('pair-1');
    expect(exposed.every((p) => p.pairCode === '')).toBe(true);
    expect(JSON.stringify(broadcasts)).not.toContain('GMC-4829');

    // 错误配对码应拒绝批准且保留待审批请求
    expect(client.resolvePairingDecision('pair-1', true, 'GMC-0000')).toBe(false);
    expect(client.getPairingInfo('pair-1')).toEqual(pairing);

    expect(client.resolvePairingDecision('pair-1', true, '   ')).toBe(false);
    expect(client.resolvePairingDecision('pair-1', true, '4828')).toBe(false);

    // 小写与仅数字输入按同一配对码处理
    const resolved = client.resolvePairingDecision('pair-1', true, ' gmc-4829 ');
    expect(resolved).toBe(true);
    expect(client.getPairingInfo('pair-1')).toBeNull();
    expect(mockPort.postedMessages).toContainEqual({
      type: 'BRIDGE_PAIRING_DECISION',
      requestId: 'pair-1',
      approved: true
    });

    // 拒绝配对无需提供配对码
    const pairingReject: BridgePairingRequest = {
      requestId: 'pair-reject',
      clientName: 'Untrusted',
      pairCode: 'GMC-9999',
      origin: 'stdio://local',
      createdAt: Date.now()
    };
    mockPort.emitFromHost({ type: 'BRIDGE_PAIRING_REQUEST', pairing: pairingReject });
    expect(client.resolvePairingDecision('pair-reject', false)).toBe(true);
    expect(client.getPairingInfo('pair-reject')).toBeNull();

    // 测试 CLI_PING 超时
    await expect(client.pingCli()).rejects.toThrow(
      getT()('runtime.background.bridge.rpcTimeout', { requestId: '' }).replace(' ()', '')
    );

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

  it('宿主未安装断连时不触发重连风暴，且 BRIDGE_STATE_EVENT 清空过期配对缓存', () => {
    vi.useFakeTimers();
    try {
      let connectCount = 0;
      const ports: MockNativePort[] = [];

      const client = new NativeBridgeClient({
        connectNative: () => {
          connectCount += 1;
          const p = createMockNativePort();
          ports.push(p);
          return p.port;
        },
        loadBridgeSettings: async () => ({ wsPort: 39412, localServerEnabled: true }),
        onBroadcastRuntimeMessage: () => {},
        openPairingTab: async () => {},
        reconnectBaseDelayMs: 50,
        maxReconnectAttempts: 5
      });

      client.connect();
      expect(connectCount).toBe(1);

      // 注入待审批配对后再下发空配对列表的状态广播，确认旧缓存被清除
      ports[0].emitFromHost({
        type: 'BRIDGE_PAIRING_REQUEST',
        pairing: {
          requestId: 'pair-stale-1',
          clientName: 'Old Client',
          pairCode: 'GMC-0001',
          origin: 'ws://127.0.0.1:39412',
          createdAt: Date.now()
        }
      } satisfies HostToBridgeMessage);
      expect(client.getPairingInfo('pair-stale-1')).not.toBeNull();

      ports[0].emitFromHost({
        type: 'BRIDGE_STATE_EVENT',
        state: {
          nativeMessagingReady: true,
          hostVersion: '0.1.0',
          wsListening: true,
          wsPort: 39412,
          connectedClients: [],
          pendingPairings: [],
          cliInstalled: true
        }
      } satisfies HostToBridgeMessage);
      expect(client.getPairingInfo('pair-stale-1')).toBeNull();
      expect(client.getPairingInfo()).toBeNull();

      // 同步更新本地 wsPort 配置
      expect(client.updateConfig(39555, true)).toBe(true);
      expect(client.getRuntimeState().wsPort).toBe(39555);

      // Chrome 报告宿主未注册错误时不再安排退避重连
      const notFoundPort = createMockNativePort();
      vi.stubGlobal('chrome', {
        runtime: { lastError: { message: 'Specified native messaging host not found.' } }
      });
      const noHostClient = new NativeBridgeClient({
        connectNative: () => {
          connectCount += 1;
          return notFoundPort.port;
        },
        loadBridgeSettings: async () => ({ wsPort: 39412, localServerEnabled: true }),
        onBroadcastRuntimeMessage: () => {},
        openPairingTab: async () => {},
        reconnectBaseDelayMs: 20,
        maxReconnectAttempts: 5
      });

      const beforeNoHostCount = connectCount;
      noHostClient.connect();
      notFoundPort.triggerDisconnect();
      vi.advanceTimersByTime(5_000);
      expect(connectCount).toBe(beforeNoHostCount + 1);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('reconnect 等待宿主异步状态回执后直接返回在线 BridgeRuntimeState', async () => {
    const mockPort = createMockNativePort();
    const client = new NativeBridgeClient({
      connectNative: () => mockPort.port,
      loadBridgeSettings: async () => ({ wsPort: 39412, localServerEnabled: true }),
      onBroadcastRuntimeMessage: () => {},
      openPairingTab: async () => {},
      reconnectWaitMs: 500
    });

    setTimeout(() => {
      mockPort.emitFromHost({
        type: 'BRIDGE_STATE_EVENT',
        state: {
          nativeMessagingReady: true,
          hostVersion: '0.1.0',
          wsListening: true,
          wsPort: 39412,
          connectedClients: [],
          pendingPairings: [],
          cliInstalled: true,
          cliVersion: '0.51.0'
        }
      } satisfies HostToBridgeMessage);
    }, 15);

    const state = await client.reconnect();
    expect(state.nativeMessagingReady).toBe(true);
    expect(state.wsListening).toBe(true);
    expect(state.cliInstalled).toBe(true);
    expect(state.cliVersion).toBe('0.51.0');
  });

  it('未授予 nativeMessaging 权限时不调用 connectNative 也不重试，授权后建连、撤销后自动断开并广播', async () => {
    vi.useFakeTimers();
    try {
      let permissionGranted = false;
      let connectCount = 0;
      const ports: MockNativePort[] = [];
      const broadcasts: Array<{ type: string; state?: { nativePermissionGranted?: boolean; nativeMessagingReady?: boolean; lastError?: string } }> = [];

      const client = new NativeBridgeClient({
        hasNativePermission: async () => permissionGranted,
        connectNative: () => {
          connectCount += 1;
          const p = createMockNativePort();
          ports.push(p);
          return p.port;
        },
        loadBridgeSettings: async () => ({ wsPort: 39412, localServerEnabled: true }),
        onBroadcastRuntimeMessage: (m) => {
          broadcasts.push(m as typeof broadcasts[number]);
        },
        openPairingTab: async () => {},
        reconnectBaseDelayMs: 50,
        maxReconnectAttempts: 5
      });

      // 初始未授权：syncPermissionAndConnect(true)、reconnect、pingCli 等均不调用 connectNative 且不设误导性 lastError
      const unpermittedState = await client.syncPermissionAndConnect(true);
      expect(unpermittedState.nativePermissionGranted).toBe(false);
      expect(unpermittedState.nativeMessagingReady).toBe(false);
      expect(unpermittedState.lastError).toBeUndefined();
      expect(connectCount).toBe(0);

      await client.reconnect();
      const expectedPermErr = getT()('runtime.background.bridge.missingNativePermission');
      const pingRes = await client.pingCli();
      expect(pingRes.installed).toBe(false);
      expect(pingRes.error).toBe(expectedPermErr);

      const mcpPingRes = await client.pingExternalMcp({
        id: 'fs',
        name: 'fs',
        enabled: true,
        transport: 'stdio',
        command: 'npx',
        status: 'disconnected'
      });
      expect(mcpPingRes.ok).toBe(false);
      expect(mcpPingRes.error).toBe(expectedPermErr);

      const mcpListRes = await client.listExternalMcpTools([]);
      expect(mcpListRes.ok).toBe(false);
      expect(mcpListRes.errors?.permission).toBe(expectedPermErr);

      const cliEvents: CliStreamChunkEvent[] = [];
      client.startCliRun(
        { runId: 'run-unpermitted', modelId: 'gemini-3.5-flash', prompt: 'hi' },
        (ev) => cliEvents.push(ev)
      );
      await vi.waitFor(() => {
        expect(cliEvents).toHaveLength(1);
      });
      expect(cliEvents[0].kind).toBe('error');
      expect(cliEvents[0].error).toBe(expectedPermErr);

      vi.advanceTimersByTime(5_000);
      expect(connectCount).toBe(0);

      // 授予权限后同步连接
      permissionGranted = true;
      const grantedState = await client.syncPermissionAndConnect(true);
      expect(connectCount).toBe(1);
      expect(grantedState.nativePermissionGranted).toBe(true);

      ports[0].emitFromHost({
        type: 'BRIDGE_STATE_EVENT',
        state: {
          nativeMessagingReady: true,
          hostVersion: '0.1.0',
          wsListening: true,
          wsPort: 39412,
          connectedClients: [],
          pendingPairings: [],
          cliInstalled: true
        }
      } satisfies HostToBridgeMessage);
      expect(client.getRuntimeState().nativeMessagingReady).toBe(true);
      expect(client.getRuntimeState().nativePermissionGranted).toBe(true);

      // 撤销权限后自动断开并广播 nativePermissionGranted: false
      permissionGranted = false;
      const revokedState = await client.syncPermissionAndConnect(false);
      expect(revokedState.nativePermissionGranted).toBe(false);
      expect(revokedState.nativeMessagingReady).toBe(false);
      expect(revokedState.lastError).toBeUndefined();
      expect(client.isConnected()).toBe(false);
      expect(ports[0].port.disconnect).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(5_000);
      expect(connectCount).toBe(1);
      const lastBroadcast = broadcasts[broadcasts.length - 1];
      expect(lastBroadcast?.state?.nativePermissionGranted).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  describe('外部 MCP 客户端工具调用审批', () => {
    it('允许一次后以 skipPermissionCheck:true 重跑并返回成功结果', async () => {
      const mockPort = createMockNativePort();
      const broadcasts: Array<{ type: string; [key: string]: unknown }> = [];
      const notifCreate = vi.fn(async () => 'notif-id');
      const notifClear = vi.fn(async () => true);

      vi.stubGlobal('chrome', {
        runtime: { getURL: (p: string) => `chrome-extension://ext/${p}` },
        notifications: { create: notifCreate, clear: notifClear }
      });

      const executeTool = vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          errorCode: 'PERMISSION_REQUIRED',
          error: '需要授权',
          permissionRequest: {
            id: 'perm-1',
            toolName: 'computer',
            actionLabel: '点击页面元素',
            targetLabel: 'https://example.com/btn',
            domain: 'example.com',
            riskLevel: 'normal',
            status: 'pending',
            createdAt: Date.now()
          }
        })
        .mockResolvedValueOnce({
          ok: true,
          summary: '点击完成'
        });

      try {
        const client = new NativeBridgeClient({
          connectNative: () => mockPort.port,
          loadBridgeSettings: async () => ({ wsPort: 39412, localServerEnabled: true }),
          onBroadcastRuntimeMessage: (msg) =>
            broadcasts.push(msg as { type: string; [key: string]: unknown }),
          openPairingTab: async () => {},
          executeTool
        });

        client.connect();

        mockPort.emitFromHost({
          type: 'BRIDGE_TOOL_CALL_REQUEST',
          requestId: 'ext-req-1',
          clientId: 'client-1',
          clientName: 'Claude Desktop',
          toolName: 'computer',
          args: { action: 'left_click' }
        } satisfies HostToBridgeMessage);

        await vi.waitFor(() => {
          expect(
            broadcasts.some((m) => m.type === 'MCP_PERMISSION_REQUEST')
          ).toBe(true);
        });
        expect(notifCreate).toHaveBeenCalledWith(
          `${MCP_PERMISSION_NOTIFICATION_PREFIX}ext-req-1`,
          expect.objectContaining({
            title: getT()('runtime.notifications.mcpPermissionTitle')
          })
        );
        expect(client.getPendingMcpPermissions()).toHaveLength(1);

        expect(client.resolveMcpPermissionDecision('ext-req-1', 'allow_once')).toBe(
          true
        );

        await vi.waitFor(() => {
          expect(
            mockPort.postedMessages.some(
              (m: unknown) =>
                (m as { type?: string }).type === 'BRIDGE_TOOL_CALL_RESPONSE'
            )
          ).toBe(true);
        });

        expect(executeTool).toHaveBeenCalledTimes(2);
        expect(executeTool).toHaveBeenLastCalledWith(
          expect.objectContaining({
            toolName: 'computer',
            skipPermissionCheck: true
          })
        );
        expect(notifClear).toHaveBeenCalledWith(
          `${MCP_PERMISSION_NOTIFICATION_PREFIX}ext-req-1`
        );
        const toolResp = mockPort.postedMessages.find(
          (m: unknown) =>
            (m as { type?: string }).type === 'BRIDGE_TOOL_CALL_RESPONSE'
        ) as { result?: { ok: boolean; summary?: string } } | undefined;
        expect(toolResp?.result).toEqual({ ok: true, summary: '点击完成' });
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('拒绝或 60 秒超时返回 PERMISSION_DENIED 并清除通知', async () => {
      vi.useFakeTimers();
      const mockPort = createMockNativePort();
      const broadcasts: Array<{ type: string; [key: string]: unknown }> = [];
      const notifCreate = vi.fn(async () => 'notif-id');
      const notifClear = vi.fn(async () => true);

      vi.stubGlobal('chrome', {
        runtime: { getURL: (p: string) => `chrome-extension://ext/${p}` },
        notifications: { create: notifCreate, clear: notifClear }
      });

      const executeTool = vi.fn(async () => ({
        ok: false,
        toolName: 'navigate' as const,
        durationMs: 1,
        errorCode: 'PERMISSION_REQUIRED' as const,
        error: '需要授权',
        permissionRequest: {
          id: 'perm-2',
          toolName: 'navigate' as const,
          actionLabel: '页面跳转',
          targetLabel: 'https://example.org',
          domain: 'example.org',
          riskLevel: 'normal' as const,
          status: 'pending' as const,
          createdAt: Date.now()
        }
      }));

      try {
        const client = new NativeBridgeClient({
          connectNative: () => mockPort.port,
          loadBridgeSettings: async () => ({ wsPort: 39412, localServerEnabled: true }),
          onBroadcastRuntimeMessage: (msg) =>
            broadcasts.push(msg as { type: string; [key: string]: unknown }),
          openPairingTab: async () => {},
          executeTool
        });

        client.connect();

        mockPort.emitFromHost({
          type: 'BRIDGE_TOOL_CALL_REQUEST',
          requestId: 'ext-req-deny',
          clientId: 'client-1',
          clientName: 'Cursor',
          toolName: 'navigate',
          args: { url: 'https://example.org' }
        } satisfies HostToBridgeMessage);

        await vi.waitFor(() => {
          expect(client.getPendingMcpPermissions()).toHaveLength(1);
        });
        expect(
          client.handleNotificationButtonClicked(
            `${MCP_PERMISSION_NOTIFICATION_PREFIX}ext-req-deny`,
            1
          )
        ).toBe(true);

        await vi.waitFor(() => {
          expect(
            mockPort.postedMessages.some(
              (m: unknown) =>
                (m as { requestId?: string }).requestId === 'ext-req-deny'
            )
          ).toBe(true);
        });

        const denyResp = mockPort.postedMessages.find(
          (m: unknown) =>
            (m as { requestId?: string }).requestId === 'ext-req-deny'
        ) as { result?: { ok: boolean; errorCode?: string } };
        expect(denyResp.result?.ok).toBe(false);
        expect(denyResp.result?.errorCode).toBe('PERMISSION_DENIED');

        // 超时自动拒绝
        mockPort.emitFromHost({
          type: 'BRIDGE_TOOL_CALL_REQUEST',
          requestId: 'ext-req-timeout',
          clientId: 'client-1',
          clientName: 'Cursor',
          toolName: 'navigate',
          args: { url: 'https://example.org' }
        } satisfies HostToBridgeMessage);

        await vi.waitFor(() => {
          expect(client.getPendingMcpPermissions()).toHaveLength(1);
        });

        await vi.advanceTimersByTimeAsync(MCP_PERMISSION_WAIT_TIMEOUT_MS);

        const timeoutResp = mockPort.postedMessages.find(
          (m: unknown) =>
            (m as { requestId?: string }).requestId === 'ext-req-timeout'
        ) as { result?: { ok: boolean; errorCode?: string } };
        expect(timeoutResp?.result?.ok).toBe(false);
        expect(timeoutResp?.result?.errorCode).toBe('PERMISSION_DENIED');
        expect(notifClear).toHaveBeenCalledWith(
          `${MCP_PERMISSION_NOTIFICATION_PREFIX}ext-req-timeout`
        );
      } finally {
        vi.useRealTimers();
        vi.unstubAllGlobals();
      }
    });

    it('允许该站点写入 chrome.storage.local 白名单并保留其余字段后重跑成功', async () => {
      const mockPort = createMockNativePort();
      const storageState: Record<string, unknown> = {
        [SETTINGS_STORAGE_KEY]: {
          themeMode: 'dark',
          security: {
            permissionMode: 'ask_sensitive',
            allowedDomains: ['existing.com'],
            blockedDomains: ['evil.com']
          }
        }
      };

      vi.stubGlobal('chrome', {
        runtime: { getURL: (p: string) => `chrome-extension://ext/${p}` },
        storage: {
          local: {
            get: vi.fn(async (key: string) => ({ [key]: storageState[key] })),
            set: vi.fn(async (patch: Record<string, unknown>) => {
              Object.assign(storageState, patch);
            })
          }
        },
        notifications: {
          create: vi.fn(async () => 'notif-id'),
          clear: vi.fn(async () => true)
        }
      });

      const executeTool = vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          errorCode: 'PERMISSION_REQUIRED',
          error: '需要授权',
          permissionRequest: {
            id: 'perm-dom',
            toolName: 'computer',
            actionLabel: '输入文本',
            targetLabel: 'https://www.Docs.Example.com',
            domain: 'www.Docs.Example.com',
            riskLevel: 'normal',
            status: 'pending',
            createdAt: Date.now()
          }
        })
        .mockResolvedValueOnce({
          ok: true,
          summary: '已输入'
        });

      try {
        const client = new NativeBridgeClient({
          connectNative: () => mockPort.port,
          loadBridgeSettings: async () => ({ wsPort: 39412, localServerEnabled: true }),
          onBroadcastRuntimeMessage: () => {},
          openPairingTab: async () => {},
          executeTool
        });

        client.connect();
        mockPort.emitFromHost({
          type: 'BRIDGE_TOOL_CALL_REQUEST',
          requestId: 'ext-req-domain',
          clientId: 'client-1',
          clientName: 'Claude',
          toolName: 'computer',
          args: { action: 'type' }
        } satisfies HostToBridgeMessage);

        await vi.waitFor(() => {
          expect(client.getPendingMcpPermissions()).toHaveLength(1);
        });

        client.resolveMcpPermissionDecision('ext-req-domain', 'allow_domain');

        await vi.waitFor(() => {
          expect(executeTool).toHaveBeenCalledTimes(2);
        });

        const updatedSettings = storageState[SETTINGS_STORAGE_KEY] as {
          themeMode: string;
          security: {
            permissionMode: string;
            allowedDomains: string[];
            blockedDomains: string[];
          };
        };
        expect(updatedSettings.themeMode).toBe('dark');
        expect(updatedSettings.security.permissionMode).toBe('ask_sensitive');
        expect(updatedSettings.security.blockedDomains).toEqual(['evil.com']);
        expect(updatedSettings.security.allowedDomains).toEqual([
          'existing.com',
          'docs.example.com'
        ]);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('宿主断开时挂起中的外部授权请求全部按拒绝结束', async () => {
      const mockPort = createMockNativePort();
      const broadcasts: Array<{ type: string; requestId?: string; decision?: string }> =
        [];
      const notifClear = vi.fn(async () => true);

      vi.stubGlobal('chrome', {
        runtime: { getURL: (p: string) => `chrome-extension://ext/${p}` },
        notifications: {
          create: vi.fn(async () => 'notif-id'),
          clear: notifClear
        }
      });

      const executeTool = vi.fn(async () => ({
        ok: false,
        toolName: 'computer' as const,
        durationMs: 1,
        errorCode: 'PERMISSION_REQUIRED' as const,
        error: '需要授权',
        permissionRequest: {
          id: 'perm-dc',
          toolName: 'computer' as const,
          actionLabel: '点击',
          targetLabel: 'https://example.com',
          domain: 'example.com',
          riskLevel: 'normal' as const,
          status: 'pending' as const,
          createdAt: Date.now()
        }
      }));

      try {
        const client = new NativeBridgeClient({
          connectNative: () => mockPort.port,
          loadBridgeSettings: async () => ({ wsPort: 39412, localServerEnabled: true }),
          onBroadcastRuntimeMessage: (msg) =>
            broadcasts.push(
              msg as { type: string; requestId?: string; decision?: string }
            ),
          openPairingTab: async () => {},
          executeTool
        });

        client.connect();
        mockPort.emitFromHost({
          type: 'BRIDGE_TOOL_CALL_REQUEST',
          requestId: 'ext-req-dc',
          clientId: 'client-1',
          clientName: 'Claude',
          toolName: 'computer',
          args: {}
        } satisfies HostToBridgeMessage);

        await vi.waitFor(() => {
          expect(client.getPendingMcpPermissions()).toHaveLength(1);
        });

        mockPort.triggerDisconnect();

        expect(client.getPendingMcpPermissions()).toHaveLength(0);
        expect(notifClear).toHaveBeenCalledWith(
          `${MCP_PERMISSION_NOTIFICATION_PREFIX}ext-req-dc`
        );
        expect(
          broadcasts.some(
            (m) =>
              m.type === 'MCP_PERMISSION_RESOLVED' &&
              m.requestId === 'ext-req-dc' &&
              m.decision === 'deny'
          )
        ).toBe(true);
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });

  it('配对码连续输错 5 次自动发送拒绝决策并清除请求', () => {
    const mockPort = createMockNativePort();
    const client = new NativeBridgeClient({
      connectNative: () => mockPort.port,
      loadBridgeSettings: async () => ({ wsPort: 39412, localServerEnabled: true }),
      onBroadcastRuntimeMessage: () => {},
      openPairingTab: async () => {}
    });

    client.connect();
    mockPort.emitFromHost({
      type: 'BRIDGE_PAIRING_REQUEST',
      pairing: {
        requestId: 'pair-lock-1',
        clientName: 'Bad Client',
        pairCode: 'GMC-1234',
        origin: 'ws://127.0.0.1:39412',
        createdAt: Date.now()
      }
    } satisfies HostToBridgeMessage);

    for (let i = 0; i < 4; i++) {
      expect(client.resolvePairingDecision('pair-lock-1', true, 'GMC-0000')).toBe(
        false
      );
      expect(client.getPairingInfo('pair-lock-1')).not.toBeNull();
      expect(client.wasPairingRejectedForAttempts('pair-lock-1')).toBe(false);
    }

    // 第 5 次输错自动发送拒绝并清除
    expect(client.resolvePairingDecision('pair-lock-1', true, 'GMC-0000')).toBe(
      false
    );
    expect(client.getPairingInfo('pair-lock-1')).toBeNull();
    expect(client.wasPairingRejectedForAttempts('pair-lock-1')).toBe(true);
    expect(mockPort.postedMessages).toContainEqual({
      type: 'BRIDGE_PAIRING_DECISION',
      requestId: 'pair-lock-1',
      approved: false
    });
  });
});
