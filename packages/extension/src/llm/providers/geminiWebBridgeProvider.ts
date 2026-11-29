import type {
  LlmCompletionRequest,
  LlmCompletionResponse,
  LlmMessage,
  LlmStopReason,
  LlmStreamEvent,
  ModelCapability,
  ModelDescriptor,
  ProviderConfig,
  ProviderFetchModelsResult,
  ProviderPingResult,
  ToolDefinition
} from '@gemini-chrome/shared';
import {
  computeSafeStreamPrefix,
  extractPromptToolCalls,
  serializeConversationPrompt
} from './promptToolProtocol';
import { abortableSleep, LlmProviderError } from './shared';

const WEB_BRIDGE_TAB_URL_PATTERNS = ['https://gemini.google.com/*'];
const WEB_BRIDGE_ENTRY_URL = 'https://gemini.google.com/';
const WEB_BRIDGE_POLL_INTERVAL_MS = 350;
const WEB_BRIDGE_TIMEOUT_MS = 90_000;
const WEB_PROMPT_MAX_CHARS = 24_000;
const WEB_MAX_IMAGES_PER_TURN = 3;

export interface WebBridgeDeps {
  queryTabs?: (queryInfo: chrome.tabs.QueryInfo) => Promise<chrome.tabs.Tab[]>;
  getTab?: (tabId: number) => Promise<chrome.tabs.Tab | undefined>;
  createTab?: (
    createProperties: chrome.tabs.CreateProperties
  ) => Promise<chrome.tabs.Tab | undefined>;
  updateTab?: (
    tabId: number,
    updateProperties: chrome.tabs.UpdateProperties
  ) => Promise<chrome.tabs.Tab | undefined>;
  updateWindow?: (
    windowId: number,
    updateInfo: chrome.windows.UpdateInfo
  ) => Promise<chrome.windows.Window | undefined>;
  executeScript?: <T>(
    tabId: number,
    func: (...args: unknown[]) => T | Promise<T>,
    args?: unknown[]
  ) => Promise<T | undefined>;
  pollIntervalMs?: number;
  maxPollTimeoutMs?: number;
  guideLogin?: boolean;
}

interface ProbePageResult {
  ready: boolean;
  reason?: 'not_logged_in' | 'no_editor';
  baselineCount?: number;
}

interface WebImageAttachment {
  dataBase64: string;
  mimeType: string;
  name: string;
}

interface SubmitPromptResult {
  ok: boolean;
  reason?: 'not_logged_in' | 'no_editor' | 'submit_failed';
  baselineCount?: number;
  baselineLastText?: string;
}

interface PollResponseResult {
  text: string;
  generating: boolean;
  count: number;
}

interface WebTabSessionState {
  baselineCount: number;
  toolsSignature: string;
  syncedMessageCount: number;
  systemSignature: string;
  firstMessageKey: string;
}

let lastGuidedLoginTabId: number | null = null;
let tabSessionCache: Map<number, WebTabSessionState> | null = null;

function getTabSessionCache(): Map<number, WebTabSessionState> {
  if (!tabSessionCache) {
    tabSessionCache = new Map();
  }
  return tabSessionCache;
}

/**
 * 清理模块内缓存的引导标签页 ID 与网页会话增量状态（仅用于单元测试隔离）。
 */
export function resetWebBridgeStateForTesting(): void {
  lastGuidedLoginTabId = null;
  tabSessionCache?.clear();
}

function resolveQueryTabs(
  deps: WebBridgeDeps
): (queryInfo: chrome.tabs.QueryInfo) => Promise<chrome.tabs.Tab[]> {
  if (deps.queryTabs) return deps.queryTabs;
  if (typeof chrome !== 'undefined' && typeof chrome.tabs?.query === 'function') {
    return (queryInfo) => chrome.tabs.query(queryInfo);
  }
  return async () => [];
}

function resolveGetTab(deps: WebBridgeDeps): WebBridgeDeps['getTab'] | undefined {
  if (deps.getTab) return deps.getTab;
  if (typeof chrome !== 'undefined' && typeof chrome.tabs?.get === 'function') {
    return (tabId) => chrome.tabs.get(tabId);
  }
  return undefined;
}

function resolveCreateTab(deps: WebBridgeDeps): WebBridgeDeps['createTab'] | undefined {
  if (deps.createTab) return deps.createTab;
  if (typeof chrome !== 'undefined' && typeof chrome.tabs?.create === 'function') {
    return (props) => chrome.tabs.create(props);
  }
  return undefined;
}

function resolveUpdateTab(deps: WebBridgeDeps): WebBridgeDeps['updateTab'] | undefined {
  if (deps.updateTab) return deps.updateTab;
  if (typeof chrome !== 'undefined' && typeof chrome.tabs?.update === 'function') {
    return (tabId, props) => chrome.tabs.update(tabId, props);
  }
  return undefined;
}

function resolveUpdateWindow(
  deps: WebBridgeDeps
): WebBridgeDeps['updateWindow'] | undefined {
  if (deps.updateWindow) return deps.updateWindow;
  if (typeof chrome !== 'undefined' && typeof chrome.windows?.update === 'function') {
    return (windowId, info) => chrome.windows.update(windowId, info);
  }
  return undefined;
}

async function defaultExecuteScript<T>(
  tabId: number,
  func: (...args: unknown[]) => T | Promise<T>,
  args: unknown[] = []
): Promise<T | undefined> {
  if (typeof chrome === 'undefined' || !chrome.scripting?.executeScript) {
    throw new LlmProviderError('当前环境不支持脚本注入，无法访问已打开的网页标签页', {
      retryable: false
    });
  }
  const results = await chrome.scripting.executeScript({
    target: { tabId, allFrames: false },
    func: func as (...a: never[]) => T | Promise<T>,
    args: args as never[]
  });
  return results[0]?.result as T | undefined;
}

function isAccountsLoginUrl(url?: string): boolean {
  return Boolean(url && /accounts\.google\.com/i.test(url));
}

function isExpectedBridgeOrLoginUrl(url?: string): boolean {
  if (!url) return true;
  return /gemini\.google\.com|accounts\.google\.com/i.test(url);
}

async function findWebBridgeTab(
  deps: WebBridgeDeps
): Promise<chrome.tabs.Tab | null> {
  const queryTabs = resolveQueryTabs(deps);
  const tabs = await queryTabs({ url: WEB_BRIDGE_TAB_URL_PATTERNS }).catch(() => []);
  const validTabs = tabs.filter((tab) => typeof tab.id === 'number');

  if (validTabs.length > 0) {
    // 非登录跳转页优先，同级下激活标签页优先
    const sorted = [...validTabs].sort((a, b) => {
      const aLogin = isAccountsLoginUrl(a.url) ? 1 : 0;
      const bLogin = isAccountsLoginUrl(b.url) ? 1 : 0;
      if (aLogin !== bLogin) return aLogin - bLogin;
      return (b.active ? 1 : 0) - (a.active ? 1 : 0);
    });
    return sorted[0];
  }

  if (lastGuidedLoginTabId !== null) {
    const getTab = resolveGetTab(deps);
    if (getTab) {
      const guidedTab = await getTab(lastGuidedLoginTabId).catch(() => undefined);
      if (
        guidedTab &&
        typeof guidedTab.id === 'number' &&
        isExpectedBridgeOrLoginUrl(guidedTab.url)
      ) {
        return guidedTab;
      }
      lastGuidedLoginTabId = null;
    }
  }

  return null;
}

async function focusTab(
  tab: Pick<chrome.tabs.Tab, 'id' | 'windowId'>,
  deps: WebBridgeDeps
): Promise<boolean> {
  if (typeof tab.id !== 'number') return false;
  const updateTab = resolveUpdateTab(deps);
  const updateWindow = resolveUpdateWindow(deps);
  let focused = false;

  if (updateTab) {
    try {
      await updateTab(tab.id, { active: true });
      focused = true;
    } catch {
      return false;
    }
  }
  if (typeof tab.windowId === 'number' && updateWindow) {
    await updateWindow(tab.windowId, { focused: true }).catch(() => undefined);
  }
  return focused;
}

async function tryFocusGuidedTabWithoutGetTab(
  deps: WebBridgeDeps
): Promise<chrome.tabs.Tab | null> {
  if (lastGuidedLoginTabId === null || resolveGetTab(deps)) return null;
  const updateTab = resolveUpdateTab(deps);
  if (!updateTab) return null;

  try {
    const updated = await updateTab(lastGuidedLoginTabId, { active: true });
    if (updated && typeof updated.id === 'number') {
      if (!isExpectedBridgeOrLoginUrl(updated.url)) {
        lastGuidedLoginTabId = null;
        return null;
      }
      const updateWindow = resolveUpdateWindow(deps);
      if (typeof updated.windowId === 'number' && updateWindow) {
        await updateWindow(updated.windowId, { focused: true }).catch(() => undefined);
      }
      return updated;
    }
    return { id: lastGuidedLoginTabId } as chrome.tabs.Tab;
  } catch {
    lastGuidedLoginTabId = null;
    return null;
  }
}

async function openLoginGuideTab(
  deps: WebBridgeDeps
): Promise<chrome.tabs.Tab | null> {
  const createTab = resolveCreateTab(deps);
  if (!createTab) return null;

  const created = await createTab({
    url: WEB_BRIDGE_ENTRY_URL,
    active: true
  }).catch(() => undefined);
  if (created && typeof created.id === 'number') {
    lastGuidedLoginTabId = created.id;
    const updateWindow = resolveUpdateWindow(deps);
    if (typeof created.windowId === 'number' && updateWindow) {
      await updateWindow(created.windowId, { focused: true }).catch(() => undefined);
    }
    return created;
  }
  return null;
}

function computeToolsSignature(tools?: ToolDefinition[]): string {
  if (!tools || tools.length === 0) return '';
  return tools
    .map((t) => `${t.name}:${t.description}:${JSON.stringify(t.inputSchema ?? {})}`)
    .sort()
    .join('|');
}

function computeSystemSignature(req: LlmCompletionRequest): string {
  const sysMsgText = req.messages
    .filter((m) => m.role === 'system')
    .flatMap((m) => m.parts)
    .filter((p) => p.type === 'text')
    .map((p) => (p as { text: string }).text.trim())
    .join('\n');
  return `${req.systemPrompt?.trim() ?? ''}\n${sysMsgText}`;
}

function computeFirstMessageKey(messages: LlmMessage[]): string {
  const firstNonSys = messages.find((m) => m.role !== 'system');
  if (!firstNonSys) return '';
  return JSON.stringify(firstNonSys);
}

function collectImagesFromMessages(messages: LlmMessage[]): WebImageAttachment[] {
  const collected: WebImageAttachment[] = [];
  let seq = 0;

  for (const msg of messages) {
    for (const part of msg.parts) {
      if (part.type === 'image' && part.dataBase64?.trim()) {
        seq += 1;
        const ext = part.mimeType.includes('jpeg')
          ? 'jpg'
          : part.mimeType.includes('webp')
            ? 'webp'
            : 'png';
        collected.push({
          dataBase64: part.dataBase64,
          mimeType: part.mimeType,
          name: `user-image-${seq}.${ext}`
        });
      } else if (part.type === 'tool_result' && part.imageBase64?.trim()) {
        seq += 1;
        const mime = part.imageMimeType ?? 'image/png';
        const ext = mime.includes('jpeg') ? 'jpg' : 'png';
        collected.push({
          dataBase64: part.imageBase64,
          mimeType: mime,
          name: `${part.toolName}-${seq}.${ext}`
        });
      }
    }
  }

  return collected.slice(-WEB_MAX_IMAGES_PER_TURN);
}

function collectCurrentTurnImages(
  req: LlmCompletionRequest,
  startIndex?: number
): WebImageAttachment[] {
  if (typeof startIndex === 'number') {
    return collectImagesFromMessages(req.messages.slice(startIndex));
  }

  // 完整模式仅提取尾部当前待发送轮次（最后一个 assistant 之后）的图片，避免重复上传历史截图
  const tailMessages: LlmMessage[] = [];
  for (let i = req.messages.length - 1; i >= 0; i--) {
    const msg = req.messages[i];
    if (msg.role === 'assistant' || msg.role === 'system') {
      break;
    }
    tailMessages.unshift(msg);
  }
  return collectImagesFromMessages(tailMessages);
}

function isSimpleSingleTurnUserText(req: LlmCompletionRequest): string | null {
  const hasSystem =
    Boolean(req.systemPrompt?.trim()) || req.messages.some((m) => m.role === 'system');
  if (hasSystem || (req.tools && req.tools.length > 0)) {
    return null;
  }
  const nonSystem = req.messages.filter((m) => m.role !== 'system');
  if (nonSystem.length !== 1 || nonSystem[0].role !== 'user') {
    return null;
  }
  const texts: string[] = [];
  for (const part of nonSystem[0].parts) {
    if (part.type === 'tool_call' || part.type === 'tool_result') {
      return null;
    }
    if (part.type === 'text' && part.text.trim()) {
      texts.push(part.text.trim());
    }
  }
  return texts.join('\n').trim();
}

function buildWebPromptPayload(
  req: LlmCompletionRequest,
  cachedState: WebTabSessionState | undefined,
  currentBaselineCount?: number
): {
  promptText: string;
  images: WebImageAttachment[];
} {
  const toolsSig = computeToolsSignature(req.tools);
  const sysSig = computeSystemSignature(req);
  const firstKey = computeFirstMessageKey(req.messages);

  const canUseIncremental = Boolean(
    cachedState &&
      typeof currentBaselineCount === 'number' &&
      currentBaselineCount === cachedState.baselineCount &&
      toolsSig === cachedState.toolsSignature &&
      sysSig === cachedState.systemSignature &&
      firstKey === cachedState.firstMessageKey &&
      req.messages.length > cachedState.syncedMessageCount
  );

  if (canUseIncremental && cachedState) {
    const deltaMessages = req.messages.slice(cachedState.syncedMessageCount);
    const hasTools = Boolean(req.tools && req.tools.length > 0);
    const hasNonTextControl = deltaMessages.some(
      (m) =>
        m.role === 'tool' ||
        m.parts.some((p) => p.type === 'tool_result' || p.type === 'tool_call')
    );

    const images = collectCurrentTurnImages(req, cachedState.syncedMessageCount);
    const continuationHint =
      hasTools || hasNonTextControl
        ? '请根据以上最新工具结果或补充信息继续执行任务；如需继续调用工具请输出 ```gemini_tool_call 代码块并停止等待结果，若已完成请直接答复用户。'
        : undefined;

    const { prompt } = serializeConversationPrompt(req, {
      startIndex: cachedState.syncedMessageCount,
      skipLeadingAssistant: true,
      includeSystemPrompt: false,
      includeToolsProtocol: false,
      maxTotalChars: WEB_PROMPT_MAX_CHARS,
      continuationHint
    });

    if (prompt.trim()) {
      // 无工具纯文本追问时去掉 [用户] 前缀，贴近自然网页对话
      const effectiveSlice = deltaMessages.filter((m) => m.role !== 'assistant');
      if (
        !hasTools &&
        !hasNonTextControl &&
        effectiveSlice.length === 1 &&
        effectiveSlice[0].role === 'user'
      ) {
        const plainDelta = effectiveSlice[0].parts
          .filter((p) => p.type === 'text')
          .map((p) => (p as { text: string }).text.trim())
          .filter(Boolean)
          .join('\n')
          .trim();
        if (plainDelta) {
          return { promptText: plainDelta, images };
        }
      }
      return { promptText: prompt, images };
    }
  }

  // 单轮纯文本直发路径，保持与轻量对话一致
  const images = collectCurrentTurnImages(req);
  const simpleText = isSimpleSingleTurnUserText(req);
  if (simpleText !== null) {
    if (simpleText) {
      return { promptText: simpleText, images };
    }
    if (images.length > 0) {
      return { promptText: '请结合附带图片进行分析和回答。', images };
    }
  }

  const { systemPrompt, prompt } = serializeConversationPrompt(req, {
    maxTotalChars: WEB_PROMPT_MAX_CHARS
  });

  const sections: string[] = [];
  if (systemPrompt) {
    sections.push(`[系统指令与工具协议]\n${systemPrompt}`);
  }
  if (prompt) {
    sections.push(systemPrompt ? `[对话上下文]\n${prompt}` : prompt);
  } else if (images.length > 0) {
    sections.push('请结合附带图片进行分析和回答。');
  }

  const combined = sections.join('\n\n').trim();
  if (!combined) {
    throw new LlmProviderError(
      '请输入文本消息或附带图片后再通过实验性网页桥接发送。',
      { retryable: false }
    );
  }

  return { promptText: combined, images };
}

// 注入目标页面执行：检测是否已登录且输入框可用（必须完全自包含）
function probePageInTab(): ProbePageResult {
  const href = window.location?.href ?? '';
  if (/accounts\.google\.com/i.test(href)) {
    return { ready: false, reason: 'not_logged_in' };
  }
  const signInLink = document.querySelector(
    'a[href*="accounts.google.com"], button[aria-label*="Sign in" i]'
  );
  const editor = document.querySelector(
    'rich-textarea [contenteditable="true"], div[contenteditable="true"][role="textbox"], textarea'
  );
  if (!editor) {
    return {
      ready: false,
      reason: signInLink ? 'not_logged_in' : 'no_editor'
    };
  }
  const responseNodes = document.querySelectorAll(
    'model-response, [data-message-author-role="model"], .model-response-text, .response-container-content'
  );
  return { ready: true, baselineCount: responseNodes.length };
}

// 注入目标页面执行：附带图片（可选）与文本提示词并触发发送（必须完全自包含）
async function submitPromptInTab(
  promptArg: unknown,
  imagesArg?: unknown
): Promise<SubmitPromptResult> {
  const promptText = String(promptArg ?? '');
  const href = window.location?.href ?? '';
  if (/accounts\.google\.com/i.test(href)) {
    return { ok: false, reason: 'not_logged_in' };
  }

  const editor = document.querySelector(
    'rich-textarea [contenteditable="true"], div[contenteditable="true"][role="textbox"], textarea'
  ) as HTMLElement | HTMLTextAreaElement | null;
  if (!editor) {
    const signInLink = document.querySelector(
      'a[href*="accounts.google.com"], button[aria-label*="Sign in" i]'
    );
    return { ok: false, reason: signInLink ? 'not_logged_in' : 'no_editor' };
  }

  const convertNodeToMd = (node: Node): string => {
    const normalizeBlockText = (raw: string): string =>
      raw
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();

    const extractCodeText = (el: Element): string => {
      const readRaw = (n: Node): string => {
        if (n.nodeType === 3) return n.nodeValue ?? '';
        if (n.nodeType !== 1) return '';
        const childEl = n as Element;
        if (childEl.tagName === 'BR') return '\n';
        let buf = '';
        for (let i = 0; i < childEl.childNodes.length; i++) {
          buf += readRaw(childEl.childNodes[i]);
        }
        return buf;
      };
      return readRaw(el)
        .replace(/^\r?\n/, '')
        .replace(/\r?\n+$/, '');
    };

    const walk = (n: Node): string => {
      if (n.nodeType === 3) {
        return (n.nodeValue ?? '').replace(/[ \t\r\n]+/g, ' ');
      }
      if (n.nodeType !== 1) return '';
      const el = n as Element;
      const tag = el.tagName.toUpperCase();

      if (
        tag === 'BUTTON' ||
        tag === 'SCRIPT' ||
        tag === 'STYLE' ||
        tag === 'NOSCRIPT' ||
        tag === 'SVG' ||
        el.matches?.(
          'button, [role="button"], [aria-label*="Copy" i], [aria-label*="复制" i], .response-container-footer, .response-footer, .message-actions, .feedback-buttons'
        )
      ) {
        return '';
      }

      if (tag === 'CODE-BLOCK' || tag === 'PRE') {
        const preEl = tag === 'PRE' ? el : el.querySelector('pre');
        const codeEl = (preEl ?? el).querySelector('code') ?? preEl ?? el;
        let lang = '';
        const classSources = [codeEl.className, preEl?.className ?? '', el.className];
        for (const cls of classSources) {
          const m = String(cls ?? '').match(/(?:^|\s)(?:language-|lang-)([a-zA-Z0-9_+#.-]+)/i);
          if (m?.[1]) {
            lang = m[1];
            break;
          }
        }
        if (!lang) {
          const dataLang =
            el.getAttribute('data-language') ||
            el.getAttribute('data-lang') ||
            codeEl.getAttribute('data-language') ||
            codeEl.getAttribute('data-lang') ||
            '';
          if (dataLang.trim()) lang = dataLang.trim();
        }
        if (!lang && tag === 'CODE-BLOCK') {
          const headerEl = el.querySelector(
            '.code-block-decoration, .code-header, .header-formatted, [class*="code-block-decoration"]'
          );
          if (headerEl) {
            const headerClone = headerEl.cloneNode(true) as Element;
            headerClone
              .querySelectorAll('button, [role="button"], svg')
              .forEach((btn) => btn.remove());
            const rawHeader = (headerClone.textContent ?? '')
              .replace(/copy\s*code|复制代码|复制|copy/gi, '')
              .trim();
            if (/^[a-zA-Z0-9_+#.-]{1,32}$/.test(rawHeader)) {
              lang = rawHeader;
            }
          }
        }
        const codeText = extractCodeText(codeEl);
        return `\n\n\`\`\`${lang}\n${codeText}\n\`\`\`\n\n`;
      }

      let children = '';
      for (let i = 0; i < el.childNodes.length; i++) {
        children += walk(el.childNodes[i]);
      }

      if (tag === 'BR') return '\n';
      if (tag === 'HR') return '\n\n---\n\n';
      if (tag === 'P') {
        const body = children.trim();
        return body ? `\n\n${body}\n\n` : '';
      }
      if (/^H[1-6]$/.test(tag)) {
        const level = Number(tag.slice(1));
        const body = children.trim();
        return body ? `\n\n${'#'.repeat(level)} ${body}\n\n` : '';
      }
      if (tag === 'CODE') {
        const inline = children.trim();
        return inline ? `\`${inline}\`` : '';
      }
      if (tag === 'STRONG' || tag === 'B') {
        const inner = children.trim();
        if (!inner) return '';
        const lead = /^\s/.test(children) ? ' ' : '';
        const trail = /\s$/.test(children) ? ' ' : '';
        return `${lead}**${inner}**${trail}`;
      }
      if (tag === 'EM' || tag === 'I') {
        const inner = children.trim();
        if (!inner) return '';
        const lead = /^\s/.test(children) ? ' ' : '';
        const trail = /\s$/.test(children) ? ' ' : '';
        return `${lead}*${inner}*${trail}`;
      }
      if (tag === 'A') {
        const anchorHref = el.getAttribute('href')?.trim() ?? '';
        const label = children.trim();
        if (!anchorHref || /^javascript:/i.test(anchorHref)) return label;
        return `[${label || anchorHref}](${anchorHref})`;
      }
      if (tag === 'BLOCKQUOTE') {
        const quoted = children
          .trim()
          .split('\n')
          .map((line) => `> ${line}`)
          .join('\n');
        return quoted ? `\n\n${quoted}\n\n` : '';
      }
      if (tag === 'UL' || tag === 'OL') {
        return `\n\n${children.trim()}\n\n`;
      }
      if (tag === 'LI') {
        const parentTag = el.parentElement?.tagName.toUpperCase();
        let prefix = '- ';
        if (parentTag === 'OL') {
          let index = 1;
          let prev = el.previousElementSibling;
          while (prev) {
            if (prev.tagName.toUpperCase() === 'LI') index += 1;
            prev = prev.previousElementSibling;
          }
          prefix = `${index}. `;
        }
        const itemText = children.trim().replace(/\n/g, '\n  ');
        return itemText ? `${prefix}${itemText}\n` : '';
      }
      if (tag === 'DIV' || tag === 'SECTION' || tag === 'ARTICLE') {
        const trimmed = children.trim();
        return trimmed ? `\n${trimmed}\n` : '';
      }
      return children;
    };

    return normalizeBlockText(walk(node));
  };

  const responseNodes = document.querySelectorAll(
    'model-response, [data-message-author-role="model"], .model-response-text, .response-container-content'
  );
  const baselineCount = responseNodes.length;
  const baselineLastText =
    baselineCount > 0 ? convertNodeToMd(responseNodes[baselineCount - 1]) : '';

  const sendBtnSelector =
    'button[aria-label*="Send" i], button[aria-label*="发送" i], button.send-button, button[data-test-id="send-button"]';
  const attachmentSelector =
    'img[src^="blob:"], img[src^="data:"], [data-test-id*="image"], [class*="image-preview"], [class*="attachment"], .file-preview, [aria-label*="Remove" i], [aria-label*="移除" i]';

  try {
    const rawImages = Array.isArray(imagesArg) ? imagesArg : [];
    const files: File[] = [];
    for (let i = 0; i < Math.min(rawImages.length, 3); i++) {
      const item = rawImages[i] as {
        dataBase64?: string;
        mimeType?: string;
        name?: string;
      } | null;
      if (!item || typeof item.dataBase64 !== 'string' || !item.dataBase64.trim()) {
        continue;
      }
      const cleanB64 = item.dataBase64.replace(/^data:[^;]+;base64,/i, '').trim();
      const binary = atob(cleanB64);
      const bytes = new Uint8Array(binary.length);
      for (let j = 0; j < binary.length; j++) {
        bytes[j] = binary.charCodeAt(j);
      }
      const mimeType =
        typeof item.mimeType === 'string' && item.mimeType.trim()
          ? item.mimeType.trim()
          : 'image/png';
      const ext = mimeType.includes('jpeg')
        ? 'jpg'
        : mimeType.includes('webp')
          ? 'webp'
          : 'png';
      const fileName =
        typeof item.name === 'string' && item.name.trim()
          ? item.name.trim()
          : `attachment-${i + 1}.${ext}`;
      files.push(new File([bytes], fileName, { type: mimeType }));
    }

    if (files.length > 0 && typeof DataTransfer !== 'undefined') {
      const dt = new DataTransfer();
      for (const file of files) {
        dt.items.add(file);
      }

      const initialChipCount = document.querySelectorAll(attachmentSelector).length;
      editor.focus();
      if (typeof ClipboardEvent !== 'undefined') {
        try {
          const pasteEvent = new ClipboardEvent('paste', {
            bubbles: true,
            cancelable: true,
            clipboardData: dt
          });
          if (!pasteEvent.clipboardData) {
            Object.defineProperty(pasteEvent, 'clipboardData', { value: dt });
          }
          editor.dispatchEvent(pasteEvent);
        } catch {
          // 忽略部分环境构造 ClipboardEvent 异常，继续尝试文件输入兜底
        }
      }

      await new Promise((r) => setTimeout(r, 60));
      let hasChip = document.querySelectorAll(attachmentSelector).length > initialChipCount;

      if (!hasChip) {
        const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement | null;
        if (fileInput) {
          try {
            fileInput.files = dt.files;
          } catch {
            try {
              Object.defineProperty(fileInput, 'files', {
                configurable: true,
                value: dt.files
              });
            } catch {
              // 忽略受限只读赋值失败
            }
          }
          fileInput.dispatchEvent(new Event('input', { bubbles: true }));
          fileInput.dispatchEvent(new Event('change', { bubbles: true }));
          await new Promise((r) => setTimeout(r, 60));
          hasChip = document.querySelectorAll(attachmentSelector).length > initialChipCount;
        }
      }

      // 若页面存在上传阻塞态（发送按钮禁用）则短轮询等待就绪
      for (let step = 0; step < 12; step++) {
        const btn = document.querySelector(sendBtnSelector) as HTMLButtonElement | null;
        if (!btn?.disabled && (hasChip || step >= 1)) {
          break;
        }
        await new Promise((r) => setTimeout(r, 100));
        hasChip = document.querySelectorAll(attachmentSelector).length > initialChipCount;
      }
    }

    editor.focus();
    if (editor instanceof HTMLTextAreaElement) {
      editor.value = promptText;
    } else {
      editor.textContent = promptText;
    }
    try {
      editor.dispatchEvent(new InputEvent('input', { bubbles: true, data: promptText }));
    } catch {
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    }

    let sendBtn = document.querySelector(sendBtnSelector) as HTMLButtonElement | null;
    if (sendBtn && sendBtn.disabled) {
      await new Promise((r) => setTimeout(r, 80));
      sendBtn = document.querySelector(sendBtnSelector) as HTMLButtonElement | null;
    }

    if (sendBtn && !sendBtn.disabled) {
      sendBtn.click();
    } else {
      editor.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          keyCode: 13,
          bubbles: true
        })
      );
    }

    return { ok: true, baselineCount, baselineLastText };
  } catch {
    return { ok: false, reason: 'submit_failed' };
  }
}

// 注入目标页面执行：读取最新助手回复并做轻量 DOM → Markdown 还原（必须完全自包含）
function pollResponseInTab(_baselineArg: unknown): PollResponseResult {
  const responseNodes = document.querySelectorAll(
    'model-response, [data-message-author-role="model"], .model-response-text, .response-container-content'
  );
  const count = responseNodes.length;
  const stopBtn = document.querySelector(
    'button[aria-label*="Stop" i], button[aria-label*="停止" i], .stop-button'
  );
  const generating = Boolean(stopBtn);

  if (count === 0) {
    return { text: '', generating, count: 0 };
  }

  const targetNode = responseNodes[count - 1];
  if (typeof Node === 'undefined' || !targetNode.childNodes) {
    return {
      text: (targetNode.textContent ?? '').trim(),
      generating,
      count
    };
  }

  const extractCodeText = (el: Element): string => {
    const readRaw = (n: Node): string => {
      if (n.nodeType === 3) return n.nodeValue ?? '';
      if (n.nodeType !== 1) return '';
      const childEl = n as Element;
      if (childEl.tagName === 'BR') return '\n';
      let buf = '';
      for (let i = 0; i < childEl.childNodes.length; i++) {
        buf += readRaw(childEl.childNodes[i]);
      }
      return buf;
    };
    return readRaw(el)
      .replace(/^\r?\n/, '')
      .replace(/\r?\n+$/, '');
  };

  const walk = (n: Node): string => {
    if (n.nodeType === 3) {
      return (n.nodeValue ?? '').replace(/[ \t\r\n]+/g, ' ');
    }
    if (n.nodeType !== 1) return '';
    const el = n as Element;
    const tag = el.tagName.toUpperCase();

    if (
      tag === 'BUTTON' ||
      tag === 'SCRIPT' ||
      tag === 'STYLE' ||
      tag === 'NOSCRIPT' ||
      tag === 'SVG' ||
      el.matches?.(
        'button, [role="button"], [aria-label*="Copy" i], [aria-label*="复制" i], .response-container-footer, .response-footer, .message-actions, .feedback-buttons'
      )
    ) {
      return '';
    }

    if (tag === 'CODE-BLOCK' || tag === 'PRE') {
      const preEl = tag === 'PRE' ? el : el.querySelector('pre');
      const codeEl = (preEl ?? el).querySelector('code') ?? preEl ?? el;
      let lang = '';
      const classSources = [codeEl.className, preEl?.className ?? '', el.className];
      for (const cls of classSources) {
        const m = String(cls ?? '').match(/(?:^|\s)(?:language-|lang-)([a-zA-Z0-9_+#.-]+)/i);
        if (m?.[1]) {
          lang = m[1];
          break;
        }
      }
      if (!lang) {
        const dataLang =
          el.getAttribute('data-language') ||
          el.getAttribute('data-lang') ||
          codeEl.getAttribute('data-language') ||
          codeEl.getAttribute('data-lang') ||
          '';
        if (dataLang.trim()) lang = dataLang.trim();
      }
      if (!lang && tag === 'CODE-BLOCK') {
        const headerEl = el.querySelector(
          '.code-block-decoration, .code-header, .header-formatted, [class*="code-block-decoration"]'
        );
        if (headerEl) {
          const headerClone = headerEl.cloneNode(true) as Element;
          headerClone
            .querySelectorAll('button, [role="button"], svg')
            .forEach((btn) => btn.remove());
          const rawHeader = (headerClone.textContent ?? '')
            .replace(/copy\s*code|复制代码|复制|copy/gi, '')
            .trim();
          if (/^[a-zA-Z0-9_+#.-]{1,32}$/.test(rawHeader)) {
            lang = rawHeader;
          }
        }
      }
      const codeText = extractCodeText(codeEl);
      return `\n\n\`\`\`${lang}\n${codeText}\n\`\`\`\n\n`;
    }

    let children = '';
    for (let i = 0; i < el.childNodes.length; i++) {
      children += walk(el.childNodes[i]);
    }

    if (tag === 'BR') return '\n';
    if (tag === 'HR') return '\n\n---\n\n';
    if (tag === 'P') {
      const body = children.trim();
      return body ? `\n\n${body}\n\n` : '';
    }
    if (/^H[1-6]$/.test(tag)) {
      const level = Number(tag.slice(1));
      const body = children.trim();
      return body ? `\n\n${'#'.repeat(level)} ${body}\n\n` : '';
    }
    if (tag === 'CODE') {
      const inline = children.trim();
      return inline ? `\`${inline}\`` : '';
    }
    if (tag === 'STRONG' || tag === 'B') {
      const inner = children.trim();
      if (!inner) return '';
      const lead = /^\s/.test(children) ? ' ' : '';
      const trail = /\s$/.test(children) ? ' ' : '';
      return `${lead}**${inner}**${trail}`;
    }
    if (tag === 'EM' || tag === 'I') {
      const inner = children.trim();
      if (!inner) return '';
      const lead = /^\s/.test(children) ? ' ' : '';
      const trail = /\s$/.test(children) ? ' ' : '';
      return `${lead}*${inner}*${trail}`;
    }
    if (tag === 'A') {
      const anchorHref = el.getAttribute('href')?.trim() ?? '';
      const label = children.trim();
      if (!anchorHref || /^javascript:/i.test(anchorHref)) return label;
      return `[${label || anchorHref}](${anchorHref})`;
    }
    if (tag === 'BLOCKQUOTE') {
      const quoted = children
        .trim()
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n');
      return quoted ? `\n\n${quoted}\n\n` : '';
    }
    if (tag === 'UL' || tag === 'OL') {
      return `\n\n${children.trim()}\n\n`;
    }
    if (tag === 'LI') {
      const parentTag = el.parentElement?.tagName.toUpperCase();
      let prefix = '- ';
      if (parentTag === 'OL') {
        let index = 1;
        let prev = el.previousElementSibling;
        while (prev) {
          if (prev.tagName.toUpperCase() === 'LI') index += 1;
          prev = prev.previousElementSibling;
        }
        prefix = `${index}. `;
      }
      const itemText = children.trim().replace(/\n/g, '\n  ');
      return itemText ? `${prefix}${itemText}\n` : '';
    }
    if (tag === 'DIV' || tag === 'SECTION' || tag === 'ARTICLE') {
      const trimmed = children.trim();
      return trimmed ? `\n${trimmed}\n` : '';
    }
    return children;
  };

  const text = walk(targetNode)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { text, generating, count };
}

/**
 * 返回实验性网页桥接本地预置模型列表，声明支持视觉与结构化工具能力。
 */
export async function fetchGeminiWebBridgeModels(
  provider: ProviderConfig
): Promise<ProviderFetchModelsResult> {
  const ensureCapabilities = (caps: ModelCapability[] | undefined): ModelCapability[] =>
    Array.from(new Set<ModelCapability>([...(caps ?? []), 'vision', 'tools']));

  const models: ModelDescriptor[] =
    provider.models.length > 0
      ? provider.models.map((m) => ({
          ...m,
          capabilities: ensureCapabilities(m.capabilities)
        }))
      : [
          {
            id: 'gemini-web-session',
            label: '网页会话（实验 · 工具与读图）',
            enabled: true,
            capabilities: ['vision', 'tools']
          }
        ];

  return {
    ok: true,
    models,
    latencyMs: 0
  };
}

/**
 * 打开或聚焦网页会话引导标签页，内置防重复开页与登录态检测。
 */
export async function openOrFocusWebBridgeTab(
  deps: WebBridgeDeps = {}
): Promise<{ tabId: number | null; opened: boolean; state: 'ready' | 'needs_login' | 'opened' }> {
  const executeScript = deps.executeScript ?? defaultExecuteScript;
  let tab = await findWebBridgeTab(deps);

  if (!tab) {
    tab = await tryFocusGuidedTabWithoutGetTab(deps);
    if (tab?.id) {
      lastGuidedLoginTabId = tab.id;
      return { tabId: tab.id, opened: false, state: 'needs_login' };
    }
  }

  if (tab?.id) {
    await focusTab(tab, deps);
    if (isAccountsLoginUrl(tab.url)) {
      lastGuidedLoginTabId = tab.id;
      return { tabId: tab.id, opened: false, state: 'needs_login' };
    }
    try {
      const probe = await executeScript(tab.id, probePageInTab);
      if (probe?.ready) {
        return { tabId: tab.id, opened: false, state: 'ready' };
      }
    } catch {
      // 页面跳转登录或未就绪时视为需登录态
    }
    lastGuidedLoginTabId = tab.id;
    return { tabId: tab.id, opened: false, state: 'needs_login' };
  }

  const created = await openLoginGuideTab(deps);
  if (created?.id) {
    return { tabId: created.id, opened: true, state: 'opened' };
  }
  return { tabId: null, opened: false, state: 'needs_login' };
}

/**
 * 检测浏览器中是否存在已登录且输入区就绪的网页会话标签页；缺失或未登录时按需触发前台引导。
 */
export async function pingGeminiWebBridgeProvider(
  _provider?: ProviderConfig,
  deps: WebBridgeDeps = {}
): Promise<ProviderPingResult> {
  const startedAt = Date.now();
  const executeScript = deps.executeScript ?? defaultExecuteScript;
  const shouldGuide = deps.guideLogin !== false;

  let tab = await findWebBridgeTab(deps);
  if (!tab?.id && shouldGuide) {
    const reusedGuided = await tryFocusGuidedTabWithoutGetTab(deps);
    if (reusedGuided?.id) {
      return {
        ok: false,
        latencyMs: Date.now() - startedAt,
        error: '检测到网页标签页尚未登录，已切换至该标签页引导登录，请完成登录后再试。'
      };
    }
    const created = await openLoginGuideTab(deps);
    if (created?.id) {
      return {
        ok: false,
        latencyMs: Date.now() - startedAt,
        error: '未检测到已打开的网页会话标签页，已为你打开登录引导标签页，请完成登录后再试。'
      };
    }
  }

  const latencyMs = Date.now() - startedAt;
  if (!tab?.id) {
    return {
      ok: false,
      latencyMs,
      error: '未检测到已打开的网页会话标签页，请先在浏览器标签页手动打开并登录。'
    };
  }

  if (isAccountsLoginUrl(tab.url)) {
    lastGuidedLoginTabId = tab.id;
    const focused = shouldGuide ? await focusTab(tab, deps) : false;
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: focused
        ? '检测到网页标签页尚未登录，已切换至该标签页引导登录，请完成登录后再试。'
        : '检测到网页标签页尚未登录，请先手动完成登录后再试。'
    };
  }

  try {
    const probe = await executeScript(tab.id, probePageInTab);
    const totalLatency = Date.now() - startedAt;
    if (probe?.ready) {
      return {
        ok: true,
        latencyMs: totalLatency,
        message: '已检测到就绪的网页会话标签页'
      };
    }
    if (probe?.reason === 'not_logged_in') {
      lastGuidedLoginTabId = tab.id;
      const focused = shouldGuide ? await focusTab(tab, deps) : false;
      return {
        ok: false,
        latencyMs: totalLatency,
        error: focused
          ? '检测到网页标签页尚未登录，已切换至该标签页引导登录，请完成登录后再试。'
          : '检测到网页标签页尚未登录，请先手动完成登录后再试。'
      };
    }
    return {
      ok: false,
      latencyMs: totalLatency,
      error: '网页标签页输入框未就绪，请刷新标签页后重试。'
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: `探测网页标签页失败：${err instanceof Error ? err.message : String(err)}`
    };
  }
}

/**
 * 通过后台 DOM 交互复用网页会话执行多轮对话、图片注入与结构化工具调用流式闭环。
 */
export async function streamGeminiWebBridgeCompletion(
  req: LlmCompletionRequest,
  onEvent: (event: LlmStreamEvent) => void,
  deps: WebBridgeDeps = {}
): Promise<LlmCompletionResponse> {
  if (req.signal?.aborted) {
    onEvent({ type: 'done', stopReason: 'aborted' });
    return { text: '', toolCalls: [], stopReason: 'aborted' };
  }

  const executeScript = deps.executeScript ?? defaultExecuteScript;
  const pollIntervalMs = deps.pollIntervalMs ?? WEB_BRIDGE_POLL_INTERVAL_MS;
  const maxPollTimeoutMs = deps.maxPollTimeoutMs ?? WEB_BRIDGE_TIMEOUT_MS;
  const shouldGuide = deps.guideLogin !== false;
  const cache = getTabSessionCache();

  const tab = await findWebBridgeTab(deps);
  if (!tab?.id) {
    if (shouldGuide) {
      const reusedGuided = await tryFocusGuidedTabWithoutGetTab(deps);
      if (reusedGuided?.id) {
        throw new LlmProviderError(
          '网页会话尚未登录，已切换至该标签页引导登录，请完成登录后再试。',
          { statusCode: 401, retryable: false }
        );
      }
      const created = await openLoginGuideTab(deps);
      if (created?.id) {
        throw new LlmProviderError(
          '未检测到已打开的网页会话标签页，已为你打开登录引导标签页，请完成登录后再试。',
          { retryable: false }
        );
      }
    }
    throw new LlmProviderError(
      '未检测到已打开的网页会话标签页，请先在浏览器标签页手动打开并登录。',
      { retryable: false }
    );
  }

  if (isAccountsLoginUrl(tab.url)) {
    lastGuidedLoginTabId = tab.id;
    cache.delete(tab.id);
    const focused = shouldGuide ? await focusTab(tab, deps) : false;
    throw new LlmProviderError(
      focused
        ? '网页会话尚未登录，已切换至该标签页引导登录，请完成登录后再试。'
        : '网页会话尚未登录，请先在标签页手动完成登录后再试。',
      { statusCode: 401, retryable: false }
    );
  }

  // 仅当存在同标签历史缓存时提前探测当前基线数，判断是否在同一会话页连续推进
  const cachedState = cache.get(tab.id);
  let probedBaselineCount: number | undefined;
  if (cachedState) {
    const probe = await executeScript(tab.id, probePageInTab);
    if (probe && probe.ready === false) {
      cache.delete(tab.id);
      if (probe.reason === 'not_logged_in') {
        lastGuidedLoginTabId = tab.id;
        const focused = shouldGuide ? await focusTab(tab, deps) : false;
        throw new LlmProviderError(
          focused
            ? '网页会话尚未登录，已切换至该标签页引导登录，请完成登录后再试。'
            : '网页会话尚未登录，请先在标签页手动完成登录后再试。',
          { statusCode: 401, retryable: false }
        );
      }
      throw new LlmProviderError(
        '未在网页标签页中找到输入框，页面结构可能已变更或尚未加载完成。',
        { retryable: false }
      );
    }
    probedBaselineCount = probe?.baselineCount;
  }

  const { promptText, images } = buildWebPromptPayload(
    req,
    cachedState,
    probedBaselineCount
  );

  // 无图片时保持单参数传递，兼容仅校验字符串首参的轻量调用与测试
  const submitArgs = images.length > 0 ? [promptText, images] : [promptText];
  const submitRes = await executeScript(tab.id, submitPromptInTab, submitArgs);

  if (!submitRes?.ok) {
    cache.delete(tab.id);
    if (submitRes?.reason === 'not_logged_in') {
      lastGuidedLoginTabId = tab.id;
      const focused = shouldGuide ? await focusTab(tab, deps) : false;
      throw new LlmProviderError(
        focused
          ? '网页会话尚未登录，已切换至该标签页引导登录，请完成登录后再试。'
          : '网页会话尚未登录，请先在标签页手动完成登录后再试。',
        { statusCode: 401, retryable: false }
      );
    }
    throw new LlmProviderError(
      submitRes?.reason === 'no_editor'
        ? '未在网页标签页中找到输入框，页面结构可能已变更或尚未加载完成。'
        : '向网页标签页填充消息失败，请刷新页面后重试。',
      { retryable: false }
    );
  }

  const baselineCount = submitRes.baselineCount ?? 0;
  const baselineLastText = submitRes.baselineLastText ?? '';
  const allowedToolNames =
    req.tools && req.tools.length > 0
      ? new Set<string>(req.tools.map((t) => t.name))
      : undefined;

  const startedAt = Date.now();
  let rawMarkdown = '';
  let emittedVisibleText = '';
  let lastPolledCount = baselineCount;
  let stableEmptyPolls = 0;
  let stableDonePolls = 0;

  const emitVisibleDelta = (safeVisible: string) => {
    if (
      safeVisible.length > emittedVisibleText.length &&
      safeVisible.startsWith(emittedVisibleText)
    ) {
      const delta = safeVisible.slice(emittedVisibleText.length);
      emittedVisibleText = safeVisible;
      onEvent({ type: 'text_delta', text: delta });
      return;
    }
    if (safeVisible && safeVisible !== emittedVisibleText) {
      let commonPrefixLen = 0;
      const minLen = Math.min(emittedVisibleText.length, safeVisible.length);
      while (
        commonPrefixLen < minLen &&
        emittedVisibleText.charCodeAt(commonPrefixLen) ===
          safeVisible.charCodeAt(commonPrefixLen)
      ) {
        commonPrefixLen += 1;
      }
      const delta = safeVisible.slice(commonPrefixLen);
      emittedVisibleText = safeVisible;
      if (delta) {
        onEvent({ type: 'text_delta', text: delta });
      }
    }
  };

  const finalizeAborted = (): LlmCompletionResponse => {
    cache.delete(tab.id!);
    const { cleanText } = extractPromptToolCalls(rawMarkdown, {
      allowedToolNames,
      idPrefix: 'web_call',
      enableFallbackBlocks: Boolean(allowedToolNames && allowedToolNames.size > 0)
    });
    onEvent({ type: 'done', stopReason: 'aborted' });
    return { text: cleanText, toolCalls: [], stopReason: 'aborted' };
  };

  const finalizeSuccess = (): LlmCompletionResponse => {
    const { cleanText, toolCalls } = extractPromptToolCalls(rawMarkdown, {
      allowedToolNames,
      idPrefix: 'web_call',
      enableFallbackBlocks: Boolean(allowedToolNames && allowedToolNames.size > 0)
    });

    if (
      cleanText.startsWith(emittedVisibleText) &&
      cleanText.length > emittedVisibleText.length
    ) {
      const tailDelta = cleanText.slice(emittedVisibleText.length);
      emittedVisibleText = cleanText;
      onEvent({ type: 'text_delta', text: tailDelta });
    }

    cache.set(tab.id!, {
      baselineCount: lastPolledCount,
      toolsSignature: computeToolsSignature(req.tools),
      syncedMessageCount: req.messages.length,
      systemSignature: computeSystemSignature(req),
      firstMessageKey: computeFirstMessageKey(req.messages)
    });

    const finalStop: LlmStopReason = toolCalls.length > 0 ? 'tool_use' : 'end_turn';
    for (const call of toolCalls) {
      onEvent({ type: 'tool_call', call });
    }
    onEvent({ type: 'done', stopReason: finalStop });
    return {
      text: cleanText,
      toolCalls,
      stopReason: finalStop
    };
  };

  while (Date.now() - startedAt < maxPollTimeoutMs) {
    if (req.signal?.aborted) {
      return finalizeAborted();
    }

    try {
      await abortableSleep(pollIntervalMs, req.signal);
    } catch {
      return finalizeAborted();
    }

    const polled = await executeScript(tab.id, pollResponseInTab, [baselineCount]);
    if (!polled) continue;

    lastPolledCount = Math.max(lastPolledCount, polled.count);
    const hasNewNode = polled.count > baselineCount;
    const candidateText =
      hasNewNode || polled.text !== baselineLastText ? polled.text : '';

    if (candidateText !== rawMarkdown) {
      rawMarkdown = candidateText;
      stableDonePolls = 0;
      const safeVisible = computeSafeStreamPrefix(rawMarkdown, { allowedToolNames });
      emitVisibleDelta(safeVisible);
    }

    if (!polled.generating && rawMarkdown.length > 0) {
      stableDonePolls += 1;
      if (stableDonePolls >= 2) {
        return finalizeSuccess();
      }
    } else if (!polled.generating && !rawMarkdown) {
      stableEmptyPolls += 1;
      if (stableEmptyPolls >= 40) {
        break;
      }
    }
  }

  if (req.signal?.aborted) {
    return finalizeAborted();
  }

  if (!rawMarkdown) {
    cache.delete(tab.id);
    throw new LlmProviderError(
      '等待网页会话返回超时，请确认网页标签页已登录且网络正常。',
      { retryable: false }
    );
  }

  return finalizeSuccess();
}
