import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyThemeToDocument,
  resolveThemeMode,
  sanitizeSnapshot,
  THEME_MIRROR_STORAGE_KEY
} from '../settings/settingsPersistence';

function mockSystemDark(dark: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: dark && query.includes('dark'),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {}
      }) as unknown as MediaQueryList
  );
}

describe('主题模式', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('默认跟随系统，非法值回落 system，显式选择原样保留', () => {
    expect(sanitizeSnapshot({}).themeMode).toBe('system');
    expect(sanitizeSnapshot({ themeMode: 'dark' }).themeMode).toBe('dark');
    expect(sanitizeSnapshot({ themeMode: 'light' }).themeMode).toBe('light');
    expect(
      sanitizeSnapshot({ themeMode: 'neon' as unknown as 'dark' }).themeMode
    ).toBe('system');
  });

  it('system 按系统偏好解析，显式模式不受系统影响', () => {
    mockSystemDark(true);
    expect(resolveThemeMode('system')).toBe('dark');
    expect(resolveThemeMode('light')).toBe('light');
    vi.restoreAllMocks();
    mockSystemDark(false);
    expect(resolveThemeMode('system')).toBe('light');
    expect(resolveThemeMode('dark')).toBe('dark');
  });

  it('应用主题时写入解析结果、底色与首帧镜像', () => {
    mockSystemDark(true);
    applyThemeToDocument('system');
    expect(document.documentElement.dataset.geminiMode).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(localStorage.getItem(THEME_MIRROR_STORAGE_KEY)).toBe('system');

    applyThemeToDocument('light');
    expect(document.documentElement.dataset.geminiMode).toBe('light');
    expect(localStorage.getItem(THEME_MIRROR_STORAGE_KEY)).toBe('light');
  });
});
