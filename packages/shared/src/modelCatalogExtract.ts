// models.dev 精简模型目录条目（数据来源：models.dev，MIT License）
export interface CatalogModelEntry {
  // 上下文窗口大小
  c?: number;
  // 最大输出 Token 数
  o?: number;
  // 是否支持图片输入（1 表示支持）
  v?: 1;
  // 是否支持推理（1 表示支持）
  r?: 1;
}

export interface ModelCatalogData {
  source: string;
  license: string;
  updatedAt: string;
  models: Record<string, CatalogModelEntry>;
}

// 从 models.dev/api.json 抽取的主流服务商 key
export const CATALOG_PROVIDER_KEYS = [
  'openai',
  'anthropic',
  'google',
  'deepseek',
  'alibaba',
  'alibaba-cn',
  'moonshotai',
  'moonshotai-cn',
  'zhipuai',
  'zai',
  'xai',
  'mistral',
  'minimax',
  'minimax-cn'
] as const;

const DATE_SUFFIX_RE = /(?:-\d{8}|-\d{4}-\d{2}-\d{2}|@\d{8}|-\d{4})$/;
const MODIFIER_SUFFIX_RE = /:(?:free|exacto|extended|beta)$/i;

/**
 * 去除模型 ID 中的 vendor/ 前缀（如 openai/gpt-4o -> gpt-4o）。
 */
export function stripVendorPrefix(modelId: string): string {
  const lower = modelId.trim().toLowerCase();
  const slashIdx = lower.lastIndexOf('/');
  return slashIdx >= 0 ? lower.slice(slashIdx + 1) : lower;
}

/**
 * 归一化模型 ID：转小写、去 vendor/ 前缀、去常见修饰与日期后缀。
 */
export function normalizeModelId(modelId: string): string {
  let id = stripVendorPrefix(modelId);
  id = id.replace(MODIFIER_SUFFIX_RE, '');
  // 连续剥离可能的日期后缀（如 claude-sonnet-4-20250514）
  let prev = '';
  while (id !== prev) {
    prev = id;
    id = id.replace(DATE_SUFFIX_RE, '');
  }
  return id;
}

function toPositiveInt(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  return Math.round(value);
}

function mergeCatalogEntry(
  existing: CatalogModelEntry | undefined,
  incoming: CatalogModelEntry
): CatalogModelEntry {
  if (!existing) return incoming;
  return {
    ...(existing.c || incoming.c ? { c: Math.max(existing.c ?? 0, incoming.c ?? 0) || undefined } : {}),
    ...(existing.o || incoming.o ? { o: Math.max(existing.o ?? 0, incoming.o ?? 0) || undefined } : {}),
    ...(existing.v || incoming.v ? { v: 1 as const } : {}),
    ...(existing.r || incoming.r ? { r: 1 as const } : {})
  };
}

/**
 * 从 models.dev api.json 原始对象抽取精简模型目录。
 */
export function extractModelCatalogFromApiJson(
  raw: unknown,
  updatedAt: string = new Date().toISOString()
): ModelCatalogData {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('无效的 models.dev 数据格式：根节点必须为对象');
  }

  const root = raw as Record<string, unknown>;
  const models: Record<string, CatalogModelEntry> = {};

  for (const providerKey of CATALOG_PROVIDER_KEYS) {
    const providerObj = root[providerKey];
    if (!providerObj || typeof providerObj !== 'object' || Array.isArray(providerObj)) {
      continue;
    }
    const rawModels = (providerObj as Record<string, unknown>).models;
    if (!rawModels || typeof rawModels !== 'object' || Array.isArray(rawModels)) {
      continue;
    }

    for (const [rawId, rawModel] of Object.entries(rawModels as Record<string, unknown>)) {
      if (!rawModel || typeof rawModel !== 'object' || Array.isArray(rawModel)) {
        continue;
      }
      const item = rawModel as Record<string, unknown>;
      const limit =
        item.limit && typeof item.limit === 'object' && !Array.isArray(item.limit)
          ? (item.limit as Record<string, unknown>)
          : undefined;
      const modalities =
        item.modalities &&
        typeof item.modalities === 'object' &&
        !Array.isArray(item.modalities)
          ? (item.modalities as Record<string, unknown>)
          : undefined;
      const inputModalities = Array.isArray(modalities?.input)
        ? modalities.input
        : [];

      const c = toPositiveInt(limit?.context);
      const o = toPositiveInt(limit?.output);
      const v = inputModalities.some(
        (m) => typeof m === 'string' && m.toLowerCase() === 'image'
      )
        ? (1 as const)
        : undefined;
      const r = item.reasoning === true ? (1 as const) : undefined;

      if (!c && !o && !v && !r) continue;

      const entry: CatalogModelEntry = {
        ...(c ? { c } : {}),
        ...(o ? { o } : {}),
        ...(v ? { v } : {}),
        ...(r ? { r } : {})
      };

      const modelId = typeof item.id === 'string' && item.id.trim() ? item.id : rawId;
      const normKey = normalizeModelId(modelId);
      if (!normKey) continue;

      models[normKey] = mergeCatalogEntry(models[normKey], entry);
    }
  }

  // 按 key 排序保证输出稳定
  const sortedModels: Record<string, CatalogModelEntry> = {};
  for (const key of Object.keys(models).sort()) {
    sortedModels[key] = models[key];
  }

  return {
    source: 'models.dev',
    license: 'MIT',
    updatedAt,
    models: sortedModels
  };
}

/**
 * 在模型目录中按精确/归一化/前缀规则查找匹配条目。
 */
export function lookupCatalogModel(
  modelId: string,
  catalog: ModelCatalogData | Record<string, CatalogModelEntry> | undefined | null
): CatalogModelEntry | undefined {
  if (!catalog) return undefined;
  const table =
    'models' in catalog && catalog.models && typeof catalog.models === 'object'
      ? (catalog.models as Record<string, CatalogModelEntry>)
      : (catalog as Record<string, CatalogModelEntry>);

  const stripped = stripVendorPrefix(modelId);
  if (stripped && table[stripped]) {
    return table[stripped];
  }

  const normalized = normalizeModelId(modelId);
  if (!normalized) return undefined;
  if (table[normalized]) {
    return table[normalized];
  }

  // 前缀匹配：优先匹配目标 ID 以目录 key 为前缀的最长 key
  let bestKey = '';
  for (const key of Object.keys(table)) {
    if (
      normalized.startsWith(`${key}-`) ||
      normalized.startsWith(`${key}.`) ||
      normalized.startsWith(`${key}:`)
    ) {
      if (key.length > bestKey.length) {
        bestKey = key;
      }
    }
  }
  if (bestKey) {
    return table[bestKey];
  }

  return undefined;
}
