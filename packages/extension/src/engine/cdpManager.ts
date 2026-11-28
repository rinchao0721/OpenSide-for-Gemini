import type {
  ConsoleLogEntry,
  NetworkRequestEntry,
  ToolErrorCode
} from '@gemini-chrome/shared';
import { parseKeyCombination } from './keyMapping';
import {
  SENSITIVE_AUTOCOMPLETE_RE,
  SENSITIVE_KEYWORD_RE
} from './sensitiveField';

export const CDP_PROTOCOL_VERSION = '1.3';
export const CDP_IDLE_DETACH_MS = 20_000;
export const CAPTURE_VISIBLE_TAB_MIN_INTERVAL_MS = 500;
const CAPTURE_QUOTA_ERROR_RE = /MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND|quota|exceed/i;
const MAX_RING_BUFFER_SIZE = 300;
const SENSITIVE_MASK_ATTR = 'data-gemini-sensitive-mask';
const SENSITIVE_MASK_COLOR = '#747775';

export class EngineError extends Error {
  readonly code: ToolErrorCode;

  constructor(code: ToolErrorCode, message: string) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
  }
}

export interface Point2D {
  x: number;
  y: number;
}

export interface ScreenshotOptions {
  format?: 'png' | 'jpeg';
  quality?: number;
  redactSensitiveFields?: boolean;
  clip?: {
    x: number;
    y: number;
    width: number;
    height: number;
    scale?: number;
  };
}

export interface ScreenshotCaptureResult {
  imageBase64: string;
  imageMimeType: 'image/png' | 'image/jpeg';
  url: string;
}

interface CdpFrameTreeResult {
  frameTree?: {
    frame?: {
      url?: string;
    };
  };
}

interface CdpDomNode {
  nodeId: number;
  nodeName?: string;
  attributes?: string[];
  children?: CdpDomNode[];
  shadowRoots?: CdpDomNode[];
}

function pushRingBuffer<T>(buffer: T[], item: T): void {
  buffer.push(item);
  if (buffer.length > MAX_RING_BUFFER_SIZE) {
    buffer.splice(0, buffer.length - MAX_RING_BUFFER_SIZE);
  }
}

function formatRemoteObject(obj: Record<string, unknown>): string {
  if ('value' in obj && obj.value !== undefined) {
    if (typeof obj.value === 'string') return obj.value;
    try {
      return JSON.stringify(obj.value);
    } catch {
      return String(obj.value);
    }
  }
  if (typeof obj.description === 'string') return obj.description;
  if (typeof obj.type === 'string') return `[${obj.type}]`;
  return '';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractBase64FromDataUrl(dataUrl: string): string {
  const commaIdx = dataUrl.indexOf(',');
  return commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
}

function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function getViewportMetrics(
  tabId: number
): Promise<{ dpr: number; viewportWidth: number; viewportHeight: number }> {
  if (typeof chrome === 'undefined' || !chrome.scripting?.executeScript) {
    return { dpr: 1, viewportWidth: 0, viewportHeight: 0 };
  }
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => ({
        dpr: window.devicePixelRatio || 1,
        viewportWidth: window.innerWidth || document.documentElement?.clientWidth || 0,
        viewportHeight: window.innerHeight || document.documentElement?.clientHeight || 0
      })
    });
    const metrics = results?.[0]?.result as
      | { dpr?: number; viewportWidth?: number; viewportHeight?: number }
      | undefined;
    return {
      dpr: typeof metrics?.dpr === 'number' && metrics.dpr > 0 ? metrics.dpr : 1,
      viewportWidth:
        typeof metrics?.viewportWidth === 'number' && metrics.viewportWidth > 0
          ? metrics.viewportWidth
          : 0,
      viewportHeight:
        typeof metrics?.viewportHeight === 'number' && metrics.viewportHeight > 0
          ? metrics.viewportHeight
          : 0
    };
  } catch {
    return { dpr: 1, viewportWidth: 0, viewportHeight: 0 };
  }
}

async function cropAndScaleDataUrl(
  dataUrl: string,
  clip: NonNullable<ScreenshotOptions['clip']>,
  metrics: { dpr: number; viewportWidth: number; viewportHeight: number },
  format: 'png' | 'jpeg',
  quality?: number
): Promise<string> {
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') {
    throw new Error('当前环境不支持 OffscreenCanvas 区域裁剪');
  }
  const srcMime = dataUrl.startsWith('data:image/jpeg') ? 'image/jpeg' : 'image/png';
  const bytes = base64ToUint8Array(extractBase64FromDataUrl(dataUrl));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: srcMime }));
  try {
    const scaleX = metrics.viewportWidth > 0 ? bitmap.width / metrics.viewportWidth : metrics.dpr;
    const scaleY =
      metrics.viewportHeight > 0 ? bitmap.height / metrics.viewportHeight : metrics.dpr;

    const sx = Math.min(Math.max(0, Math.round(clip.x * scaleX)), Math.max(0, bitmap.width - 1));
    const sy = Math.min(Math.max(0, Math.round(clip.y * scaleY)), Math.max(0, bitmap.height - 1));
    const sw = Math.max(1, Math.min(bitmap.width - sx, Math.round(clip.width * scaleX)));
    const sh = Math.max(1, Math.min(bitmap.height - sy, Math.round(clip.height * scaleY)));

    const outScale = typeof clip.scale === 'number' && clip.scale > 0 ? clip.scale : 1;
    const targetWidth = Math.max(1, Math.round(clip.width * outScale));
    const targetHeight = Math.max(1, Math.round(clip.height * outScale));

    const canvas = new OffscreenCanvas(targetWidth, targetHeight);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('无法获取 OffscreenCanvas 2D 上下文');
    }
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, targetWidth, targetHeight);

    const outMime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
    const blobOptions: ImageEncodeOptions =
      format === 'jpeg'
        ? {
            type: outMime,
            quality: typeof quality === 'number' ? Math.min(1, Math.max(0, quality / 100)) : 0.8
          }
        : { type: outMime };
    const outBlob = await canvas.convertToBlob(blobOptions);
    return arrayBufferToBase64(await outBlob.arrayBuffer());
  } finally {
    bitmap.close();
  }
}

// 注入与移除遮罩在页面隔离 world 执行，不可闭包引用模块外变量
function injectSensitiveMasksInPage(
  maskAttr: string,
  maskColor: string,
  keywordSource: string,
  autocompleteSource: string
): void {
  const host = document.documentElement ?? document.body;
  if (!host) return;

  document.querySelectorAll(`[${maskAttr}]`).forEach((node) => node.remove());

  const kwRe = new RegExp(keywordSource, 'i');
  const acRe = new RegExp(autocompleteSource, 'i');
  const candidates = document.querySelectorAll(
    'input, textarea, select, [contenteditable="true"]'
  );

  for (const el of candidates) {
    const inputType = (el.getAttribute('type') ?? '').toLowerCase();
    if (inputType === 'hidden') continue;

    const autocomplete = (el.getAttribute('autocomplete') ?? '').toLowerCase();
    const hints = [
      el.getAttribute('name') ?? '',
      el.getAttribute('id') ?? '',
      el.getAttribute('aria-label') ?? '',
      el.getAttribute('placeholder') ?? '',
      el.getAttribute('data-testid') ?? ''
    ].join(' ');

    const isSensitive =
      inputType === 'password' ||
      (Boolean(autocomplete) && acRe.test(autocomplete)) ||
      kwRe.test(hints);
    if (!isSensitive) continue;

    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;

    const mask = document.createElement('div');
    mask.setAttribute(maskAttr, '1');
    mask.style.position = 'fixed';
    mask.style.top = `${rect.top}px`;
    mask.style.left = `${rect.left}px`;
    mask.style.width = `${rect.width}px`;
    mask.style.height = `${rect.height}px`;
    mask.style.backgroundColor = maskColor;
    mask.style.zIndex = '2147483647';
    mask.style.pointerEvents = 'none';
    host.appendChild(mask);
  }
}

function removeSensitiveMasksInPage(maskAttr: string): void {
  document.querySelectorAll(`[${maskAttr}]`).forEach((node) => node.remove());
}

export class CdpManager {
  private attachedTabs = new Set<number>();
  private tabLocks = new Map<number, Promise<unknown>>();
  private consoleBuffers = new Map<number, ConsoleLogEntry[]>();
  private networkBuffers = new Map<number, NetworkRequestEntry[]>();
  private idleTimers = new Map<number, ReturnType<typeof setTimeout>>();
  private activeCommandCounts = new Map<number, number>();
  // 已开启控制台或网络追踪的标签不做空闲断开，避免丢失后续事件并保持追踪状态一致
  private trackingTabs = new Set<number>();
  private lastCaptureVisibleTabAt: number | null = null;
  private captureThrottleLock: Promise<void> = Promise.resolve();
  private listenersReady = false;

  init(): void {
    if (this.listenersReady || typeof chrome === 'undefined') return;
    this.listenersReady = true;

    chrome.debugger?.onEvent?.addListener((source, method, params) => {
      const tabId = source.tabId;
      if (typeof tabId !== 'number') return;
      this.handleDebuggerEvent(tabId, method, (params ?? {}) as Record<string, unknown>);
    });

    chrome.debugger?.onDetach?.addListener((source) => {
      if (typeof source.tabId === 'number') {
        this.attachedTabs.delete(source.tabId);
        this.clearIdleTimer(source.tabId);
        this.trackingTabs.delete(source.tabId);
      }
    });

    chrome.tabs?.onRemoved?.addListener((tabId) => {
      this.cleanupTab(tabId);
    });
  }

  cleanupTab(tabId: number): void {
    this.clearIdleTimer(tabId);
    this.attachedTabs.delete(tabId);
    this.consoleBuffers.delete(tabId);
    this.networkBuffers.delete(tabId);
    this.tabLocks.delete(tabId);
    this.activeCommandCounts.delete(tabId);
    this.trackingTabs.delete(tabId);
  }

  private clearIdleTimer(tabId: number): void {
    const timer = this.idleTimers.get(tabId);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.idleTimers.delete(tabId);
    }
  }

  private scheduleIdleDetach(tabId: number): void {
    this.clearIdleTimer(tabId);
    if (!this.attachedTabs.has(tabId)) return;
    if (this.trackingTabs.has(tabId)) return;
    if ((this.activeCommandCounts.get(tabId) ?? 0) > 0) return;

    const timer = setTimeout(() => {
      this.idleTimers.delete(tabId);
      if ((this.activeCommandCounts.get(tabId) ?? 0) > 0) return;
      if (this.trackingTabs.has(tabId)) return;
      void this.detach(tabId);
    }, CDP_IDLE_DETACH_MS);
    this.idleTimers.set(tabId, timer);
  }

  private async withCdpActivity<T>(tabId: number, fn: () => Promise<T>): Promise<T> {
    this.clearIdleTimer(tabId);
    const prevCount = this.activeCommandCounts.get(tabId) ?? 0;
    this.activeCommandCounts.set(tabId, prevCount + 1);
    try {
      await this.attach(tabId);
      return await fn();
    } finally {
      const current = (this.activeCommandCounts.get(tabId) ?? 1) - 1;
      if (current <= 0) {
        this.activeCommandCounts.delete(tabId);
        this.scheduleIdleDetach(tabId);
      } else {
        this.activeCommandCounts.set(tabId, current);
      }
    }
  }

  getAttachedTabIds(): number[] {
    return Array.from(this.attachedTabs);
  }

  isAttached(tabId: number): boolean {
    return this.attachedTabs.has(tabId);
  }

  private withTabLock<T>(tabId: number, fn: () => Promise<T>): Promise<T> {
    const prev = this.tabLocks.get(tabId) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const settled = next.then(
      () => undefined,
      () => undefined
    );
    this.tabLocks.set(tabId, settled);
    return next;
  }

  private ensureBuffers(tabId: number): void {
    if (!this.consoleBuffers.has(tabId)) {
      this.consoleBuffers.set(tabId, []);
    }
    if (!this.networkBuffers.has(tabId)) {
      this.networkBuffers.set(tabId, []);
    }
  }

  private handleDebuggerEvent(
    tabId: number,
    method: string,
    params: Record<string, unknown>
  ): void {
    this.ensureBuffers(tabId);

    if (method === 'Runtime.consoleAPICalled') {
      const type = String(params.type ?? 'log');
      const level: ConsoleLogEntry['level'] =
        type === 'warning'
          ? 'warn'
          : type === 'error' || type === 'info' || type === 'debug' || type === 'warn'
            ? type
            : 'log';
      const args = Array.isArray(params.args) ? params.args : [];
      const text = args
        .map((arg) => formatRemoteObject((arg ?? {}) as Record<string, unknown>))
        .filter(Boolean)
        .join(' ');
      const stack = params.stackTrace as
        | { callFrames?: Array<{ url?: string; lineNumber?: number }> }
        | undefined;
      const topFrame = stack?.callFrames?.[0];

      pushRingBuffer(this.consoleBuffers.get(tabId)!, {
        timestamp: Date.now(),
        level,
        text,
        url: topFrame?.url,
        lineNumber: topFrame?.lineNumber
      });
      return;
    }

    if (method === 'Runtime.exceptionThrown') {
      const details = (params.exceptionDetails ?? {}) as {
        text?: string;
        url?: string;
        lineNumber?: number;
        exception?: Record<string, unknown>;
      };
      const exText = details.exception
        ? formatRemoteObject(details.exception)
        : details.text ?? 'Uncaught exception';
      pushRingBuffer(this.consoleBuffers.get(tabId)!, {
        timestamp: Date.now(),
        level: 'exception',
        text: exText,
        url: details.url,
        lineNumber: details.lineNumber
      });
      return;
    }

    if (method === 'Network.requestWillBeSent') {
      const requestId = String(params.requestId ?? '');
      const req = (params.request ?? {}) as { url?: string; method?: string };
      const buf = this.networkBuffers.get(tabId)!;
      pushRingBuffer(buf, {
        requestId,
        url: req.url ?? '',
        method: req.method ?? 'GET',
        resourceType: typeof params.type === 'string' ? params.type : undefined,
        timestamp: Date.now()
      });
      return;
    }

    if (method === 'Network.responseReceived') {
      const requestId = String(params.requestId ?? '');
      const resp = (params.response ?? {}) as { status?: number; statusText?: string; url?: string };
      const buf = this.networkBuffers.get(tabId)!;
      const existing = buf.find((item) => item.requestId === requestId);
      if (existing) {
        existing.status = resp.status;
        existing.statusText = resp.statusText;
        if (typeof params.type === 'string') {
          existing.resourceType = params.type;
        }
      } else {
        pushRingBuffer(buf, {
          requestId,
          url: resp.url ?? '',
          method: 'GET',
          resourceType: typeof params.type === 'string' ? params.type : undefined,
          status: resp.status,
          statusText: resp.statusText,
          timestamp: Date.now()
        });
      }
      return;
    }

    if (method === 'Network.loadingFailed') {
      const requestId = String(params.requestId ?? '');
      const buf = this.networkBuffers.get(tabId)!;
      const existing = buf.find((item) => item.requestId === requestId);
      if (existing) {
        existing.failed = true;
        existing.errorText = typeof params.errorText === 'string' ? params.errorText : 'Failed';
      }
      return;
    }

    // 自动响应阻塞的 JS 弹窗，避免 CDP 会话挂死
    if (method === 'Page.javascriptDialogOpening') {
      void this.sendCommand(tabId, 'Page.handleJavaScriptDialog', {
        accept: true,
        promptText: ''
      }).catch(() => {});
    }
  }

  async attach(tabId: number, options?: { keepAlive?: boolean }): Promise<void> {
    this.init();
    if (options?.keepAlive) {
      this.trackingTabs.add(tabId);
      this.clearIdleTimer(tabId);
    }
    await this.withTabLock(tabId, async () => {
      if (this.attachedTabs.has(tabId)) return;
      if (typeof chrome === 'undefined' || !chrome.debugger?.attach) {
        throw new EngineError('CDP_ATTACH_FAILED', '当前运行环境不支持 chrome.debugger');
      }

      try {
        await chrome.debugger.attach({ tabId }, CDP_PROTOCOL_VERSION);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.includes('Already attached')) {
          throw new EngineError('CDP_ATTACH_FAILED', `CDP 附加失败: ${msg}`);
        }
      }

      this.attachedTabs.add(tabId);
      this.ensureBuffers(tabId);

      await Promise.all([
        this.rawSendCommand(tabId, 'Page.enable'),
        this.rawSendCommand(tabId, 'Runtime.enable'),
        this.rawSendCommand(tabId, 'Network.enable'),
        this.rawSendCommand(tabId, 'DOM.enable')
      ]).catch((err) => {
        this.attachedTabs.delete(tabId);
        throw new EngineError(
          'CDP_ATTACH_FAILED',
          `启用 CDP 域失败: ${err instanceof Error ? err.message : String(err)}`
        );
      });
    });

    this.scheduleIdleDetach(tabId);
  }

  async detach(tabId: number): Promise<void> {
    return this.withTabLock(tabId, async () => {
      this.clearIdleTimer(tabId);
      this.trackingTabs.delete(tabId);
      if (!this.attachedTabs.has(tabId)) return;
      this.attachedTabs.delete(tabId);
      if (typeof chrome !== 'undefined' && chrome.debugger?.detach) {
        await chrome.debugger.detach({ tabId }).catch(() => {});
      }
    });
  }

  async detachAll(): Promise<void> {
    const ids = Array.from(this.attachedTabs);
    await Promise.all(ids.map((id) => this.detach(id)));
  }

  private async rawSendCommand<T = Record<string, unknown>>(
    tabId: number,
    method: string,
    params?: Record<string, unknown>
  ): Promise<T> {
    if (typeof chrome === 'undefined' || !chrome.debugger?.sendCommand) {
      throw new EngineError('CDP_COMMAND_FAILED', 'chrome.debugger.sendCommand 不可用');
    }
    try {
      const result = await chrome.debugger.sendCommand({ tabId }, method, params);
      return (result ?? {}) as T;
    } catch (err) {
      throw new EngineError(
        'CDP_COMMAND_FAILED',
        `CDP 命令 ${method} 失败: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  async sendCommand<T = Record<string, unknown>>(
    tabId: number,
    method: string,
    params?: Record<string, unknown>
  ): Promise<T> {
    return this.withCdpActivity(tabId, () => this.rawSendCommand<T>(tabId, method, params));
  }

  private createSafeMatcher(pattern?: string): ((text: string) => boolean) | null {
    if (!pattern) return null;
    try {
      const regex = new RegExp(pattern, 'i');
      return (text: string) => regex.test(text);
    } catch {
      // 非法正则时降级为大小写不敏感子串匹配，避免过滤崩溃
      const needle = pattern.toLowerCase();
      return (text: string) => text.toLowerCase().includes(needle);
    }
  }

  getConsoleMessages(
    tabId: number,
    options?: { level?: string; pattern?: string; clear?: boolean }
  ): ConsoleLogEntry[] {
    const entries = [...(this.consoleBuffers.get(tabId) ?? [])];
    if (options?.clear) {
      this.consoleBuffers.set(tabId, []);
    }

    const levelFilter = options?.level?.toLowerCase();
    const matcher = this.createSafeMatcher(options?.pattern);

    return entries.filter((entry) => {
      if (levelFilter && levelFilter !== 'all' && entry.level !== levelFilter) {
        return false;
      }
      if (
        matcher &&
        !matcher(entry.text) &&
        !(entry.url && matcher(entry.url))
      ) {
        return false;
      }
      return true;
    });
  }

  getNetworkRequests(
    tabId: number,
    options?: { urlPattern?: string; failedOnly?: boolean; clear?: boolean }
  ): NetworkRequestEntry[] {
    const entries = [...(this.networkBuffers.get(tabId) ?? [])];
    if (options?.clear) {
      this.networkBuffers.set(tabId, []);
    }

    const matcher = this.createSafeMatcher(options?.urlPattern);

    return entries.filter((entry) => {
      if (options?.failedOnly && !entry.failed && (!entry.status || entry.status < 400)) {
        return false;
      }
      if (matcher && !matcher(entry.url)) {
        return false;
      }
      return true;
    });
  }

  private async runThrottledCaptureVisibleTab(
    windowId: number | undefined,
    captureOptions: chrome.tabs.CaptureVisibleTabOptions
  ): Promise<string> {
    const executeCapture = async (): Promise<string> => {
      if (typeof chrome === 'undefined' || !chrome.tabs?.captureVisibleTab) {
        throw new Error('chrome.tabs.captureVisibleTab 不可用');
      }

      const invoke = async (): Promise<string> => {
        if (this.lastCaptureVisibleTabAt !== null) {
          const elapsed = Date.now() - this.lastCaptureVisibleTabAt;
          if (elapsed < CAPTURE_VISIBLE_TAB_MIN_INTERVAL_MS) {
            await sleep(CAPTURE_VISIBLE_TAB_MIN_INTERVAL_MS - elapsed);
          }
        }
        this.lastCaptureVisibleTabAt = Date.now();
        if (typeof windowId === 'number') {
          return chrome.tabs.captureVisibleTab(windowId, captureOptions);
        }
        return chrome.tabs.captureVisibleTab(captureOptions);
      };

      try {
        return await invoke();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!CAPTURE_QUOTA_ERROR_RE.test(msg)) {
          throw err;
        }
        // 触发 Chrome 每秒 2 次截屏配额限制时等待一个间隔后重试一次
        await sleep(CAPTURE_VISIBLE_TAB_MIN_INTERVAL_MS);
        return invoke();
      }
    };

    const run = this.captureThrottleLock.then(executeCapture, executeCapture);
    this.captureThrottleLock = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private async captureViaVisibleTab(
    tabId: number,
    options: ScreenshotOptions,
    initialTab: chrome.tabs.Tab | null
  ): Promise<ScreenshotCaptureResult> {
    const beforeUrl = initialTab?.url ?? '';
    const format = options.format ?? 'png';
    const captureFormat = options.clip ? 'png' : format;
    const captureOpts: chrome.tabs.CaptureVisibleTabOptions = { format: captureFormat };
    if (captureFormat === 'jpeg' && typeof options.quality === 'number') {
      captureOpts.quality = options.quality;
    }

    const dataUrl = await this.runThrottledCaptureVisibleTab(initialTab?.windowId, captureOpts);

    let afterUrl = '';
    if (typeof chrome !== 'undefined' && chrome.tabs?.get) {
      const afterTab = await chrome.tabs.get(tabId).catch(() => null);
      afterUrl = afterTab?.url ?? '';
    }
    if (beforeUrl && afterUrl && beforeUrl !== afterUrl) {
      throw new EngineError(
        'NAVIGATION_RACE',
        `截图期间页面发生跳转（${beforeUrl} -> ${afterUrl}）`
      );
    }

    const imageBase64 = options.clip
      ? await cropAndScaleDataUrl(
          dataUrl,
          options.clip,
          await getViewportMetrics(tabId),
          format,
          options.quality
        )
      : extractBase64FromDataUrl(dataUrl);

    return {
      imageBase64,
      imageMimeType: format === 'jpeg' ? 'image/jpeg' : 'image/png',
      url: afterUrl || beforeUrl
    };
  }

  private async captureViaCdp(
    tabId: number,
    options: ScreenshotOptions
  ): Promise<ScreenshotCaptureResult> {
    return this.withCdpActivity(tabId, async () => {
      const beforeTree = await this.rawSendCommand<CdpFrameTreeResult>(
        tabId,
        'Page.getFrameTree'
      );
      const beforeUrl = beforeTree.frameTree?.frame?.url ?? '';

      const format = options.format ?? 'png';
      const captureParams: Record<string, unknown> = { format };
      if (format === 'jpeg' && typeof options.quality === 'number') {
        captureParams.quality = options.quality;
      }
      if (options.clip) {
        captureParams.clip = {
          x: options.clip.x,
          y: options.clip.y,
          width: options.clip.width,
          height: options.clip.height,
          scale: options.clip.scale ?? 1
        };
      }

      const shot = await this.rawSendCommand<{ data?: string }>(
        tabId,
        'Page.captureScreenshot',
        captureParams
      );

      const afterTree = await this.rawSendCommand<CdpFrameTreeResult>(
        tabId,
        'Page.getFrameTree'
      );
      const afterUrl = afterTree.frameTree?.frame?.url ?? '';

      if (beforeUrl && afterUrl && beforeUrl !== afterUrl) {
        throw new EngineError(
          'NAVIGATION_RACE',
          `截图期间页面发生跳转（${beforeUrl} -> ${afterUrl}）`
        );
      }

      return {
        imageBase64: shot.data ?? '',
        imageMimeType: format === 'jpeg' ? 'image/jpeg' : 'image/png',
        url: afterUrl || beforeUrl
      };
    });
  }

  async captureScreenshot(
    tabId: number,
    options: ScreenshotOptions = {}
  ): Promise<ScreenshotCaptureResult> {
    // 截图前先隐藏页面蓝色视觉指示器，避免遮挡或污染视觉上下文
    await chrome.tabs
      ?.sendMessage?.(tabId, { type: 'VISUAL_CAPTURE_HIDE', tabId })
      .catch(() => {});

    const shouldRedact = Boolean(options.redactSensitiveFields);
    if (shouldRedact && typeof chrome !== 'undefined' && chrome.scripting?.executeScript) {
      await chrome.scripting
        .executeScript({
          target: { tabId, allFrames: true },
          func: injectSensitiveMasksInPage,
          args: [
            SENSITIVE_MASK_ATTR,
            SENSITIVE_MASK_COLOR,
            SENSITIVE_KEYWORD_RE.source,
            SENSITIVE_AUTOCOMPLETE_RE.source
          ]
        })
        .catch(() => {});
    }

    let initialTab: chrome.tabs.Tab | null = null;
    if (typeof chrome !== 'undefined' && chrome.tabs?.get) {
      initialTab = await chrome.tabs.get(tabId).catch(() => null);
      if (initialTab && !initialTab.active && chrome.tabs?.update) {
        await chrome.tabs.update(tabId, { active: true }).catch(() => {});
      }
    }

    await sleep(32);

    try {
      try {
        return await this.captureViaVisibleTab(tabId, options, initialTab);
      } catch (err) {
        if (err instanceof EngineError && err.code === 'NAVIGATION_RACE') {
          throw err;
        }
        return await this.captureViaCdp(tabId, options);
      }
    } finally {
      if (shouldRedact && typeof chrome !== 'undefined' && chrome.scripting?.executeScript) {
        await chrome.scripting
          .executeScript({
            target: { tabId, allFrames: true },
            func: removeSensitiveMasksInPage,
            args: [SENSITIVE_MASK_ATTR]
          })
          .catch(() => {});
      }
      await chrome.tabs
        ?.sendMessage?.(tabId, { type: 'VISUAL_CAPTURE_RESTORE', tabId })
        .catch(() => {});
    }
  }

  async dispatchMouseAction(
    tabId: number,
    action:
      | 'left_click'
      | 'right_click'
      | 'double_click'
      | 'triple_click'
      | 'hover'
      | 'left_click_drag',
    point: Point2D,
    endPoint?: Point2D
  ): Promise<void> {
    return this.withCdpActivity(tabId, async () => {
      const x = Math.round(point.x);
      const y = Math.round(point.y);

      await this.rawSendCommand(tabId, 'Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x,
        y
      });

      if (action === 'hover') {
        return;
      }

      if (action === 'left_click_drag') {
        const target = endPoint ?? point;
        const tx = Math.round(target.x);
        const ty = Math.round(target.y);
        await this.rawSendCommand(tabId, 'Input.dispatchMouseEvent', {
          type: 'mousePressed',
          x,
          y,
          button: 'left',
          buttons: 1,
          clickCount: 1
        });
        const steps = 6;
        for (let i = 1; i <= steps; i++) {
          await this.rawSendCommand(tabId, 'Input.dispatchMouseEvent', {
            type: 'mouseMoved',
            x: Math.round(x + ((tx - x) * i) / steps),
            y: Math.round(y + ((ty - y) * i) / steps),
            button: 'left',
            buttons: 1
          });
        }
        await this.rawSendCommand(tabId, 'Input.dispatchMouseEvent', {
          type: 'mouseReleased',
          x: tx,
          y: ty,
          button: 'left',
          buttons: 0,
          clickCount: 1
        });
        return;
      }

      const button = action === 'right_click' ? 'right' : 'left';
      const buttons = action === 'right_click' ? 2 : 1;
      const clickCount =
        action === 'triple_click' ? 3 : action === 'double_click' ? 2 : 1;

      for (let count = 1; count <= clickCount; count++) {
        await this.rawSendCommand(tabId, 'Input.dispatchMouseEvent', {
          type: 'mousePressed',
          x,
          y,
          button,
          buttons,
          clickCount: count
        });
        await this.rawSendCommand(tabId, 'Input.dispatchMouseEvent', {
          type: 'mouseReleased',
          x,
          y,
          button,
          buttons: 0,
          clickCount: count
        });
      }
    });
  }

  async dispatchScroll(
    tabId: number,
    x: number,
    y: number,
    deltaX: number,
    deltaY: number
  ): Promise<void> {
    await this.sendCommand(tabId, 'Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x: Math.round(x),
      y: Math.round(y),
      deltaX,
      deltaY
    });
  }

  async scrollIntoViewAndGetPoint(tabId: number, refId: string): Promise<Point2D> {
    if (typeof chrome === 'undefined' || !chrome.scripting?.executeScript) {
      throw new EngineError('CDP_COMMAND_FAILED', 'chrome.scripting.executeScript 不可用');
    }

    const runLookup = async (): Promise<Point2D | null> => {
      const results = await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: (targetRef: string) => {
          const bridge = (
            window as unknown as {
              __geminiA11y?: { getElementPoint?: (id: string) => Point2D | null };
            }
          ).__geminiA11y;
          return bridge?.getElementPoint?.(targetRef) ?? null;
        },
        args: [refId]
      });
      const hit = results.find((r) => r.result !== null && r.result !== undefined);
      return (hit?.result as Point2D | null) ?? null;
    };

    let point = await runLookup().catch(() => null);
    if (!point) {
      await chrome.scripting
        .executeScript({
          target: { tabId, allFrames: true },
          files: ['content/accessibility-tree.js']
        })
        .catch(() => {});
      point = await runLookup().catch(() => null);
    }

    if (!point) {
      throw new EngineError('INVALID_INPUT', `未在页面中找到节点引用: ${refId}`);
    }
    return point;
  }

  async insertText(tabId: number, text: string): Promise<void> {
    await this.sendCommand(tabId, 'Input.insertText', { text });
  }

  async dispatchKeySequence(tabId: number, keyExpr: string): Promise<void> {
    const parsed = parseKeyCombination(keyExpr);
    if (!parsed.isValid) {
      throw new EngineError('INVALID_INPUT', `无效的键盘快捷键表达式: ${keyExpr}`);
    }

    return this.withCdpActivity(tabId, async () => {
      const basePayload: Record<string, unknown> = {
        key: parsed.key,
        code: parsed.code,
        windowsVirtualKeyCode: parsed.windowsVirtualKeyCode,
        nativeVirtualKeyCode: parsed.windowsVirtualKeyCode,
        modifiers: parsed.modifiers
      };

      await this.rawSendCommand(tabId, 'Input.dispatchKeyEvent', {
        ...basePayload,
        type: parsed.text ? 'keyDown' : 'rawKeyDown',
        ...(parsed.text ? { text: parsed.text, unmodifiedText: parsed.text } : {})
      });

      await this.rawSendCommand(tabId, 'Input.dispatchKeyEvent', {
        ...basePayload,
        type: 'keyUp'
      });
    });
  }

  async evaluateScript(
    tabId: number,
    expression: string
  ): Promise<{ value: unknown; exceptionText?: string }> {
    const res = await this.sendCommand<{
      result?: Record<string, unknown>;
      exceptionDetails?: {
        text?: string;
        exception?: Record<string, unknown>;
      };
    }>(tabId, 'Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true
    });

    if (res.exceptionDetails) {
      const detail = res.exceptionDetails.exception
        ? formatRemoteObject(res.exceptionDetails.exception)
        : res.exceptionDetails.text ?? '脚本执行异常';
      return { value: undefined, exceptionText: detail };
    }

    const r = res.result ?? {};
    if ('value' in r) {
      return { value: r.value };
    }
    return { value: formatRemoteObject(r) };
  }

  async setFileInputFiles(
    tabId: number,
    targetRefOrSelector: string,
    files: string[]
  ): Promise<void> {
    return this.withCdpActivity(tabId, async () => {
      const markerValue = `gemini-upload-${Date.now().toString(36)}`;
      const isRef = targetRefOrSelector.startsWith('ref_');

      // 先在目标元素上打临时标记属性，确保支持 ref_x 与 Shadow DOM 定位
      if (typeof chrome !== 'undefined' && chrome.scripting?.executeScript) {
        const results = await chrome.scripting.executeScript({
          target: { tabId, allFrames: true },
          func: (target: string, useRef: boolean, marker: string) => {
            let el: Element | null = null;
            if (useRef) {
              const bridge = (
                window as unknown as {
                  __geminiA11y?: { resolveRef?: (id: string) => Element | null };
                }
              ).__geminiA11y;
              el = bridge?.resolveRef?.(target) ?? null;
            } else {
              el = document.querySelector(target);
            }
            if (!el) return false;
            el.setAttribute('data-gemini-file-target', marker);
            return true;
          },
          args: [targetRefOrSelector, isRef, markerValue]
        });
        if (!results.some((r) => r.result === true)) {
          throw new EngineError(
            'INVALID_INPUT',
            `未找到目标文件上传控件: ${targetRefOrSelector}`
          );
        }
      }

      try {
        const docRes = await this.rawSendCommand<{ root?: CdpDomNode }>(
          tabId,
          'DOM.getDocument',
          { depth: -1, pierce: true }
        );
        const nodeId = this.findNodeIdByAttribute(
          docRes.root,
          'data-gemini-file-target',
          markerValue
        );
        if (!nodeId) {
          throw new EngineError('CDP_COMMAND_FAILED', '无法通过 CDP 定位文件输入框节点');
        }
        await this.rawSendCommand(tabId, 'DOM.setFileInputFiles', {
          nodeId,
          files
        });
      } finally {
        await chrome.scripting
          ?.executeScript?.({
            target: { tabId, allFrames: true },
            func: (marker: string) => {
              const el = document.querySelector(`[data-gemini-file-target="${marker}"]`);
              el?.removeAttribute('data-gemini-file-target');
            },
            args: [markerValue]
          })
          .catch(() => {});
      }
    });
  }

  private findNodeIdByAttribute(
    node: CdpDomNode | undefined,
    attrName: string,
    attrValue: string
  ): number | null {
    if (!node) return null;
    if (Array.isArray(node.attributes)) {
      for (let i = 0; i < node.attributes.length; i += 2) {
        if (node.attributes[i] === attrName && node.attributes[i + 1] === attrValue) {
          return node.nodeId;
        }
      }
    }
    for (const shadow of node.shadowRoots ?? []) {
      const hit = this.findNodeIdByAttribute(shadow, attrName, attrValue);
      if (hit) return hit;
    }
    for (const child of node.children ?? []) {
      const hit = this.findNodeIdByAttribute(child, attrName, attrValue);
      if (hit) return hit;
    }
    return null;
  }
}

export const cdpManager = new CdpManager();
