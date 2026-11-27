import { afterEach, describe, expect, it, vi } from 'vitest';
import { CdpManager } from '../cdpManager';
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
});
