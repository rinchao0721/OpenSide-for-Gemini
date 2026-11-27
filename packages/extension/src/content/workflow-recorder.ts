import type { RecordedWorkflowStep, RecordedWorkflowStepType } from '@gemini-chrome/shared';

const DEFAULT_IGNORE_HOST_ID = 'gemini-chrome-visual-indicator-root';
const DEFAULT_INPUT_DEBOUNCE_MS = 450;
const SENSITIVE_ATTR_RE =
  /passw|pwd|token|secret|api[-_]?key|otp|cvv|card/i;
const SENSITIVE_AUTOCOMPLETE_RE =
  /(?:password|current-password|new-password|one-time-code|cc-)/i;

export const MASKED_WORKFLOW_VALUE = '***[已脱敏]';

function escapeAttrValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function escapeIdSelector(id: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return `#${CSS.escape(id)}`;
  }
  return `#${id.replace(/[^a-zA-Z0-9_-]/g, '\\$&')}`;
}

export function isSensitiveInputElement(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  const isFormLike =
    tag === 'input' ||
    tag === 'textarea' ||
    tag === 'select' ||
    el.getAttribute('contenteditable') === 'true';
  if (!isFormLike) return false;

  const inputType = (el.getAttribute('type') ?? '').toLowerCase();
  if (inputType === 'password') return true;

  const autocomplete = (el.getAttribute('autocomplete') ?? '').toLowerCase();
  if (autocomplete && SENSITIVE_AUTOCOMPLETE_RE.test(autocomplete)) {
    return true;
  }

  const hints = [
    el.getAttribute('name') ?? '',
    el.getAttribute('id') ?? '',
    el.getAttribute('aria-label') ?? '',
    el.getAttribute('placeholder') ?? ''
  ].join(' ');

  return SENSITIVE_ATTR_RE.test(hints);
}

export function maskSensitiveValue(
  el: Element,
  rawValue: string
): { value: string; redacted: boolean } {
  if (isSensitiveInputElement(el)) {
    return { value: MASKED_WORKFLOW_VALUE, redacted: true };
  }
  return { value: rawValue, redacted: false };
}

export function buildStepSelector(el: Element): string {
  const id = el.getAttribute('id')?.trim();
  if (id) {
    return escapeIdSelector(id);
  }

  const testId = el.getAttribute('data-testid')?.trim();
  if (testId) {
    return `[data-testid="${escapeAttrValue(testId)}"]`;
  }

  const tag = el.tagName.toLowerCase();
  const ariaLabel = el.getAttribute('aria-label')?.trim();
  if (ariaLabel) {
    return `${tag}[aria-label="${escapeAttrValue(ariaLabel)}"]`;
  }

  const name = el.getAttribute('name')?.trim();
  if (name) {
    return `${tag}[name="${escapeAttrValue(name)}"]`;
  }

  const segments: string[] = [];
  let current: Element | null = el;
  for (let depth = 0; depth < 4 && current; depth++) {
    const curTag = current.tagName.toLowerCase();
    if (curTag === 'html' || curTag === 'body') break;

    const curId = current.getAttribute('id')?.trim();
    if (curId) {
      segments.unshift(escapeIdSelector(curId));
      break;
    }

    let nth = 1;
    let prev = current.previousElementSibling;
    while (prev) {
      if (prev.tagName === current.tagName) nth++;
      prev = prev.previousElementSibling;
    }

    let hasSameTagNext = false;
    let next = current.nextElementSibling;
    while (next) {
      if (next.tagName === current.tagName) {
        hasSameTagNext = true;
        break;
      }
      next = next.nextElementSibling;
    }

    segments.unshift(nth > 1 || hasSameTagNext ? `${curTag}:nth-of-type(${nth})` : curTag);
    current = current.parentElement;
  }

  return segments.join(' > ') || tag;
}

function extractElementLabel(el: Element): string | undefined {
  const aria = el.getAttribute('aria-label')?.trim();
  if (aria) return aria.slice(0, 80);

  const placeholder = el.getAttribute('placeholder')?.trim();
  if (placeholder) return placeholder.slice(0, 80);

  const title = el.getAttribute('title')?.trim();
  if (title) return title.slice(0, 80);

  if (el instanceof HTMLInputElement) {
    const type = (el.type || 'text').toLowerCase();
    if (type === 'submit' || type === 'button' || type === 'reset') {
      if (el.value?.trim()) return el.value.trim().slice(0, 80);
    }
    const name = el.getAttribute('name')?.trim();
    if (name) return name.slice(0, 80);
    return undefined;
  }

  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
    const name = el.getAttribute('name')?.trim();
    return name ? name.slice(0, 80) : undefined;
  }

  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, 80) : undefined;
}

function extractElementRole(el: Element): string | undefined {
  const explicit = el.getAttribute('role')?.trim();
  if (explicit) return explicit;
  const tag = el.tagName.toLowerCase();
  if (tag === 'a') return 'link';
  if (tag === 'button') return 'button';
  if (tag === 'input') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    if (type === 'submit' || type === 'button') return 'button';
    if (type === 'checkbox') return 'checkbox';
    if (type === 'radio') return 'radio';
    return 'textbox';
  }
  if (tag === 'textarea') return 'textbox';
  if (tag === 'select') return 'combobox';
  return undefined;
}

function readControlRawValue(el: Element): string {
  if (el instanceof HTMLInputElement) {
    const type = (el.type || 'text').toLowerCase();
    if (type === 'checkbox' || type === 'radio') {
      return String(el.checked);
    }
    return el.value ?? '';
  }
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
    return el.value ?? '';
  }
  if (el.getAttribute('contenteditable') === 'true') {
    return (el.textContent ?? '').trim();
  }
  return '';
}

function isEditableElement(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  if (tag === 'input') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    return type !== 'button' && type !== 'submit' && type !== 'reset' && type !== 'image';
  }
  return (
    tag === 'textarea' ||
    tag === 'select' ||
    el.getAttribute('contenteditable') === 'true'
  );
}

interface PendingInputEntry {
  timer: ReturnType<typeof setTimeout>;
  step: RecordedWorkflowStep;
}

export interface WorkflowDomRecorderOptions {
  ignoreHostId?: string;
  debounceMs?: number;
  doc?: Document;
}

export class WorkflowDomRecorder {
  private readonly onStep: (step: RecordedWorkflowStep) => void;
  private readonly ignoreHostId: string;
  private readonly debounceMs: number;
  private readonly doc: Document;
  private active = false;
  private pendingInputs = new Map<Element, PendingInputEntry>();
  private lastEmittedByElement = new WeakMap<Element, string>();

  constructor(
    onStep: (step: RecordedWorkflowStep) => void,
    options: WorkflowDomRecorderOptions = {}
  ) {
    this.onStep = onStep;
    this.ignoreHostId = options.ignoreHostId ?? DEFAULT_IGNORE_HOST_ID;
    this.debounceMs = options.debounceMs ?? DEFAULT_INPUT_DEBOUNCE_MS;
    this.doc = options.doc ?? document;
  }

  isActive(): boolean {
    return this.active;
  }

  start(): void {
    if (this.active) return;
    this.active = true;
    this.doc.addEventListener('click', this.handleClick, true);
    this.doc.addEventListener('input', this.handleInput, true);
    this.doc.addEventListener('change', this.handleChange, true);
    this.doc.addEventListener('keydown', this.handleKeyDown, true);
    this.doc.addEventListener('submit', this.handleSubmit, true);
  }

  stop(): void {
    if (!this.active) return;
    this.flushPendingInputs();
    this.active = false;
    this.doc.removeEventListener('click', this.handleClick, true);
    this.doc.removeEventListener('input', this.handleInput, true);
    this.doc.removeEventListener('change', this.handleChange, true);
    this.doc.removeEventListener('keydown', this.handleKeyDown, true);
    this.doc.removeEventListener('submit', this.handleSubmit, true);
  }

  flushPendingInputs(): void {
    for (const [el, entry] of this.pendingInputs.entries()) {
      clearTimeout(entry.timer);
      this.pendingInputs.delete(el);
      this.emitInputStep(el, entry.step);
    }
  }

  private isIgnoredTarget(event: Event): Element | null {
    const target = event.target;
    if (!(target instanceof Element)) return null;
    if (target.id === this.ignoreHostId || target.closest(`#${this.ignoreHostId}`)) {
      return null;
    }
    if (typeof event.composedPath === 'function') {
      for (const node of event.composedPath()) {
        if (node instanceof Element && node.id === this.ignoreHostId) {
          return null;
        }
      }
    }
    return target;
  }

  private buildBaseStep(
    type: RecordedWorkflowStepType,
    el: Element
  ): RecordedWorkflowStep {
    return {
      type,
      timestamp: Date.now(),
      url: this.doc.defaultView?.location?.href || undefined,
      selector: buildStepSelector(el),
      label: extractElementLabel(el),
      role: extractElementRole(el)
    };
  }

  private emitInputStep(el: Element, step: RecordedWorkflowStep): void {
    const fingerprint = `${step.redacted ? 'R' : 'P'}:${step.value ?? ''}`;
    if (this.lastEmittedByElement.get(el) === fingerprint) {
      return;
    }
    this.lastEmittedByElement.set(el, fingerprint);
    this.onStep(step);
  }

  private readonly handleClick = (event: Event): void => {
    if (!this.active) return;
    const target = this.isIgnoredTarget(event);
    if (!target) return;
    this.onStep(this.buildBaseStep('click', target));
  };

  private readonly handleInput = (event: Event): void => {
    if (!this.active) return;
    const target = this.isIgnoredTarget(event);
    if (!target || !isEditableElement(target)) return;

    const raw = readControlRawValue(target);
    const masked = maskSensitiveValue(target, raw);
    const step: RecordedWorkflowStep = {
      ...this.buildBaseStep('input', target),
      value: masked.value,
      ...(masked.redacted ? { redacted: true } : {})
    };

    const existing = this.pendingInputs.get(target);
    if (existing) {
      clearTimeout(existing.timer);
    }

    const timer = setTimeout(() => {
      this.pendingInputs.delete(target);
      this.emitInputStep(target, step);
    }, this.debounceMs);

    this.pendingInputs.set(target, { timer, step });
  };

  private readonly handleChange = (event: Event): void => {
    if (!this.active) return;
    const target = this.isIgnoredTarget(event);
    if (!target || !isEditableElement(target)) return;

    const existing = this.pendingInputs.get(target);
    if (existing) {
      clearTimeout(existing.timer);
      this.pendingInputs.delete(target);
    }

    const raw = readControlRawValue(target);
    const masked = maskSensitiveValue(target, raw);
    const step: RecordedWorkflowStep = {
      ...this.buildBaseStep('input', target),
      value: masked.value,
      ...(masked.redacted ? { redacted: true } : {})
    };
    this.emitInputStep(target, step);
  };

  private readonly handleKeyDown = (event: Event): void => {
    if (!this.active) return;
    const kb = event as KeyboardEvent;
    if (kb.key !== 'Enter') return;
    const target = this.isIgnoredTarget(event);
    if (!target) return;

    const pending = this.pendingInputs.get(target);
    if (pending) {
      clearTimeout(pending.timer);
      this.pendingInputs.delete(target);
      this.emitInputStep(target, pending.step);
    }

    this.onStep({
      ...this.buildBaseStep('keypress', target),
      key: 'Enter'
    });
  };

  private readonly handleSubmit = (event: Event): void => {
    if (!this.active) return;
    const target = this.isIgnoredTarget(event);
    if (!target) return;
    this.flushPendingInputs();
    this.onStep(this.buildBaseStep('submit', target));
  };
}
