// Offscreen 心跳保活占位入口，将在阶段 2 完整接入
setInterval(() => {
  chrome.runtime
    .sendMessage({ type: 'OFFSCREEN_PING', timestamp: Date.now() })
    .catch(() => {});
}, 20000);
