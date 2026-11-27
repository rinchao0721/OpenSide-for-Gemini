interface SpeechRecognitionAlternativeLike {
  transcript?: string;
}

interface SpeechRecognitionResultLike {
  isFinal?: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  length: number;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike {
  resultIndex?: number;
  results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike {
  error?: string;
  message?: string;
}

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

import { getT } from '../i18n/runtimeLocale';

export interface SpeechDictationCallbacks {
  onTranscript?: (text: string, isFinal: boolean) => void;
  onStateChange?: (listening: boolean) => void;
  onError?: (message: string) => void;
  onEnd?: (finalText: string) => void;
}

export interface SpeechDictationOptions {
  lang?: string;
  interimResults?: boolean;
  continuous?: boolean;
}

export interface SpeechDictationController {
  start: () => void;
  stop: () => void;
  abort: () => void;
  isListening: () => boolean;
}

function getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionConstructor() !== null;
}

export function mapSpeechErrorToChinese(code?: string): string {
  const t = getT();
  switch (code) {
    case 'not-allowed':
      return t('runtime.speech.notAllowed');
    case 'service-not-allowed':
      return t('runtime.speech.serviceNotAllowed');
    case 'audio-capture':
      return t('runtime.speech.audioCapture');
    case 'no-speech':
      return t('runtime.speech.noSpeech');
    case 'network':
      return t('runtime.speech.network');
    case 'aborted':
      return '';
    default:
      return t('runtime.speech.unknownError');
  }
}

/**
 * 封装原生 Web Speech API 语音听写控制，隔离浏览器前缀与异常降级逻辑。
 */
export function createSpeechDictationController(
  callbacks: SpeechDictationCallbacks,
  options?: SpeechDictationOptions
): SpeechDictationController {
  let recognition: BrowserSpeechRecognition | null = null;
  let listening = false;
  let finalSegments: string[] = [];
  let latestCombined = '';
  let abortedByCaller = false;

  const clearBindings = () => {
    if (!recognition) return;
    recognition.onstart = null;
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
    recognition = null;
  };

  return {
    isListening: () => listening,

    start: () => {
      const Ctor = getSpeechRecognitionConstructor();
      if (!Ctor) {
        callbacks.onStateChange?.(false);
        callbacks.onError?.(getT()('runtime.speech.unsupported'));
        return;
      }

      if (listening) return;

      abortedByCaller = false;
      finalSegments = [];
      latestCombined = '';

      try {
        const instance = new Ctor();
        instance.lang = options?.lang ?? 'zh-CN';
        instance.interimResults = options?.interimResults ?? true;
        instance.continuous = options?.continuous ?? true;

        instance.onstart = () => {
          listening = true;
          callbacks.onStateChange?.(true);
        };

        instance.onresult = (event) => {
          const startIdx =
            typeof event.resultIndex === 'number' && event.resultIndex >= 0
              ? event.resultIndex
              : 0;
          let interimText = '';

          for (let i = startIdx; i < event.results.length; i += 1) {
            const res = event.results[i];
            const piece = res?.[0]?.transcript?.trim() ?? '';
            if (!piece) continue;
            if (res.isFinal) {
              finalSegments.push(piece);
            } else {
              interimText += piece;
            }
          }

          const finalJoined = finalSegments.join(' ').trim();
          const combined = [finalJoined, interimText]
            .filter(Boolean)
            .join(' ')
            .trim();
          latestCombined = combined;
          callbacks.onTranscript?.(combined, !interimText);
        };

        instance.onerror = (event) => {
          const msg = mapSpeechErrorToChinese(event?.error);
          if (!abortedByCaller && msg) {
            callbacks.onError?.(msg);
          }
        };

        instance.onend = () => {
          listening = false;
          clearBindings();
          callbacks.onStateChange?.(false);
          if (!abortedByCaller) {
            callbacks.onEnd?.(latestCombined || finalSegments.join(' ').trim());
          }
        };

        recognition = instance;
        listening = true;
        callbacks.onStateChange?.(true);
        instance.start();
      } catch (err) {
        listening = false;
        clearBindings();
        callbacks.onStateChange?.(false);
        const detail = err instanceof Error ? err.message : '';
        callbacks.onError?.(
          detail
            ? getT()('runtime.speech.startFailedWithDetail', { detail })
            : getT()('runtime.speech.startFailedPermission')
        );
      }
    },

    stop: () => {
      if (!recognition) {
        listening = false;
        callbacks.onStateChange?.(false);
        return;
      }
      try {
        recognition.stop();
      } catch {
        listening = false;
        clearBindings();
        callbacks.onStateChange?.(false);
      }
    },

    abort: () => {
      abortedByCaller = true;
      const target = recognition;
      listening = false;
      clearBindings();
      if (target) {
        try {
          target.abort();
        } catch {
          // 忽略底层中断异常
        }
      }
      callbacks.onStateChange?.(false);
    }
  };
}
