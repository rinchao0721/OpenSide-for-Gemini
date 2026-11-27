import type { AccessibilityTreeOptions } from '@gemini-chrome/shared';
import {
  A11yRegistry,
  buildAccessibilityTree,
  extractPageText,
  getElementCenterPoint,
  localSemanticSearch,
  setFormValue,
  type GeminiA11yApi
} from '../engine/a11yCore';

interface GlobalWithA11y {
  __geminiA11y?: GeminiA11yApi;
  __geminiA11yRegistry?: A11yRegistry;
}

const g = window as unknown as GlobalWithA11y;

// 多次注入时保留已有引用注册表，防止 ref_x 计数器被重置
const registry = g.__geminiA11yRegistry ?? new A11yRegistry();
g.__geminiA11yRegistry = registry;

if (!g.__geminiA11y) {
  g.__geminiA11y = {
    buildTree: (options?: AccessibilityTreeOptions) =>
      buildAccessibilityTree(document, registry, options),
    extractPageText: (maxChars?: number) => extractPageText(document, maxChars),
    localSemanticSearch: (query: string, limit?: number) =>
      localSemanticSearch(document, registry, query, limit),
    setFormValue: (refId: string, value: string | boolean | number) =>
      setFormValue(registry, refId, value),
    getElementPoint: (refId: string) => getElementCenterPoint(registry, refId),
    resolveRef: (refId: string) => registry.resolve(refId)
  };
}

export function getAccessibilityTreeBridge(): GeminiA11yApi {
  return g.__geminiA11y as GeminiA11yApi;
}
