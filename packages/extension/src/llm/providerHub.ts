import type {
  LlmCompletionRequest,
  LlmCompletionResponse,
  LlmStreamEvent,
  ModelRef,
  ProviderConfig,
  ProviderFetchModelsResult,
  ProviderPingResult
} from '@gemini-chrome/shared';
import { getT } from '../i18n/runtimeLocale';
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

/**
 * 校验服务商是否已启用且具备可用凭证或代理配置。
 */
export function checkProviderCredentials(
  provider: ProviderConfig
): CredentialCheckResult {
  const t = getT();
  if (!provider.enabled) {
    return {
      ok: false,
      reason: t('runtime.provider.disabled', { name: provider.name }),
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
      reason: t('runtime.provider.experimentalWebDisabled'),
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
        reason: t('runtime.provider.missingApiKey', { name: provider.name }),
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
        reason: t('runtime.provider.missingGcpTarget', { name: provider.name }),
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
        reason: t('runtime.provider.missingVertexAuth', { name: provider.name }),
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
        reason: t('runtime.provider.missingBaseUrl', { name: provider.name }),
        code: 'missingBaseUrl',
        providerName: provider.name
      };
    }
    const allowEmpty =
      Boolean(provider.allowEmptyApiKey) || isLocalhostUrl(provider.baseUrl);
    if (!allowEmpty && !provider.apiKey?.trim()) {
      return {
        ok: false,
        reason: t('runtime.provider.missingApiKey', { name: provider.name }),
        code: 'missingApiKey',
        providerName: provider.name
      };
    }
    return { ok: true };
  }

  return {
    ok: false,
    reason: t('runtime.provider.unsupportedProtocol', {
      protocol: String(provider.protocol)
    }),
    code: 'unsupportedProtocol',
    providerName: provider.name
  };
}

/**
 * 根据 ModelRef 从已启用服务商列表中解析目标 ProviderConfig 与模型 ID。
 */
export function resolveProviderAndModel(
  providers: ProviderConfig[],
  ref?: ModelRef | null
): ResolvedModelTarget | null {
  if (!Array.isArray(providers) || !ref) return null;
  const providerId = ref.providerId?.trim();
  const modelId = ref.modelId?.trim();
  if (!providerId || !modelId) return null;

  const provider = providers.find((p) => p.id === providerId);
  if (!provider || !provider.enabled) return null;

  const models = Array.isArray(provider.models) ? provider.models : [];
  const matchedModel = models.find((m) => m.id === modelId);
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
      throw new LlmProviderError(getT()('runtime.provider.experimentalWebDisabled'), {
        statusCode: 501,
        retryable: false
      });
    default:
      throw new LlmProviderError(
        getT()('runtime.provider.unsupportedProtocol', {
          protocol: String(req.provider.protocol)
        }),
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
            error: getT()('runtime.provider.disabled', { name: provider.name })
          };
        }
        return pingGeminiWebBridgeProvider(provider);
      }
      return {
        ok: false,
        latencyMs: 0,
        statusCode: 501,
        error: getT()('runtime.provider.experimentalWebDisabled')
      };
    default:
      return {
        ok: false,
        latencyMs: 0,
        error: getT()('runtime.provider.unsupportedProtocol', {
          protocol: String(provider.protocol)
        })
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
            error: getT()('runtime.provider.disabled', { name: provider.name })
          };
        }
        return fetchGeminiWebBridgeModels(provider);
      }
      return {
        ok: false,
        models: [],
        latencyMs: 0,
        error: getT()('runtime.provider.experimentalWebDisabled')
      };
    default:
      return {
        ok: false,
        models: [],
        latencyMs: 0,
        error: getT()('runtime.provider.unsupportedProtocol', {
          protocol: String(provider.protocol)
        })
      };
  }
}
