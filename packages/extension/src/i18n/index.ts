import { useCallback, useEffect, useMemo } from 'react';
import { useSettingsStore } from '../stores/settingsStore';
import { resolveLocale, translate, type TranslationKey } from './core';
import type { Locale, TranslateParams } from './types';

export { detectUiLanguage, interpolate, resolveLocale, translate } from './core';
export type { TranslationKey, UiLanguagePref } from './core';
export type { Locale, TranslateParams } from './types';

export type TFunction = (key: TranslationKey, params?: TranslateParams) => string;

export function useT(): { t: TFunction; locale: Locale } {
  const pref = useSettingsStore((s) => s.uiLanguage);
  const locale = useMemo(() => resolveLocale(pref), [pref]);
  const t = useCallback<TFunction>((key, params) => translate(locale, key, params), [locale]);
  return { t, locale };
}

// 供 React 之外的回调读取当前语言
export function getT(): TFunction {
  const locale = resolveLocale(useSettingsStore.getState().uiLanguage);
  return (key, params) => translate(locale, key, params);
}

export function useDocumentLocale(titleKey?: TranslationKey): void {
  const { t, locale } = useT();
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
    if (titleKey) document.title = t(titleKey);
  }, [locale, t, titleKey]);
}
