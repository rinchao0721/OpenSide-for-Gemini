import { enDict } from './locales/en';
import { zhDict } from './locales/zh';
import type { DictLeaves, Locale, TranslateParams } from './types';

export type TranslationKey = DictLeaves<typeof zhDict>;
export type UiLanguagePref = 'system' | 'zh' | 'en';

const DICTS: Record<Locale, unknown> = { zh: zhDict, en: enDict };

export function detectUiLanguage(): string {
  try {
    if (typeof chrome !== 'undefined' && typeof chrome.i18n?.getUILanguage === 'function') {
      const lang = chrome.i18n.getUILanguage();
      if (lang) return lang;
    }
  } catch {
    // 非扩展环境下 chrome.i18n 不可用
  }
  if (typeof navigator !== 'undefined' && typeof navigator.language === 'string') {
    return navigator.language;
  }
  return '';
}

export function resolveLocale(pref: UiLanguagePref | undefined, uiLanguage?: string): Locale {
  if (pref === 'zh' || pref === 'en') return pref;
  const lang = (uiLanguage ?? detectUiLanguage()).trim().toLowerCase();
  return lang.startsWith('zh') ? 'zh' : 'en';
}

function lookup(dict: unknown, key: string): string | undefined {
  let node: unknown = dict;
  for (const part of key.split('.')) {
    if (node === null || typeof node !== 'object' || !(part in node)) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : undefined;
}

export function interpolate(template: string, params?: TranslateParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined || value === null ? match : String(value);
  });
}

// 缺键依次回退中文、键名本身，保证界面不出现空白
export function translate(
  locale: Locale,
  key: TranslationKey | (string & {}),
  params?: TranslateParams
): string {
  const template = lookup(DICTS[locale], key) ?? lookup(DICTS.zh, key) ?? key;
  return interpolate(template, params);
}
