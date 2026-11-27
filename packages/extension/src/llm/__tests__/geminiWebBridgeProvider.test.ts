import { describe, expect, it, vi } from 'vitest';
import type { LlmStreamEvent, ProviderConfig } from '@gemini-chrome/shared';
import { ALL_ENGINE_TOOLS } from '../../engine/toolRegistry';
import {
  fetchGeminiWebBridgeModels,
  pingGeminiWebBridgeProvider,
  streamGeminiWebBridgeCompletion
} from '../providers/geminiWebBridgeProvider';

const WEB_BRIDGE_PROVIDER: ProviderConfig = {
  id: 'gemini-web-bridge',
  name: 'Gemini 网页桥接',
  protocol: 'gemini-web-experimental',
  enabled: true,
  models: [
    {
      id: 'gemini-web-session',
      label: '网页会话（实验）',
      enabled: true,
      capabilities: []
    }
  ]
};

describe('geminiWebBridgeProvider', () => {
  it('复用已打开网页标签页发送纯文本并按增量流式聚合回复', async () => {
    let pollStep = 0;
    const executeScript = vi.fn(async (_tabId: number, _fn: unknown, args?: unknown[]) => {
      // 第一次调用为 submitPromptInTab（传入 promptText 字符串），后续为 pollResponseInTab（传入 baselineCount 数字）
      if (typeof args?.[0] === 'string') {
        expect(args[0]).toBe('总结一下浏览器扩展架构');
        return { ok: true, baselineCount: 1, baselineLastText: '上一条历史回复' };
      }
      pollStep += 1;
      if (pollStep === 1) {
        return { text: '这是第一段', generating: true, count: 2 };
      }
      if (pollStep === 2) {
        return { text: '这是第一段，继续补充第二段。', generating: false, count: 2 };
      }
      return { text: '这是第一段，继续补充第二段。', generating: false, count: 2 };
    });

    const events: LlmStreamEvent[] = [];
    const res = await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        messages: [{ role: 'user', parts: [{ type: 'text', text: '总结一下浏览器扩展架构' }] }]
      },
      (ev) => events.push(ev),
      {
        queryTabs: async () => [{ id: 88, active: true } as chrome.tabs.Tab],
        executeScript: executeScript as never,
        pollIntervalMs: 5,
        maxPollTimeoutMs: 2000
      }
    );

    expect(res.text).toBe('这是第一段，继续补充第二段。');
    expect(res.stopReason).toBe('end_turn');
    expect(res.toolCalls).toEqual([]);
    expect(
      events.filter((e) => e.type === 'text_delta').map((e) => (e as { text: string }).text)
    ).toEqual(['这是第一段', '，继续补充第二段。']);
    expect(events[events.length - 1]).toEqual({ type: 'done', stopReason: 'end_turn' });
  });

  it('未打开目标标签页、未登录或传入工具调用/图片时给出清晰中文错误', async () => {
    // 1. 传入工具调用应直接拒绝
    await expect(
      streamGeminiWebBridgeCompletion(
        {
          provider: WEB_BRIDGE_PROVIDER,
          modelId: 'gemini-web-session',
          tools: ALL_ENGINE_TOOLS.slice(0, 1).map((t) => t.definition),
          messages: [{ role: 'user', parts: [{ type: 'text', text: '打开网页' }] }]
        },
        () => {},
        { queryTabs: async () => [{ id: 1, active: true } as chrome.tabs.Tab] }
      )
    ).rejects.toThrow('仅支持轻量纯文本对话');

    // 2. 未打开标签页
    await expect(
      streamGeminiWebBridgeCompletion(
        {
          provider: WEB_BRIDGE_PROVIDER,
          modelId: 'gemini-web-session',
          messages: [{ role: 'user', parts: [{ type: 'text', text: '你好' }] }]
        },
        () => {},
        { queryTabs: async () => [] }
      )
    ).rejects.toThrow('未检测到已打开的网页会话标签页');

    // 3. 检测到页面未登录
    await expect(
      streamGeminiWebBridgeCompletion(
        {
          provider: WEB_BRIDGE_PROVIDER,
          modelId: 'gemini-web-session',
          messages: [{ role: 'user', parts: [{ type: 'text', text: '你好' }] }]
        },
        () => {},
        {
          queryTabs: async () => [{ id: 2, active: true } as chrome.tabs.Tab],
          executeScript: (async () => ({ ok: false, reason: 'not_logged_in' })) as never
        }
      )
    ).rejects.toThrow('尚未登录');
  });

  it('支持 AbortSignal 立即中止轮询并产出 aborted 结束状态', async () => {
    const controller = new AbortController();
    let calls = 0;

    const res = await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        signal: controller.signal,
        messages: [{ role: 'user', parts: [{ type: 'text', text: '长文本生成' }] }]
      },
      () => {},
      {
        queryTabs: async () => [{ id: 9, active: true } as chrome.tabs.Tab],
        executeScript: (async (_tabId: number, _fn: unknown, args?: unknown[]) => {
          calls += 1;
          if (typeof args?.[0] === 'string') {
            return { ok: true, baselineCount: 0, baselineLastText: '' };
          }
          if (calls === 2) {
            setTimeout(() => controller.abort(), 5);
          }
          return { text: '部分生成内容', generating: true, count: 1 };
        }) as never,
        pollIntervalMs: 15,
        maxPollTimeoutMs: 5000
      }
    );

    expect(res.stopReason).toBe('aborted');
    expect(res.text).toBe('部分生成内容');
  });

  it('pingGeminiWebBridgeProvider 与 fetchGeminiWebBridgeModels 准确探测状态并返回本地模型清单', async () => {
    const pingFail = await pingGeminiWebBridgeProvider(WEB_BRIDGE_PROVIDER, {
      queryTabs: async () => []
    });
    expect(pingFail.ok).toBe(false);
    expect(pingFail.error).toContain('未检测到已打开的网页会话标签页');

    const pingOk = await pingGeminiWebBridgeProvider(WEB_BRIDGE_PROVIDER, {
      queryTabs: async () => [{ id: 10, active: true } as chrome.tabs.Tab],
      executeScript: (async () => ({ ready: true })) as never
    });
    expect(pingOk.ok).toBe(true);

    const modelsRes = await fetchGeminiWebBridgeModels(WEB_BRIDGE_PROVIDER);
    expect(modelsRes.ok).toBe(true);
    expect(modelsRes.models[0].id).toBe('gemini-web-session');
    expect(modelsRes.models[0].capabilities).toEqual([]);
  });
});
