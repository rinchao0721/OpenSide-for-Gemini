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
  fetchGeminiWebBridgeModels,
  pingGeminiWebBridgeProvider,
  streamGeminiWebBridgeCompletion
} from './providers/geminiWebBridgeProvider';
import {
  fetchOpenAiCompatModels,
  pingOpenAiCompatProvider,
  streamOpenAiCompatCompletion
} from './providers/openAiCompatProvider';
import { isLocalhostUrl, LlmProviderError } from './providers/shared';

export type CredentialIssueCode =
  | 'disabled'
  | 'experimentalDisabled'
  | 'missingApiKey'
  | 'missingGcpTarget'
  | 'missingVertexAuth'
  | 'missingBaseUrl'
  | 'unsupportedProtocol';

// reason 为中文原文供日志与模型侧使用，界面按 code 本地化
export interface CredentialCheckResult {
  ok: boolean;
  reason?: string;
  code?: CredentialIssueCode;
  providerName?: string;
}

export interface ResolvedModelTarget {
  provider: ProviderConfig;
  modelId: string;
}

const EXPERIMENTAL_WEB_DISABLED_MESSAGE =
  '网页桥接为实验性通道，当前构建版本暂未启用，请切换至其他可用服务商。';

/**
 * 校验服务商是否已启用且具备可用凭证或代理配置。
 */
export function checkProviderCredentials(
  provider: ProviderConfig
): CredentialCheckResult {
  if (!provider.enabled) {
    return {
      ok: false,
      reason: `服务商「${provider.name}」当前未启用`,
      code: 'disabled',
      providerName: provider.name
    };
  }

  if (provider.protocol === 'gemini-web-experimental') {
    if (
      typeof __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ !== 'undefined' &&
      __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ === true
    ) {
      return { ok: true };
    }
    return {
      ok: false,
      reason: EXPERIMENTAL_WEB_DISABLED_MESSAGE,
      code: 'experimentalDisabled',
      providerName: provider.name
    };
  }

  if (provider.protocol === 'gemini-cli') {
    return { ok: true };
  }

  if (provider.protocol === 'gemini-api') {
    if (!provider.apiKey?.trim()) {
      return {
        ok: false,
        reason: `服务商「${provider.name}」缺少 API Key`,
        code: 'missingApiKey',
        providerName: provider.name
      };
    }
    return { ok: true };
  }

  if (provider.protocol === 'vertex-ai') {
    if (!provider.gcpProjectId?.trim() || !provider.gcpLocation?.trim()) {
      return {
        ok: false,
        reason: `服务商「${provider.name}」缺少 GCP Project ID 或区域（Location）`,
        code: 'missingGcpTarget',
        providerName: provider.name
      };
    }
    const hasToken = Boolean(provider.apiKey?.trim());
    const hasAdcProxy =
      provider.vertexAuthMode === 'adc-proxy' && Boolean(provider.baseUrl?.trim());
    if (!hasToken && !hasAdcProxy) {
      return {
        ok: false,
        reason: `服务商「${provider.name}」缺少 Bearer Token，且未配置 ADC 本地代理 Base URL`,
        code: 'missingVertexAuth',
        providerName: provider.name
      };
    }
    return { ok: true };
  }

  if (provider.protocol === 'openai-compat' || provider.protocol === 'anthropic-compat') {
    if (!provider.baseUrl?.trim()) {
      return {
        ok: false,
        reason: `服务商「${provider.name}」缺少 Base URL`,
        code: 'missingBaseUrl',
        providerName: provider.name
      };
    }
    const allowEmpty =
      Boolean(provider.allowEmptyApiKey) || isLocalhostUrl(provider.baseUrl);
    if (!allowEmpty && !provider.apiKey?.trim()) {
      return {
        ok: false,
        reason: `服务商「${provider.name}」缺少 API Key`,
        code: 'missingApiKey',
        providerName: provider.name
      };
    }
    return { ok: true };
  }

  return {
    ok: false,
    reason: `不支持的服务商协议: ${String(provider.protocol)}`,
    code: 'unsupportedProtocol',
    providerName: provider.name
  };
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
  const cred = checkProviderCredentials(req.provider);
  if (!cred.ok) {
    throw new LlmProviderError(cred.reason ?? '服务商凭证校验失败', {
      statusCode: req.provider.protocol === 'gemini-web-experimental' ? 501 : 401,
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
    case 'gemini-web-experimental':
      if (
        typeof __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ !== 'undefined' &&
        __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ === true
      ) {
        return streamGeminiWebBridgeCompletion(req, onEvent);
      }
      throw new LlmProviderError(EXPERIMENTAL_WEB_DISABLED_MESSAGE, {
        statusCode: 501,
        retryable: false
      });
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
    case 'gemini-web-experimental':
      if (
        typeof __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ !== 'undefined' &&
        __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ === true
      ) {
        if (!provider.enabled) {
          return {
            ok: false,
            latencyMs: 0,
            error: `服务商「${provider.name}」当前未启用`
          };
        }
        return pingGeminiWebBridgeProvider(provider);
      }
      return {
        ok: false,
        latencyMs: 0,
        statusCode: 501,
        error: EXPERIMENTAL_WEB_DISABLED_MESSAGE
      };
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
    case 'gemini-web-experimental':
      if (
        typeof __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ !== 'undefined' &&
        __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ === true
      ) {
        if (!provider.enabled) {
          return {
            ok: false,
            models: [],
            latencyMs: 0,
            error: `服务商「${provider.name}」当前未启用`
          };
        }
        return fetchGeminiWebBridgeModels(provider);
      }
      return {
        ok: false,
        models: [],
        latencyMs: 0,
        error: EXPERIMENTAL_WEB_DISABLED_MESSAGE
      };
    default:
      return {
        ok: false,
        models: [],
        latencyMs: 0,
        error: `暂不支持的服务商协议: ${String(provider.protocol)}`
      };
  }
}
