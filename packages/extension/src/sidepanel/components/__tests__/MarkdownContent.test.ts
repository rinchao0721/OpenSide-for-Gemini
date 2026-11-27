import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MarkdownContent } from '../MarkdownContent';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

describe('MarkdownContent', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  const renderMarkdown = (content: string) => {
    act(() => {
      root.render(createElement(MarkdownContent, { content }));
    });
  };

  it('将标题与粗体渲染为对应语义元素', () => {
    renderMarkdown('# 一级标题\n\n## 二级标题\n\n包含 **粗体文本** 的段落');

    const h1 = container.querySelector('h1');
    const h2 = container.querySelector('h2');
    const strong = container.querySelector('strong');

    expect(h1?.textContent).toBe('一级标题');
    expect(h2?.textContent).toBe('二级标题');
    expect(strong?.textContent).toBe('粗体文本');
  });

  it('javascript: 协议链接不生成 href', () => {
    renderMarkdown('[危险链接](javascript:alert(1)) 与 [安全链接](https://example.com)');

    const links = Array.from(container.querySelectorAll('a'));
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute('href')).toBe('https://example.com');
    expect(links[0]?.getAttribute('target')).toBe('_blank');
    expect(links[0]?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(container.textContent).toContain('危险链接');
  });

  it('原始 <script> 标签按纯文本显示而不注入 DOM', () => {
    renderMarkdown('前缀 <script>window.__xss=1</script> 后缀');

    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).toContain('<script>window.__xss=1</script>');
  });

  it('渲染 GFM 表格与单元格', () => {
    renderMarkdown('| 列A | 列B |\n| --- | --- |\n| 值1 | 值2 |');

    const table = container.querySelector('table');
    const headers = Array.from(container.querySelectorAll('th')).map(
      (el) => el.textContent
    );
    const cells = Array.from(container.querySelectorAll('td')).map(
      (el) => el.textContent
    );

    expect(table).not.toBeNull();
    expect(headers).toEqual(['列A', '列B']);
    expect(cells).toEqual(['值1', '值2']);
  });

  it('流式输出未闭合的代码块时不抛错并正常渲染', () => {
    expect(() => {
      renderMarkdown('正在输出：\n```ts\nconst x = 1;');
    }).not.toThrow();

    const pre = container.querySelector('pre');
    const code = pre?.querySelector('code');
    expect(pre).not.toBeNull();
    expect(code?.textContent).toContain('const x = 1;');
  });

  it('不渲染图片标签，改为显示替代文本', () => {
    renderMarkdown('![示例图片](https://example.com/pic.png)');

    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('示例图片');
  });
});
