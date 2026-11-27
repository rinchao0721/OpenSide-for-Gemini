import type { ExtensionRuntimeMessage } from '@gemini-chrome/shared';

// 网页内视觉指示器骨架，将在阶段 1 完善为 Shadow DOM 呼吸框与虚拟光标
chrome.runtime.onMessage.addListener((message: ExtensionRuntimeMessage) => {
  if (message.type === 'VISUAL_INDICATOR_START') {
    return;
  }
});
