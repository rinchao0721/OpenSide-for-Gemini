import builtinCatalogJson from './modelCatalog.json' with { type: 'json' };
import {
  lookupCatalogModel,
  stripVendorPrefix,
  type ModelCatalogData
} from './modelCatalogExtract';
import type {
  AgentConfig,
  ModelCapability,
  ModelDescriptor,
  ModelMeta,
  ModelMetaSource,
  ProviderProtocol,
  ReasoningLevel
} from './types/provider';

export const BUILTIN_MODEL_CATALOG = builtinCatalogJson as ModelCatalogData;

export interface ProviderModelHints {
  contextWindow?: number;
  maxOutputTokens?: number;
  vision?: boolean;
  thinking?: boolean;
  modalities?: string[];
  supportsGenerateContent?: boolean;
}

export interface InferAutoModelMetaOptions {
  modelId: string;
  protocol: ProviderProtocol;
  providerHints?: ProviderModelHints;
  catalog?: ModelCatalogData | null;
}

export interface ResolvedModelMeta {
  contextWindow?: number;
  maxOutputTokens?: number;
  vision: boolean;
  reasoningLevels: ReasoningLevel[];
  defaultReasoningLevel?: string;
  extraParams: Record<string, unknown>;
  supportsThinking: boolean;
  source: ModelMetaSource;
  smartConfig: boolean;
}

const NON_CHAT_MODEL_RE =
  /(?:^|[-_/])(imagen|nano-banana|embedding|embed|tts|whisper|rerank|aqa)(?:$|[-_/])|-image(?:$|[-_])/i;

/**
 * 基于模型 ID 名称规则推断能力标签（兜底第 3 层）。
 */
export function inferHeuristicCapabilities(
  modelId: string,
  hints?: Pick<ProviderModelHints, 'thinking' | 'vision' | 'modalities' | 'supportsGenerateContent'>
): ModelCapability[] {
  const baseName = stripVendorPrefix(modelId);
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
      /^o[134](-|$)/.test(baseName) ||
      /^gpt-5/.test(baseName))
  ) {
    caps.add('thinking');
  }

  return Array.from(caps);
}

/**
 * 按协议与模型系列生成默认推理档位列表。
 */
export function buildDefaultReasoningLevels(
  protocol: ProviderProtocol,
  modelId: string,
  supportsThinking: boolean
): { reasoningLevels: ReasoningLevel[]; defaultReasoningLevel?: string } {
  if (
    !supportsThinking ||
    protocol === 'gemini-cli' ||
    protocol === 'gemini-web-experimental'
  ) {
    return { reasoningLevels: [], defaultReasoningLevel: undefined };
  }

  const baseName = stripVendorPrefix(modelId);

  if (protocol === 'anthropic-compat') {
    return {
      reasoningLevels: [
        { id: 'disabled', params: { thinking: { type: 'disabled' } } },
        { id: 'low', params: { thinking: { type: 'enabled', budget_tokens: 4096 } } },
        { id: 'high', params: { thinking: { type: 'enabled', budget_tokens: 16384 } } }
      ],
      defaultReasoningLevel: 'low'
    };
  }

  if (protocol === 'gemini-api' || protocol === 'vertex-ai') {
    if (baseName.includes('gemini-3')) {
      return {
        reasoningLevels: [
          {
            id: 'low',
            params: {
              generationConfig: {
                thinkingConfig: { includeThoughts: true, thinkingLevel: 'low' }
              }
            }
          },
          {
            id: 'high',
            params: {
              generationConfig: {
                thinkingConfig: { includeThoughts: true, thinkingLevel: 'high' }
              }
            }
          }
        ],
        defaultReasoningLevel: 'low'
      };
    }

    return {
      reasoningLevels: [
        {
          id: 'disabled',
          params: { generationConfig: { thinkingConfig: { thinkingBudget: 0 } } }
        },
        {
          id: 'low',
          params: {
            generationConfig: {
              thinkingConfig: { includeThoughts: true, thinkingBudget: 4096 }
            }
          }
        },
        {
          id: 'high',
          params: {
            generationConfig: {
              thinkingConfig: { includeThoughts: true, thinkingBudget: 16384 }
            }
          }
        }
      ],
      defaultReasoningLevel: 'low'
    };
  }

  // openai-compat
  if (/^o[134](-|$)/.test(baseName) || /^gpt-5/.test(baseName)) {
    return {
      reasoningLevels: [
        { id: 'low', params: { reasoning_effort: 'low' } },
        { id: 'medium', params: { reasoning_effort: 'medium' } },
        { id: 'high', params: { reasoning_effort: 'high' } }
      ],
      defaultReasoningLevel: 'medium'
    };
  }

  if (
    baseName.includes('deepseek') ||
    baseName.includes('qwen') ||
    baseName.includes('qwq')
  ) {
    return {
      reasoningLevels: [
        { id: 'disabled', params: { enable_thinking: false } },
        { id: 'enabled', params: { enable_thinking: true } }
      ],
      defaultReasoningLevel: 'enabled'
    };
  }

  return {
    reasoningLevels: [
      { id: 'low', params: { reasoning_effort: 'low' } },
      { id: 'medium', params: { reasoning_effort: 'medium' } },
      { id: 'high', params: { reasoning_effort: 'high' } }
    ],
    defaultReasoningLevel: 'medium'
  };
}

function toValidPositiveInt(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  return Math.round(value);
}

/**
 * 三层自动推断模型配置：
 * 1) 服务商 /models 元数据 -> 2) 模型数据表 (运行时缓存优先，回落内置表) -> 3) 名称规则兜底。
 */
export function inferAutoModelMeta(options: InferAutoModelMetaOptions): ModelMeta {
  const { modelId, protocol, providerHints } = options;
  const catalog = options.catalog ?? BUILTIN_MODEL_CATALOG;
  const catalogEntry = lookupCatalogModel(modelId, catalog);
  const heuristicCaps = inferHeuristicCapabilities(modelId, providerHints);

  const pCtx = toValidPositiveInt(providerHints?.contextWindow);
  const pOut = toValidPositiveInt(providerHints?.maxOutputTokens);
  const pVision =
    typeof providerHints?.vision === 'boolean'
      ? providerHints.vision
      : Array.isArray(providerHints?.modalities) && providerHints.modalities.length > 0
        ? providerHints.modalities.some((m) => m.toLowerCase().includes('image'))
        : undefined;
  const pThinking =
    typeof providerHints?.thinking === 'boolean' ? providerHints.thinking : undefined;

  const hasProviderMeta =
    pCtx !== undefined ||
    pOut !== undefined ||
    pVision !== undefined ||
    pThinking !== undefined;

  const contextWindow = pCtx ?? catalogEntry?.c;
  const maxOutputTokens = pOut ?? catalogEntry?.o;
  const vision =
    pVision ?? (catalogEntry ? catalogEntry.v === 1 : undefined) ?? heuristicCaps.includes('vision');
  const supportsThinking =
    pThinking ??
    (catalogEntry ? catalogEntry.r === 1 : undefined) ??
    heuristicCaps.includes('thinking');

  const source: ModelMetaSource = hasProviderMeta
    ? 'provider'
    : catalogEntry
      ? 'catalog'
      : 'heuristic';

  const { reasoningLevels, defaultReasoningLevel } = buildDefaultReasoningLevels(
    protocol,
    modelId,
    supportsThinking
  );

  return {
    ...(contextWindow !== undefined ? { contextWindow } : {}),
    ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
    vision,
    reasoningLevels,
    ...(defaultReasoningLevel ? { defaultReasoningLevel } : {}),
    extraParams: {},
    source
  };
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

function cloneReasoningLevels(levels: ReasoningLevel[] | undefined): ReasoningLevel[] {
  if (!Array.isArray(levels)) return [];
  return levels
    .filter((lvl) => lvl && typeof lvl.id === 'string' && lvl.id.trim())
    .map((lvl) => ({
      id: lvl.id.trim(),
      params: isPlainRecord(lvl.params) ? structuredClone(lvl.params) : {}
    }));
}

/**
 * 统一解析模型生效配置：smartConfig=true 时仅使用 autoMeta，否则在 autoMeta 基础上叠加 overrides。
 */
export function resolveModelMeta(
  model: ModelDescriptor | undefined | null
): ResolvedModelMeta {
  const smartConfig = model?.smartConfig !== false;
  const auto = model?.autoMeta ?? {};
  const ovr = !smartConfig && model?.overrides ? model.overrides : {};

  const contextWindow =
    ovr.contextWindow !== undefined
      ? ovr.contextWindow
      : (auto.contextWindow ?? model?.contextWindow);

  const maxOutputTokens =
    ovr.maxOutputTokens !== undefined ? ovr.maxOutputTokens : auto.maxOutputTokens;

  const vision =
    ovr.vision !== undefined
      ? Boolean(ovr.vision)
      : auto.vision !== undefined
        ? Boolean(auto.vision)
        : Boolean(model?.capabilities.includes('vision'));

  const reasoningLevels =
    ovr.reasoningLevels !== undefined
      ? cloneReasoningLevels(ovr.reasoningLevels)
      : cloneReasoningLevels(auto.reasoningLevels);

  const rawDefault =
    ovr.defaultReasoningLevel !== undefined
      ? ovr.defaultReasoningLevel
      : auto.defaultReasoningLevel;
  const defaultReasoningLevel =
    rawDefault && reasoningLevels.some((l) => l.id === rawDefault)
      ? rawDefault
      : reasoningLevels[0]?.id;

  const extraParams =
    ovr.extraParams !== undefined && isPlainRecord(ovr.extraParams)
      ? structuredClone(ovr.extraParams)
      : isPlainRecord(auto.extraParams)
        ? structuredClone(auto.extraParams)
        : {};

  return {
    ...(contextWindow !== undefined ? { contextWindow } : {}),
    ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
    vision,
    reasoningLevels,
    ...(defaultReasoningLevel ? { defaultReasoningLevel } : {}),
    extraParams,
    supportsThinking: reasoningLevels.length > 0,
    source: auto.source ?? 'heuristic',
    smartConfig
  };
}

/**
 * 根据解析后的模型元数据派生 capabilities 数组，保留 tools 等静态能力。
 */
export function deriveCapabilities(
  baseCaps: ModelCapability[] | undefined,
  meta: ResolvedModelMeta
): ModelCapability[] {
  const staticCaps = (baseCaps ?? ['tools']).filter(
    (c) => c !== 'vision' && c !== 'thinking'
  );
  const next = new Set<ModelCapability>(staticCaps);
  if (meta.vision) next.add('vision');
  if (meta.supportsThinking) next.add('thinking');
  return Array.from(next);
}

/**
 * 递归深合并请求体对象，后者覆盖前者，数组与基本类型直接替换。
 */
const UNSAFE_MERGE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function deepMergeParams(
  base: Record<string, unknown>,
  ...layers: Array<Record<string, unknown> | undefined>
): Record<string, unknown> {
  const result: Record<string, unknown> = structuredClone(base);
  for (const layer of layers) {
    if (!isPlainRecord(layer)) continue;
    for (const [key, val] of Object.entries(layer)) {
      // 用户 JSON 可能携带原型相关键
      if (UNSAFE_MERGE_KEYS.has(key)) continue;
      if (isPlainRecord(val) && isPlainRecord(result[key])) {
        result[key] = deepMergeParams(result[key] as Record<string, unknown>, val);
      } else {
        result[key] = structuredClone(val);
      }
    }
  }
  return result;
}

/**
 * 获取模型当前选中的推理档位，未记录或无效时回落 defaultReasoningLevel。
 */
export function getActiveReasoningLevel(
  model: ModelDescriptor | undefined | null,
  agentConfig: AgentConfig | undefined | null,
  modelKey: string
): ReasoningLevel | undefined {
  const meta = resolveModelMeta(model);
  if (meta.reasoningLevels.length === 0) return undefined;
  const savedId = agentConfig?.modelReasoningLevels?.[modelKey];
  if (savedId) {
    const matched = meta.reasoningLevels.find((l) => l.id === savedId);
    if (matched) return matched;
  }
  if (meta.defaultReasoningLevel) {
    const def = meta.reasoningLevels.find((l) => l.id === meta.defaultReasoningLevel);
    if (def) return def;
  }
  return meta.reasoningLevels[0];
}
