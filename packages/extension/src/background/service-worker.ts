import type { ExtensionRuntimeMessage } from '@gemini-chrome/shared';

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

chrome.runtime.onMessage.addListener((message: ExtensionRuntimeMessage) => {
  if (message.type === 'OPEN_OPTIONS_PAGE') {
    chrome.runtime.openOptionsPage().catch(() => {});
  }
});
