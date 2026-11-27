import type { NotificationTone } from '@gemini-chrome/shared';
import { getT } from '../i18n/runtimeLocale';

interface ToneStep {
  freq: number;
  durationSec: number;
  gain: number;
}

const TONE_PRESETS: Record<NotificationTone, ToneStep[]> = {
  chime: [
    { freq: 523.25, durationSec: 0.09, gain: 0.08 },
    { freq: 659.25, durationSec: 0.13, gain: 0.09 }
  ],
  complete: [
    { freq: 523.25, durationSec: 0.08, gain: 0.08 },
    { freq: 659.25, durationSec: 0.08, gain: 0.08 },
    { freq: 783.99, durationSec: 0.14, gain: 0.09 }
  ],
  alert: [
    { freq: 659.25, durationSec: 0.1, gain: 0.09 },
    { freq: 523.25, durationSec: 0.13, gain: 0.09 }
  ]
};

/**
 * 基于 Web Audio API 合成温和提示音，无外部音频资源依赖并在上下文受限时安全降级。
 */
export async function playToneInOffscreen(
  tone: NotificationTone = 'chime'
): Promise<{ ok: boolean; error?: string }> {
  try {
    const AudioCtx =
      globalThis.AudioContext ??
      (globalThis as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;

    if (typeof AudioCtx !== 'function') {
      return { ok: false, error: getT()('runtime.offscreen.audioContextUnsupported') };
    }

    const ctx = new AudioCtx();
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      await ctx.resume().catch(() => {});
    }

    const steps = TONE_PRESETS[tone] ?? TONE_PRESETS.chime;
    let cursor = ctx.currentTime + 0.01;

    for (const step of steps) {
      const osc = ctx.createOscillator();
      const gainNode = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(step.freq, cursor);

      gainNode.gain.setValueAtTime(0.0001, cursor);
      gainNode.gain.exponentialRampToValueAtTime(step.gain, cursor + 0.015);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, cursor + step.durationSec);

      osc.connect(gainNode);
      gainNode.connect(ctx.destination);
      osc.start(cursor);
      osc.stop(cursor + step.durationSec + 0.02);

      cursor += step.durationSec * 0.85;
    }

    const totalMs = Math.ceil((cursor - ctx.currentTime + 0.12) * 1000);
    setTimeout(() => {
      void ctx.close?.().catch(() => {});
    }, Math.max(250, totalMs));

    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}
