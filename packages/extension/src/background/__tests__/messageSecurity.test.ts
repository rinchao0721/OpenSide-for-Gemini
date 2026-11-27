import { describe, expect, it } from 'vitest';
import {
  authorizeRuntimeMessage,
  isAllowedContentScriptMessage,
  isTrustedExtensionSender
} from '../messageSecurity';

describe('messageSecurity', () => {
  const EXT_ID = 'abcdefghijklmnop';

  it('仅当 sender.id 匹配且 url 以扩展协议前缀开头时视为受信任扩展页面', () => {
    expect(
      isTrustedExtensionSender(
        { id: EXT_ID, url: `chrome-extension://${EXT_ID}/options.html` },
        EXT_ID
      )
    ).toBe(true);
    expect(
      isTrustedExtensionSender(
        { id: EXT_ID, url: `chrome-extension://${EXT_ID}/pairing.html?requestId=1` },
        EXT_ID
      )
    ).toBe(true);

    // 外部网页内容脚本（含相同扩展 id 但 url 为 https）不视为扩展页面
    expect(
      isTrustedExtensionSender(
        { id: EXT_ID, url: 'https://evil.example.com/' },
        EXT_ID
      )
    ).toBe(false);

    // 其他扩展或伪造前缀
    expect(
      isTrustedExtensionSender(
        { id: 'other-ext-id', url: `chrome-extension://${EXT_ID}/options.html` },
        EXT_ID
      )
    ).toBe(false);
    expect(
      isTrustedExtensionSender(
        { id: EXT_ID, url: `chrome-extension://${EXT_ID}.evil.com/x.html` },
        EXT_ID
      )
    ).toBe(false);
  });

  it('内容脚本仅允许 USER_STOP_AGENT 与 WORKFLOW_RECORD_STEP_CAPTURED', () => {
    expect(isAllowedContentScriptMessage('USER_STOP_AGENT')).toBe(true);
    expect(isAllowedContentScriptMessage('WORKFLOW_RECORD_STEP_CAPTURED')).toBe(true);
    expect(isAllowedContentScriptMessage('ENGINE_EXECUTE_TOOL')).toBe(false);
    expect(isAllowedContentScriptMessage('BRIDGE_PAIRING_DECISION')).toBe(false);
  });

  it('authorizeRuntimeMessage 拦截来自内容脚本与外部扩展的特权消息', () => {
    const contentSender = { id: EXT_ID, url: 'https://example.com/page' };
    expect(authorizeRuntimeMessage(contentSender, 'USER_STOP_AGENT', EXT_ID)).toEqual({
      allowed: true,
      isExtensionPage: false
    });
    expect(
      authorizeRuntimeMessage(contentSender, 'WORKFLOW_RECORD_STEP_CAPTURED', EXT_ID)
    ).toEqual({
      allowed: true,
      isExtensionPage: false
    });
    expect(authorizeRuntimeMessage(contentSender, 'ENGINE_EXECUTE_TOOL', EXT_ID)).toEqual({
      allowed: false,
      isExtensionPage: false
    });
    expect(authorizeRuntimeMessage(contentSender, 'BRIDGE_PAIRING_DECISION', EXT_ID)).toEqual({
      allowed: false,
      isExtensionPage: false
    });

    // 扩展页面（即使在标签页打开）允许全部消息
    const optionsTabSender = { id: EXT_ID, url: `chrome-extension://${EXT_ID}/options.html` };
    expect(authorizeRuntimeMessage(optionsTabSender, 'ENGINE_EXECUTE_TOOL', EXT_ID)).toEqual({
      allowed: true,
      isExtensionPage: true
    });
    expect(
      authorizeRuntimeMessage(optionsTabSender, 'BRIDGE_PAIRING_DECISION', EXT_ID)
    ).toEqual({
      allowed: true,
      isExtensionPage: true
    });

    // 外部扩展即使发送 USER_STOP_AGENT 也拒绝
    expect(
      authorizeRuntimeMessage({ id: 'foreign-ext', url: 'https://example.com' }, 'USER_STOP_AGENT', EXT_ID)
    ).toEqual({
      allowed: false,
      isExtensionPage: false
    });
  });
});
