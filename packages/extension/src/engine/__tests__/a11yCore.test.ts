import { describe, expect, it, vi } from 'vitest';
import {
  A11yRegistry,
  buildAccessibilityTree,
  extractPageText,
  localSemanticSearch,
  setFormValue
} from '../a11yCore';

describe('a11yCore', () => {
  it('提取普通 DOM 与开放 Shadow DOM，并在多次调用时复用稳定 ref_x', () => {
    document.body.innerHTML = `
      <main>
        <button id="login-btn">立即登录</button>
        <div id="shadow-host"></div>
        <input type="file" id="avatar-upload" aria-label="上传头像" />
      </main>
    `;

    const host = document.getElementById('shadow-host')!;
    const shadow = host.attachShadow({ mode: 'open' });
    const shadowBtn = document.createElement('button');
    shadowBtn.textContent = 'Shadow 提交';
    shadow.appendChild(shadowBtn);

    const registry = new A11yRegistry();
    const first = buildAccessibilityTree(document, registry, { filter: 'interactive' });
    expect(first.pageContent).toContain('button "立即登录" [ref=ref_1]');
    expect(first.pageContent).toContain('button "Shadow 提交" [ref=ref_2]');
    expect(first.pageContent).toContain('file_input "上传头像" [ref=ref_3]');
    expect(first.fileInputRefs).toEqual(['ref_3']);
    expect(first.refCount).toBe(3);

    // 二次遍历应保持相同 ref_1..ref_3，不递增或重置
    const second = buildAccessibilityTree(document, registry, { filter: 'interactive' });
    expect(second.pageContent).toBe(first.pageContent);
    expect(registry.getCounter()).toBe(4);
  });

  it('强制对密码、隐藏字段、信用卡与 OTP 等敏感输入脱敏为 [REDACTED]', () => {
    document.body.innerHTML = `
      <form>
        <input type="text" name="username" value="alice" aria-label="用户名" />
        <input type="password" name="pwd" value="SuperSecret123!" aria-label="登录密码" />
        <input type="hidden" name="csrf_token" value="tok_live_999" />
        <input type="text" autocomplete="cc-number" value="4111222233334444" aria-label="卡号" />
        <input type="text" autocomplete="one-time-code" value="884512" aria-label="动态码" />
        <input type="text" name="api_key" value="AIzaSecretKeyXYZ" aria-label="接口密钥" />
      </form>
    `;

    const registry = new A11yRegistry();
    const redacted = buildAccessibilityTree(document, registry, {
      filter: 'all',
      redactSensitive: true
    });

    expect(redacted.pageContent).toContain('value="alice"');
    expect(redacted.pageContent).not.toContain('SuperSecret123!');
    expect(redacted.pageContent).not.toContain('tok_live_999');
    expect(redacted.pageContent).not.toContain('4111222233334444');
    expect(redacted.pageContent).not.toContain('884512');
    expect(redacted.pageContent).not.toContain('AIzaSecretKeyXYZ');
    expect(redacted.pageContent.match(/\[REDACTED\]/g)?.length).toBe(5);
  });

  it('支持 maxChars 按行边界截断与 refId 子树聚焦', () => {
    const buttons = Array.from({ length: 30 }, (_, i) => `<button>操作按钮_${i}</button>`).join('');
    document.body.innerHTML = `<section id="panel"><div id="sub" role="group" aria-label="子面板"><button>子按钮</button></div>${buttons}</section>`;

    const registry = new A11yRegistry();
    const full = buildAccessibilityTree(document, registry, { filter: 'interactive' });
    const truncated = buildAccessibilityTree(document, registry, {
      filter: 'interactive',
      maxChars: 220
    });

    expect(truncated.truncated).toBe(true);
    expect(truncated.totalChars).toBe(full.totalChars);
    expect(truncated.pageContent.length).toBeLessThanOrEqual(220);
    expect(truncated.pageContent).toContain('内容已按行边界截断');

    const firstDataLine = truncated.pageContent.split('\n')[0];
    expect(firstDataLine).toMatch(/\[ref=ref_\d+\]$/);

    // 测试 refId 子树聚焦
    const allTree = buildAccessibilityTree(document, registry, { filter: 'all' });
    const subMatch = /group "子面板" \[ref=(ref_\d+)\]/.exec(allTree.pageContent);
    expect(subMatch).not.toBeNull();
    const subTree = buildAccessibilityTree(document, registry, {
      filter: 'interactive',
      refId: subMatch![1]
    });
    expect(subTree.pageContent).toContain('子按钮');
    expect(subTree.pageContent).not.toContain('操作按钮_29');
  });

  it('setFormValue 兼容受控组件原生 setter 并派发冒泡 input 与 change 事件', () => {
    document.body.innerHTML = `
      <form id="f">
        <input id="name-input" type="text" aria-label="姓名" />
        <input id="agree-box" type="checkbox" aria-label="同意协议" />
        <select id="city-select" aria-label="城市">
          <option value="bj">北京</option>
          <option value="sh">上海</option>
        </select>
        <textarea id="bio-area" aria-label="简介"></textarea>
      </form>
    `;

    const registry = new A11yRegistry();
    const tree = buildAccessibilityTree(document, registry, { filter: 'interactive' });
    const findRef = (label: string) => {
      const m = new RegExp(`"${label}" \\[ref=(ref_\\d+)\\]`).exec(tree.pageContent);
      expect(m).not.toBeNull();
      return m![1];
    };

    const inputSpy = vi.fn();
    const changeSpy = vi.fn();
    const form = document.getElementById('f')!;
    form.addEventListener('input', inputSpy);
    form.addEventListener('change', changeSpy);

    const r1 = setFormValue(registry, findRef('姓名'), 'Gemini 用户');
    const r2 = setFormValue(registry, findRef('同意协议'), true);
    const r3 = setFormValue(registry, findRef('城市'), 'sh');
    const r4 = setFormValue(registry, findRef('简介'), '多行简介');

    expect(r1.ok).toBe(true);
    expect((document.getElementById('name-input') as HTMLInputElement).value).toBe('Gemini 用户');
    expect(r2.ok).toBe(true);
    expect((document.getElementById('agree-box') as HTMLInputElement).checked).toBe(true);
    expect(r3.ok).toBe(true);
    expect((document.getElementById('city-select') as HTMLSelectElement).value).toBe('sh');
    expect(r4.ok).toBe(true);
    expect((document.getElementById('bio-area') as HTMLTextAreaElement).value).toBe('多行简介');

    expect(inputSpy).toHaveBeenCalledTimes(4);
    expect(changeSpy).toHaveBeenCalledTimes(4);
  });

  it('extractPageText 优先提取主体文本，localSemanticSearch 返回按相关性排序的候选', () => {
    document.body.innerHTML = `
      <nav><a href="/home">首页导航</a></nav>
      <main>
        <h1>文章标题</h1>
        <p>这是核心正文内容。</p>
        <button id="btn-cancel">取消</button>
        <button id="btn-submit">确认提交订单</button>
        <input type="search" placeholder="搜索商品" />
      </main>
    `;

    const pageText = extractPageText(document, 1000);
    expect(pageText.text).toContain('文章标题');
    expect(pageText.text).toContain('这是核心正文内容');
    expect(pageText.text).not.toContain('首页导航');

    const registry = new A11yRegistry();
    const search = localSemanticSearch(document, registry, '提交订单', 5);
    expect(search.matches.length).toBeGreaterThan(0);
    expect(search.matches[0].name).toBe('确认提交订单');
    expect(search.matches[0].refId).toMatch(/^ref_\d+$/);
  });
});
