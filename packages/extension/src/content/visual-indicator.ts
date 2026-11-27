import type {
  CursorDemoStepPayload,
  ExtensionRuntimeMessage,
  IndicatorPhase,
  RecordedWorkflowStep
} from '@gemini-chrome/shared';
import { contentIndicator as enContentIndicator } from '../i18n/locales/en/contentIndicator';
import { contentIndicator as zhContentIndicator } from '../i18n/locales/zh/contentIndicator';
import { UI_LANGUAGE_STORAGE_KEY } from '../i18n/storageKeys';
import { animateCursorBezier, type CursorMotionHandle, type Point2D } from './cursor-motion';
import { WorkflowDomRecorder } from './workflow-recorder';

// 内容脚本注入所有网页，只打包浮层用到的小字典，不引入完整 i18n
type ContentIndicatorKey = keyof typeof zhContentIndicator;
let cachedUiLanguagePref: 'system' | 'zh' | 'en' = 'system';

function syncContentUiLanguagePref(raw: unknown): void {
  if (raw === 'system' || raw === 'zh' || raw === 'en') {
    cachedUiLanguagePref = raw;
  }
}

if (typeof chrome !== 'undefined' && chrome.storage?.local) {
  void chrome.storage.local
    .get(UI_LANGUAGE_STORAGE_KEY)
    .then((data) => {
      syncContentUiLanguagePref(data?.[UI_LANGUAGE_STORAGE_KEY]);
    })
    .catch(() => {});

  if (chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local' || !changes[UI_LANGUAGE_STORAGE_KEY]) return;
      syncContentUiLanguagePref(changes[UI_LANGUAGE_STORAGE_KEY].newValue);
    });
  }
}

function resolveContentLocale(): 'zh' | 'en' {
  if (cachedUiLanguagePref !== 'system') return cachedUiLanguagePref;
  let lang = '';
  try {
    lang = chrome.i18n?.getUILanguage?.() ?? '';
  } catch {
    lang = '';
  }
  if (!lang && typeof navigator !== 'undefined') {
    lang = navigator.language ?? '';
  }
  return lang.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

function tContent(key: ContentIndicatorKey): string {
  return resolveContentLocale() === 'zh' ? zhContentIndicator[key] : enContentIndicator[key];
}

const HOST_ID = 'gemini-chrome-visual-indicator-root';

const SHADOW_CSS = `
  :host {
    all: initial;
    position: fixed;
    inset: 0;
    z-index: 2147483647;
    pointer-events: none;
    font-family: "Google Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
  }

  :host([data-captured="true"]) .overlay-root {
    display: none !important;
  }

  .overlay-root {
    position: fixed;
    inset: 0;
    pointer-events: none;
    opacity: 0;
    transition: opacity 0.24s ease;
  }

  .overlay-root.active {
    opacity: 1;
  }

  @keyframes blue-breathe {
    0%, 100% {
      box-shadow:
        inset 0 0 0 2px rgba(26, 115, 232, 0.72),
        inset 0 0 14px rgba(26, 115, 232, 0.16);
    }
    50% {
      box-shadow:
        inset 0 0 0 2.5px rgba(26, 115, 232, 0.92),
        inset 0 0 22px rgba(26, 115, 232, 0.24);
    }
  }

  @keyframes pulse-ring {
    0% {
      transform: scale(0.45);
      opacity: 0.9;
    }
    100% {
      transform: scale(2.35);
      opacity: 0;
    }
  }

  .blue-border {
    position: fixed;
    inset: 0;
    pointer-events: none;
    animation: blue-breathe 2s ease-in-out infinite;
  }

  .target-highlight {
    position: fixed;
    border: 2px solid #1A73E8;
    background: rgba(26, 115, 232, 0.10);
    border-radius: 8px;
    opacity: 0;
    pointer-events: none;
    transition: left 0.18s ease, top 0.18s ease, width 0.18s ease, height 0.18s ease, opacity 0.18s ease;
  }

  .target-highlight.visible {
    opacity: 1;
  }

  .virtual-cursor {
    position: fixed;
    left: 0;
    top: 0;
    width: 24px;
    height: 24px;
    opacity: 0;
    pointer-events: none;
    transform: translate3d(40px, 40px, 0);
    transition: opacity 0.18s ease;
    filter: drop-shadow(0 2px 6px rgba(0, 0, 0, 0.25));
  }

  .virtual-cursor.visible {
    opacity: 1;
  }

  .cursor-ripple {
    position: absolute;
    left: 1px;
    top: 1px;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    border: 2px solid #1A73E8;
    opacity: 0;
    pointer-events: none;
  }

  .cursor-ripple.ping {
    animation: pulse-ring 0.48s ease-out forwards;
  }

  .page-tag {
    position: fixed;
    left: 50%;
    bottom: 18px;
    transform: translateX(-50%) translateY(10px);
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px 6px 13px;
    border-radius: 999px;
    background: #FFFFFF;
    color: #1F1F1F;
    border: 1px solid rgba(31, 31, 31, 0.12);
    box-shadow: 0 8px 24px rgba(31, 31, 31, 0.16);
    font-size: 12px;
    font-weight: 500;
    white-space: nowrap;
    pointer-events: auto;
    transition: transform 0.22s ease, opacity 0.22s ease;
  }

  .overlay-root.active .page-tag {
    transform: translateX(-50%) translateY(0);
  }

  .tag-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #1A73E8;
    flex-shrink: 0;
  }

  .tag-dot.waiting {
    background: #B06000;
  }

  .stop-btn {
    border: none;
    background: #FCE8E6;
    color: #B3261E;
    font-size: 11px;
    font-weight: 600;
    padding: 4px 10px;
    border-radius: 999px;
    cursor: pointer;
    line-height: 1.2;
  }

  .stop-btn:hover {
    background: #F9D2CE;
  }

  @media (prefers-reduced-motion: reduce) {
    .blue-border {
      animation: none;
      box-shadow: inset 0 0 0 2px rgba(26, 115, 232, 0.85);
    }
  }
`;

class VisualIndicatorController {
  private host: HTMLDivElement | null = null;
  private overlayRoot: HTMLDivElement | null = null;
  private tagTextEl: HTMLSpanElement | null = null;
  private tagDotEl: HTMLSpanElement | null = null;
  private cursorEl: HTMLDivElement | null = null;
  private rippleEl: HTMLDivElement | null = null;
  private highlightEl: HTMLDivElement | null = null;
  private cursorPos: Point2D = { x: 48, y: 48 };
  private motionHandle: CursorMotionHandle | null = null;

  private ensureMounted(): void {
    if (this.host && this.host.isConnected) return;
    const existing = document.getElementById(HOST_ID) as HTMLDivElement | null;
    if (existing) {
      existing.remove();
    }

    const host = document.createElement('div');
    host.id = HOST_ID;
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = SHADOW_CSS;

    const root = document.createElement('div');
    root.className = 'overlay-root';
    root.innerHTML = `
      <div class="blue-border"></div>
      <div class="target-highlight"></div>
      <div class="virtual-cursor">
        <div class="cursor-ripple"></div>
        <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 2L19 11L12.2 13L9.4 19.6L4 2Z" fill="#1A73E8" stroke="#FFFFFF" stroke-width="1.6" stroke-linejoin="round"/>
        </svg>
      </div>
      <div class="page-tag" role="status" aria-live="polite">
        <span class="tag-dot"></span>
        <span class="tag-text">${tContent('operating')}</span>
        <button type="button" class="stop-btn">${tContent('stop')}</button>
      </div>
    `;

    shadow.appendChild(style);
    shadow.appendChild(root);
    (document.documentElement || document.body).appendChild(host);

    this.host = host;
    this.overlayRoot = root;
    this.tagTextEl = root.querySelector('.tag-text');
    this.tagDotEl = root.querySelector('.tag-dot');
    this.cursorEl = root.querySelector('.virtual-cursor');
    this.rippleEl = root.querySelector('.cursor-ripple');
    this.highlightEl = root.querySelector('.target-highlight');

    const stopBtn = root.querySelector('.stop-btn');
    stopBtn?.addEventListener('click', () => {
      this.stop();
      chrome.runtime.sendMessage({ type: 'USER_STOP_AGENT' }).catch(() => {});
    });
  }

  start(statusText?: string): void {
    this.ensureMounted();
    this.updateState('working', statusText || tContent('operating'));
    requestAnimationFrame(() => {
      this.overlayRoot?.classList.add('active');
    });
  }

  updateState(phase: IndicatorPhase, statusText: string): void {
    if (phase === 'idle') {
      this.stop();
      return;
    }
    this.ensureMounted();
    if (this.tagTextEl) {
      this.tagTextEl.textContent = statusText;
    }
    if (this.tagDotEl) {
      this.tagDotEl.classList.toggle('waiting', phase === 'waiting_permission');
    }
    this.overlayRoot?.classList.add('active');
  }

  stop(): void {
    this.motionHandle?.cancel();
    this.motionHandle = null;
    this.clearCursor();
    this.overlayRoot?.classList.remove('active');
  }

  setCaptured(hidden: boolean): void {
    if (!this.host) return;
    if (hidden) {
      this.host.setAttribute('data-captured', 'true');
    } else {
      this.host.removeAttribute('data-captured');
    }
  }

  private clearCursor(): void {
    this.cursorEl?.classList.remove('visible');
    this.highlightEl?.classList.remove('visible');
  }

  private isElementVisibleInViewport(el: Element): DOMRect | null {
    const rect = el.getBoundingClientRect();
    if (rect.width < 12 || rect.height < 12) return null;
    if (rect.bottom < 0 || rect.top > window.innerHeight) return null;
    if (rect.right < 0 || rect.left > window.innerWidth) return null;
    const style = window.getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0') {
      return null;
    }
    return rect;
  }

  private findTargetRect(selectorList: string[]): DOMRect | null {
    for (const selector of selectorList) {
      const nodes = document.querySelectorAll(selector);
      for (const node of nodes) {
        if (node.id === HOST_ID) continue;
        const rect = this.isElementVisibleInViewport(node);
        if (rect) return rect;
      }
    }
    return null;
  }

  private moveCursorTo(target: Point2D, rect: DOMRect | null): void {
    this.ensureMounted();
    if (!this.cursorEl || !this.highlightEl) return;

    if (rect) {
      this.highlightEl.style.left = `${Math.max(4, rect.left - 3)}px`;
      this.highlightEl.style.top = `${Math.max(4, rect.top - 3)}px`;
      this.highlightEl.style.width = `${rect.width + 6}px`;
      this.highlightEl.style.height = `${rect.height + 6}px`;
      this.highlightEl.classList.add('visible');
    } else {
      this.highlightEl.classList.remove('visible');
    }

    this.cursorEl.classList.add('visible');
    this.motionHandle?.cancel();
    this.motionHandle = animateCursorBezier(this.cursorPos, target, {
      durationMs: 420,
      onUpdate: (pos) => {
        this.cursorPos = pos;
        if (this.cursorEl) {
          this.cursorEl.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0)`;
        }
      }
    });
  }

  private triggerRipple(): void {
    if (!this.rippleEl) return;
    this.rippleEl.classList.remove('ping');
    void this.rippleEl.offsetWidth;
    this.rippleEl.classList.add('ping');
  }

  handleDemoStep(payload: CursorDemoStepPayload): void {
    this.ensureMounted();
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;

    if (payload.action === 'clear') {
      this.clearCursor();
      return;
    }

    if (payload.action === 'click_ripple') {
      this.cursorEl?.classList.add('visible');
      this.triggerRipple();
      return;
    }

    if (payload.action === 'move_to_input') {
      const rect = this.findTargetRect([
        'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([disabled])',
        'textarea:not([disabled])',
        '[contenteditable="true"]'
      ]);
      const target: Point2D = rect
        ? { x: rect.left + Math.min(rect.width * 0.5, 140), y: rect.top + rect.height * 0.5 }
        : { x: vw * 0.42, y: vh * 0.32 };
      this.moveCursorTo(target, rect);
      return;
    }

    if (payload.action === 'highlight_action') {
      const rect = this.findTargetRect([
        'button:not([disabled])',
        '[role="button"]',
        'a[href]'
      ]);
      const target: Point2D = rect
        ? { x: rect.left + rect.width * 0.55, y: rect.top + rect.height * 0.55 }
        : { x: vw * 0.58, y: vh * 0.46 };
      this.moveCursorTo(target, rect);
    }
  }
}

const globalFlags = window as unknown as Record<string, boolean>;
if (!globalFlags.__GEMINI_CHROME_VISUAL_INDICATOR_READY__) {
  globalFlags.__GEMINI_CHROME_VISUAL_INDICATOR_READY__ = true;
  const controller = new VisualIndicatorController();
  const workflowRecorder = new WorkflowDomRecorder((step: RecordedWorkflowStep) => {
    chrome.runtime
      .sendMessage({
        type: 'WORKFLOW_RECORD_STEP_CAPTURED',
        step
      })
      .catch(() => {});
  });

  chrome.runtime.onMessage.addListener((message: ExtensionRuntimeMessage) => {
    if (!message || typeof message !== 'object') return;
    switch (message.type) {
      case 'VISUAL_INDICATOR_START':
        controller.start(message.statusText);
        break;
      case 'VISUAL_INDICATOR_STOP':
        controller.stop();
        break;
      case 'VISUAL_INDICATOR_STATE':
        controller.updateState(message.phase, message.statusText);
        break;
      case 'CURSOR_DEMO_STEP':
        controller.handleDemoStep(message.payload);
        break;
      case 'VISUAL_CAPTURE_HIDE':
        controller.setCaptured(true);
        break;
      case 'VISUAL_CAPTURE_RESTORE':
        controller.setCaptured(false);
        break;
      case 'WORKFLOW_RECORD_START':
        workflowRecorder.start();
        controller.start(tContent('recording'));
        break;
      case 'WORKFLOW_RECORD_STOP':
        workflowRecorder.stop();
        controller.stop();
        break;
      case 'USER_STOP_AGENT':
        workflowRecorder.stop();
        controller.stop();
        break;
      default:
        break;
    }
  });
}
