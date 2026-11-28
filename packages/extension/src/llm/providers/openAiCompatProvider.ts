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
import { toOpenAiTools } from '../schemaConverter';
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

const DEFAULT_OPENAI_BASE = 'https://api.openai.com/v1';

interface OpenAiMessagePayload {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content?:
    | string
    | null
    | Array<
        | { type: 'text'; text: string }
        | { type: 'image_url'; image_url: { url: string } }
      >;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: {
      name: string;
      arguments: string;
    };
  }>;
  tool_call_id?: string;
}

interface OpenAiStreamChunk {
  choices?: Array<{
    delta?: {
      content?: string | null;
      reasoning_content?: string | null;
      reasoning?: string | null;
      tool_calls?: Array<{
        index?: number;
        id?: string;
        function?: {
          name?: string;
          arguments?: string;
        };
      }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

interface ToolCallAccumulator {
  index: number;
  id: string;
  name: string;
  argumentsText: string;
}

function buildOpenAiMessages(req: LlmCompletionRequest): OpenAiMessagePayload[] {
  const result: OpenAiMessagePayload[] = [];
  if (req.systemPrompt?.trim()) {
    result.push({ role: 'system', content: req.systemPrompt.trim() });
  }

  let pendingToolImages: Array<{
    toolName: BrowserToolName;
    imageBase64: string;
    imageMimeType: 'image/png' | 'image/jpeg';
  }> = [];

  const flushToolImages = () => {
    if (pendingToolImages.length === 0) return;
    const contentParts: Array<
      { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
    > = [
      {
        type: 'text',
        text: `以上工具调用返回了 ${pendingToolImages.length} 张截图，请结合画面继续分析：`
      }
    ];
    for (const img of pendingToolImages) {
      contentParts.push({
        type: 'image_url',
        image_url: { url: `data:${img.imageMimeType};base64,${img.imageBase64}` }
      });
    }
    result.push({ role: 'user', content: contentParts });
    pendingToolImages = [];
  };

  for (const msg of req.messages) {
    if (msg.role !== 'tool') {
      flushToolImages();
    }

    if (msg.role === 'system') {
      const sysText = msg.parts
        .filter((p): p is Extract<LlmContentPart, { type: 'text' }> => p.type === 'text')
        .map((p) => p.text)
        .join('\n')
        .trim();
      if (sysText) {
        result.push({ role: 'system', content: sysText });
      }
      continue;
    }

    if (msg.role === 'user') {
      const hasImage = msg.parts.some((p) => p.type === 'image');
      if (!hasImage) {
        const text = msg.parts
          .filter((p): p is Extract<LlmContentPart, { type: 'text' }> => p.type === 'text')
          .map((p) => p.text)
          .join('\n');
        result.push({ role: 'user', content: text });
      } else {
        const content: Array<
          { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
        > = [];
        for (const p of msg.parts) {
          if (p.type === 'text' && p.text) {
            content.push({ type: 'text', text: p.text });
          } else if (p.type === 'image') {
            content.push({
              type: 'image_url',
              image_url: { url: `data:${p.mimeType};base64,${p.dataBase64}` }
            });
          }
        }
        result.push({ role: 'user', content });
      }
      continue;
    }

    if (msg.role === 'assistant') {
      const text = msg.parts
        .filter((p): p is Extract<LlmContentPart, { type: 'text' }> => p.type === 'text')
        .map((p) => p.text)
        .join('');
      const toolCalls = msg.parts
        .filter((p): p is Extract<LlmContentPart, { type: 'tool_call' }> => p.type === 'tool_call')
        .map((p) => ({
          id: p.call.id,
          type: 'function' as const,
          function: {
            name: p.call.name,
            arguments: JSON.stringify(p.call.args ?? {})
          }
        }));

      const payload: OpenAiMessagePayload = {
        role: 'assistant',
        content: text || (toolCalls.length > 0 ? null : '')
      };
      if (toolCalls.length > 0) {
        payload.tool_calls = toolCalls;
      }
      result.push(payload);
      continue;
    }

    if (msg.role === 'tool') {
      for (const p of msg.parts) {
        if (p.type !== 'tool_result') continue;
        result.push({
          role: 'tool',
          tool_call_id: p.toolCallId,
          content: p.text || (p.ok ? 'ok' : 'error')
        });
        if (p.imageBase64) {
          pendingToolImages.push({
            toolName: p.toolName,
            imageBase64: p.imageBase64,
            imageMimeType: p.imageMimeType ?? 'image/png'
          });
        }
      }
    }
  }

  flushToolImages();
  return result;
}

function safeParseToolArguments(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  if (!trimmed) return {};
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

function getProviderLabel(provider: ProviderConfig): string {
  return provider.name.trim() || '自定义服务商';
}

function resolveOpenAiHeaders(provider: ProviderConfig): Record<string, string> {
  const apiKey = provider.apiKey?.trim() ?? '';
  const allowEmpty =
    Boolean(provider.allowEmptyApiKey) || isLocalhostUrl(provider.baseUrl);
  if (!apiKey && !allowEmpty) {
    throw new LlmProviderError(`${getProviderLabel(provider)} 缺少 API Key`, {
      statusCode: 401,
      retryable: false
    });
  }
  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  return headers;
}

/**
 * 调用 OpenAI 兼容 /chat/completions 接口执行流式补全并增量拼接 tool_calls。
 */
export async function streamOpenAiCompatCompletion(
  req: LlmCompletionRequest,
  onEvent: (event: LlmStreamEvent) => void
): Promise<LlmCompletionResponse> {
  const label = getProviderLabel(req.provider);
  const headers = resolveOpenAiHeaders(req.provider);
  const baseUrl = normalizeBaseUrl(req.provider.baseUrl, DEFAULT_OPENAI_BASE);
  const endpoint = `${baseUrl}/chat/completions`;

  if (req.signal?.aborted) {
    onEvent({ type: 'done', stopReason: 'aborted' });
    return { text: '', toolCalls: [], stopReason: 'aborted' };
  }

  const baseBody: Record<string, unknown> = {
    model: req.modelId,
    messages: buildOpenAiMessages(req),
    stream: true
  };
  if (typeof req.temperature === 'number') {
    baseBody.temperature = req.temperature;
  }
  if (typeof req.maxOutputTokens === 'number') {
    baseBody.max_tokens = req.maxOutputTokens;
  }
  if (req.tools && req.tools.length > 0) {
    baseBody.tools = toOpenAiTools(req.tools);
  }
  const body = buildMergedRequestBody(baseBody, req);

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: req.signal
    });
  } catch (err) {
    if (req.signal?.aborted) {
      onEvent({ type: 'done', stopReason: 'aborted' });
      return { text: '', toolCalls: [], stopReason: 'aborted' };
    }
    throw new LlmProviderError(formatNetworkError(err, label), {
      retryable: true
    });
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
  let usage: LlmUsage | undefined;
  let finishReason: string | null | undefined;
  const toolAccMap = new Map<number, ToolCallAccumulator>();

  if (response.body) {
    for await (const payload of parseSseStream(response.body, req.signal)) {
      let chunk: OpenAiStreamChunk;
      try {
        chunk = JSON.parse(payload) as OpenAiStreamChunk;
      } catch {
        continue;
      }

      if (chunk.usage) {
        usage = {
          inputTokens: chunk.usage.prompt_tokens,
          outputTokens: chunk.usage.completion_tokens,
          totalTokens: chunk.usage.total_tokens
        };
        onEvent({ type: 'usage', usage });
      }

      const choice = chunk.choices?.[0];
      if (!choice) continue;
      if (choice.finish_reason) {
        finishReason = choice.finish_reason;
      }

      const delta = choice.delta;
      if (!delta) continue;

      const reasoningDelta = delta.reasoning_content ?? delta.reasoning;
      if (typeof reasoningDelta === 'string' && reasoningDelta.length > 0) {
        thinking += reasoningDelta;
        onEvent({ type: 'thinking_delta', text: reasoningDelta });
      }

      if (typeof delta.content === 'string' && delta.content.length > 0) {
        text += delta.content;
        onEvent({ type: 'text_delta', text: delta.content });
      }

      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          const idx = typeof tc.index === 'number' ? tc.index : 0;
          let acc = toolAccMap.get(idx);
          if (!acc) {
            acc = {
              index: idx,
              id: tc.id?.trim() || `openai_call_${idx}_${Date.now().toString(36)}`,
              name: '',
              argumentsText: ''
            };
            toolAccMap.set(idx, acc);
          } else if (tc.id?.trim()) {
            acc.id = tc.id.trim();
          }

          if (typeof tc.function?.name === 'string') {
            acc.name += tc.function.name;
          }
          if (typeof tc.function?.arguments === 'string') {
            acc.argumentsText += tc.function.arguments;
          }
        }
      }
    }
  }

  const sortedAccs = Array.from(toolAccMap.values()).sort((a, b) => a.index - b.index);
  const toolCalls: LlmToolCall[] = [];
  for (const acc of sortedAccs) {
    if (!acc.name.trim()) continue;
    const call: LlmToolCall = {
      id: acc.id,
      name: acc.name.trim() as BrowserToolName,
      args: safeParseToolArguments(acc.argumentsText)
    };
    toolCalls.push(call);
    onEvent({ type: 'tool_call', call });
  }

  let stopReason: LlmStopReason = 'end_turn';
  if (req.signal?.aborted) {
    stopReason = 'aborted';
  } else if (toolCalls.length > 0 || finishReason === 'tool_calls') {
    stopReason = 'tool_use';
  } else if (finishReason === 'length') {
    stopReason = 'max_tokens';
  }

  onEvent({ type: 'done', stopReason });
  return {
    text,
    thinking: thinking || undefined,
    toolCalls,
    usage,
    stopReason
  };
}

function extractModalities(architecture?: {
  input_modalities?: unknown;
  modality?: unknown;
}): string[] | undefined {
  if (!architecture || typeof architecture !== 'object') return undefined;
  if (Array.isArray(architecture.input_modalities)) {
    return architecture.input_modalities.filter(
      (item): item is string => typeof item === 'string' && item.trim().length > 0
    );
  }
  if (typeof architecture.modality === 'string' && architecture.modality.trim()) {
    return architecture.modality.split(/[+\s,->]+/).filter(Boolean);
  }
  return undefined;
}

export async function fetchOpenAiCompatModels(
  provider: ProviderConfig
): Promise<ProviderFetchModelsResult> {
  const startedAt = Date.now();
  const label = getProviderLabel(provider);
  let headers: Record<string, string>;
  try {
    headers = resolveOpenAiHeaders(provider);
  } catch (err) {
    return {
      ok: false,
      models: [],
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err)
    };
  }

  const baseUrl = normalizeBaseUrl(provider.baseUrl, DEFAULT_OPENAI_BASE);
  const url = `${baseUrl}/models`;

  let response: Response;
  try {
    response = await fetch(url, { method: 'GET', headers });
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
    return {
      ok: false,
      models: [],
      latencyMs,
      error: formatHttpError(response.status, errorText, label)
    };
  }

  try {
    const json = (await response.json()) as {
      data?: Array<{
        id?: string;
        name?: string;
        context_length?: unknown;
        max_output_tokens?: unknown;
        top_provider?: {
          context_length?: unknown;
          max_completion_tokens?: unknown;
        };
        architecture?: {
          input_modalities?: unknown;
          modality?: unknown;
        };
        supported_parameters?: unknown;
      }>;
    };
    const rawList = Array.isArray(json.data) ? json.data : [];
    const seen = new Set<string>();
    const models: ModelDescriptor[] = [];
    const cachedCatalog = getCachedModelCatalogSync()?.catalog ?? null;

    for (const item of rawList) {
      const id = item.id?.trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const modalities = extractModalities(item.architecture);
      const contextWindow =
        typeof item.context_length === 'number' && item.context_length > 0
          ? item.context_length
          : typeof item.top_provider?.context_length === 'number' &&
              item.top_provider.context_length > 0
            ? item.top_provider.context_length
            : undefined;
      const maxOutputTokens =
        typeof item.top_provider?.max_completion_tokens === 'number' &&
        item.top_provider.max_completion_tokens > 0
          ? item.top_provider.max_completion_tokens
          : typeof item.max_output_tokens === 'number' && item.max_output_tokens > 0
            ? item.max_output_tokens
            : undefined;
      const supportedParams = Array.isArray(item.supported_parameters)
        ? item.supported_parameters.filter((p): p is string => typeof p === 'string')
        : undefined;
      const thinking = supportedParams
        ? supportedParams.includes('reasoning') || supportedParams.includes('include_reasoning')
        : undefined;

      const autoMeta = inferAutoModelMeta({
        modelId: id,
        protocol: provider.protocol,
        providerHints: {
          contextWindow,
          maxOutputTokens,
          modalities,
          thinking
        },
        catalog: cachedCatalog
      });
      const baseCaps = inferModelCapabilities(id, { modalities, thinking });
      const descriptor: ModelDescriptor = {
        id,
        label: item.name?.trim() || id,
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
      error: `${label}模型列表解析失败：${err instanceof Error ? err.message : String(err)}`
    };
  }
}

/**
 * 检测 OpenAI 兼容服务商连通性并返回真实 RTT 延迟。
 */
export async function pingOpenAiCompatProvider(
  provider: ProviderConfig
): Promise<ProviderPingResult> {
  const startedAt = Date.now();
  const label = getProviderLabel(provider);
  let headers: Record<string, string>;
  try {
    headers = resolveOpenAiHeaders(provider);
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err)
    };
  }

  const baseUrl = normalizeBaseUrl(provider.baseUrl, DEFAULT_OPENAI_BASE);
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/models`, { method: 'GET', headers });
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
    return {
      ok: false,
      latencyMs,
      statusCode: response.status,
      error: formatHttpError(response.status, errorText, label)
    };
  }

  return {
    ok: true,
    latencyMs,
    statusCode: response.status,
    message: `${label} 连通正常`
  };
}
