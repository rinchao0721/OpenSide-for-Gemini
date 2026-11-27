import type {
  ChatAttachment,
  ChatMessage,
  ChatSession,
  LlmContentPart,
  LlmMessage
} from '@gemini-chrome/shared';
import { formatTabGroupTitle } from '../../engine/tabGroupManager';
import { getT } from '../../i18n/runtimeLocale';
import { useSettingsStore } from '../settingsStore';

export function createInitialSessions(): ChatSession[] {
  return [
    {
      id: 'session-default',
      title: getT()('runtime.session.newChat'),
      updatedAt: Date.now(),
      messages: [],
      groupId: null,
      windowId: null,
      archived: false
    }
  ];
}

export function getCurrentModelGroupTitle(): string {
  const settings = useSettingsStore.getState();
  const profile =
    settings.profiles.find((p) => p.id === settings.activeProfileId) ??
    settings.profiles[0];
  return formatTabGroupTitle(settings.providers, profile);
}

function parseImageAttachmentPart(att: ChatAttachment): LlmContentPart {
  if (att.previewUrl) {
    const match = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/i.exec(
      att.previewUrl
    );
    if (match) {
      return {
        type: 'image',
        mimeType: match[1].toLowerCase() as 'image/png' | 'image/jpeg' | 'image/webp',
        dataBase64: match[2]
      };
    }
  }
  return {
    type: 'text',
    text: `[附带页面预览图: ${att.name}]`
  };
}

export function convertChatMessagesToLlmMessages(
  messages: ChatMessage[],
  excludedIds?: ReadonlySet<string>
): LlmMessage[] {
  const filtered = excludedIds
    ? messages.filter((m) => !excludedIds.has(m.id))
    : messages;

  const firstUserIdx = filtered.findIndex((m) => m.role === 'user');
  if (firstUserIdx === -1) return [];

  const result: LlmMessage[] = [];

  // 保留压缩摘要作为首条上下文，避免切片跳过前序 assistant 摘要消息
  const compactText = filtered
    .slice(0, firstUserIdx)
    .filter((m) => m.id.startsWith('msg-compact-'))
    .map((m) => m.text.trim())
    .filter(Boolean)
    .join('\n\n');

  if (compactText) {
    result.push({
      role: 'user',
      parts: [
        {
          type: 'text',
          text: `以下是先前对话的压缩摘要，请在此上下文基础上继续协助：\n${compactText}`
        }
      ]
    });
  }

  const sliced = filtered.slice(firstUserIdx);

  for (const msg of sliced) {
    const parts: LlmContentPart[] = [];
    if (msg.role === 'user' && msg.attachments && msg.attachments.length > 0) {
      for (const att of msg.attachments) {
        parts.push(parseImageAttachmentPart(att));
      }
    }

    let text = msg.text.trim();
    if (msg.role === 'assistant' && msg.codeBlock?.code) {
      const codeSnippet = `\`\`\`${msg.codeBlock.lang}\n${msg.codeBlock.code}\n\`\`\``;
      text = text ? `${text}\n\n${codeSnippet}` : codeSnippet;
    }

    if (text) {
      parts.push({ type: 'text', text });
    }

    if (parts.length === 0) continue;

    const last = result[result.length - 1];
    if (last && last.role === msg.role) {
      last.parts.push(...parts);
    } else {
      result.push({ role: msg.role, parts });
    }
  }

  return result;
}

export function splitThinkingSteps(fullText: string): string[] {
  const lines = fullText
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.length > 0 ? lines : [fullText];
}
