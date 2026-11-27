import type {
  LlmCompletionRequest,
  LlmCompletionResponse,
  LlmStreamEvent,
  ModelDescriptor,
  ProviderConfig,
  ProviderFetchModelsResult,
  ProviderPingResult
} from '@gemini-chrome/shared';
import { abortableSleep, LlmProviderError } from './shared';

const WEB_BRIDGE_TAB_URL_PATTERNS = ['https://gemini.google.com/*'];
const WEB_BRIDGE_POLL_INTERVAL_MS = 350;
const WEB_BRIDGE_TIMEOUT_MS = 90_000;

export interface WebBridgeDeps {
  queryTabs?: (queryInfo: chrome.tabs.QueryInfo) => Promise<chrome.tabs.Tab[]>;
  executeScript?: <T>(
    tabId: number,
    func: (...args: unknown[]) => T,
    args?: unknown[]
  ) => Promise<T | undefined>;
  pollIntervalMs?: number;
  maxPollTimeoutMs?: number;
}

interface ProbePageResult {
  ready: boolean;
  reason?: 'not_logged_in' | 'no_editor';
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

async function defaultQueryTabs(
  queryInfo: chrome.tabs.QueryInfo
): Promise<chrome.tabs.Tab[]> {
  if (typeof chrome === 'undefined' || !chrome.tabs?.query) {
    return [];
  }
  return chrome.tabs.query(queryInfo);
}

async function defaultExecuteScript<T>(
  tabId: number,
  func: (...args: unknown[]) => T,
  args: unknown[] = []
): Promise<T | undefined> {
  if (typeof chrome === 'undefined' || !chrome.scripting?.executeScript) {
    throw new LlmProviderError('当前环境不支持脚本注入，无法访问已打开的网页标签页', {
      retryable: false
    });
  }
  const results = await chrome.scripting.executeScript({
    target: { tabId, allFrames: false },
    func: func as (...a: never[]) => T,
    args: args as never[]
  });
  return results[0]?.result as T | undefined;
}

async function findWebBridgeTab(
  queryTabs: NonNullable<WebBridgeDeps['queryTabs']>
): Promise<chrome.tabs.Tab | null> {
  const tabs = await queryTabs({ url: WEB_BRIDGE_TAB_URL_PATTERNS }).catch(() => []);
  const validTabs = tabs.filter((tab) => typeof tab.id === 'number');
  if (validTabs.length === 0) return null;
  return validTabs.find((tab) => tab.active) ?? validTabs[0];
}

function extractPlainUserPrompt(req: LlmCompletionRequest): string {
  if (req.tools && req.tools.length > 0) {
    throw new LlmProviderError(
      '实验性网页桥接仅支持轻量纯文本对话，暂不支持工具调用，请切换至标准 API 服务商或本地 CLI。',
      { retryable: false }
    );
  }

  let latestUserText = '';
  for (const msg of req.messages) {
    const texts: string[] = [];
    for (const part of msg.parts) {
      if (part.type === 'image' || part.type === 'tool_call' || part.type === 'tool_result') {
        throw new LlmProviderError(
          '实验性网页桥接仅支持轻量纯文本对话，暂不支持图片或工具上下文。',
          { retryable: false }
        );
      }
      if (part.type === 'text' && part.text.trim()) {
        texts.push(part.text.trim());
      }
    }
    if (msg.role === 'user' && texts.length > 0) {
      latestUserText = texts.join('\n');
    }
  }

  if (!latestUserText.trim()) {
    throw new LlmProviderError('请输入纯文本消息后再通过实验性网页桥接发送。', {
      retryable: false
    });
  }
  return latestUserText.trim();
}

// 注入目标页面执行：检测是否已登录且输入框可用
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
  return { ready: true };
}

// 注入目标页面执行：填充纯文本问题并触发发送
function submitPromptInTab(promptArg: unknown): SubmitPromptResult {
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

  const responseNodes = document.querySelectorAll(
    'model-response, [data-message-author-role="model"], .model-response-text, .response-container-content'
  );
  const baselineCount = responseNodes.length;
  const baselineLastText =
    baselineCount > 0
      ? (responseNodes[baselineCount - 1].textContent ?? '').trim()
      : '';

  try {
    editor.focus();
    if (editor instanceof HTMLTextAreaElement) {
      editor.value = promptText;
    } else {
      editor.textContent = promptText;
    }
    editor.dispatchEvent(new InputEvent('input', { bubbles: true, data: promptText }));

    const sendBtn = document.querySelector(
      'button[aria-label*="Send" i], button[aria-label*="发送" i], button.send-button, button[data-test-id="send-button"]'
    ) as HTMLButtonElement | null;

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

// 注入目标页面执行：读取最新助手回复与生成中状态
function pollResponseInTab(baselineArg: unknown): PollResponseResult {
  const baselineCount = Number(baselineArg ?? 0);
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
  const text = (targetNode.textContent ?? '').trim();
  return { text, generating, count };
}

/**
 * 返回实验性网页桥接本地预置模型列表（不发起非官方私有接口请求）。
 */
export async function fetchGeminiWebBridgeModels(
  provider: ProviderConfig
): Promise<ProviderFetchModelsResult> {
  const models: ModelDescriptor[] =
    provider.models.length > 0
      ? provider.models.map((m) => ({ ...m, capabilities: [] }))
      : [
          {
            id: 'gemini-web-session',
            label: '网页会话（实验 · 仅纯文本）',
            enabled: true,
            capabilities: []
          }
        ];

  return {
    ok: true,
    models,
    latencyMs: 0
  };
}

/**
 * 检测用户浏览器中是否存在已登录且输入区就绪的实验性网页会话标签页。
 */
export async function pingGeminiWebBridgeProvider(
  _provider?: ProviderConfig,
  deps: WebBridgeDeps = {}
): Promise<ProviderPingResult> {
  const startedAt = Date.now();
  const queryTabs = deps.queryTabs ?? defaultQueryTabs;
  const executeScript = deps.executeScript ?? defaultExecuteScript;

  const tab = await findWebBridgeTab(queryTabs);
  const latencyMs = Date.now() - startedAt;
  if (!tab?.id) {
    return {
      ok: false,
      latencyMs,
      error: '未检测到已打开的网页会话标签页，请先在浏览器标签页手动打开并登录。'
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
    return {
      ok: false,
      latencyMs: totalLatency,
      error:
        probe?.reason === 'not_logged_in'
          ? '检测到网页标签页尚未登录，请先手动完成登录后再试。'
          : '网页标签页输入框未就绪，请刷新标签页后重试。'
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
 * 通过一次性轻量 DOM 交互复用用户已打开的网页会话执行纯文本流式对话。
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

  const promptText = extractPlainUserPrompt(req);
  const queryTabs = deps.queryTabs ?? defaultQueryTabs;
  const executeScript = deps.executeScript ?? defaultExecuteScript;
  const pollIntervalMs = deps.pollIntervalMs ?? WEB_BRIDGE_POLL_INTERVAL_MS;
  const maxPollTimeoutMs = deps.maxPollTimeoutMs ?? WEB_BRIDGE_TIMEOUT_MS;

  const tab = await findWebBridgeTab(queryTabs);
  if (!tab?.id) {
    throw new LlmProviderError(
      '未检测到已打开的网页会话标签页，请先手动打开并登录对应网页后再试。',
      { retryable: false }
    );
  }

  const submitRes = await executeScript(tab.id, submitPromptInTab, [promptText]);
  if (!submitRes?.ok) {
    if (submitRes?.reason === 'not_logged_in') {
      throw new LlmProviderError(
        '网页会话尚未登录，请先在标签页手动完成登录后再试。',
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
  const startedAt = Date.now();
  let lastText = '';
  let stableEmptyPolls = 0;
  let stableDonePolls = 0;

  while (Date.now() - startedAt < maxPollTimeoutMs) {
    if (req.signal?.aborted) {
      onEvent({ type: 'done', stopReason: 'aborted' });
      return { text: lastText, toolCalls: [], stopReason: 'aborted' };
    }

    try {
      await abortableSleep(pollIntervalMs, req.signal);
    } catch {
      onEvent({ type: 'done', stopReason: 'aborted' });
      return { text: lastText, toolCalls: [], stopReason: 'aborted' };
    }

    const polled = await executeScript(tab.id, pollResponseInTab, [baselineCount]);
    if (!polled) continue;

    const hasNewNode = polled.count > baselineCount;
    const candidateText =
      hasNewNode || polled.text !== baselineLastText ? polled.text : '';

    if (candidateText.length > lastText.length && candidateText.startsWith(lastText)) {
      const delta = candidateText.slice(lastText.length);
      lastText = candidateText;
      stableDonePolls = 0;
      onEvent({ type: 'text_delta', text: delta });
    } else if (candidateText && candidateText !== lastText) {
      let commonPrefixLen = 0;
      const minLen = Math.min(lastText.length, candidateText.length);
      while (
        commonPrefixLen < minLen &&
        lastText.charCodeAt(commonPrefixLen) === candidateText.charCodeAt(commonPrefixLen)
      ) {
        commonPrefixLen += 1;
      }
      const delta = candidateText.slice(commonPrefixLen);
      lastText = candidateText;
      stableDonePolls = 0;
      if (delta) {
        onEvent({ type: 'text_delta', text: delta });
      }
    }

    if (!polled.generating && lastText.length > 0) {
      stableDonePolls += 1;
      if (stableDonePolls >= 2) {
        onEvent({ type: 'done', stopReason: 'end_turn' });
        return { text: lastText, toolCalls: [], stopReason: 'end_turn' };
      }
    } else if (!polled.generating && !lastText) {
      stableEmptyPolls += 1;
      if (stableEmptyPolls >= 40) {
        break;
      }
    }
  }

  if (req.signal?.aborted) {
    onEvent({ type: 'done', stopReason: 'aborted' });
    return { text: lastText, toolCalls: [], stopReason: 'aborted' };
  }

  if (!lastText) {
    throw new LlmProviderError(
      '等待网页会话返回超时，请确认网页标签页已登录且网络正常。',
      { retryable: false }
    );
  }

  onEvent({ type: 'done', stopReason: 'end_turn' });
  return { text: lastText, toolCalls: [], stopReason: 'end_turn' };
}
