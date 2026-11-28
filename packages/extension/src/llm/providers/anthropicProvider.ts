import {
  deriveCapabilities,
  inferAutoModelMeta,
  resolveModelMeta,
  type BrowserToolName,
  type LlmCompletionRequest,
  type LlmCompletionResponse,
  type LlmContentPart,
  type LlmStopReason,
  type LlmStreamEvent,
  type LlmToolCall,
  type LlmUsage,
  type ModelDescriptor,
  type ProviderConfig,
  type ProviderFetchModelsResult,
  type ProviderPingResult
} from '@gemini-chrome/shared';
import { getCachedModelCatalogSync } from '../../lib/modelCatalogCache';
import { toAnthropicTools } from '../schemaConverter';
import { parseSseStream } from '../sseParser';
import {
  buildMergedRequestBody,
  formatHttpError,
  formatNetworkError,
  inferModelCapabilities,
  isLocalhostUrl,
  isRetryableHttpStatus,
  LlmProviderError,
  normalizeBaseUrl
} from './shared';

const DEFAULT_ANTHROPIC_BASE = 'https://api.anthropic.com/v1';
const ANTHROPIC_VERSION = '2023-06-01';
const DEFAULT_MAX_TOKENS = 4096;

type AnthropicContentBlockPayload =
  | { type: 'text'; text: string }
  | {
      type: 'image';
      source: {
        type: 'base64';
        media_type: string;
        data: string;
      };
    }
  | {
      type: 'tool_use';
      id: string;
      name: string;
      input: Record<string, unknown>;
    }
  | {
      type: 'tool_result';
      tool_use_id: string;
      is_error?: boolean;
      content:
        | string
        | Array<
            | { type: 'text'; text: string }
            | {
                type: 'image';
                source: { type: 'base64'; media_type: string; data: string };
              }
          >;
    };

interface AnthropicMessagePayload {
  role: 'user' | 'assistant';
  content: AnthropicContentBlockPayload[];
}

interface AnthropicSseEvent {
  type?: string;
  index?: number;
  message?: {
    usage?: {
      input_tokens?: number;
      output_tokens?: number;
    };
  };
  content_block?: {
    type?: string;
    text?: string;
    thinking?: string;
    id?: string;
    name?: string;
    input?: Record<string, unknown>;
  };
  delta?: {
    type?: string;
    text?: string;
    thinking?: string;
    partial_json?: string;
    stop_reason?: string;
  };
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
  };
  error?: {
    type?: string;
    message?: string;
  };
}

interface ActiveBlockState {
  type: 'text' | 'thinking' | 'tool_use';
  id?: string;
  name?: string;
  initialInput?: Record<string, unknown>;
  inputJsonText: string;
  emitted: boolean;
}

function getProviderLabel(provider: ProviderConfig): string {
  return provider.name.trim() || 'Anthropic 兼容服务商';
}

function resolveAnthropicHeaders(provider: ProviderConfig): Record<string, string> {
  const apiKey = provider.apiKey?.trim() ?? '';
  const allowEmpty = Boolean(provider.allowEmptyApiKey) || isLocalhostUrl(provider.baseUrl);
  if (!apiKey && !allowEmpty) {
    throw new LlmProviderError(`${getProviderLabel(provider)} 缺少 API Key`, {
      statusCode: 401,
      retryable: false
    });
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'anthropic-version': ANTHROPIC_VERSION,
    'anthropic-dangerous-direct-browser-access': 'true'
  };
  if (apiKey) {
    headers['x-api-key'] = apiKey;
  }
  return headers;
}

function buildAnthropicPayload(req: LlmCompletionRequest): Record<string, unknown> {
  const systemChunks: string[] = [];
  if (req.systemPrompt?.trim()) {
    systemChunks.push(req.systemPrompt.trim());
  }

  const messages: AnthropicMessagePayload[] = [];
  const pushMessage = (
    role: 'user' | 'assistant',
    blocks: AnthropicContentBlockPayload[]
  ) => {
    if (blocks.length === 0) return;
    const prev = messages[messages.length - 1];
    // Anthropic Messages API 要求严格 user / assistant 交替
    if (prev && prev.role === role) {
      prev.content.push(...blocks);
    } else {
      messages.push({ role, content: blocks });
    }
  };

  for (const msg of req.messages) {
    if (msg.role === 'system') {
      const sysText = msg.parts
        .filter((p): p is Extract<LlmContentPart, { type: 'text' }> => p.type === 'text')
        .map((p) => p.text)
        .join('\n')
        .trim();
      if (sysText) systemChunks.push(sysText);
      continue;
    }

    if (msg.role === 'assistant') {
      const blocks: AnthropicContentBlockPayload[] = [];
      for (const part of msg.parts) {
        if (part.type === 'text' && part.text) {
          blocks.push({ type: 'text', text: part.text });
        } else if (part.type === 'tool_call') {
          blocks.push({
            type: 'tool_use',
            id: part.call.id,
            name: part.call.name,
            input: part.call.args ?? {}
          });
        }
      }
      pushMessage('assistant', blocks);
      continue;
    }

    const blocks: AnthropicContentBlockPayload[] = [];
    for (const part of msg.parts) {
      if (part.type === 'text' && part.text) {
        blocks.push({ type: 'text', text: part.text });
      } else if (part.type === 'image') {
        blocks.push({
          type: 'image',
          source: {
            type: 'base64',
            media_type: part.mimeType,
            data: part.dataBase64
          }
        });
      } else if (part.type === 'tool_result') {
        const textContent = part.text || (part.ok ? 'ok' : 'error');
        if (part.imageBase64) {
          blocks.push({
            type: 'tool_result',
            tool_use_id: part.toolCallId,
            is_error: !part.ok,
            content: [
              { type: 'text', text: textContent },
              {
                type: 'image',
                source: {
                  type: 'base64',
                  media_type: part.imageMimeType ?? 'image/png',
                  data: part.imageBase64
                }
              }
            ]
          });
        } else {
          blocks.push({
            type: 'tool_result',
            tool_use_id: part.toolCallId,
            is_error: !part.ok,
            content: textContent
          });
        }
      }
    }
    pushMessage('user', blocks);
  }

  const baseMaxTokens =
    typeof req.maxOutputTokens === 'number' && req.maxOutputTokens > 0
      ? req.maxOutputTokens
      : DEFAULT_MAX_TOKENS;

  const baseBody: Record<string, unknown> = {
    model: req.modelId,
    messages,
    stream: true,
    max_tokens: baseMaxTokens
  };

  if (systemChunks.length > 0) {
    baseBody.system = systemChunks.join('\n\n');
  }

  if (typeof req.temperature === 'number') {
    baseBody.temperature = req.temperature;
  }

  if (req.tools && req.tools.length > 0) {
    baseBody.tools = toAnthropicTools(req.tools);
  }

  const body = buildMergedRequestBody(baseBody, req);
  const thinkingObj =
    body.thinking && typeof body.thinking === 'object' && !Array.isArray(body.thinking)
      ? (body.thinking as Record<string, unknown>)
      : undefined;

  if (thinkingObj?.type === 'enabled') {
    // 启用思考模式时不可传 temperature，且 max_tokens 必须大于 budget_tokens
    delete body.temperature;
    const budget =
      typeof thinkingObj.budget_tokens === 'number' && thinkingObj.budget_tokens > 0
        ? thinkingObj.budget_tokens
        : 0;
    const currentMax =
      typeof body.max_tokens === 'number' && body.max_tokens > 0
        ? body.max_tokens
        : DEFAULT_MAX_TOKENS;
    if (budget > 0 && currentMax <= budget) {
      body.max_tokens = budget + 4096;
    }
  }

  return body;
}

function safeParseToolInput(
  rawJson: string,
  fallbackInput?: Record<string, unknown>
): Record<string, unknown> {
  const trimmed = rawJson.trim();
  if (!trimmed) {
    return fallbackInput && Object.keys(fallbackInput).length > 0 ? fallbackInput : {};
  }
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { _raw: trimmed };
  } catch {
    return { _raw: trimmed };
  }
}

function mapAnthropicStopReason(
  raw: string | undefined,
  hasTools: boolean
): LlmStopReason {
  if (hasTools || raw === 'tool_use') return 'tool_use';
  if (raw === 'max_tokens') return 'max_tokens';
  return 'end_turn';
}

export async function streamAnthropicCompletion(
  req: LlmCompletionRequest,
  onEvent: (event: LlmStreamEvent) => void
): Promise<LlmCompletionResponse> {
  const label = getProviderLabel(req.provider);
  const headers = resolveAnthropicHeaders(req.provider);
  const baseUrl = normalizeBaseUrl(req.provider.baseUrl, DEFAULT_ANTHROPIC_BASE);
  const endpoint = `${baseUrl}/messages`;

  if (req.signal?.aborted) {
    onEvent({ type: 'done', stopReason: 'aborted' });
    return { text: '', toolCalls: [], stopReason: 'aborted' };
  }

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(buildAnthropicPayload(req)),
      signal: req.signal
    });
  } catch (err) {
    if (req.signal?.aborted) {
      onEvent({ type: 'done', stopReason: 'aborted' });
      return { text: '', toolCalls: [], stopReason: 'aborted' };
    }
    throw new LlmProviderError(formatNetworkError(err, label), { retryable: true });
  }

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new LlmProviderError(formatHttpError(response.status, errorText, label), {
      statusCode: response.status,
      retryable: isRetryableHttpStatus(response.status)
    });
  }

  let text = '';
  let thinking = '';
  const toolCalls: LlmToolCall[] = [];
  const usage: LlmUsage = {};
  let hasUsage = false;
  let rawStopReason: string | undefined;

  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json') && !contentType.includes('text/event-stream')) {
    const rawJson = await response.text().catch(() => '');
    if (rawJson.trim()) {
      let parsed: {
        content?: Array<{
          type?: string;
          text?: string;
          thinking?: string;
          id?: string;
          name?: string;
          input?: Record<string, unknown>;
        }>;
        stop_reason?: string;
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      try {
        parsed = JSON.parse(rawJson);
      } catch (err) {
        throw new LlmProviderError(
          `${label} 响应 JSON 解析失败：${err instanceof Error ? err.message : String(err)}`,
          { statusCode: response.status, retryable: false }
        );
      }

      if (parsed.usage) {
        usage.inputTokens = parsed.usage.input_tokens;
        usage.outputTokens = parsed.usage.output_tokens;
        if (
          typeof usage.inputTokens === 'number' ||
          typeof usage.outputTokens === 'number'
        ) {
          usage.totalTokens = (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0);
          hasUsage = true;
          onEvent({ type: 'usage', usage: { ...usage } });
        }
      }

      for (const block of parsed.content ?? []) {
        if (block.type === 'thinking' && typeof block.thinking === 'string' && block.thinking) {
          thinking += block.thinking;
          onEvent({ type: 'thinking_delta', text: block.thinking });
        } else if (block.type === 'text' && typeof block.text === 'string' && block.text) {
          text += block.text;
          onEvent({ type: 'text_delta', text: block.text });
        } else if (block.type === 'tool_use' && block.name) {
          const call: LlmToolCall = {
            id: block.id?.trim() || `anthropic_call_${toolCalls.length + 1}`,
            name: block.name as BrowserToolName,
            args: block.input && typeof block.input === 'object' ? block.input : {}
          };
          toolCalls.push(call);
          onEvent({ type: 'tool_call', call });
        }
      }
      rawStopReason = parsed.stop_reason;
    }
  } else if (response.body) {
    const blocks = new Map<number, ActiveBlockState>();

    const finalizeBlock = (block: ActiveBlockState | undefined) => {
      if (!block || block.type !== 'tool_use' || block.emitted || !block.name) return;
      block.emitted = true;
      const call: LlmToolCall = {
        id:
          block.id?.trim() ||
          `anthropic_call_${toolCalls.length + 1}_${Date.now().toString(36)}`,
        name: block.name as BrowserToolName,
        args: safeParseToolInput(block.inputJsonText, block.initialInput)
      };
      toolCalls.push(call);
      onEvent({ type: 'tool_call', call });
    };

    for await (const payload of parseSseStream(response.body, req.signal)) {
      let event: AnthropicSseEvent;
      try {
        event = JSON.parse(payload) as AnthropicSseEvent;
      } catch {
        continue;
      }

      if (event.type === 'error') {
        const errMsg = event.error?.message?.trim() || '流式响应返回错误事件';
        throw new LlmProviderError(`${label} 推理失败：${errMsg}`, {
          retryable: false
        });
      }

      if (event.type === 'message_start' && event.message?.usage) {
        usage.inputTokens = event.message.usage.input_tokens;
        usage.totalTokens = (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0);
        hasUsage = true;
        onEvent({ type: 'usage', usage: { ...usage } });
        continue;
      }

      if (event.type === 'content_block_start') {
        const idx = typeof event.index === 'number' ? event.index : 0;
        const cb = event.content_block;
        if (!cb) continue;

        if (cb.type === 'thinking') {
          blocks.set(idx, { type: 'thinking', inputJsonText: '', emitted: false });
          if (typeof cb.thinking === 'string' && cb.thinking) {
            thinking += cb.thinking;
            onEvent({ type: 'thinking_delta', text: cb.thinking });
          }
        } else if (cb.type === 'tool_use') {
          blocks.set(idx, {
            type: 'tool_use',
            id: cb.id,
            name: cb.name,
            initialInput:
              cb.input && typeof cb.input === 'object' ? cb.input : undefined,
            inputJsonText: '',
            emitted: false
          });
        } else {
          blocks.set(idx, { type: 'text', inputJsonText: '', emitted: false });
          if (typeof cb.text === 'string' && cb.text) {
            text += cb.text;
            onEvent({ type: 'text_delta', text: cb.text });
          }
        }
        continue;
      }

      if (event.type === 'content_block_delta' && event.delta) {
        const idx = typeof event.index === 'number' ? event.index : 0;
        const block = blocks.get(idx);
        if (event.delta.type === 'thinking_delta' && typeof event.delta.thinking === 'string') {
          thinking += event.delta.thinking;
          onEvent({ type: 'thinking_delta', text: event.delta.thinking });
        } else if (event.delta.type === 'text_delta' && typeof event.delta.text === 'string') {
          text += event.delta.text;
          onEvent({ type: 'text_delta', text: event.delta.text });
        } else if (
          event.delta.type === 'input_json_delta' &&
          typeof event.delta.partial_json === 'string' &&
          block
        ) {
          block.inputJsonText += event.delta.partial_json;
        }
        continue;
      }

      if (event.type === 'content_block_stop') {
        const idx = typeof event.index === 'number' ? event.index : 0;
        finalizeBlock(blocks.get(idx));
        continue;
      }

      if (event.type === 'message_delta') {
        if (event.delta?.stop_reason) {
          rawStopReason = event.delta.stop_reason;
        }
        if (typeof event.usage?.output_tokens === 'number') {
          usage.outputTokens = event.usage.output_tokens;
          usage.totalTokens = (usage.inputTokens ?? 0) + usage.outputTokens;
          hasUsage = true;
          onEvent({ type: 'usage', usage: { ...usage } });
        }
      }
    }

    // 兜底冲刷未显式收到 content_block_stop 的工具调用块
    const sortedIndices = Array.from(blocks.keys()).sort((a, b) => a - b);
    for (const idx of sortedIndices) {
      finalizeBlock(blocks.get(idx));
    }
  }

  const stopReason: LlmStopReason = req.signal?.aborted
    ? 'aborted'
    : mapAnthropicStopReason(rawStopReason, toolCalls.length > 0);

  onEvent({ type: 'done', stopReason });
  return {
    text,
    thinking: thinking || undefined,
    toolCalls,
    usage: hasUsage ? usage : undefined,
    stopReason
  };
}

/**
 * 拉取 Anthropic 兼容服务商的 /models 列表（兼容部分中转未实现该接口的情况）。
 */
export async function fetchAnthropicModels(
  provider: ProviderConfig
): Promise<ProviderFetchModelsResult> {
  const startedAt = Date.now();
  const label = getProviderLabel(provider);
  let headers: Record<string, string>;
  try {
    headers = resolveAnthropicHeaders(provider);
  } catch (err) {
    return {
      ok: false,
      models: [],
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err)
    };
  }

  const baseUrl = normalizeBaseUrl(provider.baseUrl, DEFAULT_ANTHROPIC_BASE);
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/models`, {
      method: 'GET',
      headers
    });
  } catch (err) {
    return {
      ok: false,
      models: [],
      latencyMs: Date.now() - startedAt,
      error: formatNetworkError(err, label)
    };
  }

  const latencyMs = Date.now() - startedAt;
  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    if (response.status === 404 || response.status === 405 || response.status === 501) {
      return {
        ok: false,
        models: [],
        latencyMs,
        error: `${label} 端点未提供 /models 模型列表接口 (HTTP ${response.status})，请在下方手动添加模型 ID`
      };
    }
    return {
      ok: false,
      models: [],
      latencyMs,
      error: formatHttpError(response.status, errorText, label)
    };
  }

  try {
    const json = (await response.json()) as {
      data?: Array<{ id?: string; display_name?: string }>;
    };
    const rawList = Array.isArray(json.data) ? json.data : [];
    const seen = new Set<string>();
    const models: ModelDescriptor[] = [];
    const cachedCatalog = getCachedModelCatalogSync()?.catalog ?? null;

    for (const item of rawList) {
      const id = item.id?.trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const autoMeta = inferAutoModelMeta({
        modelId: id,
        protocol: provider.protocol,
        catalog: cachedCatalog
      });
      const baseCaps = inferModelCapabilities(id);
      const descriptor: ModelDescriptor = {
        id,
        label: item.display_name?.trim() || id,
        enabled: true,
        capabilities: baseCaps,
        contextWindow: autoMeta.contextWindow,
        autoMeta,
        smartConfig: true
      };
      descriptor.capabilities = deriveCapabilities(baseCaps, resolveModelMeta(descriptor));
      models.push(descriptor);
    }

    return { ok: true, models, latencyMs };
  } catch (err) {
    return {
      ok: false,
      models: [],
      latencyMs,
      error: `${label} 模型列表解析失败：${err instanceof Error ? err.message : String(err)}`
    };
  }
}

/**
 * 检测 Anthropic 兼容服务商连通性与凭证有效性，并返回真实 RTT 延迟。
 */
export async function pingAnthropicProvider(
  provider: ProviderConfig
): Promise<ProviderPingResult> {
  const startedAt = Date.now();
  const label = getProviderLabel(provider);
  let headers: Record<string, string>;
  try {
    headers = resolveAnthropicHeaders(provider);
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err)
    };
  }

  const baseUrl = normalizeBaseUrl(provider.baseUrl, DEFAULT_ANTHROPIC_BASE);
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/models`, {
      method: 'GET',
      headers
    });
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: formatNetworkError(err, label)
    };
  }

  const latencyMs = Date.now() - startedAt;
  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    const error =
      response.status === 404 || response.status === 405 || response.status === 501
        ? `${label} 端点不支持 /models 探测 (HTTP ${response.status})`
        : formatHttpError(response.status, errorText, label);
    return {
      ok: false,
      latencyMs,
      statusCode: response.status,
      error
    };
  }

  return {
    ok: true,
    latencyMs,
    statusCode: response.status,
    message: `${label} 连通正常`
  };
}
