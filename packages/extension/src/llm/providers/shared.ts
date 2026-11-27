import type {
  LlmCompletionRequest,
  ModelCapability,
  ProviderConfig,
  ThinkingLevel
} from '@gemini-chrome/shared';

export const THINKING_BUDGET_BY_LEVEL: Record<ThinkingLevel, number> = {
  off: 0,
  low: 1024,
  medium: 8192,
  high: 24576
};

export function modelSupportsThinking(
  provider: ProviderConfig,
  modelId: string
): boolean {
  const model = provider.models.find((m) => m.id === modelId);
  return model?.capabilities.includes('thinking') ?? false;
}

export function resolveEffectiveThinkingLevel(
  req: Pick<LlmCompletionRequest, 'provider' | 'modelId' | 'thinkingLevel'>
): ThinkingLevel {
  if (!modelSupportsThinking(req.provider, req.modelId)) {
    return 'off';
  }
  const level = req.thinkingLevel;
  if (level === 'low' || level === 'medium' || level === 'high' || level === 'off') {
    return level;
  }
  return 'off';
}

export class LlmProviderError extends Error {
  readonly statusCode?: number;
  readonly retryable: boolean;

  constructor(message: string, options?: { statusCode?: number; retryable?: boolean }) {
    super(message);
    this.name = 'LlmProviderError';
    this.statusCode = options?.statusCode;
    this.retryable = options?.retryable ?? false;
  }
}

export function normalizeBaseUrl(raw: string | undefined, fallback: string): string {
  const chosen = raw?.trim() || fallback;
  return chosen.replace(/\/+$/, '');
}

export function isRetryableHttpStatus(status: number): boolean {
  return status === 429 || status === 408 || (status >= 500 && status < 600);
}

export function extractErrorDetail(bodyText: string): string {
  const trimmed = bodyText.trim();
  if (!trimmed) return '';
  try {
    const parsed = JSON.parse(trimmed) as {
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof parsed.error === 'string' && parsed.error.trim()) {
      return parsed.error.trim();
    }
    if (
      parsed.error &&
      typeof parsed.error === 'object' &&
      typeof parsed.error.message === 'string' &&
      parsed.error.message.trim()
    ) {
      return parsed.error.message.trim();
    }
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      return parsed.message.trim();
    }
  } catch {
    // 非 JSON 错误体直接截取文本
  }
  return trimmed.slice(0, 260);
}

export function formatHttpError(
  status: number,
  bodyText: string,
  providerLabel: string
): string {
  const detail = extractErrorDetail(bodyText);
  const suffix = detail ? `：${detail}` : '';

  if (status === 401 || status === 403) {
    return `${providerLabel} 凭证无效或权限不足 (HTTP ${status})${suffix}`;
  }
  if (status === 404) {
    return `${providerLabel} 请求端点或模型不存在 (HTTP 404)${suffix}`;
  }
  if (status === 429) {
    return `${providerLabel} 请求过于频繁或配额限流 (HTTP 429)${suffix}`;
  }
  if (status >= 500) {
    return `${providerLabel} 服务端异常 (HTTP ${status})${suffix}`;
  }
  return `${providerLabel} 请求失败 (HTTP ${status})${suffix}`;
}

export function formatNetworkError(err: unknown, providerLabel: string): string {
  const msg = err instanceof Error ? err.message : String(err);
  return `${providerLabel} 网络请求失败或被跨域拦截：${msg}`;
}

const LOCALHOST_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1', '0.0.0.0']);

/**
 * 判断服务商 Base URL 是否指向本机回环地址，用于本地免 API Key 放行。
 */
export function isLocalhostUrl(rawUrl?: string): boolean {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return false;
  try {
    const withProto = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
      ? trimmed
      : `http://${trimmed}`;
    const host = new URL(withProto).hostname.toLowerCase();
    return LOCALHOST_HOSTS.has(host);
  } catch {
    return false;
  }
}

const NON_CHAT_MODEL_RE =
  /(?:^|[-_/])(imagen|nano-banana|embedding|embed|tts|whisper|rerank|aqa)(?:$|[-_/])|-image(?:$|[-_])/i;

export function inferModelCapabilities(
  modelId: string,
  hints?: {
    thinking?: boolean;
    vision?: boolean;
    modalities?: string[];
    supportsGenerateContent?: boolean;
  }
): ModelCapability[] {
  const lower = modelId.toLowerCase();
  const baseName = lower.includes('/') ? lower.slice(lower.lastIndexOf('/') + 1) : lower;
  const caps = new Set<ModelCapability>();

  const isNonChatModel =
    NON_CHAT_MODEL_RE.test(baseName) || hints?.supportsGenerateContent === false;

  if (!isNonChatModel) {
    caps.add('tools');
  }

  const hasImageModality =
    hints?.vision === true ||
    (Array.isArray(hints?.modalities) &&
      hints.modalities.some((m) => m.toLowerCase().includes('image')));

  const isGeminiVision =
    !isNonChatModel &&
    /(?:^|[-_])gemini-(?:1\.5|2|3|4|omni|pro-vision)/.test(baseName);

  const isOpenAiVision =
    !isNonChatModel &&
    (/^(?:gpt-4o|gpt-4\.1|gpt-4-turbo|gpt-5)/.test(baseName) ||
      /^o[134](-|$)/.test(baseName));

  const isAnthropicVision =
    !isNonChatModel &&
    /^claude-(?:3|4|sonnet|opus|haiku)/.test(baseName);

  const isMultimodalCnOrOpen =
    !isNonChatModel &&
    (/qwen.*-vl/.test(baseName) ||
      /\bqvq\b/.test(baseName) ||
      baseName.includes('glm-4v') ||
      baseName.includes('glm-4.5v') ||
      baseName.includes('glm-4.6v') ||
      baseName.includes('kimi-k2.5') ||
      baseName.includes('kimi-k3') ||
      baseName.includes('minimax-m3') ||
      /(?:^|[-_:/])(vision|vl|pixtral|llava|internvl)(?:$|[-_:/])/.test(baseName));

  if (
    hasImageModality ||
    isGeminiVision ||
    isOpenAiVision ||
    isAnthropicVision ||
    isMultimodalCnOrOpen
  ) {
    caps.add('vision');
  }

  if (
    !isNonChatModel &&
    (hints?.thinking === true ||
      baseName.includes('thinking') ||
      baseName.includes('reasoner') ||
      baseName.includes('gemini-2.5') ||
      baseName.includes('gemini-3') ||
      baseName.includes('gemini-4') ||
      baseName.includes('claude-3-7') ||
      baseName.includes('claude-sonnet-4') ||
      baseName.includes('claude-opus-4') ||
      baseName.includes('claude-4') ||
      baseName.includes('glm-4.5') ||
      baseName.includes('kimi-k2.5') ||
      baseName.includes('minimax-m3') ||
      baseName.includes('deepseek-r1') ||
      /^o[134](-|$)/.test(baseName))
  ) {
    caps.add('thinking');
  }

  return Array.from(caps);
}

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new LlmProviderError('任务已被用户中断', { retryable: false }));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new LlmProviderError('任务已被用户中断', { retryable: false }));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
