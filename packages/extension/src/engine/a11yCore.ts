import type {
  AccessibilityTreeOptions,
  AccessibilityTreeResult
} from '@gemini-chrome/shared';

const VISUAL_INDICATOR_HOST_ID = 'gemini-chrome-visual-indicator-root';

const SKIPPED_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'TEMPLATE',
  'META',
  'LINK',
  'HEAD',
  'TITLE'
]);

const INTERACTIVE_ROLES = new Set([
  'button',
  'link',
  'textbox',
  'searchbox',
  'checkbox',
  'radio',
  'combobox',
  'listbox',
  'option',
  'slider',
  'spinbutton',
  'switch',
  'tab',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'treeitem',
  'file_input',
  'hidden_input'
]);

const SENSITIVE_KEYWORD_RE =
  /(?:password|passwd|pwd|secret|token|api[-_]?key|access[-_]?key|private[-_]?key|credit[-_]?card|card[-_]?number|cardnumber|cvv|cvc|otp|one[-_]?time[-_]?code|ssn|\bpin\b|密码|口令|密钥|信用卡|验证码)/i;

const SENSITIVE_AUTOCOMPLETE_RE =
  /(?:password|current-password|new-password|one-time-code|cc-)/i;

export interface SemanticSearchMatch {
  refId: string;
  role: string;
  name: string;
  score: number;
  reason: string;
  center: { x: number; y: number };
}

export interface SemanticSearchResult {
  query: string;
  matches: SemanticSearchMatch[];
  rerankPending: boolean;
  rerankHookNote: string;
}

// 阶段 3 预留：由 Flash 模型对本地候选做二次语义重排
export type SemanticReranker = (
  query: string,
  candidates: SemanticSearchMatch[]
) => Promise<SemanticSearchMatch[]>;

export interface FormSetResult {
  ok: boolean;
  refId: string;
  value?: string | boolean;
  error?: string;
}

export interface GeminiA11yApi {
  buildTree: (options?: AccessibilityTreeOptions) => AccessibilityTreeResult;
  extractPageText: (maxChars?: number) => { text: string; truncated: boolean; totalChars: number };
  localSemanticSearch: (query: string, limit?: number) => SemanticSearchResult;
  setFormValue: (refId: string, value: string | boolean | number) => FormSetResult;
  getElementPoint: (refId: string) => { x: number; y: number } | null;
  resolveRef: (refId: string) => Element | null;
}

export class A11yRegistry {
  private refToElement = new Map<string, WeakRef<Element>>();
  private elementToRef = new WeakMap<Element, string>();
  private nextCounter = 1;

  getOrAssignRef(el: Element): string {
    const existing = this.elementToRef.get(el);
    if (existing) {
      const ref = this.refToElement.get(existing);
      if (ref?.deref() === el) {
        return existing;
      }
    }
    const id = `ref_${this.nextCounter++}`;
    this.elementToRef.set(el, id);
    this.refToElement.set(id, new WeakRef(el));
    return id;
  }

  resolve(refId: string): Element | null {
    const weak = this.refToElement.get(refId);
    if (!weak) return null;
    const el = weak.deref() ?? null;
    if (!el || !el.isConnected) return null;
    return el;
  }

  getCounter(): number {
    return this.nextCounter;
  }
}

function normalizeWhitespace(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

function isHiddenInput(el: Element): boolean {
  return (
    el.tagName === 'INPUT' &&
    (el.getAttribute('type') ?? '').toLowerCase() === 'hidden'
  );
}

function isElementVisible(el: Element): boolean {
  if (SKIPPED_TAGS.has(el.tagName) || el.id === VISUAL_INDICATOR_HOST_ID) {
    return false;
  }
  if (isHiddenInput(el)) {
    return true;
  }
  if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') {
    return false;
  }
  const win = el.ownerDocument?.defaultView;
  if (win && typeof win.getComputedStyle === 'function') {
    try {
      const style = win.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') {
        return false;
      }
    } catch {
      // 忽略部分测试环境下的样式计算异常
    }
  }
  return true;
}

export function inferRole(el: Element): string {
  const explicitRole = el.getAttribute('role')?.trim().split(/\s+/)[0]?.toLowerCase();
  if (explicitRole) return explicitRole;

  const tag = el.tagName.toLowerCase();
  if (tag === 'a' && el.hasAttribute('href')) return 'link';
  if (tag === 'button') return 'button';
  if (tag === 'textarea') return 'textbox';
  if (tag === 'select') return el.hasAttribute('multiple') ? 'listbox' : 'combobox';
  if (tag === 'option') return 'option';
  if (tag === 'img') return 'img';
  if (tag === 'nav') return 'navigation';
  if (tag === 'main') return 'main';
  if (tag === 'article') return 'article';
  if (tag === 'header') return 'banner';
  if (tag === 'footer') return 'contentinfo';
  if (tag === 'aside') return 'complementary';
  if (tag === 'form') return 'form';
  if (tag === 'table') return 'table';
  if (tag === 'ul' || tag === 'ol') return 'list';
  if (tag === 'li') return 'listitem';
  if (/^h[1-6]$/.test(tag)) return 'heading';

  if (tag === 'input') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    switch (type) {
      case 'button':
      case 'submit':
      case 'reset':
      case 'image':
        return 'button';
      case 'checkbox':
        return 'checkbox';
      case 'radio':
        return 'radio';
      case 'range':
        return 'slider';
      case 'number':
        return 'spinbutton';
      case 'search':
        return 'searchbox';
      case 'file':
        return 'file_input';
      case 'hidden':
        return 'hidden_input';
      default:
        return 'textbox';
    }
  }

  if (el.getAttribute('contenteditable') === 'true') {
    return 'textbox';
  }

  return 'generic';
}

function isInteractive(el: Element, role: string): boolean {
  if (INTERACTIVE_ROLES.has(role)) return true;
  if (el.hasAttribute('onclick')) return true;
  if (el.getAttribute('contenteditable') === 'true') return true;
  const tabIndex = el.getAttribute('tabindex');
  if (tabIndex !== null && Number(tabIndex) >= 0) return true;
  return false;
}

export function isSensitiveField(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  const isFormControl =
    tag === 'input' ||
    tag === 'textarea' ||
    tag === 'select' ||
    el.getAttribute('contenteditable') === 'true';
  if (!isFormControl) return false;

  const inputType = (el.getAttribute('type') ?? '').toLowerCase();
  if (inputType === 'password' || inputType === 'hidden') {
    return true;
  }

  const autocomplete = (el.getAttribute('autocomplete') ?? '').toLowerCase();
  if (autocomplete && SENSITIVE_AUTOCOMPLETE_RE.test(autocomplete)) {
    return true;
  }

  const hints = [
    el.getAttribute('name') ?? '',
    el.getAttribute('id') ?? '',
    el.getAttribute('aria-label') ?? '',
    el.getAttribute('placeholder') ?? '',
    el.getAttribute('data-testid') ?? ''
  ].join(' ');

  return SENSITIVE_KEYWORD_RE.test(hints);
}

function resolveLabelledBy(el: Element, doc: Document): string {
  const raw = el.getAttribute('aria-labelledby');
  if (!raw) return '';
  const root = el.getRootNode() as Document | ShadowRoot;
  const parts: string[] = [];
  for (const id of raw.trim().split(/\s+/)) {
    const target =
      (typeof (root as ShadowRoot).getElementById === 'function'
        ? (root as ShadowRoot).getElementById(id)
        : null) ?? doc.getElementById(id);
    if (target) {
      const txt = normalizeWhitespace(
        (target as HTMLElement).innerText ?? target.textContent ?? ''
      );
      if (txt) parts.push(txt);
    }
  }
  return parts.join(' ');
}

function resolveAssociatedLabel(el: Element, doc: Document): string {
  const id = el.getAttribute('id');
  if (id) {
    const root = el.getRootNode() as Document | ShadowRoot;
    const escapedId = id.replace(/"/g, '\\"');
    const label =
      (typeof root.querySelector === 'function'
        ? root.querySelector(`label[for="${escapedId}"]`)
        : null) ?? doc.querySelector(`label[for="${escapedId}"]`);
    if (label) {
      const txt = normalizeWhitespace(
        (label as HTMLElement).innerText ?? label.textContent ?? ''
      );
      if (txt) return txt;
    }
  }
  const wrappingLabel = el.closest('label');
  if (wrappingLabel) {
    const clone = wrappingLabel.cloneNode(true) as Element;
    for (const ctrl of Array.from(clone.querySelectorAll('input,textarea,select'))) {
      ctrl.remove();
    }
    const txt = normalizeWhitespace(clone.textContent ?? '');
    if (txt) return txt;
  }
  return '';
}

function getOwnOrVisibleText(el: Element): string {
  const tag = el.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') {
    return '';
  }
  const raw = (el as HTMLElement).innerText ?? el.textContent ?? '';
  return normalizeWhitespace(raw).slice(0, 180);
}

export function getAccessibleName(el: Element, doc: Document): string {
  const ariaLabel = el.getAttribute('aria-label');
  if (ariaLabel?.trim()) return normalizeWhitespace(ariaLabel);

  const labelledBy = resolveLabelledBy(el, doc);
  if (labelledBy) return labelledBy;

  const tag = el.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') {
    const label = resolveAssociatedLabel(el, doc);
    if (label) return label;
  }

  const alt = el.getAttribute('alt');
  if (alt?.trim()) return normalizeWhitespace(alt);

  const placeholder = el.getAttribute('placeholder');
  if (placeholder?.trim()) return normalizeWhitespace(placeholder);

  const title = el.getAttribute('title');
  if (title?.trim()) return normalizeWhitespace(title);

  if (tag === 'input') {
    const type = (el.getAttribute('type') ?? '').toLowerCase();
    if (type === 'submit' || type === 'button' || type === 'reset') {
      const val = (el as HTMLInputElement).value;
      if (val?.trim()) return normalizeWhitespace(val);
    }
    const nameAttr = el.getAttribute('name');
    if (nameAttr?.trim()) return normalizeWhitespace(nameAttr);
  }

  return getOwnOrVisibleText(el);
}

function getCenterPoint(el: Element): { x: number; y: number } {
  if (typeof el.getBoundingClientRect !== 'function') {
    return { x: 0, y: 0 };
  }
  const rect = el.getBoundingClientRect();
  return {
    x: Math.round(rect.left + rect.width / 2),
    y: Math.round(rect.top + rect.height / 2)
  };
}

function getControlValue(el: Element, redactSensitive: boolean): string | null {
  const tag = el.tagName.toLowerCase();
  const isSensitive = redactSensitive && isSensitiveField(el);

  if (tag === 'input') {
    const input = el as HTMLInputElement;
    const type = (input.type || 'text').toLowerCase();
    if (type === 'checkbox' || type === 'radio' || type === 'file') {
      return null;
    }
    const raw = input.value ?? el.getAttribute('value') ?? '';
    if (!raw && !isSensitive) return null;
    return isSensitive ? '[REDACTED]' : raw.slice(0, 200);
  }

  if (tag === 'textarea') {
    const raw = (el as HTMLTextAreaElement).value ?? el.textContent ?? '';
    if (!raw && !isSensitive) return null;
    return isSensitive ? '[REDACTED]' : raw.slice(0, 200);
  }

  if (tag === 'select') {
    const select = el as HTMLSelectElement;
    const val = select.value ?? '';
    if (!val && !isSensitive) return null;
    return isSensitive ? '[REDACTED]' : val.slice(0, 200);
  }

  if (el.getAttribute('contenteditable') === 'true') {
    const raw = normalizeWhitespace(el.textContent ?? '');
    if (!raw && !isSensitive) return null;
    return isSensitive ? '[REDACTED]' : raw.slice(0, 200);
  }

  return null;
}

function getChildElementsWithShadow(el: Element): Element[] {
  const children: Element[] = [];
  if (el.shadowRoot) {
    for (const child of Array.from(el.shadowRoot.children)) {
      children.push(child);
    }
  }
  for (const child of Array.from(el.children)) {
    children.push(child);
  }
  return children;
}

function truncateLinesByMaxChars(
  lines: string[],
  maxChars: number
): { text: string; truncated: boolean; totalChars: number } {
  const fullText = lines.join('\n');
  const totalChars = fullText.length;
  if (totalChars <= maxChars) {
    return { text: fullText, truncated: false, totalChars };
  }

  const notice = `\n... [内容已按行边界截断，原始长度 ${totalChars} 字符]`;
  const budget = Math.max(0, maxChars - notice.length);
  const kept: string[] = [];
  let currentLen = 0;

  for (const line of lines) {
    const nextLen = kept.length === 0 ? line.length : currentLen + 1 + line.length;
    if (nextLen > budget) break;
    kept.push(line);
    currentLen = nextLen;
  }

  return {
    text: `${kept.join('\n')}${notice}`,
    truncated: true,
    totalChars
  };
}

export function buildAccessibilityTree(
  doc: Document,
  registry: A11yRegistry,
  options: AccessibilityTreeOptions = {}
): AccessibilityTreeResult {
  const filter = options.filter ?? 'interactive';
  const maxDepth = options.maxDepth ?? 15;
  const maxChars = options.maxChars ?? 50000;
  const redactSensitive = options.redactSensitive !== false;

  const lines: string[] = [];
  const fileInputRefs: string[] = [];
  const visited = new Set<Element>();
  let refCount = 0;

  let startRoot: Element | null = doc.body ?? doc.documentElement;
  if (options.refId) {
    startRoot = registry.resolve(options.refId);
    if (!startRoot) {
      return {
        pageContent: `[未找到指定节点引用: ${options.refId}]`,
        viewport: getViewportMetrics(doc),
        truncated: false,
        totalChars: 0,
        refCount: 0,
        fileInputRefs: []
      };
    }
  }

  const walk = (el: Element, depth: number): void => {
    if (depth > maxDepth || visited.has(el)) return;
    visited.add(el);
    if (!isElementVisible(el)) return;

    const role = inferRole(el);
    const interactive = isInteractive(el, role);
    const name = getAccessibleName(el, doc);
    const value = getControlValue(el, redactSensitive);

    const shouldInclude =
      filter === 'all'
        ? role !== 'generic' || Boolean(name) || interactive || value !== null
        : interactive;

    let nextDepth = depth;
    if (shouldInclude) {
      const refId = registry.getOrAssignRef(el);
      refCount++;
      if (role === 'file_input') {
        fileInputRefs.push(refId);
      }

      const attrs: string[] = [];
      if (role === 'heading') {
        attrs.push(`level=${el.tagName.slice(1)}`);
      }
      if (value !== null) {
        attrs.push(`value="${value.replace(/"/g, '\\"')}"`);
      }
      if (el.tagName === 'INPUT') {
        const input = el as HTMLInputElement;
        if (input.checked) attrs.push('checked');
      }
      if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') {
        attrs.push('disabled');
      }
      if (el.hasAttribute('required')) {
        attrs.push('required');
      }
      if (role === 'link') {
        const href = el.getAttribute('href');
        if (href) attrs.push(`href="${href.slice(0, 120)}"`);
      }

      const center = getCenterPoint(el);
      if (center.x !== 0 || center.y !== 0) {
        attrs.push(`x=${center.x}`, `y=${center.y}`);
      }

      const indent = '  '.repeat(depth);
      const safeName = name.replace(/"/g, '\\"');
      const attrPart = attrs.length > 0 ? ` (${attrs.join(', ')})` : '';
      lines.push(`${indent}- ${role} "${safeName}" [ref=${refId}]${attrPart}`);
      nextDepth = depth + 1;
    }

    for (const child of getChildElementsWithShadow(el)) {
      walk(child, nextDepth);
    }
  };

  if (startRoot) {
    walk(startRoot, 0);
  }

  const formatted = truncateLinesByMaxChars(lines, maxChars);

  return {
    pageContent: formatted.text,
    viewport: getViewportMetrics(doc),
    truncated: formatted.truncated,
    totalChars: formatted.totalChars,
    refCount,
    fileInputRefs
  };
}

function getViewportMetrics(doc: Document): AccessibilityTreeResult['viewport'] {
  const win = doc.defaultView;
  return {
    width: win?.innerWidth ?? 1280,
    height: win?.innerHeight ?? 800,
    devicePixelRatio: win?.devicePixelRatio ?? 1,
    scrollX: win?.scrollX ?? 0,
    scrollY: win?.scrollY ?? 0
  };
}

export function extractPageText(
  doc: Document,
  maxChars = 50000
): { text: string; truncated: boolean; totalChars: number } {
  const mainContainer =
    doc.querySelector('article') ??
    doc.querySelector('main') ??
    doc.querySelector('[role="main"]') ??
    doc.body ??
    doc.documentElement;

  if (!mainContainer) {
    return { text: '', truncated: false, totalChars: 0 };
  }

  const lines: string[] = [];
  const collectText = (node: Node): void => {
    if (node.nodeType === 3) {
      const txt = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (txt) lines.push(txt);
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    if (!isElementVisible(el) || isHiddenInput(el)) return;
    if (el.shadowRoot) {
      for (const child of Array.from(el.shadowRoot.childNodes)) {
        collectText(child);
      }
    }
    for (const child of Array.from(el.childNodes)) {
      collectText(child);
    }
  };

  collectText(mainContainer);
  return truncateLinesByMaxChars(lines, maxChars);
}

export function setFormValue(
  registry: A11yRegistry,
  refId: string,
  value: string | boolean | number
): FormSetResult {
  const el = registry.resolve(refId);
  if (!el) {
    return {
      ok: false,
      refId,
      error: `未找到或已失效的元素引用: ${refId}`
    };
  }

  const win = el.ownerDocument?.defaultView;
  const tag = el.tagName.toLowerCase();

  try {
    if (tag === 'input') {
      const input = el as HTMLInputElement;
      const type = (input.type || 'text').toLowerCase();
      const proto = win?.HTMLInputElement?.prototype ?? HTMLInputElement.prototype;

      if (type === 'checkbox' || type === 'radio') {
        const checked =
          value === true || value === 'true' || value === '1' || value === 1;
        const setter = Object.getOwnPropertyDescriptor(proto, 'checked')?.set;
        if (setter) {
          setter.call(input, checked);
        } else {
          input.checked = checked;
        }
        input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
        return { ok: true, refId, value: checked };
      }

      const strVal = String(value ?? '');
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) {
        setter.call(input, strVal);
      } else {
        input.value = strVal;
      }
      input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      return { ok: true, refId, value: strVal };
    }

    if (tag === 'textarea') {
      const textarea = el as HTMLTextAreaElement;
      const strVal = String(value ?? '');
      const proto =
        win?.HTMLTextAreaElement?.prototype ?? HTMLTextAreaElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) {
        setter.call(textarea, strVal);
      } else {
        textarea.value = strVal;
      }
      textarea.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      textarea.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      return { ok: true, refId, value: strVal };
    }

    if (tag === 'select') {
      const select = el as HTMLSelectElement;
      const strVal = String(value ?? '');
      const matched = Array.from(select.options).find(
        (opt) => opt.value === strVal || normalizeWhitespace(opt.textContent ?? '') === strVal
      );
      const nextValue = matched ? matched.value : strVal;
      const proto = win?.HTMLSelectElement?.prototype ?? HTMLSelectElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) {
        setter.call(select, nextValue);
      } else {
        select.value = nextValue;
      }
      select.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      select.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      return { ok: true, refId, value: nextValue };
    }

    if (el.getAttribute('contenteditable') === 'true') {
      const strVal = String(value ?? '');
      el.textContent = strVal;
      el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      return { ok: true, refId, value: strVal };
    }

    return {
      ok: false,
      refId,
      error: `目标元素 <${tag}> 不是可编辑表单控件`
    };
  } catch (err) {
    return {
      ok: false,
      refId,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

export function getElementCenterPoint(
  registry: A11yRegistry,
  refId: string
): { x: number; y: number } | null {
  const el = registry.resolve(refId);
  if (!el) return null;
  if (typeof el.scrollIntoView === 'function') {
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  }
  return getCenterPoint(el);
}

const ROLE_SYNONYMS: Record<string, string[]> = {
  button: ['button', 'btn', 'submit', '按钮', '提交', '确认'],
  link: ['link', 'anchor', 'href', '链接', '跳转'],
  textbox: ['input', 'textbox', 'field', '输入框', '文本'],
  searchbox: ['search', 'query', '搜索', '查找'],
  checkbox: ['checkbox', 'check', '复选框', '勾选'],
  combobox: ['select', 'dropdown', '下拉', '选择']
};

export function localSemanticSearch(
  doc: Document,
  registry: A11yRegistry,
  query: string,
  limit = 10
): SemanticSearchResult {
  const cleanQuery = query.trim().toLowerCase();
  if (!cleanQuery) {
    return {
      query,
      matches: [],
      rerankPending: false,
      rerankHookNote: '阶段 3 可接入 smallFast 模型进行二次语义重排'
    };
  }

  const tokens = cleanQuery.split(/[\s,，。;；/]+/).filter(Boolean);
  const candidates: SemanticSearchMatch[] = [];
  const visited = new Set<Element>();

  const visit = (el: Element): void => {
    if (visited.has(el)) return;
    visited.add(el);
    if (!isElementVisible(el) || isHiddenInput(el)) return;

    const role = inferRole(el);
    if (isInteractive(el, role)) {
      const name = getAccessibleName(el, doc);
      const lowerName = name.toLowerCase();
      const attrBlob = [
        el.getAttribute('aria-label') ?? '',
        el.getAttribute('placeholder') ?? '',
        el.getAttribute('name') ?? '',
        el.getAttribute('id') ?? '',
        el.getAttribute('title') ?? '',
        el.getAttribute('href') ?? ''
      ]
        .join(' ')
        .toLowerCase();

      let score = 0;
      const reasons: string[] = [];

      if (lowerName === cleanQuery) {
        score += 100;
        reasons.push('名称精确匹配');
      } else if (lowerName.includes(cleanQuery)) {
        score += 60;
        reasons.push('名称包含查询短语');
      }

      let tokenHits = 0;
      for (const token of tokens) {
        if (lowerName.includes(token)) {
          score += 25;
          tokenHits++;
        } else if (attrBlob.includes(token)) {
          score += 15;
          tokenHits++;
        }
      }
      if (tokenHits > 0 && reasons.length === 0) {
        reasons.push(`关键词命中 ${tokenHits} 项`);
      }

      const roleKeywords = ROLE_SYNONYMS[role] ?? [role];
      if (tokens.some((t) => roleKeywords.some((kw) => kw.includes(t) || t.includes(kw)))) {
        score += 20;
        reasons.push(`角色匹配(${role})`);
      }

      if (score > 0) {
        const refId = registry.getOrAssignRef(el);
        const center = getCenterPoint(el);
        if (center.x > 0 || center.y > 0) {
          score += 5;
        }
        candidates.push({
          refId,
          role,
          name,
          score,
          reason: reasons.join(' + '),
          center
        });
      }
    }

    for (const child of getChildElementsWithShadow(el)) {
      visit(child);
    }
  };

  if (doc.body ?? doc.documentElement) {
    visit((doc.body ?? doc.documentElement) as Element);
  }

  candidates.sort((a, b) => b.score - a.score);

  return {
    query,
    matches: candidates.slice(0, Math.max(1, limit)),
    rerankPending: false,
    rerankHookNote: '阶段 3 可接入 smallFast 模型进行二次语义重排'
  };
}
