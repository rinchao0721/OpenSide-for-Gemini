import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_AGENT_CONFIG,
  DEFAULT_SHORTCUTS,
  type LlmMessage,
  type ProviderConfig
} from '@gemini-chrome/shared';
import { compactSessionHistory, pruneMessagesForContext } from '../contextManager';
import { buildBrowserAgentSystemPrompt } from '../systemPrompt';

describe('contextManager & systemPrompt', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('仅保留最近 2 张完整截图并折叠更早轮次的 image 与 tool_result 截图', () => {
    const messages: LlmMessage[] = [
      {
        role: 'user',
        parts: [
          { type: 'text', text: '第一张图' },
          { type: 'image', mimeType: 'image/png', dataBase64: 'IMG_1' }
        ]
      },
      {
        role: 'tool',
        parts: [
          {
            type: 'tool_result',
            toolCallId: 't1',
            toolName: 'computer',
            ok: true,
            text: '第 1 张工具截图',
            imageBase64: 'IMG_2',
            imageMimeType: 'image/png'
          }
        ]
      },
      {
        role: 'tool',
        parts: [
          {
            type: 'tool_result',
            toolCallId: 't2',
            toolName: 'computer',
            ok: true,
            text: '第 2 张工具截图',
            imageBase64: 'IMG_3',
            imageMimeType: 'image/jpeg'
          }
        ]
      },
      {
        role: 'user',
        parts: [{ type: 'image', mimeType: 'image/webp', dataBase64: 'IMG_4' }]
      }
    ];

    const pruned = pruneMessagesForContext(messages, { maxImages: 2 });

    // 不修改原始消息数组
    expect(messages[0].parts[1].type).toBe('image');
    expect(
      (messages[1].parts[0] as Extract<LlmMessage['parts'][0], { type: 'tool_result' }>)
        .imageBase64
    ).toBe('IMG_2');

    // 第 1、2 张较早图片应被折叠
    expect(pruned[0].parts[1]).toEqual({
      type: 'text',
      text: '[历史截图已折叠以节省上下文]'
    });
    const foldedTool = pruned[1].parts[0] as Extract<
      LlmMessage['parts'][0],
      { type: 'tool_result' }
    >;
    expect(foldedTool.imageBase64).toBeUndefined();
    expect(foldedTool.text).toContain('[历史截图已折叠以节省上下文]');

    // 最近 2 张（IMG_3 与 IMG_4）应完整保留
    const keptTool = pruned[2].parts[0] as Extract<
      LlmMessage['parts'][0],
      { type: 'tool_result' }
    >;
    expect(keptTool.imageBase64).toBe('IMG_3');
    expect(pruned[3].parts[0]).toEqual({
      type: 'image',
      mimeType: 'image/webp',
      dataBase64: 'IMG_4'
    });
  });

  it('按行边界截断超长工具文本输出', () => {
    const longLines = Array.from({ length: 400 }, (_, i) => `line-${i}: ${'x'.repeat(80)}`).join(
      '\n'
    );
    const messages: LlmMessage[] = [
      {
        role: 'tool',
        parts: [
          {
            type: 'tool_result',
            toolCallId: 't-long',
            toolName: 'read_page',
            ok: true,
            text: longLines
          }
        ]
      }
    ];

    const pruned = pruneMessagesForContext(messages, { maxToolTextChars: 1200 });
    const resultPart = pruned[0].parts[0] as Extract<
      LlmMessage['parts'][0],
      { type: 'tool_result' }
    >;
    expect(resultPart.text.length).toBeLessThanOrEqual(1200);
    expect(resultPart.text).toContain('工具输出已按行边界截断');
  });

  it('compactSessionHistory 生成结构化中文进度摘要', async () => {
    const encoder = new TextEncoder();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({
                    candidates: [
                      {
                        content: {
                          parts: [{ text: '核心目标：登录 GitHub 并抓取仓库列表。' }]
                        }
                      }
                    ]
                  })}\n\n`
                )
              );
              controller.close();
            }
          }),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        );
      })
    );

    const provider: ProviderConfig = {
      id: 'google-ai-studio',
      name: 'Google AI Studio',
      protocol: 'gemini-api',
      enabled: true,
      apiKey: 'test-key',
      models: []
    };

    const summary = await compactSessionHistory(
      [{ role: 'user', parts: [{ type: 'text', text: '帮我打开 GitHub' }] }],
      provider,
      'gemini-2.5-flash'
    );
    expect(summary).toContain('GitHub');
  });

  it('buildBrowserAgentSystemPrompt 动态注入标签页、Profile、Shortcuts 与防提示词注入边界', () => {
    const prompt = buildBrowserAgentSystemPrompt({
      activeTab: {
        tabId: 7,
        title: 'GitHub Trending',
        url: 'https://github.com/trending',
        domain: 'github.com',
        injectable: true
      },
      agentConfig: DEFAULT_AGENT_CONFIG,
      shortcuts: DEFAULT_SHORTCUTS
    });

    expect(prompt).toContain('https://github.com/trending');
    expect(prompt).toContain('browser_batch');
    expect(prompt).toContain('read_page');
    expect(prompt).toContain('/summarize');
    expect(prompt).toContain('不可信的外部数据');
    expect(prompt).toContain('提示词注入');
  });
});
