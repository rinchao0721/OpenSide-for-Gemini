import {
  SESSIONS_STORAGE_KEY,
  type ChatMessage,
  type ChatSession
} from '@gemini-chrome/shared';
import { getT } from '../i18n/runtimeLocale';
import { hasChromeStorage } from '../lib/chrome';

export const MAX_PERSISTED_SESSIONS = 50;
export const MAX_MESSAGES_PER_SESSION = 200;
export const PERSIST_DEBOUNCE_MS = 500;

export function getInterruptedByCloseNote(): string {
  return getT()('runtime.session.interruptedByPanelClose');
}

export function getScreenshotOmittedPlaceholder(): string {
  return getT()('runtime.session.screenshotOmitted');
}

export function getAttachmentPreviewOmittedPlaceholder(): string {
  return getT()('runtime.session.previewOmitted');
}

export interface PersistedSessionsPayload {
  version: 1;
  sessions: ChatSession[];
  activeSessionId?: string;
}

function isDataUrl(val?: string): boolean {
  return typeof val === 'string' && val.startsWith('data:');
}

export function stripLargeDataFromMessage(msg: ChatMessage): ChatMessage {
  const screenshotPlaceholder = getScreenshotOmittedPlaceholder();
  const previewPlaceholder = getAttachmentPreviewOmittedPlaceholder();
  const nextToolCalls = msg.toolCalls?.map((tc) =>
    isDataUrl(tc.screenshotDataUrl)
      ? { ...tc, screenshotDataUrl: screenshotPlaceholder }
      : tc
  );
  const nextAttachments = msg.attachments?.map((att) =>
    isDataUrl(att.previewUrl)
      ? { ...att, previewUrl: previewPlaceholder }
      : att
  );
  if (!nextToolCalls && !nextAttachments) {
    return msg;
  }
  return {
    ...msg,
    ...(nextToolCalls ? { toolCalls: nextToolCalls } : {}),
    ...(nextAttachments ? { attachments: nextAttachments } : {})
  };
}

export function prepareSessionsForStorage(sessions: ChatSession[]): ChatSession[] {
  const sorted = [...sessions].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  return sorted.slice(0, MAX_PERSISTED_SESSIONS).map((sess) => ({
    ...sess,
    messages: sess.messages
      .slice(-MAX_MESSAGES_PER_SESSION)
      .map(stripLargeDataFromMessage)
  }));
}

export function markInterruptedMessages(sessions: ChatSession[]): ChatSession[] {
  const note = getInterruptedByCloseNote();
  return sessions.map((sess) => {
    let changed = false;
    const nextMessages = sess.messages.map((msg) => {
      if (msg.role !== 'assistant' || !msg.running) {
        return msg;
      }
      changed = true;
      const nextText = msg.text
        ? msg.text.includes(note)
          ? msg.text
          : `${msg.text}\n\n${note}`
        : note;
      return {
        ...msg,
        running: false,
        text: nextText
      };
    });
    return changed ? { ...sess, messages: nextMessages } : sess;
  });
}

function sanitizeLoadedSession(raw: Partial<ChatSession>, index: number): ChatSession {
  const messages = Array.isArray(raw.messages) ? raw.messages : [];
  const webBridgeConversationId =
    typeof raw.webBridgeConversationId === 'string' && raw.webBridgeConversationId.trim()
      ? raw.webBridgeConversationId.trim()
      : undefined;
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : `session-restored-${index}`,
    title: typeof raw.title === 'string' && raw.title ? raw.title : getT()('runtime.session.newChat'),
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
    messages,
    groupId: typeof raw.groupId === 'number' ? raw.groupId : null,
    windowId: typeof raw.windowId === 'number' ? raw.windowId : null,
    archived: Boolean(raw.archived),
    ...(webBridgeConversationId ? { webBridgeConversationId } : {})
  };
}

export async function loadPersistedSessions(): Promise<{
  sessions: ChatSession[];
  activeSessionId?: string;
} | null> {
  try {
    let rawPayload: Partial<PersistedSessionsPayload> | null = null;
    if (hasChromeStorage()) {
      const data = await chrome.storage.local.get(SESSIONS_STORAGE_KEY);
      if (data && data[SESSIONS_STORAGE_KEY]) {
        rawPayload = data[SESSIONS_STORAGE_KEY] as Partial<PersistedSessionsPayload>;
      }
    } else if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(SESSIONS_STORAGE_KEY);
      if (raw) {
        rawPayload = JSON.parse(raw) as Partial<PersistedSessionsPayload>;
      }
    }

    if (!rawPayload || !Array.isArray(rawPayload.sessions)) {
      return null;
    }

    const sanitized = rawPayload.sessions
      .filter((item): item is ChatSession => Boolean(item && typeof item === 'object'))
      .map(sanitizeLoadedSession);
    if (sanitized.length === 0) {
      return null;
    }

    return {
      sessions: markInterruptedMessages(sanitized),
      activeSessionId:
        typeof rawPayload.activeSessionId === 'string'
          ? rawPayload.activeSessionId
          : undefined
    };
  } catch {
    return null;
  }
}

async function writeSessionsPayload(payload: PersistedSessionsPayload): Promise<void> {
  if (hasChromeStorage()) {
    await chrome.storage.local.set({ [SESSIONS_STORAGE_KEY]: payload });
    return;
  }
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(payload));
  }
}

export async function savePersistedSessions(
  sessions: ChatSession[],
  activeSessionId?: string
): Promise<void> {
  const prepared = prepareSessionsForStorage(sessions);
  const payload: PersistedSessionsPayload = {
    version: 1,
    sessions: prepared,
    activeSessionId
  };

  try {
    await writeSessionsPayload(payload);
  } catch {
    // 写入配额超限时淘汰最旧会话并重试一次，仍失败则静默降级
    try {
      const reduced =
        prepared.length > 1
          ? prepared.slice(0, prepared.length - 1)
          : prepared.map((s) => ({
              ...s,
              messages: s.messages.slice(-Math.max(10, Math.floor(s.messages.length / 2)))
            }));
      await writeSessionsPayload({
        version: 1,
        sessions: reduced,
        activeSessionId
      });
    } catch {
      // 静默降级，不影响当前交互
    }
  }
}
