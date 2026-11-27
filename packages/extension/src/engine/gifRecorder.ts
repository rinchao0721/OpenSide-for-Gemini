import { cdpManager } from './cdpManager';

export interface RecordedGifFrame {
  timestamp: number;
  imageBase64: string;
  imageMimeType: 'image/png' | 'image/jpeg';
  label?: string;
}

interface SessionGifBuffer {
  recording: boolean;
  startedAt: number | null;
  frames: RecordedGifFrame[];
}

const MAX_GIF_FRAMES = 60;

class GifRecorderManager {
  private sessions = new Map<string, SessionGifBuffer>();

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
    return { startedAt: state.startedAt, frameCount: 0 };
  }

  stopRecording(sessionId: string): { frameCount: number; durationMs: number } {
    const state = this.ensureSession(sessionId);
    state.recording = false;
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

  async maybeRecordFrame(
    sessionId: string,
    tabId: number,
    label?: string
  ): Promise<void> {
    const state = this.sessions.get(sessionId);
    if (!state?.recording) return;
    try {
      const shot = await cdpManager.captureScreenshot(tabId, {
        format: 'jpeg',
        quality: 75
      });
      state.frames.push({
        timestamp: Date.now(),
        imageBase64: shot.imageBase64,
        imageMimeType: shot.imageMimeType,
        label
      });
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
      encoderNote:
        '已收集操作截图帧序列；阶段 5 将在 Offscreen 文档内对接独立 GIF 编码器输出下载文件。'
    };
  }
}

export const gifRecorder = new GifRecorderManager();
