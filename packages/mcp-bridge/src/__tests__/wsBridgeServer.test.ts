import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import type { BridgePairingRequest, ToolDefinition } from '@gemini-chrome/shared';
import {
  resolveBridgeTokensPath,
  WS_MAX_PAYLOAD_BYTES,
  WsBridgeServer,
  type WsHostToClientMessage
} from '../wsBridgeServer';

function nextJsonMessage(ws: WebSocket): Promise<WsHostToClientMessage> {
  return new Promise((resolve, reject) => {
    const onMessage = (raw: unknown) => {
      cleanup();
      resolve(JSON.parse(String(raw)) as WsHostToClientMessage);
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onClose = () => {
      cleanup();
      reject(new Error('WebSocket unexpectedly closed'));
    };
    const cleanup = () => {
      ws.off('message', onMessage);
      ws.off('error', onError);
      ws.off('close', onClose);
    };
    ws.once('message', onMessage);
    ws.once('error', onError);
    ws.once('close', onClose);
  });
}

describe('WsBridgeServer 安全握手、配对流与 RPC 转发', () => {
  const servers: WsBridgeServer[] = [];
  const sockets: WebSocket[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    }
    sockets.length = 0;

    for (const srv of servers) {
      await srv.stop();
    }
    servers.length = 0;

    for (const dir of tempDirs.splice(0, tempDirs.length)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('拒绝携带网页 Origin 头的 CSWSH 握手请求并返回 403', async () => {
    const server = new WsBridgeServer({ port: 0 });
    servers.push(server);
    const port = await server.start(0);

    const statusCode = await new Promise<number | undefined>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}`, {
        headers: { Origin: 'https://malicious.example.com' }
      });
      sockets.push(ws);
      ws.once('unexpected-response', (_req, res) => {
        resolve(res.statusCode);
      });
      ws.once('open', () => resolve(200));
      ws.once('error', () => {
        // unexpected-response 已处理状态码
      });
    });

    expect(statusCode).toBe(403);
  });

  it('完成未授权配对 -> 批准签发 Token -> tools_list/tools_call 转发 -> Token 复用 -> 撤销断连全链路', async () => {
    const pairingEvents: BridgePairingRequest[] = [];
    const sampleTools: ToolDefinition[] = [
      {
        name: 'navigate',
        description: '导航到指定网页',
        category: 'tabs',
        riskLevel: 'interact',
        inputSchema: {
          type: 'object',
          properties: { url: { type: 'string' } },
          required: ['url']
        }
      }
    ];

    let server!: WsBridgeServer;
    server = new WsBridgeServer({
      port: 0,
      callbacks: {
        onPairingRequest: (pairing) => {
          pairingEvents.push(pairing);
        },
        onToolListRequest: (requestId) => {
          server.resolveToolList(requestId, sampleTools);
        },
        onToolCallRequest: (payload) => {
          server.resolveToolCall(payload.requestId, {
            ok: true,
            toolName: 'navigate',
            durationMs: 12,
            text: `已打开 ${String(payload.args.url ?? '')}`
          });
        }
      }
    });
    servers.push(server);
    const port = await server.start(0);

    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    sockets.push(ws);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });

    const pendingPromise = nextJsonMessage(ws);
    ws.send(JSON.stringify({ type: 'hello', clientName: 'Test MCP Client' }));
    const pendingMsg = await pendingPromise;

    expect(pendingMsg.type).toBe('pairing_pending');
    expect(pairingEvents).toHaveLength(1);
    const pairing = pairingEvents[0];
    expect(pairing.pairCode).toMatch(/^GMC-\d{4}$/);

    // 尚未批准前不得调用工具
    const unauthPromise = nextJsonMessage(ws);
    ws.send(JSON.stringify({ type: 'tools_list', id: 'unauth-1' }));
    const unauthReply = await unauthPromise;
    expect(unauthReply.type).toBe('error');

    // 用户批准配对
    const approvedPromise = nextJsonMessage(ws);
    expect(server.resolvePairing(pairing.requestId, true)).toBe(true);
    const approvedMsg = await approvedPromise;
    expect(approvedMsg.type).toBe('pairing_approved');
    if (approvedMsg.type !== 'pairing_approved') {
      throw new Error('预期为 pairing_approved');
    }

    const { token, clientId } = approvedMsg;
    expect(token).toHaveLength(48);
    expect(server.getConnectedClients().map((c) => c.clientId)).toContain(clientId);

    // 转发 tools_list
    const listPromise = nextJsonMessage(ws);
    ws.send(JSON.stringify({ type: 'tools_list', id: 'list-1' }));
    const listReply = await listPromise;
    expect(listReply).toEqual({
      type: 'tools_list_result',
      id: 'list-1',
      tools: sampleTools
    });

    // 转发 tools_call
    const callPromise = nextJsonMessage(ws);
    ws.send(
      JSON.stringify({
        type: 'tools_call',
        id: 'call-1',
        toolName: 'navigate',
        args: { url: 'https://example.com' }
      })
    );
    const callReply = await callPromise;
    expect(callReply).toEqual({
      type: 'tools_call_result',
      id: 'call-1',
      result: {
        ok: true,
        toolName: 'navigate',
        durationMs: 12,
        text: '已打开 https://example.com'
      }
    });

    // 使用同一 Token 发起第二个连接可直接通过鉴权
    const ws2 = new WebSocket(`ws://127.0.0.1:${port}`);
    sockets.push(ws2);
    await new Promise<void>((resolve, reject) => {
      ws2.once('open', () => resolve());
      ws2.once('error', reject);
    });
    const authOkPromise = nextJsonMessage(ws2);
    ws2.send(
      JSON.stringify({ type: 'hello', clientName: 'Test MCP Client', token })
    );
    const authOkMsg = await authOkPromise;
    expect(authOkMsg.type).toBe('auth_ok');

    // 撤销客户端权限后立即踢掉对应连接
    const revokedPromise = nextJsonMessage(ws);
    const closePromise = new Promise<number>((resolve) => {
      ws.once('close', (code) => resolve(code));
    });
    expect(server.revokeClient(clientId)).toBe(true);
    const revokedMsg = await revokedPromise;
    expect(revokedMsg.type).toBe('revoked');
    expect(await closePromise).toBe(4001);
    expect(server.getConnectedClients()).toHaveLength(0);
  });

  it('拒绝配对请求时通知客户端并关闭连接', async () => {
    let requestId = '';
    const server = new WsBridgeServer({
      port: 0,
      callbacks: {
        onPairingRequest: (pairing) => {
          requestId = pairing.requestId;
        }
      }
    });
    servers.push(server);
    const port = await server.start(0);

    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    sockets.push(ws);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });

    const pendingPromise = nextJsonMessage(ws);
    ws.send(JSON.stringify({ type: 'hello', clientName: 'Untrusted Client' }));
    await pendingPromise;

    const rejectedPromise = nextJsonMessage(ws);
    const closePromise = new Promise<number>((resolve) => {
      ws.once('close', (code) => resolve(code));
    });
    expect(server.resolvePairing(requestId, false)).toBe(true);

    const rejectedMsg = await rejectedPromise;
    expect(rejectedMsg.type).toBe('pairing_rejected');
    expect(await closePromise).toBe(4003);
  });

  it('WebSocketServer 配置 maxPayload 为 16 MiB', async () => {
    const server = new WsBridgeServer({ port: 0, tokenStorePath: null });
    servers.push(server);
    await server.start(0);

    const internalServer = (
      server as unknown as {
        server: { options: { maxPayload: number } } | null;
      }
    ).server;
    expect(internalServer?.options.maxPayload).toBe(16 * 1024 * 1024);
    expect(WS_MAX_PAYLOAD_BYTES).toBe(16 * 1024 * 1024);
  });

  it('配对限流：最多 3 个待审批请求，超出直接拒绝，同名客户端等待期间拒绝抢占', async () => {
    const pairingEvents: BridgePairingRequest[] = [];
    const server = new WsBridgeServer({
      port: 0,
      tokenStorePath: null,
      callbacks: {
        onPairingRequest: (pairing) => {
          pairingEvents.push(pairing);
        }
      }
    });
    servers.push(server);
    const port = await server.start(0);

    const openClient = async () => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}`);
      sockets.push(ws);
      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('error', reject);
      });
      return ws;
    };

    const ws1 = await openClient();
    const p1 = nextJsonMessage(ws1);
    ws1.send(JSON.stringify({ type: 'hello', clientName: 'Client-A' }));
    const m1 = await p1;
    expect(m1.type).toBe('pairing_pending');

    // 同名客户端在原请求等待期间被拒绝，原请求保持不变
    const ws1Dup = await openClient();
    const p1Dup = nextJsonMessage(ws1Dup);
    const close1Dup = new Promise<number>((resolve) => {
      ws1Dup.once('close', (code) => resolve(code));
    });
    ws1Dup.send(JSON.stringify({ type: 'hello', clientName: 'Client-A' }));
    expect((await p1Dup).type).toBe('pairing_rejected');
    expect(await close1Dup).toBe(4003);
    expect(pairingEvents).toHaveLength(1);
    expect(server.getPendingPairings()).toHaveLength(1);
    if (m1.type === 'pairing_pending') {
      expect(server.getPendingPairings()[0]?.requestId).toBe(m1.requestId);
    }

    const ws2 = await openClient();
    const p2 = nextJsonMessage(ws2);
    ws2.send(JSON.stringify({ type: 'hello', clientName: 'Client-B' }));
    expect((await p2).type).toBe('pairing_pending');

    const ws3 = await openClient();
    const p3 = nextJsonMessage(ws3);
    ws3.send(JSON.stringify({ type: 'hello', clientName: 'Client-C' }));
    expect((await p3).type).toBe('pairing_pending');

    expect(server.getPendingPairings()).toHaveLength(3);

    // 第 4 个不同客户端直接被拒绝
    const ws4 = await openClient();
    const p4 = nextJsonMessage(ws4);
    const close4 = new Promise<number>((resolve) => {
      ws4.once('close', (code) => resolve(code));
    });
    ws4.send(JSON.stringify({ type: 'hello', clientName: 'Client-D' }));
    const m4 = await p4;
    expect(m4.type).toBe('pairing_rejected');
    expect(await close4).toBe(4003);
    expect(server.getPendingPairings()).toHaveLength(3);
  });

  it('令牌持久化只存 SHA-256 哈希、重启后可复用鉴权，撤销后同步删除，损坏文件不崩溃', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-tokens-'));
    tempDirs.push(tempDir);
    const tokenPath = path.join(tempDir, 'OpenSide', 'bridge-tokens.json');

    expect(
      resolveBridgeTokensPath({
        platform: 'win32',
        env: { LOCALAPPDATA: 'D:\\Local' },
        homedir: () => 'C:\\Users\\u'
      })
    ).toBe(path.join('D:\\Local', 'OpenSide', 'bridge-tokens.json'));
    expect(
      resolveBridgeTokensPath({
        platform: 'darwin',
        env: {},
        homedir: () => '/Users/u'
      })
    ).toBe(path.join('/Users/u', '.openside', 'bridge-tokens.json'));

    let pairingId = '';
    const srv1 = new WsBridgeServer({
      port: 0,
      tokenStorePath: tokenPath,
      callbacks: {
        onPairingRequest: (p) => {
          pairingId = p.requestId;
        }
      }
    });
    servers.push(srv1);
    const port1 = await srv1.start(0);

    const ws1 = new WebSocket(`ws://127.0.0.1:${port1}`);
    sockets.push(ws1);
    await new Promise<void>((resolve, reject) => {
      ws1.once('open', () => resolve());
      ws1.once('error', reject);
    });
    const pPending = nextJsonMessage(ws1);
    ws1.send(JSON.stringify({ type: 'hello', clientName: 'Persist Client' }));
    await pPending;

    const pApproved = nextJsonMessage(ws1);
    srv1.resolvePairing(pairingId, true);
    const approved = await pApproved;
    if (approved.type !== 'pairing_approved') {
      throw new Error('预期 pairing_approved');
    }

    const rawFile = fs.readFileSync(tokenPath, 'utf8');
    expect(rawFile).not.toContain(approved.token);
    const expectedHash = crypto
      .createHash('sha256')
      .update(approved.token, 'utf8')
      .digest('hex');
    expect(rawFile).toContain(expectedHash);

    await srv1.stop();

    // 重启新实例加载持久化哈希令牌并验证鉴权
    const srv2 = new WsBridgeServer({
      port: 0,
      tokenStorePath: tokenPath
    });
    servers.push(srv2);
    const port2 = await srv2.start(0);

    const ws2 = new WebSocket(`ws://127.0.0.1:${port2}`);
    sockets.push(ws2);
    await new Promise<void>((resolve, reject) => {
      ws2.once('open', () => resolve());
      ws2.once('error', reject);
    });
    const pAuthOk = nextJsonMessage(ws2);
    ws2.send(
      JSON.stringify({
        type: 'hello',
        clientName: 'Persist Client',
        token: approved.token
      })
    );
    const authOk = await pAuthOk;
    expect(authOk.type).toBe('auth_ok');

    // 撤销客户端后文件中同步删除
    expect(srv2.revokeClient(approved.clientId)).toBe(true);
    const afterRevokeRaw = fs.readFileSync(tokenPath, 'utf8');
    expect(afterRevokeRaw).not.toContain(expectedHash);

    // 损坏文件不崩溃，记录 stderr
    const corruptPath = path.join(tempDir, 'corrupt-tokens.json');
    fs.writeFileSync(corruptPath, '{not-valid-json', 'utf8');
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const srvCorrupt = new WsBridgeServer({
        port: 0,
        tokenStorePath: corruptPath
      });
      servers.push(srvCorrupt);
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });
});
