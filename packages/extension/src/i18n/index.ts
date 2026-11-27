import { useCallback, useEffect, useMemo } from 'react';
import { STORAGE_KEY, type UiLanguagePreference } from '../stores/settings/settingsTypes';
import { useSettingsStore } from '../stores/settingsStore';
import { resolveLocale, translate, type TranslationKey } from './core';
import type { Locale, TranslateParams } from './types';

export { detectUiLanguage, interpolate, resolveLocale, translate } from './core';
export type { TranslationKey, UiLanguagePref } from './core';
export type { Locale, TranslateParams } from './types';

export type TFunction = (key: TranslationKey, params?: TranslateParams) => string;

let bgInitPromise: Promise<void> | null = null;
let bgStorageListenerRegistered = false;

function applyUiLanguagePref(pref: unknown): void {
  if (pref === 'system' || pref === 'zh' || pref === 'en') {
    useSettingsStore.setState({ uiLanguage: pref as UiLanguagePreference });
  }
}

// Service Worker 等无 window 环境下同步用户界面语言偏好并监听变更
export function initBackgroundLocale(): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return Promise.resolve();
  }
  if (!bgStorageListenerRegistered && chrome.storage.onChanged) {
    bgStorageListenerRegistered = true;
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      const next = changes[STORAGE_KEY]?.newValue as { uiLanguage?: unknown } | undefined;
      if (next && 'uiLanguage' in next) {
        applyUiLanguagePref(next.uiLanguage);
      }
    });
  }
  if (!bgInitPromise) {
    bgInitPromise = chrome.storage.local
      .get(STORAGE_KEY)
      .then((data) => {
        const raw = data?.[STORAGE_KEY] as { uiLanguage?: unknown } | undefined;
        if (raw && 'uiLanguage' in raw) {
          applyUiLanguagePref(raw.uiLanguage);
        }
      })
      .catch(() => {});
  }
  return bgInitPromise;
}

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
