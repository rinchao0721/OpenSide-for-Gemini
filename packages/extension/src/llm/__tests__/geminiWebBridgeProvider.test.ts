import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LlmStreamEvent, ProviderConfig } from '@gemini-chrome/shared';
import { ALL_ENGINE_TOOLS } from '../../engine/toolRegistry';
import { extractPromptToolCalls } from '../providers/promptToolProtocol';
import {
  buildWebBridgeConversationUrl,
  extractWebConversationId,
  fetchGeminiWebBridgeModels,
  openOrFocusWebBridgeTab,
  pingGeminiWebBridgeProvider,
  releaseWebBridgeSessionTab,
  resetWebBridgeStateForTesting,
  streamGeminiWebBridgeCompletion,
  type WebBridgeDeps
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
    expect(updateTab).toHaveBeenCalledWith(88, { autoDiscardable: false });
    expect(updateTab).not.toHaveBeenCalledWith(
      88,
      expect.objectContaining({ active: true })
    );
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

  it('buildWebBridgeConversationUrl 与 extractWebConversationId 正确解析并校验会话 URL', () => {
    expect(buildWebBridgeConversationUrl()).toBe('https://gemini.google.com/app');
    expect(buildWebBridgeConversationUrl('conv_12ab')).toBe(
      'https://gemini.google.com/app/conv_12ab'
    );
    expect(extractWebConversationId('https://gemini.google.com/app/abcd1234')).toBe(
      'abcd1234'
    );
    expect(
      extractWebConversationId('https://gemini.google.com/u/1/app/chat_99-xyz?hl=zh#top')
    ).toBe('chat_99-xyz');
    expect(extractWebConversationId('https://gemini.google.com/app')).toBeUndefined();
    expect(extractWebConversationId('https://gemini.google.com/app/abc')).toBeUndefined();
    expect(
      extractWebConversationId('https://accounts.google.com/app/abcd1234')
    ).toBeUndefined();
  });

  it('带 sessionId 时后台静默按需开页、策略 B 复用、返回 webConversationId 并精准释放临时页', async () => {
    let tabStatus: 'loading' | 'complete' = 'loading';
    let editorMounted = false;
    let probeChecks = 0;
    let currentTabUrl = 'https://gemini.google.com/app';
    let pollStep = 0;

    const createTab = vi.fn(async (props: chrome.tabs.CreateProperties) => {
      expect(props).toEqual({ url: 'https://gemini.google.com/app', active: false });
      return { id: 501, url: props.url, active: false, status: 'loading' } as chrome.tabs.Tab;
    });
    const getTab = vi.fn(async (tabId: number) => {
      if (tabId !== 501) return undefined;
      return { id: 501, url: currentTabUrl, active: false, status: tabStatus } as chrome.tabs.Tab;
    });
    const removeTab = vi.fn(async () => {});
    const onEphemeralTabCreated = vi.fn();

    const executeScript = vi.fn(
      async (_tabId: number, fn: { name?: string }, args?: unknown[]) => {
        if (fn.name === 'probePageInTab') {
          probeChecks += 1;
          if (!editorMounted) {
            editorMounted = true;
            return { ready: false, reason: 'no_editor' };
          }
          return { ready: true, baselineCount: pollStep > 0 ? 1 : 0 };
        }
        if (typeof args?.[0] === 'string') {
          pollStep = 0;
          return { ok: true, baselineCount: 0, baselineLastText: '' };
        }
        pollStep += 1;
        currentTabUrl = 'https://gemini.google.com/app/conv_8899aa';
        return {
          text: args?.[0] === 0 ? '首轮后台回答' : '二轮复用同页回答',
          generating: false,
          count: 1,
          pageUrl: currentTabUrl
        };
      }
    );

    setTimeout(() => {
      tabStatus = 'complete';
    }, 10);

    const res1 = await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        sessionId: 'sess-alpha',
        onEphemeralTabCreated,
        messages: [{ role: 'user', parts: [{ type: 'text', text: '第一问' }] }]
      },
      () => {},
      {
        queryTabs: async () => [],
        getTab,
        createTab,
        removeTab,
        executeScript: executeScript as never,
        loadPollIntervalMs: 5,
        waitForTabLoadMs: 500,
        pollIntervalMs: 5,
        maxPollTimeoutMs: 500
      }
    );

    expect(createTab).toHaveBeenCalledTimes(1);
    expect(onEphemeralTabCreated).toHaveBeenCalledWith(501);
    expect(probeChecks).toBeGreaterThanOrEqual(2);
    expect(res1.text).toBe('首轮后台回答');
    expect(res1.webConversationId).toBe('conv_8899aa');

    // 同会话连续追问直接复用标签 501，不重复开页也不重新加载
    const res2 = await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        sessionId: 'sess-alpha',
        webConversationId: 'conv_8899aa',
        messages: [
          { role: 'user', parts: [{ type: 'text', text: '第一问' }] },
          { role: 'assistant', parts: [{ type: 'text', text: '首轮后台回答' }] },
          { role: 'user', parts: [{ type: 'text', text: '第二问' }] }
        ]
      },
      () => {},
      {
        queryTabs: async () => [],
        getTab,
        createTab,
        removeTab,
        executeScript: executeScript as never,
        pollIntervalMs: 5,
        maxPollTimeoutMs: 500
      }
    );

    expect(createTab).toHaveBeenCalledTimes(1);
    expect(res2.webConversationId).toBe('conv_8899aa');

    // 释放该会话关联的自建临时页应调用 removeTab
    expect(await releaseWebBridgeSessionTab('sess-alpha', { removeTab })).toBe(true);
    expect(removeTab).toHaveBeenCalledWith(501);

    // 用户原有标签页绑定后调用 releaseWebBridgeSessionTab 绝不会关闭
    await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        sessionId: 'sess-user-owned',
        webConversationId: 'user_conv_1',
        messages: [{ role: 'user', parts: [{ type: 'text', text: '续聊' }] }]
      },
      () => {},
      {
        queryTabs: async () => [
          {
            id: 777,
            url: 'https://gemini.google.com/app/user_conv_1',
            active: false,
            status: 'complete'
          } as chrome.tabs.Tab
        ],
        getTab: async () =>
          ({
            id: 777,
            url: 'https://gemini.google.com/app/user_conv_1',
            status: 'complete'
          }) as chrome.tabs.Tab,
        createTab,
        removeTab,
        executeScript: executeScript as never,
        pollIntervalMs: 5,
        maxPollTimeoutMs: 500
      }
    );
    expect(await releaseWebBridgeSessionTab('sess-user-owned', { removeTab })).toBe(false);
    expect(removeTab).toHaveBeenCalledTimes(1);
  });

  it('带 webConversationId 重开历史 /app/<id> 时仅注入系统/工具协议与尾部最新消息', async () => {
    const prompts: string[] = [];
    const createTab = vi.fn(async (props: chrome.tabs.CreateProperties) => {
      expect(props.url).toBe('https://gemini.google.com/app/hist_conv_99');
      expect(props.active).toBe(false);
      return { id: 601, url: props.url, active: false, status: 'complete' } as chrome.tabs.Tab;
    });
    const executeScript = vi.fn(
      async (_tabId: number, fn: { name?: string }, args?: unknown[]) => {
        if (fn.name === 'probePageInTab') {
          return { ready: true, baselineCount: 4 };
        }
        if (typeof args?.[0] === 'string') {
          prompts.push(args[0]);
          return { ok: true, baselineCount: 4, baselineLastText: '' };
        }
        return {
          text: '已结合既有网页历史回答最新追问。',
          generating: false,
          count: 5,
          pageUrl: 'https://gemini.google.com/app/hist_conv_99'
        };
      }
    );

    const tools = ALL_ENGINE_TOOLS.slice(0, 1).map((t) => t.definition);
    const res = await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        sessionId: 'sess-resume',
        webConversationId: 'hist_conv_99',
        systemPrompt: '主系统规则',
        tools,
        messages: [
          { role: 'user', parts: [{ type: 'text', text: '旧问题A-不应重复发送' }] },
          { role: 'assistant', parts: [{ type: 'text', text: '旧回答A-不应重复发送' }] },
          { role: 'user', parts: [{ type: 'text', text: '最新追问B' }] }
        ]
      },
      () => {},
      {
        queryTabs: async () => [],
        getTab: async () =>
          ({
            id: 601,
            url: 'https://gemini.google.com/app/hist_conv_99',
            status: 'complete'
          }) as chrome.tabs.Tab,
        createTab,
        executeScript: executeScript as never,
        loadPollIntervalMs: 5,
        waitForTabLoadMs: 500,
        pollIntervalMs: 5,
        maxPollTimeoutMs: 500
      }
    );

    expect(createTab).toHaveBeenCalledTimes(1);
    expect(prompts[0]).toContain('主系统规则');
    expect(prompts[0]).toContain('read_page');
    expect(prompts[0]).toContain('最新追问B');
    expect(prompts[0]).not.toContain('旧问题A-不应重复发送');
    expect(prompts[0]).not.toContain('旧回答A-不应重复发送');
    expect(res.webConversationId).toBe('hist_conv_99');
  });

  it('后台临时页跳转登录页时移出临时托管并切前台引导；ping 探测无残余标签页', async () => {
    const removeTab = vi.fn(async () => {});
    const updateTab = vi.fn(async () => ({ id: 701 } as chrome.tabs.Tab));
    const updateWindow = vi.fn(async () => ({ id: 3 } as chrome.windows.Window));

    // 1. 后台开页跳转 accounts.google.com：移出 ephemeral、切前台并保留登录页不被释放关闭
    const createLoginTab = vi.fn(async () => ({
      id: 701,
      url: 'https://accounts.google.com/v3/signin',
      windowId: 3,
      active: false,
      status: 'complete'
    }) as chrome.tabs.Tab);

    await expect(
      streamGeminiWebBridgeCompletion(
        {
          provider: WEB_BRIDGE_PROVIDER,
          modelId: 'gemini-web-session',
          sessionId: 'sess-login-redirect',
          messages: [{ role: 'user', parts: [{ type: 'text', text: '你好' }] }]
        },
        () => {},
        {
          queryTabs: async () => [],
          getTab: async () =>
            ({
              id: 701,
              url: 'https://accounts.google.com/v3/signin',
              windowId: 3,
              status: 'complete'
            }) as chrome.tabs.Tab,
          createTab: createLoginTab,
          updateTab,
          updateWindow,
          removeTab,
          loadPollIntervalMs: 5,
          waitForTabLoadMs: 200
        }
      )
    ).rejects.toThrow('尚未登录');

    expect(updateTab).toHaveBeenCalledWith(701, { active: true });
    expect(updateWindow).toHaveBeenCalledWith(3, { focused: true });
    expect(await releaseWebBridgeSessionTab('sess-login-redirect', { removeTab })).toBe(false);
    expect(removeTab).not.toHaveBeenCalled();

    // 2. ping 后台探测成功时立即关闭临时页不留残余
    resetWebBridgeStateForTesting();
    const createProbeTab = vi.fn(async (props: chrome.tabs.CreateProperties) => {
      expect(props).toEqual({ url: 'https://gemini.google.com/app', active: false });
      return { id: 702, url: props.url, active: false, status: 'complete' } as chrome.tabs.Tab;
    });

    const pingOk = await pingGeminiWebBridgeProvider(WEB_BRIDGE_PROVIDER, {
      queryTabs: async () => [],
      getTab: async () =>
        ({ id: 702, url: 'https://gemini.google.com/app', status: 'complete' }) as chrome.tabs.Tab,
      createTab: createProbeTab,
      removeTab,
      executeScript: (async () => ({ ready: true })) as never,
      loadPollIntervalMs: 5,
      waitForTabLoadMs: 200
    });

    expect(pingOk.ok).toBe(true);
    expect(pingOk.message).toBe('已验证网页会话可用，对话时将按需在后台静默运行');
    expect(removeTab).toHaveBeenCalledWith(702);

    // 3. ping 后台探测未登录时保留并切换至前台引导，不调用 removeTab
    const pingNeedLogin = await pingGeminiWebBridgeProvider(WEB_BRIDGE_PROVIDER, {
      queryTabs: async () => [],
      getTab: async () =>
        ({
          id: 703,
          url: 'https://accounts.google.com/ServiceLogin',
          windowId: 8,
          status: 'complete'
        }) as chrome.tabs.Tab,
      createTab: async () =>
        ({
          id: 703,
          url: 'https://gemini.google.com/app',
          windowId: 8,
          active: false
        }) as chrome.tabs.Tab,
      updateTab,
      updateWindow,
      removeTab,
      loadPollIntervalMs: 5,
      waitForTabLoadMs: 200
    });
    expect(pingNeedLogin.ok).toBe(false);
    expect(pingNeedLogin.error).toContain('尚未登录');
    expect(removeTab).not.toHaveBeenCalledWith(703);
    expect(updateTab).toHaveBeenCalledWith(703, { active: true });
  });

  it('同标签并发互斥排队，并在 frozen 冻结延寿与标签被关闭/discarded 时准确容错', async () => {
    // 1. 同标签并发串行互斥
    const order: string[] = [];
    let callIdx = 0;
    const executeConcurrent = vi.fn(
      async (_tabId: number, fn: { name?: string }, args?: unknown[]) => {
        if (fn.name === 'probePageInTab') {
          return { ready: true, baselineCount: 1 };
        }
        if (typeof args?.[0] === 'string') {
          callIdx += 1;
          const idx = callIdx;
          order.push(`submit-${idx}`);
          return { ok: true, baselineCount: idx - 1, baselineLastText: '' };
        }
        await new Promise((r) => setTimeout(r, 15));
        order.push(`poll-${callIdx}`);
        return { text: `回复-${callIdx}`, generating: false, count: callIdx };
      }
    );

    const [c1, c2] = await Promise.all([
      streamGeminiWebBridgeCompletion(
        {
          provider: WEB_BRIDGE_PROVIDER,
          modelId: 'gemini-web-session',
          messages: [{ role: 'user', parts: [{ type: 'text', text: '并发A' }] }]
        },
        () => {},
        {
          queryTabs: async () => [{ id: 801, active: false } as chrome.tabs.Tab],
          executeScript: executeConcurrent as never,
          pollIntervalMs: 5,
          maxPollTimeoutMs: 500
        }
      ),
      streamGeminiWebBridgeCompletion(
        {
          provider: WEB_BRIDGE_PROVIDER,
          modelId: 'gemini-web-session',
          messages: [{ role: 'user', parts: [{ type: 'text', text: '并发B' }] }]
        },
        () => {},
        {
          queryTabs: async () => [{ id: 801, active: false } as chrome.tabs.Tab],
          executeScript: executeConcurrent as never,
          pollIntervalMs: 5,
          maxPollTimeoutMs: 500
        }
      )
    ]);

    expect(c1.text).toBe('回复-1');
    expect(c2.text).toBe('回复-2');
    expect(order.indexOf('submit-2')).toBeGreaterThan(order.indexOf('poll-1'));

    // 2. Chrome 132+ frozen 状态刷新活跃时间，越过短 idleSilenceMs 后仍能恢复拿到答案
    let getTabCalls = 0;
    const frozenRes = await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        messages: [{ role: 'user', parts: [{ type: 'text', text: '冻结恢复测试' }] }]
      },
      () => {},
      {
        queryTabs: async () => [{ id: 802, active: false } as chrome.tabs.Tab],
        getTab: async () => {
          getTabCalls += 1;
          return {
            id: 802,
            url: 'https://gemini.google.com/app/frozen_ok',
            frozen: getTabCalls <= 4
          } as chrome.tabs.Tab & { frozen?: boolean };
        },
        executeScript: (async (_tabId: number, _fn: unknown, args?: unknown[]) => {
          if (typeof args?.[0] === 'string') {
            return { ok: true, baselineCount: 0, baselineLastText: '' };
          }
          return { text: '解冻后完整答复', generating: false, count: 1 };
        }) as never,
        pollIntervalMs: 12,
        maxPollTimeoutMs: 30,
        maxGenerationMs: 500
      }
    );
    expect(getTabCalls).toBeGreaterThanOrEqual(5);
    expect(frozenRes.text).toBe('解冻后完整答复');
    expect(frozenRes.webConversationId).toBe('frozen_ok');

    // 3. 轮询期间标签被关闭 -> 立即报清晰中文错误
    let pollBeforeClose = 0;
    await expect(
      streamGeminiWebBridgeCompletion(
        {
          provider: WEB_BRIDGE_PROVIDER,
          modelId: 'gemini-web-session',
          messages: [{ role: 'user', parts: [{ type: 'text', text: '关页测试' }] }]
        },
        () => {},
        {
          queryTabs: async () => [{ id: 803, active: false } as chrome.tabs.Tab],
          getTab: async () => {
            pollBeforeClose += 1;
            return pollBeforeClose >= 2
              ? undefined
              : ({ id: 803, url: 'https://gemini.google.com/app' } as chrome.tabs.Tab);
          },
          executeScript: (async (_tabId: number, _fn: unknown, args?: unknown[]) => {
            if (typeof args?.[0] === 'string') {
              return { ok: true, baselineCount: 0, baselineLastText: '' };
            }
            return { text: '', generating: true, count: 0 };
          }) as never,
          pollIntervalMs: 5,
          maxPollTimeoutMs: 500
        }
      )
    ).rejects.toThrow('网页桥接临时标签页已被关闭，请重新发送。');

    // 4. 轮询期间标签被 Chrome 休眠释放 (discarded: true) -> 报可读错误
    await expect(
      streamGeminiWebBridgeCompletion(
        {
          provider: WEB_BRIDGE_PROVIDER,
          modelId: 'gemini-web-session',
          messages: [{ role: 'user', parts: [{ type: 'text', text: '休眠测试' }] }]
        },
        () => {},
        {
          queryTabs: async () => [{ id: 804, active: false } as chrome.tabs.Tab],
          getTab: async () =>
            ({
              id: 804,
              url: 'https://gemini.google.com/app',
              discarded: true
            }) as chrome.tabs.Tab,
          executeScript: (async (_tabId: number, _fn: unknown, args?: unknown[]) => {
            if (typeof args?.[0] === 'string') {
              return { ok: true, baselineCount: 0, baselineLastText: '' };
            }
            return { text: '', generating: true, count: 0 };
          }) as never,
          pollIntervalMs: 5,
          maxPollTimeoutMs: 500
        }
      )
    ).rejects.toThrow('discarded');
  });

  it('控制台触发 AbortSignal 中止时同步点击网页端停止按钮，且提交时不误触处于停止态的 send-button', async () => {
    document.body.innerHTML = `
      <rich-textarea>
        <div contenteditable="true" role="textbox"></div>
      </rich-textarea>
      <button class="send-button" aria-label="Send message" type="button">Send</button>
    `;

    const sendBtn = document.querySelector('.send-button') as HTMLButtonElement;
    let webGenerating = false;
    let sendClicks = 0;
    let stopClicks = 0;

    sendBtn.addEventListener('click', () => {
      if (sendBtn.getAttribute('aria-label') === 'Stop response') {
        stopClicks += 1;
        webGenerating = false;
        sendBtn.setAttribute('aria-label', 'Send message');
        sendBtn.classList.remove('stop');
        return;
      }
      sendClicks += 1;
      webGenerating = true;
      sendBtn.setAttribute('aria-label', 'Stop response');
      sendBtn.classList.add('stop');
      const resp = document.createElement('model-response');
      resp.innerHTML = '<div class="model-response-text"><p>正在输出内容...</p></div>';
      document.body.appendChild(resp);
    });

    const controller = new AbortController();
    const executeScript = vi.fn(
      async (
        _tabId: number,
        fn: (...args: unknown[]) => unknown,
        args: unknown[] = []
      ) => {
        const res = await fn(...args);
        if (fn.name === 'pollResponseInTab' && !controller.signal.aborted) {
          controller.abort();
        }
        return res;
      }
    );

    const abortedRes = await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        signal: controller.signal,
        messages: [{ role: 'user', parts: [{ type: 'text', text: '测试同步停止' }] }]
      },
      () => {},
      {
        queryTabs: async () => [
          {
            id: 901,
            url: 'https://gemini.google.com/app/stopSync123',
            active: false
          } as chrome.tabs.Tab
        ],
        executeScript: executeScript as never,
        pollIntervalMs: 5,
        maxPollTimeoutMs: 2000
      }
    );

    expect(abortedRes.stopReason).toBe('aborted');
    expect(abortedRes.webConversationId).toBe('stopSync123');
    expect(sendClicks).toBe(1);
    expect(stopClicks).toBe(1);
    expect(webGenerating).toBe(false);

    // 验证当网页仅存在处于停止态的 .send-button（非发送态）时，提交不会误点停止按钮
    sendBtn.setAttribute('aria-label', 'Stop response');
    sendBtn.classList.add('stop');
    const editor = document.querySelector('[contenteditable="true"]') as HTMLElement;
    let enterPressed = false;
    editor.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        enterPressed = true;
        sendBtn.setAttribute('aria-label', 'Send message');
        sendBtn.classList.remove('stop');
      }
    });

    const controller2 = new AbortController();
    const nextRes = await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        signal: controller2.signal,
        messages: [{ role: 'user', parts: [{ type: 'text', text: '再次发送' }] }]
      },
      () => {},
      {
        queryTabs: async () => [
          {
            id: 901,
            url: 'https://gemini.google.com/app/stopSync123',
            active: false
          } as chrome.tabs.Tab
        ],
        executeScript: (async (
          _tabId: number,
          fn: (...args: unknown[]) => unknown,
          args: unknown[] = []
        ) => {
          const out = await fn(...args);
          if (fn.name === 'pollResponseInTab') {
            controller2.abort();
          }
          return out;
        }) as never,
        pollIntervalMs: 5,
        maxPollTimeoutMs: 2000
      }
    );

    expect(nextRes.stopReason).toBe('aborted');
    expect(enterPressed).toBe(true);
    expect(stopClicks).toBe(1);
  });

  it('MAIN 世界可见性保活补丁正确覆写可见性、拦截切后台事件且不影响元素焦点', async () => {
    let capturedMainFn: (() => unknown) | undefined;
    await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        sessionId: 'sess-keepalive-main',
        messages: [{ role: 'user', parts: [{ type: 'text', text: '保活验证' }] }]
      },
      () => {},
      {
        queryTabs: async () => [],
        createTab: async () =>
          ({
            id: 910,
            url: 'https://gemini.google.com/app',
            active: false,
            status: 'complete'
          }) as chrome.tabs.Tab,
        getTab: async () =>
          ({
            id: 910,
            url: 'https://gemini.google.com/app',
            active: false,
            status: 'complete'
          }) as chrome.tabs.Tab,
        executeMainWorldScript: vi.fn(async (_tabId: number, fn: () => unknown) => {
          capturedMainFn = fn;
          return undefined;
        }),
        executeScript: (async (_tabId: number, fn: { name?: string }, args?: unknown[]) => {
          if (fn.name === 'probePageInTab') return { ready: true, baselineCount: 0 };
          if (typeof args?.[0] === 'string') {
            return { ok: true, baselineCount: 0, baselineLastText: '' };
          }
          return { text: 'ok', generating: false, count: 1 };
        }) as never,
        loadPollIntervalMs: 5,
        waitForTabLoadMs: 200,
        pollIntervalMs: 5,
        maxPollTimeoutMs: 200
      }
    );

    expect(typeof capturedMainFn).toBe('function');

    const origVisDesc = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    const origHiddenDesc = Object.getOwnPropertyDescriptor(document, 'hidden');
    const origWebkitVisDesc = Object.getOwnPropertyDescriptor(document, 'webkitVisibilityState');
    const origWebkitHiddenDesc = Object.getOwnPropertyDescriptor(document, 'webkitHidden');
    const origHasFocusDesc = Object.getOwnPropertyDescriptor(document, 'hasFocus');

    const docVisEvents: string[] = [];
    const docFreezeEvents: string[] = [];
    const winFocusEvents: string[] = [];
    const elemFocusEvents: string[] = [];
    const elemBlurEvents: string[] = [];

    const onDocVis = () => docVisEvents.push('visibilitychange');
    const onDocFreeze = () => docFreezeEvents.push('freeze');
    const onWinFocus = () => winFocusEvents.push('focus');

    document.addEventListener('visibilitychange', onDocVis);
    document.addEventListener('freeze', onDocFreeze);
    window.addEventListener('focus', onWinFocus);

    try {
      const firstInstall = capturedMainFn!() as { installed: boolean; pulsed: boolean };
      expect(firstInstall).toEqual({ installed: true, pulsed: true });
      expect(document.visibilityState).toBe('visible');
      expect(document.hidden).toBe(false);
      expect((document as unknown as { webkitVisibilityState?: string }).webkitVisibilityState).toBe(
        'visible'
      );
      expect((document as unknown as { webkitHidden?: boolean }).webkitHidden).toBe(false);
      expect(document.hasFocus()).toBe(true);
      expect(docVisEvents).toHaveLength(1);
      expect(winFocusEvents).toHaveLength(1);

      // 真实切后台 / freeze 事件应被捕获阶段拦截，不传达到页面监听器
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('visibilitychange'));
      document.dispatchEvent(new Event('freeze'));
      expect(docVisEvents).toHaveLength(1);
      expect(docFreezeEvents).toHaveLength(0);

      // 幂等再次调用应仅派发一次受控唤醒脉冲
      const secondPulse = capturedMainFn!() as { installed: boolean; pulsed: boolean };
      expect(secondPulse).toEqual({ installed: true, pulsed: true });
      expect(docVisEvents).toHaveLength(2);
      expect(winFocusEvents).toHaveLength(2);

      // 元素级 focus / blur 不应被全局拦截
      const input = document.createElement('input');
      document.body.appendChild(input);
      input.addEventListener('focus', () => elemFocusEvents.push('focus'));
      input.addEventListener('blur', () => elemBlurEvents.push('blur'));
      input.dispatchEvent(new Event('focus'));
      input.dispatchEvent(new Event('blur'));
      expect(elemFocusEvents).toEqual(['focus']);
      expect(elemBlurEvents).toEqual(['blur']);
    } finally {
      document.removeEventListener('visibilitychange', onDocVis);
      document.removeEventListener('freeze', onDocFreeze);
      window.removeEventListener('focus', onWinFocus);
      delete (window as unknown as Record<string, unknown>).__geminiBridgeVisibilityKeepalive__;
      const restoreProp = (prop: string, desc: PropertyDescriptor | undefined) => {
        if (desc) {
          Object.defineProperty(document, prop, desc);
        } else {
          delete (document as unknown as Record<string, unknown>)[prop];
        }
      };
      restoreProp('visibilityState', origVisDesc);
      restoreProp('hidden', origHiddenDesc);
      restoreProp('webkitVisibilityState', origWebkitVisDesc);
      restoreProp('webkitHidden', origWebkitHiddenDesc);
      restoreProp('hasFocus', origHasFocusDesc);
    }
  });

  it('建页、就绪与每次提交前统一设置 autoDiscardable: false 与保活注入，且已设为 false 时跳过冗余更新', async () => {
    const updateTab = vi.fn(async () => ({ id: 920 } as chrome.tabs.Tab));
    const executeMainWorldScript = vi.fn(async () => ({ installed: true, pulsed: true }));
    let turn = 0;

    await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        sessionId: 'sess-autodiscard',
        messages: [{ role: 'user', parts: [{ type: 'text', text: '首轮' }] }]
      },
      () => {},
      {
        queryTabs: async () => [],
        createTab: async () =>
          ({
            id: 920,
            url: 'https://gemini.google.com/app',
            active: false,
            autoDiscardable: true,
            status: 'complete'
          }) as chrome.tabs.Tab,
        getTab: async () =>
          ({
            id: 920,
            url: 'https://gemini.google.com/app/conv_ad1',
            active: false,
            autoDiscardable: turn >= 1 ? false : true,
            status: 'complete'
          }) as chrome.tabs.Tab,
        updateTab,
        executeMainWorldScript,
        executeScript: (async (_tabId: number, fn: { name?: string }, args?: unknown[]) => {
          if (fn.name === 'probePageInTab') return { ready: true, baselineCount: turn };
          if (typeof args?.[0] === 'string') {
            turn += 1;
            return { ok: true, baselineCount: 0, baselineLastText: '' };
          }
          return {
            text: 'ok',
            generating: false,
            count: 1,
            pageUrl: 'https://gemini.google.com/app/conv_ad1'
          };
        }) as never,
        loadPollIntervalMs: 5,
        waitForTabLoadMs: 200,
        pollIntervalMs: 5,
        maxPollTimeoutMs: 200
      }
    );

    expect(updateTab).toHaveBeenCalledTimes(1);
    expect(updateTab).toHaveBeenCalledWith(920, { autoDiscardable: false });
    expect(executeMainWorldScript.mock.calls.length).toBeGreaterThanOrEqual(2);

    // 复用同一标签且 autoDiscardable 已为 false 时不再重复调用 updateTab
    await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        sessionId: 'sess-autodiscard',
        webConversationId: 'conv_ad1',
        messages: [
          { role: 'user', parts: [{ type: 'text', text: '首轮' }] },
          { role: 'assistant', parts: [{ type: 'text', text: 'ok' }] },
          { role: 'user', parts: [{ type: 'text', text: '追问' }] }
        ]
      },
      () => {},
      {
        queryTabs: async () => [],
        getTab: async () =>
          ({
            id: 920,
            url: 'https://gemini.google.com/app/conv_ad1',
            active: false,
            autoDiscardable: false,
            status: 'complete'
          }) as chrome.tabs.Tab,
        updateTab,
        executeMainWorldScript,
        executeScript: (async (_tabId: number, fn: { name?: string }, args?: unknown[]) => {
          if (fn.name === 'probePageInTab') return { ready: true, baselineCount: 1 };
          if (typeof args?.[0] === 'string') {
            return { ok: true, baselineCount: 1, baselineLastText: '' };
          }
          return {
            text: 'second',
            generating: false,
            count: 2,
            pageUrl: 'https://gemini.google.com/app/conv_ad1'
          };
        }) as never,
        pollIntervalMs: 5,
        maxPollTimeoutMs: 200
      }
    );

    expect(updateTab).toHaveBeenCalledTimes(1);
  });

  it('阶段 1 零输出卡死达到 stallWakeupMs 时瞬时激活唤醒并切回原标签，出字后不触发重发', async () => {
    const updateCalls: Array<{ tabId: number; props: chrome.tabs.UpdateProperties }> = [];
    const updateTab = vi.fn(
      async (tabId: number, props: chrome.tabs.UpdateProperties) => {
        updateCalls.push({ tabId, props });
        return { id: tabId } as chrome.tabs.Tab;
      }
    );
    const updateWindow = vi.fn(async () => ({ id: 7 } as chrome.windows.Window));
    const reloadTab = vi.fn(async () => {});
    const executeMainWorldScript = vi.fn(async () => ({ installed: true, pulsed: true }));

    let woken = false;
    let submitCount = 0;

    const executeScript = vi.fn(
      async (_tabId: number, fn: { name?: string }, args?: unknown[]) => {
        if (fn.name === 'probePageInTab') {
          return { ready: true, baselineCount: 0 };
        }
        if (typeof args?.[0] === 'string') {
          submitCount += 1;
          return { ok: true, baselineCount: 0, baselineLastText: '' };
        }
        if (!woken) {
          if (
            updateCalls.some(
              (c) => c.tabId === 950 && c.props.active === true
            )
          ) {
            woken = true;
          }
          return { text: '', generating: true, count: 0 };
        }
        return { text: '唤醒后恢复流式吐字', generating: false, count: 1 };
      }
    );

    const res = await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        messages: [{ role: 'user', parts: [{ type: 'text', text: '测试阶段1唤醒' }] }]
      },
      () => {},
      {
        queryTabs: async (queryInfo) => {
          if (queryInfo.active) {
            return [{ id: 951, windowId: 7, active: true } as chrome.tabs.Tab];
          }
          return [
            {
              id: 950,
              url: 'https://gemini.google.com/app',
              windowId: 7,
              active: false
            } as chrome.tabs.Tab
          ];
        },
        getTab: async (id) =>
          ({
            id,
            url: 'https://gemini.google.com/app',
            windowId: 7,
            active: false,
            autoDiscardable: false
          }) as chrome.tabs.Tab,
        updateTab,
        updateWindow,
        reloadTab,
        executeMainWorldScript,
        executeScript: executeScript as never,
        pollIntervalMs: 5,
        stallWakeupMs: 25,
        stallRecoveryMs: 200,
        wakeupHoldMs: 10,
        maxPollTimeoutMs: 500
      }
    );

    expect(res.text).toBe('唤醒后恢复流式吐字');
    expect(submitCount).toBe(1);
    expect(reloadTab).not.toHaveBeenCalled();
    expect(updateWindow).not.toHaveBeenCalled();
    expect(updateCalls).toEqual([
      { tabId: 950, props: { autoDiscardable: false } },
      { tabId: 950, props: { active: true } },
      { tabId: 951, props: { active: true } }
    ]);
    expect(executeMainWorldScript.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('阶段 2 唤醒仍零输出达到 stallRecoveryMs 时停止挂死并重载/重建补发一次；零输出不再无限续期', async () => {
    // 1. reloadTab 成功重载并补发一次完成响应
    let reloaded = false;
    let submitCount = 0;
    let stopCalled = 0;
    const reloadTab = vi.fn(async () => {
      reloaded = true;
    });

    const resReloaded = await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        messages: [{ role: 'user', parts: [{ type: 'text', text: '测试阶段2重载' }] }]
      },
      () => {},
      {
        queryTabs: async () => [
          {
            id: 960,
            url: 'https://gemini.google.com/app/conv_s2',
            active: false,
            autoDiscardable: false
          } as chrome.tabs.Tab
        ],
        getTab: async () =>
          ({
            id: 960,
            url: 'https://gemini.google.com/app/conv_s2',
            active: false,
            autoDiscardable: false,
            status: 'complete'
          }) as chrome.tabs.Tab,
        reloadTab,
        executeMainWorldScript: async () => ({ installed: true, pulsed: true }),
        executeScript: (async (
          _tabId: number,
          fn: { name?: string },
          args?: unknown[]
        ) => {
          if (fn.name === 'stopResponseInTab') {
            stopCalled += 1;
            return { clicked: true };
          }
          if (fn.name === 'probePageInTab') {
            return { ready: true, baselineCount: reloaded ? 2 : 0 };
          }
          if (typeof args?.[0] === 'string') {
            submitCount += 1;
            return { ok: true, baselineCount: reloaded ? 2 : 0, baselineLastText: '' };
          }
          if (!reloaded) {
            return { text: '', generating: true, count: 0 };
          }
          return { text: '重载重发成功', generating: false, count: 3 };
        }) as never,
        pollIntervalMs: 5,
        loadPollIntervalMs: 5,
        waitForTabLoadMs: 200,
        stallWakeupMs: 20,
        stallRecoveryMs: 45,
        wakeupHoldMs: 5,
        maxPollTimeoutMs: 500
      }
    );

    expect(resReloaded.text).toBe('重载重发成功');
    expect(stopCalled).toBe(1);
    expect(reloadTab).toHaveBeenCalledWith(960);
    expect(submitCount).toBe(2);

    // 2. 无 reloadTab 时回退 updateTab({ url }) 重载；若重载失败且旧页为自建临时页则重建替换页（用户自有页不关闭）
    resetWebBridgeStateForTesting();
    const removeTab = vi.fn(async () => {});
    const updateTabFallback = vi.fn(
      async (_id: number, _props: chrome.tabs.UpdateProperties) =>
        ({ id: 970 }) as chrome.tabs.Tab
    );
    let navReloaded = false;
    const resUrlFallback = await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        webConversationId: 'conv_url_fb',
        messages: [{ role: 'user', parts: [{ type: 'text', text: 'URL回退' }] }]
      },
      () => {},
      {
        queryTabs: async () => [
          {
            id: 970,
            url: 'https://gemini.google.com/app/conv_url_fb',
            active: false,
            autoDiscardable: false
          } as chrome.tabs.Tab
        ],
        updateTab: async (id, props) => {
          if (props.url) navReloaded = true;
          return updateTabFallback(id, props);
        },
        executeMainWorldScript: async () => ({ installed: true, pulsed: true }),
        executeScript: (async (
          _tabId: number,
          fn: { name?: string },
          args?: unknown[]
        ) => {
          if (fn.name === 'stopResponseInTab') return { clicked: true };
          if (fn.name === 'probePageInTab') return { ready: true, baselineCount: 0 };
          if (typeof args?.[0] === 'string') {
            return { ok: true, baselineCount: 0, baselineLastText: '' };
          }
          if (!navReloaded) return { text: '', generating: true, count: 0 };
          return { text: 'URL回退恢复', generating: false, count: 1 };
        }) as never,
        pollIntervalMs: 5,
        loadPollIntervalMs: 5,
        waitForTabLoadMs: 200,
        stallWakeupMs: 15,
        stallRecoveryMs: 35,
        wakeupHoldMs: 5,
        maxPollTimeoutMs: 500
      }
    );
    expect(resUrlFallback.text).toBe('URL回退恢复');
    expect(updateTabFallback).toHaveBeenCalledWith(970, {
      url: 'https://gemini.google.com/app/conv_url_fb'
    });

    // 3. 自建临时页重载失败 -> 关闭旧临时页 980 并重建 981 补发
    resetWebBridgeStateForTesting();
    let createdCount = 0;
    const onEphemeralTabCreated = vi.fn();
    const resRecreated = await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        sessionId: 'sess-recreate',
        onEphemeralTabCreated,
        messages: [{ role: 'user', parts: [{ type: 'text', text: '重建临时页' }] }]
      },
      () => {},
      {
        queryTabs: async () => [],
        createTab: async () => {
          createdCount += 1;
          const id = createdCount === 1 ? 980 : 981;
          return {
            id,
            url: 'https://gemini.google.com/app',
            active: false,
            status: 'complete'
          } as chrome.tabs.Tab;
        },
        getTab: async (id) =>
          ({
            id,
            url: 'https://gemini.google.com/app',
            active: false,
            status: 'complete',
            autoDiscardable: false
          }) as chrome.tabs.Tab,
        reloadTab: async () => {
          throw new Error('reload failed');
        },
        removeTab,
        executeMainWorldScript: async () => ({ installed: true, pulsed: true }),
        executeScript: (async (
          tabId: number,
          fn: { name?: string },
          args?: unknown[]
        ) => {
          if (fn.name === 'stopResponseInTab') return { clicked: true };
          if (fn.name === 'probePageInTab') return { ready: true, baselineCount: 0 };
          if (typeof args?.[0] === 'string') {
            return { ok: true, baselineCount: 0, baselineLastText: '' };
          }
          if (tabId === 980) return { text: '', generating: true, count: 0 };
          return { text: '新临时页重发成功', generating: false, count: 1 };
        }) as never,
        pollIntervalMs: 5,
        loadPollIntervalMs: 5,
        waitForTabLoadMs: 200,
        stallWakeupMs: 15,
        stallRecoveryMs: 35,
        wakeupHoldMs: 5,
        maxPollTimeoutMs: 500
      }
    );
    expect(resRecreated.text).toBe('新临时页重发成功');
    expect(removeTab).toHaveBeenCalledWith(980);
    expect(onEphemeralTabCreated).toHaveBeenNthCalledWith(1, 980);
    expect(onEphemeralTabCreated).toHaveBeenNthCalledWith(2, 981);

    // 4. 用户自有标签页重载失败时重建 991，但绝不关闭用户原页 990
    resetWebBridgeStateForTesting();
    const removeUserTabCheck = vi.fn(async () => {});
    const resUserProtected = await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        sessionId: 'sess-protect-user',
        webConversationId: 'user_hist_990',
        messages: [{ role: 'user', parts: [{ type: 'text', text: '保护用户页' }] }]
      },
      () => {},
      {
        queryTabs: async () => [
          {
            id: 990,
            url: 'https://gemini.google.com/app/user_hist_990',
            active: false,
            status: 'complete',
            autoDiscardable: false
          } as chrome.tabs.Tab
        ],
        createTab: async () =>
          ({
            id: 991,
            url: 'https://gemini.google.com/app/user_hist_990',
            active: false,
            status: 'complete'
          }) as chrome.tabs.Tab,
        getTab: async (id) =>
          ({
            id,
            url: 'https://gemini.google.com/app/user_hist_990',
            active: false,
            status: 'complete',
            autoDiscardable: false
          }) as chrome.tabs.Tab,
        reloadTab: async () => {
          throw new Error('reload failed');
        },
        removeTab: removeUserTabCheck,
        executeMainWorldScript: async () => ({ installed: true, pulsed: true }),
        executeScript: (async (
          tabId: number,
          fn: { name?: string },
          args?: unknown[]
        ) => {
          if (fn.name === 'stopResponseInTab') return { clicked: true };
          if (fn.name === 'probePageInTab') return { ready: true, baselineCount: 0 };
          if (typeof args?.[0] === 'string') {
            return { ok: true, baselineCount: 0, baselineLastText: '' };
          }
          if (tabId === 990) return { text: '', generating: true, count: 0 };
          return { text: '替补页完成', generating: false, count: 1 };
        }) as never,
        pollIntervalMs: 5,
        loadPollIntervalMs: 5,
        waitForTabLoadMs: 200,
        stallWakeupMs: 15,
        stallRecoveryMs: 35,
        wakeupHoldMs: 5,
        maxPollTimeoutMs: 500
      }
    );
    expect(resUserProtected.text).toBe('替补页完成');
    expect(removeUserTabCheck).not.toHaveBeenCalledWith(990);

    // 5. 修复无限续期：长期零输出即使 generating=true 也在到达 idleSilenceMs 后准确超时报错
    await expect(
      streamGeminiWebBridgeCompletion(
        {
          provider: WEB_BRIDGE_PROVIDER,
          modelId: 'gemini-web-session',
          messages: [{ role: 'user', parts: [{ type: 'text', text: '零输出超时验证' }] }]
        },
        () => {},
        {
          queryTabs: async () => [
            { id: 995, active: false, autoDiscardable: false } as chrome.tabs.Tab
          ],
          executeScript: (async (_tabId: number, _fn: unknown, args?: unknown[]) => {
            if (typeof args?.[0] === 'string') {
              return { ok: true, baselineCount: 0, baselineLastText: '' };
            }
            return { text: '', generating: true, count: 0 };
          }) as never,
          pollIntervalMs: 5,
          stallWakeupMs: 200,
          stallRecoveryMs: 400,
          maxPollTimeoutMs: 45,
          maxGenerationMs: 5000
        }
      )
    ).rejects.toThrow('等待网页会话返回超时');
  });

  it('自愈唤醒或阶段 2 重载期间收到 AbortSignal 立即中断，不继续重发', async () => {
    const controller = new AbortController();
    const reloadTab = vi.fn(async () => {
      controller.abort();
    });
    let submitCount = 0;

    const res = await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        signal: controller.signal,
        messages: [{ role: 'user', parts: [{ type: 'text', text: '自愈期中断' }] }]
      },
      () => {},
      {
        queryTabs: async () => [
          { id: 998, active: false, autoDiscardable: false } as chrome.tabs.Tab
        ],
        getTab: async () =>
          ({
            id: 998,
            url: 'https://gemini.google.com/app',
            active: false,
            autoDiscardable: false,
            status: 'complete'
          }) as chrome.tabs.Tab,
        reloadTab,
        executeMainWorldScript: async () => ({ installed: true, pulsed: true }),
        executeScript: (async (
          _tabId: number,
          fn: { name?: string },
          args?: unknown[]
        ) => {
          if (fn.name === 'stopResponseInTab') return { clicked: true };
          if (fn.name === 'probePageInTab') return { ready: true, baselineCount: 0 };
          if (typeof args?.[0] === 'string') {
            submitCount += 1;
            return { ok: true, baselineCount: 0, baselineLastText: '' };
          }
          return { text: '', generating: true, count: 0 };
        }) as never,
        pollIntervalMs: 5,
        loadPollIntervalMs: 5,
        waitForTabLoadMs: 200,
        stallWakeupMs: 15,
        stallRecoveryMs: 35,
        wakeupHoldMs: 5,
        maxPollTimeoutMs: 500
      }
    );

    expect(res.stopReason).toBe('aborted');
    expect(reloadTab).toHaveBeenCalledTimes(1);
    expect(submitCount).toBe(1);
  });

  it('后台新建标签页加载期间附着 CDP 保活并在跳转进入 gemini.google.com 时刷新且不抢占焦点', async () => {
    const createTab = vi.fn(async () => ({
      id: 701,
      url: 'about:blank',
      status: 'loading',
      active: false,
      autoDiscardable: true
    }) as chrome.tabs.Tab);

    let pollTick = 0;
    const getTab = vi.fn(async (tabId: number) => {
      pollTick += 1;
      if (pollTick <= 1) {
        return {
          id: tabId,
          url: 'about:blank',
          status: 'loading',
          active: false,
          autoDiscardable: false
        } as chrome.tabs.Tab;
      }
      if (pollTick === 2) {
        return {
          id: tabId,
          url: 'https://gemini.google.com/app',
          status: 'loading',
          active: false,
          autoDiscardable: false
        } as chrome.tabs.Tab;
      }
      return {
        id: tabId,
        url: 'https://gemini.google.com/app',
        status: 'complete',
        active: false,
        autoDiscardable: false
      } as chrome.tabs.Tab;
    });

    const updateTab = vi.fn(async (_tabId: number, _props: chrome.tabs.UpdateProperties) => ({
      id: 701
    }) as chrome.tabs.Tab);
    const attachDebugger = vi.fn(async (_tabId: number, _version: string) => undefined);
    const sendDebuggerCommand = vi.fn(
      async (_tabId: number, _method: string, _params?: Record<string, unknown>) => undefined
    );
    const detachDebugger = vi.fn(async (_tabId: number) => undefined);

    const res = await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        sessionId: 'cdp-load-refresh',
        messages: [{ role: 'user', parts: [{ type: 'text', text: '你好' }] }]
      },
      () => undefined,
      {
        createTab,
        getTab,
        updateTab,
        attachDebugger,
        sendDebuggerCommand,
        detachDebugger,
        executeMainWorldScript: vi.fn(async () => undefined),
        loadPollIntervalMs: 1,
        pollIntervalMs: 1,
        debuggerIdleDetachMs: 5000,
        executeScript: vi.fn(async (_tabId: number, fn: { name?: string }) => {
          if (fn.name === 'probePageInTab') {
            return { ready: true, baselineCount: 0 };
          }
          if (fn.name === 'submitPromptInTab') {
            return { ok: true, baselineCount: 0, baselineLastText: '' };
          }
          if (fn.name === 'pollResponseInTab') {
            return {
              count: 1,
              generating: false,
              text: '后台保活响应',
              url: 'https://gemini.google.com/app/conv-cdp-1'
            };
          }
          return undefined;
        }) as never
      }
    );

    expect(res.text).toBe('后台保活响应');
    expect(attachDebugger).toHaveBeenCalledTimes(1);
    expect(attachDebugger).toHaveBeenCalledWith(701, '1.3');
    const cdpMethods = sendDebuggerCommand.mock.calls.map((c) => c[1]);
    expect(cdpMethods).toContain('Emulation.setFocusEmulationEnabled');
    expect(cdpMethods).toContain('Page.setWebLifecycleState');
    expect(cdpMethods).not.toContain('Runtime.enable');
    expect(cdpMethods).not.toContain('Network.enable');
    expect(cdpMethods).not.toContain('Page.enable');
    // 初始化、gemini.google.com 跳转刷新、完成态保活与对话轮次均会刷新 CDP 命令
    expect(
      cdpMethods.filter((m) => m === 'Emulation.setFocusEmulationEnabled').length
    ).toBeGreaterThanOrEqual(2);
    // 全程不得将后台标签页切到前台
    for (const call of updateTab.mock.calls) {
      expect(call[1]?.active).not.toBe(true);
    }
  });

  it('同会话多轮复用期间保持 CDP 附着，空闲超时自动分离且释放标签页前先分离调试器', async () => {
    let tabRemoved = false;
    const order: string[] = [];
    const createTab = vi.fn(async () => ({
      id: 702,
      url: 'https://gemini.google.com/app',
      status: 'complete',
      active: false,
      autoDiscardable: false
    }) as chrome.tabs.Tab);
    const getTab = vi.fn(async (tabId: number) =>
      tabRemoved
        ? undefined
        : ({
            id: tabId,
            url: 'https://gemini.google.com/app/conv-cdp-2',
            status: 'complete',
            active: false,
            autoDiscardable: false
          } as chrome.tabs.Tab)
    );
    const removeTab = vi.fn(async () => {
      tabRemoved = true;
      order.push('removeTab');
    });
    const attachDebugger = vi.fn(async () => {
      order.push('attach');
    });
    const sendDebuggerCommand = vi.fn(async () => undefined);
    const detachDebugger = vi.fn(async () => {
      order.push('detach');
    });

    let turn = 0;
    const deps: WebBridgeDeps = {
      createTab,
      getTab,
      removeTab,
      attachDebugger,
      sendDebuggerCommand,
      detachDebugger,
      executeMainWorldScript: vi.fn(async () => undefined),
      loadPollIntervalMs: 1,
      pollIntervalMs: 1,
      debuggerIdleDetachMs: 30,
      executeScript: vi.fn(async (_tabId: number, fn: { name?: string }) => {
        if (fn.name === 'probePageInTab') {
          return { ready: true, baselineCount: turn };
        }
        if (fn.name === 'submitPromptInTab') {
          turn += 1;
          return { ok: true, baselineCount: turn - 1, baselineLastText: '' };
        }
        if (fn.name === 'pollResponseInTab') {
          return {
            count: turn,
            generating: false,
            text: `第${turn}轮回复`,
            url: 'https://gemini.google.com/app/conv-cdp-2'
          };
        }
        return undefined;
      }) as never
    };

    const res1 = await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        sessionId: 'cdp-reuse',
        messages: [{ role: 'user', parts: [{ type: 'text', text: '一' }] }]
      },
      () => undefined,
      deps
    );
    const res2 = await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        sessionId: 'cdp-reuse',
        webConversationId: 'conv-cdp-2',
        messages: [{ role: 'user', parts: [{ type: 'text', text: '二' }] }]
      },
      () => undefined,
      deps
    );

    expect(res1.text).toBe('第1轮回复');
    expect(res2.text).toBe('第2轮回复');
    expect(attachDebugger).toHaveBeenCalledTimes(1);
    expect(detachDebugger).toHaveBeenCalledTimes(0);

    // 等待空闲自动分离触发
    await new Promise((r) => setTimeout(r, 60));
    expect(detachDebugger).toHaveBeenCalledTimes(1);
    expect(detachDebugger).toHaveBeenCalledWith(702);

    // 再次请求会重新附着；随后主动释放标签页应先 detach 再 removeTab
    const res3 = await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        sessionId: 'cdp-reuse',
        webConversationId: 'conv-cdp-2',
        messages: [{ role: 'user', parts: [{ type: 'text', text: '三' }] }]
      },
      () => undefined,
      deps
    );
    expect(res3.text).toBe('第3轮回复');
    expect(attachDebugger).toHaveBeenCalledTimes(2);

    order.length = 0;
    const released = await releaseWebBridgeSessionTab('cdp-reuse', deps);
    expect(released).toBe(true);
    expect(order).toEqual(['detach', 'removeTab']);
  });

  it('ping 探活完成立即分离 CDP，且外部调试器已占用时优雅降级不误调用 detach', async () => {
    const pingAttach = vi.fn(async () => undefined);
    const pingSend = vi.fn(async () => undefined);
    const pingDetach = vi.fn(async () => undefined);
    const pingRemove = vi.fn(async () => undefined);

    const pingRes = await pingGeminiWebBridgeProvider(WEB_BRIDGE_PROVIDER, {
      queryTabs: vi.fn(async () => []),
      createTab: vi.fn(async () => ({
        id: 703,
        url: 'https://gemini.google.com/app',
        status: 'complete',
        active: false,
        autoDiscardable: false
      }) as chrome.tabs.Tab),
      getTab: vi.fn(async (tabId: number) => ({
        id: tabId,
        url: 'https://gemini.google.com/app',
        status: 'complete',
        active: false,
        autoDiscardable: false
      }) as chrome.tabs.Tab),
      removeTab: pingRemove,
      attachDebugger: pingAttach,
      sendDebuggerCommand: pingSend,
      detachDebugger: pingDetach,
      executeMainWorldScript: vi.fn(async () => undefined),
      loadPollIntervalMs: 1,
      debuggerIdleDetachMs: 10_000,
      executeScript: vi.fn(async (_tabId: number, fn: { name?: string }) => {
        if (fn.name === 'probePageInTab') {
          return { ready: true, baselineCount: 0 };
        }
        return undefined;
      }) as never
    });

    expect(pingRes.ok).toBe(true);
    expect(pingAttach).toHaveBeenCalledWith(703, '1.3');
    expect(pingDetach).toHaveBeenCalledWith(703);
    expect(pingRemove).toHaveBeenCalledWith(703);

    // 外部调试器已占用时降级继续完成对话，且绝不调用 detachDebugger
    const conflictAttach = vi.fn(async () => {
      throw new Error('Another debugger is already attached to the tab with id: 704.');
    });
    const conflictSend = vi.fn(async () => undefined);
    const conflictDetach = vi.fn(async () => undefined);

    const fallbackRes = await streamGeminiWebBridgeCompletion(
      {
        provider: WEB_BRIDGE_PROVIDER,
        modelId: 'gemini-web-session',
        sessionId: 'cdp-conflict',
        messages: [{ role: 'user', parts: [{ type: 'text', text: '降级测试' }] }]
      },
      () => undefined,
      {
        createTab: vi.fn(async () => ({
          id: 704,
          url: 'https://gemini.google.com/app',
          status: 'complete',
          active: false,
          autoDiscardable: false
        }) as chrome.tabs.Tab),
        getTab: vi.fn(async (tabId: number) => ({
          id: tabId,
          url: 'https://gemini.google.com/app',
          status: 'complete',
          active: false,
          autoDiscardable: false
        }) as chrome.tabs.Tab),
        attachDebugger: conflictAttach,
        sendDebuggerCommand: conflictSend,
        detachDebugger: conflictDetach,
        executeMainWorldScript: vi.fn(async () => undefined),
        loadPollIntervalMs: 1,
        pollIntervalMs: 1,
        debuggerIdleDetachMs: 10,
        executeScript: vi.fn(async (_tabId: number, fn: { name?: string }) => {
          if (fn.name === 'probePageInTab') {
            return { ready: true, baselineCount: 0 };
          }
          if (fn.name === 'submitPromptInTab') {
            return { ok: true, baselineCount: 0, baselineLastText: '' };
          }
          if (fn.name === 'pollResponseInTab') {
            return {
              count: 1,
              generating: false,
              text: '降级正常输出',
              url: 'https://gemini.google.com/app/conv-conflict'
            };
          }
          return undefined;
        }) as never
      }
    );

    expect(fallbackRes.text).toBe('降级正常输出');
    expect(conflictSend).not.toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, 30));
    expect(conflictDetach).not.toHaveBeenCalled();
  });
});
