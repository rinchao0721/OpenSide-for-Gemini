import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { BridgePairingRequest, ToolDefinition } from '@gemini-chrome/shared';
import {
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
});
