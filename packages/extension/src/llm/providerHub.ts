import type {
  LlmCompletionRequest,
  LlmCompletionResponse,
  LlmStreamEvent,
  ModelRef,
  ProviderConfig,
  ProviderFetchModelsResult,
  ProviderPingResult
} from '@gemini-chrome/shared';
import {
  fetchAnthropicModels,
  pingAnthropicProvider,
  streamAnthropicCompletion
} from './providers/anthropicProvider';
import {
  fetchGeminiModels,
  pingGeminiProvider,
  streamGeminiCompletion
} from './providers/geminiProvider';
import {
  fetchGeminiCliModels,
  pingGeminiCliProvider,
  streamGeminiCliCompletion
} from './providers/geminiCliProvider';
import {
  fetchOpenAiCompatModels,
  pingOpenAiCompatProvider,
  streamOpenAiCompatCompletion
} from './providers/openAiCompatProvider';
import { isLocalhostUrl, LlmProviderError } from './providers/shared';

export interface CredentialCheckResult {
  ok: boolean;
  reason?: string;
}

export interface ResolvedModelTarget {
  provider: ProviderConfig;
  modelId: string;
}

const UNACTIVATED_PROTOCOL_MESSAGES: Partial<
  Record<ProviderConfig['protocol'], string>
> = {
  'gemini-web-experimental':
    'Gemini 网页桥接为实验性通道，当前版本暂未激活，请切换至其他可用服务商。'
};

/**
 * 校验服务商是否已启用且具备可用凭证或代理配置。
 */
export function checkProviderCredentials(
  provider: ProviderConfig
): CredentialCheckResult {
  if (!provider.enabled) {
    return {
      ok: false,
      reason: `服务商「${provider.name}」当前未启用`
    };
  }

  const unactivatedMsg = UNACTIVATED_PROTOCOL_MESSAGES[provider.protocol];
  if (unactivatedMsg) {
    return { ok: false, reason: unactivatedMsg };
  }

  if (provider.protocol === 'gemini-cli') {
    return { ok: true };
  }

  if (provider.protocol === 'gemini-api') {
    if (!provider.apiKey?.trim()) {
      return {
        ok: false,
        reason: `服务商「${provider.name}」缺少 API Key`
      };
    }
    return { ok: true };
  }

  if (provider.protocol === 'vertex-ai') {
    if (!provider.gcpProjectId?.trim() || !provider.gcpLocation?.trim()) {
      return {
        ok: false,
        reason: `服务商「${provider.name}」缺少 GCP Project ID 或区域（Location）`
      };
    }
    const hasToken = Boolean(provider.apiKey?.trim());
    const hasAdcProxy =
      provider.vertexAuthMode === 'adc-proxy' && Boolean(provider.baseUrl?.trim());
    if (!hasToken && !hasAdcProxy) {
      return {
        ok: false,
        reason: `服务商「${provider.name}」缺少 Bearer Token，且未配置 ADC 本地代理 Base URL`
      };
    }
    return { ok: true };
  }

  if (provider.protocol === 'openai-compat' || provider.protocol === 'anthropic-compat') {
    if (!provider.baseUrl?.trim()) {
      return {
        ok: false,
        reason: `服务商「${provider.name}」缺少 Base URL`
      };
    }
    const allowEmpty =
      Boolean(provider.allowEmptyApiKey) || isLocalhostUrl(provider.baseUrl);
    if (!allowEmpty && !provider.apiKey?.trim()) {
      return {
        ok: false,
        reason: `服务商「${provider.name}」缺少 API Key`
      };
    }
    return { ok: true };
  }

  return { ok: false, reason: `不支持的服务商协议: ${String(provider.protocol)}` };
}

/**
 * 根据 ModelRef 从已启用服务商列表中解析目标 ProviderConfig 与模型 ID。
 */
export function resolveProviderAndModel(
  providers: ProviderConfig[],
  ref: ModelRef
): ResolvedModelTarget | null {
  const providerId = ref.providerId?.trim();
  const modelId = ref.modelId?.trim();
  if (!providerId || !modelId) return null;

  const provider = providers.find((p) => p.id === providerId);
  if (!provider || !provider.enabled) return null;

  const matchedModel = provider.models.find((m) => m.id === modelId);
  if (matchedModel && !matchedModel.enabled) {
    return null;
  }

  return { provider, modelId };
}

/**
 * 统一流式补全入口，按协议路由到对应 Provider 实现。
 */
export async function streamCompletion(
  req: LlmCompletionRequest,
  onEvent: (event: LlmStreamEvent) => void
): Promise<LlmCompletionResponse> {
  const unactivatedMsg = UNACTIVATED_PROTOCOL_MESSAGES[req.provider.protocol];
  if (unactivatedMsg) {
    throw new LlmProviderError(unactivatedMsg, {
      statusCode: 501,
      retryable: false
    });
  }

  const cred = checkProviderCredentials(req.provider);
  if (!cred.ok) {
    throw new LlmProviderError(cred.reason ?? '服务商凭证校验失败', {
      statusCode: 401,
      retryable: false
    });
  }

  switch (req.provider.protocol) {
    case 'gemini-api':
    case 'vertex-ai':
      return streamGeminiCompletion(req, onEvent);
    case 'openai-compat':
      return streamOpenAiCompatCompletion(req, onEvent);
    case 'anthropic-compat':
      return streamAnthropicCompletion(req, onEvent);
    case 'gemini-cli':
      return streamGeminiCliCompletion(req, onEvent);
    default:
      throw new LlmProviderError(
        `暂不支持的服务商协议: ${String(req.provider.protocol)}`,
        { statusCode: 400, retryable: false }
      );
  }
}

/**
 * 统一单次非流式聚合补全入口（复用 streamCompletion 流式解析逻辑）。
 */
export async function completeOnce(
  req: LlmCompletionRequest
): Promise<LlmCompletionResponse> {
  return streamCompletion(req, () => {});
}

/**
 * 统一服务商连通性测活入口。
 */
export async function pingProvider(
  provider: ProviderConfig
): Promise<ProviderPingResult> {
  const unactivatedMsg = UNACTIVATED_PROTOCOL_MESSAGES[provider.protocol];
  if (unactivatedMsg) {
    return {
      ok: false,
      latencyMs: 0,
      statusCode: 501,
      error: unactivatedMsg
    };
  }

  switch (provider.protocol) {
    case 'gemini-api':
    case 'vertex-ai':
      return pingGeminiProvider(provider);
    case 'openai-compat':
      return pingOpenAiCompatProvider(provider);
    case 'anthropic-compat':
      return pingAnthropicProvider(provider);
    case 'gemini-cli':
      return pingGeminiCliProvider(provider);
    default:
      return {
        ok: false,
        latencyMs: 0,
        error: `暂不支持的服务商协议: ${String(provider.protocol)}`
      };
  }
}

/**
 * 统一远程模型列表拉取入口。
 */
export async function fetchProviderModels(
  provider: ProviderConfig
): Promise<ProviderFetchModelsResult> {
  const unactivatedMsg = UNACTIVATED_PROTOCOL_MESSAGES[provider.protocol];
  if (unactivatedMsg) {
    return {
      ok: false,
      models: [],
      latencyMs: 0,
      error: unactivatedMsg
    };
  }

  switch (provider.protocol) {
    case 'gemini-api':
    case 'vertex-ai':
      return fetchGeminiModels(provider);
    case 'openai-compat':
      return fetchOpenAiCompatModels(provider);
    case 'anthropic-compat':
      return fetchAnthropicModels(provider);
    case 'gemini-cli':
      return fetchGeminiCliModels(provider);
    default:
      return {
        ok: false,
        models: [],
        latencyMs: 0,
        error: `暂不支持的服务商协议: ${String(provider.protocol)}`
      };
  }
}
