const HEARTBEAT_INTERVAL_MS = 20000;

function sendHeartbeatPing(): void {
  chrome.runtime
    .sendMessage({
      type: 'OFFSCREEN_PING',
      timestamp: Date.now()
    })
    .catch(() => {});
}

// 启动后立即发一次心跳，随后每 20 秒保活一次
sendHeartbeatPing();
setInterval(sendHeartbeatPing, HEARTBEAT_INTERVAL_MS);

// 预留音频提示与 GIF 编码消息处理分支（阶段 5 扩展）
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') {
    return false;
  }

  const msgType = (message as { type?: string }).type;
  if (msgType === 'OFFSCREEN_PLAY_AUDIO') {
    sendResponse({ ok: false, reason: '阶段 5 接入提示音播放' });
    return false;
  }

  if (msgType === 'OFFSCREEN_ENCODE_GIF') {
    sendResponse({ ok: false, reason: '阶段 5 接入 GIF 编码导出' });
    return false;
  }

  return false;
});
