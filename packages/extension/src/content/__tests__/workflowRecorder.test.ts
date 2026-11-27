import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecordedWorkflowStep } from '@gemini-chrome/shared';
import {
  buildStepSelector,
  isSensitiveInputElement,
  MASKED_WORKFLOW_VALUE,
  maskSensitiveValue,
  WorkflowDomRecorder
} from '../workflow-recorder';

describe('workflow-recorder', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('buildStepSelector 优先生成 id / data-testid / aria-label / name 选择器', () => {
    document.body.innerHTML = `
      <button id="login-btn">登录</button>
      <button data-testid="submit-order">提交</button>
      <input aria-label="搜索关键词" />
      <input name="email" />
    `;
    const [b1, b2, i1, i2] = Array.from(document.body.children);
    expect(buildStepSelector(b1)).toBe('#login-btn');
    expect(buildStepSelector(b2)).toBe('[data-testid="submit-order"]');
    expect(buildStepSelector(i1)).toBe('input[aria-label="搜索关键词"]');
    expect(buildStepSelector(i2)).toBe('input[name="email"]');
  });

  it('对 password / cc-* / one-time-code / token / otp 等敏感字段强制脱敏', () => {
    document.body.innerHTML = `
      <input id="plain" type="text" name="username" />
      <input id="pwd" type="password" />
      <input id="cc" type="text" autocomplete="cc-number" />
      <input id="otp" type="text" autocomplete="one-time-code" />
      <input id="tok" type="text" name="api_token" />
      <input id="key" type="text" placeholder="请输入 API-Key" />
    `;

    const plain = document.getElementById('plain')!;
    const pwd = document.getElementById('pwd')!;
    const cc = document.getElementById('cc')!;
    const otp = document.getElementById('otp')!;
    const tok = document.getElementById('tok')!;
    const key = document.getElementById('key')!;

    expect(isSensitiveInputElement(plain)).toBe(false);
    expect(maskSensitiveValue(plain, 'alice')).toEqual({
      value: 'alice',
      redacted: false
    });

    for (const el of [pwd, cc, otp, tok, key]) {
      expect(isSensitiveInputElement(el)).toBe(true);
      expect(maskSensitiveValue(el, 'super-secret-value')).toEqual({
        value: MASKED_WORKFLOW_VALUE,
        redacted: true
      });
    }
  });

  it('捕获 click、450ms 防抖合并 input、Enter 按键与敏感脱敏，并忽略指示器 Shadow DOM', () => {
    document.body.innerHTML = `
      <div id="gemini-chrome-visual-indicator-root">
        <button id="ext-stop">停止</button>
      </div>
      <form id="login-form">
        <input id="user-input" type="text" aria-label="账号" />
        <input id="pwd-input" type="password" aria-label="密码" />
        <button id="go-btn" type="submit">登录</button>
      </form>
    `;

    const steps: RecordedWorkflowStep[] = [];
    const recorder = new WorkflowDomRecorder((s) => steps.push(s), {
      debounceMs: 450
    });
    recorder.start();

    // 扩展自身浮层点击应被忽略
    document.getElementById('ext-stop')!.click();
    expect(steps).toHaveLength(0);

    // 连续多次 input 在 450ms 防抖窗口内应合并为最后一条
    const userInput = document.getElementById('user-input') as HTMLInputElement;
    userInput.value = 'a';
    userInput.dispatchEvent(new Event('input', { bubbles: true }));
    vi.advanceTimersByTime(200);
    userInput.value = 'alice';
    userInput.dispatchEvent(new Event('input', { bubbles: true }));
    expect(steps).toHaveLength(0);

    vi.advanceTimersByTime(460);
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({
      type: 'input',
      selector: '#user-input',
      value: 'alice'
    });
    expect(steps[0].redacted).toBeUndefined();

    // 密码框输入并按 Enter 提交
    const pwdInput = document.getElementById('pwd-input') as HTMLInputElement;
    pwdInput.value = 'P@ssword999';
    pwdInput.dispatchEvent(new Event('input', { bubbles: true }));
    pwdInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
    );

    expect(steps).toHaveLength(3);
    expect(steps[1]).toMatchObject({
      type: 'input',
      selector: '#pwd-input',
      value: MASKED_WORKFLOW_VALUE,
      redacted: true
    });
    expect(steps[2]).toMatchObject({
      type: 'keypress',
      key: 'Enter'
    });

    // 点击按钮
    document.getElementById('go-btn')!.click();
    expect(steps.some((s) => s.type === 'click' && s.selector === '#go-btn')).toBe(
      true
    );

    recorder.stop();
  });
});
