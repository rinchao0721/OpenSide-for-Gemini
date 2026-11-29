import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LlmStreamEvent, ProviderConfig } from '@gemini-chrome/shared';
import { ALL_ENGINE_TOOLS } from '../../engine/toolRegistry';
import { extractPromptToolCalls } from '../providers/promptToolProtocol';
import {
  fetchGeminiWebBridgeModels,
  openOrFocusWebBridgeTab,
  pingGeminiWebBridgeProvider,
  resetWebBridgeStateForTesting,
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
  beforeEach(() => {
    resetWebBridgeStateForTesting();
    document.body.innerHTML = '';
  });

  it('复用已打开后台标签页发送纯文本并按增量流式聚合回复（不抢占焦点）', async () => {
    let pollStep = 0;
    const updateTab = vi.fn(async () => ({ id: 88 } as chrome.tabs.Tab));
    const updateWindow = vi.fn(async () => ({ id: 1 } as chrome.windows.Window));
    const executeScript = vi.fn(async (_tabId: number, _fn: unknown, args?: unknown[]) => {
      if (typeof args?.[0] === 'string') {
        expect(args[0]).toBe('总结一下浏览器扩展架构');
        return { ok: true, baselineCount: 1, baselineLastText: '上一条历史回复' };
      }
      pollStep += 1;
      if (pollStep === 1) {
        return { text: '这是第一段', generating: true, count: 2 };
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
        queryTabs: async () => [
          {
            id: 88,
            url: 'https://gemini.google.com/app',
            active: false,
            windowId: 1
          } as chrome.tabs.Tab
        ],
        updateTab,
        updateWindow,
        executeScript: executeScript as never,
        pollIntervalMs: 5,
        maxPollTimeoutMs: 2000
      }
    );

    expect(res.text).toBe('这是第一段，继续补充第二段。');
    expect(res.stopReason).toBe('end_turn');
    expect(res.toolCalls).toEqual([]);
    expect(updateTab).not.toHaveBeenCalled();
    expect(updateWindow).not.toHaveBeenCalled();
    expect(
      events.filter((e) => e.type === 'text_delta').map((e) => (e as { text: string }).text)
    ).toEqual(['这是第一段', '，继续补充第二段。']);
    expect(events[events.length - 1]).toEqual({ type: 'done', stopReason: 'end_turn' });
  });

  it('支持多轮 gemini_tool_call 提取、流式隐藏、增量上下文同步与图片/截图注入', async () => {
    const submittedPayloads: Array<{ prompt: string; images: unknown }> = [];
    let turn = 0;
    let pollStep = 0;

    const executeScript = vi.fn(
      async (_tabId: number, fn: { name?: string }, args?: unknown[]) => {
        if (fn.name === 'probePageInTab') {
          return { ready: true, baselineCount: 1 };
        }
        if (typeof args?.[0] === 'string') {
          turn += 1;
          pollStep = 0;
          submittedPayloads.push({ prompt: args[0], images: args[1] });
          return { ok: true, baselineCount: turn - 1, baselineLastText: '' };
        }
        pollStep += 1;
        if (turn === 1) {
          if (pollStep === 1) {
            return {
              text: '我先读取页面。\n\n```gem',
              generating: true,
              count: 1
            };
          }
          if (pollStep === 2) {
            return {
              text: '我先读取页面。\n\n```gemini_tool_call\n{"name":"read_page","args":{"filter":"interactive"}}\n```',
              generating: true,
              count: 1
            };
          }
          return {
            text: '我先读取页面。\n\n```gemini_tool_call\n{"name":"read_page","args":{"filter":"interactive"}}\n```\n\n正在等待工具返回。',
            generating: false,
            count: 1
          };
        }
        return {
          text: '已看到页面中的登录按钮。',
          generating: false,
          count: 2
        };
      }
    );

    const tools = ALL_ENGINE_TOOLS.slice(0, 3).map((t) => t.definition);
    const turn1Events: LlmStreamEvent[] = [];
    const turn1Res = await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        systemPrompt: '你是浏览器智能体主系统指令',
        tools,
        messages: [
          {
            role: 'user',
            parts: [
              { type: 'text', text: '查看当前登录按钮' },
              { type: 'image', mimeType: 'image/png', dataBase64: 'dXNlcl9pbWc=' }
            ]
          }
        ]
      },
      (ev) => turn1Events.push(ev),
      {
        queryTabs: async () => [
          { id: 12, url: 'https://gemini.google.com/app', active: true } as chrome.tabs.Tab
        ],
        executeScript: executeScript as never,
        pollIntervalMs: 5,
        maxPollTimeoutMs: 2000
      }
    );

    expect(turn1Res.stopReason).toBe('tool_use');
    expect(turn1Res.toolCalls).toHaveLength(1);
    expect(turn1Res.toolCalls[0].id).toMatch(/^web_call_1_/);
    expect(turn1Res.toolCalls[0].name).toBe('read_page');
    expect(turn1Res.toolCalls[0].args).toEqual({ filter: 'interactive' });
    expect(turn1Res.text).toBe('我先读取页面。\n\n正在等待工具返回。');

    const turn1Streamed = turn1Events
      .filter((e) => e.type === 'text_delta')
      .map((e) => (e as { text: string }).text)
      .join('');
    expect(turn1Streamed).toBe('我先读取页面。\n\n正在等待工具返回。');
    expect(turn1Streamed).not.toContain('gemini_tool_call');
    expect(turn1Streamed).not.toContain('interactive');
    expect(turn1Events.some((e) => e.type === 'tool_call')).toBe(true);

    // 首轮应包含系统指令、工具清单与用户附带图片
    expect(submittedPayloads[0].prompt).toContain('你是浏览器智能体主系统指令');
    expect(submittedPayloads[0].prompt).toContain('read_page');
    expect(submittedPayloads[0].images).toEqual([
      {
        dataBase64: 'dXNlcl9pbWc=',
        mimeType: 'image/png',
        name: 'user-image-1.png'
      }
    ]);

    // 第二轮在同一标签连续推进，附带多张截图并验证单轮最多 3 张上限及增量上下文精简
    const turn2Res = await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        systemPrompt: '你是浏览器智能体主系统指令',
        tools,
        messages: [
          {
            role: 'user',
            parts: [
              { type: 'text', text: '查看当前登录按钮' },
              { type: 'image', mimeType: 'image/png', dataBase64: 'dXNlcl9pbWc=' }
            ]
          },
          {
            role: 'assistant',
            parts: [
              { type: 'text', text: turn1Res.text },
              { type: 'tool_call', call: turn1Res.toolCalls[0] }
            ]
          },
          {
            role: 'tool',
            parts: [
              {
                type: 'tool_result',
                toolCallId: turn1Res.toolCalls[0].id,
                toolName: 'read_page',
                ok: true,
                text: '- button "登录" [ref=ref_1]',
                imageBase64: 'aW1nMQ==',
                imageMimeType: 'image/png'
              },
              {
                type: 'tool_result',
                toolCallId: 'c2',
                toolName: 'computer',
                ok: true,
                text: 'screenshot 2',
                imageBase64: 'aW1nMg==',
                imageMimeType: 'image/jpeg'
              },
              {
                type: 'tool_result',
                toolCallId: 'c3',
                toolName: 'computer',
                ok: true,
                text: 'screenshot 3',
                imageBase64: 'aW1nMw==',
                imageMimeType: 'image/png'
              },
              {
                type: 'tool_result',
                toolCallId: 'c4',
                toolName: 'computer',
                ok: true,
                text: 'screenshot 4',
                imageBase64: 'aW1nNA==',
                imageMimeType: 'image/png'
              }
            ]
          }
        ]
      },
      () => {},
      {
        queryTabs: async () => [
          { id: 12, url: 'https://gemini.google.com/app', active: true } as chrome.tabs.Tab
        ],
        executeScript: executeScript as never,
        pollIntervalMs: 5,
        maxPollTimeoutMs: 2000
      }
    );

    expect(turn2Res.stopReason).toBe('end_turn');
    expect(turn2Res.text).toBe('已看到页面中的登录按钮。');
    expect(submittedPayloads[1].prompt).toContain('[工具执行结果]');
    expect(submittedPayloads[1].prompt).toContain('button "登录"');
    expect(submittedPayloads[1].prompt).not.toContain('你是浏览器智能体主系统指令');
    expect(submittedPayloads[1].prompt).not.toContain('可用工具清单');
    expect(submittedPayloads[1].images).toEqual([
      { dataBase64: 'aW1nMg==', mimeType: 'image/jpeg', name: 'computer-2.jpg' },
      { dataBase64: 'aW1nMw==', mimeType: 'image/png', name: 'computer-3.png' },
      { dataBase64: 'aW1nNA==', mimeType: 'image/png', name: 'computer-4.png' }
    ]);
  });

  it('基线变化或超长历史时回退完整提示词并按预算截断早期历史', async () => {
    const prompts: string[] = [];
    let probeBaseline = 1;

    const executeScript = vi.fn(
      async (_tabId: number, fn: { name?: string }, args?: unknown[]) => {
        if (fn.name === 'probePageInTab') {
          return { ready: true, baselineCount: probeBaseline };
        }
        if (typeof args?.[0] === 'string') {
          prompts.push(args[0]);
          return { ok: true, baselineCount: 0, baselineLastText: '' };
        }
        return { text: '收到', generating: false, count: 1 };
      }
    );

    const tools = ALL_ENGINE_TOOLS.slice(0, 2).map((t) => t.definition);
    await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        systemPrompt: '系统指令',
        tools,
        messages: [{ role: 'user', parts: [{ type: 'text', text: '初始任务' }] }]
      },
      () => {},
      {
        queryTabs: async () => [{ id: 33, active: true } as chrome.tabs.Tab],
        executeScript: executeScript as never,
        pollIntervalMs: 5,
        maxPollTimeoutMs: 2000
      }
    );

    // 模拟用户在网页端刷新了会话（baselineCount 不再是 1）且历史超长
    probeBaseline = 0;
    const hugeBody = '历史片段-'.repeat(3000);
    await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        systemPrompt: '系统指令',
        tools,
        messages: [
          { role: 'user', parts: [{ type: 'text', text: '初始任务' }] },
          { role: 'assistant', parts: [{ type: 'text', text: hugeBody }] },
          { role: 'user', parts: [{ type: 'text', text: '中间追问' }] },
          { role: 'assistant', parts: [{ type: 'text', text: hugeBody }] },
          { role: 'user', parts: [{ type: 'text', text: '最新待处理问题' }] }
        ]
      },
      () => {},
      {
        queryTabs: async () => [{ id: 33, active: true } as chrome.tabs.Tab],
        executeScript: executeScript as never,
        pollIntervalMs: 5,
        maxPollTimeoutMs: 2000
      }
    );

    expect(prompts[1]).toContain('系统指令');
    expect(prompts[1]).toContain('初始任务');
    expect(prompts[1]).toContain('最新待处理问题');
    expect(prompts[1]).toContain('已省略中间');
    expect(prompts[1].length).toBeLessThanOrEqual(24_000);
  });

  it('在真实 DOM 中注入图片与文本，并还原 code-block/pre Markdown 与工具调用', async () => {
    document.body.innerHTML = `
      <rich-textarea>
        <div contenteditable="true" role="textbox"></div>
      </rich-textarea>
      <input type="file" />
      <button class="send-button" type="button">Send</button>
    `;

    const editor = document.querySelector('[contenteditable="true"]') as HTMLElement;
    const sendBtn = document.querySelector('.send-button') as HTMLButtonElement;
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;

    let pastedFiles = 0;
    let fileInputEvents = 0;
    editor.addEventListener('paste', (ev) => {
      const ce = ev as ClipboardEvent;
      pastedFiles = ce.clipboardData?.files.length ?? 0;
    });
    fileInput.addEventListener('change', () => {
      fileInputEvents += 1;
    });

    sendBtn.addEventListener('click', () => {
      const resp = document.createElement('model-response');
      resp.innerHTML = `
        <div class="model-response-text">
          <h2>执行结果</h2>
          <p>请参考 <a href="https://example.com">文档</a> 中的 <code>read_page</code> 与 <strong>核心</strong> 步骤：</p>
          <ul><li>第一步</li><li><em>第二步</em></li></ul>
          <blockquote>注意安全边界</blockquote>
          <code-block>
            <div class="code-block-decoration">
              <span>gemini_tool_call</span>
              <button aria-label="Copy code">Copy code</button>
            </div>
            <pre><code>{"name":"read_page","args":{"filter":"interactive"}}</code></pre>
          </code-block>
          <pre><code class="language-json">{"name":"find","args":{"query":"登录"}}</code></pre>
          <pre><code class="language-json">{"name":"示例对象","role":"guest"}</code></pre>
          <div class="response-container-footer">
            <button aria-label="Copy">Copy</button>
            <button aria-label="Good response">Like</button>
          </div>
        </div>
      `;
      document.body.appendChild(resp);
    });

    const executeScript = vi.fn(
      async (
        _tabId: number,
        fn: (...args: unknown[]) => unknown,
        args: unknown[] = []
      ) => fn(...args)
    );

    const res = await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        tools: ALL_ENGINE_TOOLS.slice(0, 3).map((t) => t.definition),
        messages: [
          {
            role: 'user',
            parts: [
              { type: 'text', text: '分析截图并调用工具' },
              {
                type: 'image',
                mimeType: 'image/png',
                dataBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
              }
            ]
          }
        ]
      },
      () => {},
      {
        queryTabs: async () => [{ id: 66, active: true } as chrome.tabs.Tab],
        executeScript: executeScript as never,
        pollIntervalMs: 5,
        maxPollTimeoutMs: 2000
      }
    );

    expect(pastedFiles).toBe(1);
    expect(fileInputEvents).toBe(1);
    expect(editor.textContent).toContain('分析截图并调用工具');
    expect(res.stopReason).toBe('tool_use');
    expect(res.toolCalls).toHaveLength(2);
    expect(res.toolCalls.map((c) => c.name)).toEqual(['read_page', 'find']);
    expect(res.text).toContain('## 执行结果');
    expect(res.text).toContain('[文档](https://example.com)');
    expect(res.text).toContain('`read_page`');
    expect(res.text).toContain('**核心**');
    expect(res.text).toContain('- 第一步');
    expect(res.text).toContain('> 注意安全边界');
    expect(res.text).toContain('{"name":"示例对象","role":"guest"}');
    expect(res.text).not.toContain('Copy code');
    expect(res.text).not.toContain('Good response');
    expect(res.text).not.toContain('"filter":"interactive"');
  });

  it('extractPromptToolCalls 兼容剥离语言头的 json/无头代码块并保护普通示例 JSON', () => {
    const raw = [
      '前置说明',
      '```',
      '{"name":"read_page","args":{"filter":"all"}}',
      '```',
      '```json',
      '{"name":"Alice","age":20}',
      '```',
      '```json',
      '{"name":"click","args":{"ref":"ref_1"}}',
      '```'
    ].join('\n');

    const { cleanText, toolCalls } = extractPromptToolCalls(raw, {
      allowedToolNames: new Set(['read_page', 'click']),
      idPrefix: 'web_call'
    });

    expect(toolCalls).toHaveLength(2);
    expect(toolCalls[0].name).toBe('read_page');
    expect(toolCalls[1].name).toBe('click');
    expect(toolCalls[0].id).toMatch(/^web_call_1_/);
    expect(cleanText).toContain('前置说明');
    expect(cleanText).toContain('"name":"Alice"');
    expect(cleanText).not.toContain('"filter":"all"');
  });

  it('缺失标签页或未登录时支持前台引导、防重复开页及 openOrFocusWebBridgeTab', async () => {
    // 1. 无 createTab 时提示手动打开并登录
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
    ).rejects.toThrow('未检测到已打开的网页会话标签页，请先在浏览器标签页手动打开并登录。');

    // 2. 有 createTab 时打开引导页并防重复开页
    let storedTab: chrome.tabs.Tab | undefined;
    const createTab = vi.fn(async () => {
      storedTab = {
        id: 201,
        url: 'https://accounts.google.com/v3/signin',
        windowId: 5,
        active: true
      } as chrome.tabs.Tab;
      return storedTab;
    });
    const getTab = vi.fn(async (id: number) => (id === 201 ? storedTab : undefined));
    const updateTab = vi.fn(async (id: number) => ({ ...storedTab, id } as chrome.tabs.Tab));
    const updateWindow = vi.fn(async (id: number) => ({ id } as chrome.windows.Window));

    const firstOpen = await openOrFocusWebBridgeTab({
      queryTabs: async () => [],
      getTab,
      createTab,
      updateTab,
      updateWindow
    });
    expect(firstOpen).toEqual({ tabId: 201, opened: true, state: 'opened' });
    expect(createTab).toHaveBeenCalledTimes(1);

    // 再次调用时标签页已跳转到 Google 登录页，应复用并聚焦而不再开新页
    const secondOpen = await openOrFocusWebBridgeTab({
      queryTabs: async () => [],
      getTab,
      createTab,
      updateTab,
      updateWindow
    });
    expect(secondOpen).toEqual({ tabId: 201, opened: false, state: 'needs_login' });
    expect(createTab).toHaveBeenCalledTimes(1);
    expect(updateTab).toHaveBeenCalledWith(201, { active: true });
    expect(updateWindow).toHaveBeenCalledWith(5, { focused: true });

    // ping 在已有未登录标签页时保留“尚未登录”并前置引导
    const pingNeedsLogin = await pingGeminiWebBridgeProvider(WEB_BRIDGE_PROVIDER, {
      queryTabs: async () => [],
      getTab,
      createTab,
      updateTab,
      updateWindow
    });
    expect(pingNeedsLogin.ok).toBe(false);
    expect(pingNeedsLogin.error).toContain('尚未登录');

    // 3. 页面内探测未登录时触发焦点切换并抛出 401
    await expect(
      streamGeminiWebBridgeCompletion(
        {
          provider: WEB_BRIDGE_PROVIDER,
          modelId: 'gemini-web-session',
          messages: [{ role: 'user', parts: [{ type: 'text', text: '你好' }] }]
        },
        () => {},
        {
          queryTabs: async () => [
            {
              id: 2,
              url: 'https://gemini.google.com/app',
              windowId: 9,
              active: false
            } as chrome.tabs.Tab
          ],
          updateTab,
          updateWindow,
          executeScript: (async () => ({ ok: false, reason: 'not_logged_in' })) as never
        }
      )
    ).rejects.toThrow('尚未登录');
    expect(updateTab).toHaveBeenCalledWith(2, { active: true });
    expect(updateWindow).toHaveBeenCalledWith(9, { focused: true });

    // 4. 多个标签页时优先选非登录跳转页，openOrFocusWebBridgeTab 返回 ready
    const readyOpen = await openOrFocusWebBridgeTab({
      queryTabs: async () => [
        {
          id: 301,
          url: 'https://accounts.google.com/ServiceLogin',
          active: true,
          windowId: 1
        } as chrome.tabs.Tab,
        {
          id: 302,
          url: 'https://gemini.google.com/app',
          active: false,
          windowId: 1
        } as chrome.tabs.Tab
      ],
      updateTab,
      updateWindow,
      executeScript: (async () => ({ ready: true, baselineCount: 0 })) as never
    });
    expect(readyOpen).toEqual({ tabId: 302, opened: false, state: 'ready' });
  });

  it('支持 AbortSignal 立即中止与超时报错，且 fetchGeminiWebBridgeModels 声明视觉与工具能力', async () => {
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

    await expect(
      streamGeminiWebBridgeCompletion(
        {
          provider: WEB_BRIDGE_PROVIDER,
          modelId: 'gemini-web-session',
          messages: [{ role: 'user', parts: [{ type: 'text', text: '超时测试' }] }]
        },
        () => {},
        {
          queryTabs: async () => [{ id: 10, active: true } as chrome.tabs.Tab],
          executeScript: (async (_tabId: number, _fn: unknown, args?: unknown[]) => {
            if (typeof args?.[0] === 'string') {
              return { ok: true, baselineCount: 0, baselineLastText: '' };
            }
            return { text: '', generating: true, count: 0 };
          }) as never,
          pollIntervalMs: 5,
          maxPollTimeoutMs: 20
        }
      )
    ).rejects.toThrow('等待网页会话返回超时');

    const modelsRes = await fetchGeminiWebBridgeModels(WEB_BRIDGE_PROVIDER);
    expect(modelsRes.ok).toBe(true);
    expect(modelsRes.models[0].id).toBe('gemini-web-session');
    expect(modelsRes.models[0].capabilities).toEqual(['vision', 'tools']);

    const defaultModelsRes = await fetchGeminiWebBridgeModels({
      ...WEB_BRIDGE_PROVIDER,
      models: []
    });
    expect(defaultModelsRes.models[0].capabilities).toEqual(['vision', 'tools']);
  });
});
