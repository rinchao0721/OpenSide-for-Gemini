import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CAPTURE_VISIBLE_TAB_MIN_INTERVAL_MS,
  CDP_IDLE_DETACH_MS,
  CdpManager
} from '../cdpManager';
import { isSensitiveFieldAttributes } from '../sensitiveField';

describe('sensitiveField & cdpManager 截图脱敏', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('isSensitiveFieldAttributes', () => {
    it('识别密码框、敏感 autocomplete 与敏感关键词字段', () => {
      expect(
        isSensitiveFieldAttributes({ tagName: 'input', type: 'password' })
      ).toBe(true);
      expect(
        isSensitiveFieldAttributes({ tagName: 'input', autocomplete: 'one-time-code' })
      ).toBe(true);
      expect(
        isSensitiveFieldAttributes({ tagName: 'input', autocomplete: 'cc-number' })
      ).toBe(true);
      expect(
        isSensitiveFieldAttributes({ tagName: 'input', name: 'api_key_input' })
      ).toBe(true);
      expect(
        isSensitiveFieldAttributes({ tagName: 'textarea', placeholder: '请输入私钥或密钥' })
      ).toBe(true);
      expect(
        isSensitiveFieldAttributes({ tagName: 'input', ariaLabel: '银行卡 CVV' })
      ).toBe(true);
    });

    it('普通输入框与非表单元素返回 false', () => {
      expect(
        isSensitiveFieldAttributes({ tagName: 'input', type: 'text', name: 'username' })
      ).toBe(false);
      expect(
        isSensitiveFieldAttributes({ tagName: 'div', id: 'password-container' })
      ).toBe(false);
    });
  });

  describe('captureScreenshot 敏感遮罩生命周期', () => {
    function setupChromeMocks(captureShouldFail = false) {
      const callOrder: string[] = [];
      const executeScript = vi.fn().mockImplementation(async (opts: { args?: unknown[] }) => {
        const isInject = Array.isArray(opts.args) && opts.args.length > 1;
        callOrder.push(isInject ? 'inject_mask' : 'remove_mask');
        return [];
      });
      const sendCommand = vi
        .fn()
        .mockImplementation(async (_target: unknown, method: string) => {
          callOrder.push(method);
          if (method === 'Page.captureScreenshot') {
            if (captureShouldFail) {
              throw new Error('capture failed');
            }
            return { data: 'base64-shot' };
          }
          if (method === 'Page.getFrameTree') {
            return { frameTree: { frame: { url: 'https://example.com' } } };
          }
          return {};
        });

      vi.stubGlobal('chrome', {
        debugger: {
          attach: vi.fn().mockResolvedValue(undefined),
          detach: vi.fn().mockResolvedValue(undefined),
          sendCommand,
          onEvent: { addListener: vi.fn() },
          onDetach: { addListener: vi.fn() }
        },
        tabs: {
          sendMessage: vi.fn().mockResolvedValue(undefined)
        },
        scripting: {
          executeScript
        }
      });

      return { callOrder, executeScript, sendCommand };
    }

    it('开启脱敏时先注入遮罩再截图并在 finally 移除遮罩', async () => {
      const { callOrder, executeScript } = setupChromeMocks(false);
      const manager = new CdpManager();

      const res = await manager.captureScreenshot(10, {
        redactSensitiveFields: true
      });

      expect(res.imageBase64).toBe('base64-shot');
      expect(executeScript).toHaveBeenCalledTimes(2);
      expect(executeScript.mock.calls[0][0].target).toEqual({
        tabId: 10,
        allFrames: true
      });
      expect(executeScript.mock.calls[0][0].args[1]).toBe('#747775');

      const injectIdx = callOrder.indexOf('inject_mask');
      const captureIdx = callOrder.indexOf('Page.captureScreenshot');
      const removeIdx = callOrder.indexOf('remove_mask');
      expect(injectIdx).toBeGreaterThanOrEqual(0);
      expect(captureIdx).toBeGreaterThan(injectIdx);
      expect(removeIdx).toBeGreaterThan(captureIdx);
    });

    it('截图异常时 finally 仍会移除遮罩', async () => {
      const { callOrder, executeScript } = setupChromeMocks(true);
      const manager = new CdpManager();

      await expect(
        manager.captureScreenshot(10, { redactSensitiveFields: true })
      ).rejects.toThrow('capture failed');

      expect(executeScript).toHaveBeenCalledTimes(2);
      expect(callOrder[callOrder.length - 1]).toBe('remove_mask');
    });

    it('未开启脱敏时不注入遮罩', async () => {
      const { executeScript } = setupChromeMocks(false);
      const manager = new CdpManager();

      await manager.captureScreenshot(10, { redactSensitiveFields: false });
      expect(executeScript).not.toHaveBeenCalled();
    });
  });

  describe('captureVisibleTab 优先截屏、节流与 CDP 回退', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('优先使用 captureVisibleTab 截屏而不触发 chrome.debugger.attach，并在非激活标签时先激活', async () => {
      const attach = vi.fn().mockResolvedValue(undefined);
      const tabsUpdate = vi.fn().mockResolvedValue({});
      const captureVisibleTab = vi.fn().mockResolvedValue('data:image/png;base64,dmlzaWJsZQ==');
      const tabsGet = vi.fn().mockResolvedValue({
        id: 22,
        windowId: 7,
        active: false,
        url: 'https://example.com/page'
      });

      vi.stubGlobal('chrome', {
        debugger: {
          attach,
          detach: vi.fn().mockResolvedValue(undefined),
          sendCommand: vi.fn().mockResolvedValue({}),
          onEvent: { addListener: vi.fn() },
          onDetach: { addListener: vi.fn() }
        },
        tabs: {
          get: tabsGet,
          update: tabsUpdate,
          captureVisibleTab,
          sendMessage: vi.fn().mockResolvedValue(undefined)
        }
      });

      const manager = new CdpManager();
      const res = await manager.captureScreenshot(22, { format: 'png' });

      expect(attach).not.toHaveBeenCalled();
      expect(tabsUpdate).toHaveBeenCalledWith(22, { active: true });
      expect(captureVisibleTab).toHaveBeenCalledWith(7, { format: 'png' });
      expect(res).toEqual({
        imageBase64: 'dmlzaWJsZQ==',
        imageMimeType: 'image/png',
        url: 'https://example.com/page'
      });
    });

    it('支持 clip 区域截图并按 devicePixelRatio 与 scale 在 OffscreenCanvas 裁剪缩放', async () => {
      const drawImage = vi.fn();
      const closeBitmap = vi.fn();
      const convertToBlob = vi
        .fn()
        .mockResolvedValue(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }));

      vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({
        width: 1600,
        height: 1200,
        close: closeBitmap
      }));
      vi.stubGlobal(
        'OffscreenCanvas',
        class {
          width: number;
          height: number;
          constructor(w: number, h: number) {
            this.width = w;
            this.height = h;
          }
          getContext() {
            return { drawImage };
          }
          convertToBlob = convertToBlob;
        }
      );

      const executeScript = vi.fn().mockResolvedValue([
        { result: { dpr: 2, viewportWidth: 800, viewportHeight: 600 } }
      ]);

      vi.stubGlobal('chrome', {
        debugger: {
          attach: vi.fn(),
          detach: vi.fn(),
          sendCommand: vi.fn(),
          onEvent: { addListener: vi.fn() },
          onDetach: { addListener: vi.fn() }
        },
        tabs: {
          get: vi.fn().mockResolvedValue({
            id: 5,
            windowId: 1,
            active: true,
            url: 'https://example.com'
          }),
          captureVisibleTab: vi.fn().mockResolvedValue('data:image/png;base64,AQID'),
          sendMessage: vi.fn().mockResolvedValue(undefined)
        },
        scripting: { executeScript }
      });

      const manager = new CdpManager();
      const res = await manager.captureScreenshot(5, {
        format: 'jpeg',
        quality: 80,
        clip: { x: 10, y: 20, width: 100, height: 50, scale: 2 }
      });

      expect(drawImage).toHaveBeenCalledWith(
        expect.objectContaining({ width: 1600, height: 1200 }),
        20,
        40,
        200,
        100,
        0,
        0,
        200,
        100
      );
      expect(convertToBlob).toHaveBeenCalledWith({ type: 'image/jpeg', quality: 0.8 });
      expect(closeBitmap).toHaveBeenCalledTimes(1);
      expect(res.imageMimeType).toBe('image/jpeg');
      expect(res.imageBase64).toBe('AQID');
    });

    it('连续调用 captureVisibleTab 时按最小间隔节流', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(10_000));

      const callTimes: number[] = [];
      const captureVisibleTab = vi.fn().mockImplementation(async () => {
        callTimes.push(Date.now());
        return 'data:image/png;base64,b2s=';
      });

      vi.stubGlobal('chrome', {
        debugger: {
          attach: vi.fn(),
          detach: vi.fn(),
          sendCommand: vi.fn(),
          onEvent: { addListener: vi.fn() },
          onDetach: { addListener: vi.fn() }
        },
        tabs: {
          get: vi.fn().mockResolvedValue({ id: 1, windowId: 1, active: true, url: 'https://a.test' }),
          captureVisibleTab,
          sendMessage: vi.fn().mockResolvedValue(undefined)
        }
      });

      const manager = new CdpManager();

      const p1 = manager.captureScreenshot(1);
      await vi.advanceTimersByTimeAsync(32);
      await p1;

      const p2 = manager.captureScreenshot(1);
      await vi.advanceTimersByTimeAsync(32);
      expect(captureVisibleTab).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(CAPTURE_VISIBLE_TAB_MIN_INTERVAL_MS);
      await p2;

      expect(captureVisibleTab).toHaveBeenCalledTimes(2);
      expect(callTimes[1] - callTimes[0]).toBeGreaterThanOrEqual(
        CAPTURE_VISIBLE_TAB_MIN_INTERVAL_MS
      );
    });

    it('遇到 captureVisibleTab 配额错误时等待重试一次，仍失败则回退到 CDP 截屏', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(20_000));

      const attach = vi.fn().mockResolvedValue(undefined);
      const sendCommand = vi.fn().mockImplementation(async (_target: unknown, method: string) => {
        if (method === 'Page.getFrameTree') {
          return { frameTree: { frame: { url: 'https://fallback.test' } } };
        }
        if (method === 'Page.captureScreenshot') {
          return { data: 'Y2RwLWZhbGxiYWNr' };
        }
        return {};
      });
      const captureVisibleTab = vi
        .fn()
        .mockRejectedValue(new Error('MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND exceeded'));

      vi.stubGlobal('chrome', {
        debugger: {
          attach,
          detach: vi.fn().mockResolvedValue(undefined),
          sendCommand,
          onEvent: { addListener: vi.fn() },
          onDetach: { addListener: vi.fn() }
        },
        tabs: {
          get: vi.fn().mockResolvedValue({ id: 9, windowId: 1, active: true, url: 'https://fallback.test' }),
          captureVisibleTab,
          sendMessage: vi.fn().mockResolvedValue(undefined)
        }
      });

      const manager = new CdpManager();
      const promise = manager.captureScreenshot(9);
      await vi.advanceTimersByTimeAsync(32 + CAPTURE_VISIBLE_TAB_MIN_INTERVAL_MS * 2);
      const res = await promise;

      expect(captureVisibleTab).toHaveBeenCalledTimes(2);
      expect(attach).toHaveBeenCalledWith({ tabId: 9 }, '1.3');
      expect(res.imageBase64).toBe('Y2RwLWZhbGxiYWNr');
    });
  });

  describe('CDP 空闲自动断开与重连重放', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('命令完成后空闲 20 秒自动 detach，再次调用时重新 attach 并重放域初始化', async () => {
      vi.useFakeTimers();

      const attach = vi.fn().mockResolvedValue(undefined);
      const detach = vi.fn().mockResolvedValue(undefined);
      const sendCommand = vi.fn().mockResolvedValue({ result: { value: 42 } });

      vi.stubGlobal('chrome', {
        debugger: {
          attach,
          detach,
          sendCommand,
          onEvent: { addListener: vi.fn() },
          onDetach: { addListener: vi.fn() }
        },
        tabs: {
          onRemoved: { addListener: vi.fn() }
        }
      });

      const manager = new CdpManager();
      await manager.evaluateScript(15, '1 + 1');
      expect(manager.isAttached(15)).toBe(true);
      expect(attach).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(CDP_IDLE_DETACH_MS - 1);
      expect(manager.isAttached(15)).toBe(true);
      expect(detach).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(manager.isAttached(15)).toBe(false);
      expect(detach).toHaveBeenCalledWith({ tabId: 15 });

      await manager.evaluateScript(15, '2 + 2');
      expect(attach).toHaveBeenCalledTimes(2);
      const enableCalls = sendCommand.mock.calls.filter(
        (call) =>
          call[1] === 'Page.enable' ||
          call[1] === 'Runtime.enable' ||
          call[1] === 'Network.enable' ||
          call[1] === 'DOM.enable'
      );
      expect(enableCalls).toHaveLength(8);
    });

    it('多步拖拽操作进行期间不会触发空闲断开', async () => {
      vi.useFakeTimers();

      const detach = vi.fn().mockResolvedValue(undefined);
      let releaseStep: (() => void) | undefined;
      let moveCount = 0;

      const sendCommand = vi.fn().mockImplementation((_target: unknown, method: string) => {
        if (method === 'Input.dispatchMouseEvent') {
          moveCount += 1;
          if (moveCount === 3) {
            return new Promise<void>((resolve) => {
              releaseStep = resolve;
            });
          }
        }
        return Promise.resolve({});
      });

      vi.stubGlobal('chrome', {
        debugger: {
          attach: vi.fn().mockResolvedValue(undefined),
          detach,
          sendCommand,
          onEvent: { addListener: vi.fn() },
          onDetach: { addListener: vi.fn() }
        },
        tabs: {
          onRemoved: { addListener: vi.fn() }
        }
      });

      const manager = new CdpManager();
      const dragPromise = manager.dispatchMouseAction(
        33,
        'left_click_drag',
        { x: 10, y: 10 },
        { x: 100, y: 100 }
      );

      await vi.advanceTimersByTimeAsync(CDP_IDLE_DETACH_MS + 5000);
      expect(manager.isAttached(33)).toBe(true);
      expect(detach).not.toHaveBeenCalled();

      releaseStep?.();
      await dragPromise;

      await vi.advanceTimersByTimeAsync(CDP_IDLE_DETACH_MS);
      expect(detach).toHaveBeenCalledWith({ tabId: 33 });
    });

    it('已开启控制台/网络追踪的标签不做空闲断开，显式 detach 仍可断开', async () => {
      vi.useFakeTimers();

      const detach = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal('chrome', {
        debugger: {
          attach: vi.fn().mockResolvedValue(undefined),
          detach,
          sendCommand: vi.fn().mockResolvedValue({}),
          onEvent: { addListener: vi.fn() },
          onDetach: { addListener: vi.fn() }
        },
        tabs: {
          onRemoved: { addListener: vi.fn() }
        }
      });

      const manager = new CdpManager();
      await manager.attach(44, { keepAlive: true });

      await vi.advanceTimersByTimeAsync(CDP_IDLE_DETACH_MS * 2);
      expect(manager.isAttached(44)).toBe(true);
      expect(detach).not.toHaveBeenCalled();

      await manager.detach(44);
      expect(manager.isAttached(44)).toBe(false);
      expect(detach).toHaveBeenCalledWith({ tabId: 44 });
    });
  });
});
