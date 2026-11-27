import { describe, expect, it } from 'vitest';
import { ALL_ENGINE_TOOLS } from '../../engine/toolRegistry';
import {
  isGeminiStrippedField,
  toAnthropicTools,
  toGeminiFunctionDeclarations,
  toOpenAiTools
} from '../schemaConverter';

function collectAllKeys(node: unknown, keys: string[] = []): string[] {
  if (Array.isArray(node)) {
    for (const item of node) {
      collectAllKeys(item, keys);
    }
    return keys;
  }
  if (!node || typeof node !== 'object') return keys;
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    keys.push(k);
    collectAllKeys(v, keys);
  }
  return keys;
}

function collectGeminiTypes(node: unknown, types: string[] = []): string[] {
  if (Array.isArray(node)) {
    for (const item of node) {
      collectGeminiTypes(item, types);
    }
    return types;
  }
  if (!node || typeof node !== 'object') return types;
  const obj = node as Record<string, unknown>;
  if (typeof obj.type === 'string') {
    types.push(obj.type);
  }
  for (const [key, val] of Object.entries(obj)) {
    if (key === 'properties' && val && typeof val === 'object') {
      for (const propVal of Object.values(val as Record<string, unknown>)) {
        collectGeminiTypes(propVal, types);
      }
    } else if (key === 'items') {
      collectGeminiTypes(val, types);
    }
  }
  return types;
}

function assertNoEmptyObjectProperties(node: unknown): void {
  if (Array.isArray(node)) {
    for (const item of node) assertNoEmptyObjectProperties(item);
    return;
  }
  if (!node || typeof node !== 'object') return;
  const obj = node as Record<string, unknown>;
  if (obj.type === 'OBJECT') {
    const props = obj.properties as Record<string, unknown> | undefined;
    expect(props && Object.keys(props).length).toBeGreaterThan(0);
  }
  for (const val of Object.values(obj)) {
    assertNoEmptyObjectProperties(val);
  }
}

describe('schemaConverter', () => {
  const definitions = ALL_ENGINE_TOOLS.map((t) => t.definition);

  it('完整转换全部 23 个工具为 Gemini functionDeclarations 并彻底清洗禁用字段', () => {
    expect(definitions.length).toBe(23);

    const declarations = toGeminiFunctionDeclarations(definitions);
    expect(declarations.length).toBe(23);

    const validTypes = new Set([
      'OBJECT',
      'STRING',
      'INTEGER',
      'NUMBER',
      'BOOLEAN',
      'ARRAY'
    ]);

    for (const decl of declarations) {
      expect(decl.name).toBeTruthy();
      expect(decl.description.length).toBeGreaterThan(4);

      if (decl.parameters) {
        const allKeys = collectAllKeys(decl.parameters);
        for (const key of allKeys) {
          expect(isGeminiStrippedField(key)).toBe(false);
        }

        const types = collectGeminiTypes(decl.parameters);
        for (const t of types) {
          expect(validTypes.has(t)).toBe(true);
        }

        assertNoEmptyObjectProperties(decl.parameters);
      }
    }

    // 无参工具应省略 parameters 避免 Gemini 400
    const tabsCtx = declarations.find((d) => d.name === 'tabs_context');
    expect(tabsCtx).toBeDefined();
    expect(tabsCtx?.parameters).toBeUndefined();

    // browser_batch 嵌套空 OBJECT 应被合法填充
    const batchDecl = declarations.find((d) => d.name === 'browser_batch');
    const stepInputSchema =
      batchDecl?.parameters?.properties?.steps?.items?.properties?.input;
    expect(stepInputSchema?.type).toBe('OBJECT');
    expect(Object.keys(stepInputSchema?.properties ?? {}).length).toBeGreaterThan(0);
  });

  it('完整转换全部 23 个工具为标准 OpenAI Function Calling 格式', () => {
    const openAiTools = toOpenAiTools(definitions);
    expect(openAiTools.length).toBe(23);

    for (const item of openAiTools) {
      expect(item.type).toBe('function');
      expect(item.function.name).toBeTruthy();
      expect(item.function.description.length).toBeGreaterThan(4);
      expect(item.function.parameters.type).toBe('object');
      expect(typeof item.function.parameters.properties).toBe('object');
    }
  });

  it('完整转换全部 23 个工具为标准 Anthropic Messages API tools 格式', () => {
    const anthropicTools = toAnthropicTools(definitions);
    expect(anthropicTools.length).toBe(23);

    for (const item of anthropicTools) {
      expect(item.name).toBeTruthy();
      expect(item.description.length).toBeGreaterThan(4);
      expect(item.input_schema.type).toBe('object');
      expect(typeof item.input_schema.properties).toBe('object');
    }
  });
});
