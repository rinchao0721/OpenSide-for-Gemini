import type {
  LlmContentPart,
  LlmMessage,
  ProviderConfig
} from '@gemini-chrome/shared';
import { completeOnce } from './providerHub';

export interface ContextPruneOptions {
  maxImages?: number;
  maxToolTextChars?: number;
  contextWindow?: number;
}

const DEFAULT_MAX_IMAGES = 2;
const DEFAULT_MAX_TOOL_TEXT_CHARS = 16000;
const FOLDED_IMAGE_PLACEHOLDER = '[历史截图已折叠以节省上下文]';

function truncateToolTextByLineBoundary(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;

  const notice = `\n... [工具输出已按行边界截断，原始长度 ${text.length} 字符]`;
  if (maxChars <= notice.length) {
    return text.slice(0, Math.max(0, maxChars));
  }

  const budget = maxChars - notice.length;
  const lines = text.split('\n');
  const kept: string[] = [];
  let used = 0;

  for (const line of lines) {
    const nextUsed = kept.length === 0 ? line.length : used + 1 + line.length;
    if (nextUsed > budget) break;
    kept.push(line);
    used = nextUsed;
  }

  if (kept.length === 0) {
    return `${text.slice(0, budget)}${notice}`;
  }

  return `${kept.join('\n')}${notice}`;
}

// 只保留最近 maxImages 张完整图片，更早的折叠为文本占位；超长工具文本按行截断到 maxToolTextChars
export function pruneMessagesForContext(
  messages: LlmMessage[],
  options: ContextPruneOptions = {}
): LlmMessage[] {
  const maxImages = Math.max(0, options.maxImages ?? DEFAULT_MAX_IMAGES);
  const windowDerivedCap =
    typeof options.contextWindow === 'number' && options.contextWindow > 0
      ? Math.min(
          DEFAULT_MAX_TOOL_TEXT_CHARS,
          Math.max(2000, Math.floor(options.contextWindow * 0.4))
        )
      : DEFAULT_MAX_TOOL_TEXT_CHARS;
  const maxToolTextChars = Math.max(
    100,
    options.maxToolTextChars ?? windowDerivedCap
  );

  // 从后向前收集所有包含图片数据的位置坐标
  const imageSlots: Array<{ msgIdx: number; partIdx: number }> = [];
  for (let m = messages.length - 1; m >= 0; m--) {
    const parts = messages[m].parts;
    for (let p = parts.length - 1; p >= 0; p--) {
      const part = parts[p];
      if (part.type === 'image') {
        imageSlots.push({ msgIdx: m, partIdx: p });
      } else if (part.type === 'tool_result' && part.imageBase64) {
        imageSlots.push({ msgIdx: m, partIdx: p });
      }
    }
  }

  const keepKeys = new Set<string>();
  for (let i = 0; i < Math.min(maxImages, imageSlots.length); i++) {
    const slot = imageSlots[i];
    keepKeys.add(`${slot.msgIdx}:${slot.partIdx}`);
  }

  return messages.map((msg, msgIdx) => {
    const nextParts: LlmContentPart[] = msg.parts.map((part, partIdx) => {
      const slotKey = `${msgIdx}:${partIdx}`;

      if (part.type === 'image') {
        if (keepKeys.has(slotKey)) {
          return { ...part };
        }
        return { type: 'text', text: FOLDED_IMAGE_PLACEHOLDER };
      }

      if (part.type === 'tool_result') {
        const truncatedText = truncateToolTextByLineBoundary(
          part.text ?? '',
          maxToolTextChars
        );

        if (part.imageBase64 && !keepKeys.has(slotKey)) {
          const foldedText = truncatedText
            ? `${truncatedText}\n${FOLDED_IMAGE_PLACEHOLDER}`
            : FOLDED_IMAGE_PLACEHOLDER;
          return {
            type: 'tool_result',
            toolCallId: part.toolCallId,
            toolName: part.toolName,
            ok: part.ok,
            text: foldedText
          };
        }

        return {
          ...part,
          text: truncatedText
        };
      }

      if (part.type === 'tool_call') {
        return {
          type: 'tool_call',
          call: {
            ...part.call,
            args: { ...part.call.args }
          }
        };
      }

      return { ...part };
    });

    return {
      role: msg.role,
      parts: nextParts
    };
  });
}

function serializeMessagesForCompaction(messages: LlmMessage[]): string {
  const lines: string[] = [];
  for (const msg of messages) {
    const chunks: string[] = [];
    for (const part of msg.parts) {
      if (part.type === 'text' && part.text.trim()) {
        chunks.push(part.text.trim());
      } else if (part.type === 'image') {
        chunks.push('[附带图片]');
      } else if (part.type === 'tool_call') {
        chunks.push(`[调用工具 ${part.call.name}: ${JSON.stringify(part.call.args)}]`);
      } else if (part.type === 'tool_result') {
        const preview = truncateToolTextByLineBoundary(part.text ?? '', 1200);
        chunks.push(
          `[工具结果 ${part.toolName} (${part.ok ? '成功' : '失败'}): ${preview}${part.imageBase64 ? ' + 截图' : ''}]`
        );
      }
    }
    if (chunks.length > 0) {
      lines.push(`[${msg.role}] ${chunks.join('\n')}`);
    }
  }
  return lines.join('\n\n');
}

/**
 * 调用指定模型对长对话历史进行结构化中文压缩摘要。
 */
export async function compactSessionHistory(
  messages: LlmMessage[],
  provider: ProviderConfig,
  modelId: string,
  signal?: AbortSignal
): Promise<string> {
  if (messages.length === 0) {
    return '暂无历史对话记录。';
  }

  const transcript = serializeMessagesForCompaction(messages);
  const response = await completeOnce({
    provider,
    modelId,
    temperature: 0.1,
    maxOutputTokens: 1024,
    signal,
    systemPrompt:
      '你是会话上下文压缩助手。请将浏览器智能体的历史对话压缩为简洁、结构化的中文进度摘要，保留核心目标、已完成操作、关键页面 URL/ref_x 状态与待办事项。',
    messages: [
      {
        role: 'user',
        parts: [
          {
            type: 'text',
            text: `请按“核心目标 / 已完成进展 / 关键页面与元素状态 / 下一步待办”四个小节总结以下对话记录：\n\n${transcript}`
          }
        ]
      }
    ]
  });

  return response.text.trim() || '会话历史已压缩，可继续执行后续操作。';
}
