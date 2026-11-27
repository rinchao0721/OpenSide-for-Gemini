import type { ModelCapability } from '@gemini-chrome/shared';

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

export function inferModelCapabilities(
  modelId: string,
  hints?: { thinking?: boolean }
): ModelCapability[] {
  const lower = modelId.toLowerCase();
  const caps = new Set<ModelCapability>();

  const isEmbeddingOrImageOnly =
    lower.includes('embedding') || lower.includes('imagen') || lower.includes('aqa');

  if (!isEmbeddingOrImageOnly) {
    caps.add('tools');
  }

  if (
    lower.includes('vision') ||
    lower.includes('gemini-1.5') ||
    lower.includes('gemini-2') ||
    lower.includes('gemini-3') ||
    lower.includes('gpt-4o') ||
    lower.includes('gpt-4.1') ||
    lower.includes('gpt-4-turbo') ||
    lower.includes('gpt-5') ||
    lower.includes('vl')
  ) {
    caps.add('vision');
  }

  if (
    hints?.thinking === true ||
    lower.includes('thinking') ||
    lower.includes('gemini-2.5') ||
    lower.includes('gemini-3') ||
    lower.includes('deepseek-r1') ||
    /^o[134](-|$)/.test(lower)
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
