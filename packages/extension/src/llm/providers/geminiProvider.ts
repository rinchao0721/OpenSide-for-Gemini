import {
  deriveCapabilities,
  inferAutoModelMeta,
  resolveModelMeta,
  type BrowserToolName,
  type LlmCompletionRequest,
  type LlmCompletionResponse,
  type LlmContentPart,
  type LlmMessage,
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
import { toGeminiFunctionDeclarations } from '../schemaConverter';
import { parseSseStream } from '../sseParser';
import {
  buildMergedRequestBody,
  formatHttpError,
  formatNetworkError,
  inferModelCapabilities,
  isRetryableHttpStatus,
  LlmProviderError,
  normalizeBaseUrl
} from './shared';

const DEFAULT_GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

interface GeminiPartPayload {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  inlineData?: {
    mimeType: string;
    data: string;
  };
  functionCall?: {
    id?: string;
    name: string;
    args?: Record<string, unknown>;
  };
  functionResponse?: {
    name: string;
    response: Record<string, unknown>;
  };
}

interface GeminiContentPayload {
  role: 'user' | 'model';
  parts: GeminiPartPayload[];
}

interface GeminiStreamChunk {
  candidates?: Array<{
    content?: {
      parts?: GeminiPartPayload[];
    };
    finishReason?: string;
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
}

interface GeminiModelListItem {
  name?: string;
  displayName?: string;
  supportedGenerationMethods?: string[];
  inputTokenLimit?: number;
  outputTokenLimit?: number;
  thinking?: boolean;
}

function stripModelPrefix(modelId: string): string {
  return modelId.trim().replace(/^models\//, '').replace(/^publishers\/google\/models\//, '');
}

function buildVertexHost(location: string): string {
  const clean = location.trim();
  if (clean === 'global') {
    return 'https://aiplatform.googleapis.com';
  }
  return `https://${clean}-aiplatform.googleapis.com`;
}

function resolveGeminiAuthAndEndpoint(
  provider: ProviderConfig,
  modelId: string
): { endpoint: string; headers: Record<string, string>; label: string } {
  const cleanModel = stripModelPrefix(modelId);
  const apiKey = provider.apiKey?.trim() ?? '';

  if (provider.protocol === 'vertex-ai') {
    const customBase = provider.baseUrl?.trim();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json'
    };

    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    } else if (!(provider.vertexAuthMode === 'adc-proxy' && customBase)) {
      throw new LlmProviderError(
        'Vertex AI 直连模式缺少 Bearer Token，请填写访问令牌或配置 ADC 本地代理 Base URL',
        { statusCode: 401, retryable: false }
      );
    }

    if (customBase) {
      const base = normalizeBaseUrl(customBase, '');
      return {
        endpoint: `${base}/models/${encodeURIComponent(cleanModel)}:streamGenerateContent?alt=sse`,
        headers,
        label: 'Vertex AI'
      };
    }

    const projectId = provider.gcpProjectId?.trim();
    const location = provider.gcpLocation?.trim();
    if (!projectId || !location) {
      throw new LlmProviderError(
        'Vertex AI 缺少 GCP Project ID 或区域（Location）配置',
        { statusCode: 400, retryable: false }
      );
    }

    const host = buildVertexHost(location);
    return {
      endpoint: `${host}/v1/projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(location)}/publishers/google/models/${encodeURIComponent(cleanModel)}:streamGenerateContent?alt=sse`,
      headers,
      label: 'Vertex AI'
    };
  }

  if (!apiKey) {
    throw new LlmProviderError('Google AI Studio 缺少 API Key', {
      statusCode: 401,
      retryable: false
    });
  }

  const base = normalizeBaseUrl(provider.baseUrl, DEFAULT_GEMINI_API_BASE);
  return {
    endpoint: `${base}/models/${encodeURIComponent(cleanModel)}:streamGenerateContent?alt=sse`,
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey
    },
    label: 'Gemini API'
  };
}

function mapPartsForUserOrTool(parts: LlmContentPart[]): GeminiPartPayload[] {
  const out: GeminiPartPayload[] = [];
  for (const part of parts) {
    if (part.type === 'text') {
      if (part.text) out.push({ text: part.text });
    } else if (part.type === 'image') {
      out.push({
        inlineData: {
          mimeType: part.mimeType,
          data: part.dataBase64
        }
      });
    } else if (part.type === 'tool_result') {
      out.push({
        functionResponse: {
          name: part.toolName,
          response: {
            ok: part.ok,
            result: part.text
          }
        }
      });
      // 工具附带截图时，紧跟 inlineData 回传给多模态模型
      if (part.imageBase64) {
        out.push({
          inlineData: {
            mimeType: part.imageMimeType ?? 'image/png',
            data: part.imageBase64
          }
        });
      }
    }
  }
  return out;
}

function mapPartsForAssistant(parts: LlmContentPart[]): GeminiPartPayload[] {
  const out: GeminiPartPayload[] = [];
  for (const part of parts) {
    if (part.type === 'text') {
      if (part.text) out.push({ text: part.text });
    } else if (part.type === 'tool_call') {
      out.push({
        functionCall: {
          name: part.call.name,
          args: part.call.args
        },
        ...(part.call.thoughtSignature
          ? { thoughtSignature: part.call.thoughtSignature }
          : {})
      });
    }
  }
  return out;
}

function buildGeminiRequestBody(req: LlmCompletionRequest): Record<string, unknown> {
  const systemChunks: string[] = [];
  if (req.systemPrompt?.trim()) {
    systemChunks.push(req.systemPrompt.trim());
  }

  const contents: GeminiContentPayload[] = [];
  const pushContent = (role: 'user' | 'model', parts: GeminiPartPayload[]) => {
    if (parts.length === 0) return;
    const prev = contents[contents.length - 1];
    // 合并相邻同角色 turn（如连续 tool_result），满足 Gemini 交替对话约束
    if (prev && prev.role === role) {
      prev.parts.push(...parts);
    } else {
      contents.push({ role, parts });
    }
  };

  for (const msg of req.messages as LlmMessage[]) {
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
      pushContent('model', mapPartsForAssistant(msg.parts));
      continue;
    }

    pushContent('user', mapPartsForUserOrTool(msg.parts));
  }

  const generationConfig: Record<string, unknown> = {};
  if (typeof req.temperature === 'number') {
    generationConfig.temperature = req.temperature;
  }
  if (typeof req.maxOutputTokens === 'number') {
    generationConfig.maxOutputTokens = req.maxOutputTokens;
  }

  const baseBody: Record<string, unknown> = {
    contents
  };

  if (systemChunks.length > 0) {
    baseBody.systemInstruction = {
      parts: [{ text: systemChunks.join('\n\n') }]
    };
  }

  if (Object.keys(generationConfig).length > 0) {
    baseBody.generationConfig = generationConfig;
  }

  if (req.tools && req.tools.length > 0) {
    baseBody.tools = [
      {
        functionDeclarations: toGeminiFunctionDeclarations(req.tools)
      }
    ];
  }

  return buildMergedRequestBody(baseBody, req);
}

function processGeminiChunk(
  chunk: GeminiStreamChunk,
  state: {
    text: string;
    thinking: string;
    toolCalls: LlmToolCall[];
    usage?: LlmUsage;
    finishReason?: string;
    callSeq: number;
  },
  onEvent: (event: LlmStreamEvent) => void
): void {
  const candidate = chunk.candidates?.[0];
  if (candidate?.finishReason) {
    state.finishReason = candidate.finishReason;
  }

  const parts = candidate?.content?.parts;
  if (Array.isArray(parts)) {
    for (const part of parts) {
      if (part.thought === true && typeof part.text === 'string' && part.text.length > 0) {
        state.thinking += part.text;
        onEvent({ type: 'thinking_delta', text: part.text });
      } else if (typeof part.text === 'string' && part.text.length > 0) {
        state.text += part.text;
        onEvent({ type: 'text_delta', text: part.text });
      }

      if (part.functionCall && typeof part.functionCall.name === 'string') {
        state.callSeq += 1;
        const call: LlmToolCall = {
          id:
            part.functionCall.id?.trim() ||
            `gemini_call_${state.callSeq}_${Date.now().toString(36)}`,
          name: part.functionCall.name as BrowserToolName,
          args:
            part.functionCall.args && typeof part.functionCall.args === 'object'
              ? part.functionCall.args
              : {},
          ...(typeof part.thoughtSignature === 'string' && part.thoughtSignature
            ? { thoughtSignature: part.thoughtSignature }
            : {})
        };
        state.toolCalls.push(call);
        onEvent({ type: 'tool_call', call });
      }
    }
  }

  if (chunk.usageMetadata) {
    const usage: LlmUsage = {
      inputTokens: chunk.usageMetadata.promptTokenCount,
      outputTokens: chunk.usageMetadata.candidatesTokenCount,
      totalTokens: chunk.usageMetadata.totalTokenCount
    };
    state.usage = usage;
    onEvent({ type: 'usage', usage });
  }
}

export async function streamGeminiCompletion(
  req: LlmCompletionRequest,
  onEvent: (event: LlmStreamEvent) => void
): Promise<LlmCompletionResponse> {
  const { endpoint, headers, label } = resolveGeminiAuthAndEndpoint(
    req.provider,
    req.modelId
  );

  if (req.signal?.aborted) {
    onEvent({ type: 'done', stopReason: 'aborted' });
    return { text: '', toolCalls: [], stopReason: 'aborted' };
  }

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(buildGeminiRequestBody(req)),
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

  const state: {
    text: string;
    thinking: string;
    toolCalls: LlmToolCall[];
    usage?: LlmUsage;
    finishReason?: string;
    callSeq: number;
  } = {
    text: '',
    thinking: '',
    toolCalls: [],
    callSeq: 0
  };

  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json') && !contentType.includes('text/event-stream')) {
    const rawJson = await response.text().catch(() => '');
    if (rawJson.trim()) {
      let parsed: GeminiStreamChunk | GeminiStreamChunk[];
      try {
        parsed = JSON.parse(rawJson) as GeminiStreamChunk | GeminiStreamChunk[];
      } catch (err) {
        throw new LlmProviderError(
          `${label} 响应 JSON 解析失败：${err instanceof Error ? err.message : String(err)}`,
          { statusCode: response.status, retryable: false }
        );
      }
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        processGeminiChunk(item, state, onEvent);
      }
    }
  } else if (response.body) {
    for await (const payload of parseSseStream(response.body, req.signal)) {
      let parsed: GeminiStreamChunk;
      try {
        parsed = JSON.parse(payload) as GeminiStreamChunk;
      } catch {
        continue;
      }
      processGeminiChunk(parsed, state, onEvent);
    }
  }

  let stopReason: LlmStopReason = 'end_turn';
  if (req.signal?.aborted) {
    stopReason = 'aborted';
  } else if (state.toolCalls.length > 0) {
    stopReason = 'tool_use';
  } else if (state.finishReason === 'MAX_TOKENS') {
    stopReason = 'max_tokens';
  }

  onEvent({ type: 'done', stopReason });
  return {
    text: state.text,
    thinking: state.thinking || undefined,
    toolCalls: state.toolCalls,
    usage: state.usage,
    stopReason
  };
}

function buildModelProbeTarget(provider: ProviderConfig): {
  url: string;
  headers: Record<string, string>;
  label: string;
} {
  const apiKey = provider.apiKey?.trim() ?? '';

  if (provider.protocol === 'vertex-ai') {
    const projectId = provider.gcpProjectId?.trim();
    const location = provider.gcpLocation?.trim();
    if (!projectId || !location) {
      throw new LlmProviderError(
        '请先配置 Vertex AI 的 GCP Project ID 与区域（Location）',
        { statusCode: 400, retryable: false }
      );
    }

    const customBase = provider.baseUrl?.trim();
    const headers: Record<string, string> = {};
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    } else if (!(provider.vertexAuthMode === 'adc-proxy' && customBase)) {
      throw new LlmProviderError(
        'Vertex AI 缺少 Bearer Token（或未配置 ADC 本地代理 Base URL）',
        { statusCode: 401, retryable: false }
      );
    }

    if (customBase) {
      return {
        url: `${normalizeBaseUrl(customBase, '')}/models`,
        headers,
        label: 'Vertex AI'
      };
    }

    const host = buildVertexHost(location);
    return {
      url: `${host}/v1beta1/publishers/google/models`,
      headers,
      label: 'Vertex AI'
    };
  }

  if (!apiKey) {
    throw new LlmProviderError('请先填写 Google AI Studio API Key', {
      statusCode: 401,
      retryable: false
    });
  }

  const base = normalizeBaseUrl(provider.baseUrl, DEFAULT_GEMINI_API_BASE);
  return {
    url: `${base}/models`,
    headers: { 'x-goog-api-key': apiKey },
    label: 'Gemini API'
  };
}

function parseGeminiModelsPayload(
  data: unknown,
  protocol: ProviderConfig['protocol']
): ModelDescriptor[] {
  if (!data || typeof data !== 'object') return [];
  const obj = data as {
    models?: GeminiModelListItem[];
    publisherModels?: GeminiModelListItem[];
  };
  const rawList = Array.isArray(obj.models)
    ? obj.models
    : Array.isArray(obj.publisherModels)
      ? obj.publisherModels
      : [];

  const seen = new Set<string>();
  const models: ModelDescriptor[] = [];
  const cachedCatalog = getCachedModelCatalogSync()?.catalog ?? null;

  for (const item of rawList) {
    const rawName = item.name ?? '';
    const id = stripModelPrefix(rawName);
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const supportsGenerateContent = Array.isArray(item.supportedGenerationMethods)
      ? item.supportedGenerationMethods.includes('generateContent')
      : undefined;

    const contextWindow =
      typeof item.inputTokenLimit === 'number' && item.inputTokenLimit > 0
        ? item.inputTokenLimit
        : undefined;
    const maxOutputTokens =
      typeof item.outputTokenLimit === 'number' && item.outputTokenLimit > 0
        ? item.outputTokenLimit
        : undefined;

    const autoMeta = inferAutoModelMeta({
      modelId: id,
      protocol,
      providerHints: {
        contextWindow,
        maxOutputTokens,
        thinking: item.thinking,
        supportsGenerateContent
      },
      catalog: cachedCatalog
    });
    const baseCaps = inferModelCapabilities(id, {
      thinking: item.thinking,
      supportsGenerateContent
    });
    const descriptor: ModelDescriptor = {
      id,
      label: item.displayName?.trim() || id,
      enabled: true,
      capabilities: baseCaps,
      contextWindow: autoMeta.contextWindow,
      autoMeta,
      smartConfig: true
    };
    descriptor.capabilities = deriveCapabilities(baseCaps, resolveModelMeta(descriptor));
    models.push(descriptor);
  }

  return models;
}

/**
 * 拉取 Gemini API 或 Vertex AI 可用模型列表并自动推导能力标签。
 */
export async function fetchGeminiModels(
  provider: ProviderConfig
): Promise<ProviderFetchModelsResult> {
  const startedAt = Date.now();
  let target: ReturnType<typeof buildModelProbeTarget>;
  try {
    target = buildModelProbeTarget(provider);
  } catch (err) {
    return {
      ok: false,
      models: [],
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err)
    };
  }

  let response: Response;
  try {
    response = await fetch(target.url, {
      method: 'GET',
      headers: target.headers
    });
  } catch (err) {
    return {
      ok: false,
      models: [],
      latencyMs: Date.now() - startedAt,
      error: formatNetworkError(err, target.label)
    };
  }

  const latencyMs = Date.now() - startedAt;
  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    return {
      ok: false,
      models: [],
      latencyMs,
      error: formatHttpError(response.status, errorText, target.label)
    };
  }

  try {
    const json = (await response.json()) as unknown;
    const models = parseGeminiModelsPayload(json, provider.protocol);
    return {
      ok: true,
      models,
      latencyMs
    };
  } catch (err) {
    return {
      ok: false,
      models: [],
      latencyMs,
      error: `${target.label} 模型列表 JSON 解析失败：${err instanceof Error ? err.message : String(err)}`
    };
  }
}

/**
 * 检测 Gemini API 或 Vertex AI 连通性与凭证有效性并返回真实 RTT 延迟。
 */
export async function pingGeminiProvider(
  provider: ProviderConfig
): Promise<ProviderPingResult> {
  const startedAt = Date.now();
  let target: ReturnType<typeof buildModelProbeTarget>;
  try {
    target = buildModelProbeTarget(provider);
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err)
    };
  }

  let response: Response;
  try {
    response = await fetch(target.url, {
      method: 'GET',
      headers: target.headers
    });
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: formatNetworkError(err, target.label)
    };
  }

  const latencyMs = Date.now() - startedAt;
  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    return {
      ok: false,
      latencyMs,
      statusCode: response.status,
      error: formatHttpError(response.status, errorText, target.label)
    };
  }

  return {
    ok: true,
    latencyMs,
    statusCode: response.status,
    message: `${target.label} 连通正常`
  };
}
