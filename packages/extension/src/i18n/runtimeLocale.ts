import { STORAGE_KEY } from '../stores/settings/settingsTypes';
import { resolveLocale, translate, type TranslationKey, type UiLanguagePref } from './core';
import { UI_LANGUAGE_STORAGE_KEY } from './storageKeys';
import type { TranslateParams } from './types';

export type TFunction = (key: TranslationKey, params?: TranslateParams) => string;

let runtimePref: UiLanguagePref = 'system';
let bgInitPromise: Promise<void> | null = null;
let bgStorageListenerRegistered = false;

function isUiLanguagePref(value: unknown): value is UiLanguagePref {
  return value === 'system' || value === 'zh' || value === 'en';
}

export function setRuntimeLanguagePref(pref: unknown): void {
  if (isUiLanguagePref(pref)) {
    runtimePref = pref;
  }
}

// 不依赖界面状态库，后台、离屏页与界面共用
export function getT(): TFunction {
  const locale = resolveLocale(runtimePref);
  return (key, params) => translate(locale, key, params);
}

function mirrorPrefForContentScripts(pref: UiLanguagePref): void {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
  void chrome.storage.local
    .get(UI_LANGUAGE_STORAGE_KEY)
    .then((data) => {
      if (data?.[UI_LANGUAGE_STORAGE_KEY] !== pref) {
        return chrome.storage.local.set({ [UI_LANGUAGE_STORAGE_KEY]: pref });
      }
      return undefined;
    })
    .catch(() => {});
}

function applyStoredSettings(raw: unknown, mirror: boolean): void {
  if (!raw || typeof raw !== 'object' || !('uiLanguage' in raw)) return;
  const pref = (raw as { uiLanguage?: unknown }).uiLanguage;
  if (!isUiLanguagePref(pref)) return;
  runtimePref = pref;
  if (mirror) {
    mirrorPrefForContentScripts(pref);
  }
}

// Service Worker 与离屏页从存储同步语言偏好并监听变更；mirror 仅由后台开启，避免多处重复写入
export function initBackgroundLocale(options: { mirror?: boolean } = {}): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return Promise.resolve();
  }
  const mirror = options.mirror === true;
  if (!bgStorageListenerRegistered && chrome.storage.onChanged) {
    bgStorageListenerRegistered = true;
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      const next = changes[STORAGE_KEY]?.newValue;
      if (next) {
        applyStoredSettings(next, mirror);
      }
    });
  }
  if (!bgInitPromise) {
    bgInitPromise = chrome.storage.local
      .get(STORAGE_KEY)
      .then((data) => {
        applyStoredSettings(data?.[STORAGE_KEY], mirror);
      })
      .catch(() => {});
  }
  return bgInitPromise;
}
