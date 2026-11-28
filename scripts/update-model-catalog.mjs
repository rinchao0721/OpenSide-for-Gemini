import { writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUTPUT_PATH = resolve(__dirname, '../packages/shared/src/modelCatalog.json');
const MODELS_DEV_URL = 'https://models.dev/api.json';

const CATALOG_PROVIDER_KEYS = [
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
];

const DATE_SUFFIX_RE = /(?:-\d{8}|-\d{4}-\d{2}-\d{2}|@\d{8}|-\d{4})$/;
const MODIFIER_SUFFIX_RE = /:(?:free|exacto|extended|beta)$/i;

function normalizeModelId(modelId) {
  const lower = modelId.trim().toLowerCase();
  const slashIdx = lower.lastIndexOf('/');
  let id = slashIdx >= 0 ? lower.slice(slashIdx + 1) : lower;
  id = id.replace(MODIFIER_SUFFIX_RE, '');
  let prev = '';
  while (id !== prev) {
    prev = id;
    id = id.replace(DATE_SUFFIX_RE, '');
  }
  return id;
}

function toPositiveInt(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  return Math.round(value);
}

function mergeEntry(existing, incoming) {
  if (!existing) return incoming;
  const c = Math.max(existing.c ?? 0, incoming.c ?? 0) || undefined;
  const o = Math.max(existing.o ?? 0, incoming.o ?? 0) || undefined;
  const v = existing.v || incoming.v ? 1 : undefined;
  const r = existing.r || incoming.r ? 1 : undefined;
  return {
    ...(c ? { c } : {}),
    ...(o ? { o } : {}),
    ...(v ? { v } : {}),
    ...(r ? { r } : {})
  };
}

function extractCatalog(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Invalid models.dev payload');
  }
  const models = {};
  for (const providerKey of CATALOG_PROVIDER_KEYS) {
    const providerObj = raw[providerKey];
    if (!providerObj || typeof providerObj !== 'object') continue;
    const rawModels = providerObj.models;
    if (!rawModels || typeof rawModels !== 'object') continue;

    for (const [rawId, item] of Object.entries(rawModels)) {
      if (!item || typeof item !== 'object') continue;
      const limit = item.limit && typeof item.limit === 'object' ? item.limit : undefined;
      const modalities =
        item.modalities && typeof item.modalities === 'object' ? item.modalities : undefined;
      const inputMods = Array.isArray(modalities?.input) ? modalities.input : [];

      const c = toPositiveInt(limit?.context);
      const o = toPositiveInt(limit?.output);
      const v = inputMods.some((m) => typeof m === 'string' && m.toLowerCase() === 'image')
        ? 1
        : undefined;
      const r = item.reasoning === true ? 1 : undefined;

      if (!c && !o && !v && !r) continue;
      const modelId = typeof item.id === 'string' && item.id.trim() ? item.id : rawId;
      const normKey = normalizeModelId(modelId);
      if (!normKey) continue;

      models[normKey] = mergeEntry(models[normKey], {
        ...(c ? { c } : {}),
        ...(o ? { o } : {}),
        ...(v ? { v } : {}),
        ...(r ? { r } : {})
      });
    }
  }

  const sortedModels = {};
  for (const key of Object.keys(models).sort()) {
    sortedModels[key] = models[key];
  }

  return {
    source: 'models.dev',
    license: 'MIT',
    updatedAt: new Date().toISOString(),
    models: sortedModels
  };
}

async function main() {
  const res = await fetch(MODELS_DEV_URL, {
    signal: AbortSignal.timeout(25000)
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${MODELS_DEV_URL}`);
  }
  const raw = await res.json();
  const catalog = extractCatalog(raw);
  const jsonText = JSON.stringify(catalog);
  await writeFile(OUTPUT_PATH, `${jsonText}\n`, 'utf8');
  const count = Object.keys(catalog.models).length;
  const sizeKb = (Buffer.byteLength(jsonText, 'utf8') / 1024).toFixed(1);
  console.log(`Updated ${OUTPUT_PATH}: ${count} models (${sizeKb} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
