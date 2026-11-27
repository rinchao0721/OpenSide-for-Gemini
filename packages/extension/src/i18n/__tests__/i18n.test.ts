import { describe, expect, it } from 'vitest';
import { interpolate, resolveLocale, translate } from '../core';

describe('resolveLocale', () => {
  it('显式偏好优先于系统语言', () => {
    expect(resolveLocale('zh', 'en-US')).toBe('zh');
    expect(resolveLocale('en', 'zh-CN')).toBe('en');
  });

  it('跟随系统时按 zh 前缀判断', () => {
    expect(resolveLocale('system', 'zh-CN')).toBe('zh');
    expect(resolveLocale('system', 'zh-TW')).toBe('zh');
    expect(resolveLocale('system', 'ZH')).toBe('zh');
    expect(resolveLocale('system', 'en-US')).toBe('en');
    expect(resolveLocale('system', 'ja')).toBe('en');
  });

  it('系统语言为空或偏好缺失时回落英文', () => {
    expect(resolveLocale('system', '')).toBe('en');
    expect(resolveLocale(undefined, '  ')).toBe('en');
  });
});

describe('interpolate', () => {
  it('替换占位并保留缺失参数', () => {
    expect(interpolate('{n} 条 / {m}', { n: 3 })).toBe('3 条 / {m}');
    expect(interpolate('无参数')).toBe('无参数');
    expect(interpolate('{a}{a}', { a: 'x' })).toBe('xx');
  });
});

describe('translate', () => {
  it('按语言返回文案', () => {
    expect(translate('zh', 'common.language.label')).toBe('语言');
    expect(translate('en', 'common.language.label')).toBe('Language');
  });

  it('缺键回退键名，中间节点不当作文案', () => {
    expect(translate('en', 'common.missing.key')).toBe('common.missing.key');
    expect(translate('zh', 'common.language')).toBe('common.language');
    expect(translate('zh', '')).toBe('');
  });
});
