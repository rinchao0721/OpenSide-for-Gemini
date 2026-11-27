import type {
  ExtensionRuntimeMessage,
  GifExportRecord,
  NotificationTone,
  OffscreenGifFrameInput
} from '@gemini-chrome/shared';
import { getT, initBackgroundLocale } from '../i18n/runtimeLocale';
import { encodeGif89a, type GifFrameInput } from './gifEncoder';
import { playToneInOffscreen } from './soundPlayer';

void initBackgroundLocale();

const HEARTBEAT_INTERVAL_MS = 20000;
const DEFAULT_MAX_WIDTH = 640;
const MIN_DELAY_MS = 120;
const MAX_DELAY_MS = 1500;
const DEFAULT_FRAME_DELAY_MS = 450;

function sendHeartbeatPing(): void {
  chrome.runtime
    .sendMessage({
      type: 'OFFSCREEN_PING',
      timestamp: Date.now()
    })
    .catch(() => {});
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    chunks.push(String.fromCharCode(...slice));
  }
  return btoa(chunks.join(''));
}

async function decodeFrameBitmap(frame: OffscreenGifFrameInput): Promise<ImageBitmap> {
  const mime = frame.imageMimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png';
  const dataUrl = frame.imageBase64.startsWith('data:')
    ? frame.imageBase64
    : `data:${mime};base64,${frame.imageBase64}`;
  const resp = await fetch(dataUrl);
  const blob = await resp.blob();
  return createImageBitmap(blob);
}

async function encodeGifInOffscreen(
  frames: OffscreenGifFrameInput[],
  maxWidth = DEFAULT_MAX_WIDTH,
  defaultDelayMs = DEFAULT_FRAME_DELAY_MS
): Promise<{ ok: true; record: GifExportRecord } | { ok: false; error: string }> {
  if (!Array.isArray(frames) || frames.length === 0) {
    return { ok: false, error: getT()('runtime.offscreen.noFrames') };
  }

  const bitmaps: ImageBitmap[] = [];
  try {
    for (const frame of frames) {
      bitmaps.push(await decodeFrameBitmap(frame));
    }

    const first = bitmaps[0];
    const safeMaxWidth = Math.max(120, Math.round(maxWidth));
    const scale = first.width > safeMaxWidth ? safeMaxWidth / first.width : 1;
    const width = Math.max(1, Math.round(first.width * scale));
    const height = Math.max(1, Math.round(first.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      return { ok: false, error: getT()('runtime.offscreen.canvas2dInitFailed') };
    }

    const gifFrames: GifFrameInput[] = [];
    let totalDurationMs = 0;

    for (let i = 0; i < bitmaps.length; i++) {
      const bmp = bitmaps[i];
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(bmp, 0, 0, width, height);
      const imageData = ctx.getImageData(0, 0, width, height);

      const rawDelay =
        i < frames.length - 1
          ? frames[i + 1].timestamp - frames[i].timestamp
          : defaultDelayMs;
      const clampedMs = Math.max(
        MIN_DELAY_MS,
        Math.min(MAX_DELAY_MS, Number.isFinite(rawDelay) ? rawDelay : defaultDelayMs)
      );
      totalDurationMs += clampedMs;

      gifFrames.push({
        rgba: imageData.data,
        delayCs: Math.max(2, Math.round(clampedMs / 10))
      });
    }

    const gifBytes = encodeGif89a({
      width,
      height,
      frames: gifFrames,
      loopCount: 0
    });

    const dataUrl = `data:image/gif;base64,${uint8ToBase64(gifBytes)}`;
    const record: GifExportRecord = {
      id: `gif-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: Date.now(),
      width,
      height,
      frameCount: gifFrames.length,
      durationMs: Math.round(totalDurationMs),
      byteSize: gifBytes.byteLength,
      dataUrl
    };

    return { ok: true, record };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err)
    };
  } finally {
    for (const bmp of bitmaps) {
      bmp.close?.();
    }
  }
}

// 启动后立即发一次心跳，随后每 20 秒保活一次
sendHeartbeatPing();
setInterval(sendHeartbeatPing, HEARTBEAT_INTERVAL_MS);

chrome.runtime.onMessage.addListener(
  (message: ExtensionRuntimeMessage, _sender, sendResponse) => {
    if (!message || typeof message !== 'object') {
      return false;
    }

    if (message.type === 'OFFSCREEN_PLAY_AUDIO') {
      const tone: NotificationTone = message.tone ?? 'chime';
      void playToneInOffscreen(tone)
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err)
          })
        );
      return true;
    }

    if (message.type === 'OFFSCREEN_ENCODE_GIF') {
      void encodeGifInOffscreen(
        message.frames,
        message.maxWidth,
        message.defaultDelayMs
      )
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err)
          })
        );
      return true;
    }

    return false;
  }
);
