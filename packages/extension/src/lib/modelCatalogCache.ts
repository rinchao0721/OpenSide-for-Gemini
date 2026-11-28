import {
  extractModelCatalogFromApiJson,
  type ModelCatalogData
} from '@gemini-chrome/shared';
import { hasChromeStorage } from './chrome';

const MODEL_CATALOG_STORAGE_KEY = 'gemini_chrome_model_catalog_v1';
const MODELS_DEV_API_URL = 'https://models.dev/api.json';
const MODELS_DEV_ORIGIN = 'https://models.dev/*';
const FETCH_TIMEOUT_MS = 20000;

export interface CachedModelCatalogRecord {
  catalog: ModelCatalogData;
  updatedAt: string;
}

export interface UpdateModelCatalogResult {
  ok: boolean;
  denied?: boolean;
  updatedAt?: string;
  modelCount?: number;
  error?: string;
}

let memoryCatalogRecord: CachedModelCatalogRecord | null = null;

function isValidCatalogRecord(raw: unknown): raw is CachedModelCatalogRecord {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.updatedAt !== 'string' || !obj.updatedAt) return false;
  if (!obj.catalog || typeof obj.catalog !== 'object' || Array.isArray(obj.catalog)) {
    return false;
  }
  const cat = obj.catalog as Record<string, unknown>;
  return Boolean(cat.models && typeof cat.models === 'object' && !Array.isArray(cat.models));
}

/**
 * 同步读取内存中已加载的运行时模型目录缓存，未加载或无效时返回 null。
 */
export function getCachedModelCatalogSync(): CachedModelCatalogRecord | null {
  return memoryCatalogRecord;
}

/**
 * 异步读取本地存储的模型目录缓存并同步到内存；损坏或缺失时返回 null。
 */
export async function loadCachedModelCatalog(): Promise<CachedModelCatalogRecord | null> {
  if (hasChromeStorage()) {
    try {
      const data = await chrome.storage.local.get(MODEL_CATALOG_STORAGE_KEY);
      const raw = data?.[MODEL_CATALOG_STORAGE_KEY];
      if (isValidCatalogRecord(raw)) {
        memoryCatalogRecord = raw;
        return raw;
      }
    } catch {
      // 忽略读取失败，回落内置表
    }
  }
  try {
    const rawText = localStorage.getItem(MODEL_CATALOG_STORAGE_KEY);
    if (rawText) {
      const parsed = JSON.parse(rawText) as unknown;
      if (isValidCatalogRecord(parsed)) {
        memoryCatalogRecord = parsed;
        return parsed;
      }
    }
  } catch {
    // 缓存损坏时忽略并回落内置表
  }
  memoryCatalogRecord = null;
  return null;
}

async function saveCachedModelCatalog(record: CachedModelCatalogRecord): Promise<void> {
  memoryCatalogRecord = record;
  if (hasChromeStorage()) {
    try {
      await chrome.storage.local.set({ [MODEL_CATALOG_STORAGE_KEY]: record });
      return;
    } catch {
      // 降级写入 localStorage
    }
  }
  try {
    localStorage.setItem(MODEL_CATALOG_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // 忽略配额错误
  }
}

async function requestModelsDevPermission(): Promise<{ granted: boolean; error?: string }> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.request) {
    return { granted: false, error: '当前环境不支持可选权限请求' };
  }
  try {
    const already = chrome.permissions.contains
      ? await chrome.permissions.contains({ origins: [MODELS_DEV_ORIGIN] })
      : false;
    if (already) return { granted: true };
    const granted = await chrome.permissions.request({ origins: [MODELS_DEV_ORIGIN] });
    return granted ? { granted: true } : { granted: false };
  } catch (err) {
    return {
      granted: false,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

/**
 * 申请 models.dev 可选主机权限并拉取最新模型数据，抽取后缓存到 chrome.storage.local。
 */
export async function updateModelCatalogFromRemote(): Promise<UpdateModelCatalogResult> {
  const perm = await requestModelsDevPermission();
  if (!perm.granted) {
    return {
      ok: false,
      denied: true,
      error: perm.error
    };
  }

  let response: Response;
  try {
    response = await fetch(MODELS_DEV_API_URL, {
      method: 'GET',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    });
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'TimeoutError';
    return {
      ok: false,
      error: isTimeout
        ? '请求 models.dev 超时'
        : err instanceof Error
          ? err.message
          : String(err)
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      error: `HTTP ${response.status}`
    };
  }

  try {
    const raw = (await response.json()) as unknown;
    const updatedAt = new Date().toISOString();
    const catalog = extractModelCatalogFromApiJson(raw, updatedAt);
    const modelCount = Object.keys(catalog.models).length;
    if (modelCount === 0) {
      return {
        ok: false,
        error: 'models.dev 返回数据中未包含有效模型'
      };
    }
    await saveCachedModelCatalog({ catalog, updatedAt });
    return {
      ok: true,
      updatedAt,
      modelCount
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}
