import { useCallback, useEffect, useMemo } from 'react';
import { useSettingsStore } from '../stores/settingsStore';
import { resolveLocale, translate, type TranslationKey } from './core';
import { setRuntimeLanguagePref, type TFunction } from './runtimeLocale';
import type { Locale } from './types';

export { detectUiLanguage, interpolate, resolveLocale, translate } from './core';
export type { TranslationKey, UiLanguagePref } from './core';
export type { Locale, TranslateParams } from './types';
export { getT, type TFunction } from './runtimeLocale';

// 界面页面把设置状态里的语言同步给非 React 模块共用的运行时语言
setRuntimeLanguagePref(useSettingsStore.getState().uiLanguage);
useSettingsStore.subscribe((state, prev) => {
  if (state.uiLanguage !== prev.uiLanguage) {
    setRuntimeLanguagePref(state.uiLanguage);
  }
});

export function useT(): { t: TFunction; locale: Locale } {
  const pref = useSettingsStore((s) => s.uiLanguage);
  const locale = useMemo(() => resolveLocale(pref), [pref]);
  const t = useCallback<TFunction>((key, params) => translate(locale, key, params), [locale]);
  return { t, locale };
}

export function useDocumentLocale(titleKey?: TranslationKey): void {
  const { t, locale } = useT();
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
    if (titleKey) document.title = t(titleKey);
  }, [locale, t, titleKey]);
}
