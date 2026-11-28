import {
  GIF_EXPORTS_STORAGE_KEY,
  type GifExportRecord,
  type OffscreenGifFrameInput
} from '@gemini-chrome/shared';
import { cdpManager } from './cdpManager';
import { offscreenManager } from './offscreenManager';
import { loadSecurityAndAgentConfig } from './securityGuard';

export type RecordedGifFrame = OffscreenGifFrameInput;

interface SessionGifBuffer {
  recording: boolean;
  startedAt: number | null;
  frames: RecordedGifFrame[];
}

const MAX_GIF_FRAMES = 60;
const MAX_EXPORT_FRAMES = 40;
const MAX_SAVED_GIF_EXPORTS = 3;
const MAX_GIF_STORAGE_BYTES = 4 * 1024 * 1024;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function saveGifExportRecord(record: GifExportRecord): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return;
  }

  let existing: GifExportRecord[] = [];
  try {
    const raw = await chrome.storage.local.get(GIF_EXPORTS_STORAGE_KEY);
    if (Array.isArray(raw?.[GIF_EXPORTS_STORAGE_KEY])) {
      existing = raw[GIF_EXPORTS_STORAGE_KEY] as GifExportRecord[];
    }
  } catch {
    existing = [];
  }

  const next = [record, ...existing.filter((item) => item?.id !== record.id)].slice(
    0,
    MAX_SAVED_GIF_EXPORTS
  );

  try {
    await chrome.storage.local.set({ [GIF_EXPORTS_STORAGE_KEY]: next });
  } catch {
    // 若配额接近上限，回退为仅保留最新 1 份
    await chrome.storage.local.set({ [GIF_EXPORTS_STORAGE_KEY]: [record] });
  }
}

class GifRecorderManager {
  private sessions = new Map<string, SessionGifBuffer>();
  private lastActiveSessionId: string | null = null;

  private ensureSession(sessionId: string): SessionGifBuffer {
    let state = this.sessions.get(sessionId);
    if (!state) {
      state = { recording: false, startedAt: null, frames: [] };
      this.sessions.set(sessionId, state);
    }
    return state;
  }

  startRecording(sessionId: string): { startedAt: number; frameCount: number } {
    const state = this.ensureSession(sessionId);
    state.recording = true;
    state.startedAt = Date.now();
    state.frames = [];
    this.lastActiveSessionId = sessionId;
    return { startedAt: state.startedAt, frameCount: 0 };
  }

  stopRecording(sessionId: string): { frameCount: number; durationMs: number } {
    const state = this.ensureSession(sessionId);
    state.recording = false;
    this.lastActiveSessionId = sessionId;
    const durationMs = state.startedAt ? Date.now() - state.startedAt : 0;
    return { frameCount: state.frames.length, durationMs };
  }

  clear(sessionId: string): void {
    this.sessions.set(sessionId, {
      recording: false,
      startedAt: null,
      frames: []
    });
  }

  getFrames(sessionId?: string): { sessionId: string | null; frames: RecordedGifFrame[] } {
    if (sessionId) {
      const target = this.sessions.get(sessionId);
      if (target && target.frames.length > 0) {
        return { sessionId, frames: [...target.frames] };
      }
    }

    if (this.lastActiveSessionId) {
      const last = this.sessions.get(this.lastActiveSessionId);
      if (last && last.frames.length > 0) {
        return { sessionId: this.lastActiveSessionId, frames: [...last.frames] };
      }
    }

    for (const [sid, state] of this.sessions.entries()) {
      if (state.frames.length > 0) {
        return { sessionId: sid, frames: [...state.frames] };
      }
    }

    return { sessionId: sessionId ?? this.lastActiveSessionId, frames: [] };
  }

  async maybeRecordFrame(
    sessionId: string,
    tabId: number,
    label?: string,
    redactSensitiveFields?: boolean
  ): Promise<void> {
    const state = this.sessions.get(sessionId);
    if (!state?.recording) return;
    try {
      const shouldRedact =
        redactSensitiveFields ?? (await loadSecurityAndAgentConfig()).security.redactSensitiveFields;
      const shot = await cdpManager.captureScreenshot(tabId, {
        format: 'jpeg',
        quality: 75,
        redactSensitiveFields: shouldRedact
      });
      state.frames.push({
        timestamp: Date.now(),
        imageBase64: shot.imageBase64,
        imageMimeType: shot.imageMimeType,
        label
      });
      this.lastActiveSessionId = sessionId;
      if (state.frames.length > MAX_GIF_FRAMES) {
        state.frames.shift();
      }
    } catch {
      // 忽略单帧采样失败，不阻塞主操作
    }
  }

  exportSummary(sessionId: string): {
    recording: boolean;
    frameCount: number;
    totalBytes: number;
    timestamps: number[];
    encoderNote: string;
  } {
    const state = this.ensureSession(sessionId);
    const totalBytes = state.frames.reduce(
      (sum, f) => sum + Math.floor((f.imageBase64.length * 3) / 4),
      0
    );
    return {
      recording: state.recording,
      frameCount: state.frames.length,
      totalBytes,
      timestamps: state.frames.map((f) => f.timestamp),
      encoderNote: '已收集操作截图帧序列，可通过 Offscreen GIF 编码器导出下载。'
    };
  }

  private async requestOffscreenEncode(
    frames: RecordedGifFrame[],
    maxWidth: number
  ): Promise<{ ok: boolean; record?: GifExportRecord; error?: string }> {
    const payload = {
      type: 'OFFSCREEN_ENCODE_GIF' as const,
      frames,
      maxWidth,
      defaultDelayMs: 450
    };

    const sendOnce = async () => {
      const resp = await chrome.runtime.sendMessage(payload);
      return (resp && typeof resp === 'object' ? resp : null) as {
        ok?: boolean;
        record?: GifExportRecord;
        error?: string;
      } | null;
    };

    try {
      const first = await sendOnce();
      if (first) {
        return {
          ok: Boolean(first.ok),
          record: first.record,
          error: first.error
        };
      }
    } catch {
      // Offscreen 刚拉起时首个消息可能尚未注册监听器，短暂等待后重试一次
    }

    await sleep(150);
    try {
      const second = await sendOnce();
      if (second) {
        return {
          ok: Boolean(second.ok),
          record: second.record,
          error: second.error
        };
      }
      return { ok: false, error: 'Offscreen GIF 编码器未返回结果' };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }

  async exportGif(sessionId?: string): Promise<{
    ok: boolean;
    record?: GifExportRecord;
    viewerUrl?: string;
    error?: string;
  }> {
    const { frames } = this.getFrames(sessionId);
    if (frames.length === 0) {
      return {
        ok: false,
        error: '当前没有可导出的录制帧，请先开启录制或执行网页操作'
      };
    }

    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
      return { ok: false, error: '当前运行环境不支持扩展 Offscreen GIF 编码' };
    }

    const selected = frames.slice(-MAX_EXPORT_FRAMES);
    await offscreenManager.ensureOffscreenDocument();

    let encoded = await this.requestOffscreenEncode(selected, 640);
    // 若超出单条存储安全阈值，尝试降低分辨率重新编码一次
    if (encoded.ok && encoded.record && encoded.record.byteSize > MAX_GIF_STORAGE_BYTES) {
      encoded = await this.requestOffscreenEncode(selected, 420);
    }

    if (!encoded.ok || !encoded.record) {
      return { ok: false, error: encoded.error ?? 'GIF 编码失败' };
    }

    if (encoded.record.byteSize > MAX_GIF_STORAGE_BYTES) {
      return {
        ok: false,
        error: `生成的 GIF 体积过大（${Math.round(encoded.record.byteSize / 1024)} KB），请减少录制帧数后重试`
      };
    }

    await saveGifExportRecord(encoded.record);

    let viewerUrl: string | undefined;
    if (chrome.runtime?.getURL) {
      viewerUrl = chrome.runtime.getURL(
        `gif_viewer.html?id=${encodeURIComponent(encoded.record.id)}`
      );
      if (chrome.tabs?.create) {
        await chrome.tabs.create({ url: viewerUrl, active: true }).catch(() => {});
      }
    }

    return {
      ok: true,
      record: encoded.record,
      viewerUrl
    };
  }
}

export const gifRecorder = new GifRecorderManager();
